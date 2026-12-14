<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Seat, StoneSnapshot } from '../../shared/protocol';
import { boardAiLabel } from '../../shared/boardAi';
import { GAME_DEFINITIONS } from '../../shared/gameCatalog';
import {
  GOMOKU_RULES,
  GO_SIZES,
  stoneCoordinate,
  stoneSideName,
  type GomokuRule,
  type StoneBoard as StoneBoardState,
  type StoneMove,
  type StoneSide,
} from '../../shared/stones';
import { useBoardPlayback } from '../useBoardPlayback';
import type { GameController } from '../useGame';
import AppIcon from '../components/AppIcon.vue';
import BoardClockControl from '../components/BoardClockControl.vue';
import BoardClockReadout from '../components/BoardClockReadout.vue';
import BoardGameShell from '../components/BoardGameShell.vue';
import BoardUndoControl from '../components/BoardUndoControl.vue';
import DialogShell from '../components/DialogShell.vue';
import StoneBoard from '../components/StoneBoard.vue';
import { createHistoryPager, useBoardScreen } from './useBoardScreen';

const props = defineProps<{ game: GameController }>();
const emit = defineEmits<{ animating: [value: boolean] }>();

const s = computed<StoneSnapshot | null>(() => {
  const state = props.game.state.value;
  return state?.game === 'go' || state?.game === 'gomoku' ? state : null;
});

const { board, playback, animating } = useBoardPlayback(s, props.game.connected, {
  position: (snap) => ({
    roundId: snap.stones.roundId,
    layout: `${snap.game}:${snap.stones.size}`,
    board: snap.stones.board,
    moves: snap.stones.moves,
  }),
  empty: [] as StoneBoardState,
  canAnimate: (before, move) => move.point !== null && before[move.point] === null,
});

watch(animating, (value) => emit('animating', value), { immediate: true, flush: 'sync' });

const { homeBusy, shared, computer, thinking, opposed, side, me, paused, locked, canStart, run } =
  useBoardScreen({ snapshot: s, game: props.game, animating });

const name = computed(() => (s.value ? GAME_DEFINITIONS[s.value.game].name : ''));
const rule = computed(() => s.value?.stones.rule ?? 'freestyle');
const showForbidden = ref(true);

const renjuBoard = computed(() => {
  const snap = s.value;
  if (
    !showForbidden.value ||
    rule.value !== 'renju' ||
    snap?.phase !== 'playing' ||
    snap.turn !== 0 ||
    animating.value
  ) {
    return null;
  }
  return snap.stones.board;
});

const acting = computed<StoneSide>(() =>
  opposed.value ? (s.value?.turn === 1 ? 1 : 0) : (side.value ?? 0),
);

const canPlay = computed(
  () =>
    s.value?.phase === 'playing' &&
    s.value.stones.stage === 'play' &&
    !locked.value &&
    !thinking.value &&
    (!shared.value || s.value.isHost) &&
    (opposed.value || (side.value !== null && s.value.turn === side.value)),
);

const canScore = computed(
  () =>
    s.value?.phase === 'playing' &&
    s.value.stones.stage === 'scoring' &&
    !locked.value &&
    (shared.value ? s.value.isHost : side.value !== null),
);

const selected = ref<number | null>(null);
const historyOpen = ref(false);
const resignOpen = ref(false);
const resignSide = ref<StoneSide>(0);
const passOpen = ref(false);

const { historyPage, pageCount, openLatest, slice } = createHistoryPager(
  computed(() => s.value?.stones.moves.length ?? 0),
);
const moves = computed(() => slice(s.value?.stones.moves ?? []));

const lastMove = computed<StoneMove | null>(() => s.value?.stones.moves.at(-1) ?? null);
const lastSummary = computed(() => {
  const move = lastMove.value;
  const snapshot = s.value;
  if (!move || !snapshot) return '';
  const size = snapshot.stones.size;
  const lead = `${animating.value ? '落子中' : '上一手'} · 第 ${move.ply} 手 · ${stoneSideName(move.side)}`;
  if (move.point === null) return `${lead} · 停一手`;
  const point = stoneCoordinate(move.point, size);
  if (snapshot.game !== 'go') return `${lead} · ${point}`;
  const captured = move.captured.map((p) => stoneCoordinate(p, size));
  if (!captured.length) return `${lead} · ${point} · 提 0 子`;
  const list = `${captured.slice(0, 5).join('、')}${captured.length > 5 ? '…' : ''}`;
  return `${lead} · ${point} · 提 ${captured.length} 子（${list}）`;
});

