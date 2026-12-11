import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { computed, effectScope, nextTick, ref, type Ref } from 'vue';
import type { Seat } from '../shared/protocol';
import type { GameController } from '../src/useGame';
import {
  createHistoryPager,
  runBoardAction,
  useBoardScreen,
  type BoardScreenSnapshot,
} from '../src/screens/useBoardScreen';

function makeSeat(id: number, overrides: Partial<Seat> = {}): Seat {
  return {
    id,
    name: `玩家${id + 1}`,
    connected: true,
    ready: true,
    count: 0,
    passed: false,
    isBot: false,
    autoPlay: false,
    x: id === 0 ? 0.5 : 0.5,
    y: id === 0 ? 0.9 : 0.1,
    angle: id === 0 ? 0 : 180,
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<BoardScreenSnapshot> = {}): BoardScreenSnapshot {
  return {
    phase: 'lobby',
    turn: null,
    roomMode: 'phone',
    seats: [makeSeat(0), makeSeat(1)],
    selfSeat: 0,
    isHost: true,
    hostSeatId: 0,
    seatRequests: [],
    ...overrides,
  };
}

function makeGameController(overrides: Partial<{ connected: boolean; busy: boolean }> = {}) {
  const error = ref('');
  const busy = ref(overrides.busy ?? false);
  const connected = ref(overrides.connected ?? true);
  const inviteCalls: Array<number | null> = [];
  const game = {
    error,
    busy,
    connected,
    inviteUrl(seat: number | null) {
      inviteCalls.push(seat);
      return `https://table.test/?room=ABCD&seat=${seat ?? 'spectator'}`;
    },
  } as unknown as GameController;
  return { game, error, busy, connected, inviteCalls };
}

function withMockClipboard(
  t: TestContext,
  writeText: (text: string) => Promise<void>,
): void {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { clipboard: { writeText } },
  });
  t.after(() => {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'navigator', originalDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>).navigator;
    }
  });
}

test('runBoardAction prevents re-entrant execution, clears busy in finally, and records errors', async () => {
  const { game, error } = makeGameController();
  const busy = ref(false);

  let releaseFirst!: () => void;
  const firstDone = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });

  let runs = 0;
  const first = runBoardAction(game, busy, async () => {
    runs += 1;
    await firstDone;
  });
  assert.equal(busy.value, true);

  // Re-entrant call while busy must be ignored.
  await runBoardAction(game, busy, () => {
    runs += 1;
  });
  assert.equal(runs, 1);

  releaseFirst();
  await first;
  assert.equal(busy.value, false);
  assert.equal(error.value, '');

  await runBoardAction(game, busy, () => {
    throw new Error('落子非法');
  });
  assert.equal(busy.value, false);
  assert.equal(error.value, '落子非法');

  await runBoardAction(game, busy, () => {
    throw 'non-error failure';
  });
  assert.equal(busy.value, false);
  assert.equal(error.value, '操作失败');
});

test('createHistoryPager computes pageCount, slices items, jumps to latest, and clamps on shrink', async (t) => {
  const scope = effectScope();
  t.after(() => scope.stop());

  const moveCount = ref(0);
  const pager = scope.run(() => createHistoryPager(moveCount, 6))!;

  assert.equal(pager.pageCount.value, 1);
  assert.equal(pager.historyPage.value, 0);
  assert.deepEqual(pager.slice([]), []);

  const moves = Array.from({ length: 14 }, (_, i) => `m${i + 1}`);
  moveCount.value = moves.length;
  await nextTick();
  assert.equal(pager.pageCount.value, 3);

  pager.openLatest();
  assert.equal(pager.historyPage.value, 2);
  assert.deepEqual(pager.slice(moves), ['m13', 'm14']);

  pager.historyPage.value = 1;
  assert.deepEqual(pager.slice(moves), ['m7', 'm8', 'm9', 'm10', 'm11', 'm12']);

  // Shrinking moves (e.g. undo / rematch) clamps historyPage to the last valid page.
  pager.openLatest();
  assert.equal(pager.historyPage.value, 2);
  moveCount.value = 6;
  await nextTick();
  assert.equal(pager.pageCount.value, 1);
  assert.equal(pager.historyPage.value, 0);

  moveCount.value = 0;
  await nextTick();
  assert.equal(pager.pageCount.value, 1);
  assert.equal(pager.historyPage.value, 0);
});

