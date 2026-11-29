/**
 * The network as a synchronous call, so the (synchronous) search, bots and arena can use it.
 * onnxruntime only runs asynchronously, so it lives on its own thread (net-worker.ts); a call
 * writes the batch to shared memory, wakes that thread and blocks until the answer is back
 * (Atomics.wait). About the cost of the network itself plus a few tens of microseconds.
 *
 * One SyncNet per model directory per thread (getNet caches them).
 */
import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GLOBAL_FLOATS, MON_FLOATS, MON_INTS, TOKENS, type Features } from './features.js';
import type { NetOutput } from './net.js';

export const STATE = 0; // ctl[0]: 0 starting, 1 idle/done, 2 request pending, 3 close, 4 error
const NI = TOKENS * MON_INTS.length, NF = TOKENS * MON_FLOATS.length + GLOBAL_FLOATS.length;
const ERR_BYTES = 1024;

export function layoutOf(buffer: SharedArrayBuffer, maxBatch: number) {
	let off = 0;
	const take = <T>(make: (o: number, n: number) => T, n: number, bytes: number) => { const v = make(off, n); off += Math.ceil((n * bytes) / 8) * 8; return v; };
	const ctl = take((o, n) => new Int32Array(buffer, o, n), 4, 4);
	const ints = take((o, n) => new Int32Array(buffer, o, n), maxBatch * NI, 4);
	const floats = take((o, n) => new Float32Array(buffer, o, n), maxBatch * NF, 4);
	const win = take((o, n) => new Float32Array(buffer, o, n), maxBatch, 4);
	const action = take((o, n) => new Float32Array(buffer, o, n), maxBatch * 20, 4);
	const target = take((o, n) => new Float32Array(buffer, o, n), maxBatch * 40, 4);
	const mega = take((o, n) => new Float32Array(buffer, o, n), maxBatch * 2, 4);
	const err = take((o, n) => new Uint8Array(buffer, o, n), ERR_BYTES, 1);
	return {
		ctl, ints, floats, win, action, target, mega, NI, NF, bytes: off,
		error(message: string) {
			const b = new TextEncoder().encode(message).subarray(0, ERR_BYTES - 1);
			err.fill(0); err.set(b);
			Atomics.store(ctl, STATE, 4);
			Atomics.notify(ctl, STATE);
		},
		readError: () => new TextDecoder().decode(err.slice(0, err.indexOf(0) < 0 ? ERR_BYTES : err.indexOf(0))),
	};
}

export class SyncNet {
	private L: ReturnType<typeof layoutOf>;
	private worker: Worker;
	readonly maxBatch: number;

	constructor(readonly dir: string, opts: { threads?: number; maxBatch?: number } = {}) {
		this.maxBatch = opts.maxBatch ?? 1024;
		const size = 4096 + this.maxBatch * (NI + NF + 1 + 20 + 40 + 2) * 4 + ERR_BYTES;
		const buffer = new SharedArrayBuffer(size);
		this.L = layoutOf(buffer, this.maxBatch);
		const script = join(fileURLToPath(new URL('.', import.meta.url)), 'net-worker.ts');
		this.worker = new Worker(script, { workerData: { dir, threads: opts.threads ?? 1, buffer, maxBatch: this.maxBatch }, execArgv: ['--import', 'tsx'] });
		this.worker.unref();
		// Wait (blocking) until the network is loaded.
		const deadline = Date.now() + 60_000;
		while (Atomics.load(this.L.ctl, STATE) === 0) {
			if (Date.now() > deadline) throw new Error(`Network in ${dir} didn't load within 60 s`);
			Atomics.wait(this.L.ctl, STATE, 0, 100);
		}
		if (Atomics.load(this.L.ctl, STATE) === 4) throw new Error(`Couldn't load the network in ${dir}: ${this.L.readError()}`);
	}

	run(positions: Features[]): NetOutput[] {
		const out: NetOutput[] = [];
		for (let i = 0; i < positions.length; i += this.maxBatch) out.push(...this.runBatch(positions.slice(i, i + this.maxBatch)));
		return out;
	}

	private runBatch(positions: Features[]): NetOutput[] {
		const L = this.L, n = positions.length;
		if (!n) return [];
		positions.forEach((f, i) => { L.ints.set(f.ints, i * NI); L.floats.set(f.floats, i * NF); });
		L.ctl[1] = n;
		Atomics.store(L.ctl, STATE, 2);
		Atomics.notify(L.ctl, STATE);
		while (Atomics.load(L.ctl, STATE) === 2) Atomics.wait(L.ctl, STATE, 2, 1000);
		if (Atomics.load(L.ctl, STATE) === 4) {
			const msg = L.readError();
			Atomics.store(L.ctl, STATE, 1);
			throw new Error(`Network failed: ${msg}`);
		}
		return Array.from({ length: n }, (_, i) => ({
			win: L.win[i]!,
			action: [0, 1].map(s => L.action.slice((i * 2 + s) * 10, (i * 2 + s + 1) * 10)),
			target: [0, 1].map(s => [0, 1, 2, 3].map(k => L.target.slice(((i * 2 + s) * 4 + k) * 5, ((i * 2 + s) * 4 + k + 1) * 5))),
			mega: [L.mega[i * 2]!, L.mega[i * 2 + 1]!],
		}));
	}

	close() {
		Atomics.store(this.L.ctl, STATE, 3);
		Atomics.notify(this.L.ctl, STATE);
		void this.worker.terminate();
	}
}

const cache = new Map<string, SyncNet>();
/** The network in `dir`, loaded once per thread. */
export function getNet(dir: string): SyncNet {
	let n = cache.get(dir);
	if (!n) { n = new SyncNet(dir); cache.set(dir, n); }
	return n;
}
