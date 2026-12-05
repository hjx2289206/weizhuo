import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { PaodekuaiGame } from '../server/games/paodekuai';
import { Room, type Peer } from '../server/room';
import { dealDuration } from '../shared/dealAnimation';
import { GAME_DEFINITIONS } from '../shared/gameCatalog';
import { phoneSeats } from '../shared/tableSeats';
import type { PaodekuaiSnapshot, RoomMode, ServerMessage } from '../shared/protocol';
import { appendResult, readResults, RESULT_HISTORY_KEY, resultFromSnapshot } from '../src/resultHistory';
import { bottomCardText } from '../src/screens/cardText';
import { action, fixedDeck, KING_BOMB, NO_MUST_BEAT, OPENING_PAIRS, PASS, SEATS } from './paodekuaiFixtures';

type TestPeer = Peer & { inbox: ServerMessage[] };

function peer(id: string): TestPeer {
  const inbox: ServerMessage[] = [];
  return {
    id, inbox, role: 'table', seatId: null, token: null, room: null, requestRoom: null,
    send: message => { inbox.push(message); }, supersede() {},
  };
}

function state(room: Room, viewer: Peer): PaodekuaiSnapshot {
  const snapshot = room.snapshotFor(viewer);
  assert.equal(snapshot.game, 'paodekuai');
  return snapshot;
}

function broadcastStates(viewer: TestPeer) {
  return viewer.inbox.filter(message => message.type === 'state').map(({ state }) => state);
}

function roomFixture(t: TestContext, mode: RoomMode = 'phone', fixed: readonly (readonly string[])[] = [['s3']], realFactory = false) {
  const room = new Room('PDK', mode, realFactory ? 'paodekuai' : {
    definition: GAME_DEFINITIONS.paodekuai,
    createEngine: context => new PaodekuaiGame({ ...context, dealDeck: () => fixedDeck(fixed) }),
  });
  t.after(() => room.dispose());
  const game = room.engine;
  assert.ok(game instanceof PaodekuaiGame);
  const host = peer('host');
  room.bindCreator(host, 'create', '房主');

  let sequence = 0;
  function send(as: TestPeer, type: string, payload: Record<string, unknown> = {}, id = 'command-' + ++sequence) {
    const offset = as.inbox.length;
    room.command(as, type, payload, id);
    const result = as.inbox.slice(offset).find(message => (message.type === 'ack' || message.type === 'error') && message.id === id);
    assert.ok(result && (result.type === 'ack' || result.type === 'error'), type);
    return result;
  }
  function ok(as: TestPeer, type: string, payload: Record<string, unknown> = {}, id?: string) {
    const result = send(as, type, payload, id);
    assert.equal(result.type, 'ack', result.type === 'error' ? result.message : undefined);
    return result;
  }
  function refuses(as: TestPeer, type: string, payload: Record<string, unknown>, expected: RegExp) {
    const result = send(as, type, payload);
    assert.equal(result.type, 'error');
    assert.match(result.message, expected);
  }
  function join(seat: number) {
    if (mode === 'phone' && seat === 0) return host;
    const player = peer('seat-' + seat);
    room.bindJoin(player, seat, '玩家' + (seat + 1), 'join-' + seat);
    assert.equal(player.seatId, seat);
    return player;
  }
  function ready(...players: TestPeer[]) {
    for (const player of players) ok(player, 'ready', { ready: true });
  }
  function start(...players: TestPeer[]) {
    ready(...players);
    ok(host, 'start');
  }
  function play(as: TestPeer, ...cards: string[]) { ok(as, 'play', { cards }); }
  function pass(...players: TestPeer[]) { for (const player of players) ok(player, 'pass'); }
  function spectate() {
    const spectator = peer('spectator');
    room.bindSpectator(spectator, 'watch');
    return spectator;
  }

  return { room, game, host, ok, refuses, join, ready, start, play, pass, spectate };
}

