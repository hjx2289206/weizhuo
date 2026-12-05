import assert from 'node:assert/strict';
import test from 'node:test';
import { PaodekuaiGame } from '../server/games/paodekuai';
import type { TimeoutAction } from '../server/games/types';
import { createPaodekuaiDeck, DEFAULT_PAODEKUAI_OPTIONS, type PaodekuaiOptions } from '../shared/paodekuai';
import type { Card } from '../shared/protocol';
import { paodekuaiSelection } from '../src/paodekuaiSelection';
import { apply, fixture, KING_BOMB, NO_MUST_BEAT, OPENING_PAIRS, pass, PASS, play, SEATS, stampingContext } from './paodekuaiFixtures';

function playerView(game: PaodekuaiGame, selfSeat: number) {
  return {
    ...game.view(selfSeat), selfSeat, hand: [...game.handOf(selfSeat)],
    seats: SEATS.map(id => ({ id, count: game.handOf(id).length })),
  };
}

test('Paodekuai selection trusts mayPass, including when the published eligibility is absent', () => {
  const { game } = fixture([['s3'], ['s4']], NO_MUST_BEAT);
  play(game, 0, 's3');
  const view = playerView(game, 1);
  assert.equal(view.mayPass, true);
  assert.deepEqual(paodekuaiSelection(view, ['s4']), { canPlay: true, canPass: true, label: '单张' });
  const { mayPass, ...withoutPermission } = view;
  assert.deepEqual(paodekuaiSelection(withoutPermission, ['s4']), { canPlay: true, canPass: false, label: '单张' });
  assert.deepEqual(paodekuaiSelection(playerView(game, 0), ['s4']),
    { canPlay: false, canPass: false, reason: '还没轮到你出牌' });
  assert.deepEqual(game.command(0, 'play', { cards: ['s4'] }), { ok: false, message: '还没轮到你出牌' });
});

test('Only a live nonterminal play is reconstructed for a follow', () => {
  const { game } = fixture([[...OPENING_PAIRS, ...KING_BOMB]], NO_MUST_BEAT);
  play(game, 0, ...OPENING_PAIRS);
  pass(game, 1, 2);
  assert.equal(game.view(0).lastPlay, null);
  play(game, 0, ...KING_BOMB);
  const finished = playerView(game, 1);
  assert.equal(finished.lastPlay?.kind, 'bomb');
  assert.deepEqual(paodekuaiSelection(finished, finished.hand.map(card => card.id)),
    { canPlay: false, canPass: false, reason: '当前不是出牌阶段' });
  assert.deepEqual(game.command(1, 'play', { cards: [] }), { ok: false, message: '当前不是出牌阶段' });
  assert.ok(game.restart().ok);
  game.start();
  const nextRound = playerView(game, 0);
  assert.equal(nextRound.firstPlay, false);
  assert.deepEqual(paodekuaiSelection(nextRound, ['h3']), { canPlay: true, canPass: false, label: '单张' });
  play(game, 0, 'h3');
});

test('The active three-ace bomb is reconstructed with the round’s locked options', () => {
  const aces = ['h14', 'c14', 'd14'];
  const { game } = fixture([['s3', ...aces], KING_BOMB], { ...NO_MUST_BEAT, threeAceBomb: true });
  play(game, 0, 's3');
  pass(game, 1, 2);
  const lead = playerView(game, 0);
  assert.deepEqual(paodekuaiSelection(lead, aces), { canPlay: true, canPass: false, label: '炸弹' });
  play(game, 0, ...aces);
  const follow = playerView(game, 1);
  assert.equal(follow.lastPlay?.kind, 'bomb');
  assert.deepEqual(paodekuaiSelection(follow, KING_BOMB), { canPlay: false, canPass: true, reason: '管不上前一手牌' });
  assert.deepEqual(game.command(1, 'play', { cards: KING_BOMB }), { ok: false, message: '管不上前一手牌' });
});

function seededRandom(seed: number) {
  let value = seed;
  return (limit: number) => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return Math.floor(value / 0x100000000 * limit);
  };
}

