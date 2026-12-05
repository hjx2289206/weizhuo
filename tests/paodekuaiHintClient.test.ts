import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { effectScope, nextTick } from 'vue';
import { createPaodekuaiDeck, DEFAULT_PAODEKUAI_OPTIONS } from '../shared/paodekuai';
import type { ClientMessage, PaodekuaiSnapshot, ServerMessage } from '../shared/protocol';
import { useGame } from '../src/useGame';

class TestSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static current: TestSocket;
  readyState = TestSocket.CONNECTING;
  readonly sent: ClientMessage[] = [];

  constructor() {
    super();
    TestSocket.current = this;
  }

  open() {
    this.readyState = TestSocket.OPEN;
    this.dispatchEvent(new Event('open'));
  }
  send(message: string) { this.sent.push(JSON.parse(message)); }
  close() {}
  deliver(message: ServerMessage) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }));
  }
}

const cards = createPaodekuaiDeck();
const card = (id: string) => cards.find(entry => entry.id === id)!;
const snapshot: PaodekuaiSnapshot = {
  code: 'TEST', game: 'paodekuai', roomMode: 'tablet', role: 'player', isHost: false, hostSeatId: null,
  hostConnected: true, seatRequests: [], selfSeat: 0, phase: 'playing', turn: 0, firstPlay: false,
  seats: [], hand: ['s3', 's4', 's5', 's6'].map(card), lastPlay: null, tablePlays: [], trickStartIndex: 0,
  options: DEFAULT_PAODEKUAI_OPTIONS, mayPass: false, totalScores: [0, 0, 0], result: null,
  dealAnimation: { id: 1, elapsedMs: 1000, seatCount: 3, cardsPerSeat: 16 },
  spectatorCount: 0, spectatorPhrases: true, turnLimitSeconds: 0, turnRemainingMs: null, turnSeatId: null,
  automation: { available: true, message: null }, message: '', version: 1,
};

function controller(t: TestContext) {
  const globals = globalThis as Record<string, unknown>;
  const browser = {
    location: new URL('http://127.0.0.1/'),
    WebSocket: TestSocket,
    window: { setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {} },
    fetch: async () => ({ ok: false, status: 404 }),
  };
  const originals = Object.fromEntries(Object.keys(browser).map(key => [key, globals[key]]));
  Object.assign(globals, browser);
  const scope = effectScope();
  const game = scope.run(useGame)!;
  const socket = TestSocket.current;
  t.after(() => {
    scope.stop();
    Object.assign(globals, originals);
  });
  socket.open();
  async function receive(next: PaodekuaiSnapshot) {
    socket.deliver({ type: 'state', state: next });
    await nextTick();
  }
  return { game, socket, receive };
}

test('Paodekuai hint replies match the outgoing request, apply in order, and cycle without new commands', async t => {
  const { game, socket, receive } = controller(t);
  await receive(snapshot);
  const request = game.requestHint();
  await Promise.resolve();
  const { id, type } = socket.sent.at(-1)!;
  assert.equal(type, 'hint');
  socket.deliver({ type: 'hint', id: 'unrelated', plays: [{ cards: ['s6'], label: '单张' }] });
  assert.deepEqual(game.selected.value, []);
  const plays = [
    { cards: ['s3'], label: '单张' }, { cards: ['s4'], label: '单张' }, { cards: ['s5'], label: '单张' },
  ];
  socket.deliver({ type: 'hint', id, plays });
  socket.deliver({ type: 'ack', id });
  await request;
  assert.deepEqual(game.hintPlays.value, plays);
  assert.deepEqual(game.selected.value, ['s3']);
  for (const next of ['s4', 's5', 's3']) {
    game.nextHint();
    assert.deepEqual(game.selected.value, [next]);
  }
  assert.equal(socket.sent.filter(message => message.type === 'hint').length, 1);
  assert.equal(socket.sent.some(message => message.type === 'play'), false);
});

const invalidations: [string, Partial<PaodekuaiSnapshot>][] = [
  ['deal', { dealAnimation: { ...snapshot.dealAnimation!, id: 2 } }],
  ['cursor', { lastPlay: { seatId: 2, kind: 'single', cards: [card('h3')] } }],
  ['turn', { turn: 1 }],
  ['hand', { hand: snapshot.hand.slice(0, 3) }],
];
for (const [factor, update] of invalidations) {
  test(`Changing the ${factor} discards a late Paodekuai hint for cards still in hand`, async t => {
    const { game, socket, receive } = controller(t);
    await receive(snapshot);
    const first = game.requestHint();
    await Promise.resolve();
    const old = socket.sent.at(-1)!.id;
    await receive({ ...snapshot, ...update, version: 2 });
    game.selected.value = ['s4'];
    socket.deliver({ type: 'hint', id: old, plays: [{ cards: ['s3'], label: '单张' }] });
    socket.deliver({ type: 'ack', id: old });
    await first;
    assert.deepEqual(game.selected.value, ['s4']);
    assert.deepEqual(game.hintPlays.value, []);

    // Even a cursor/turn/hand that happens to repeat does not revive an old request ID.
    await receive(snapshot);
    const fresh = game.requestHint();
    await Promise.resolve();
    const current = socket.sent.at(-1)!.id;
    assert.notEqual(current, old);
    socket.deliver({ type: 'hint', id: old, plays: [{ cards: ['s3'], label: '单张' }] });
    assert.deepEqual(game.hintPlays.value, []);
    socket.deliver({ type: 'hint', id: current, plays: [{ cards: ['s5'], label: '单张' }] });
    socket.deliver({ type: 'ack', id: current });
    await fresh;
    assert.deepEqual(game.selected.value, ['s5']);
  });
}

test('The Paodekuai controller sends settings and recomputes legal selection from the turn and selected IDs', async t => {
  const { game, socket, receive } = controller(t);
  assert.equal(game.paodekuaiSelectionState.value, null);
  await receive({ ...snapshot, phase: 'lobby', isHost: true, turn: null });
  const options = { mustBeat: false, threeAceBomb: true };
  const setup = game.paodekuaiSetup(options);
  await Promise.resolve();
  const message = socket.sent.at(-1)!;
  assert.equal(message.type, 'paodekuaiSetup');
  assert.deepEqual(message.payload, options);
  socket.deliver({ type: 'ack', id: message.id });
  await setup;

  await receive({ ...snapshot, firstPlay: true });
  game.toggleCard('s4');
  assert.deepEqual(game.paodekuaiSelectionState.value, { canPlay: false, canPass: false, reason: '第一手须带黑桃 3' });
  game.toggleCard('s4');
  game.toggleCard('s3');
  assert.deepEqual(game.paodekuaiSelectionState.value, { canPlay: true, canPass: false, label: '单张' });

  const play = game.playSelected();
  await Promise.resolve();
  const played = socket.sent.at(-1)!;
  assert.equal(played.type, 'play');
  assert.deepEqual(played.payload, { cards: ['s3'] });
  socket.deliver({ type: 'ack', id: played.id });
  await play;

  await receive({ ...snapshot, lastPlay: { seatId: 2, kind: 'single', cards: [card('h3')] }, mayPass: true });
  assert.deepEqual(game.paodekuaiSelectionState.value, { canPlay: false, canPass: true, reason: '管不上前一手牌' });
  const pass = game.pass();
  await Promise.resolve();
  const passed = socket.sent.at(-1)!;
  assert.equal(passed.type, 'pass');
  assert.deepEqual(passed.payload, {});
  socket.deliver({ type: 'ack', id: passed.id });
  await pass;
});