for (const mode of ['phone', 'tablet'] as const) {
  test(`The registered internal ${mode} factory fixes three seats and uses the ordinary start gate`, t => {
    const f = roomFixture(t, mode, [], true);
    assert.equal(f.room.seatCount, 3);
    assert.deepEqual(f.room.positions, mode === 'phone' ? phoneSeats(3) : []);
    assert.equal(state(f.room, f.host).seatCountSettings, undefined);
    f.refuses(f.host, 'seatCount', { count: 3 }, /不支持自定义人数/);
    if (mode === 'tablet') {
      f.ok(f.host, 'seats', { positions: phoneSeats(3).slice(0, 2) });
      f.refuses(f.host, 'start', {}, /需要三名玩家入座/);
      f.ok(f.host, 'seats', { positions: phoneSeats(3) });
    }
    const players = SEATS.map(f.join);
    f.refuses(f.host, 'start', {}, /尚未准备/);
    f.start(...players);
    const publicView = state(f.room, f.host);
    assert.equal(publicView.phase, 'playing');
    assert.deepEqual(publicView.seats.map(seat => seat.count), [16, 16, 16]);
    assert.deepEqual([publicView.dealAnimation?.seatCount, publicView.dealAnimation?.cardsPerSeat], [3, 16]);
    const leader = players[publicView.turn!];
    assert.ok(state(f.room, leader).hand.some(card => card.id === 's3'));
    if (mode === 'tablet') assert.deepEqual(publicView.hand, []);
  });
}

test('Host settings enforce phase and booleans and preserve the readiness of managed and bot seats', t => {
  const f = roomFixture(t);
  const managed = f.join(1);
  f.ok(f.host, 'addBot', { seatId: 2 });
  assert.equal(state(f.room, f.host).seats[2].botTier, undefined);
  f.ok(managed, 'autoPlay', { enabled: true });
  f.ready(f.host);
  const initialVersion = f.room.version;
  f.refuses(managed, 'paodekuaiSetup', NO_MUST_BEAT, /只有房主/);
  for (const invalid of [{ mustBeat: 'false', threeAceBomb: false }, { mustBeat: false, threeAceBomb: 0 }, { mustBeat: false }]) {
    f.refuses(f.host, 'paodekuaiSetup', invalid, /规则设置无效/);
  }
  assert.equal(f.room.version, initialVersion);
  f.ok(f.host, 'paodekuaiSetup', { mustBeat: true, threeAceBomb: false });
  assert.deepEqual(state(f.room, f.host).seats.map(seat => seat.ready), [true, true, true]);
  const options = { mustBeat: false, threeAceBomb: true };
  const broadcastCount = broadcastStates(managed).length;
  f.ok(f.host, 'paodekuaiSetup', options);
  assert.equal(broadcastStates(managed).length, broadcastCount + 1);
  assert.deepEqual(state(f.room, f.host).seats.map(seat => seat.ready), [false, true, true]);
  assert.deepEqual(state(f.room, managed).options, options);
  f.start(f.host);
  f.refuses(f.host, 'paodekuaiSetup', NO_MUST_BEAT, /只能在准备阶段/);
  assert.deepEqual(state(f.room, f.host).options, options);
});

