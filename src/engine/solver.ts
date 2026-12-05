/**
 * One-turn search: what should I do this turn?
 *
 * 1. Draw K complete guesses of the opponent's team from the OpponentModel and rebuild the
 *    battle for each (determinization).
 * 2. Narrow both sides to their most promising joint actions: score each Pokémon's actions
 *    separately against a few replies, keep the best per Pokémon, and combine.
 * 3. Simulate every remaining (ours x theirs) pair once per guess, finishing the turn
 *    (including forced switches), and score the result with the position evaluator.
 * 4. Solve the zero-sum game "we pick one mixed strategy; in each guess the opponent best
 *    responds" by regret matching. Simultaneous moves mean the answer is often a mix
 *    (e.g. Protect 60% / attack 40%).
 */
import type { Battle, PokemonSet } from '../showdown.js';
import { cloneBattle, legalChoices, sidesNeedingChoice, submit, type SideIndex } from '../sim/battle.js';
import { makeRng } from '../sim/play.js';
import type { KnownBattleState, SideId } from '../state/types.js';
import { reconstructBattle, withZoroarkAs } from './reconstruct.js';
import { evaluate } from './evaluate.js';
import type { OpponentModel } from '../belief/sets.js';
import { choiceLogProbs, features, leafState, leafValues, megaStonesOf, policyScores, type NetSide } from '../nn/evaluator.js';
import { getNet } from '../nn/sync-net.js';

export interface SolveOptions {
	/** Opponent-team guesses. */
	samples?: number;
	/** Joint actions kept per side after narrowing. */
	keep?: number;
	/** Actions kept per Pokémon when combining. */
	perSlot?: number;
	/**
	 * With network pruning, also search every action of each Pokémon at least once (its likeliest
	 * target, with the partner's likeliest action), not only the `keep` likeliest combinations:
	 * 'them' (default), 'both' or 'none'. Without it the opponent's unusual but strong replies
	 * (set up or switch while we Protect) were never in the search, so Protect looked free.
	 */
	cover?: 'them' | 'both' | 'none';
	/**
	 * Simulations per guess of their team (our options × theirs). When set, replaces `keep`: if
	 * every combination fits, all are searched; otherwise each side keeps as many as fit, the
	 * opponent first (a reply we never consider is a blind spot; a move of ours we skip only
	 * costs that move). E.g. 10000 searches every combination mid-game, ~100 per side on turn 1.
	 */
	budget?: number;
	/**
	 * Anchor the mix to the network's move prediction (KL-regularised equilibrium, as in
	 * "piKL"): each side plays prior(a)·exp(value(a)/anchor). Where the search sees real
	 * differences it overrides the prior; where its values are flat (most one-turn positions)
	 * it plays like the strong players the network learned from instead of an arbitrary tie
	 * (which leaned to Protect). In value units (-1..1); 0 = off (plain equilibrium). Needs net.
	 */
	anchor?: number;
	/**
	 * Drop options below this share of the mix before playing it (default 0.05), then renormalise.
	 * The mix's long tail is mostly unconverged noise (and, with anchoring, the network's spread):
	 * sampling it played "1% of the mix" moves in practice.
	 */
	purify?: number;
	/**
	 * Turns searched: 1 (default) or 2. With 2, each simulated turn is followed by a second one
	 * where each side considers its `width2` likeliest choices (network policy), solved as its own
	 * small game; needs `net`. `budget` then counts both turns (first-turn combinations shrink).
	 */
	depth?: 1 | 2;
	/** Choices per side on the second turn (default 6). */
	width2?: number;
	/** On the second turn, also give the opponent every action once (as `cover` does on the first). */
	cover2?: boolean;
	/** Opponent replies used while narrowing. */
	replies?: number;
	/** Regret-matching iterations. */
	iterations?: number;
	seed?: number;
	/** Trained network directory (model.onnx): used for the value and/or to pick the options searched. */
	net?: string;
	/** Score simulated positions with the network's P(win) or the hand-written evaluator (default: net if given). */
	value?: 'net' | 'heuristic';
	/** Pick the options searched by the network's policy, or by simulating against a few replies (default: net if given). */
	prune?: 'net' | 'search';
	/**
	 * After each simulated turn, play this many more turns with the network's likeliest choice
	 * for both sides before scoring (needs net; default 0: in the arena, 2-turn rollouts didn't beat 0 or 1). A one-turn search
	 * can't see that Protect only delays a KO; a short policy rollout lets the KO land.
	 */
	rollout?: number;
	/**
	 * A different model directory for the win estimate (implies value 'net'), so pruning can use the
	 * best move-prediction model and scoring the best win-estimate model (e.g. v4 for --select action, v4v for value).
	 */
	valueNet?: string;
}

export interface OptionResult {
	choice: string;
	label: string;
	/** Probability in the recommended mixed strategy. */
	p: number;
	/** Expected score of this option against the opponent's best mix (-1..1). */
	value: number;
}

export interface SolveResult {
	options: OptionResult[];
	/** Expected score of the recommended mix (-1..1). */
	value: number;
	/** What the opponent is likely to do, aggregated over guesses. */
	opponent: { label: string; p: number }[];
	samples: number;
	simulations: number;
	ms: number;
	/** A rebuilt battle the choice strings refer to (switch numbers follow its team order). */
	reference: Battle;
}

