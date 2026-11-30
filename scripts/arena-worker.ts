/** Worker thread for `npm run arena -- --jobs N`: plays the games it is sent. */
import { parentPort } from 'node:worker_threads';
import { playArenaGame, type ArenaGame, type ArenaResult } from '../src/engine/arena.js';

parentPort!.on('message', (g: ArenaGame) => {
	try {
		parentPort!.postMessage(playArenaGame(g));
	} catch (e) {
		// One broken game shouldn't end a long run: report it and carry on.
		parentPort!.postMessage({ game: g.game, result: 'error', turns: 0, timings: [], error: String((e as Error)?.stack ?? e) } satisfies ArenaResult);
	}
});
parentPort!.postMessage('ready');