test('Snapshots and private hints respect player, public table, spectator, waiter, refresh, and settlement scopes', t => {
  const f = roomFixture(t, 'tablet', [[...OPENING_PAIRS, ...KING_BOMB]]);
  f.ok(f.host, 'seats', { positions: phoneSeats(3) });
  f.ok(f.host, 'paodekuaiSetup', NO_MUST_BEAT);
  let [a, b, c] = SEATS.map(f.join);
  const spectator = f.spectate();
  const waiter = peer('waiting');
  f.room.requestSeat(waiter, 1, '待接替者', 'replace');
  const publicPeers = [f.host, spectator, waiter];

  function auditProjections() {
    const frames = [a, b, c].map(player => state(f.room, player));
    const turn = frames[0].turn;
    for (const [seat, frame] of frames.entries()) {
      assert.deepEqual(frame.hand, f.game.handOf(seat));
      assert.equal('mayPass' in frame, seat === turn);
      const wire = JSON.stringify(frame);
      for (const other of SEATS.filter(id => id !== seat)) {
        for (const card of f.game.handOf(other)) assert.ok(!wire.includes(JSON.stringify(card.id)));
      }
      const mostRecent = broadcastStates([a, b, c][seat]).at(-1);
      assert.deepEqual(mostRecent?.hand, frame.hand);
      assert.equal('mayPass' in mostRecent!, seat === turn);
    }
    for (const publicPeer of publicPeers) {
      const frame = state(f.room, publicPeer);
      assert.deepEqual(frame.hand, []);
      assert.equal('mayPass' in frame, false);
      const wire = JSON.stringify(frame);
      for (const player of frames) {
        for (const card of player.hand) assert.ok(!wire.includes(JSON.stringify(card.id)));
      }
      for (const message of broadcastStates(publicPeer)) {
        assert.deepEqual(message.hand, []);
        assert.equal('mayPass' in message, false);
      }
      assert.deepEqual(frame.result, frames[0].result);
    }
    const publicSummary = JSON.stringify(f.room.summary());
    for (const player of frames) {
      for (const card of player.hand) assert.ok(!publicSummary.includes(JSON.stringify(card.id)));
    }
    assert.ok(!publicSummary.includes('mayPass'));
    assert.ok(!waiter.inbox.some(message => message.type === 'session'));
    assert.ok(!broadcastStates(waiter).length);
  }

  f.start(a, b, c);
  auditProjections();
  f.refuses(spectator, 'hint', {}, /旁观者不能/);
  f.refuses(spectator, 'play', { cards: ['s3'] }, /旁观者不能/);
  f.refuses(waiter, 'hint', {}, /连接已失效/);
  f.refuses(b, 'hint', {}, /没轮到/);
  const version = f.room.version;
  const inboxes = [a, b, c, f.host, spectator, waiter].map(viewer => [viewer, viewer.inbox.length] as const);
  f.ok(a, 'hint', {}, 'opening-hint');
  const replies = a.inbox.slice(inboxes[0][1]);
  assert.deepEqual(replies.map(message => [message.type, 'id' in message ? message.id : undefined]),
    [['hint', 'opening-hint'], ['ack', 'opening-hint']]);
  const hint = replies[0];
  assert.equal(hint.type, 'hint');
  const own = state(f.room, a).hand.map(card => card.id);
  assert.ok(hint.plays.length > 0 && hint.plays.every(item => item.cards.every(id => own.includes(id))));
  for (const [viewer, length] of inboxes.slice(1)) assert.equal(viewer.inbox.length, length);
  assert.equal(f.room.version, version);

  f.play(a, ...OPENING_PAIRS);
  auditProjections();
  const staleB = b;
  b = peer('refreshed-seat');
  f.room.bindResume(b, staleB.token!, 'resume');
  assert.deepEqual(state(f.room, staleB).hand, []);
  auditProjections();
  f.pass(b, c);
  f.room.detach(c);
  const pausedVersion = f.room.version;
  f.ok(a, 'hint', {}, 'paused-hint'); // Same direct request behavior as Doudizhu.
  assert.equal(f.room.version, pausedVersion);
  assert.ok(a.inbox.some(message => message.type === 'hint' && message.id === 'paused-hint'));
  const refreshedC = peer('refreshed-c');
  f.room.bindResume(refreshedC, c.token!, 'resume-c');
  c = refreshedC;

  const bomb = { cards: KING_BOMB };
  f.ok(a, 'play', bomb, 'terminal-bomb');
  const finalVersion = f.room.version;
  const after = state(f.room, a);
  assert.equal(after.phase, 'finished');
  assert.equal(after.lastPlay?.kind, 'bomb');
  assert.deepEqual(after.totalScores, [74, -37, -37]);
  auditProjections();
  const refreshedA = peer('refreshed-a');
  f.room.bindResume(refreshedA, a.token!, 'resume-a');
  a = refreshedA;
  const resumedVersion = f.room.version;
  assert.ok(resumedVersion >= finalVersion);
  f.ok(a, 'play', bomb, 'terminal-bomb');
  assert.equal(f.room.version, resumedVersion);
  assert.deepEqual(state(f.room, a).tablePlays, after.tablePlays);
  assert.deepEqual(state(f.room, a).result, after.result);
  auditProjections();
  f.ok(f.host, 'again');
  const lobby = state(f.room, f.host);
  assert.equal(lobby.result, null);
  assert.deepEqual(lobby.tablePlays, []);
  assert.deepEqual(lobby.totalScores, after.totalScores);
});