/** Play out the rest of the turn: forced switches pick the first legal option. */
function finishTurn(battle: Battle, startTurn: number) {
	let guard = 0;
	while (!battle.ended && battle.turn === startTurn && guard++ < 20) {
		const pending = sidesNeedingChoice(battle);
		if (!pending.length) break;
		for (const s of pending) {
			const o = legalChoices(battle, s);
			if (!o.length) return;
			submit(battle, s, o[0]!);
			if (battle.ended) break;
		}
	}
}

function playCell(base: Battle, me: SideIndex, mine: string, theirs: string): number {
	try {
		return playCellUnsafe(base, me, mine, theirs);
	} catch {
		return NaN; // the simulator choked on this rebuilt position; ignore the cell
	}
}

function playCellUnsafe(base: Battle, me: SideIndex, mine: string, theirs: string): number {
	const b = playLeaf(base, me, mine, theirs);
	return b ? evaluate(b, me) : NaN;
}

/** The battle after one simulated turn (undefined if the simulator can't play it). */
function playLeaf(base: Battle, me: SideIndex, mine: string, theirs: string): Battle | undefined {
	try {
		const b = cloneBattle(base);
		const turn = b.turn;
		const them = (1 - me) as SideIndex;
		if (!submit(b, me, mine)) return undefined;
		if (!b.ended && b.sides[them]!.activeRequest && !b.sides[them]!.isChoiceDone()) {
			if (!submit(b, them, theirs)) return undefined;
		}
		finishTurn(b, turn);
		return b;
	} catch {
		return undefined;
	}
}

/** Human-readable label for a joint choice ("Garchomp: Earthquake; Incineroar: Fake Out → Kingambit"). */
export function describeChoice(battle: Battle, side: SideIndex, choice: string): string {
	const s = battle.sides[side]!;
	const foe = s.foe;
	return choice.split(', ').map((part, slot) => {
		const mon = s.active[slot];
		const name = mon?.name ?? `slot ${slot + 1}`;
		const m = /^move (\d)(?: (-?\d))?( mega)?$/.exec(part);
		if (m) {
			const move = mon?.moveSlots[Number(m[1]) - 1]?.move ?? `move ${m[1]}`;
			let target = '';
			if (m[2]) {
				const loc = Number(m[2]);
				const t = loc > 0 ? foe.active[loc - 1] : s.active[-loc - 1];
				target = ` → ${t?.name ?? `slot ${Math.abs(loc)}`}${loc < 0 ? ' (ally)' : ''}`;
			}
			return `${name}: ${m[3] ? 'Mega Evolve + ' : ''}${move}${target}`;
		}
		const sw = /^switch (\d)$/.exec(part);
		if (sw) return `${name}: switch to ${s.pokemon[Number(sw[1]) - 1]?.name ?? '?'}`;
		return `${name}: ${part}`;
	}).join('; ');
}

/**
 * Narrowing a side's joint choices: score each Pokémon's actions separately, keep the best few per
 * Pokémon, and combine. `narrowProbes` lists the joint choices whose scores are needed (one per
 * Pokémon action, paired with the first legal choice containing it); none if no narrowing is needed.
 */
function narrowProbes(legal: string[], keep: number): string[] {
	if (legal.length <= keep) return [];
	const nSlots = legal[0]!.split(', ').length;
	const out = new Set<string>();
	for (let slot = 0; slot < nSlots; slot++) {
		const seen = new Set<string>();
		for (const c of legal) {
			const a = c.split(', ')[slot]!;
			if (!seen.has(a)) { seen.add(a); out.add(c); }
		}
	}
	return [...out];
}

function narrowPick(legal: string[], score: (choice: string) => number, perSlot: number, keep: number): string[] {
	if (legal.length <= keep) return legal;
	const parts = legal.map(c => c.split(', '));
	const nSlots = parts[0]!.length;
	const best: string[][] = [];
	for (let slot = 0; slot < nSlots; slot++) {
		const actions = [...new Set(parts.map(p => p[slot]!))];
		const scored = actions.map(a => {
			const joint = legal.find(c => c.split(', ')[slot] === a)!;
			return { a, v: score(joint) };
		}).sort((x, y) => y.v - x.v);
		best.push(scored.slice(0, perSlot).map(x => x.a));
	}
	const combos = legal.filter(c => c.split(', ').every((a, slot) => best[slot]!.includes(a)));
	if (combos.length <= keep) return combos;
	const rank = new Map(combos.map(c => [c, c.split(', ').reduce((s, a, slot) => s + best[slot]!.indexOf(a), 0)]));
	return combos.sort((x, y) => rank.get(x)! - rank.get(y)!).slice(0, keep);
}

