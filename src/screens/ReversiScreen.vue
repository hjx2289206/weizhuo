<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { boardAiLabel } from '../../shared/boardAi';
import type { ReversiSnapshot, Seat } from '../../shared/protocol';
import {
  REVERSI_FLIP_MS,
  reversiCoordinate,
  reversiSideName,
  type ReversiBoard,
  type ReversiSide,
} from '../../shared/reversi';
import { useBoardPlayback } from '../useBoardPlayback';
import type { GameController } from '../useGame';
import AppIcon from '../components/AppIcon.vue';
import BoardClockControl from '../components/BoardClockControl.vue';
import BoardClockReadout from '../components/BoardClockReadout.vue';
import BoardGameShell from '../components/BoardGameShell.vue';
import BoardUndoControl from '../components/BoardUndoControl.vue';
import DialogShell from '../components/DialogShell.vue';
import ReversiBoardView from '../components/ReversiBoard.vue';
import { createHistoryPager, useBoardScreen } from './useBoardScreen';

const props = defineProps<{ game: GameController }>();
const emit = defineEmits<{ animating: [value: boolean] }>();

const snapshot = computed<ReversiSnapshot | null>(() => {
  const state = props.game.state.value;
  return state?.game === 'reversi' ? state : null;
});

const { board, playback, animating } = useBoardPlayback(snapshot, props.game.connected, {
  position: (state) => {
    // A placement and its automatic pass arrive together. Only placement advances playback.
    const moves = state.reversi.moves
      .filter((move) => move.point !== null)
      .map((move, index) => ({ ...move, ply: index + 1 }));
    return {
      roundId: state.reversi.roundId,
      layout: state.roomMode === 'tablet' && !state.boardAi?.config ? 'shared' : 'one-side',
      moves,
      board: state.reversi.board,
    };
  },
  empty: [] as ReversiBoard,
  durationMs: REVERSI_FLIP_MS,
  canAnimate: (before, move) => move.point !== null && before[move.point] === null,
});

watch(animating, (value) => emit('animating', value), { immediate: true, flush: 'sync' });

const { homeBusy, shared, computer, thinking, opposed, side, me, paused, locked, canStart, run } =
  useBoardScreen({ snapshot, game: props.game, animating });

const selected = ref<number | null>(null);
const resignOpen = ref(false);
const historyOpen = ref(false);
const resignSide = ref<ReversiSide>(0);

const canAct = computed(
  () => !locked.value && (shared.value ? Boolean(snapshot.value?.isHost) : side.value !== null),
);

const canPlay = computed(
  () =>
    canAct.value &&
    !thinking.value &&
    snapshot.value?.phase === 'playing' &&
    (opposed.value || snapshot.value.turn === side.value),
);

const last = computed(() => snapshot.value?.reversi.moves.at(-1) ?? null);
const lastPlacement = computed(
  () => snapshot.value?.reversi.moves.filter((move) => move.point !== null).at(-1) ?? null,
);
const moveCount = computed(() => snapshot.value?.reversi.moves.length ?? 0);

const { historyPage, pageCount, openLatest, slice } = createHistoryPager(moveCount);
const moves = computed(() => slice(snapshot.value?.reversi.moves ?? []));

const statusTitle = computed(() => {
  const state = snapshot.value;
  if (!state) return '';
  if (state.phase === 'lobby') {
    if (computer.value) return '和电脑下一局';
    if (shared.value) return '两人同屏，直接开局';
    return '邀一位朋友，一起落子';
  }
  if (animating.value) return '正在翻子';
  if (state.phase === 'finished') {
    if (state.reversi.draw || state.reversi.winner === null) return '和棋';
    return `${reversiSideName(state.reversi.winner)}获胜`;
  }
  if (paused.value) return '等待玩家重连';
  if (thinking.value) return '电脑正在思考';
  if (state.boardAi?.error) return '电脑行棋已暂停';
  if (canPlay.value && (!shared.value || computer.value)) return '轮到你落子';
  return state.turn !== null ? `轮到${reversiSideName(state.turn)}落子` : '';
});