test('Replaying a terminal bomb before and after disconnect scores it exactly once', t => {
  const f = roomFixture(t, 'tablet', [[...OPENING_PAIRS, ...KING_BOMB]]);
  f.ok(f.host, 'seats', { positions: phoneSeats(3) });
  f.ok(f.host, 'paodekuaiSetup', NO_MUST_BEAT);
  const [winner, b, c] = SEATS.map(f.join);
  f.start(winner, b, c);
  f.play(winner, ...OPENING_PAIRS);
  f.pass(b, c);

  const token = winner.token;
  assert.ok(token);
  assert.deepEqual(state(f.room, winner).hand.map(card => card.id), KING_BOMB);
  const before = state(f.room, f.host);
  assert.equal(before.result, null);
  assert.deepEqual(before.totalScores, [0, 0, 0]);
  const payload = { cards: KING_BOMB };
  const actionId = 'replayed-terminal-bomb';

  function assertSettled() {
    const after = state(f.room, f.host);
    assert.equal(after.phase, 'finished');
    assert.equal(after.tablePlays.length, before.tablePlays.length + 1);
    const bombs = after.tablePlays.filter(record => record.kind === 'bomb');
    assert.equal(bombs.length, 1);
    assert.equal(bombs[0].seatId, winner.seatId);
    assert.deepEqual(bombs[0].cards.map(card => card.id), KING_BOMB);
    assert.deepEqual(after.result?.scores.map(score => score.bombScore), [10, -5, -5]);
    assert.deepEqual(after.result?.scores.map(score => score.totalScore), [74, -37, -37]);
    assert.deepEqual(after.totalScores, [74, -37, -37]);
  }

  f.ok(winner, 'play', payload, actionId);
  const settledVersion = f.room.version;
  assert.equal(settledVersion, before.version + 1);
  assertSettled();

  f.ok(winner, 'play', payload, actionId);
  assert.equal(f.room.version, settledVersion);
  assertSettled();

  f.room.detach(winner);
  assert.equal(state(f.room, f.host).seats[0].connected, false);
  const resumed = peer('resumed-winner');
  f.room.bindResume(resumed, token, 'resume-winner');
  assert.equal(resumed.seatId, winner.seatId);
  assert.equal(resumed.token, token);
  assert.equal(state(f.room, f.host).seats[0].connected, true);
  const resumedVersion = f.room.version;
  f.ok(resumed, 'play', payload, actionId);
  assert.equal(f.room.version, resumedVersion);
  assertSettled();

  f.ok(f.host, 'again');
  const lobby = state(f.room, f.host);
  assert.equal(lobby.phase, 'lobby');
  assert.equal(lobby.result, null);
  assert.deepEqual(lobby.totalScores, [74, -37, -37]);
});

test('A legal no-answer hint is privately delivered as an empty list', t => {
  const f = roomFixture(t, 'phone', [['s3', ...KING_BOMB]]);
  const [a, b, c] = SEATS.map(f.join);
  f.ok(a, 'paodekuaiSetup', NO_MUST_BEAT);
  f.start(a, b, c);
  f.play(a, 's3');
  f.pass(b, c);
  f.play(a, ...KING_BOMB);
  const countA = a.inbox.length;
  const countC = c.inbox.length;
  const version = f.room.version;
  f.ok(b, 'hint', {}, 'empty-hint');
  assert.deepEqual(b.inbox.at(-2), { type: 'hint', id: 'empty-hint', plays: [] });
  assert.equal(a.inbox.length, countA);
  assert.equal(c.inbox.length, countC);
  assert.equal(f.room.version, version);
});