const statusTitle = computed(() => {
  const snap = s.value;
  if (!snap) return '';
  if (snap.phase === 'lobby') {
    if (computer.value) return '准备好，和电脑下一局。';
    if (shared.value) return '两人同屏，直接开局。';
    return '邀一位朋友，一起落子。';
  }
  if (animating.value) return '落子中，稍候。';
  if (snap.phase === 'finished') {
    if (snap.stones.draw || snap.stones.winner === null) return '和棋，下局再见。';
    return `${stoneSideName(snap.stones.winner)}获胜。`;
  }
  if (paused.value) return '等朋友回来，再继续。';
  if (thinking.value) return '电脑正在思考。';
  if (snap.boardAi?.error) return '电脑行棋已暂停。';
  if (snap.stones.stage === 'scoring') return '双方确认死子与结果。';
  if (canPlay.value) {
    return opposed.value ? `轮到${stoneSideName(acting.value)}。` : '轮到你了。';
  }
  return snap.turn !== null ? `等待${stoneSideName(snap.turn)}落子。` : '';
});

const statusInstruction = computed(() => {
  const snap = s.value;
  if (!snap) return '';
  if (snap.phase === 'lobby') {
    if (computer.value) return `电脑难度为${boardAiLabel(computer.value.difficulty)}，黑方先行。`;
    if (shared.value) return '两人轮流操作同一块平板，黑方先行。';
    return '双方入座并准备后，由房主开始。黑方先行。';
  }
  if (snap.phase === 'finished') return snap.stones.reason;
  if (snap.boardAi?.error) return snap.boardAi.error;
  if (thinking.value) return '电脑走完后可以落子或悔棋。';
  if (snap.stones.stage === 'scoring') {
    return '点击棋子，标记或取消整块死子；双方确认后才结算。有争议可继续下棋。';
  }
  if (selected.value !== null) {
    return `预选 ${stoneCoordinate(selected.value, snap.stones.size)}，再次轻点该位置或点“确认落子”即可落子。`;
  }
  if (snap.game === 'go') return '点空交叉点预选，再次轻点或确认落子。提子由系统完成。';
  if (rule.value === 'renju')
    return '黑方恰好五连获胜，白方五连或长连获胜；点选后再点一次即可落子。';
  return '点空交叉点预选，再次轻点或确认落子。横、竖、斜先连五子或以上获胜。';
});

const metaLeft = computed(() => {
  const snap = s.value;
  if (!snap) return '';
  let label = '公开棋盘';
  if (computer.value && side.value !== null) label = `人机对弈 · 你执${stoneSideName(side.value)}`;
  else if (shared.value) label = '双人同屏';
  else if (side.value !== null) label = `你执${stoneSideName(side.value)}`;
  return `${label} · ${snap.stones.size} 路`;
});

function seatStatusText(seat: Seat): string {
  if (seat.isBot) return thinking.value ? '正在思考' : '自动落子';
  if (shared.value) return stoneSideName(seat.id);
  if (!seat.name) return '空位';
  if (!seat.connected) return '等待重连';
  if (s.value?.phase === 'lobby') return seat.ready ? '已准备' : '未准备';
  return stoneSideName(seat.id);
}

watch(
  () => s.value?.version,
  () => {
    selected.value = null;
  },
);

watch(
  () => s.value?.stones.roundId,
  () => {
    historyPage.value = 0;
    historyOpen.value = false;
    resignOpen.value = false;
    passOpen.value = false;
  },
);

function select(point: number): void {
  if (!s.value) return;
  if (canScore.value && s.value.stones.board[point] !== null) {
    void run(() => props.game.stoneScore('mark', point, shared.value ? 0 : undefined));
    return;
  }
  if (canPlay.value) {
    if (s.value.stones.board[point] === null) {
      if (selected.value === point) {
        place();
      } else {
        selected.value = point;
      }
    } else if (selected.value !== null) {
      selected.value = null;
    }
  }
}

function place(): void {
  const point = selected.value;
  if (point !== null && canPlay.value) {
    selected.value = null;
    void run(() => props.game.stoneMove(point));
  }
}

function openHistory(): void {
  openLatest();
  historyOpen.value = true;
}

function openResign(): void {
  resignSide.value = acting.value;
  resignOpen.value = true;
}
</script>