/** Regret matching for "one mix for us vs a best-responding opponent in each guess". */
function solveGame(matrices: number[][][], weights: number[], iterations: number) {
	const n = matrices[0]!.length;
	const regretX = new Array(n).fill(0);
	const sumX = new Array(n).fill(0);
	const regretY = matrices.map(m => new Array(m[0]!.length).fill(0));
	const sumY = matrices.map(m => new Array(m[0]!.length).fill(0));
	const strat = (r: number[]) => {
		const pos = r.map(x => Math.max(0, x));
		const t = pos.reduce((a, b) => a + b, 0);
		return t > 0 ? pos.map(x => x / t) : r.map(() => 1 / r.length);
	};
	for (let it = 0; it < iterations; it++) {
		const x = strat(regretX);
		const ys = regretY.map(strat);
		const u = new Array(n).fill(0); // our payoff per option vs current opponent mixes
		matrices.forEach((m, k) => {
			const y = ys[k]!;
			const w = weights[k]!;
			for (let i = 0; i < n; i++) {
				let v = 0;
				for (let j = 0; j < y.length; j++) v += m[i]![j]! * y[j]!;
				u[i] += w * v;
			}
			// Opponent (minimiser) in guess k.
			const uy = y.map((_, j) => { let v = 0; for (let i = 0; i < n; i++) v += m[i]![j]! * x[i]!; return -v; });
			const ey = uy.reduce((s, v, j) => s + v * y[j]!, 0);
			for (let j = 0; j < y.length; j++) regretY[k]![j] += uy[j]! - ey;
			for (let j = 0; j < y.length; j++) sumY[k]![j] += y[j]!;
		});
		const ex = u.reduce((s, v, i) => s + v * x[i]!, 0);
		for (let i = 0; i < n; i++) { regretX[i] += u[i]! - ex; sumX[i] += x[i]!; }
	}
	const xs = sumX.map(v => v / iterations);
	const ys = sumY.map(s => s.map(v => v / iterations));
	const values = new Array(n).fill(0);
	matrices.forEach((m, k) => {
		for (let i = 0; i < n; i++) {
			let v = 0;
			for (let j = 0; j < ys[k]!.length; j++) v += m[i]![j]! * ys[k]![j]!;
			values[i] += weights[k]! * v;
		}
	});
	const value = values.reduce((s, v, i) => s + v * xs[i]!, 0);
	return { x: xs, ys, values, value };
}

/**
 * KL-regularised equilibrium ("piKL-hedge" with a fixed temperature): each side's mix is
 * prior·exp(average payoff so far / lambda), iterated; the second half is averaged. Log-priors
 * are unnormalised log-probabilities from the network.
 */
export function solveAnchored(matrices: number[][][], weights: number[], iterations: number, priorX: number[], priorsY: number[][], lambda: number) {
	const n = matrices[0]!.length;
	const softmax = (logits: number[]) => { const m = Math.max(...logits); const e = logits.map(l => Math.exp(l - m)); const t = e.reduce((a, b) => a + b, 0); return e.map(v => v / t); };
	let x = softmax(priorX);
	let ys = priorsY.map(softmax);
	const avgX = new Array(n).fill(0);
	const avgY = matrices.map(m => new Array(m[0]!.length).fill(0));
	const sumX = new Array(n).fill(0);
	const sumY = matrices.map(m => new Array(m[0]!.length).fill(0));
	let counted = 0;
	for (let t = 1; t <= iterations; t++) {
		const u = new Array(n).fill(0);
		matrices.forEach((m, k) => {
			const y = ys[k]!;
			for (let i = 0; i < n; i++) { let v = 0; for (let j = 0; j < y.length; j++) v += m[i]![j]! * y[j]!; u[i] += weights[k]! * v; }
			for (let j = 0; j < y.length; j++) { let v = 0; for (let i = 0; i < n; i++) v += m[i]![j]! * x[i]!; avgY[k]![j] += (-v - avgY[k]![j]) / t; }
		});
		for (let i = 0; i < n; i++) avgX[i] += (u[i]! - avgX[i]) / t;
		x = softmax(priorX.map((l, i) => l + avgX[i]! / lambda));
		ys = priorsY.map((py, k) => softmax(py.map((l, j) => l + avgY[k]![j]! / lambda)));
		if (t > iterations / 2) {
			counted++;
			for (let i = 0; i < n; i++) sumX[i] += x[i]!;
			ys.forEach((y, k) => y.forEach((v, j) => { sumY[k]![j] += v; }));
		}
	}
	const xs = sumX.map(v => v / counted);
	const yAvg = sumY.map(s => s.map(v => v / counted));
	const values = new Array(n).fill(0);
	matrices.forEach((m, k) => {
		for (let i = 0; i < n; i++) { let v = 0; for (let j = 0; j < yAvg[k]!.length; j++) v += m[i]![j]! * yAvg[k]![j]!; values[i] += weights[k]! * v; }
	});
	return { x: xs, ys: yAvg, values, value: values.reduce((s, v, i) => s + v * xs[i]!, 0) };
}

export interface SolveInput {
	state: KnownBattleState;
	me: SideId;
	/** The four we brought. */
	myTeam: PokemonSet[];
	model: OpponentModel;
	options?: SolveOptions;
	/** Which of our active slots hold our own Zoroark, when we know (the log only shows its disguise). */
	ownZoroark?: { slot: number; isZoroark: boolean }[];
	/** All six of our sets (preview order not needed), for the network's view of our team. Default: the four brought. */
	fullTeam?: PokemonSet[];
	/** Our Pokémon the network should treat as brought (team species). Default: myTeam. */
	brought?: string[];
}

/** One simulated turn: in guess k, we play `mine` and they play `theirs`. */
export type Cell = [k: number, mine: string, theirs: string];

/** A guess of the opponent's team, with what's needed to rebuild the battle for it (anywhere). */
export interface Determinization {
	state: KnownBattleState;
	teams: Record<SideId, PokemonSet[]>;
	seed: number;
	/** Score cells with this network (model directory) instead of the hand-written evaluator. */
	net?: { dir: string; own: NetSide };
	/** Play this many turns with the network's policy (model directory) after the searched turn. */
	rollout?: { dir: string; own: NetSide; turns: number };
	/** Search a second turn after each cell: `width` likeliest choices per side (network model directory). */
	depth2?: { dir: string; own: NetSide; width: number; cover?: boolean };
}

