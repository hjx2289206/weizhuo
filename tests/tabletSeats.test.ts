import assert from 'node:assert/strict';
import test from 'node:test';
import { computed, effectScope, nextTick, ref, type Ref } from 'vue';
import type { GameKind, Phase, Position, Seat, Snapshot, TablePlay } from '../shared/protocol';
import type { SeatCountSettings } from '../shared/tableSeats';
import type { GameController } from '../src/useGame';
import type { DoudizhuView } from '../src/screens/useDoudizhuView';
import type { GameViewCommon } from '../src/screens/useGameView';
import type { GuandanView } from '../src/screens/useGuandanView';
import { useTabletSeats } from '../src/useTabletSeats';

function makeSeat(id: number, overrides: Partial<Seat> = {}): Seat {
  return {
    id,
    name: null,
    connected: false,
    ready: false,
    count: 0,
    passed: false,
    isBot: false,
    autoPlay: false,
    x: 0.5,
    y: 0.9,
    angle: 0,
    ...overrides,
  };
}

interface HarnessOptions {
  gameKind?: GameKind;
  phase?: Phase;
  seatCount?: number;
  seats?: Seat[];
  readOnly?: boolean;
  setSeatsImpl?: (positions: Position[]) => Promise<void>;
  playedLevel?: number;
  roleLabel?: (seat: Seat) => string;
}

function createHarness(opts: HarnessOptions = {}) {
  const gameKind = ref<GameKind>(opts.gameKind ?? 'doudizhu');
  const phase = ref<Phase>(opts.phase ?? 'lobby');
  const seatCount = ref(opts.seatCount ?? 3);
  const roomCode = ref('ROOM1');
  const error = ref('');
  const seatCountSettings = ref<SeatCountSettings | undefined>(undefined);
  const rawSeats = ref<Seat[]>(opts.seats ?? []);
  const isHost = ref(true);

  const setSeatsCalls: Position[][] = [];
  const defaultSetSeats = async (positions: Position[]) => {
    setSeatsCalls.push(positions);
  };
  let setSeatsHandler = opts.setSeatsImpl ?? defaultSetSeats;

  const state = computed<Snapshot | null>(
    () =>
      ({
        game: gameKind.value,
        phase: phase.value,
        seats: rawSeats.value,
        isHost: isHost.value,
        seatRequests: [],
        seatCountSettings: seatCountSettings.value,
      }) as unknown as Snapshot,
  );

  const game = {
    state,
    roomCode,
    error,
    setSeats: (positions: Position[]) => setSeatsHandler(positions),
  } as unknown as GameController;

  const common = {
    seatCount: computed(() => seatCount.value),
    phase: computed(() => phase.value),
  } as unknown as GameViewCommon;

  const ddzView = {
    roleLabel: opts.roleLabel ?? ((seat: Seat) => (seat.id === 0 ? '地主' : '')),
  } as unknown as DoudizhuView;

  const playedLevel = ref(opts.playedLevel ?? 5);
  const rankMap: Record<number, string> = { 5: '5', 13: 'K', 14: 'A', 15: '2' };
  const gu = {
    playedLevel: computed(() => playedLevel.value),
    teamTagOf: (seatId: number) => (seatId % 2 === 0 ? '1·3 队' : '2·4 队'),
    rankLabel: (rank: number) => rankMap[rank] ?? String(rank),
  } as unknown as GuandanView;

  const stageEl: Ref<HTMLElement | null> = ref({
    getBoundingClientRect: () => ({
      left: 100,
      top: 50,
      width: 1000,
      height: 600,
    }),
  } as unknown as HTMLElement);
  const stageSize = ref({ w: 1000, h: 600 });
  const readOnly = ref(opts.readOnly ?? false);

  return {
    gameKind,
    phase,
    seatCount,
    roomCode,
    error,
    seatCountSettings,
    rawSeats,
    isHost,
    playedLevel,
    stageEl,
    stageSize,
    readOnly,
    setSeatsCalls,
    setSetSeatsHandler(fn: (positions: Position[]) => Promise<void>) {
      setSeatsHandler = fn;
    },
    options: {
      game,
      common,
      ddzView,
      gu,
      stageEl,
      stageSize,
      readOnly: () => readOnly.value,
    },
  };
}

