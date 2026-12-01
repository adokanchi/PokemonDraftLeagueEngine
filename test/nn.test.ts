import { expect, it as test } from 'vitest';
import { cloneBattle, legalChoices, sidesNeedingChoice, submit } from '../src/sim/battle.js';
import { makeRng } from '../src/sim/play.js';
import { BattleLogParser, viewOfLog } from '../src/state/parser.js';
import { leafState } from '../src/nn/evaluator.js';
import { featurize, Vocab } from '../src/nn/features.js';
import { randomBattle } from './helpers.js';

test('a simulated turn seen through the parser matches parsing the whole game', () => {
	const vocab = new Vocab();
	let checked = 0;
	for (let seed = 1; seed <= 25; seed++) {
		const b = randomBattle(seed, true); const rng = makeRng(seed);
		const play = (battle: typeof b) => { for (const s of sidesNeedingChoice(battle)) { const o = legalChoices(battle, s); submit(battle, s, o[Math.floor(rng() * o.length)]!); if (battle.ended) break; } };
		while (!b.ended && b.turn < 4) play(b);
		if (b.ended) continue;
		for (const me of ['p1', 'p2'] as const) {
			const history = viewOfLog(b.log, me);
			const root = new BattleLogParser({ perspective: me });
			for (const l of history) root.feed(l);
			// One more turn on a copy (fresh log), as the search does.
			const leaf = cloneBattle(b);
			const turn = leaf.turn;
			while (!leaf.ended && leaf.turn === turn) play(leaf);
			const continued = leafState(root.state, leaf, me);
			const whole = new BattleLogParser({ perspective: me });
			for (const l of [...history, ...viewOfLog(leaf.log, me)]) whole.feed(l);
			expect(continued.turn).toBe(whole.state.turn);
			expect(JSON.stringify(continued.sides)).toBe(JSON.stringify(whole.state.sides));
			expect(JSON.stringify(continued.field)).toBe(JSON.stringify(whole.state.field));
			const sets = b.sides[me === 'p1' ? 0 : 1]!.team;
			const f1 = featurize({ state: continued, me, ownSets: sets, vocab }), f2 = featurize({ state: whole.state, me, ownSets: sets, vocab });
			expect([...f1.ints]).toEqual([...f2.ints]);
			expect([...f1.floats]).toEqual([...f2.floats]);
			checked++;
		}
	}
	expect(checked).toBeGreaterThan(30);
});

test('self-play games are featurized with the true sets', async () => {
	const { gameExamples } = await import('../src/nn/examples.js');
	const { MON_INTS } = await import('../src/nn/features.js');
	const { toID } = await import('../src/showdown.js');
	const vocab = new Vocab();
	let checked = 0;
	for (let seed = 1; seed <= 6; seed++) {
		const b = randomBattle(seed, true); const rng = makeRng(seed);
		while (!b.ended && b.turn < 20) for (const s of sidesNeedingChoice(b)) { const o = legalChoices(b, s); submit(b, s, o[Math.floor(rng() * o.length)]!); if (b.ended) break; }
		if (!b.ended) continue;
		const teams = [b.sides[0]!.team, b.sides[1]!.team] as [typeof b.sides[0]['team'], typeof b.sides[0]['team']];
		if (teams.some(t => t.some(s => /^Zoroark/.test(s.species)))) continue;
		for (const e of gameExamples(`selfplay-${seed}`, viewOfLog(b.log).join('\n'), vocab, { teams: teams as never })) {
			const team = teams[e.side === 'p1' ? 0 : 1]!;
			for (let i = 0; i < 6; i++) {
				const want = team[i]!.moves.map((m: string) => vocab.moves.indexOf(toID(m))).sort((x: number, y: number) => x - y);
				const got = [...e.features.ints.slice(i * MON_INTS.length + 3, i * MON_INTS.length + 7)].filter(x => x > 0).sort((x, y) => x - y);
				expect(got).toEqual(want);
				checked++;
			}
		}
	}
	expect(checked).toBeGreaterThan(50);
});

