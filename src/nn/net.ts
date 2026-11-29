/**
 * The trained policy/value network (python/train.py, exported by python/export.py), run with
 * onnxruntime. Takes positions from featurize() and returns, per position:
 *   win     P(the deciding player wins)
 *   action  for own active slots a and b: 10 logits (moves 1–4, then switch to team index 0–5;
 *           illegal ones at -1e4)
 *   target  per slot and move: 5 logits (none, foe a, foe b, ally, self)
 *   mega    per slot: logit of Mega Evolving
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ort from 'onnxruntime-node';
import { GLOBAL_FLOATS, LAYOUT_VERSION, MON_FLOATS, MON_INTS, TOKENS, type Features } from './features.js';

export interface NetOutput {
	win: number;
	action: Float32Array[];
	target: Float32Array[][];
	mega: number[];
}

export interface NetInfo {
	layout_version: number;
	epoch?: number;
	config: Record<string, unknown>;
	reference?: { rows: number; win: number[]; action: number[][][]; mega: number[][] };
}

const N_INTS = TOKENS * MON_INTS.length;
const N_FLOATS = TOKENS * MON_FLOATS.length + GLOBAL_FLOATS.length;

export class PolicyValueNet {
	private constructor(private session: ort.InferenceSession, readonly info: NetInfo) {}

	/** Loads model.onnx and model.json from a training output directory. */
	static async load(dir: string, opts: { threads?: number } = {}): Promise<PolicyValueNet> {
		const onnx = join(dir, 'model.onnx');
		if (!existsSync(onnx)) throw new Error(`No model.onnx in ${dir}: run python python/export.py ${join(dir, 'model.pt')} DATA_DIR`);
		const info = JSON.parse(readFileSync(join(dir, 'model.json'), 'utf8')) as NetInfo;
		if (info.layout_version !== LAYOUT_VERSION) {
			throw new Error(`The network in ${dir} was trained on input layout v${info.layout_version}; this engine builds v${LAYOUT_VERSION}. `
				+ 'Rebuild the data (npm run featurize) and retrain (python python/train.py ...), then export.');
		}
		const session = await ort.InferenceSession.create(onnx, { intraOpNumThreads: opts.threads ?? 1, graphOptimizationLevel: 'all' });
		return new PolicyValueNet(session, info);
	}

	/** Raw batch: ints (n × 108) and floats (n × F), as written by featurize. */
	async run(ints: Int32Array, floats: Float32Array, n: number): Promise<NetOutput[]> {
		const res = await this.session.run({
			ints: new ort.Tensor('int32', ints, [n, TOKENS, MON_INTS.length]),
			floats: new ort.Tensor('float32', floats, [n, N_FLOATS]),
		});
		const win = res.win!.data as Float32Array, action = res.action!.data as Float32Array;
		const target = res.target!.data as Float32Array, mega = res.mega!.data as Float32Array;
		return Array.from({ length: n }, (_, i) => ({
			win: win[i]!,
			action: [0, 1].map(s => action.slice((i * 2 + s) * 10, (i * 2 + s + 1) * 10)),
			target: [0, 1].map(s => [0, 1, 2, 3].map(k => target.slice(((i * 2 + s) * 4 + k) * 5, ((i * 2 + s) * 4 + k + 1) * 5))),
			mega: [mega[i * 2]!, mega[i * 2 + 1]!],
		}));
	}

	async evaluate(positions: Features[]): Promise<NetOutput[]> {
		const n = positions.length;
		const ints = new Int32Array(n * N_INTS), floats = new Float32Array(n * N_FLOATS);
		positions.forEach((f, i) => { ints.set(f.ints, i * N_INTS); floats.set(f.floats, i * N_FLOATS); });
		return this.run(ints, floats, n);
	}
}