test('Paodekuai history round-trips the public winner, per-seat scores and played cards', t => {
  const f = roomFixture(t, 'phone', [[...OPENING_PAIRS, ...KING_BOMB]]);
  const [a, b, c] = SEATS.map(f.join);
  const spectator = f.spectate();
  f.ok(a, 'paodekuaiSetup', NO_MUST_BEAT);
  const date = '2026-12-05T00:00:00.000Z';
  function finishRound() {
    f.start(a, b, c);
    assert.equal(resultFromSnapshot(state(f.room, b), date), null);
    f.play(a, ...OPENING_PAIRS);
    f.pass(b, c);
    f.play(a, ...KING_BOMB);
    const result = resultFromSnapshot(state(f.room, b), date);
    assert.ok(result);
    return result;
  }
  const first = finishRound();
  f.ok(a, 'again');
  const second = finishRound();
  assert.notEqual(second.key, first.key);
  assert.equal(second.game, 'paodekuai');
  assert.equal(second.title, '房主获胜');
  assert.equal(second.detail, '1 号座先出完 · 共 2 手');
  assert.deepEqual(second.players, [
    { name: '房主', seat: 0, delta: 74, total: 148 },
    { name: '玩家2', seat: 1, delta: -37, total: -74 },
    { name: '玩家3', seat: 2, delta: -37, total: -74 },
  ]);
  const viewer = state(f.room, b);
  assert.equal(second.players.find(player => player.seat === viewer.selfSeat)?.total, -74);
  assert.equal(second.plays.length, 2);
  assert.equal(second.plays[1].cards, 'K♠ K♥ K♣ K♦');
  assert.deepEqual(resultFromSnapshot(state(f.room, spectator), date), second);

  const records = appendResult(appendResult([], first), second);
  const stored = JSON.stringify(records);
  assert.deepEqual(readResults({ getItem: key => key === RESULT_HISTORY_KEY ? stored : null }), [second, first]);
  for (const player of [a, b, c, spectator]) {
    assert.ok(player.token);
    assert.ok(!stored.includes(player.token));
    for (const card of state(f.room, player).hand) {
      assert.ok(!stored.includes(JSON.stringify(card.id)));
      assert.ok(!second.plays.some(row => row.cards.split(' ').includes(bottomCardText(card).text)));
    }
  }
  assert.ok(!stored.includes('"hand"'));
});

const DEAL_MS = dealDuration(3, 16);
const BOT_MS = 600;

test('Disconnect pauses the turn clock, resume starts a fresh one, and detached managed seats keep playing', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 20_000 });
  const f = roomFixture(t, 'phone', [['s3'], ['s4'], ['s5']]);
  const [a, b, c] = SEATS.map(f.join);
  f.ok(a, 'turnTimer', { seconds: 1 });
  f.ok(a, 'paodekuaiSetup', NO_MUST_BEAT);
  f.ok(c, 'autoPlay', { enabled: true });
  f.start(a, b);
  t.mock.timers.tick(DEAL_MS + 250);
  assert.equal(state(f.room, a).turnRemainingMs, 750);
  const aHand = state(f.room, a).hand;
  f.room.detach(b);
  const pausedVersion = f.room.version;
  assert.equal(state(f.room, a).turnRemainingMs, null);
  assert.match(state(f.room, a).message, /等待重连/);
  t.mock.timers.tick(2500);
  assert.equal(f.room.version, pausedVersion);
  assert.deepEqual(state(f.room, a).hand, aHand);
  assert.deepEqual(state(f.room, a).tablePlays, []);
  assert.equal(state(f.room, a).turn, 0);
  const resumed = peer('resumed');
  f.room.bindResume(resumed, b.token!, 'resume');
  assert.equal(resumed.seatId, 1);
  assert.deepEqual(state(f.room, resumed).hand, f.game.handOf(1));
  assert.equal(state(f.room, a).turnRemainingMs, 1000);
  t.mock.timers.tick(999);
  assert.deepEqual(state(f.room, a).tablePlays, []);
  t.mock.timers.tick(1);
  assert.deepEqual(state(f.room, a).tablePlays[0].cards.map(card => card.id), ['s3']);
  f.room.detach(c);
  f.pass(resumed);
  assert.equal(state(f.room, a).turn, 2);
  assert.equal(state(f.room, a).seats[2].connected, false);
  const awaitingBot = f.room.version;
  t.mock.timers.tick(BOT_MS - 1);
  assert.equal(f.room.version, awaitingBot);
  t.mock.timers.tick(1);
  assert.equal(f.room.version, awaitingBot + 1);
  assert.equal(state(f.room, a).tablePlays.at(-1)?.seatId, 2);
});