const statusInstruction = computed(() => {
  const state = snapshot.value;
  if (!state) return '';
  if (state.phase === 'lobby') {
    if (computer.value) return `电脑难度 · ${boardAiLabel(computer.value.difficulty)}`;
    return shared.value ? '两人轮流同屏落子，翻子多者获胜' : '双方入座准备后由房主开局';
  }
  if (state.phase === 'finished') return state.reversi.reason;
  if (state.boardAi?.error) return state.boardAi.error;
  if (thinking.value) return '电脑走完后可以落子或悔棋';
  if (selected.value !== null) return `已选 ${reversiCoordinate(selected.value)}，确认后翻子`;
  return '点小圆点选格，再确认落子';
});

const metaLeft = computed(() => {
  if (computer.value && side.value !== null) {
    return `人机对弈 · 你执${reversiSideName(side.value)}`;
  }
  if (shared.value) return '双人同屏';
  if (side.value === null) return '公开棋盘';
  return `你执${reversiSideName(side.value)}`;
});

const metaRight = computed(() => {
  const state = snapshot.value;
  if (!state) return '';
  if (state.phase === 'lobby') return '8×8 格 · 黑方先行';
  if (state.phase === 'finished') return '本局结束';
  return `第 ${state.reversi.moves.length + 1} 步`;
});

const lastBanner = computed(() => {
  const move = last.value;
  if (!move) return '';
  if (move.point === null) return move.notation;
  return `第 ${move.ply} 手 · ${reversiSideName(move.side)} ${move.notation}`;
});

function seatStatusText(seat: Seat): string {
  if (seat.isBot) return thinking.value ? '思考中' : '电脑';
  if (seat.id === side.value) return `我 · ${reversiSideName(seat.id)}`;
  if (!seat.name) return '等待入座';
  if (!seat.connected) return '等待重连';
  if (snapshot.value?.phase === 'lobby' && !shared.value) {
    return seat.ready ? '已准备' : '未准备';
  }
  if (shared.value) return '平板同屏';
  return reversiSideName(seat.id);
}

watch(
  () => snapshot.value?.version,
  () => {
    selected.value = null;
  },
);

watch(
  () => snapshot.value?.reversi.roundId,
  () => {
    historyOpen.value = false;
    resignOpen.value = false;
    historyPage.value = 0;
  },
);

function select(point: number): void {
  if (canPlay.value && snapshot.value?.reversi.legal.includes(point)) {
    selected.value = selected.value === point ? null : point;
  }
}

function place(): void {
  const point = selected.value;
  if (canPlay.value && point !== null) {
    void run(() => props.game.reversiMove(point));
  }
}

function openHistory(): void {
  openLatest();
  historyOpen.value = true;
}

function openResign(): void {
  resignSide.value = side.value ?? (snapshot.value?.turn === 1 ? 1 : 0);
  resignOpen.value = true;
}
</script>

