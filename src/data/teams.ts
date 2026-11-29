/**
 * Realistic team pairs: both teams of a replay, with sets guessed from what that game showed
 * (hindsight, see bench.ts). Held-out replays give test teams (arena); the rest give self-play
 * teams, so self-play never sees a test team.
 */
import { changesFormat, type ReplayStore } from './replays.js';
import { isHeldOut } from './positions.js';
import { hindsightTeam, megasFromLog, unsupportedSpecies } from './bench.js';
import type { SetPrior } from './priors.js';
import { makeRng } from '../sim/play.js';
import type { PokemonSet } from '../showdown.js';

export function teamPairsFromReplays(store: ReplayStore, opts: { format?: string; heldOut: boolean; count: number; seed?: number; prior?: SetPrior }): [PokemonSet[], PokemonSet[]][] {
	const pairs: [PokemonSet[], PokemonSet[]][] = [];
	for (const p of teamPairs(store, opts)) { if (pairs.length >= opts.count) break; pairs.push(p); }
	return pairs;
}

/**
 * The same pairs one at a time, as they're needed (guessing a pair's sets takes ~0.1-0.2 s, so
 * thousands up front would be a long silent wait). Endless: starts over when the replays run out.
 */
export function* teamPairs(store: ReplayStore, opts: { format?: string; heldOut: boolean; seed?: number; prior?: SetPrior }): Generator<[PokemonSet[], PokemonSet[]]> {
	const format = opts.format ?? store.formats()[0];
	if (!format) throw new Error('No replays found (npm run fetch-replays)');
	const ids = store.ids(format).filter(id => isHeldOut(id) === opts.heldOut).sort();
	const rng = makeRng(opts.seed ?? 1);
	for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [ids[i], ids[j]] = [ids[j]!, ids[i]!]; }
	let found = 0;
	for (let pass = 0; ; pass++) {
		for (const id of ids) {
			const pair = pairFrom(store, format, id, opts.prior);
			if (pair) { found++; yield pair; }
		}
		if (!found) return;
	}
}

function pairFrom(store: ReplayStore, format: string, id: string, prior?: SetPrior): [PokemonSet[], PokemonSet[]] | undefined {
	{
		const r = store.load(format, id);
		if (r.teams) return undefined; // not from our own self-play
		const lines = r.log.split('\n');
		if (changesFormat(lines) || unsupportedSpecies(lines).length) return undefined;
		const megas = megasFromLog(lines);
		const pair = (['p1', 'p2'] as const).map(s => hindsightTeam(lines, s, { prior, megaStones: megas[s] }));
		return pair.every(t => t.length === 6) ? [pair[0]!, pair[1]!] : undefined;
	}
}
