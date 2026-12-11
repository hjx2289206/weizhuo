<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Seat } from '../../shared/protocol';
import { boardAiLabel } from '../../shared/boardAi';
import {
  xiangqiCoordinate,
  xiangqiDestinations,
  xiangqiName,
  xiangqiSideName,
  type XiangqiBoard as Board,
  type XiangqiSide,
} from '../../shared/xiangqi';
import { useBoardPlayback } from '../useBoardPlayback';
import type { GameController } from '../useGame';
import AppIcon from '../components/AppIcon.vue';
import BoardAnalysisPanel from '../components/BoardAnalysisPanel.vue';
import BoardClockControl from '../components/BoardClockControl.vue';
import BoardClockReadout from '../components/BoardClockReadout.vue';
import BoardGameShell from '../components/BoardGameShell.vue';
import BoardUndoControl from '../components/BoardUndoControl.vue';
import DialogShell from '../components/DialogShell.vue';
import XiangqiBoard from '../components/XiangqiBoard.vue';
import { createHistoryPager, useBoardScreen } from './useBoardScreen';

const props = defineProps<{ game: GameController }>();
const emit = defineEmits<{ animating: [value: boolean] }>();

const s = computed(() =>
  props.game.state.value?.game === 'xiangqi' ? props.game.state.value : null,
);

const { board, playback, animating } = useBoardPlayback(s, props.game.connected, {
  position: (snapshot) => {
    const tablet = snapshot.roomMode === 'tablet';
    const ai = snapshot.boardAi?.config ?? null;
    const viewer = tablet && ai ? (ai.side === 0 ? 1 : 0) : snapshot.selfSeat;
    return {
      roundId: snapshot.xiangqi.roundId,
      layout: `${viewer ?? 'none'}:${tablet && !ai ? 'opposed' : 'down'}`,
      board: snapshot.xiangqi.board,
      moves: snapshot.xiangqi.moves,
    };
  },
  empty: [] as Board,
  canAnimate: (before, move) =>
    before[move.from]?.id === move.piece.id &&
    before[move.from]?.side === move.side &&
    before[move.from]?.rank === move.piece.rank,
});

watch(animating, (value) => emit('animating', value), { immediate: true, flush: 'sync' });

const { homeBusy, shared, computer, opposed, humanSide, side, me, paused, locked, canStart, run } =
  useBoardScreen({ snapshot: s, game: props.game, animating });

const actingSide = computed(() =>
  shared.value ? (computer.value ? humanSide.value : (s.value?.turn ?? null)) : side.value,
);

const resignSide = ref<XiangqiSide>(0);
const drawOpen = ref(false);
const resignOpen = ref(false);
const historyOpen = ref(false);
const selected = ref<number | null>(null);

const editable = computed(
  () =>
    !locked.value &&
    s.value?.phase === 'playing' &&
    s.value.turn === actingSide.value &&
    actingSide.value !== null &&
    (!shared.value || s.value.isHost),
);

const targets = computed(() =>
  editable.value && selected.value !== null && s.value
    ? xiangqiDestinations(s.value.xiangqi.board, selected.value)
    : [],
);

const last = computed(() => s.value?.xiangqi.moves.at(-1) ?? null);
const lastSummary = computed(() => {
  const move = last.value;
  if (!move) return '本局暂无着法';
  const tags = [
    move.captured ? `吃${xiangqiName(move.captured)}` : '',
    move.check ? '将军' : '',
  ].filter(Boolean);
  const suffix = tags.length ? ` · ${tags.join(' · ')}` : '';
  return `第 ${move.ply} 步 · ${xiangqiSideName(move.side)} ${xiangqiCoordinate(move.from)}→${xiangqiCoordinate(move.to)}${suffix}`;
});

const { historyPage, pageCount, openLatest, slice } = createHistoryPager(
  computed(() => s.value?.xiangqi.moves.length ?? 0),
);
const moves = computed(() => slice(s.value?.xiangqi.moves ?? []));