<template>
  <BoardGameShell
    v-if="snapshot"
    class="reversi-screen"
    :data-phase="snapshot.phase"
    :data-shared="shared"
    :game="game"
    title="黑白棋"
    :room-code="snapshot.code"
    :status-title="statusTitle"
    :instruction="statusInstruction"
    :meta-left="metaLeft"
    :meta-right="metaRight"
    :last-banner="lastBanner"
    roster-label="双方棋子数"
    :home-busy="homeBusy"
    :locked="locked"
    :shared="shared"
    :computer="!!computer"
    :seats="snapshot.seats"
    :side-name="reversiSideName"
    invite-note="朋友连接同一局域网，打开空位一方的链接入座。"
    :seat-requests="snapshot.seatRequests"
    :is-host="snapshot.isHost"
    :phase="snapshot.phase"
    :room-mode="snapshot.roomMode"
    :self-seat="side"
  >
    <template #board>
      <ReversiBoardView
        :board="board"
        :legal="snapshot.reversi.legal"
        :selected="selected"
        :last="lastPlacement"
        :live="playback"
        :disabled="!canPlay"
        @select="select"
      />
    </template>

    <template #panel-top>
      <BoardClockControl :game="game" :disabled="locked" />
    </template>

    <template #roster>
      <article
        v-for="seat in snapshot.seats"
        :key="seat.id"
        :class="{ active: snapshot.phase === 'playing' && snapshot.turn === seat.id }"
      >
        <i class="reversi-pip" :class="{ white: seat.id === 1 }" aria-hidden="true"></i>
        <div>
          <strong>{{ seat.name ?? reversiSideName(seat.id) }}</strong>
          <span class="seat-status">{{ seatStatusText(seat) }}</span>
          <BoardClockReadout :game="game" :seat="seat.id" :flipped="opposed && seat.id === 1" />
        </div>
        <b
          class="reversi-count"
          :aria-label="reversiSideName(seat.id) + snapshot.reversi.counts[seat.id] + '子'"
        >
          {{ snapshot.reversi.counts[seat.id] }}
        </b>
      </article>
    </template>

    <template v-if="snapshot.phase === 'lobby'" #actions>
      <button
        v-if="!shared && side !== null"
        class="button"
        :class="me?.ready ? 'secondary' : 'primary'"
        :disabled="locked"
        @click="run(game.ready)"
      >
        {{ me?.ready ? '取消准备' : '我准备好了' }}
      </button>
      <button
        v-if="snapshot.isHost"
        class="button primary"
        :disabled="locked || !canStart"
        @click="run(game.start)"
      >
        开始对弈
      </button>
    </template>
    <template v-else-if="snapshot.phase === 'playing'" #actions>
      <button
        class="button primary reversi-place"
        :disabled="!canPlay || selected === null"
        @click="place"
      >
        确认落子
      </button>
      <button class="button secondary" :disabled="!canAct" @click="openResign">认输</button>
      <BoardUndoControl
        :board="snapshot.reversi"
        :side="side"
        :shared="shared"
        :computer="!!computer"
        :side-name="reversiSideName"
        :disabled="!canAct || thinking"
        :confirm-description="last?.point === null ? '撤销上一手落子及随后的自动停一手' : undefined"
        @action="(action) => run(() => game.boardUndo(action))"
      />
    </template>
    <template v-else #actions>
      <button
        v-if="snapshot.isHost"
        class="button primary"
        :disabled="locked"
        @click="run(game.again)"
      >
        再来一局
      </button>
      <span v-else class="muted">等待房主再开一局</span>
    </template>

    <template #utilities>
      <button class="tool-button" type="button" :disabled="!moveCount" @click="openHistory">
        <AppIcon name="history" />
        棋谱
      </button>
    </template>

    <template #dialogs>
      <DialogShell
        v-if="resignOpen"
        :title="`确认${reversiSideName(resignSide)}认输？`"
        class="board-dialog"
        @close="resignOpen = false"
      >
        <p>对方获胜，本局结束。</p>
        <div v-if="opposed" class="board-dialog-actions">
          <button
            v-for="color in [0, 1] as const"
            :key="color"
            class="button secondary"
            :aria-pressed="resignSide === color"
            @click="resignSide = color"
          >
            {{ reversiSideName(color) }}
          </button>
        </div>
        <div class="board-dialog-actions">
          <button
            class="button primary"
            :disabled="!canAct"
            @click="
              resignOpen = false;
              run(() => game.reversiResign(shared ? resignSide : undefined));
            "
          >
            确认认输
          </button>
        </div>
      </DialogShell>

      <DialogShell
        v-if="historyOpen"
        title="本局棋谱"
        class="board-dialog"
        @close="historyOpen = false"
      >
        <ol class="board-history">
          <li v-for="move in moves" :key="move.ply">
            <span>{{ move.ply }}.</span>
            <strong>
              {{
                move.point === null
                  ? move.notation
                  : `${reversiSideName(move.side)} ${move.notation}`
              }}
            </strong>
          </li>
        </ol>
        <div class="board-history-pager">
          <button class="review-button" :disabled="historyPage === 0" @click="historyPage--">
            上一页
          </button>
          <span>{{ pageCount ? historyPage + 1 : 1 }} / {{ pageCount }}</span>
          <button
            class="review-button"
            :disabled="historyPage + 1 >= pageCount"
            @click="historyPage++"
          >
            下一页
          </button>
        </div>
      </DialogShell>
    </template>
  </BoardGameShell>
</template>

<style scoped>
.reversi-pip {
  display: block;
  width: 22px;
  height: 22px;
  flex: none;
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #586975, #1d2a37);
  border: 1px solid #344453;
}

.reversi-pip.white {
  background: radial-gradient(circle at 35% 30%, #fff9e8, #cfbd9e);
  border-color: var(--surface-paper-border-strong);
}

.reversi-count {
  margin-left: auto;
  font: 21px var(--font-serif);
  color: var(--ink-primary);
}

.reversi-place {
  flex: 1.5 !important;
}
</style>
