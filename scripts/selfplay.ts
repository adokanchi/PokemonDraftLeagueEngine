/**
 * Self-play: the engine against itself on realistic teams, saved like downloaded replays (plus
 * both sides' true sets), so `featurize` and `train.py` can learn from the engine's own games.
 * That's how the network's win estimates come to assume the engine's own follow-up play rather
 * than a ladder player's.
 *
 *   npm run selfplay -- --games 2000 --net models/v2
 *   npm run featurize -- --dir data/selfplay --out data/features-selfplay
 *   python python/train.py data/features/gen9championsvgc2026regmc data/features-selfplay/gen9championsvgc2026regmc --out models/v3
 *
 * Options:
 *   --net DIR                 network for the search (without it: the hand-written search)
 *   --value-net DIR           score positions with this model's win estimate (pruning still uses --net)
 *   --value net|heuristic     how the search scores positions (default with --net: heuristic, the
 *   --prune net|search        fastest setup that measured best) / how it picks options (default net)
 *   --teams replays|random    teams from training replays (default; never held-out ones) or random
 *   --samples N --keep N      search size (default 2, 6)
 *   --budget N                simulations per guess (all combinations when they fit; replaces --keep)
 *   --anchor X                lean the mix toward the network's move prediction (practice uses 0.03)
 *   --jobs N                  games at once (default: half the threads with a network, else all but one)
 *   --out DIR                 where games go (default data/selfplay); resumable: new games get new ids
 *   --seed N                  run seed (default: from the clock, so runs differ)
 */
import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { defaultThreads } from '../src/engine/pool.js';
import type { ArenaGame, ArenaResult } from '../src/engine/arena.js';
import { REPLAY_DIR, ReplayStore } from '../src/data/replays.js';
import { loadPrior } from '../src/data/priors.js';
import { teamPairs } from '../src/data/teams.js';
import { resolveFormat } from '../src/config.js';
import type { PokemonSet } from '../src/showdown.js';

const args = process.argv.slice(2);
const strOpt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const num = (name: string, def: number) => Number(strOpt(name) ?? def);
const games = num('games', 200);
const net = strOpt('net');
const solve = {
	samples: num('samples', 2), keep: num('keep', 6), perSlot: 3, replies: 2, iterations: 1500,
	...(net ? { net, valueNet: strOpt('value-net'), value: (strOpt('value') ?? 'heuristic') as 'net' | 'heuristic', prune: (strOpt('prune') ?? 'net') as 'net' | 'search', rollout: num('rollout', 0), anchor: num('anchor', 0), depth: (num('depth', 1) === 2 ? 2 : 1) as 1 | 2, width2: num('width2', 6), ...(strOpt('budget') ? { budget: num('budget', 0) } : {}) } : {}),
};
const jobs = Math.max(1, Math.min(games, num('jobs', net ? Math.max(1, Math.floor((defaultThreads() + 1) / 2)) : defaultThreads())));
const seed = num('seed', Date.now() % 100000);
const format = resolveFormat().formatId;
const out = new ReplayStore(strOpt('out') ?? join(process.cwd(), 'data', 'selfplay'));

// Team pairs from training replays (held-out teams stay unseen for the arena), a fresh order per
// run seed, prepared as games need them; each pair is played from both sides.
const useReplays = (strOpt('teams') ?? 'replays') === 'replays';
const pairSource = useReplays ? teamPairs(new ReplayStore(strOpt('dir') ?? REPLAY_DIR), { heldOut: false, seed, prior: loadPrior() }) : undefined;
let currentPair: [PokemonSet[], PokemonSet[]] | undefined;
const teamsFor = (g: number) => {
	if (!pairSource) return undefined;
	if (g % 2 === 0 || !currentPair) {
		const next = pairSource.next();
		if (next.done) { console.log('No usable replay teams found; use --teams random or npm run fetch-replays'); process.exit(1); }
		currentPair = next.value;
	}
	return currentPair;
};
console.log(`Self-play: ${games} games, ${jobs} at a time, ${net ? `search with network ${net} (value ${solve.valueNet ?? solve.value}, pruning ${solve.prune})` : 'hand-written search'}; `
	+ `${useReplays ? 'teams from training replays, each pair played from both sides' : 'random teams'} → ${join(strOpt('out') ?? 'data/selfplay', format)}`);
console.log('Starting games (the first progress line comes after 20 finish, about a minute)...');

const t0 = Date.now();
let done = 0, saved = 0, turns = 0, errors = 0;
const base = seed * 100000;
const save = (g: number, r: ArenaResult) => {
	done++;
	if (r.result === 'error') {
		errors++;
		console.log(`  game ${base + g} failed and was skipped: ${r.error?.split('\n').slice(0, 3).join(' | ')}`);
		return;
	}
	if (r.rejected) console.log(`  game ${base + g}: Showdown refused ${r.rejected.join('; ')} (played another legal option)`);
	turns += r.turns;
	if (r.record && r.result !== 'tied') {
		out.save(format, { id: `selfplay-${base + g}`, format: 'self-play', players: ['A', 'B'], uploadtime: Math.floor(Date.now() / 1000), rating: null, log: r.record.log, teams: r.record.teams, values: r.record.values, mixes: r.record.mixes });
		saved++;
	}
	if (done % 20 === 0 || done === games) {
		const s = (Date.now() - t0) / 1000;
		console.log(`  ${done}/${games} games (${saved} saved${errors ? `, ${errors} failed` : ''}), ${(turns / Math.max(1, done - errors)).toFixed(1)} turns per game, ${(done / s * 3600).toFixed(0)} games/hour, about ${Math.ceil((games - done) * s / done / 60)} min left`);
	}
};

let next = 0;
await Promise.all(Array.from({ length: jobs }, () => new Promise<void>((resolve, reject) => {
	const w = new Worker(new URL('./arena-worker.ts', import.meta.url), { execArgv: ['--import', 'tsx'] });
	const pending = new Map<number, number>();
	const feed = () => {
		if (next >= games) { void w.terminate().then(() => resolve()); return; }
		const g = next++;
		pending.set(base + g, g);
		w.postMessage({ game: base + g, vs: 'self', solve, vsSolve: solve, record: true, teams: teamsFor(g) } satisfies ArenaGame);
	};
	w.on('message', (m: ArenaResult | 'ready') => { if (m !== 'ready') save(pending.get(m.game) ?? m.game, m); feed(); });
	w.on('error', reject);
})));
console.log(`\nSaved ${saved} games in ${((Date.now() - t0) / 60000).toFixed(1)} min. Next: npm run featurize -- --dir ${strOpt('out') ?? 'data/selfplay'} --out data/features-selfplay`);
process.exit(0);
