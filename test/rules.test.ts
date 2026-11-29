import { expect, it as test } from "vitest";
import { changesFormat } from '../src/data/replays.js';
const box = (rules: string) => [`|raw|<div class="infobox"><details class="readmore" open><summary><strong>N custom rules:</strong></summary> ${rules}</details></div>`];
const cases: [string, boolean][] = [
	['Best of = 3', false], ['bestof=3', false], ['Best Of = 5', false], ['Best of = 3, !Open Team Sheets', false], ['! Open Team Sheets', false], ['!OpenTeamSheets', false],
	['!Timer Starting, !Timer Grace', false], ['-Basculegion-M', false], ['OHKO Clause, Evasion Moves Clause, Gravity Sleep Clause, Endless Battle Clause', false],
	['Force Open Team Sheets', true], ['forceopenteamsheets', true], ['+Past, !Obtainable Moves, bestof=3', true], ['!Item Clause', true], ['!Picked Team Size', true],
	['!Team Preview', true], ['Camomons Mod', true], ['!obtainable', true], ['Best of = 3, Force Open Team Sheets', true],
];
test("custom rules: which change the format", () => {
	let bad = 0;
for (const [r, want] of cases) { const got = changesFormat(box(r)); if (got !== want) { bad++; console.log('WRONG', r, got); } }
expect(bad).toBe(0);
});

