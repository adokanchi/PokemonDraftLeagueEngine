/**
 * Bot-vs-bot games: the one-turn solver against a random player, alternating sides.
 *
 * With a trained network (python/train.py + export.py):
 *   npm run arena -- 40 --vs self --net models/v1               # network search vs hand-written search
 *   npm run arena -- 40 --vs self --net models/v1 --policy      # network's own choice, no search, vs search
 *   --value net|heuristic, --prune net|search                   # which parts use the network (default: pruning only)
 *   --budget N   # simulations per guess (all combinations when they fit; replaces --keep), --vs-budget
 *   --depth 2 --width2 N   # search a second turn with N likeliest choices per side (default 6), --vs-depth/--vs-width2
 *   --anchor X   # lean the mix toward the network's move prediction (0.03 is a start; default 0), --vs-anchor
 *   --cover them|both|none  # also search every action of each opposing (or every) Pokémon once (default them)
 *   --value-net DIR   # score positions with this model's win estimate (e.g. models/v4v), pruning with --net
 *   --vs-net DIR, --vs-value, --vs-prune, --vs-policy           # the same for the opponent with --vs self
 *   --teams replays [--dir DIR]   # real teams from held-out replays (sets guessed from what each game showed),
 *                                 # each pair played twice with sides swapped; default: random teams
 *
 *   npm run arena -- 20                 # games (default 10)
 *   npm run arena -- 20 --samples 3 --keep 8
 *   npm run arena -- 20 --vs greedy     # against a one-turn-greedy bot that can see your sets (cheats)
 *   npm run arena -- 40 --jobs 8        # play 8 games at a time on worker threads (default: all threads but one)
 *   npm run arena -- 40 --vs self --vs-preview random   # the solver against itself with random team preview
 *   --preview random|solver|net         # the solver bot's own team preview (default solver); net uses
 *                                       # --preview-net DIR (default --net)
 *   --vs-preview ..., --vs-preview-net  # the same for the opponent with --vs self (default --vs-net, then --preview-net, --net)
 *   npm run arena -- 100 --vs self --teams replays --preview net --preview-net models/v1   # network preview vs solver preview
 *   --replacements search|healthiest    # after a faint: search each replacement, or the healthiest (default)
 *   --vs-replacements search|healthiest # the same for the opponent with --vs self
 */
import { Worker } from 'node:worker_threads';
import { defaultThreads } from '../src/engine/pool.js';
import { playArenaGame, type ArenaGame, type ArenaResult } from '../src/engine/arena.js';
import { REPLAY_DIR, ReplayStore } from '../src/data/replays.js';
import { loadPrior } from '../src/data/priors.js';
import { teamPairsFromReplays } from '../src/data/teams.js';
import type { PokemonSet } from '../src/showdown.js';

const args = process.argv.slice(2);
const opt = (name: string, def: number) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : def; };
const games = Number(args.find((a, i) => /^\d+$/.test(a) && !args[i - 1]?.startsWith('--')) ?? 10);
const vs = (args.includes('--vs') ? args[args.indexOf('--vs') + 1] : 'random') as ArenaGame['vs'];
const strOpt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const preview = strOpt('preview') as ArenaGame['preview'];
const vsPreview = strOpt('vs-preview') as ArenaGame['vsPreview'];
const previewNet = strOpt('preview-net') ?? strOpt('net');
const vsPreviewNet = strOpt('vs-preview-net') ?? strOpt('vs-net') ?? strOpt('preview-net') ?? strOpt('net');
const vsReplacements = strOpt('vs-replacements') as ArenaGame['vsReplacements'];
const replacements = strOpt('replacements') as ArenaGame['replacements'];
// With a network, every game's thread has a network thread beside it: half as many games at once.
const usesNet = ['--net', '--vs-net', '--value-net', '--vs-value-net', '--preview-net', '--vs-preview-net'].some(f => args.includes(f));
const jobs = Math.max(1, Math.min(games, opt('jobs', usesNet ? Math.max(1, Math.floor((defaultThreads() + 1) / 2)) : defaultThreads())));
const base = { samples: opt('samples', 2), keep: opt('keep', 6), perSlot: opt('perslot', 3), replies: opt('replies', 2), iterations: 1500 };
const netOpts = (prefix: string) => {
	const net = strOpt(`${prefix}net`), valueNet = strOpt(`${prefix}value-net`);
	const cover = strOpt(`${prefix}cover`) as 'them' | 'both' | 'none' | undefined;
	const budget = strOpt(`${prefix}budget`) === undefined ? undefined : Number(strOpt(`${prefix}budget`));
	const anchor = strOpt(`${prefix}anchor`) === undefined ? undefined : Number(strOpt(`${prefix}anchor`));
	const depth = strOpt(`${prefix}depth`) === '2' ? 2 as const : undefined;
	const width2 = strOpt(`${prefix}width2`) === undefined ? undefined : Number(strOpt(`${prefix}width2`));
	const cover2 = args.includes(`--${prefix}cover2`) || undefined;
	return net || valueNet ? { valueNet, cover, budget, anchor, depth, width2, cover2, net, value: strOpt(`${prefix}value`) as 'net' | 'heuristic' | undefined, prune: strOpt(`${prefix}prune`) as 'net' | 'search' | undefined, rollout: strOpt(`${prefix}rollout`) === undefined ? undefined : Number(strOpt(`${prefix}rollout`)) } : {};
};
const solve = { ...base, ...netOpts('') };
const vsSolve = { ...base, ...netOpts('vs-') };
const mode = args.includes('--policy') ? 'policy' as const : undefined;
const vsMode = args.includes('--vs-policy') ? 'policy' as const : undefined;
const describe = (s: typeof solve, m?: string) => {
	if (!('net' in s) || (!s.net && !s.valueNet)) return 'hand-written search';
	if (m === 'policy') return `network policy (${s.net})`;
	const value = s.valueNet ? `value ${s.valueNet}` : s.net && s.value === 'net' ? `value ${s.net}` : 'hand-written value';
	const prune = s.net && s.prune !== 'search' ? `pruning ${s.net}` : 'search pruning';
	return `search with ${value}, ${prune}${s.rollout ? `, ${s.rollout}-turn rollouts` : ''}${s.anchor ? `, anchored ${s.anchor}` : ''}${s.depth === 2 ? `, 2 turns (width ${s.width2 ?? 6}${s.cover2 ? ', all their replies' : ''})` : ''}${s.budget ? `, budget ${s.budget}` : ''}`;
};
const previewName = (p?: string, n?: string) => (p === 'net' ? `network preview (${n})` : p === 'random' ? 'random preview' : 'solver preview');
console.log(`Bot: ${describe(solve, mode)}, ${previewName(preview, previewNet)}; opponent: ${vs === 'self' ? `${describe(vsSolve, vsMode)}, ${previewName(vsPreview, vsPreviewNet)}` : vs}`);

