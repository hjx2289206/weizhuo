import assert from 'node:assert/strict';
import test from 'node:test';
import { PaodekuaiGame } from '../server/games/paodekuai';
import { createPaodekuaiDeck, DEFAULT_PAODEKUAI_OPTIONS, type PaodekuaiOptions } from '../shared/paodekuai';
import {
  action, apply, assertAction, EIGHT_BOMB, fixture, JACK_BOMB, KING_BOMB, NO_MUST_BEAT,
  OPENING_PAIRS, pass, PASS, play, SEATS, stampingContext,
} from './paodekuaiFixtures';

function stateOf(game: PaodekuaiGame) {
  return { views: [null, ...SEATS].map(seat => game.view(seat)), hands: SEATS.map(seat => [...game.handOf(seat)]),
    passes: SEATS.map(seat => game.passedAt(seat)) };
}

function rejected(game: PaodekuaiGame, seat: number, type: 'play' | 'pass', message: RegExp, cards?: string[]) {
  const before = structuredClone(stateOf(game));
  const result = game.command(seat, type, cards ? { cards } : {});
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.message, message);
  assert.deepEqual(stateOf(game), before);
}

/** Every suggestion must survive the ordinary authoritative command on its own identical replay. */
function decisionFixture(replay: () => PaodekuaiGame) {
  const game = replay();
  const seat = game.view(null).turn!;
  const hint = game.hint(seat);
  assert.ok(hint.ok);
  assert.deepEqual(game.hint(seat), hint);
  assert.equal(new Set(hint.plays.map(item => [...item.cards].sort().join(','))).size, hint.plays.length);
  for (const { cards } of hint.plays) play(replay(), seat, ...cards);
  for (const method of ['timeoutAction', 'botAction'] as const) {
    const suggested = game[method](seat);
    assert.deepEqual(game[method](seat), suggested);
    assert.ok(suggested);
    apply(replay(), seat, suggested.type, suggested.payload);
  }
  return { game, seat, hints: hint.plays };
}

test('Paodekuai deals three disjoint hands to the seat with the physical spade 3 and rejects without mutation', () => {
  const { game, dealCalls } = fixture([['h4'], ['s3', 'h3']]);
  assert.equal(game.phase, 'playing');
  assert.equal(game.view(null).turn, 1);
  assert.equal(game.view(null).firstPlay, true);
  assert.deepEqual(dealCalls, [[3, 16]]);
  assert.deepEqual(SEATS.map(seat => game.handOf(seat).length), [16, 16, 16]);
  assert.equal(new Set(SEATS.flatMap(seat => game.handOf(seat).map(card => card.id))).size, 48);
  assert.deepEqual(SEATS.map(seat => game.requiresConnection(seat)), [true, true, true]);
  assert.equal(game.view(1).mayPass, false);
  for (const seat of [null, 0, 2]) assert.equal('mayPass' in game.view(seat), false);
  assertAction(game, 1, action('s3'), 'timeoutAction');
  assert.ok(game.hint(1).plays.every(item => item.cards.includes('s3')));
  const bot = game.botAction(1);
  assert.ok((bot?.payload.cards as string[]).includes('s3'));
  rejected(game, 0, 'play', /没轮到/, ['h4']);
  rejected(game, 1, 'play', /黑桃 3/, ['h3']);
  rejected(game, 1, 'play', /重复/, ['s3', 's3']);
  rejected(game, 1, 'play', /没有这些牌/, ['h4']);
  rejected(game, 1, 'pass', /领出/);
  assert.equal(game.restart().ok, false);
  play(game, 1, 's3', 'h3');
  assert.equal(game.view(null).turn, 2);
  assert.equal(game.view(null).firstPlay, false);
  assert.deepEqual(game.view(null).tablePlays.map(record => [record.id, record.seatId, record.kind]), [['1', 1, 'pair']]);
});

