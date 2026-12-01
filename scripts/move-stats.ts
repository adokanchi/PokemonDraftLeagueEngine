/**
 * How often each kind of move is used, per game source: a quick check for degenerate play
 * (e.g. self-play where both sides mostly Protect).
 *
 *   npm run move-stats                       # data/selfplay and the downloaded replays
 *   npm run move-stats -- --dir data/selfplay --limit 5000
 *
 * Protect-like = Protect, Detect, Spiky Shield, King's Shield, Baneful Bunker, Silk Trap,
 * Burning Bulwark, Obstruct, Max Guard. Counts moves actually used (|move| lines, not
 * [from] effects), plus double Protects (both of a side's Pokémon Protecting the same turn).
 */
import { join } from 'node:path';
import { REPLAY_DIR, ReplayStore } from '../src/data/replays.js';

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const limit = Number(opt('limit') ?? 5000);
const dirs = opt('dir') ? [opt('dir')!] : [join(process.cwd(), 'data', 'selfplay'), REPLAY_DIR];
const PROTECT = new Set(['Protect', 'Detect', 'Spiky Shield', "King's Shield", 'Baneful Bunker', 'Silk Trap', 'Burning Bulwark', 'Obstruct', 'Max Guard']);

for (const dir of dirs) {
	const store = new ReplayStore(dir);
	let games = 0, moves = 0, protects = 0, sideTurns = 0, doubles = 0;
	const top = new Map<string, number>();
	try {
		for (const r of store.all()) {
			if (games >= limit) break;
			games++;
			let turn: Record<string, string[]> = {};
			const flush = () => {
				for (const used of Object.values(turn)) { sideTurns++; if (used.length === 2 && used.every(m => PROTECT.has(m))) doubles++; }
				turn = {};
			};
			for (const line of r.log.split('\n')) {
				const p = line.split('|');
				if (p[1] === 'turn') flush();
				if (p[1] !== 'move' || line.includes('[from]')) continue;
				const side = p[2]!.slice(0, 2), move = p[3]!;
				moves++;
				if (PROTECT.has(move)) protects++;
				(turn[side] ??= []).push(move);
				top.set(move, (top.get(move) ?? 0) + 1);
			}
			flush();
		}
	} catch (e) {
		console.log(`${dir}: ${(e as Error).message}`);
		continue;
	}
	if (!games) { console.log(`${dir}: no games`); continue; }
	console.log(`${dir}: ${games} games, ${moves} moves`);
	console.log(`  Protect-like: ${(100 * protects / moves).toFixed(1)}% of moves; both Pokémon Protecting: ${(100 * doubles / sideTurns).toFixed(1)}% of side-turns`);
	console.log(`  most used: ${[...top].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([m, n]) => `${m} ${(100 * n / moves).toFixed(1)}%`).join(', ')}`);
}