/** Simulate cells: in-process, or spread over worker threads (see pool.ts). Results in order. */
export type CellRunner = (cells: Cell[]) => number[] | Promise<number[]>;

/** Score one cell on a rebuilt battle (NaN when the simulator can't play it). */
export function runCell(battles: Battle[], me: SideIndex, cell: Cell): number {
	return playCell(battles[cell[0]]!, me, cell[1], cell[2]);
}

/** Score a batch of cells: with the network if the guesses carry one (batched), else one by one. */
export function runCells(battles: Battle[], me: SideIndex, cells: Cell[], dets?: Determinization[]): number[] {
	const net = dets?.[0]?.net, ro = dets?.[0]?.rollout, d2 = dets?.[0]?.depth2;
	if (!net && !ro && !d2) return cells.map(c => runCell(battles, me, c));
	const meId: SideId = me === 0 ? 'p1' : 'p2', themId: SideId = me === 0 ? 'p2' : 'p1';
	const values = new Array<number>(cells.length).fill(NaN);
	const byGuess = new Map<number, number[]>();
	cells.forEach((c, i) => { const l = byGuess.get(c[0]) ?? []; l.push(i); byGuess.set(c[0], l); });
	for (const [k, idx] of byGuess) {
		const det = dets![k]!;
		let leaves = idx.map(i => playLeaf(battles[k]!, me, cells[i]![1], cells[i]![2]));
		if (ro) leaves = rolloutLeaves(leaves, det, me, ro);
		const score = (bs: (Battle | undefined)[]): number[] => {
			if (!net) return bs.map(b => (b ? evaluate(b, me) : NaN));
			const megas = megaStonesOf({ [meId]: net.own.sets, [themId]: det.teams[themId] });
			return leafValues(net.dir, det.state, meId, net.own, megas, bs);
		};
		(d2 ? secondTurnValues(leaves, det, me, d2, score) : score(leaves)).forEach((v, j) => { values[idx[j]!] = v; });
	}
	return values;
}

/**
 * Depth 2: the value of each leaf is the equilibrium value of the next turn, searched with the
 * `width` likeliest choices per side (network policy, one batched call for all leaves) and its
 * cells scored by `score`. Leaves that ended or can't be continued are scored directly.
 */
export function secondTurnValues(leaves: (Battle | undefined)[], det: Determinization, me: SideIndex, d2: { dir: string; own: NetSide; width: number; cover?: boolean }, score: (bs: (Battle | undefined)[]) => number[]): number[] {
	const meId: SideId = me === 0 ? 'p1' : 'p2', themId: SideId = me === 0 ? 'p2' : 'p1';
	const them = (1 - me) as SideIndex;
	const sides = { [meId]: d2.own, [themId]: { sets: det.teams[themId], brought: det.teams[themId].map(s => s.species) } } as Record<SideId, NetSide>;
	const megas = megaStonesOf({ [meId]: d2.own.sets, [themId]: det.teams[themId] });
	const jobs: { leaf: number; side: SideIndex; legal: string[]; f: ReturnType<typeof features> }[] = [];
	leaves.forEach((b, i) => {
		if (!b || b.ended) return;
		try {
			const pending = sidesNeedingChoice(b);
			if (!pending.includes(me) || !pending.includes(them)) return;
			const state = leafState(det.state, b, meId);
			for (const side of [me, them]) {
				const legal = legalChoices(b, side);
				if (!legal.length) return;
				const id: SideId = side === 0 ? 'p1' : 'p2';
				jobs.push({ leaf: i, side, legal, f: features(state, id, sides[id], megas) });
			}
		} catch { /* scored directly */ }
	});
	const options = new Map<number, Partial<Record<SideIndex, string[]>>>();
	if (jobs.length) {
		const outs = getNet(d2.dir).run(jobs.map(j => j.f));
		jobs.forEach((j, n) => {
			const scores = choiceLogProbs(outs[n]!, j.f, leaves[j.leaf]!, j.side, j.legal);
			const o = options.get(j.leaf) ?? {};
			o[j.side] = diversePick(j.legal, scores, d2.width, 3, !!d2.cover && j.side !== me);
			options.set(j.leaf, o);
		});
	}
	const children: (Battle | undefined)[] = [];
	const shape = new Map<number, [rows: number, cols: number, start: number]>();
	for (const [i, o] of options) {
		const mine = o[me], theirs = o[them];
		if (!mine?.length || !theirs?.length) continue;
		shape.set(i, [mine.length, theirs.length, children.length]);
		for (const a of mine) for (const t of theirs) children.push(playLeaf(leaves[i]!, me, a, t));
	}
	const childValues = children.length ? score(children) : [];
	const direct = score(leaves.map((b, i) => (shape.has(i) ? undefined : b)));
	return leaves.map((_, i) => {
		const sh = shape.get(i);
		if (!sh) return direct[i]!;
		const [rows, cols, start] = sh;
		const cell = (r: number, c: number) => childValues[start + r * cols + c]!;
		const ok: number[] = [];
		for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (Number.isFinite(cell(r, c))) ok.push(cell(r, c));
		if (!ok.length) return NaN;
		const fill = ok.reduce((a, b) => a + b, 0) / ok.length;
		const m = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => (Number.isFinite(cell(r, c)) ? cell(r, c) : fill)));
		return solveGame([m], [1], 300).value;
	});
}

/**
 * Advance each leaf by up to `turns` turns, both sides playing the network's likeliest choice
 * (one batched network call per turn for all leaves). Leaves the simulator or parser can't
 * continue become undefined (their cells are ignored, as when a turn can't be simulated).
 */