test('Two passes close the trick, while an intervening follow clears prior passes', () => {
  const create = () => fixture([['s3'], ['s5'], ['s4']], NO_MUST_BEAT).game;
  const game = create();
  play(game, 0, 's3');
  pass(game, 1);
  assert.deepEqual(SEATS.map(seat => game.passedAt(seat)), [false, true, false]);
  pass(game, 2);
  assert.equal(game.view(null).lastPlay, null);
  assert.equal(game.view(null).tablePlays.length, 1);
  assert.equal(game.view(null).trickStartIndex, 1);
  assert.equal(game.view(null).turn, 0);
  assert.deepEqual(SEATS.map(seat => game.passedAt(seat)), [false, false, false]);
  rejected(game, 0, 'pass', /领出/);

  const followed = create();
  play(followed, 0, 's3');
  pass(followed, 1);
  play(followed, 2, 's4');
  pass(followed, 0);
  play(followed, 1, 's5');
  assert.deepEqual(SEATS.map(seat => followed.passedAt(seat)), [false, false, false]);
  assert.equal(followed.view(null).lastPlay?.seatId, 1);
  assert.equal(followed.view(null).trickStartIndex, 0);
});

test('Bomb-only follows are mandatory when enabled, and hints still suggest a bomb when optional', () => {
  const straight = ['s3', 's4', 's5', 's6', 's7'];
  const bombs = [8, 10, 12, 13].flatMap(rank => ['s', 'h', 'c', 'd'].map(suit => suit + rank));
  const replay = (mustBeat: boolean) => {
    const { game } = fixture([straight, bombs], { mustBeat, threeAceBomb: false });
    play(game, 0, ...straight);
    return game;
  };
  const required = decisionFixture(() => replay(true));
  assert.deepEqual(required.hints.map(hint => hint.cards), [8, 10, 12, 13].map((_, i) => bombs.slice(i * 4, i * 4 + 4)));
  assert.equal(required.game.view(1).mayPass, false);
  rejected(required.game, 1, 'pass', /有牌能管/);
  assertAction(required.game, 1, action(...EIGHT_BOMB), 'botAction');
  assertAction(required.game, 1, action(...EIGHT_BOMB), 'timeoutAction');

  const optional = decisionFixture(() => replay(false));
  assert.deepEqual(optional.hints, required.hints);
  assert.equal(optional.game.view(1).mayPass, true);
  assertAction(optional.game, 1, action(...EIGHT_BOMB), 'botAction');
  assertAction(optional.game, 1, PASS, 'timeoutAction');
  pass(optional.game, 1);
});

const FIFTEEN_CARD_AIRPLANE = [
  's3', 'h3', 'c3', 's4', 'h4', 'c4', 's5', 'h5', 'c5', 's6', 'h6', 's7', 'h7', 's8', 'h8',
];
const NO_BOMB_HAND = ['c14', 'd14', 'c12', 'd12', 'c10', 'd10', 'c9', 'd9', 'c8', 'd8', 'c7', 'd7', 'c6', 'd6', 'd5', 'd4'];

function reportedSingle(first: string[], withBomb: boolean, mustBeat = true, swapHidden = false) {
  const reporter = swapHidden ? 'd6' : 'd3';
  const cardsForB = withBomb
    ? [...JACK_BOMB, ...NO_BOMB_HAND.filter(id => id !== 'd6').slice(0, 12)]
    : NO_BOMB_HAND;
  const { game } = fixture([
    [...KING_BOMB, 's15', 's12', 'h14', 'h9', 's9', ...(swapHidden ? ['d3'] : [])],
    cardsForB,
    [...FIFTEEN_CARD_AIRPLANE, reporter],
  ], { mustBeat, threeAceBomb: false });
  play(game, 2, ...FIFTEEN_CARD_AIRPLANE);
  play(game, 0, ...KING_BOMB);
  pass(game, 1, 2);
  play(game, 0, ...first);
  return game;
}