test('A computer with the opening card waits for the deal animation', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 20_000 });
  const f = roomFixture(t, 'phone', [['s4'], ['s3']]);
  const c = f.join(2);
  f.ok(f.host, 'addBot', { seatId: 1 });
  f.start(f.host, c);
  const version = f.room.version;
  t.mock.timers.tick(DEAL_MS - 1);
  assert.equal(f.room.version, version);
  assert.deepEqual(state(f.room, f.host).tablePlays, []);
  t.mock.timers.tick(1);
  assert.equal(f.room.version, version + 1);
  assert.ok(state(f.room, f.host).lastPlay?.cards.some(card => card.id === 's3'));
});

const STRAIGHT = ['s3', 's4', 's5', 's6', 's7'];
const FOUR_BOMBS = [8, 10, 12, 13].flatMap(rank => ['s', 'h', 'c', 'd'].map(suit => suit + rank));

function managedFollow(t: TestContext, third: 'bot' | 'human' = 'bot') {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 20_000 });
  const f = roomFixture(t, 'phone', [STRAIGHT, FOUR_BOMBS]);
  f.ok(f.host, 'addBot', { seatId: 1 });
  const c = third === 'human' ? f.join(2) : null;
  if (!c) f.ok(f.host, 'addBot', { seatId: 2 });
  f.start(f.host, ...(c ? [c] : []));
  t.mock.timers.tick(DEAL_MS);
  f.play(f.host, ...STRAIGHT);
  return { ...f, c };
}

for (const failure of ['throws', 'null', 'must-beat rejection'] as const) {
  test(`The rule-bot fallback commits once when botAction ${failure}`, t => {
    const f = managedFollow(t);
    const spectator = f.spectate();
    const originalBot = f.game.botAction.bind(f.game);
    const bot = t.mock.method(f.game, 'botAction', (seat: number) => {
      if (seat !== 1) return originalBot(seat);
      if (failure === 'throws') throw new Error('选择失败');
      return failure === 'null' ? null : PASS;
    });
    const fallback = t.mock.method(f.game, 'timeoutAction');
    const command = t.mock.method(f.game, 'command');
    const version = f.room.version;
    const hostFrames = broadcastStates(f.host).length;
    const publicFrames = broadcastStates(spectator).length;
    t.mock.timers.tick(BOT_MS);
    assert.equal(bot.mock.callCount(), 1);
    assert.equal(fallback.mock.callCount(), 1);
    assert.equal(f.room.version, version + 1);
    assert.equal(broadcastStates(f.host).length, hostFrames + 1);
    assert.equal(broadcastStates(spectator).length, publicFrames + 1);
    const commands = command.mock.calls;
    assert.equal(commands.length, failure === 'must-beat rejection' ? 2 : 1);
    if (commands.length === 2) assert.deepEqual(commands[0].result, { ok: false, message: '有牌能管，请出牌' });
    assert.deepEqual(commands.at(-1)?.result, { ok: true });
    const snapshot = state(f.room, f.host);
    assert.equal(snapshot.lastPlay?.kind, 'bomb');
    assert.equal(snapshot.tablePlays.length, 2);
    assert.equal(snapshot.turn, 2);
    assert.deepEqual(snapshot.automation, { available: true, message: null });
    t.mock.timers.tick(BOT_MS - 1);
    assert.equal(bot.mock.callCount(), 1);
    t.mock.timers.tick(1);
    assert.equal(bot.mock.callCount(), 2);
    assert.equal(f.room.version, version + 2);
  });
}

