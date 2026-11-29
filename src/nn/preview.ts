/**
 * Team preview with the network: for every bring (four, with a lead pair) of ours against every
 * lead pair of theirs, the network's P(win) for the position at the start of turn 1, as a player
 * would see it. That's the first position of every game it was trained on.
 *
 * Each pair of leads is played out by the simulator up to turn 1 (switch-in abilities, weather,
 * Intimidate... exactly as Showdown runs them), against a few guesses of their sets drawn from the
 * opponent model (which includes what earlier games of a Bo3 revealed). Their back two don't show
 * on turn 1, so their options are lead pairs; the network's value already averages over what
 * players bring behind a lead. The 90 × 15 table is solved as a simultaneous game (regret
 * matching), as the hand-written preview solver does.
 */
import { createBattle, submit } from '../sim/battle.js';
import { makeRng } from '../sim/play.js';
import { BattleLogParser, viewOfLog } from '../state/parser.js';
import type { SideId } from '../state/types.js';
import type { PokemonSet } from '../showdown.js';
import type { PreviewInput, PreviewResult } from '../engine/preview.js';
import { features, megaStonesOf } from './evaluator.js';
import { getNet } from './sync-net.js';
import type { Features } from './features.js';

export interface NetPreviewInput extends PreviewInput {
	/** Model directory (model.onnx). */
	net: string;
	/** Which side we are (the network sees the position from our side). */
	me: SideId;
	/** Guesses of their sets to average over (default 3). */
	samples?: number;
	/**
	 * Fours of ours to consider (indices into `mine`). Default: all 15. The network only sees what's
	 * been seen (layout v2), so it can't tell brings with the same leads apart: give it the brings
	 * another method chose and let it pick the leads.
	 */
	fours?: number[][];
}

export interface NetPreviewResult extends PreviewResult {
	/** Our options (indices into `mine`): the four brought and the lead pair. */
	ours: { four: number[]; leads: number[] }[];
	/** Their lead pairs (indices into `theirs`). */
	theirLeads: number[][];
	/** values[o][t]: our value in [-1, 1] (2·P(win) − 1) for our option o against their lead pair t. */
	values: number[][];
}

const choose = (n: number, k: number): number[][] => {
	const out: number[][] = [];
	const rec = (start: number, acc: number[]) => {
		if (acc.length === k) { out.push(acc); return; }
		for (let i = start; i < n; i++) rec(i + 1, [...acc, i]);
	};
	rec(0, []);
	return out;
};