function shuffle<T>(values: readonly T[], nextInt: (limit: number) => number): T[] {
  const shuffled = [...values];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = nextInt(i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function startedGame(deck: Card[], options: PaodekuaiOptions) {
  const game = new PaodekuaiGame({ ...stampingContext(), dealDeck: () => deck });
  assert.ok(game.setOptions(options).ok);
  game.start();
  return game;
}

test('Paodekuai client and real engine agree on random selections and exact rejections through 300 complete rounds', t => {
  const nextDeal = seededRandom(0x947619b);
  const nextSample = seededRandom(0x36efa);
  const rounds = 300;
  const variants = [
    DEFAULT_PAODEKUAI_OPTIONS,
    NO_MUST_BEAT,
    { mustBeat: true, threeAceBomb: true },
    { mustBeat: false, threeAceBomb: true },
  ];
  const deckCards = createPaodekuaiDeck();
  const labels = new Set<string>();
  const rejections = new Set<string>();
  let turnCount = 0;
  let comparisons = 0;
  let accepted = 0;
  let labelChecks = 0;
  const started = performance.now();

  for (let round = 0; round < rounds; round += 1) {
    const options = variants[round % variants.length];
    const deck = shuffle(deckCards, nextDeal);
    const game = startedGame(deck, options);
    const history: { seat: number; action: TimeoutAction }[] = [];
    while (game.phase === 'playing') {
      assert.ok(history.length < 144, `round ${round + 1} did not finish`);
      const seat = game.view(null).turn;
      assert.ok(seat !== null);
      const current = playerView(game, seat);
      const hints = game.hint(seat);
      assert.ok(hints.ok);
      const ids = current.hand.map(card => card.id);
      assert.ok(ids.length > 0);
      const sampleCard = ids[nextSample(ids.length)];
      const randomHint = hints.plays[nextSample(hints.plays.length)];
      const foreign = deck.filter(card => !ids.includes(card.id));
      const samples = [
        [],
        [sampleCard],
        shuffle(ids, nextSample).slice(0, 2),
        shuffle(ids, nextSample).slice(0, 1 + nextSample(ids.length)),
        [...ids],
        [sampleCard, sampleCard],
        [foreign[nextSample(foreign.length)].id],
        ...(randomHint ? [randomHint.cards] : []),
      ];
      for (const selection of samples) {
        // A successful probe would advance the turn, so replay the same deal and prefix for
        // every probe, then submit to the real command without changing the simulated round.
        const oracle = startedGame(deck, options);
        for (const step of history) apply(oracle, step.seat, step.action.type, step.action.payload);
        const server = oracle.command(seat, 'play', { cards: selection });
        const client = paodekuaiSelection(current, selection);
        const context: string = `round ${round + 1}, turn ${history.length + 1}, seat ${seat}, cards ${selection.join(',')}`;
        assert.equal(client.canPlay, server.ok, context);
        if (!server.ok && !client.canPlay) {
          assert.equal(client.reason, server.message, context);
          rejections.add(client.reason);
        }
        if (server.ok) accepted += 1;
        comparisons += 1;
      }
      for (const hint of hints.plays) {
        const selection = paodekuaiSelection(current, hint.cards);
        assert.ok(selection.canPlay);
        assert.equal(selection.label, hint.label);
        labels.add(selection.label);
        labelChecks += 1;
      }
      const action = current.mayPass && (!randomHint || nextSample(3) === 0)
        ? PASS
        : randomHint ? { type: 'play' as const, payload: { cards: randomHint.cards } } : game.botAction(seat);
      assert.ok(action);
      apply(game, seat, action.type, action.payload);
      history.push({ seat, action });
      turnCount += 1;
    }
    assert.equal(game.phase, 'finished');
    assert.ok(game.view(null).result);
  }

  assert.ok(accepted > 0 && accepted < comparisons);
  assert.deepEqual([...rejections].sort(), [
    '请选择要出的牌', '出牌包含重复的牌', '你没有这些牌', '第一手须带黑桃 3',
    '下家报单，出单张须出最大单张', '牌型不合法', '管不上前一手牌',
  ].sort());
  assert.deepEqual([...labels].sort(), [
    '单张', '对子', '顺子', '连对', '三张', '三带一', '三带二', '飞机', '飞机带翅膀', '四带三', '炸弹',
  ].sort());
  t.diagnostic(`${rounds} rounds, ${turnCount} turns, ${comparisons} command comparisons ` +
    `(${accepted} accepted, ${comparisons - accepted} rejected), ${labelChecks} hint label checks, ` +
    `${(performance.now() - started).toFixed(1)} ms`);
});