test('Report-single accepts any physical highest single, rejects lower singles, and permits a legal multi-card follow', () => {
  const report = decisionFixture(() => reportedSingle(['s12'], false));
  assert.equal(report.game.handOf(2).length, 1);
  assert.deepEqual(report.hints.map(hint => hint.cards), [['c14']]);
  rejected(report.game, 1, 'play', /最大单张/, ['c12']);
  rejected(report.game, 1, 'pass', /有牌能管/);
  for (const ace of ['c14', 'd14']) play(reportedSingle(['s12'], false), 1, ace);
  const multi = decisionFixture(() => reportedSingle(['s9', 'h9'], false));
  assertAction(multi.game, 1, action('c10', 'd10'), 'botAction');
  play(multi.game, 1, 'c12', 'd12');
});

test('Report-single follows with a bomb as the only answer or passes when the highest single ties', () => {
  const required = decisionFixture(() => reportedSingle(['h14'], true));
  assert.deepEqual(required.hints.map(hint => hint.cards), [JACK_BOMB]);
  assertAction(required.game, 1, action(...JACK_BOMB), 'botAction');
  assertAction(required.game, 1, action(...JACK_BOMB), 'timeoutAction');
  rejected(required.game, 1, 'pass', /有牌能管/);
  const none = decisionFixture(() => reportedSingle(['h14'], false));
  assert.deepEqual(none.hints, []);
  assert.equal(none.game.view(1).mayPass, true);
  assertAction(none.game, 1, PASS, 'botAction');
  assertAction(none.game, 1, PASS, 'timeoutAction');
  assertAction(none.game, 0, null, 'botAction');
  assertAction(none.game, 0, null, 'timeoutAction');
});

test('Report-single lead prefers a pair and falls back to the highest single when that is all it can play', () => {
  const pairLead = () => {
    const game = reportedSingle(['s12'], false, false);
    play(game, 1, 'c14');
    pass(game, 2, 0);
    return game;
  };
  assert.equal(decisionFixture(pairLead).hints[0].label, '连对');
  assertAction(pairLead(), 1, action('d14'), 'timeoutAction');
  const thin = pairLead();
  play(thin, 1, 'c6', 'd6', 'c7', 'd7', 'c8', 'd8', 'c9', 'd9', 'c10', 'd10');
  pass(thin, 2, 0);
  assertAction(thin, 1, action('c12', 'd12'), 'botAction');
  play(thin, 1, 'c12', 'd12');
  pass(thin, 2, 0);
  play(thin, 1, 'd14');
  pass(thin, 2, 0);
  assert.equal(thin.handOf(1).length, 2);
  assertAction(thin, 1, action('d5'), 'botAction');
  assertAction(thin, 1, action('d5'), 'timeoutAction');
});

test('Hints and bot ignore the distribution of opponents’ unplayed cards', () => {
  const original = reportedSingle(['h14'], true);
  const swapped = reportedSingle(['h14'], true, true, true);
  assert.notDeepEqual(original.handOf(0), swapped.handOf(0));
  assert.notDeepEqual(original.handOf(2), swapped.handOf(2));
  assert.deepEqual(original.handOf(1), swapped.handOf(1));
  assert.deepEqual(stateOf(original).views, stateOf(swapped).views);
  assert.deepEqual(swapped.hint(1), original.hint(1));
  assert.deepEqual(swapped.botAction(1), original.botAction(1));
});

test('Following hints rank ordinary answers by body before bombs and minimize splitting and attachments on a tie', () => {
  const singles = () => {
    const handB = ['s7', 's9', ...KING_BOMB, 'h3', 'c3', 'd3', 'h4', 'c4', 'd4', 'h5', 'c5', 'd5', 'c6'];
    const { game } = fixture([['s3', 's6'], handB], NO_MUST_BEAT);
    play(game, 0, 's3');
    pass(game, 1, 2);
    play(game, 0, 's6');
    return game;
  };
  const { game, hints } = decisionFixture(singles);
  const keys = hints.map(hint => hint.cards);
  assert.deepEqual(keys.slice(0, 2), [['s7'], ['s9']]);
  assert.deepEqual(keys.at(-1), KING_BOMB);
  assertAction(game, 1, action('s7'), 'botAction');

  const followTriple = () => {
    const { game } = fixture([
      ['s3', 'h3', 'c3', 's4', 's5'],
      ['s6', 'h6', 'c6', ...EIGHT_BOMB, 's9', 'h9', 'c9', 's10', 'h10', 's12', 's15', 's11', 'h11'],
      ['s7', 'h7', 'c7', 'd7'],
    ], NO_MUST_BEAT);
    play(game, 0, 's3', 'h3', 'c3', 's4', 's5');
    return game;
  };
  const suggestions = decisionFixture(followTriple).hints;
  assert.deepEqual(suggestions.slice(0, 2).map(item => item.cards), [
    ['s6', 'h6', 'c6', 's10', 'h10'], ['s6', 'h6', 'c6', 's11', 'h11'],
  ]);
  assert.equal(suggestions[0].label, '三带二');
});