const statusTitle = computed(() => {
  const state = s.value;
  if (!state) return '';
  if (state.phase === 'lobby') {
    if (computer.value) return '准备好，和电脑下一局。';
    if (shared.value) return '两人同屏，直接开局。';
    return '邀一位朋友，手谈一局。';
  }
  if (state.phase === 'finished') {
    if (state.xiangqi.draw || state.xiangqi.winner === null) return '和棋，下局再见。';
    return `${xiangqiSideName(state.xiangqi.winner)}获胜。`;
  }
  if (state.boardAi?.error) return '电脑行棋已暂停。';
  if (state.boardAi?.thinking) return '电脑正在思考。';
  if (paused.value) return '等朋友回来，再继续。';
  if (state.xiangqi.check !== null) return '将军！先保护将帅。';
  if (editable.value) {
    return shared.value && state.turn !== null
      ? `轮到${xiangqiSideName(state.turn)}。`
      : '轮到你了。';
  }
  return state.turn !== null ? `等待${xiangqiSideName(state.turn)}行棋。` : '';
});

const statusInstruction = computed(() => {
  const state = s.value;
  if (!state) return '';
  if (state.phase === 'lobby') {
    if (computer.value) {
      return `电脑难度：${boardAiLabel(computer.value.difficulty)}。准备好后点击开始对弈。`;
    }
    if (shared.value) return '两人坐在平板两侧，不用手机，也不用摆棋。';
    return '双方准备后由房主开局，不用自己摆棋。';
  }
  if (state.boardAi?.error) return `${state.boardAi.error}，可点下方按钮重试。`;
  if (state.boardAi?.thinking) return '请稍候，电脑走完后轮到你。';
  if (paused.value) return '有人掉线，对局已暂停，重连后继续。';
  if (state.phase === 'finished') return state.xiangqi.reason;
  if (selected.value !== null) {
    const piece = state.xiangqi.board[selected.value];
    if (piece) return `已选${xiangqiName(piece)}，绿色圆点是可以走的位置。`;
  }
  if (opposed.value) return '轮到哪一方，就点那一方的棋，再点绿色落点。';
  return '点一下自己的棋，再点绿色落点。';
});

const metaLeft = computed(() => {
  if (computer.value && humanSide.value !== null) {
    return `人机对弈 · 你执${xiangqiSideName(humanSide.value)}`;
  }
  if (shared.value) return '双人同屏 · 双方棋字各朝自己';
  if (side.value === null) return '公开棋盘';
  return `你执${xiangqiSideName(side.value)}`;
});

const metaRight = computed(() => {
  const state = s.value;
  if (!state) return '';
  if (state.phase === 'lobby') return '标准开局 · 红方先走';
  if (state.phase === 'finished') return '本局结束';
  return `第 ${state.xiangqi.moves.length + 1} 步`;
});

function seatStatusText(seat: Seat): string {
  if (seat.isBot) return s.value?.boardAi?.thinking ? '正在思考' : '自动行棋';
  if (shared.value) return computer.value ? '玩家' : '平板同屏';
  if (!seat.name) return `${xiangqiSideName(seat.id)} · 空位`;
  if (!seat.connected) return '等待重连';
  if (s.value?.phase === 'lobby') return seat.ready ? '已准备' : '未准备';
  return '在线';
}

watch(
  () => [s.value?.version, editable.value],
  () => {
    selected.value = null;
  },
);

watch(
  () => s.value?.xiangqi.roundId,
  () => {
    historyPage.value = 0;
    historyOpen.value = false;
    resignOpen.value = false;
  },
);

function select(point: number): void {
  if (!editable.value || !s.value) return;
  if (selected.value === point) {
    selected.value = null;
    return;
  }
  if (selected.value !== null && targets.value.includes(point)) {
    const from = selected.value;
    selected.value = null;
    void run(() => props.game.xiangqiMove(from, point));
    return;
  }
  if (s.value.xiangqi.board[point]?.side === actingSide.value) {
    selected.value = point;
  }
}

function openHistory(): void {
  openLatest();
  historyOpen.value = true;
}

