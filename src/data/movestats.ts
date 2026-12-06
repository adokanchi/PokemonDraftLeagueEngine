/** Move and team statistics from one battle log (for comparing game sources, ratings, periods). */

export const PROTECT_MOVES = new Set(['Protect', 'Detect', 'Spiky Shield', "King's Shield", 'Baneful Bunker', 'Silk Trap', 'Burning Bulwark', 'Obstruct', 'Max Guard']);

export interface LogStats {
	/** Moves actually used (|move| lines without [from]), in order. */
	moves: string[];
	/** Side-turns with at least one move or switch chosen. */
	sideTurns: number;
	/** Side-turns where both of that side's moves were Protect-like. */
	doubleProtects: number;
	/** Switches chosen during a turn (not replacements after a faint, not forced by Roar etc.). */
	switches: number;
	turns: number;
	/** Species seen per side (base form, as on the switch line). */
	species: string[];
}

export function logStats(log: string): LogStats {
	const out: LogStats = { moves: [], sideTurns: 0, doubleProtects: 0, switches: 0, turns: 0, species: [] };
	const seen = new Set<string>();
	let turn: Record<string, { moves: string[]; switched: boolean }> = {};
	let inTurn = false; // between |turn| and |upkeep| (switches after upkeep are replacements)
	const flush = () => {
		for (const t of Object.values(turn)) {
			out.sideTurns++;
			if (t.moves.length === 2 && t.moves.every(m => PROTECT_MOVES.has(m))) out.doubleProtects++;
		}
		turn = {};
	};
	for (const line of log.split('\n')) {
		const p = line.split('|');
		const kind = p[1];
		if (kind === 'turn') { flush(); out.turns = Number(p[2]) || out.turns; inTurn = true; continue; }
		if (kind === 'upkeep') { inTurn = false; continue; }
		if (kind === 'switch' || kind === 'drag') {
			const side = p[2]?.slice(0, 2) ?? '';
			const species = (p[3] ?? '').split(',')[0]!.trim();
			if (species && !seen.has(`${side}|${species}`)) { seen.add(`${side}|${species}`); out.species.push(species); }
			if (kind === 'switch' && inTurn && !line.includes('[from]')) {
				out.switches++;
				(turn[side] ??= { moves: [], switched: false }).switched = true;
			}
			continue;
		}
		if (kind !== 'move' || line.includes('[from]')) continue;
		const side = p[2]?.slice(0, 2) ?? '';
		const move = p[3] ?? '';
		out.moves.push(move);
		(turn[side] ??= { moves: [], switched: false }).moves.push(move);
	}
	flush();
	return out;
}