test('Lead hints prefer the longest ordinary play, put a full hand first, and use the hint cap only for presentation', () => {
  const opening = () => fixture([[
    's3', 'h3', 's4', 's5', 's6', 's7', 's8', 's10', 'h10', 's12', 'h12', 'c12', 'h14', 'c14', 'd14', 's15',
  ]]).game;
  const lead = decisionFixture(opening);
  assert.equal(lead.hints[0].label, '顺子');
  assert.equal(lead.hints[0].cards.length, 6);
  const terminal = () => {
    const { game } = fixture([[...OPENING_PAIRS, ...KING_BOMB]], NO_MUST_BEAT);
    play(game, 0, ...OPENING_PAIRS);
    pass(game, 1, 2);
    return game;
  };
  assert.deepEqual(decisionFixture(terminal).hints[0].cards, KING_BOMB);

  const manyFollows = () => {
    const fourWithThree = ['s3', 'h3', 'c3', 'd3', 'h5', 'h6', 'h7'];
    const { game } = fixture([fourWithThree,
      ['s4', 'h4', 'c4', 'd4', ...Array.from({ length: 9 }, (_, i) => 's' + (5 + i)), 'h14', 's15', 'd14']]);
    play(game, 0, ...fourWithThree);
    return game;
  };
  const many = decisionFixture(manyFollows);
  assert.equal(many.hints.length, 60);
  assert.equal(many.game.view(1).mayPass, false);
  rejected(many.game, 1, 'pass', /有牌能管/);
});

test('A terminal bomb scores once, stays on the table, and the next winner seat leads without the spade 3', () => {
  const options = { ...NO_MUST_BEAT, threeAceBomb: true };
  const { game, dealCalls, redeal } = fixture([[...OPENING_PAIRS, ...KING_BOMB]], options);
  play(game, 0, ...OPENING_PAIRS);
  pass(game, 1, 2);
  assert.equal(game.restart().ok, false);
  assert.equal(game.setOptions(DEFAULT_PAODEKUAI_OPTIONS).ok, false);
  assert.deepEqual(game.view(null).options, options);
  play(game, 0, ...KING_BOMB);
  const final = game.view(null);
  assert.equal(final.phase, 'finished');
  assert.equal(final.turn, null);
  assert.equal(final.lastPlay?.kind, 'bomb');
  assert.equal(final.tablePlays.length, 2);
  assert.deepEqual(final.result?.scores.map(s => [s.spring, s.remainingScore, s.bombScore, s.roundScore, s.totalScore]),
    [[false, 64, 10, 74, 74], [true, -32, -5, -37, -37], [true, -32, -5, -37, -37]]);
  assert.deepEqual(final.totalScores, [74, -37, -37]);
  assertAction(game, 0, null, 'botAction');
  assertAction(game, 0, null, 'timeoutAction');
  assert.equal(game.hint(0).ok, false);
  rejected(game, 0, 'play', /不是出牌/, KING_BOMB);
  assert.ok(game.restart().ok);
  const lobby = game.view(null);
  assert.deepEqual(lobby, { ...final, phase: 'lobby', lastPlay: null, tablePlays: [], trickStartIndex: 0, result: null });
  assert.deepEqual(SEATS.map(seat => game.handOf(seat).length), [0, 0, 0]);
  redeal([['s4'], ['s3']]);
  game.start();
  assert.equal(game.view(null).turn, 0);
  assert.equal(game.view(null).firstPlay, false);
  play(game, 0, 's4');
  assert.deepEqual(dealCalls, [[3, 16], [3, 16]]);
});

