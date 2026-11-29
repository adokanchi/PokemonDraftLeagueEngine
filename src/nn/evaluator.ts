/**
 * The network inside the search: scoring simulated positions (value) and ranking choices
 * (policy), on positions seen the way the network was trained: one player's view, with the
 * opponent's unrevealed information hidden.
 *
 * A simulated position is rebuilt as a player would see it by continuing the parser from the
 * known state with the simulated turn's log (from our side), so whatever the turn revealed (a
 * move used, an item consumed) is revealed, and nothing else.
 */
import { BattleLogParser, viewOfLog } from '../state/parser.js';
import type { KnownBattleState, SideId } from '../state/types.js';
import type { SideIndex } from '../sim/battle.js';
import { resolveFormat } from '../config.js';
import { toID, type Battle, type PokemonSet } from '../showdown.js';
import { featurize, Vocab, type Features } from './features.js';
import type { NetOutput } from './net.js';
import { getNet } from './sync-net.js';

let vocab: Vocab | undefined;
const theVocab = () => (vocab ??= new Vocab());

/** A side's sets in its team preview order; Pokémon we have no set for get a placeholder (unknowns). */
export function ownSetsFor(state: KnownBattleState, side: SideId, sets: PokemonSet[]): PokemonSet[] {
	const preview = state.sides[side].preview.length ? state.sides[side].preview : sets.map(s => s.species);
	const dex = resolveFormat().dex;
	const used = new Set<PokemonSet>();
	return preview.map(species => {
		const id = toID(species), base = dex.species.get(species).baseSpecies;
		const set = sets.find(s => !used.has(s) && toID(s.species) === id) ?? sets.find(s => !used.has(s) && dex.species.get(s.species).baseSpecies === base);
		if (set) { used.add(set); return set; }
		return { name: species, species, item: '?', ability: '?', moves: [], nature: '', evs: {}, ivs: {}, level: 50 } as unknown as PokemonSet;
	});
}

/** Team species -> Mega Stone, from the sets' items. */
export function megaStonesOf(teams: Partial<Record<SideId, PokemonSet[]>>): Record<SideId, Record<string, string>> {
	const dex = resolveFormat().dex;
	const out: Record<SideId, Record<string, string>> = { p1: {}, p2: {} };
	for (const side of ['p1', 'p2'] as const) for (const s of teams[side] ?? []) if (dex.items.get(s.item).megaStone) out[side][s.species] = s.item;
	return out;
}

/** What `me` knows after a simulated turn: the known state, continued with that turn's log. */
export function leafState(root: KnownBattleState, battle: Battle, me: SideId): KnownBattleState {
	const p = new BattleLogParser({ perspective: me, initialState: root });
	for (const line of viewOfLog(battle.log, me)) p.feed(line);
	return p.state;
}

export interface NetSide {
	/** That side's sets (all six if known, else the four brought). */
	sets: PokemonSet[];
	/** Team species that side brought (not shown to the network since layout v2: it only sees what's been seen so far). */
	brought: string[];
}

export function features(state: KnownBattleState, me: SideId, own: NetSide, megaStones: Record<SideId, Record<string, string>>): Features {
	return featurize({
		state, me, ownSets: ownSetsFor(state, me, own.sets), megaStones, vocab: theVocab(),
	});
}

/** Values in [-1, 1] for `me` of positions after simulated turns (finished games: +1 / -1 / 0). */
export function leafValues(dir: string, root: KnownBattleState, me: SideId, own: NetSide, megaStones: Record<SideId, Record<string, string>>, leaves: (Battle | undefined)[]): number[] {
	const values = new Array<number>(leaves.length).fill(NaN);
	const feats: Features[] = [], at: number[] = [];
	leaves.forEach((b, i) => {
		if (!b) return;
		if (b.ended) { values[i] = !b.winner ? 0 : b.winner === b.sides[me === 'p1' ? 0 : 1]!.name ? 1 : -1; return; }
		try {
			feats.push(features(leafState(root, b, me), me, own, megaStones));
			at.push(i);
		} catch {
			// leave NaN: the cell is ignored, as when the simulator can't play it
		}
	});
	getNet(dir).run(feats).forEach((o, j) => { values[at[j]!] = 2 * o.win - 1; });
	return values;
}

const logSoftmax = (xs: Float32Array | number[]) => {
	const m = Math.max(...xs);
	const z = Math.log([...xs].reduce((a, x) => a + Math.exp(x - m), 0)) + m;
	return [...xs].map(x => x - z);
};
const logSigmoid = (x: number) => (x >= 0 ? -Math.log1p(Math.exp(-x)) : x - Math.log1p(Math.exp(x)));

/**
 * Log-probability the network gives each joint choice (Showdown choice strings for `side` in
 * `battle`): per Pokémon, its action (move or switch-in), the move's target and Mega.
 */
export function choiceLogProbs(out: NetOutput, f: Features, battle: Battle, side: SideIndex, choices: string[]): number[] {
	const s = battle.sides[side]!;
	const dex = resolveFormat().dex;
	const act = out.action.map(logSoftmax);
	const canMega = [0, 1].map(i => choices.some(c => (c.split(', ')[i] ?? '').endsWith(' mega')));
	return choices.map(c => c.split(', ').reduce((sum, part, slot) => {
		if (part === 'pass' || part === 'shift') return sum;
		const m = /^move (\d)(?: (-?\d))?( mega)?$/.exec(part);
		if (m) {
			const id = s.active[slot]?.moveSlots[Number(m[1]) - 1]?.id;
			const k = id ? (f.ownMoves[slot] ?? []).indexOf(id) : -1;
			if (k < 0) return sum - 20;
			let lp = act[slot]![k]!;
			if (m[2]) {
				const t = Number(m[2]);
				lp += logSoftmax(out.target[slot]![k]!)[t > 0 ? t : -t - 1 === slot ? 4 : 3]!;
			}
			if (canMega[slot]) lp += m[3] ? logSigmoid(out.mega[slot]!) : logSigmoid(-out.mega[slot]!);
			return sum + lp;
		}
		const sw = /^switch (\d)$/.exec(part);
		if (sw) {
			const species = s.pokemon[Number(sw[1]) - 1]?.set.species ?? '';
			const base = dex.species.get(species).baseSpecies;
			let j = f.ownSpecies.findIndex(x => toID(x) === toID(species));
			if (j < 0) j = f.ownSpecies.findIndex(x => dex.species.get(x).baseSpecies === base);
			return sum + (j < 0 ? -20 : act[slot]![4 + j]!);
		}
		return sum;
	}, 0));
}

/** The network's ranking of `choices` for `side` (log-probabilities), from that side's view. */
export function policyScores(dir: string, state: KnownBattleState, battle: Battle, side: SideIndex, own: NetSide, megaStones: Record<SideId, Record<string, string>>, choices: string[]): number[] {
	const id = battle.sides[side]!.id as SideId;
	const f = features(state, id, own, megaStones);
	const [out] = getNet(dir).run([f]);
	return choiceLogProbs(out!, f, battle, side, choices);
}