// Real teams: pairs from held-out replays (never trained on), each played from both sides.
let teamPairs: [PokemonSet[], PokemonSet[]][] | undefined;
if (strOpt('teams') === 'replays') {
	const store = new ReplayStore(strOpt('dir') ?? REPLAY_DIR);
	teamPairs = teamPairsFromReplays(store, { heldOut: true, count: Math.ceil(games / 2), seed: opt('seed', 1), prior: loadPrior() });
	console.log(`Teams: ${teamPairs.length} pairs from held-out replays, each played from both sides`);
}
const teamsFor = (g: number) => teamPairs?.[Math.floor(g / 2) % teamPairs.length];

const t0 = performance.now();
const results: ArenaResult[] = [];
const report = (r: ArenaResult) => {
	results.push(r);
	if (r.result === 'error') { process.stdout.write(`game ${r.game + 1}: error (not counted): ${r.error?.split('\n')[0]}\n`); return; }
	process.stdout.write(`game ${r.game + 1}: solver ${r.result} in ${r.turns} turns${r.rejected ? ` (Showdown refused ${r.rejected.join('; ')})` : ''}\n`);
};

if (jobs === 1) {
	for (let g = 0; g < games; g++) report(playArenaGame({ game: g, vs, solve, preview, vsPreview, vsReplacements, replacements, vsSolve, mode, vsMode, teams: teamsFor(g), previewNet, vsPreviewNet }));
} else {
	console.log(`Playing ${games} games, ${jobs} at a time...`);
	let next = 0;
	await Promise.all(Array.from({ length: jobs }, () => new Promise<void>((resolve, reject) => {
		const w = new Worker(new URL('./arena-worker.ts', import.meta.url), { execArgv: ['--import', 'tsx'] });
		const feed = () => {
			if (next >= games) { void w.terminate().then(() => resolve()); return; }
			const g = next++;
			w.postMessage({ game: g, vs, solve, preview, vsPreview, vsReplacements, replacements, vsSolve, mode, vsMode, teams: teamsFor(g), previewNet, vsPreviewNet } satisfies ArenaGame);
		};
		w.on('message', (m: ArenaResult | 'ready') => { if (m !== 'ready') report(m); feed(); });
		w.on('error', reject);
	})));
}

const wins = results.filter(r => r.result === 'won').length;
const losses = results.filter(r => r.result === 'lost').length;
const errors = results.filter(r => r.result === 'error').length;
const ties = results.length - wins - losses - errors;
const times = results.flatMap(r => r.timings);
const avg = times.reduce((a, b) => a + b, 0) / Math.max(1, times.length);
console.log(`\nSolver vs ${vs}: ${wins}-${losses}${ties ? `-${ties}` : ''} (${(100 * wins / Math.max(1, wins + losses + ties)).toFixed(0)}% wins)${errors ? `; ${errors} games failed and weren't counted` : ''}`);
console.log(`Average ${avg.toFixed(0)} ms per decision; ${((performance.now() - t0) / 1000).toFixed(0)} s total`);
