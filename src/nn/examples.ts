/**
 * Training examples from one replay: every turn, from each side's point of view, the features
 * (features.ts) with what that side chose (data/positions.ts) and who won.
 *
 * The side's own sets come from hindsight (data/bench.ts), with each set's move order shuffled
 * per game, so a move's slot says nothing about when it was revealed. Sides with a Zoroark of
 * their own are skipped for now: the log shows its disguise, and the bring order that would
 * resolve it isn't in a replay.
 */
import { BattleLogParser } from '../state/parser.js';
import { labelLog, type SlotLabel, type TurnLabel } from '../data/positions.js';
import { hindsightTeam, megasFromLog, unsupportedSpecies } from '../data/bench.js';
import { changesFormat } from '../data/replays.js';
import type { SetPrior } from '../data/priors.js';
import { makeRng } from '../sim/play.js';
import { resolveFormat } from '../config.js';
import { toID, type PokemonSet } from '../showdown.js';
import type { SideId } from '../state/types.js';
import { ACTION_UNKNOWN, featurize, SWITCH_BASE, TARGET_UNKNOWN, type Features, type Vocab } from './features.js';

const TARGETED = new Set(['normal', 'any', 'adjacentFoe', 'adjacentAlly', 'adjacentAllyOrSelf']);

export interface Example {
	turn: number;
	side: SideId;
	features: Features;
	/** action_a, target_a, mega_a, action_b, target_b, mega_b, result */
	labels: Int8Array;
}

function hash(s: string): number {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
	return h >>> 0;
}

function shuffled<T>(xs: T[], rng: () => number): T[] {
	const a = [...xs];
	for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; }
	return a;
}

export function encodeSlot(l: SlotLabel | null | undefined, slot: number, f: Features): [action: number, target: number, mega: number] {
	if (!l || l.action === 'unknown') return [ACTION_UNKNOWN, 0, 0];
	const dex = resolveFormat().dex;
	if (l.action === 'switch') {
		const want = dex.species.get(l.species);
		let i = f.ownSpecies.findIndex(s => toID(s) === want.id);
		if (i < 0) i = f.ownSpecies.findIndex(s => dex.species.get(s).baseSpecies === want.baseSpecies);
		return [i < 0 ? ACTION_UNKNOWN : SWITCH_BASE + i, 0, 0];
	}
	const want = toID(l.move);
	const idx = (f.ownMoves[slot] ?? []).findIndex(m => toID(m) === want); // sets may hold ids or names
	if (idx < 0) return [ACTION_UNKNOWN, 0, 0];
	let target = 0;
	if (TARGETED.has(dex.moves.get(l.move).target)) {
		target = l.target === undefined ? TARGET_UNKNOWN : l.target > 0 ? l.target : -l.target - 1 === slot ? 4 : 3;
	}
	return [idx, target, l.mega ? 1 : 0];
}

export function gameExamples(id: string, log: string, vocab: Vocab, opts: { prior?: SetPrior; teams?: [PokemonSet[], PokemonSet[]]; values?: Record<string, number>; mixes?: Record<string, { p: number; slots: (SlotLabel | null)[] }[]> } = {}): Example[] {
	const lines = log.split('\n');
	const labels = labelLog(lines);
	if (!labels.winner || changesFormat(lines) || unsupportedSpecies(lines).length) return [];
	const megas = megasFromLog(lines);
	const byTurn = new Map<string, TurnLabel>(labels.turns.map(t => [`${t.turn}${t.side}`, t]));
	// Hindsight: own sets (what each side revealed over the whole game, plus the prior).
	const own: Partial<Record<SideId, { sets: PokemonSet[] }>> = {};
	for (const side of ['p1', 'p2'] as const) {
		// Self-play games carry the true sets; replays get hindsight guesses.
		const sets = opts.teams ? opts.teams[side === 'p1' ? 0 : 1] : hindsightTeam(lines, side, { prior: opts.prior, megaStones: megas[side] });
		if (sets.length < 4 || sets.some(s => /^Zoroark/.test(s.species))) continue;
		const rng = makeRng(hash(`${id}:${side}`));
		own[side] = { sets: sets.map(s => ({ ...s, moves: shuffled(s.moves, rng) })) };
	}
	const out: Example[] = [];
	const parser = new BattleLogParser();
	const rng = makeRng(hash(id));
	for (const line of lines) {
		parser.feed(line);
		if (!line.startsWith('|turn|')) continue;
		const turn = parser.state.turn;
		for (const side of ['p1', 'p2'] as const) {
			const o = own[side];
			const t = byTurn.get(`${turn}${side}`);
			if (!o || !t) continue;
			const features = featurize({ state: parser.state, me: side, ownSets: o.sets, megaStones: megas, vocab, shuffle: m => shuffled(m, rng) });
			const a = encodeSlot(t.slots[0], 0, features), b = encodeSlot(t.slots[1], 1, features);
			// The search's value when it chose this turn (self-play), -128 when unknown.
			const v = opts.values?.[`${turn}${side}`];
			const searchValue = v === undefined ? -128 : Math.round(Math.max(-1, Math.min(1, v)) * 127);
			// The search's mix (self-play), per slot as percent per action 0-9; -1 when unknown.
			const mix = opts.mixes?.[`${turn}${side}`];
			const dists = [0, 1].map(slot => {
				const d = new Array<number>(10).fill(0);
				for (const o of mix ?? []) {
					const l = o.slots[slot];
					const [act] = l ? encodeSlot(l, slot, features) : [-1];
					if (act >= 0) d[act] = d[act]! + o.p;
				}
				const total = d.reduce((x, y) => x + y, 0);
				return total > 0 ? d.map(x => Math.round(100 * x / total)) : new Array<number>(10).fill(-1);
			});
			out.push({ turn, side, features, labels: Int8Array.from([...a, ...b, labels.winner === side ? 1 : -1, searchValue, ...dists[0]!, ...dists[1]!]) });
		}
	}
	return out;
}