export function rolloutLeaves(leaves: (Battle | undefined)[], det: Determinization, me: SideIndex, ro: { dir: string; own: NetSide; turns: number }): (Battle | undefined)[] {
	const out = [...leaves];
	const meId: SideId = me === 0 ? 'p1' : 'p2', themId: SideId = me === 0 ? 'p2' : 'p1';
	const sides: Record<SideId, NetSide> = {
		[meId]: ro.own,
		[themId]: { sets: det.teams[themId], brought: det.teams[themId].map(s => s.species) },
	} as Record<SideId, NetSide>;
	const megas = megaStonesOf({ [meId]: ro.own.sets, [themId]: det.teams[themId] });
	for (let t = 0; t < ro.turns; t++) {
		const jobs: { leaf: number; side: SideIndex; legal: string[]; f: ReturnType<typeof features> }[] = [];
		out.forEach((b, i) => {
			if (!b || b.ended) return;
			try {
				const state = leafState(det.state, b, meId);
				for (const side of sidesNeedingChoice(b)) {
					const legal = legalChoices(b, side);
					if (!legal.length) continue;
					const id: SideId = side === 0 ? 'p1' : 'p2';
					jobs.push({ leaf: i, side, legal, f: features(state, id, sides[id], megas) });
				}
			} catch {
				out[i] = undefined;
			}
		});
		if (!jobs.length) break;
		const outs = getNet(ro.dir).run(jobs.map(j => j.f));
		const picks = new Map<number, [SideIndex, string][]>();
		jobs.forEach((j, n) => {
			if (!out[j.leaf]) return;
			const scores = choiceLogProbs(outs[n]!, j.f, out[j.leaf]!, j.side, j.legal);
			let best = 0;
			scores.forEach((v, c) => { if (v > scores[best]!) best = c; });
			const l = picks.get(j.leaf) ?? [];
			l.push([j.side, j.legal[best]!]);
			picks.set(j.leaf, l);
		});
		for (const [i, choices] of picks) {
			const b = out[i]!;
			try {
				const turn = b.turn;
				for (const [side, choice] of choices) if (!b.ended && !submit(b, side, choice)) throw new Error('rejected');
				finishTurn(b, turn);
			} catch {
				out[i] = undefined;
			}
		}
	}
	return out;
}

/** Rebuild the battle for a determinization (same seed, same battle: worker threads rely on it). */
/** The position rebuilt for one guess of their team, without searching (for scoring a policy on it). */
export function rebuildPosition(input: SolveInput): Battle {
	return prepare({ ...input, options: { ...input.options, samples: 1 } }).battles[0]!;
}

export function buildDeterminization(d: Determinization): Battle {
	return reconstructBattle({ state: d.state, teams: d.teams, seed: d.seed }).battle;
}

interface Prepared {
	o: Required<SolveOptions>;
	/** Network log-probabilities per `${guess}|${side}` and choice (filled by netPick). */
	prior: Map<string, Map<string, number>>;
	me: SideIndex;
	them: SideIndex;
	dets: Determinization[];
	battles: Battle[];
	rng: () => number;
	t0: number;
	own: NetSide;
}

/** Draw the guesses of their team and rebuild the battle for each. */
function prepare(input: SolveInput): Prepared {
	const t0 = performance.now();
	const o = { samples: 6, keep: 12, perSlot: 4, cover: 'them', anchor: 0, purify: 0.05, depth: 1, width2: 6, cover2: false, replies: 4, iterations: 3000, seed: 1, net: '', ...input.options } as Required<SolveOptions>;
	if (o.valueNet) o.value = 'net';
	// The model picked for move prediction (--select action) has an overfit win estimate, so a
	// --net alone scores with the formula; the win estimate comes from --value-net (or --value net).
	o.value ??= 'heuristic';
	o.prune ??= o.net ? 'net' : 'search';
	o.rollout ??= 0;
	if (o.rollout > 0 && !o.net) throw new Error('rollout needs options.net (a model directory)');
	if (o.depth === 2 && !o.net) throw new Error('depth 2 needs options.net (a model directory)');
	if (((o.value === 'net' && !o.valueNet) || o.prune === 'net') && !o.net) throw new Error('value/prune "net" needs options.net (a model directory)');
	const own: NetSide = { sets: input.fullTeam ?? input.myTeam, brought: input.brought ?? input.myTeam.map(s => s.species) };
	const rng = makeRng(o.seed);
	const me: SideIndex = input.me === 'p1' ? 0 : 1;
	const them = (1 - me) as SideIndex;
	const themId: SideId = input.me === 'p1' ? 'p2' : 'p1';
	const dets: Determinization[] = [];
	const battles: Battle[] = [];
	for (let k = 0; k < o.samples; k++) {
		const sample = input.model.sampleTeam();
		if (sample.sets.length === 0) continue;
		let state = input.model.withOwnZoroark(input.state, input.ownZoroark);
		if (sample.zoroarkIdent) {
			const zoro = sample.sets.find(s => s.species.startsWith('Zoroark'));
			if (zoro) state = withZoroarkAs(state, themId, sample.zoroarkIdent, zoro.species);
		}
		const det: Determinization = { state, teams: { [input.me]: input.myTeam, [themId]: sample.sets } as Record<SideId, PokemonSet[]>, seed: o.seed * 1000 + k };
		if (o.value === 'net') det.net = { dir: o.valueNet || o.net, own };
		if (o.rollout > 0) det.rollout = { dir: o.net, own, turns: o.rollout };
		if (o.depth === 2) det.depth2 = { dir: o.net, own, width: o.width2, cover: o.cover2 };
		try {
			const battle = buildDeterminization(det);
			if (legalChoices(battle, me).length && legalChoices(battle, them).length) { dets.push(det); battles.push(battle); }
		} catch {
			// A guess the simulator can't represent: skip it.
		}
	}
	if (!battles.length) throw new Error('Could not rebuild the battle for any guess of their team');
	return { o, me, them, dets, battles, rng, t0, own, prior: new Map() };
}

