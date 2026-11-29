/**
 * Bot-vs-bot games: the one-turn solver against a random player, alternating sides.
 *
 * With a trained network (python/train.py + export.py):
 *   npm run arena -- 40 --vs self --net models/v1               # network search vs hand-written search
 *   npm run arena -- 40 --vs self --net models/v1 --policy      # network's own choice, no search, vs search
 *   --value net|heuristic, --prune net|search                   # which parts use the network (default both)
 *   --vs-net DIR, --vs-value, --vs-prune, --vs-policy           # the same for the opponent with --vs self
 *
 *   npm run arena -- 20                 # games (default 10)
 *   npm run arena -- 20 --samples 3 --keep 8
 *   npm run arena -- 20 --vs greedy     # against a one-turn-greedy bot that can see your sets (cheats)
 *   npm run arena -- 40 --jobs 8        # play 8 games at a time on worker threads (default: all threads but one)
 *   npm run arena -- 40 --vs self --vs-preview random   # the solver against itself with random team preview
 *   --preview random|solver             # the solver bot's own team preview (default solver)
 *   --replacements search|healthiest    # after a faint: search each replacement, or the healthiest (default)
 *   --vs-replacements search|healthiest # the same for the opponent with --vs self
 */
import { Worker } from 'node:worker_threads';
import { defaultThreads } from '../src/engine/pool.js';
import { playArenaGame, type ArenaGame, type ArenaResult } from '../src/engine/arena.js';

const args = process.argv.slice(2);
const opt = (name: string, def: number) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : def; };
const games = Number(args.find((a, i) => /^\d+$/.test(a) && !args[i - 1]?.startsWith('--')) ?? 10);
const vs = (args.includes('--vs') ? args[args.indexOf('--vs') + 1] : 'random') as ArenaGame['vs'];
const strOpt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const preview = strOpt('preview') as ArenaGame['preview'];
const vsPreview = strOpt('vs-preview') as ArenaGame['vsPreview'];
const vsReplacements = strOpt('vs-replacements') as ArenaGame['vsReplacements'];
const replacements = strOpt('replacements') as ArenaGame['replacements'];
const jobs = Math.max(1, Math.min(games, opt('jobs', defaultThreads())));
const base = { samples: opt('samples', 2), keep: opt('keep', 6), perSlot: opt('perslot', 3), replies: opt('replies', 2), iterations: 1500 };
const netOpts = (prefix: string) => {
	const net = strOpt(`${prefix}net`);
	return net ? { net, value: strOpt(`${prefix}value`) as 'net' | 'heuristic' | undefined, prune: strOpt(`${prefix}prune`) as 'net' | 'search' | undefined } : {};
};
const solve = { ...base, ...netOpts('') };
const vsSolve = { ...base, ...netOpts('vs-') };
const mode = args.includes('--policy') ? 'policy' as const : undefined;
const vsMode = args.includes('--vs-policy') ? 'policy' as const : undefined;
const describe = (s: typeof solve, m?: string) => !('net' in s) || !s.net ? 'hand-written search' : m === 'policy' ? `network policy (${s.net})` : `search with network ${[s.value !== 'heuristic' && 'value', s.prune !== 'search' && 'pruning'].filter(Boolean).join(' + ')} (${s.net})`;
console.log(`Bot: ${describe(solve, mode)}; opponent: ${vs === 'self' ? describe(vsSolve, vsMode) : vs}`);

const t0 = performance.now();
const results: ArenaResult[] = [];
const report = (r: ArenaResult) => {
	results.push(r);
	process.stdout.write(`game ${r.game + 1}: solver ${r.result} in ${r.turns} turns\n`);
};

if (jobs === 1) {
	for (let g = 0; g < games; g++) report(playArenaGame({ game: g, vs, solve, preview, vsPreview, vsReplacements, replacements, vsSolve, mode, vsMode }));
} else {
	console.log(`Playing ${games} games, ${jobs} at a time...`);
	let next = 0;
	await Promise.all(Array.from({ length: jobs }, () => new Promise<void>((resolve, reject) => {
		const w = new Worker(new URL('./arena-worker.ts', import.meta.url), { execArgv: ['--import', 'tsx'] });
		const feed = () => {
			if (next >= games) { void w.terminate().then(() => resolve()); return; }
			w.postMessage({ game: next++, vs, solve, preview, vsPreview, vsReplacements, replacements, vsSolve, mode, vsMode } satisfies ArenaGame);
		};
		w.on('message', (m: ArenaResult | 'ready') => { if (m !== 'ready') report(m); feed(); });
		w.on('error', reject);
	})));
}

const wins = results.filter(r => r.result === 'won').length;
const losses = results.filter(r => r.result === 'lost').length;
const ties = results.length - wins - losses;
const times = results.flatMap(r => r.timings);
const avg = times.reduce((a, b) => a + b, 0) / Math.max(1, times.length);
console.log(`\nSolver vs ${vs}: ${wins}-${losses}${ties ? `-${ties}` : ''} (${(100 * wins / games).toFixed(0)}% wins)`);
console.log(`Average ${avg.toFixed(0)} ms per decision; ${((performance.now() - t0) / 1000).toFixed(0)} s total`);