test('network pruning keeps attacks that are split across targets', async () => {
	const { diversePick } = await import('../src/engine/solver.js');
	// Per Pokémon: Protect 0.3, one switch 0.2, three attacks 0.5 in total, each split over 2 targets.
	const opts: [string, number][] = [['move 4', 0.3], ['switch 3', 0.2], ...[1, 2, 3].flatMap(m => [1, 2].map(t => [`move ${m} ${t}`, m === 1 ? 0.1 : 0.075] as [string, number]))];
	const legal: string[] = [], scores: number[] = [];
	for (const [x, px] of opts) for (const [y, py] of opts) { if (x === y && x.startsWith('switch')) continue; legal.push(`${x}, ${y}`); scores.push(Math.log(px * py)); }
	const picked = diversePick(legal, scores, 12, 4);
	const attacks = (c: string) => c.split(', ').filter(p => /^move [123]/.test(p)).length;
	expect(picked.some(c => attacks(c) === 2)).toBe(true); // both attack
	expect(picked.some(c => c.startsWith('move 1'))).toBe(true); // first Pokémon attacks
	expect(picked.some(c => c.endsWith('switch 3') || c.startsWith('switch 3'))).toBe(true); // switches kept too
	expect(picked).toHaveLength(12);
});

test('cover adds every action of each Pokémon at least once', async () => {
	const { diversePick } = await import('../src/engine/solver.js');
	// A rare set-up move (move 4, no target) that never makes the top combinations.
	const opts: [string, number][] = [['move 1 1', 0.3], ['move 1 2', 0.3], ['move 2 1', 0.15], ['move 2 2', 0.15], ['move 3', 0.08], ['switch 3', 0.019], ['move 4', 0.001]];
	const legal: string[] = [], scores: number[] = [];
	for (const [x, px] of opts) for (const [y, py] of opts) { if (x === y && x.startsWith('switch')) continue; legal.push(`${x}, ${y}`); scores.push(Math.log(px * py)); }
	const plain = diversePick(legal, scores, 6, 3);
	expect(plain.some(c => c.split(', ').includes('move 4'))).toBe(false);
	const covered = diversePick(legal, scores, 6, 3, true);
	for (const a of ['move 1', 'move 2', 'move 3', 'move 4', 'switch 3']) {
		for (const slot of [0, 1]) expect(covered.some(c => c.split(', ')[slot]!.startsWith(a))).toBe(true);
	}
	expect(covered.slice(0, plain.length)).toEqual(plain);
});

test('search budget: everything when it fits, the opponent first when it does not', async () => {
	const { searchSizes } = await import('../src/engine/solver.js');
	expect(searchSizes({ keep: 12 }, 100, 100)).toEqual({ mine: 12, theirs: 12 });
	expect(searchSizes({ keep: 12, budget: 10000 }, 94, 106)).toEqual({ mine: 94, theirs: 106 });
	const big = searchSizes({ keep: 12, budget: 10000 }, 174, 314);
	expect(big.mine * big.theirs).toBeLessThanOrEqual(10000);
	expect(big.theirs).toBeGreaterThan(big.mine);
	expect(big.mine).toBeGreaterThanOrEqual(12);
});

test('anchored equilibrium follows the prior when values are flat and the values when they are not', async () => {
	const { solveAnchored } = await import('../src/engine/solver.js');
	const flat = [[[0, 0], [0, 0], [0, 0]]];
	const prior = [Math.log(0.6), Math.log(0.3), Math.log(0.1)], py = [[Math.log(0.5), Math.log(0.5)]];
	const a = solveAnchored(flat, [1], 2000, prior, py, 0.03);
	expect(a.x[0]).toBeCloseTo(0.6, 2);
	expect(a.x[2]).toBeCloseTo(0.1, 2);
	const clear = [[[-0.5, -0.5], [0.5, 0.5], [-0.5, -0.5]]]; // option 2 is far better whatever they do
	const b = solveAnchored(clear, [1], 2000, prior, py, 0.03);
	expect(b.x[1]).toBeGreaterThan(0.99);
});

test('purifying a mix drops the tail and renormalises', async () => {
	const { purifyMix } = await import('../src/engine/solver.js');
	const mix = [{ p: 0.6 }, { p: 0.3 }, { p: 0.06 }, { p: 0.03 }, { p: 0.01 }];
	purifyMix(mix, 0.05);
	expect(mix.map(o => o.p)).toEqual([0.6 / 0.96, 0.3 / 0.96, 0.06 / 0.96, 0, 0]);
	const flat = Array.from({ length: 40 }, () => ({ p: 1 / 40 }));
	purifyMix(flat, 0.05);
	expect(flat.reduce((a, o) => a + o.p, 0)).toBeCloseTo(1);
});