for (const [behavior, reason] of [
  ['null', '当前座位没有可执行操作'], ['throw', '保底选择失败'], ['rejected', '有牌能管，请出牌'],
] as const) {
  test(`A rule-bot fallback that returns ${behavior} publishes its reason and never retries`, t => {
    const f = managedFollow(t);
    const bot = t.mock.method(f.game, 'botAction', () => null);
    const fallback = t.mock.method(f.game, 'timeoutAction', () => {
      if (behavior === 'throw') throw new Error(reason);
      return behavior === 'null' ? null : PASS;
    });
    const version = f.room.version;
    t.mock.timers.tick(BOT_MS);
    const snapshot = state(f.room, f.host);
    assert.deepEqual(snapshot.automation, { available: false, message: '电脑操作无效：' + reason });
    assert.equal(snapshot.tablePlays.length, 1);
    assert.equal(snapshot.turn, 1);
    assert.equal(f.room.version, version + 1);
    t.mock.timers.tick(10 * BOT_MS);
    assert.equal(f.room.version, version + 1);
    assert.equal(bot.mock.callCount(), 1);
    assert.equal(fallback.mock.callCount(), 1);
  });
}

for (const invalidation of ['cancel', 'takeover', 'pause', 'restart'] as const) {
  test(`A decision invalidated by ${invalidation} during selection never enters the fallback`, t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 20_000 });
    const fixed = invalidation === 'restart' ? [[...OPENING_PAIRS, ...KING_BOMB]] : [['s3'], ['s4'], ['s5']];
    const f = roomFixture(t, 'phone', fixed);
    const [a, b, c] = SEATS.map(f.join);
    f.ok(a, 'paodekuaiSetup', NO_MUST_BEAT);
    f.start(a, b, c);
    t.mock.timers.tick(DEAL_MS);
    const replacement = peer('replacement');
    f.room.requestSeat(replacement, 0, '接替者', 'takeover');
    if (invalidation === 'restart') {
      f.play(a, ...OPENING_PAIRS);
      f.pass(b, c);
    }
    const fallback = t.mock.method(f.game, 'timeoutAction');
    const bot = t.mock.method(f.game, 'botAction', () => {
      switch (invalidation) {
        case 'cancel': f.ok(a, 'autoPlay', { enabled: false }); break;
        case 'takeover': f.ok(a, 'decideSeat', { requestId: 'takeover', approve: true }); break;
        case 'pause': f.room.detach(b); break;
        case 'restart':
          assert.ok(f.game.command(0, 'play', action(...KING_BOMB).payload).ok);
          f.ok(a, 'again');
          break;
      }
      return invalidation === 'takeover' ? action('s3') : null;
    });
    f.ok(a, 'autoPlay', { enabled: true });
    t.mock.timers.tick(BOT_MS);
    assert.equal(bot.mock.callCount(), 1);
    assert.equal(fallback.mock.callCount(), 0);
    const observer = invalidation === 'takeover' ? replacement : a;
    assert.equal(state(f.room, observer).automation.message, null);
    assert.deepEqual(state(f.room, observer).tablePlays, []);
    if (invalidation === 'takeover') assert.equal(replacement.seatId, 0);
    if (invalidation === 'restart') assert.equal(f.room.phase, 'lobby');
    t.mock.timers.tick(BOT_MS * 2);
    assert.equal(fallback.mock.callCount(), 0);
  });
}