test('useBoardScreen derives online lobby, ready/unready, and disconnect-pause flags', (t) => {
  const scope = effectScope();
  t.after(() => scope.stop());

  const state: Ref<BoardScreenSnapshot | null> = ref(
    makeSnapshot({
      phase: 'lobby',
      roomMode: 'phone',
      selfSeat: 0,
      seats: [makeSeat(0, { ready: true }), makeSeat(1, { ready: false })],
    }),
  );
  const { game, busy, connected } = makeGameController();
  const animating = ref(false);

  const screen = scope.run(() =>
    useBoardScreen({
      snapshot: computed(() => state.value),
      game,
      animating,
    }),
  )!;

  assert.equal(screen.shared.value, false);
  assert.equal(screen.computer.value, null);
  assert.equal(screen.thinking.value, false);
  assert.equal(screen.opposed.value, false);
  assert.equal(screen.humanSide.value, null);
  assert.equal(screen.side.value, 0);
  assert.equal(screen.me.value?.id, 0);
  assert.equal(screen.paused.value, false);
  assert.equal(screen.locked.value, false);
  assert.equal(screen.canStart.value, false);

  // Both seats ready in lobby -> canStart becomes true.
  state.value = makeSnapshot({
    phase: 'lobby',
    roomMode: 'phone',
    selfSeat: 0,
    seats: [makeSeat(0, { ready: true }), makeSeat(1, { ready: true })],
  });
  assert.equal(screen.canStart.value, true);

  // Unoccupied seat -> canStart is false.
  state.value = makeSnapshot({
    phase: 'lobby',
    roomMode: 'phone',
    selfSeat: 0,
    seats: [makeSeat(0, { ready: true }), makeSeat(1, { name: null, ready: true })],
  });
  assert.equal(screen.canStart.value, false);

  // Disconnected human seat while playing -> paused and locked.
  state.value = makeSnapshot({
    phase: 'playing',
    roomMode: 'phone',
    selfSeat: 0,
    seats: [makeSeat(0), makeSeat(1, { connected: false, isBot: false })],
  });
  assert.equal(screen.paused.value, true);
  assert.equal(screen.locked.value, true);

  // Disconnected bot seat does NOT pause the match.
  state.value = makeSnapshot({
    phase: 'playing',
    roomMode: 'phone',
    selfSeat: 0,
    seats: [makeSeat(0), makeSeat(1, { connected: false, isBot: true })],
  });
  assert.equal(screen.paused.value, false);
  assert.equal(screen.locked.value, false);

  // Busy / disconnected socket / animating lock the board.
  animating.value = true;
  assert.equal(screen.locked.value, true);
  animating.value = false;
  busy.value = true;
  assert.equal(screen.homeBusy.value, true);
  assert.equal(screen.locked.value, true);
  busy.value = false;
  connected.value = false;
  assert.equal(screen.locked.value, true);
});

test('useBoardScreen derives tablet shared, vs-computer, and custom paused modes', (t) => {
  const scope = effectScope();
  t.after(() => scope.stop());

  const state: Ref<BoardScreenSnapshot | null> = ref(
    makeSnapshot({
      phase: 'lobby',
      roomMode: 'tablet',
      selfSeat: null,
      seats: [makeSeat(0, { name: null, ready: false }), makeSeat(1, { name: null, ready: false })],
    }),
  );
  const { game } = makeGameController();

  const screen = scope.run(() =>
    useBoardScreen({
      snapshot: computed(() => state.value),
      game,
    }),
  )!;

  // Tablet shared mode without AI.
  assert.equal(screen.shared.value, true);
  assert.equal(screen.opposed.value, true);
  assert.equal(screen.computer.value, null);
  assert.equal(screen.humanSide.value, null);
  assert.equal(screen.side.value, null);
  assert.equal(screen.canStart.value, true);

  // Playing in tablet mode does not pause even if seats are disconnected.
  state.value = makeSnapshot({
    phase: 'playing',
    roomMode: 'tablet',
    selfSeat: 1,
    seats: [makeSeat(0, { connected: false }), makeSeat(1)],
  });
  assert.equal(screen.paused.value, false);
  assert.equal(screen.side.value, 1);

  // Vs-computer mode derives humanSide opposite to AI side and reports thinking.
  state.value = makeSnapshot({
    phase: 'playing',
    roomMode: 'tablet',
    selfSeat: null,
    seats: [makeSeat(0), makeSeat(1)],
    boardAi: {
      config: { side: 0, difficulty: 'normal' },
      thinking: true,
      error: null,
    },
  });
  assert.equal(screen.shared.value, true);
  assert.equal(screen.opposed.value, false);
  assert.equal(screen.thinking.value, true);
  assert.equal(screen.humanSide.value, 1);
  assert.equal(screen.side.value, 1);
  assert.equal(screen.me.value?.id, 1);

  // AI on side 1 -> humanSide 0.
  state.value = makeSnapshot({
    phase: 'playing',
    roomMode: 'tablet',
    selfSeat: null,
    seats: [makeSeat(0), makeSeat(1)],
    boardAi: {
      config: { side: 1, difficulty: 'hard' },
      thinking: false,
      error: null,
    },
  });
  assert.equal(screen.humanSide.value, 0);
  assert.equal(screen.side.value, 0);
  assert.equal(screen.me.value?.id, 0);

  // Custom paused computed override takes precedence.
  const customPaused = ref(true);
  const customScreen = scope.run(() =>
    useBoardScreen({
      snapshot: computed(() => state.value),
      game,
      paused: computed(() => customPaused.value),
    }),
  )!;
  assert.equal(customScreen.paused.value, true);
  assert.equal(customScreen.locked.value, true);
  customPaused.value = false;
  assert.equal(customScreen.paused.value, false);
  assert.equal(customScreen.locked.value, false);
});

test('useBoardScreen copyInvite handles clipboard success and failure fallback', async (t) => {
  const scope = effectScope();
  t.after(() => scope.stop());

  const state = ref<BoardScreenSnapshot | null>(makeSnapshot());
  const { game, inviteCalls } = makeGameController();
  const screen = scope.run(() =>
    useBoardScreen({
      snapshot: computed(() => state.value),
      game,
    }),
  )!;

  const copiedTexts: string[] = [];
  withMockClipboard(t, async (text) => {
    copiedTexts.push(text);
  });

  await screen.copyInvite(1, (seat) => (seat === 0 ? '红方' : '黑方'));
  assert.deepEqual(inviteCalls, [1]);
  assert.deepEqual(copiedTexts, ['https://table.test/?room=ABCD&seat=1']);
  assert.equal(screen.copied.value, '已复制黑方链接');

  withMockClipboard(t, async () => {
    throw new Error('Clipboard permission denied');
  });
  await screen.copyInvite(0, (seat) => (seat === 0 ? '红方' : '黑方'));
  assert.equal(screen.copied.value, '可以长按下方链接复制');
});