test('useTabletSeats reconciles draft against authoritative server seats and room switches', async (t) => {
  const scope = effectScope();
  t.after(() => scope.stop());

  const h = createHarness({ seatCount: 3 });
  // Hold first setSeats in flight so server lags behind local taps.
  let resolveFirst!: () => void;
  h.setSetSeatsHandler(
    (positions) =>
      new Promise<void>((resolve) => {
        h.setSeatsCalls.push(positions);
        if (h.setSeatsCalls.length === 1) {
          resolveFirst = resolve;
        } else {
          resolve();
        }
      }),
  );

  const tablet = scope.run(() => useTabletSeats(h.options))!;

  const p0: Position = { x: 0.5, y: 0.9, angle: 0 };
  const p1: Position = { x: 0.1, y: 0.3, angle: 90 };
  tablet.placeSeat(p0);
  tablet.placeSeat(p1);
  assert.equal(tablet.draft.value.length, 2);
  assert.equal(tablet.seats.value.length, 2);

  // Authoritative broadcast confirms p0 while p1 is still pending locally -> keep p1 in draft.
  h.rawSeats.value = [makeSeat(0, p0)];
  await nextTick();
  assert.deepEqual(tablet.draft.value, [p0, p1]);
  assert.equal(tablet.seats.value.length, 2);
  assert.equal(tablet.seats.value[1]!.id, 1);

  resolveFirst();
  await Promise.resolve();
  await Promise.resolve();
  // Second queued sync dispatches both seats.
  assert.equal(h.setSeatsCalls.length, 2);
  assert.deepEqual(h.setSeatsCalls[1], [p0, p1]);

  // Divergent authoritative state replaces draft.
  const serverOverride: Position = { x: 0.9, y: 0.5, angle: -90 };
  h.rawSeats.value = [makeSeat(0, serverOverride)];
  await nextTick();
  assert.deepEqual(tablet.draft.value, [serverOverride]);

  // Switching room code clears draft.
  h.roomCode.value = 'ROOM2';
  await nextTick();
  assert.deepEqual(tablet.draft.value, []);
});

test('useTabletSeats stage tap placement math snaps to nearest edge and ignores center/existing seats', (t) => {
  const scope = effectScope();
  t.after(() => scope.stop());

  const h = createHarness({ seatCount: 4 });
  const tablet = scope.run(() => useTabletSeats(h.options))!;

  const makeClick = (clientX: number, clientY: number, insideSeat = false) =>
    ({
      clientX,
      clientY,
      target: {
        closest: (selector: string) => (insideSeat && selector === '.tablet-seat' ? {} : null),
      },
    }) as unknown as MouseEvent;

  // Center tap (nx=0.5, ny=0.5) is ignored (> 0.22 from all edges).
  tablet.placeSeatFromStageClick(makeClick(600, 350));
  assert.equal(tablet.draft.value.length, 0);

  // Tap inside an existing .tablet-seat element is ignored.
  tablet.placeSeatFromStageClick(makeClick(120, 350, true));
  assert.equal(tablet.draft.value.length, 0);

  // Left edge tap: clientX=120 -> nx=0.02, clientY=350 -> ny=0.5 -> snaps x=0.1, y=0.5, angle=90.
  tablet.placeSeatFromStageClick(makeClick(120, 350));
  assert.equal(tablet.draft.value.length, 1);
  assert.deepEqual(tablet.draft.value[0], { x: 0.1, y: 0.5, angle: 90 });

  // Bottom-right corner tap: clientX=1080 -> nx=0.98, clientY=630 -> ny=0.9667 -> snaps y=0.9, x clamped to 0.9.
  tablet.placeSeatFromStageClick(makeClick(1080, 630));
  assert.equal(tablet.draft.value.length, 2);
  assert.equal(tablet.draft.value[1]!.x, 0.9);
  assert.equal(tablet.draft.value[1]!.y, 0.9);

  // Top edge near left outside stage bounds -> clamped to [0.1, 0.9].
  tablet.placeSeatFromStageClick(makeClick(50, 55));
  assert.equal(tablet.draft.value.length, 3);
  assert.deepEqual(tablet.draft.value[2], { x: 0.1, y: 0.1, angle: 135 });

  // seatStyle returns percentage coords and CSS custom properties.
  const style = tablet.seatStyle({ x: 0.5, y: 0.9, angle: 0 });
  assert.match(style.left!, /^\d+(?:\.\d+)?%$/);
  assert.match(style.top!, /^\d+(?:\.\d+)?%$/);
  assert.equal(style['--seat-angle'], '0deg');
  assert.equal(style['--seat-scale'], '1');
});

