import { computed, ref, watch, type ComputedRef, type Ref } from 'vue';
import type { Phase, RoomMode, Seat, SeatRequest } from '../../shared/protocol';
import type { BoardAiConfig } from '../../shared/boardAi';
import type { GameController } from '../useGame';

export interface BoardScreenSnapshot {
  phase: Phase;
  turn: number | null;
  roomMode: RoomMode;
  seats: Seat[];
  selfSeat: number | null;
  isHost: boolean;
  hostSeatId: number | null;
  seatRequests: SeatRequest[];
  boardAi?: { config: BoardAiConfig | null; thinking: boolean; error: string | null };
}

export async function runBoardAction(
  game: GameController,
  busy: Ref<boolean>,
  action: () => Promise<void> | void,
): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    await action();
  } catch (error) {
    game.error.value = error instanceof Error ? error.message : '操作失败';
  } finally {
    busy.value = false;
  }
}

export function createHistoryPager(moveCount: Ref<number> | ComputedRef<number>, pageSize = 6) {
  const historyPage = ref(0);
  const pageCount = computed(() => Math.max(1, Math.ceil(moveCount.value / pageSize)));

  watch(pageCount, (count) => {
    if (historyPage.value >= count) historyPage.value = count - 1;
  });

  function openLatest(): void {
    historyPage.value = pageCount.value - 1;
  }

  function slice<T>(items: readonly T[]): T[] {
    const start = historyPage.value * pageSize;
    return items.slice(start, start + pageSize);
  }

  return { historyPage, pageCount, openLatest, slice };
}

export interface UseBoardScreenOptions<T extends BoardScreenSnapshot> {
  snapshot: ComputedRef<T | null>;
  game: GameController;
  animating?: Ref<boolean>;
  paused?: ComputedRef<boolean>;
}

export function useBoardScreen<T extends BoardScreenSnapshot>(options: UseBoardScreenOptions<T>) {
  const { snapshot, game } = options;
  const animating = options.animating ?? ref(false);
  const localBusy = ref(false);
  const copied = ref('');

  const shared = computed(() => snapshot.value?.roomMode === 'tablet');
  const computer = computed(() => snapshot.value?.boardAi?.config ?? null);
  const thinking = computed(() => snapshot.value?.boardAi?.thinking === true);
  const opposed = computed(() => shared.value && !computer.value);
  const humanSide = computed<0 | 1 | null>(() =>
    computer.value ? (computer.value.side === 0 ? 1 : 0) : null,
  );
  const side = computed<0 | 1 | null>(() => {
    if (shared.value && computer.value) return humanSide.value;
    const seat = snapshot.value?.selfSeat;
    return seat === 0 || seat === 1 ? seat : null;
  });
  const me = computed(() => snapshot.value?.seats.find((seat) => seat.id === side.value));

  const paused =
    options.paused ??
    computed(() => {
      const state = snapshot.value;
      if (!state || state.phase !== 'playing' || state.roomMode === 'tablet') return false;
      return state.seats.some((seat) => seat.name !== null && !seat.isBot && !seat.connected);
    });

  const homeBusy = computed(() => localBusy.value || game.busy.value);
  const locked = computed(
    () =>
      localBusy.value ||
      game.busy.value ||
      !game.connected.value ||
      paused.value ||
      animating.value,
  );

  const canStart = computed(() => {
    const state = snapshot.value;
    if (!state) return false;
    if (shared.value) return true;
    return state.seats.every((seat) => seat.name !== null && seat.connected && seat.ready);
  });

  async function run(action: () => Promise<void> | void): Promise<void> {
    await runBoardAction(game, localBusy, action);
  }

  async function copyInvite(seatId: number, sideName: (seat: number) => string): Promise<void> {
    try {
      await navigator.clipboard.writeText(game.inviteUrl(seatId));
      copied.value = `已复制${sideName(seatId)}链接`;
    } catch {
      copied.value = '可以长按下方链接复制';
    }
  }

  return {
    localBusy,
    homeBusy,
    copied,
    shared,
    computer,
    thinking,
    opposed,
    humanSide,
    side,
    me,
    paused,
    locked,
    canStart,
    run,
    copyInvite,
  };
}
