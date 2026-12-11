import { computed, ref, watch, type Ref } from 'vue';
import type { Position, Seat, TablePlay } from '../shared/protocol';
import type { GameController } from './useGame';
import { orientationForSeat } from './tableLayout';
import { recommendedTabletSeats, tabletSeatLayout } from './tabletSeatLayout';
import { suitGlyph } from './screens/cardText';
import type { DoudizhuView } from './screens/useDoudizhuView';
import type { GameViewCommon } from './screens/useGameView';
import type { GuandanView } from './screens/useGuandanView';

export interface UseTabletSeatsOptions {
  game: GameController;
  common: GameViewCommon;
  ddzView: DoudizhuView;
  gu: GuandanView;
  stageEl: Ref<HTMLElement | null>;
  stageSize: Ref<{ w: number; h: number }>;
  readOnly: () => boolean;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/**
 * Manages tablet seat placement drafts, edge-tap placement math, seat labels/claims,
 * and lobby readiness predicates.
 */
export function useTabletSeats(options: UseTabletSeatsOptions) {
  const { game, common, ddzView, gu, stageEl, stageSize } = options;
  const { state, roomCode } = game;
  const { phase } = common;
  const { roleLabel } = ddzView;

  const gameKind = computed(() => state.value?.game ?? null);
  const isGuandan = computed(() => gameKind.value === 'guandan');
  const expectedSeats = common.seatCount;
  const seatSuggestions = computed(() =>
    expectedSeats.value > 4 ? recommendedTabletSeats(expectedSeats.value) : [],
  );

  /** Authoritative placements broadcast by the server. */
  const authoritativeSeats = computed<Position[]>(() =>
    (state.value?.seats ?? []).map((seat) => ({ x: seat.x, y: seat.y, angle: seat.angle })),
  );
  /** Host-side projection: taps the host has made that the server has not broadcast yet. */
  const draft = ref<Position[]>([]);

  const seats = computed<Seat[]>(() => {
    const placed = state.value?.seats ?? [];
    const pending = draft.value.slice(placed.length);
    if (pending.length === 0) return placed;
    return [
      ...placed,
      ...pending.map((position, index) => ({
        id: placed.length + index,
        name: null,
        connected: false,
        ready: false,
        count: 0,
        passed: false,
        isBot: false,
        autoPlay: false,
        ...position,
      })),
    ];
  });

  const isLobby = computed(() => phase.value === 'lobby');
  const isPlaying = computed(() => phase.value === 'playing' || phase.value === 'finished');
  /** Per-recipient host flag from the snapshot: never inferred from local state. */
  const isHost = computed(() => state.value?.isHost === true);
  const pendingRequests = computed(() => state.value?.seatRequests ?? []);
  const anyClaimed = computed(() => seats.value.some((seat) => seat.name !== null));
  const canConfigure = computed(
    () =>
      !options.readOnly() &&
      !isGuandan.value &&
      isLobby.value &&
      draft.value.length < expectedSeats.value,
  );
  /** Trimming trailing empty positions preserves the identifiers of occupied seats. */
  const canClearEmpty = computed(() => {
    if (isGuandan.value || !isLobby.value) return false;
    const placed = state.value?.seats ?? [];
    return placed.length > 0 && placed[placed.length - 1]!.name === null;
  });
  const canReset = computed(
    () => !isGuandan.value && isLobby.value && seats.value.length > 0 && !anyClaimed.value,
  );
  // A robot or an opted-in 托管 seat keeps the round moving without a socket, so it is not offline.
  const allConnected = computed(
    () =>
      seats.value.length > 0 &&
      seats.value.every((seat) => seat.connected || seat.isBot === true || seat.autoPlay === true),
  );
  const canStart = computed(
    () =>
      isLobby.value &&
      seats.value.length === expectedSeats.value &&
      seats.value.every(
        (seat) =>
          (seat.connected || seat.isBot === true || seat.autoPlay === true) &&
          seat.ready &&
          seat.name !== null,
      ),
  );
  const readyCount = computed(() => seats.value.filter((seat) => seat.ready).length);

  // Placement is serialized: `draft` is the host's projected placement, every tap
  // appends to it locally and the whole array is sent one request at a time. The
  // server acks before it broadcasts, so the snapshot always lags a burst of taps;
  // the draft is never rebuilt from it.
  let seatSyncInFlight = false;
  let seatSyncKey: string | null = null;

  function reconcileDraft(): void {
    const authoritative = authoritativeSeats.value;
    const pendingAppend =
      draft.value.length > authoritative.length &&
      authoritative.every((position, index) => {
        const local = draft.value[index];
        return (
          local !== undefined &&
          local.x === position.x &&
          local.y === position.y &&
          local.angle === position.angle
        );
      });
    if (!pendingAppend || (state.value?.seatCountSettings && !seatSyncInFlight))
      draft.value = authoritative;
  }

  watch(authoritativeSeats, reconcileDraft);
  watch(expectedSeats, () => {
    draft.value = authoritativeSeats.value;
    seatSyncKey = JSON.stringify(draft.value);
  });

  // A draft belongs to one room: a new room code must not inherit old seats.
  watch(roomCode, () => {
    draft.value = [];
    seatSyncKey = null;
  });

  async function syncSeats(): Promise<void> {
    if (seatSyncInFlight) return;
    const key = JSON.stringify(draft.value);
    if (seatSyncKey === key) return;
    seatSyncInFlight = true;
    let failed = false;
    try {
      await game.setSeats(draft.value.map((position) => ({ ...position })));
      seatSyncKey = key;
    } catch (caught) {
      // Drop the rejected draft instead of replaying it: the host sees the
      // authoritative placement again and retries by tapping.
      failed = true;
      seatSyncKey = null;
      draft.value = authoritativeSeats.value;
      const message = caught instanceof Error && caught.message ? caught.message : '座位设置失败';
      if (!game.error.value) game.error.value = message;
    } finally {
      seatSyncInFlight = false;
    }
    if (!failed && seatSyncKey !== JSON.stringify(draft.value)) void syncSeats();
  }

  function resetSeats(): void {
    draft.value = [];
    void syncSeats();
  }

  function placeSeat(position: Position): void {
    if (!canConfigure.value) return;
    draft.value = [...draft.value, position];
    void syncSeats();
  }

  /** Adds a seat when the host taps a stage edge; middle taps are ignored. */
  function placeSeatFromStageClick(event: MouseEvent): void {
    if (!canConfigure.value || !stageEl.value) return;
    if ((event.target as HTMLElement).closest('.tablet-seat')) return;
    const rect = stageEl.value.getBoundingClientRect();
    const nx = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    const ny = clamp((event.clientY - rect.top) / rect.height, 0, 1);
    const distances = { left: nx, right: 1 - nx, top: ny, bottom: 1 - ny };
    const edge = (Object.keys(distances) as Array<keyof typeof distances>).reduce((a, b) =>
      distances[a] <= distances[b] ? a : b,
    );
    if (distances[edge] > 0.22) return;
    let x = nx;
    let y = ny;
    if (edge === 'left') x = 0.1;
    else if (edge === 'right') x = 0.9;
    else if (edge === 'top') y = 0.1;
    else y = 0.9;
    x = clamp(x, 0.1, 0.9);
    y = clamp(y, 0.1, 0.9);
    placeSeat({ x, y, angle: orientationForSeat({ x, y }) });
  }

  function seatStyle(seat: Position): Record<string, string> {
    const layout = tabletSeatLayout(seat, stageSize.value, expectedSeats.value);
    return {
      left: `${layout.left}%`,
      top: `${layout.top}%`,
      '--seat-angle': `${layout.angle}deg`,
      '--seat-scale': String(layout.scale),
    };
  }

  function seatLabel(seat: Seat): string {
    return isGuandan.value ? gu.teamTagOf(seat.id) : roleLabel(seat) || '待定身份';
  }

  /** Public text for a throw that used wild cards: which level card stood in for what. */
  function claimLabel(play: TablePlay): string {
    const claim = play.claim;
    if (!claim || !isGuandan.value) return '';
    const level = gu.rankLabel(gu.playedLevel.value);
    const subs = claim.substitutions
      .map((item) => `红桃${level} 当 ${suitGlyph(item.suit)}${gu.rankLabel(item.rank)}`)
      .join('、');
    return subs ? `${claim.label} · ${subs}` : claim.label;
  }

  return {
    gameKind,
    isGuandan,
    expectedSeats,
    seatSuggestions,
    draft,
    seats,
    isLobby,
    isPlaying,
    isHost,
    pendingRequests,
    canConfigure,
    canClearEmpty,
    canReset,
    allConnected,
    canStart,
    readyCount,
    resetSeats,
    placeSeat,
    placeSeatFromStageClick,
    seatStyle,
    seatLabel,
    claimLabel,
  };
}