export function netPreview(input: NetPreviewInput): NetPreviewResult {
	const { mine, theirs, me } = input;
	const them: SideId = me === 'p1' ? 'p2' : 'p1';
	const rng = makeRng(input.seed ?? 1);
	const nM = mine.length, nT = theirs.length;
	const ours = (input.fours ?? choose(nM, Math.min(4, nM))).flatMap(four => choose(four.length, 2).map(([i, j]) => ({ four, leads: [four[i!]!, four[j!]!].sort((a, b) => a - b) })));
	const ourLeadPairs = choose(nM, 2).filter(lp => ours.some(o => o.leads[0] === lp[0] && o.leads[1] === lp[1]));
	const theirLeads = choose(nT, 2);
	const values = ours.map(() => new Array<number>(theirLeads.length).fill(0));
	const counts = ours.map(() => new Array<number>(theirLeads.length).fill(0));
	const samples = input.samples ?? 3;
	const pickSet = (sets: { set: PokemonSet; p: number }[]) => {
		const total = sets.reduce((s, x) => s + x.p, 0);
		let r = rng() * total;
		return (sets.find(x => (r -= x.p) <= 0) ?? sets[0]!).set;
	};
	const net = getNet(input.net);
	for (let s = 0; s < samples; s++) {
		if (theirs.some(t => !t.sets.length)) break;
		const theirTeam = theirs.map(t => ({ ...pickSet(t.sets), name: t.species }));
		const megas = megaStonesOf({ [me]: mine, [them]: theirTeam });
		const feats: Features[] = [], at: [number, number][] = [];
		ourLeadPairs.forEach((lp, li) => theirLeads.forEach((tp, ti) => {
			const order = (leads: number[], n: number) => `team ${[...leads, ...[...Array(n).keys()].filter(x => !leads.includes(x))].slice(0, 4).map(x => x + 1).join('')}`;
			const teams = { [me]: mine, [them]: theirTeam } as Record<SideId, PokemonSet[]>;
			let state;
			try {
				const b = createBattle({ p1: { name: 'p1', team: teams.p1 }, p2: { name: 'p2', team: teams.p2 }, seed: 7919 * (s + 1) + 31 * li + ti, keepLog: true });
				if (!submit(b, me === 'p1' ? 0 : 1, order(lp, nM)) || !submit(b, me === 'p1' ? 1 : 0, order(tp, nT))) return;
				const p = new BattleLogParser({ perspective: me });
				for (const l of viewOfLog(b.log, me)) p.feed(l);
				state = p.state;
			} catch {
				return;
			}
			ours.forEach((o, oi) => {
				if (o.leads[0] !== lp[0] || o.leads[1] !== lp[1]) return;
				feats.push(features(state, me, { sets: mine, brought: o.four.map(i => mine[i]!.species) }, megas));
				at.push([oi, ti]);
			});
		}));
		net.run(feats).forEach((out, k) => {
			const [oi, ti] = at[k]!;
			values[oi]![ti]! += 2 * out.win - 1;
			counts[oi]![ti]!++;
		});
	}
	const payoff = values.map((row, i) => row.map((v, j) => (counts[i]![j]! ? v / counts[i]![j]! : -1)));

	// Regret matching: we maximise, they minimise.
	const iters = input.iterations ?? 3000;
	const rx = new Array(ours.length).fill(0), sx = new Array(ours.length).fill(0);
	const ry = new Array(theirLeads.length).fill(0), sy = new Array(theirLeads.length).fill(0);
	const strat = (r: number[]) => { const pos = r.map(v => Math.max(0, v)); const t = pos.reduce((a, b) => a + b, 0); return t > 0 ? pos.map(v => v / t) : r.map(() => 1 / r.length); };
	for (let it = 0; it < iters; it++) {
		const x = strat(rx), y = strat(ry);
		const ux = payoff.map(row => row.reduce((s, v, j) => s + v * y[j]!, 0));
		const uy = theirLeads.map((_, j) => -payoff.reduce((s, row, i) => s + row[j]! * x[i]!, 0));
		const ex = ux.reduce((s, v, i) => s + v * x[i]!, 0), ey = uy.reduce((s, v, j) => s + v * y[j]!, 0);
		for (let i = 0; i < ours.length; i++) { rx[i] += ux[i]! - ex; sx[i] += x[i]!; }
		for (let j = 0; j < theirLeads.length; j++) { ry[j] += uy[j]! - ey; sy[j] += y[j]!; }
	}
	const px = sx.map(v => v / iters), py = sy.map(v => v / iters);
	const value = (i: number) => payoff[i]!.reduce((s, v, j) => s + v * py[j]!, 0);
	const options = ours.map((o, i) => ({ order: [...o.leads, ...o.four.filter(x => !o.leads.includes(x))], p: px[i]!, value: value(i) }))
		.sort((a, b) => b.p - a.p || b.value - a.value);
	let r = rng();
	const pick = (options.find(o => (r -= o.p) <= 0) ?? options[0]!).order;
	const theirLikely = theirLeads.map((t, j) => ({ order: t, p: py[j]! })).filter(t => t.p > 0.01).sort((a, b) => b.p - a.p).slice(0, 5);
	return { options: options.filter(o => o.p > 0.005).slice(0, 8), pick, matchup: [], theirLikely, ours, theirLeads, values: payoff };
}
