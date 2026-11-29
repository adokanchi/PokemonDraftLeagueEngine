/**
 * Checks an exported network in the engine: runs the first rows of the training data through
 * onnxruntime and compares with the outputs Python recorded at export (model.json), then times it.
 *
 *   npm run check-net -- models/v1 data/features/gen9championsvgc2026regmc
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PolicyValueNet } from '../src/nn/net.js';
import { GLOBAL_FLOATS, MON_FLOATS, MON_INTS, TOKENS } from '../src/nn/features.js';

const [dir = 'models/latest', data = 'data/features/gen9championsvgc2026regmc'] = process.argv.slice(2);
const net = await PolicyValueNet.load(dir);
const ref = net.info.reference;
if (!ref) throw new Error('model.json has no reference outputs');
const NI = TOKENS * MON_INTS.length, NF = TOKENS * MON_FLOATS.length + GLOBAL_FLOATS.length;
const rawInts = new Int16Array(readFileSync(join(data, 'ints-0.i16')).buffer.slice(0));
const rawFloats = new Int8Array(readFileSync(join(data, 'floats-0.i8')).buffer.slice(0));
const rows = Math.min(rawInts.length / NI, 512);
const ints = Int32Array.from(rawInts.subarray(0, rows * NI));
const floats = Float32Array.from(rawFloats.subarray(0, rows * NF), x => x / 127);
const out = await net.run(ints.subarray(0, ref.rows * NI), floats.subarray(0, ref.rows * NF), ref.rows);
let worst = 0;
out.forEach((o, i) => {
	worst = Math.max(worst, Math.abs(o.win - ref.win[i]!));
	o.action.forEach((a, s) => a.forEach((x, k) => { const r = ref.action[i]![s]![k]!; if (r > -1e3) worst = Math.max(worst, Math.abs(x - r)); }));
});
console.log(`largest difference from Python over ${ref.rows} positions: ${worst.toExponential(2)} ${worst < 1e-3 ? '(ok)' : '(MISMATCH)'}`);
console.log(`example: P(win) ${out[0]!.win.toFixed(3)}`);
for (const n of [1, 32, rows]) {
	const reps = n === 1 ? 200 : 20;
	const t = performance.now();
	for (let r = 0; r < reps; r++) await net.run(ints.subarray(0, n * NI), floats.subarray(0, n * NF), n);
	const ms = (performance.now() - t) / reps;
	console.log(`batch ${n}: ${ms.toFixed(2)} ms (${(ms / n * 1000).toFixed(0)} µs per position, 1 thread)`);
}
process.exit(worst < 1e-3 ? 0 : 1);
