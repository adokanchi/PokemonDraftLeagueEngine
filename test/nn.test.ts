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