function openResign(target: XiangqiSide): void {
  resignSide.value = target;
  resignOpen.value = true;
}
</script>

<template>
  <BoardGameShell
    v-if="s"
    class="xiangqi-screen"
    :data-phase="s.phase"
    :data-shared="shared"
    :data-opposed="opposed"
    :game="game"
    title="中国象棋"
    :room-code="s.code"
    eyebrow="楚河汉界 · 一步一局"
    :status-title="statusTitle"
    :instruction="statusInstruction"
    :meta-left="metaLeft"
    :meta-right="metaRight"
    :home-busy="homeBusy"
    :locked="locked"
    :shared="shared"
    :computer="!!computer"
    :seats="s.seats"
    :side-name="xiangqiSideName"
    invite-title="邀请朋友下象棋"
    :seat-requests="s.seatRequests"
    :is-host="s.isHost"
    :phase="s.phase"
    :room-mode="s.roomMode"
    :self-seat="side"
  >
    <template #board>
      <XiangqiBoard
        :board="board"
        :side="side"
        :selected="selected"
        :targets="targets"
        :disabled="!editable"
        :last="last"
        :opposed="opposed"
        :checked="s.xiangqi.check"
        :live="playback"
        @select="select"
      />
    </template>

    <template #panel-top>
      <BoardClockControl :game="game" :disabled="locked" />
    </template>

    <template #roster>
      <article
        v-for="seat in s.seats"
        :key="seat.id"
        :class="{
          active: s.phase === 'playing' && s.turn === seat.id,
          'is-red': seat.id === 0,
        }"
      >
        <b class="xiangqi-badge" :class="seat.id === 0 ? 'is-red' : 'is-black'">
          {{ seat.id === 0 ? '帅' : '将' }}
        </b>
        <div>
          <strong>
            {{ seat.name ?? '等待朋友' }}
            <small v-if="side === seat.id">我</small>
            <small v-if="s.hostSeatId === seat.id">房主</small>
          </strong>
          <span class="seat-status">{{ seatStatusText(seat) }}</span>
          <BoardClockReadout :game="game" :seat="seat.id" :flipped="opposed && seat.id === 1" />
        </div>
      </article>
    </template>

    <template v-if="s.phase === 'lobby'" #actions>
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
        v-if="s.isHost"
        class="button primary"
        :disabled="locked || !canStart"
        @click="run(game.start)"
      >
        开始对弈
      </button>
    </template>
    <template v-else-if="s.phase === 'playing' && (shared || side !== null)" #actions>
      <button
        v-if="computer && humanSide !== null"
        class="button secondary"
        :disabled="locked"
        @click="openResign(humanSide)"
      >
        认输
      </button>
      <template v-else-if="shared">
        <button class="button secondary" :disabled="locked" @click="drawOpen = true">
          双方和棋
        </button>
        <button class="button secondary" :disabled="locked" @click="openResign(0)">红方认输</button>
        <button class="button secondary" :disabled="locked" @click="openResign(1)">黑方认输</button>
      </template>
      <template v-else-if="s.xiangqi.drawOffer !== null && s.xiangqi.drawOffer !== side">
        <span class="board-offer">对方想和棋，是否同意？</span>
        <button
          class="button secondary"
          :disabled="locked"
          @click="run(() => game.xiangqiDraw('decline'))"
        >
          继续下棋
        </button>
        <button
          class="button primary"
          :disabled="locked"
          @click="run(() => game.xiangqiDraw('accept'))"
        >
          同意和棋
        </button>
      </template>
      <template v-else>
        <button
          v-if="s.xiangqi.undoOffer === null"
          class="button secondary"
          :disabled="locked || s.xiangqi.drawOffer !== null"
          @click="run(() => game.xiangqiDraw('offer'))"
        >
          {{ s.xiangqi.drawOffer === side ? '等待对方同意' : '提议和棋' }}
        </button>
        <button
          class="button secondary"
          :disabled="locked"
          @click="openResign(side as XiangqiSide)"
        >
          认输
        </button>
      </template>
      <BoardUndoControl
        v-if="s.xiangqi.drawOffer === null || shared || s.xiangqi.drawOffer === side"
        :board="s.xiangqi"
        :side="side"
        :side-name="xiangqiSideName"
        :shared="shared"
        :computer="!!computer"
        :draw-pending="s.xiangqi.drawOffer !== null"
        :disabled="locked || !!s.boardAi?.thinking || (shared && !s.isHost)"
        @action="(action) => run(() => game.boardUndo(action))"
      />
    </template>
    <template v-else-if="s.phase === 'finished'" #actions>
      <button v-if="s.isHost" class="button primary" :disabled="locked" @click="run(game.again)">
        再来一局
      </button>
      <span v-else class="muted">等房主再开一局</span>
    </template>

    <template #panel-extra>
      <div class="board-last" role="status">
        <span>{{ animating ? '正在行棋' : '上一手' }}</span>
        <strong>{{ lastSummary }}</strong>
      </div>
    </template>

    <template #utilities>
      <button
        v-if="s.phase !== 'finished'"
        class="tool-button"
        type="button"
        :disabled="!s.xiangqi.moves.length"
        @click="openHistory"
      >
        <AppIcon name="history" />
        棋谱
      </button>
      <BoardAnalysisPanel v-else :game="game" />
    </template>

    <template #panel-footer>
      <p class="board-short-rule">
        车走直线，马走日，象走田。
        <br />
        炮隔一子吃棋，兵过河后能横走。
      </p>
    </template>

    <template #dialogs>
      <DialogShell
        v-if="resignOpen"
        :title="shared ? `确认${xiangqiSideName(resignSide)}认输？` : '确认认输？'"
        class="board-dialog"
        @close="resignOpen = false"
      >
        <p>认输后对方获胜，本局结束。</p>
        <div class="board-dialog-actions">
          <button class="button secondary" @click="resignOpen = false">继续下棋</button>
          <button
            class="button primary"
            :disabled="locked"
            @click="
              resignOpen = false;
              run(() => game.xiangqiResign(shared ? resignSide : undefined));
            "
          >
            确认认输
          </button>
        </div>
      </DialogShell>

      <DialogShell
        v-if="drawOpen"
        title="双方同意和棋？"
        class="board-dialog"
        @close="drawOpen = false"
      >
        <p>确认后结束本局，双方不分胜负。</p>
        <div class="board-dialog-actions">
          <button class="button secondary" @click="drawOpen = false">继续下棋</button>
          <button
            class="button primary"
            :disabled="locked"
            @click="
              drawOpen = false;
              run(() => game.xiangqiDraw('agree'));
            "
          >
            确认和棋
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
            <span>{{ move.ply }}. {{ xiangqiSideName(move.side) }}</span>
            <strong>{{ move.notation }}</strong>
            <small>{{ move.check ? '将军' : move.captured ? '吃子' : '' }}</small>
          </li>
        </ol>
        <div class="board-history-pager">
          <button class="review-button" :disabled="historyPage === 0" @click="historyPage--">
            上一页
          </button>
          <span>{{ historyPage + 1 }} / {{ pageCount }}</span>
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
.xiangqi-badge {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--surface-paper-border-strong);
  border-radius: 50%;
  color: var(--ink-primary);
  background: var(--surface-paper-warm);
  font: 22px var(--font-serif);
  flex: none;
}

.xiangqi-badge.is-red {
  color: var(--accent-red);
}

@media (orientation: landscape) and (max-height: 550px) {
  .xiangqi-badge {
    width: 29px;
    height: 29px;
    font-size: 20px;
  }
}

@media (orientation: portrait) {
  .xiangqi-badge {
    width: 30px;
    height: 30px;
    font-size: 21px;
  }

  .xiangqi-screen[data-opposed='true'] :deep(.xiangqi-badge.is-black) {
    transform: rotate(180deg);
  }
}

@media (orientation: portrait) and (max-height: 740px) {
  .xiangqi-badge {
    width: 26px;
    height: 26px;
    font-size: var(--text-lg);
  }
}
</style>