<template>
  <BoardGameShell
    v-if="s"
    class="stone-screen"
    :data-game="s.game"
    :data-phase="s.phase"
    :data-stage="s.stones.stage"
    :data-rule="s.stones.rule"
    :data-shared="shared"
    :game="game"
    :title="name"
    :room-code="s.code"
    :status-title="statusTitle"
    :instruction="statusInstruction"
    :home-busy="homeBusy"
    :locked="locked"
    :shared="shared"
    :computer="!!computer"
    :seats="s.seats"
    :side-name="stoneSideName"
    :invite-title="`邀请朋友下${name}`"
    invite-note="朋友连接同一局域网，打开空位一方的链接入座。"
    :seat-requests="s.seatRequests"
    :is-host="s.isHost"
    :phase="s.phase"
    :room-mode="s.roomMode"
    :self-seat="side"
  >
    <template #board-meta>
      <div class="board-meta-row">
        <span>{{ metaLeft }}</span>
        <span class="stone-rule-meta">
          {{ s.game === 'go' ? '数子法 · 黑贴 7.5 点' : GOMOKU_RULES[rule] }}
          <label v-if="rule === 'renju' && s.phase === 'playing'">
            <input v-model="showForbidden" type="checkbox" />
            禁手提示
          </label>
        </span>
      </div>
      <p v-if="lastSummary" class="board-last-banner" role="status">{{ lastSummary }}</p>
    </template>

    <template #board>
      <StoneBoard
        :board="board"
        :size="s.stones.size"
        :selected="selected"
        :preview-side="acting"
        :last="lastMove?.point ?? null"
        :live="playback"
        :dead="s.stones.dead"
        :winning-line="s.stones.winningLine"
        :ownership="s.stones.score?.ownership"
        :renju-board="renjuBoard"
        :disabled="!canPlay && !canScore"
        @select="select"
      />
    </template>

    <template #panel-top>
      <label v-if="s.game === 'go' && s.phase === 'lobby'" class="stone-size">
        棋盘
        <select
          :value="s.stones.size"
          :disabled="locked || !s.isHost"
          @change="run(() => game.stoneSetup(Number(($event.target as HTMLSelectElement).value)))"
        >
          <option v-for="size in GO_SIZES" :key="size" :value="size">
            {{ size }} 路{{
              size === 9 ? ' · 入门推荐' : size === 19 ? ' · 标准棋盘' : ' · 进阶练习'
            }}
          </option>
        </select>
        <small>更换棋盘后需重新准备</small>
      </label>
      <label v-else-if="s.game === 'gomoku' && s.phase === 'lobby'" class="stone-size">
        规则
        <select
          :value="rule"
          :disabled="locked || !s.isHost"
          @change="
            run(() => game.stoneSetup(($event.target as HTMLSelectElement).value as GomokuRule))
          "
        >
          <option value="freestyle">无禁手（默认）</option>
          <option value="renju">黑方禁手</option>
        </select>
        <small v-if="!shared">更改规则后需重新准备</small>
      </label>
      <BoardClockControl :game="game" :disabled="locked" />
    </template>

    <template #roster>
      <article
        v-for="seat in s.seats"
        :key="seat.id"
        :class="{ active: s.turn === seat.id && s.phase === 'playing' }"
      >
        <i class="stone-pip" :class="seat.id === 0 ? 'black' : 'white'" aria-hidden="true"></i>
        <div>
          <strong>
            {{ seat.name ?? `等待${stoneSideName(seat.id)}` }}
            <small v-if="seat.id === side">我</small>
            <small v-if="s.hostSeatId === seat.id">房主</small>
          </strong>
          <span class="seat-status">
            {{ seatStatusText(seat) }}
            <template v-if="s.game === 'go'">· 提 {{ s.stones.captured[seat.id] }} 子</template>
          </span>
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
    <template v-else-if="s.phase === 'playing' && s.stones.stage === 'play'" #actions>
      <button
        class="button primary stone-place"
        :disabled="!canPlay || selected === null"
        @click="place"
      >
        确认落子{{ selected === null ? '' : ' · ' + stoneCoordinate(selected, s.stones.size) }}
      </button>
      <button
        v-if="selected !== null"
        class="button secondary stone-cancel"
        :disabled="!canPlay"
        @click="selected = null"
      >
        取消
      </button>
      <button
        v-if="s.game === 'go'"
        class="button secondary"
        :disabled="!canPlay"
        @click="passOpen = true"
      >
        停一手
      </button>
      <button
        class="button secondary"
        :disabled="locked || (side === null && !shared)"
        @click="openResign"
      >
        认输
      </button>
      <BoardUndoControl
        :board="s.stones"
        :side="side"
        :side-name="stoneSideName"
        :shared="shared"
        :computer="!!computer"
        :disabled="locked || thinking || (shared && !s.isHost)"
        @action="(action) => run(() => game.boardUndo(action))"
      />
    </template>
    <template v-else-if="s.phase === 'playing' && s.stones.stage === 'scoring'" #actions>
      <div v-if="s.stones.score" class="board-score stone-score-row">
        <strong>黑 {{ s.stones.score.total[0] }} 点 / 白 {{ s.stones.score.total[1] }} 点</strong>
        <span>
          黑：{{ s.stones.score.stones[0] }} 子 + {{ s.stones.score.territory[0] }} 空；白：{{
            s.stones.score.stones[1]
          }}
          子 + {{ s.stones.score.territory[1] }} 空 + 7.5 贴点
        </span>
      </div>
      <template v-if="shared">
        <button
          v-for="color in [0, 1] as const"
          :key="color"
          class="button primary"
          :disabled="!canScore || s.stones.confirmed[color]"
          @click="run(() => game.stoneScore('confirm', undefined, color))"
        >
          {{ stoneSideName(color) }}{{ s.stones.confirmed[color] ? '已确认' : '确认结果' }}
        </button>
      </template>
      <button
        v-else
        class="button primary"
        :disabled="!canScore || side === null || s.stones.confirmed[side]"
        @click="run(() => game.stoneScore('confirm'))"
      >
        {{ side !== null && s.stones.confirmed[side] ? '已确认，等待对方' : '确认死子与结果' }}
      </button>
      <button
        class="button secondary"
        :disabled="!canScore"
        @click="run(() => game.stoneScore('resume', undefined, shared ? 0 : undefined))"
      >
        继续下棋
      </button>
    </template>
    <template v-else-if="s.phase === 'finished'" #actions>
      <button v-if="s.isHost" class="button primary" :disabled="locked" @click="run(game.again)">
        再来一局
      </button>
      <span v-else class="board-note">等待房主再开一局</span>
    </template>

    <template #panel-extra>
      <p
        v-if="
          s.phase === 'playing' && s.stones.stage === 'play' && s.game === 'go' && s.stones.passes
        "
        class="board-note"
      >
        对方已停一手。你也停一手后进入死子确认，尚未直接判胜。
      </p>
    </template>

    <template #utilities>
      <button
        class="tool-button"
        type="button"
        :disabled="!s.stones.moves.length"
        @click="openHistory"
      >
        <AppIcon name="history" />
        棋谱
      </button>
    </template>

    <template #dialogs>
      <DialogShell
        v-if="passOpen"
        title="确认停一手？"
        class="board-dialog"
        @close="passOpen = false"
      >
        <p>表示本回合不落子。如果对方上一手也停了，将进入死子确认；双方确认后才结算。</p>
        <div class="board-dialog-actions">
          <button
            class="button primary"
            :disabled="locked"
            @click="
              passOpen = false;
              run(game.stonePass);
            "
          >
            确认停一手
          </button>
        </div>
      </DialogShell>

      <DialogShell
        v-if="resignOpen"
        :title="`确认${stoneSideName(resignSide)}认输？`"
        class="board-dialog"
        @close="resignOpen = false"
      >
        <p>认输后对方获胜，本局结束。</p>
        <div v-if="opposed" class="board-dialog-actions">
          <button
            v-for="color in [0, 1] as const"
            :key="color"
            class="button secondary"
            :aria-pressed="resignSide === color"
            @click="resignSide = color"
          >
            {{ stoneSideName(color) }}
          </button>
        </div>
        <div class="board-dialog-actions">
          <button
            class="button primary"
            :disabled="locked"
            @click="
              resignOpen = false;
              run(() => game.stoneResign(shared ? resignSide : undefined));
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
        <p v-if="s.game === 'gomoku'" class="stone-history-rule">{{ GOMOKU_RULES[rule] }}</p>
        <ol class="board-history">
          <li v-for="move in moves" :key="move.ply">
            <span>{{ move.ply }}. {{ stoneSideName(move.side) }}</span>
            <strong>{{ move.notation }}</strong>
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
.stone-rule-meta,
.stone-rule-meta label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.stone-rule-meta input {
  margin: 0;
  accent-color: var(--brand-green);
}

