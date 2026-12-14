/**
 * One bot-vs-bot arena game: the solver bot against a random player or a cheating greedy bot,
 * on random teams. Used by `npm run arena`, in this thread or in worker threads (`--jobs`).
 */
import { createBattle } from '../sim/battle.js';
import { makeRng, playOut, RandomPolicy, type Policy } from '../sim/play.js';
import { randomTeam } from '../../test/helpers.js';
import { OracleGreedyBot, type SearchMix, SolverBot } from './bots.js';
import type { SolveOptions } from './solver.js';
import type { PokemonSet } from '../showdown.js';
import { viewOfLog } from '../state/parser.js';

export interface ArenaGame {
	game: number;
	/** Opponent: a random player, a cheating one-turn greedy bot, or the solver bot itself. */
	vs: 'random' | 'greedy' | 'self';
	solve: SolveOptions;
	/** Team preview for the solver bot, and for the opponent when it's the solver too. */
	preview?: 'solver' | 'random' | 'net';
	/** Network for preview 'net' (default: solve.net / vsSolve.net). */
	previewNet?: string;
	vsPreviewNet?: string;
	vsPreview?: 'solver' | 'random' | 'net';
	/** After a faint, for the opponent when it's the solver: search replacements or take the healthiest. */
	vsReplacements?: 'search' | 'healthiest';
	replacements?: 'search' | 'healthiest';
	/** Search options for the opponent when it's the solver too (default: the same as `solve`). */
	vsSolve?: SolveOptions;
	/** 'policy': play the network's choice without search (needs solve.net / vsSolve.net). */
	mode?: 'search' | 'policy';
	vsMode?: 'search' | 'policy';
	/** Teams for p1 and p2 (default: random teams). */
	teams?: [PokemonSet[], PokemonSet[]];
	/** Return the game's spectator log and both teams (self-play data). */
	record?: boolean;
}

export interface ArenaResult {
	game: number;
	result: 'won' | 'lost' | 'tied' | 'error';
	/** With result 'error': what went wrong (the game is not counted). */
	error?: string;
	/** Choices Showdown refused during the game (replaced by an accepted one). */
	rejected?: string[];
	turns: number;
	/** Milliseconds per solver decision. */
	timings: number[];
	/** With `record`: the spectator log and both teams (p1, p2). */
	record?: { log: string; teams: [PokemonSet[], PokemonSet[]]; values?: SearchValues; mixes?: Record<string, SearchMix> };
}

function searchMixes(policies: [Policy, Policy]): Record<string, SearchMix> | undefined {
	const out: Record<string, SearchMix> = {};
	policies.forEach((p, i) => { if (p instanceof SolverBot) for (const [turn, m] of p.mixes) out[`${turn}p${i + 1}`] = m; });
	return Object.keys(out).length ? out : undefined;
}

function searchValues(policies: [Policy, Policy]): SearchValues | undefined {
	const out: SearchValues = {};
	policies.forEach((p, i) => { if (p instanceof SolverBot) for (const [turn, v] of p.values) out[`${turn}p${i + 1}`] = Math.round(v * 1000) / 1000; });
	return Object.keys(out).length ? out : undefined;
}

/** The search's own estimate per turn and side (self-play records it as a steadier training target). */
export type SearchValues = Record<string, number>;

export function playArenaGame({ game: g, vs, solve, preview, vsPreview, vsReplacements, replacements, vsSolve, mode, vsMode, teams, previewNet, vsPreviewNet, record }: ArenaGame): ArenaResult {
	const solverSide = g % 2;
	const bot = new SolverBot({ solve, seed: g + 1, preview, previewNet, replacements, mode });
	const opponent: Policy = vs === 'greedy' ? new OracleGreedyBot(3, g) : vs === 'self' ? new SolverBot({ solve: vsSolve ?? solve, seed: g + 1001, preview: vsPreview, previewNet: vsPreviewNet, replacements: vsReplacements, mode: vsMode }) : new RandomPolicy(makeRng(g));
	const policies: [Policy, Policy] = solverSide === 0 ? [bot, opponent] : [opponent, bot];
	const t1 = teams?.[0] ?? randomTeam(10000 + g * 2), t2 = teams?.[1] ?? randomTeam(10001 + g * 2);
	const battle = createBattle({ p1: { name: 'A', team: t1 }, p2: { name: 'B', team: t2 }, seed: g + 1, keepLog: true });
	const res = playOut(battle, policies, 100);
	const me = solverSide === 0 ? 'A' : 'B';
	return {
		game: g, result: !res.winner ? 'tied' : res.winner === me ? 'won' : 'lost', turns: res.turns, timings: bot.timings, rejected: res.rejected.length ? res.rejected : undefined,
		record: record ? { log: viewOfLog(battle.log).join('\n'), teams: [t1, t2], values: searchValues(policies), mixes: searchMixes(policies) } : undefined,
	};
}
