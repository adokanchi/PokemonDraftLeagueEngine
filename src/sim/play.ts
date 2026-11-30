/** Policies and a game loop for bot-vs-bot battles (benchmarks, tests, later: self-play). */
import type { Battle } from '../showdown.js';
import { isAccepted, legalChoices, sidesNeedingChoice, submit, type SideIndex } from './battle.js';

export interface Policy {
	choose(battle: Battle, side: SideIndex, options: string[]): string;
}

/** Small fast deterministic PRNG (mulberry32). */
export function makeRng(seed: number): () => number {
	let t = seed >>> 0;
	return () => {
		t = (t + 0x6d2b79f5) >>> 0;
		let r = Math.imul(t ^ (t >>> 15), 1 | t);
		r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
		return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
	};
}

export class RandomPolicy implements Policy {
	constructor(private rng: () => number = Math.random) {}
	choose(_battle: Battle, _side: SideIndex, options: string[]): string {
		return options[Math.floor(this.rng() * options.length)]!;
	}
}

export interface PlayResult {
	winner: string | undefined;
	turns: number;
	decisions: number;
	/** Choices Showdown refused (another legal option was played instead). */
	rejected: string[];
}

/** Play until the battle ends (or maxTurns). A refused choice is replaced by one Showdown accepts (and noted). */
export function playOut(battle: Battle, policies: [Policy, Policy], maxTurns = 300): PlayResult {
	let decisions = 0;
	const rejected: string[] = [];
	while (!battle.ended && battle.turn <= maxTurns) {
		const pending = sidesNeedingChoice(battle);
		if (!pending.length) throw new Error(`Battle stuck at turn ${battle.turn}: no side has a request`);
		for (const side of pending) {
			const options = legalChoices(battle, side);
			if (!options.length) throw new Error(`No legal choices for side ${side} at turn ${battle.turn}`);
			const choice = policies[side]!.choose(battle, side, options);
			if (!submit(battle, side, choice)) {
				// A choice we offered but Showdown refuses (a gap in legalChoices): play the first
				// option it accepts rather than losing the game.
				const fallback = options.find(o => o !== choice && isAccepted(battle, side, o));
				if (!fallback || !submit(battle, side, fallback)) {
					throw new Error(`Showdown rejected "${choice}" for side ${side} at turn ${battle.turn}`);
				}
				rejected.push(`turn ${battle.turn}, side ${side}: "${choice}"`);
			}
			decisions++;
			if (battle.ended) break;
		}
	}
	return { winner: battle.winner || undefined, turns: battle.turn, decisions, rejected };
}
