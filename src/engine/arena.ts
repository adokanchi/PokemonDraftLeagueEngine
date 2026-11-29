/**
 * One bot-vs-bot arena game: the solver bot against a random player or a cheating greedy bot,
 * on random teams. Used by `npm run arena`, in this thread or in worker threads (`--jobs`).
 */
import { createBattle } from '../sim/battle.js';
import { makeRng, playOut, RandomPolicy, type Policy } from '../sim/play.js';
import { randomTeam } from '../../test/helpers.js';
import { OracleGreedyBot, SolverBot } from './bots.js';
import type { SolveOptions } from './solver.js';
import type { PokemonSet } from '../showdown.js';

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
}

export interface ArenaResult {
	game: number;
	result: 'won' | 'lost' | 'tied';
	turns: number;
	/** Milliseconds per solver decision. */
	timings: number[];
}

export function playArenaGame({ game: g, vs, solve, preview, vsPreview, vsReplacements, replacements, vsSolve, mode, vsMode, teams, previewNet, vsPreviewNet }: ArenaGame): ArenaResult {
	const solverSide = g % 2;
	const bot = new SolverBot({ solve, seed: g + 1, preview, previewNet, replacements, mode });
	const opponent: Policy = vs === 'greedy' ? new OracleGreedyBot(3, g) : vs === 'self' ? new SolverBot({ solve: vsSolve ?? solve, seed: g + 1001, preview: vsPreview, previewNet: vsPreviewNet, replacements: vsReplacements, mode: vsMode }) : new RandomPolicy(makeRng(g));
	const policies: [Policy, Policy] = solverSide === 0 ? [bot, opponent] : [opponent, bot];
	const battle = createBattle({ p1: { name: 'A', team: teams?.[0] ?? randomTeam(10000 + g * 2) }, p2: { name: 'B', team: teams?.[1] ?? randomTeam(10001 + g * 2) }, seed: g + 1, keepLog: true });
	const res = playOut(battle, policies, 100);
	const me = solverSide === 0 ? 'A' : 'B';
	return { game: g, result: !res.winner ? 'tied' : res.winner === me ? 'won' : 'lost', turns: res.turns, timings: bot.timings };
}