test('useTabletSeats formats seatLabel, claimLabel, and computes lobby readiness predicates', () => {
  const scope = effectScope();
  const h = createHarness({
    gameKind: 'doudizhu',
    phase: 'lobby',
    seatCount: 3,
    seats: [
      makeSeat(0, { name: 'A', connected: true, ready: true }),
      makeSeat(1, { name: 'B', connected: false, ready: true, isBot: true }),
      makeSeat(2, { name: null, connected: false, ready: false }),
    ],
  });

  const tablet = scope.run(() => useTabletSeats(h.options))!;

  assert.equal(tablet.isLobby.value, true);
  assert.equal(tablet.isPlaying.value, false);
  assert.equal(tablet.isHost.value, true);
  assert.equal(tablet.readyCount.value, 2);
  assert.equal(tablet.allConnected.value, false);
  assert.equal(tablet.canStart.value, false);
  assert.equal(tablet.canClearEmpty.value, true);
  assert.equal(tablet.canReset.value, false);
  assert.equal(tablet.seatLabel(h.rawSeats.value[0]!), '地主');
  assert.equal(tablet.seatLabel(h.rawSeats.value[1]!), '待定身份');

  // Make seat 2 autoPlay + ready + claimed -> allConnected and canStart become true.
  h.rawSeats.value = [
    makeSeat(0, { name: 'A', connected: true, ready: true }),
    makeSeat(1, { name: 'B', connected: false, ready: true, isBot: true }),
    makeSeat(2, { name: 'C', connected: false, ready: true, autoPlay: true }),
  ];
  assert.equal(tablet.allConnected.value, true);
  assert.equal(tablet.canStart.value, true);
  assert.equal(tablet.canClearEmpty.value, false);

  // Switch to Guandan: team tags & wild-card claim formatting, configuration locked.
  h.gameKind.value = 'guandan';
  h.seatCount.value = 4;
  h.playedLevel.value = 13;
  assert.equal(tablet.isGuandan.value, true);
  assert.equal(tablet.canConfigure.value, false);
  assert.equal(tablet.canReset.value, false);
  assert.equal(tablet.seatLabel(makeSeat(0)), '1·3 队');
  assert.equal(tablet.seatLabel(makeSeat(1)), '2·4 队');

  const playWithWild: TablePlay = {
    id: 'p1',
    seatId: 0,
    cards: [],
    kind: 'triple',
    scatter: { x: 0, y: 0, angle: 0 },
    claim: {
      key: 'triple-14',
      kind: 'triple',
      label: '三张 A',
      count: 3,
      primaryRank: 14,
      secondaryRank: null,
      low: null,
      suit: null,
      substitutions: [{ cardId: 'hK', rank: 14, suit: 'spade' }],
    },
  };
  assert.equal(tablet.claimLabel(playWithWild), '三张 A · 红桃K 当 ♠A');

  const playWithoutSubs: TablePlay = {
    ...playWithWild,
    claim: { ...playWithWild.claim!, substitutions: [] },
  };
  assert.equal(tablet.claimLabel(playWithoutSubs), '三张 A');

  scope.stop();
});

test('useTabletSeats resetSeats clears draft and syncs; syncSeats error restores authoritative seats', async (t) => {
  const scope = effectScope();
  t.after(() => scope.stop());

  const initial: Position = { x: 0.5, y: 0.9, angle: 0 };
  const h = createHarness({
    seatCount: 3,
    seats: [makeSeat(0, initial)],
  });
  const tablet = scope.run(() => useTabletSeats(h.options))!;

  // Sync initial authoritative seat, then resetSeats sends [].
  tablet.resetSeats();
  await Promise.resolve();
  assert.deepEqual(tablet.draft.value, []);
  assert.deepEqual(h.setSeatsCalls, [[]]);

  // Rejecting setSeats restores authoritative seats and records error once.
  h.setSetSeatsHandler(async () => {
    throw new Error('人数已满');
  });
  tablet.placeSeat({ x: 0.1, y: 0.5, angle: 90 });
  await Promise.resolve();
  await Promise.resolve();

  assert.deepEqual(tablet.draft.value, [initial]);
  assert.equal(h.error.value, '人数已满');
});