.stone-size {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: var(--text-xs);
  color: var(--ink-muted);
}

.stone-size select {
  padding: 6px 8px;
  min-height: 36px;
  border: 1px solid var(--surface-paper-border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface-paper-elevated);
  color: var(--ink-primary);
}

.stone-size small {
  font-size: var(--text-xs);
}

.stone-pip {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  flex: none;
  border: 1px solid var(--surface-paper-border-strong);
}

.stone-pip.black {
  background: radial-gradient(at 30% 25%, #686e60, #1f2b20);
}

.stone-pip.white {
  background: radial-gradient(at 30% 25%, #fffef5, #dbdac7);
}

.stone-place {
  flex: 2 !important;
}

.stone-cancel {
  flex: 0 1 auto !important;
}

.stone-score-row {
  flex: 1 0 100%;
}

.stone-history-rule {
  color: var(--accent-gold-ink);
  margin: 0 0 8px;
}

@media (max-height: 650px) and (orientation: portrait),
  (orientation: landscape) and (max-height: 550px) {
  .stone-size select {
    min-height: 30px;
    font-size: var(--text-xs);
    padding: 4px;
  }

  .stone-size small {
    font-size: var(--text-compact);
  }

  .stone-pip {
    width: 20px;
    height: 20px;
  }
}
</style>
