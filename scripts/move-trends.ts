/**
 * How play changes with rating, date, format and download order (downloaded human replays).
 *
 *   npm run move-trends                      # all replays in data/replays
 *   npm run move-trends -- --games 30000     # a random sample (faster)
 *   npm run move-trends -- --dir data/selfplay
 *
 * Tables: by rating band, by month played, by format (single games vs Bo3), by download batch
 * (file save order, quarters), then Protect rate by rating x period, to separate "stronger
 * players Protect more" from "the format changed". Per group: Protect-like share of moves,
 * double Protects per side-turn, switches per side-turn (including pivot moves), turns per game,
 * most used moves and the moves most over-used relative to all games, and the most used Pokémon.
 */
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { REPLAY_DIR, ReplayStore, type Replay } from '../src/data/replays.js';
import { logStats, PROTECT_MOVES, type LogStats } from '../src/data/movestats.js';

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const dir = opt('dir') ?? REPLAY_DIR;
const sample = opt('games') ? Number(opt('games')) : Infinity;
const store = new ReplayStore(dir);

interface Row { rating?: number | null; time: number; format: string; saved: number; s: LogStats }

// Collect (optionally a random sample, so download order doesn't bias it).
const files = store.formats().flatMap(f => store.ids(f).map(id => ({ f, id })));
for (let i = files.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [files[i], files[j]] = [files[j]!, files[i]!]; }
const pick = files.slice(0, sample);
const rows: Row[] = [];
let failed = 0;
const t0 = Date.now();
for (const [n, { f, id }] of pick.entries()) {
	try {
		const r: Replay = store.load(f, id);
		rows.push({ rating: r.rating, time: r.uploadtime, format: f, saved: statSync(join(dir, f, `${id}.json.gz`)).mtimeMs, s: logStats(r.log) });
	} catch { failed++; }
	if ((n + 1) % 20000 === 0) console.error(`  read ${n + 1}/${pick.length} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}
console.log(`${dir}: ${rows.length} games${failed ? ` (${failed} unreadable)` : ''}\n`);

// Overall move shares, for "over-used" lifts.
const overall = new Map<string, number>();
let overallMoves = 0;
for (const r of rows) for (const m of r.s.moves) { overall.set(m, (overall.get(m) ?? 0) + 1); overallMoves++; }

function summarise(group: Row[]) {
	let moves = 0, protects = 0, sideTurns = 0, doubles = 0, switches = 0, turns = 0;
	const count = new Map<string, number>(), mons = new Map<string, number>();
	for (const r of group) {
		moves += r.s.moves.length; sideTurns += r.s.sideTurns; doubles += r.s.doubleProtects; switches += r.s.switches; turns += r.s.turns;
		for (const m of r.s.moves) { count.set(m, (count.get(m) ?? 0) + 1); if (PROTECT_MOVES.has(m)) protects++; }
		for (const sp of r.s.species) mons.set(sp, (mons.get(sp) ?? 0) + 1);
	}
	const pct = (a: number, b: number) => (b ? (100 * a / b).toFixed(1) : '-');
	const top = [...count].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([m, c]) => `${m} ${pct(c, moves)}`);
	const lift = [...count].filter(([m]) => (overall.get(m)! / overallMoves) >= 0.004 && count.get(m)! >= 30)
		.map(([m, c]) => [m, (c / moves) / (overall.get(m)! / overallMoves)] as const)
		.sort((a, b) => b[1] - a[1]).slice(0, 4).map(([m, l]) => `${m} x${l.toFixed(1)}`);
	const topMons = [...mons].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([m, c]) => `${m} ${pct(c, group.length * 2)}`);
	return { games: group.length, protect: pct(protects, moves), double: pct(doubles, sideTurns), switches: pct(switches, sideTurns), turns: group.length ? (turns / group.length).toFixed(1) : '-', top, lift, topMons };
}

function table(title: string, groups: [string, Row[]][]) {
	console.log(`== ${title}`);
	console.log(`  ${'group'.padEnd(26)} ${'games'.padStart(7)}  Protect  double  switches  turns`);
	for (const [name, g] of groups) {
		if (!g.length) continue;
		const s = summarise(g);
		console.log(`  ${name.padEnd(26)} ${String(s.games).padStart(7)}  ${s.protect.padStart(6)}%  ${s.double.padStart(5)}%  ${s.switches.padStart(7)}%  ${s.turns.padStart(5)}`);
		console.log(`      most used: ${s.top.join(', ')}`);
		console.log(`      over-used: ${s.lift.join(', ')}`);
		console.log(`      Pokémon seen (share of teams): ${s.topMons.join(', ')}`);
	}
	console.log('');
}

// Rating bands.
const bands: [string, (r: number | null | undefined) => boolean][] = [
	['unrated', r => !r], ['< 1200', r => !!r && r < 1200], ['1200-1299', r => !!r && r >= 1200 && r < 1300],
	['1300-1399', r => !!r && r >= 1300 && r < 1400], ['1400-1499', r => !!r && r >= 1400 && r < 1500],
	['1500-1599', r => !!r && r >= 1500 && r < 1600], ['1600+', r => !!r && r >= 1600],
];
table('By rating (the replay\'s ladder rating)', bands.map(([n, f]) => [n, rows.filter(r => f(r.rating))]));

// Months played.
const month = (t: number) => new Date(t * 1000).toISOString().slice(0, 7);
const months = [...new Set(rows.map(r => month(r.time)))].sort();
table('By month played', months.map(m => [m, rows.filter(r => month(r.time) === m)]));

// Format.
table('By format', [...new Set(rows.map(r => r.format))].sort().map(f => [f, rows.filter(r => r.format === f)]));

// Download batches (file save order), quarters.
const bySaved = [...rows].sort((a, b) => a.saved - b.saved);
const q = (i: number) => bySaved.slice(Math.floor(i * bySaved.length / 4), Math.floor((i + 1) * bySaved.length / 4));
table('By download batch (first saved -> last saved)', [0, 1, 2, 3].map(i => [`quarter ${i + 1}`, q(i)]));
for (const i of [0, 3]) {
	const g = q(i), rated = g.filter(r => r.rating);
	const avg = rated.length ? rated.reduce((a, r) => a + r.rating!, 0) / rated.length : 0;
	const span = g.length ? `${month(Math.min(...g.map(r => r.time)))} to ${month(Math.max(...g.map(r => r.time)))}` : '';
	console.log(`  quarter ${i + 1}: average rating ${avg.toFixed(0)} (${rated.length} rated of ${g.length}), played ${span}`);
}
console.log('');

// Rating x period: does the Protect rate follow rating within each period, or period within each rating?
const times = rows.map(r => r.time).sort((a, b) => a - b);
const cut = [0.25, 0.5, 0.75].map(f => times[Math.floor(f * times.length)]!);
const period = (t: number) => cut.filter(c => t >= c).length;
const labels = [0, 1, 2, 3].map(i => {
	const lo = i === 0 ? times[0]! : cut[i - 1]!, hi = i === 3 ? times[times.length - 1]! : cut[i]!;
	return `${new Date(lo * 1000).toISOString().slice(5, 10)}..${new Date(hi * 1000).toISOString().slice(5, 10)}`;
});
console.log('== Protect share of moves (games), by rating x period played');
console.log(`  ${'rating'.padEnd(12)}${labels.map(l => l.padStart(20)).join('')}`);
for (const [name, f] of bands) {
	const cells = [0, 1, 2, 3].map(p => {
		const g = rows.filter(r => f(r.rating) && period(r.time) === p);
		if (g.length < 50) return `${'-'.padStart(9)} (${String(g.length).padStart(5)})`;
		const s = summarise(g);
		return `${(s.protect + '%').padStart(9)} (${String(g.length).padStart(5)})`;
	});
	console.log(`  ${name.padEnd(12)}${cells.map(c => c.padStart(20)).join('')}`);
}
