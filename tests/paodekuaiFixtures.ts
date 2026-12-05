import assert from 'node:assert/strict';
import { PaodekuaiGame } from '../server/games/paodekuai';
import type { GameCommandType, GameContext, TimeoutAction } from '../server/games/types';
import { createPaodekuaiDeck, type PaodekuaiOptions } from '../shared/paodekuai';

export const SEATS = [0, 1, 2] as const;
export const NO_MUST_BEAT = { mustBeat: false, threeAceBomb: false };
export const OPENING_PAIRS = ['s3', 'h3', 's4', 'h4', 's5', 'h5', 's6', 'h6', 's7', 'h7', 's8', 'h8'];
export const KING_BOMB = ['s13', 'h13', 'c13', 'd13'];
export const JACK_BOMB = ['s11', 'h11', 'c11', 'd11'];
export const EIGHT_BOMB = ['s8', 'h8', 'c8', 'd8'];

export function fixedDeck(fixed: readonly (readonly string[])[] = []) {
  const cards = new Map(createPaodekuaiDeck().map(card => [card.id, card]));
  const assigned = SEATS.map(seat => (fixed[seat] ?? []).map(id => {
    const card = cards.get(id);
    assert.ok(card, `unknown or duplicate fixture card ${id}`);
    cards.delete(id);
    return card;
  }));
  const remaining = [...cards.values()];
  return assigned.flatMap(hand => [...hand, ...remaining.splice(0, 16 - hand.length)]);
}

export function stampingContext(): GameContext {
  let sequence = 0;
  return {
    stampPlay: (seatId, cards, kind) => ({
      id: String(++sequence), seatId, cards, kind, scatter: { x: 0, y: 0, angle: 0 },
    }),
  };
}

export function fixture(fixed: readonly (readonly string[])[], options?: PaodekuaiOptions) {
  const dealCalls: number[][] = [];
  let deck = fixedDeck(fixed);
  const game = new PaodekuaiGame({
    ...stampingContext(),
    dealDeck: () => deck,
    onDeal: (...args) => dealCalls.push(args),
  });
  if (options) assert.ok(game.setOptions(options).ok);
  game.start();
  return { game, dealCalls, redeal: (next: readonly (readonly string[])[]) => { deck = fixedDeck(next); } };
}

export function apply(game: PaodekuaiGame, seat: number, type: GameCommandType, payload = {}) {
  const result = game.command(seat, type, payload);
  assert.ok(result.ok, result.ok ? undefined : result.message);
}

export function play(game: PaodekuaiGame, seat: number, ...cards: string[]) {
  apply(game, seat, 'play', { cards });
}

export function pass(game: PaodekuaiGame, ...seats: number[]) {
  for (const seat of seats) apply(game, seat, 'pass');
}

export function assertAction(game: PaodekuaiGame, seat: number, expected: TimeoutAction | null, value: 'botAction' | 'timeoutAction') {
  assert.deepEqual(game[value](seat), expected);
}

export function action(...cards: string[]): TimeoutAction {
  return { type: 'play', payload: { cards } };
}

export const PASS: TimeoutAction = { type: 'pass', payload: {} };
