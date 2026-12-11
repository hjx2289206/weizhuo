<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Seat } from '../../shared/protocol';
import { boardAiLabel } from '../../shared/boardAi';
import {
  CHESS_NAMES,
  CHESS_PROMOTIONS,
  chessCoordinate,
  chessDestinations,
  chessName,
  chessSideName,
  type ChessBoard as Board,
  type ChessPromotion,
  type ChessSide,
} from '../../shared/chess';
import { useBoardPlayback } from '../useBoardPlayback';
import type { GameController } from '../useGame';
import AppIcon from '../components/AppIcon.vue';
import BoardAnalysisPanel from '../components/BoardAnalysisPanel.vue';
import BoardClockControl from '../components/BoardClockControl.vue';
import BoardClockReadout from '../components/BoardClockReadout.vue';
import BoardGameShell from '../components/BoardGameShell.vue';
import BoardUndoControl from '../components/BoardUndoControl.vue';
import ChessBoard from '../components/ChessBoard.vue';
import ChessToken from '../components/ChessToken.vue';
import DialogShell from '../components/DialogShell.vue';
import { createHistoryPager, useBoardScreen } from './useBoardScreen';

const props = defineProps<{ game: GameController }>();
const emit = defineEmits<{ animating: [value: boolean] }>();

const s = computed(() =>
  props.game.state.value?.game === 'chess' ? props.game.state.value : null,
);