/** The `keep` choices the network rates highest for `side` in guess k (from that side's view). */
function netPick(p: Prepared, k: number, side: SideIndex, legal: string[], keep = p.o.keep): string[] {
	if (legal.length <= keep && !p.o.anchor) return legal;
	if (legal.length <= keep) keep = legal.length;
	const det = p.dets[k]!;
	const sideId: SideId = side === 0 ? 'p1' : 'p2', other: SideId = side === 0 ? 'p2' : 'p1';
	const own: NetSide = side === p.me ? p.own : { sets: det.teams[sideId], brought: det.teams[sideId].map(s => s.species) };
	const megas = megaStonesOf({ [sideId]: own.sets, [other]: side === p.me ? det.teams[other] : p.own.sets });
	const scores = policyScores(p.o.net, det.state, p.battles[k]!, side, own, megas, legal);
	p.prior.set(`${k}|${side}`, new Map(legal.map((c, i) => [c, scores[i]!])));
	const cover = p.o.cover === 'both' || (p.o.cover === 'them' && side !== p.me);
	return diversePick(legal, scores, keep, p.o.perSlot, cover);
}

/**
 * The `keep` joint choices to search, from the network's log-probabilities, without letting
 * actions that come in one variant crowd out those that come in many. Protect or a switch is a
 * single option, while an attack is split across targets and Mega, so ranking whole choices
 * filled the list with Protect/switch combinations and the search never saw an attack.
 * Instead: per Pokémon, its `perSlot` likeliest actions (move or switch-in, probability summed
 * over targets and Mega); every combination of those (attack + attack included), each with its
 * likeliest target/Mega variant, ranked by the actions' summed probabilities. With `cover`, then
 * add each Pokémon's remaining actions once (best-scoring joint choice containing it).
 */
export function diversePick(legal: string[], scores: number[], keep: number, perSlot: number, cover = false): string[] {
	if (legal.length <= keep) return legal;
	const picked = topCombos(legal, scores, keep, perSlot);
	if (!cover) return picked.map(i => legal[i]!);
	const actionOf = (part: string) => /^(move \d|switch \d)/.exec(part)?.[1] ?? part;
	const parts = legal.map(c => c.split(', ').map(actionOf));
	const best = new Map<string, number>(); // "slot|action" -> best-scoring legal choice with it
	parts.forEach((p, i) => p.forEach((a, s) => { const key = `${s}|${a}`; const j = best.get(key); if (j === undefined || scores[i]! > scores[j]!) best.set(key, i); }));
	const covered = new Set(picked.flatMap(i => parts[i]!.map((a, s) => `${s}|${a}`)));
	const extra = [...best].filter(([key]) => !covered.has(key)).map(([, i]) => i).sort((a, b) => scores[b]! - scores[a]!);
	for (const i of extra) {
		if (parts[i]!.every((a, s) => covered.has(`${s}|${a}`))) continue; // an earlier extra covered it
		picked.push(i);
		parts[i]!.forEach((a, s) => covered.add(`${s}|${a}`));
	}
	return picked.map(i => legal[i]!);
}

function topCombos(legal: string[], scores: number[], keep: number, perSlot: number): number[] {
	const actionOf = (part: string) => /^(move \d|switch \d)/.exec(part)?.[1] ?? part;
	const parts = legal.map(c => c.split(', ').map(actionOf));
	const slots = Math.max(...parts.map(p => p.length));
	const lse = (xs: number[]) => { const m = Math.max(...xs); return m + Math.log(xs.reduce((t, x) => t + Math.exp(x - m), 0)); };
	const mass: Map<string, number>[] = [];
	for (let s = 0; s < slots; s++) {
		const by = new Map<string, number[]>();
		parts.forEach((p, i) => { const a = p[s]; if (a !== undefined) { const l = by.get(a) ?? []; l.push(scores[i]!); by.set(a, l); } });
		mass.push(new Map([...by].map(([a, ss]) => [a, lse(ss)] as const).sort((x, y) => y[1] - x[1]).slice(0, perSlot)));
	}
	// Best variant of each combination of top actions.
	const combos = new Map<string, { i: number; value: number }>();
	parts.forEach((p, i) => {
		if (!p.every((a, s) => mass[s]!.has(a))) return;
		const key = p.join(', ');
		const cur = combos.get(key);
		if (!cur || scores[i]! > scores[cur.i]!) combos.set(key, { i, value: p.reduce((t, a, s) => t + mass[s]!.get(a)!, 0) });
	});
	const picked = [...combos.values()].sort((a, b) => b.value - a.value).slice(0, keep).map(c => c.i);
	if (picked.length < keep) {
		for (const i of legal.map((_, j) => j).sort((a, b) => scores[b]! - scores[a]!)) {
			if (picked.length >= keep) break;
			if (!picked.includes(i)) picked.push(i);
		}
	}
	return picked;
}

