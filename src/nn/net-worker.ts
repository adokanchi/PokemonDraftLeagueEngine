/**
 * Thread that runs the network for SyncNet: waits for a request in shared memory, runs
 * onnxruntime, writes the outputs back and wakes the caller.
 */
import { workerData } from 'node:worker_threads';
import { PolicyValueNet } from './net.js';
import { layoutOf, STATE } from './sync-net.js';

const { dir, threads, buffer, maxBatch } = workerData as { dir: string; threads: number; buffer: SharedArrayBuffer; maxBatch: number };
const L = layoutOf(buffer, maxBatch);
const net = await PolicyValueNet.load(dir, { threads }).catch((e: Error) => { L.error(e.message); return undefined; });
if (net) {
	Atomics.store(L.ctl, STATE, 1); // ready
	Atomics.notify(L.ctl, STATE);
	for (;;) {
		Atomics.wait(L.ctl, STATE, 1); // wait while idle
		if (Atomics.load(L.ctl, STATE) === 3) break; // close
		const n = L.ctl[1]!;
		try {
			const out = await net.run(L.ints.subarray(0, n * L.NI), L.floats.subarray(0, n * L.NF), n);
			out.forEach((o, i) => {
				L.win[i] = o.win;
				o.action.forEach((a, s) => L.action.set(a, (i * 2 + s) * 10));
				o.target.forEach((t, s) => t.forEach((x, k) => L.target.set(x, ((i * 2 + s) * 4 + k) * 5)));
				L.mega[i * 2] = o.mega[0]!; L.mega[i * 2 + 1] = o.mega[1]!;
			});
		} catch (e) {
			L.error((e as Error).message);
			continue;
		}
		Atomics.store(L.ctl, STATE, 1);
		Atomics.notify(L.ctl, STATE);
	}
}
