/**
 * Team preview on held-out replays: how often does each preview method put the leads players
 * actually chose on top, for the deciding player and for their opponent?
 *
 *   npm run preview-bench -- --net models/v1             # 100 games, the winner's side
 *   npm run preview-bench -- --net models/v1 --n 300 --side both
 *
 * Methods: the hand-written preview solver; the network (--net); "frequent": the pair whose
 * species lead most often in training games; random (1 in 15). Reported per method:
 *   top     the method's most likely lead pair is the one played
 *   mass    probability the method's mix gives the lead pair played
 * Matching players isn't the goal (they're not perfect), but a method that never predicts what
 * good players do is missing something. The arena (--preview net) measures wins.
 */
import { REPLAY_DIR, ReplayStore, changesFormat } from '../src/data/replays.js';
import { isHeldOut } from '../src/data/positions.js';
import { hindsightTeam, megasFromLog, unsupportedSpecies } from '../src/data/bench.js';
import { loadPrior } from '../src/data/priors.js';
import { previewFromLog } from '../src/engine/preview.js';
import { resolveFormat } from '../src/config.js';
import { makeRng } from '../src/sim/play.js';
import { toID, type PokemonSet } from '../src/showdown.js';
import type { SideId } from '../src/state/types.js';

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const store = new ReplayStore(opt('dir') ?? REPLAY_DIR);
const format = opt('format') ?? store.formats()[0];
if (!format) { console.log('No replays found. Run: npm run fetch-replays'); process.exit(0); }
const n = Number(opt('n') ?? 100);
const net = opt('net');
const whose = opt('side') ?? 'winner';
const prior = loadPrior();
const dex = resolveFormat().dex;
const base = (s: string) => toID(dex.species.get(s).baseSpecies || s);

/** Preview species and leads (team species), per side, from a log. */
function previewAndLeads(lines: string[]) {
	const preview: Record<SideId, string[]> = { p1: [], p2: [] }, leads: Record<SideId, string[]> = { p1: [], p2: [] };
	let started = false;
	for (const l of lines) {
		const p = l.split('|');
		if (p[1] === 'poke' && (p[2] === 'p1' || p[2] === 'p2')) preview[p[2]].push(p[3]!.split(',')[0]!);
		if (p[1] === 'start') started = true;
		if (p[1] === 'turn') break;
		if (started && p[1] === 'switch') { const side = p[2]!.slice(0, 2) as SideId; leads[side].push(p[3]!.split(',')[0]!); }
	}
	return { preview, leads };
}
const indexIn = (preview: string[], species: string) => {
	let i = preview.findIndex(s => toID(s) === toID(species));
	if (i < 0) i = preview.findIndex(s => base(s) === base(species));
	return i;
};
const samePair = (a: number[], b: number[]) => a.length >= 2 && b.length >= 2 && new Set([a[0], a[1], b[0], b[1]]).size === 2;

// Lead rates per species from training games (not held out): how often it leads when previewed.
const ids = store.ids(format).sort();
const led = new Map<string, number>(), shown = new Map<string, number>();
let trainingGames = 0;
for (const id of ids) {
	if (isHeldOut(id) || trainingGames >= 10000) continue;
	const lines = store.load(format, id).log.split('\n');
	if (changesFormat(lines)) continue;
	const { preview, leads } = previewAndLeads(lines);
	for (const side of ['p1', 'p2'] as const) {
		if (preview[side].length !== 6 || leads[side].length < 2) continue;
		for (const s of preview[side]) shown.set(base(s), (shown.get(base(s)) ?? 0) + 1);
		for (const s of leads[side].slice(0, 2)) led.set(base(s), (led.get(base(s)) ?? 0) + 1);
	}
	trainingGames++;
}
const leadRate = (s: string) => ((led.get(base(s)) ?? 0) + 1) / ((shown.get(base(s)) ?? 0) + 4);
const frequentPair = (preview: string[]) => {
	const rates = preview.map(leadRate);
	return [...rates.keys()].sort((a, b) => rates[b]! - rates[a]!).slice(0, 2);
};

const held = ids.filter(isHeldOut);
const rng = makeRng(Number(opt('seed') ?? 1));
for (let i = held.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [held[i], held[j]] = [held[j]!, held[i]!]; }
console.log(`${format}: lead rates from ${trainingGames} training games; benchmarking up to ${n} held-out games (${whose === 'both' ? 'both sides' : "winners' side"})${net ? `; network ${net}` : ''}\n`);