const { board, playback, animating } = useBoardPlayback(s, props.game.connected, {
  position: (snapshot) => {
    const tablet = snapshot.roomMode === 'tablet';
    const ai = snapshot.boardAi?.config ?? null;
    const viewer = tablet && ai ? (ai.side === 0 ? 1 : 0) : snapshot.selfSeat;
    return {
      roundId: snapshot.chess.roundId,
      layout: `${viewer ?? 'none'}:${tablet && !ai ? 'opposed' : 'down'}`,
      board: snapshot.chess.board,
      moves: snapshot.chess.moves,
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

const promotion = ref<{ from: number; to: number } | null>(null);
const resignSide = ref<ChessSide>(0);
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
    ? chessDestinations(s.value.chess.fen, selected.value)
    : [],
);

const last = computed(() => s.value?.chess.moves.at(-1) ?? null);
const lastSummary = computed(() => {
  const move = last.value;
  if (!move) return '本局暂无着法';
  const tags = [
    move.captured ? `吃${chessName(move.captured)}` : '',
    move.castle ? '易位' : '',
    move.promotion ? `升变${CHESS_NAMES[move.promotion]}` : '',
    move.check ? '将军' : '',
  ].filter(Boolean);
  const suffix = tags.length ? ` · ${tags.join(' · ')}` : '';
  return `第 ${move.ply} 手 · ${chessSideName(move.side)} ${chessCoordinate(move.from)}→${chessCoordinate(move.to)}${suffix}`;
});

const { historyPage, pageCount, openLatest, slice } = createHistoryPager(
  computed(() => s.value?.chess.moves.length ?? 0),
);
const moves = computed(() => slice(s.value?.chess.moves ?? []));

const statusTitle = computed(() => {
  const state = s.value;
  if (!state) return '';
  if (state.phase === 'lobby') {
    if (computer.value) return '准备好，和电脑下一局。';
    if (shared.value) return '两人同屏，直接开局。';
    return '邀一位朋友，手谈一局。';
  }
  if (state.phase === 'finished') {
    if (state.chess.draw || state.chess.winner === null) return '和棋，下局再见。';
    return `${chessSideName(state.chess.winner)}获胜。`;
  }
  if (state.boardAi?.error) return '电脑行棋已暂停。';
  if (state.boardAi?.thinking) return '电脑正在思考。';
  if (paused.value) return '等朋友回来，再继续。';
  if (state.chess.check !== null) return '将军！先保护王。';
  if (editable.value) {
    return shared.value && state.turn !== null
      ? `轮到${chessSideName(state.turn)}。`
      : '轮到你了。';
  }
  return state.turn !== null ? `等待${chessSideName(state.turn)}行棋。` : '';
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
  if (state.phase === 'finished') return state.chess.reason;
  if (selected.value !== null) {
    const piece = state.chess.board[selected.value];
    if (piece) return `已选${chessName(piece)}，绿色圆点是可以走的位置。`;
  }
  if (opposed.value) return '轮到哪一方，就点那一方的棋，再点绿色落点。';
  return '点一下自己的棋，再点绿色落点。';
});

const metaLeft = computed(() => {
  if (computer.value && humanSide.value !== null) {
    return `人机对弈 · 你执${chessSideName(humanSide.value)}`;
  }
  if (shared.value) return '双人同屏 · 双方棋子各朝自己';
  if (side.value === null) return '公开棋盘';
  return `你执${chessSideName(side.value)}`;
});

const metaRight = computed(() => {
  const state = s.value;
  if (!state) return '';
  if (state.phase === 'lobby') return '标准开局 · 白方先走';
  if (state.phase === 'finished') return '本局结束';
  return `第 ${state.chess.moves.length + 1} 步`;
});

function seatStatusText(seat: Seat): string {
  if (seat.isBot) return s.value?.boardAi?.thinking ? '正在思考' : '自动行棋';
  if (shared.value) return computer.value ? '玩家' : '平板同屏';
  if (!seat.name) return `${chessSideName(seat.id)} · 空位`;
  if (!seat.connected) return '等待重连';
  if (s.value?.phase === 'lobby') return seat.ready ? '已准备' : '未准备';
  return '在线';
}

watch(
  () => [s.value?.version, editable.value],
  () => {
    selected.value = null;
    promotion.value = null;
  },
);

watch(
  () => s.value?.chess.roundId,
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
    if (s.value.chess.board[from]?.rank === 'p' && (point < 8 || point >= 56)) {
      promotion.value = { from, to: point };
    } else {
      void run(() => props.game.chessMove(from, point));
    }
    return;
  }
  if (s.value.chess.board[point]?.side === actingSide.value) {
    selected.value = point;
  }
}

function promote(rank: ChessPromotion): void {
  const move = promotion.value;
  if (!move || !editable.value) return;
  promotion.value = null;
  void run(() => props.game.chessMove(move.from, move.to, rank));
}

function openHistory(): void {
  openLatest();
  historyOpen.value = true;
}

function openResign(target: ChessSide): void {
  resignSide.value = target;
  resignOpen.value = true;
}
</script>

<template>
  <BoardGameShell
    v-if="s"
    class="chess-screen"
    :data-phase="s.phase"
    :data-shared="shared"
    :data-opposed="opposed"
    :game="game"
    title="国际象棋"
    :room-code="s.code"
    eyebrow="黑白方寸 · 落子有声"
    :status-title="statusTitle"
    :instruction="statusInstruction"
    :meta-left="metaLeft"
    :meta-right="metaRight"
    :home-busy="homeBusy"
    :locked="locked"
    :shared="shared"
    :computer="!!computer"
    :seats="s.seats"
    :side-name="chessSideName"
    :seat-requests="s.seatRequests"
    :is-host="s.isHost"
    :phase="s.phase"
    :room-mode="s.roomMode"
    :self-seat="side"
  >
    <template #board>
      <ChessBoard
        :board="board"
        :side="side"
        :selected="selected"
        :targets="targets"
        :disabled="!editable"
        :last="last"
        :opposed="opposed"
        :checked="s.chess.check"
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
          'is-white': seat.id === 0,
        }"
      >
        <svg class="chess-seat-icon" viewBox="-30 -30 60 60" aria-hidden="true">
          <ChessToken
            :piece="{ id: `seat-${seat.id}`, side: seat.id as ChessSide, rank: 'k' }"
            :facing-away="opposed && seat.id === 1"
          />
        </svg>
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
        <button class="button secondary" :disabled="locked" @click="openResign(0)">白方认输</button>
        <button class="button secondary" :disabled="locked" @click="openResign(1)">黑方认输</button>
      </template>
      <template v-else-if="s.chess.drawOffer !== null && s.chess.drawOffer !== side">
        <span class="board-offer">对方想和棋，是否同意？</span>
        <button
          class="button secondary"
          :disabled="locked"
          @click="run(() => game.chessDraw('decline'))"
        >
          继续下棋
        </button>
        <button
          class="button primary"
          :disabled="locked"
          @click="run(() => game.chessDraw('accept'))"
        >
          同意和棋
        </button>
      </template>
      <template v-else>
        <button
          v-if="s.chess.undoOffer === null"
          class="button secondary"
          :disabled="locked || s.chess.drawOffer !== null"
          @click="run(() => game.chessDraw('offer'))"
        >
          {{ s.chess.drawOffer === side ? '等待对方同意' : '提议和棋' }}
        </button>
        <button class="button secondary" :disabled="locked" @click="openResign(side as ChessSide)">
          认输
        </button>
      </template>
      <BoardUndoControl
        v-if="s.chess.drawOffer === null || shared || s.chess.drawOffer === side"
        :board="s.chess"
        :side="side"
        :side-name="chessSideName"
        :shared="shared"
        :computer="!!computer"
        :draw-pending="s.chess.drawOffer !== null"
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
        :disabled="!s.chess.moves.length"
        @click="openHistory"
      >
        <AppIcon name="history" />
        棋谱
      </button>
      <BoardAnalysisPanel v-else :game="game" />
    </template>

    <template #panel-footer>
      <p class="board-short-rule">
        白方先行，王不能走进攻击范围。
        <br />
        兵到底线可升变，特殊走法见教程。
      </p>
    </template>

    <template #dialogs>
      <DialogShell
        v-if="promotion"
        title="兵升变：选择新棋子"
        class="board-dialog"
        @close="promotion = null"
      >
        <p>兵到达对方底线，必须变成后、车、象或马。</p>
        <div class="chess-promotion">
          <button
            v-for="rank in CHESS_PROMOTIONS"
            :key="rank"
            class="button secondary"
            :disabled="locked"
            @click="promote(rank)"
          >
            <svg viewBox="-30 -30 60 60" aria-hidden="true">
              <ChessToken
                :piece="{ id: `promotion-${rank}`, side: actingSide as ChessSide, rank }"
              />
            </svg>
            {{ CHESS_NAMES[rank] }}
          </button>
        </div>
      </DialogShell>

      <DialogShell
        v-if="resignOpen"
        :title="shared ? `确认${chessSideName(resignSide)}认输？` : '确认认输？'"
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
              run(() => game.chessResign(shared ? resignSide : undefined));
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
              run(() => game.chessDraw('agree'));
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
            <span>{{ move.ply }}. {{ chessSideName(move.side) }}</span>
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
.chess-seat-icon {
  width: 36px;
  height: 36px;
  flex: none;
}

.chess-promotion {
  display: flex;
  gap: 9px;
}

.chess-promotion .button {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
}

.chess-promotion svg {
  width: 48px;
  height: 48px;
}
</style>
