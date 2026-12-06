import { describe, expect, it } from 'vitest';
import { logStats } from '../src/data/movestats.js';

describe('logStats', () => {
	it('counts moves, double Protects, voluntary switches and species', () => {
		const log = [
			'|switch|p1a: A|Incineroar, L50|100/100', '|switch|p1b: B|Rillaboom, L50|100/100',
			'|switch|p2a: C|Garchomp, L50|100/100', '|switch|p2b: D|Gholdengo, L50|100/100',
			'|turn|1',
			'|move|p1a: A|Protect|p1a: A', '|move|p1b: B|Protect|p1b: B',
			'|switch|p2a: E|Amoonguss, L50|100/100',
			'|move|p2b: D|Make It Rain|p1a: A|[spread] p1a,p1b',
			'|move|p1a: A|Protect|[from]some effect',
			'|faint|p2b: D', '|upkeep|',
			'|switch|p2b: F|Kingambit, L50|100/100',
			'|turn|2',
			'|move|p1a: A|Fake Out|p2a: E',
		].join('\n');
		const s = logStats(log);
		expect(s.moves).toEqual(['Protect', 'Protect', 'Make It Rain', 'Fake Out']);
		expect(s.doubleProtects).toBe(1);
		expect(s.switches).toBe(1); // Amoonguss mid-turn; Kingambit is a replacement
		expect(s.turns).toBe(2);
		expect(s.species).toEqual(['Incineroar', 'Rillaboom', 'Garchomp', 'Gholdengo', 'Amoonguss', 'Kingambit']);
		expect(s.sideTurns).toBe(3); // p1 and p2 on turn 1, p1 on turn 2
	});
});