type Score = { top: number; mass: number };
const tally: Record<string, Score> = {};
const add = (k: string, top: boolean, mass: number) => { const t = (tally[k] ??= { top: 0, mass: 0 }); t.top += +top; t.mass += mass; };
let cases = 0, games = 0;
const ms: Record<string, number> = {};
for (const id of held) {
	if (games >= n) break;
	const lines = store.load(format, id).log.split('\n');
	if (changesFormat(lines) || unsupportedSpecies(lines).length) continue;
	const winLine = lines.find(l => l.startsWith('|win|'));
	const players: Record<string, SideId> = {};
	for (const l of lines) { const p = l.split('|'); if (p[1] === 'player' && p[3]) players[toID(p[3])] = p[2] as SideId; }
	const winner = winLine ? players[toID(winLine.slice(5))] : undefined;
	const sides: SideId[] = whose === 'both' ? ['p1', 'p2'] : winner ? [winner] : [];
	const { preview, leads } = previewAndLeads(lines);
	const upToPreview = lines.slice(0, lines.findIndex(l => l === '|teampreview' || l.startsWith('|teampreview|')) + 1);
	if (!upToPreview.length) continue;
	const megas = megasFromLog(lines);
	let counted = false;
	for (const me of sides) {
		const them: SideId = me === 'p1' ? 'p2' : 'p1';
		if (preview[me].length !== 6 || preview[them].length !== 6 || leads[me].length < 2 || leads[them].length < 2) continue;
		const team = hindsightTeam(lines, me, { prior, megaStones: megas[me] });
		if (team.length !== 6 || team.some(s => /^Zoroark/.test(s.species))) continue;
		const ourActual = leads[me].slice(0, 2).map(s => indexIn(team.map(t => t.species), s));
		const theirActual = leads[them].slice(0, 2).map(s => indexIn(preview[them], s));
		if (ourActual.some(i => i < 0) || theirActual.some(i => i < 0)) continue;
		cases++; counted = true;
		const methods: [string, string | undefined][] = [['solver', undefined], ...(net ? [['network', net] as [string, string]] : [])];
		for (const [name, dir] of methods) {
			const t = performance.now();
			let res;
			try {
				res = previewFromLog({ lines: upToPreview, me, team: team as PokemonSet[], prior, megaStones: megas[them], seed: 1, net: dir });
			} catch (e) {
				console.warn(`  ${id}: ${name} failed: ${(e as Error).message.split('\n')[0]}`);
				continue;
			}
			ms[name] = (ms[name] ?? 0) + performance.now() - t;
			const top = res.options[0]?.order ?? [];
			add(`${name}: our leads`, samePair(top, ourActual), res.options.filter(o => samePair(o.order, ourActual)).reduce((s, o) => s + o.p, 0));
			// theirSpecies is the model's order of their preview; map the actual leads into it.
			const theirAct = leads[them].slice(0, 2).map(s => indexIn(res.theirSpecies, s));
			add(`${name}: their leads`, samePair(res.theirLikely[0]?.order ?? [], theirAct), res.theirLikely.filter(o => samePair(o.order, theirAct)).reduce((s, o) => s + o.p, 0));
		}
		add('frequent: our leads', samePair(frequentPair(team.map(t => t.species)), ourActual), +samePair(frequentPair(team.map(t => t.species)), ourActual));
		add('frequent: their leads', samePair(frequentPair(preview[them]), theirActual), +samePair(frequentPair(preview[them]), theirActual));
		add('random: our leads', false, 1 / 15); add('random: their leads', false, 1 / 15);
		tally['random: our leads']!.top += 1 / 15; tally['random: their leads']!.top += 1 / 15;
	}
	if (counted) {
		games++;
		if (games % 10 === 0) console.log(`  ${games} games, ${cases} previews: ${Object.entries(tally).filter(([k]) => k.endsWith('our leads') && !k.startsWith('random')).map(([k, v]) => `${k.split(':')[0]} ${(100 * v.top / cases).toFixed(0)}%`).join(', ')} (our leads, top)`);
	}
}
console.log(`\n${cases} previews from ${games} held-out games. Lead pair played, put on top / probability given:\n`);
console.log(`${''.padEnd(12)} ${'our leads'.padStart(20)} ${'their leads'.padStart(20)}`);
for (const m of ['network', 'solver', 'frequent', 'random']) {
	const a = tally[`${m}: our leads`], b = tally[`${m}: their leads`];
	if (!a || !b) continue;
	const f = (s: Score) => `${(100 * s.top / cases).toFixed(1)}% / ${(100 * s.mass / cases).toFixed(1)}%`;
	console.log(`${m.padEnd(12)} ${f(a).padStart(20)} ${f(b).padStart(20)}`);
}
for (const [k, v] of Object.entries(ms)) console.log(`${k}: ${(v / Math.max(1, cases) / 1000).toFixed(1)} s per preview`);
process.exit(0);