/** How many of each side's choices to search: `keep` each, or as many as `budget` allows (theirs first). */
export function searchSizes(o: { keep: number; budget?: number }, mine: number, theirs: number): { mine: number; theirs: number } {
	if (!o.budget) return { mine: o.keep, theirs: o.keep };
	if (mine * theirs <= o.budget) return { mine, theirs };
	let t = Math.min(theirs, Math.max(o.keep, Math.floor(Math.sqrt(o.budget * 2))));
	const m = Math.min(mine, Math.max(o.keep, Math.floor(o.budget / t)));
	t = Math.min(theirs, Math.max(t, Math.floor(o.budget / m)));
	return { mine: m, theirs: t };
}

/**
 * The search as a sequence of batches: each `yield` hands over cells to simulate and receives
 * their scores, so the same search runs in-process or across worker threads.
 */
function* search(p: Prepared): Generator<Cell[], SolveResult, number[]> {
	const { o, me, them, battles, rng } = p;
	const weights = battles.map(() => 1 / battles.length);
	const myLegal = legalChoices(battles[0]!, me);
	let simulations = 0;
	const meanOf = (values: number[]) => {
		const ok = values.filter(v => !Number.isNaN(v));
		return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : -Infinity;
	};

	// 1. Narrow our options against a few random replies per guess.
	const replies = battles.map(b => {
		const legal = legalChoices(b, them);
		return Array.from({ length: Math.min(o.replies, legal.length) }, () => legal[Math.floor(rng() * legal.length)]!);
	});
	const probesMine = o.prune === 'net' ? [] : narrowProbes(myLegal, o.keep);
	const cells1: Cell[] = probesMine.flatMap(c => battles.flatMap((_, k) => replies[k]!.map(r => [k, c, r] as Cell)));
	const v1 = cells1.length ? yield cells1 : [];
	simulations += cells1.length;
	const byChoice = new Map<string, number[]>();
	cells1.forEach((cell, i) => { const a = byChoice.get(cell[1]) ?? []; a.push(v1[i]!); byChoice.set(cell[1], a); });
	const theirLegal = battles.map(b => legalChoices(b, them));
	// With depth 2 every first-turn cell costs up to width2² second-turn simulations.
	const keeps = searchSizes(o.depth === 2 && o.budget ? { ...o, budget: Math.max(1, Math.floor(o.budget / (o.width2 * o.width2))) } : o, myLegal.length, Math.max(...theirLegal.map(l => l.length)));
	const mine = o.prune === 'net' ? netPick(p, 0, me, myLegal, keeps.mine) : narrowPick(myLegal, c => meanOf(byChoice.get(c) ?? []), o.perSlot, o.keep);

	// 2. Narrow theirs in each guess against our best few.
	const probes = mine.slice(0, Math.min(3, mine.length));
	const cells2: Cell[] = o.prune === 'net' ? [] : theirLegal.flatMap((legal, k) => narrowProbes(legal, o.keep).flatMap(c => probes.map(m => [k, m, c] as Cell)));
	const v2 = cells2.length ? yield cells2 : [];
	simulations += cells2.length;
	const theirScore = new Map<string, number>(); // key k|choice -> sum of -value (NaN as 0)
	cells2.forEach((cell, i) => { const key = `${cell[0]}|${cell[2]}`; theirScore.set(key, (theirScore.get(key) ?? 0) - (v2[i]! || 0)); });
	const theirs = theirLegal.map((legal, k) => o.prune === 'net' ? netPick(p, k, them, legal, keeps.theirs) : narrowPick(legal, c => (theirScore.get(`${k}|${c}`) ?? 0) / probes.length, o.perSlot, o.keep));

	// 3. Payoff matrices.
	const cells3: Cell[] = battles.flatMap((_, k) => mine.flatMap(m => theirs[k]!.map(t => [k, m, t] as Cell)));
	const v3 = yield cells3;
	simulations += cells3.length;
	let idx = 0;
	const matrices = battles.map((_, k) => mine.map(() => theirs[k]!.map(() => { const v = v3[idx++]!; return Number.isNaN(v) ? 0 : v; })));

	// 4. Solve.
	const anchored = o.anchor > 0 && o.prune === 'net';
	const priorOf = (k: number, side: SideIndex, choices: string[]) => {
		const m = p.prior.get(`${k}|${side}`);
		return choices.map(c => m?.get(c) ?? -20);
	};
	const sol = anchored
		? solveAnchored(matrices, weights, o.iterations, priorOf(0, me, mine), theirs.map((t, k) => priorOf(k, them, t)), o.anchor)
		: solveGame(matrices, weights, o.iterations);
	const options = mine.map((choice, i) => ({ choice, label: describeChoice(battles[0]!, me, choice), p: sol.x[i]!, value: sol.values[i]! }))
		.sort((a, b) => b.p - a.p || b.value - a.value);
	purifyMix(options, o.purify);
	const opp = new Map<string, number>();
	battles.forEach((b, k) => theirs[k]!.forEach((t, j) => {
		const label = describeChoice(b, them, t);
		opp.set(label, (opp.get(label) ?? 0) + weights[k]! * sol.ys[k]![j]!);
	}));
	const opponent = [...opp].map(([label, p]) => ({ label, p })).sort((a, b) => b.p - a.p).slice(0, 8);
	return { options, value: sol.value, opponent, samples: battles.length, simulations, ms: performance.now() - p.t0, reference: battles[0]! };
}