test('Only the last bomb in a cleared trick earns points and a loser who played avoids spring', () => {
  const quads = [3, 4, 5].map(rank => ['s', 'h', 'c', 'd'].map(suit => suit + rank));
  const winningPairs = Array.from({ length: 6 }, (_, i) => ['s' + (6 + i), 'h' + (6 + i)]).flat();
  const { game } = fixture([quads[0], quads[1], [...quads[2], ...winningPairs]], NO_MUST_BEAT);
  for (const seat of SEATS) play(game, seat, ...quads[seat]);
  pass(game, 0, 1);
  assert.equal(game.view(null).trickStartIndex, 3);
  play(game, 2, ...winningPairs);
  assert.deepEqual(game.view(null).result?.scores.map(s => [s.spring, s.remainingScore, s.bombScore]), [
    [false, -12, -5], [false, -12, -5], [false, 24, 10],
  ]);
});

for (const [name, options, rounds, seed] of [
  ['default', DEFAULT_PAODEKUAI_OPTIONS, 300, 0x48a301],
  ['optional pass', NO_MUST_BEAT, 100, 0x48a302],
  ['three-ace bomb', { mustBeat: true, threeAceBomb: true }, 100, 0x48a303],
] as const satisfies readonly (readonly [string, PaodekuaiOptions, number, number])[]) {
  test(`Paodekuai three-bot simulation: ${rounds} ${name} rounds`, t => {
    let random = seed;
    const dealDeck = () => {
      const deck = createPaodekuaiDeck();
      for (let i = deck.length - 1; i > 0; i -= 1) {
        random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
        const j = Math.floor(random / 0x100000000 * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      return deck;
    };
    const game = new PaodekuaiGame({ ...stampingContext(), dealDeck });
    assert.ok(game.setOptions(options).ok);
    const allActions = [0, 0, 0];
    const scores = [0, 0, 0];
    let previousWinner: number | null = null;
    let aceBombs = 0;
    const startedAt = performance.now();
    for (let round = 1; round <= rounds; round += 1) {
      game.start();
      const opener = game.view(null).turn!;
      if (previousWinner === null) assert.ok(game.handOf(opener).some(card => card.id === 's3'));
      else assert.equal(opener, previousWinner);
      const acted = new Set<number>();
      let steps = 0;
      while (game.phase === 'playing') {
        assert.ok(++steps <= 144, `round ${round} did not finish`);
        const seat = game.view(null).turn!;
        const decision = game.botAction(seat);
        assert.ok(decision, `round ${round}, seat ${seat}, step ${steps}`);
        apply(game, seat, decision.type, decision.payload);
        allActions[seat] += 1;
        acted.add(seat);
      }
      assert.equal(game.phase, 'finished');
      assert.equal(acted.size, 3);
      const view = game.view(null);
      const result = view.result;
      assert.ok(result);
      previousWinner = result.winner;
      assert.equal(game.handOf(result.winner).length, 0);
      assert.equal(result.scores.reduce((sum, score) => sum + score.roundScore, 0), 0);
      assert.equal(view.totalScores.reduce((a, b) => a + b), 0);
      for (const { seat, roundScore, totalScore } of result.scores) {
        scores[seat] += roundScore;
        assert.equal(totalScore, scores[seat]);
      }
      aceBombs += view.tablePlays.filter(record => record.kind === 'bomb' && record.cards.length === 3).length;
      assert.ok(game.restart().ok);
      assert.deepEqual(game.view(null).totalScores, scores);
    }
    if (options.threeAceBomb) assert.ok(aceBombs > 0);
    else assert.equal(aceBombs, 0);
    t.diagnostic(`${name}: ${rounds} rounds in ${(performance.now() - startedAt).toFixed(1)} ms; commands per seat: ${allActions.join('/')}`);
  });
}