/** Zero the shares below `min` (keeping the largest) and renormalise, in place. */
export function purifyMix(options: { p: number }[], min: number): void {
	if (!(min > 0) || !options.length) return;
	const top = Math.max(...options.map(o => o.p));
	for (const o of options) if (o.p < min && o.p < top) o.p = 0;
	const t = options.reduce((a, o) => a + o.p, 0);
	for (const o of options) o.p = t > 0 ? o.p / t : 1 / options.length;
}

/** One-turn search in this thread. */
export function solveTurn(input: SolveInput): SolveResult {
	const p = prepare(input);
	const gen = search(p);
	let step = gen.next();
	while (!step.done) step = gen.next(runCells(p.battles, p.me, step.value, p.dets));
	return step.value;
}

/**
 * One-turn search with the simulations spread over a pool of worker threads (same result as
 * `solveTurn` for the same input and seed).
 */
export async function solveTurnParallel(input: SolveInput, pool: { setup(dets: Determinization[], me: SideIndex): CellRunner }): Promise<SolveResult> {
	const p = prepare(input);
	const run = pool.setup(p.dets, p.me);
	const gen = search(p);
	let step = gen.next();
	while (!step.done) step = gen.next(await run(step.value));
	const res = step.value;
	res.ms = performance.now() - p.t0;
	return res;
}

/** A possible replacement after a faint: the choice string, and who goes into which slot. */
export interface ReplacementOption {
	choice: string;
	slots: { slot: number; set: PokemonSet; hp?: number; maxHp?: number; status?: string }[];
}

/**
 * The known state as it would be at the start of next turn if these replacements came in
 * (the opponent's own replacements, if any, are unknown and left out).
 */
export function stateWithReplacements(state: KnownBattleState, me: SideId, slots: ReplacementOption['slots']): KnownBattleState {
	const out = structuredClone(state);
	const side = out.sides[me];
	for (const r of slots) {
		const ident = `${me}: ${r.set.name}`;
		let mon = side.pokemon.find(p => p.ident === ident) ?? side.pokemon.find(p => !p.seen && p.teamSpecies === r.set.species);
		if (!mon) {
			mon = {
				ident, side: me, name: r.set.name, species: r.set.species, teamSpecies: r.set.species, permanentSpecies: r.set.species,
				level: r.set.level || 50, gender: '', hp: r.hp ?? 100, maxHp: r.maxHp ?? 100, status: '', boosts: {}, volatiles: {},
				fainted: false, activeSlot: null, seen: true, megaEvolved: false, moves: {}, item: { swapped: false },
			} as KnownBattleState['sides'][SideId]['pokemon'][number];
			side.pokemon.push(mon);
		}
		const old = side.pokemon.find(p => p.ident === side.active[r.slot]);
		if (old) old.activeSlot = null;
		if (r.hp !== undefined) { mon.hp = r.hp; mon.maxHp = r.maxHp ?? mon.maxHp; }
		if (r.status !== undefined) mon.status = r.status as never;
		Object.assign(mon, { activeSlot: r.slot, seen: true, switchedInTurn: state.turn, boosts: {}, volatiles: {}, lastMove: undefined, lastMoveTurn: undefined });
		mon.stint = { timesAttacked: 0, moves: {}, faintedAllies: side.pokemon.filter(p => p.fainted).length };
		side.active[r.slot] = mon.ident;
	}
	out.turn = state.turn + 1;
	return out;
}

/**
 * After a faint: score each replacement by searching the next turn from the position it leads to,
 * and pick the best (in-process, or on a worker pool).
 */
export async function chooseReplacement(input: ReplacementInput & { pool?: Parameters<typeof solveTurnParallel>[1] }): Promise<ReplacementResult> {
	const values: { choice: string; value: number }[] = [];
	for (const [r, sub] of replacementSearches(input)) {
		try { values.push({ choice: r.choice, value: (input.pool ? await solveTurnParallel(sub, input.pool) : solveTurn(sub)).value }); } catch { values.push({ choice: r.choice, value: -Infinity }); }
	}
	return pickReplacement(input, values);
}

/** Same, in this thread. */
export function chooseReplacementSync(input: ReplacementInput): ReplacementResult {
	const values: { choice: string; value: number }[] = [];
	for (const [r, sub] of replacementSearches(input)) {
		try { values.push({ choice: r.choice, value: solveTurn(sub).value }); } catch { values.push({ choice: r.choice, value: -Infinity }); }
	}
	return pickReplacement(input, values);
}

export type ReplacementInput = Omit<SolveInput, 'state'> & { state: KnownBattleState; replacements: ReplacementOption[] };
export interface ReplacementResult {
	/** The best replacement, or undefined if none could be searched (use a fallback). */
	choice?: string;
	values: { choice: string; value: number }[];
}

function replacementSearches(input: ReplacementInput): [ReplacementOption, SolveInput][] {
	if (input.replacements.length <= 1) return [];
	return input.replacements.map(r => [r, { ...input, state: stateWithReplacements(input.state, input.me, r.slots), options: { samples: 3, keep: 8, perSlot: 3, replies: 2, iterations: 1000, ...input.options } }]);
}

function pickReplacement(input: ReplacementInput, values: { choice: string; value: number }[]): ReplacementResult {
	if (input.replacements.length === 1) return { choice: input.replacements[0]!.choice, values };
	values.sort((a, b) => b.value - a.value);
	return { choice: values[0] && values[0].value > -Infinity ? values[0].choice : undefined, values };
}
