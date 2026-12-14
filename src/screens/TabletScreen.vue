<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch, watchEffect } from 'vue';
import type { Card, Phase, Seat, TablePlay } from '../../shared/protocol';
import type { GameController } from '../useGame';
import { GAME_TOOLS } from '../gameTools';
import AppIcon from '../components/AppIcon.vue';
import BrandMark from '../components/BrandMark.vue';
import GameTools from '../components/GameTools.vue';
import GameTutorialButton from '../components/GameTutorialButton.vue';
import GuandanExchange from '../components/GuandanExchange.vue';
import GuandanExchangeNotice from '../components/GuandanExchangeNotice.vue';
import HostTools from '../components/HostTools.vue';
import PassMark from '../components/PassMark.vue';
import PhraseBanner from '../components/PhraseBanner.vue';
import PlayingCard from '../components/PlayingCard.vue';
import RobotIcon from '../components/RobotIcon.vue';
import SeatCountControl from '../components/SeatCountControl.vue';
import SeatRequestPanel from '../components/SeatRequestPanel.vue';
import SoundToggle from '../components/SoundToggle.vue';
import TableDealAnimation from '../components/TableDealAnimation.vue';
import TabletControlsDialog from '../components/TabletControlsDialog.vue';
import TabletInviteDialog from '../components/TabletInviteDialog.vue';
import TabletSeat from '../components/TabletSeat.vue';
import TurnTimerControl from '../components/TurnTimerControl.vue';
import { tabletSeatLayout } from '../tabletSeatLayout';
import { useDealAnimation } from '../useDealAnimation';
import { useTabletSeats } from '../useTabletSeats';
import {
  bottomLayout,
  orientationForSeat,
  passLayout,
  playLayout,
  type BottomLayout,
  type StageBox,
  type ThrowLayout,
} from '../tableLayout';
import {
  fullscreenElement,
  releaseDocumentFullscreen,
  requestDocumentFullscreen,
} from '../usePhoneScreen';
import { useGameView } from './useGameView';
import { useDoudizhuView } from './useDoudizhuView';
import { useGuandanView } from './useGuandanView';

const props = defineProps<{ game: GameController; readOnly?: boolean }>();
const tools = inject(GAME_TOOLS);
function showResult(): void {
  if (tools) tools.resultOpen.value = true;
}

const { state, connected, busy, roomCode, phrase } = props.game;
const dealMotion = useDealAnimation(state);
const common = useGameView(props.game);
const ddzView = useDoudizhuView(props.game);
const gu = useGuandanView(props.game);
const { seatFlags, seatMarker, automation, phase, phaseText, run } = common;
const { canAddBot, canRemoveBot, addBot, removeBot } = ddzView;

/* --------------------------------------------------------- stage sizing */
const stageEl = ref<HTMLElement | null>(null);
const stageSize = ref({ w: 0, h: 0 });
const levelEl = ref<HTMLElement | null>(null);
const levelBox = ref<StageBox | null>(null);

watchEffect((onCleanup) => {
  const el = levelEl.value;
  const stage = stageEl.value;
  if (!el || !stage) {
    levelBox.value = null;
    return;
  }
  const update = () => {
    const bounds = el.getBoundingClientRect();
    const parent = stage.getBoundingClientRect();
    levelBox.value = {
      cx: bounds.x - parent.x + bounds.width / 2,
      cy: bounds.y - parent.y + bounds.height / 2,
      width: bounds.width + 12,
      height: bounds.height + 12,
      angle: 0,
    };
  };
  update();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(update);
  observer.observe(el);
  observer.observe(stage);
  onCleanup(() => observer.disconnect());
});

watchEffect((onCleanup) => {
  const el = stageEl.value;
  if (!el) return;
  const update = (): void => {
    stageSize.value = { w: el.clientWidth, h: el.clientHeight };
  };
  update();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(update);
  observer.observe(el);
  onCleanup(() => observer.disconnect());
});

const {
  gameKind: game,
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
} = useTabletSeats({
  game: props.game,
  common,
  ddzView,
  gu,
  stageEl,
  stageSize,
  readOnly: () => Boolean(props.readOnly),
});

/** Honest per-game description of the two robot tiers the lobby offers. */
const strongBotTitle = computed(() =>
  isGuandan.value
    ? 'DanLM transformer：每次都采纳模型估值最高的走法'
    : 'DouZero：始终采纳估值最高的合法走法',
);
const easyBotTitle = computed(() =>
  isGuandan.value
    ? 'DanZero 轻量 ONNX 网络（同仓库的易档模型）'
    : 'DouZero：按模型估值加权从最优 5 个走法里抽取，会犯一些合理错误',
);

const transferHost = (nextSeatId: number): void => run(() => props.game.transferHost(nextSeatId));
const removeOfflineSeats = (): void => run(() => props.game.removeOfflineSeats());
const clearEmptySeats = (): void => run(() => props.game.clearEmptySeats());
const dissolveRoom = (): void => run(() => props.game.dissolveRoom());
const setTurnTimer = (seconds: number): void => run(() => props.game.setTurnTimer(seconds));
const decide = (requestId: string, approve: boolean): void =>
  run(() => props.game.decideSeatRequest(requestId, approve));

/* -------------------------------------------------------- felt contents */
const ddz = computed(() => ddzView.ddz.value);
const bottomRevealed = computed(
  () => ddz.value != null && ddz.value.landlord !== null && isPlaying.value,
);
const centerCards = computed<Array<Card | null>>(() =>
  bottomRevealed.value && ddz.value ? ddz.value.bottom : [null, null, null],
);
/** The bottom-3 turns to face the landlord once one is chosen, 0deg before that. */
const bottomAngle = computed(() => {
  const landlord = ddz.value?.landlord;
  if (!bottomRevealed.value || landlord == null) return 0;
  const seat = seats.value.find((entry) => entry.id === landlord);
  return seat ? orientationForSeat(seat) : 0;
});
const blockLayout = computed<BottomLayout>(() => bottomLayout(stageSize.value, bottomAngle.value));
const bottomWidth = computed(() => blockLayout.value.cardWidth);

/**
 * Public throws of the current round, oldest first. Every accepted play stays in
 * the DOM until the server clears the history for a new round, and later throws
 * land on top of earlier ones and of the block — covering is allowed, so no
 * placement search runs at all.
 */
interface ThrownPlay {
  play: TablePlay;
  layout: ThrowLayout;
  rows: Card[][];
  /** Only plays that arrived after the initial snapshot re-play the smash. */
  isNew: boolean;
}

const seenPlayIds = new Set<string>();
const newPlays = ref<Set<string>>(new Set());
let playClock: 'unknown' | 'tracking' = 'unknown';
let newPlayTimers: number[] = [];

/** Matches the parent's `table-smash` keyframes; the class is dropped afterwards. */
const SMASH_MS = 700;

watch(
  () => (state.value?.tablePlays ?? []).map((play) => play.id),
  (ids) => {
    if (ids.length === 0) {
      seenPlayIds.clear();
      newPlays.value = new Set();
      playClock = 'tracking';
      return;
    }
    if (playClock === 'unknown') {
      ids.forEach((id) => seenPlayIds.add(id));
      playClock = 'tracking';
      return;
    }
    const arrived = ids.filter((id) => !seenPlayIds.has(id));
    if (arrived.length === 0) return;
    arrived.forEach((id) => seenPlayIds.add(id));
    const next = new Set(newPlays.value);
    arrived.forEach((id) => next.add(id));
    newPlays.value = next;
    newPlayTimers.push(
      window.setTimeout(() => {
        const pruned = new Set(newPlays.value);
        arrived.forEach((id) => pruned.delete(id));
        newPlays.value = pruned;
      }, SMASH_MS),
    );
  },
);

onBeforeUnmount(() => {
  newPlayTimers.forEach((timer) => window.clearTimeout(timer));
  newPlayTimers = [];
});

function splitRows(cards: Card[], rows: number[]): Card[][] {
  const split: Card[][] = [];
  let index = 0;
  for (const take of rows) {
    split.push(cards.slice(index, index + take));
    index += take;
  }
  return split;
}

const tableThrows = computed<ThrownPlay[]>(() => {
  const plays = state.value?.tablePlays ?? [];
  if (plays.length === 0) return [];
  const byId = new Map(seats.value.map((seat) => [seat.id, seat]));
  const built: ThrownPlay[] = [];
  for (const play of plays) {
    const actor = byId.get(play.seatId);
    if (!actor || play.cards.length === 0) continue;
    const layout = playLayout(actor, stageSize.value, play.cards.length, play.scatter);
    built.push({
      play,
      layout,
      rows: splitRows(play.cards, layout.rows),
      isNew: newPlays.value.has(play.id),
    });
  }
  return built;
});

function throwStyle(entry: ThrownPlay, index: number): Record<string, string> {
  const { layout } = entry;
  return {
    left: `${layout.left}%`,
    top: `${layout.top}%`,
    '--seat-angle': `${layout.angle}deg`,
    '--from-x': `${layout.fromX}px`,
    '--from-y': `${layout.fromY}px`,
    '--play-card-width': `${layout.cardWidth}px`,
    zIndex: `${index}`,
  };
}

function throwRowStyle(entry: ThrownPlay, index: number): Record<string, string> {
  const { layout } = entry;
  return {
    '--play-card-width': `${layout.cardWidth}px`,
    '--card-overlap': `${layout.rowOverlaps[index] ?? layout.overlap}px`,
    margin: index === 0 ? '0 auto' : `${layout.rowGap}px auto 0`,
  };
}

/** Footprints of the newest throws, so a `不要` label can dodge what is on top. */
const throwBoxes = computed<StageBox[]>(() =>
  tableThrows.value.slice(-6).map(({ layout }) => ({
    cx: (layout.left / 100) * stageSize.value.w,
    cy: (layout.top / 100) * stageSize.value.h,
    width: layout.width,
    height: layout.height,
    angle: layout.angle,
  })),
);

function passStyle(seat: Seat): Record<string, string> {
  const placards = seats.value.map((entry) => {
    const box = tabletSeatLayout(entry, stageSize.value, expectedSeats.value);
    return {
      cx: (box.left / 100) * stageSize.value.w,
      cy: (box.top / 100) * stageSize.value.h,
      width: box.width,
      height: box.height,
      angle: 0,
    };
  });
  const scale = Math.min(stageSize.value.w, stageSize.value.h) < 340 ? 0.82 : 1;
  const layout = passLayout(
    seat,
    stageSize.value,
    isGuandan.value ? null : blockLayout.value,
    [
      ...throwBoxes.value,
      ...placards,
      ...(isGuandan.value && levelBox.value ? [levelBox.value] : []),
    ],
    { w: 104 * scale, h: 78 * scale },
  );
  return {
    left: `${layout.left}%`,
    top: `${layout.top}%`,
    '--seat-angle': `${layout.angle}deg`,
    '--tablet-pass-scale': String(scale),
  };
}

/* ------------------------------------------------------------- QR invites */
const inviteSeat = ref<Seat | null>(null);
const inviteLink = computed(() =>
  inviteSeat.value ? props.game.inviteUrl(inviteSeat.value.id) : '',
);

function openInvite(seat: Seat): void {
  // The controls panel paints above the dialog, so step out of the way first.
  closeControls();
  inviteSeat.value = seat;
}

function closeInvite(): void {
  inviteSeat.value = null;
}

/* ------------------------------------------------------------ immersive */
const immersive = ref(false);
const controlsOpen = ref(false);
const fullscreenRejected = ref(false);
const isFullscreen = ref(false);

function syncFullscreen(): void {
  const active = fullscreenElement() !== null;
  const wasFullscreen = isFullscreen.value;
  isFullscreen.value = active;
  if (active) fullscreenRejected.value = false;
  // Leaving native fullscreen (Esc, F11, browser menu) restores the control view
  // instead of stranding the table in a half-immersive state.
  else if (wasFullscreen && immersive.value) exitImmersive();
}

document.addEventListener('fullscreenchange', syncFullscreen);
document.addEventListener('webkitfullscreenchange', syncFullscreen);
onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', syncFullscreen);
  document.removeEventListener('webkitfullscreenchange', syncFullscreen);
});

const fullscreenNote = computed(() => {
  if (isFullscreen.value) return '已进入浏览器全屏显示';
  if (fullscreenRejected.value) return '纯牌桌模式（浏览器未授权全屏，仍铺满屏幕）';
  return '纯牌桌模式（未使用浏览器全屏）';
});

function closeControls(): void {
  controlsOpen.value = false;
}

function enterImmersive(): void {
  immersive.value = true;
  controlsOpen.value = false;
  fullscreenRejected.value = false;
  let action: Promise<void> | void;
  try {
    action = requestDocumentFullscreen();
  } catch {
    fullscreenRejected.value = true;
    return;
  }
  Promise.resolve(action)
    .catch(() => {
      fullscreenRejected.value = true;
    })
    .finally(syncFullscreen);
}

function exitImmersive(): void {
  const leavingFullscreen = isFullscreen.value;
  immersive.value = false;
  controlsOpen.value = false;
  fullscreenRejected.value = false;
  if (!leavingFullscreen) return;
  try {
    Promise.resolve(releaseDocumentFullscreen())
      .catch(() => undefined)
      .finally(syncFullscreen);
  } catch {
    /* native fullscreen already released */
  }
}

/** Explicit return to the hall: the server keeps this seat for a later resume. */
function leave(): void {
  exitImmersive();
  props.game.leaveRoom();
}

/* Long-press the empty felt to open the controls; movement, seats and cards cancel. */
const LONG_PRESS_MS = 550;
const LONG_PRESS_MOVE_PX = 12;
let pressTimer: number | null = null;
let pressOrigin = { x: 0, y: 0 };
let pressArmed = false;
/** Set when a long-press fired, so the click that follows cannot place a seat. */
let longPressFired = false;

function clearPress(): void {
  if (pressTimer !== null) {
    window.clearTimeout(pressTimer);
    pressTimer = null;
  }
  pressArmed = false;
}

/** Seats, cards and other chrome are not empty felt. */
function isFeltChrome(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return (
    target.closest(
      '.tablet-seat, .physical-card-group, .playing-card, .physical-bottom-cards, button, input, select',
    ) !== null
  );
}

/** The bottom-3 block is a physical element sitting on the felt. */
function isOnCentreBlock(clientX: number, clientY: number): boolean {
  const stage = stageEl.value;
  if (!stage) return false;
  const rect = stage.getBoundingClientRect();
  const block = blockLayout.value;
  return (
    Math.abs(clientX - (rect.left + block.cx)) <= block.halfX + 18 &&
    Math.abs(clientY - (rect.top + block.cy)) <= block.halfY + 18
  );
}

function onStageClick(event: MouseEvent): void {
  // The click that follows a long-press must never place a seat.
  if (longPressFired) {
    longPressFired = false;
    return;
  }
  placeSeatFromStageClick(event);
}

function onStagePointerDown(event: PointerEvent): void {
  longPressFired = false;
  if (!immersive.value || controlsOpen.value) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (isFeltChrome(event.target) || isOnCentreBlock(event.clientX, event.clientY)) return;
  pressArmed = true;
  pressOrigin = { x: event.clientX, y: event.clientY };
  pressTimer = window.setTimeout(() => {
    pressTimer = null;
    if (!pressArmed) return;
    pressArmed = false;
    longPressFired = true;
    controlsOpen.value = true;
  }, LONG_PRESS_MS);
}

function onStagePointerMove(event: PointerEvent): void {
  if (!pressArmed) return;
  if (Math.hypot(event.clientX - pressOrigin.x, event.clientY - pressOrigin.y) > LONG_PRESS_MOVE_PX)
    clearPress();
}

/** Desktop/accessibility alternate for opening the controls once setup is done. */
function onStageDoubleClick(event: MouseEvent): void {
  if (!immersive.value || canConfigure.value || controlsOpen.value) return;
  if (isFeltChrome(event.target) || isOnCentreBlock(event.clientX, event.clientY)) return;
  controlsOpen.value = true;
}

watch(phase, (value) => {
  if (immersive.value && value === 'finished') controlsOpen.value = true;
});

watch(roomCode, () => {
  immersive.value = false;
  controlsOpen.value = false;
});

onBeforeUnmount(clearPress);

/** Escape unwinds one layer at a time: invite dialog, then controls, then the table-only mode. */
function onEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (inviteSeat.value) {
    closeInvite();
    return;
  }
  if (controlsOpen.value) {
    closeControls();
    return;
  }
  if (immersive.value) exitImmersive();
}
watchEffect((onCleanup) => {
  window.addEventListener('keydown', onEscape);
  onCleanup(() => window.removeEventListener('keydown', onEscape));
});

/* ------------------------------------------------------------------ dock */
const PHASE_EYEBROW: Record<Phase, string> = {
  deploying: '秘密布阵',
  lobby: '准备阶段',
  bidding: '叫分阶段',
  tribute: '进贡还贡',
  playing: '对局中',
  finished: '本局结束',
};
const phaseEyebrow = computed(() => PHASE_EYEBROW[phase.value]);
const centerHint = computed(() => {
  if (phase.value === 'lobby') {
    if (props.readOnly) return state.value?.message ?? '';
    if (isGuandan.value) return '上下同队 · 左右同队 · 按下 → 右 → 上 → 左出牌';
    if (seats.value.length === 0) return `点击牌桌边缘依次放置 ${expectedSeats.value} 个座位`;
    if (seats.value.length < expectedSeats.value) {
      return `继续点击边缘放置座位（还差 ${expectedSeats.value - seats.value.length} 个）`;
    }
    return '三台手机扫码入座';
  }
  if (phase.value === 'bidding') return '依次叫分 · 3 分直接成为地主';
  if (phase.value === 'tribute') return '进贡还贡 · 双贡需双方都提交后才公开';
  return '';
});
const dockTitle = computed(() => {
  if (phase.value === 'lobby') {
    if (isGuandan.value) return '固定四方座位';
    return seats.value.length === 0
      ? '先放置座位'
      : `已就座 ${seats.value.length}/${expectedSeats.value}`;
  }
  if (phase.value === 'bidding') return `当前最高 ${ddz.value?.bid ?? 0} 分`;
  if (phase.value === 'tribute') return gu.exchangeStageText.value || '进贡还贡';
  if (phase.value === 'playing')
    return state.value?.turn != null ? `轮到 ${state.value.turn + 1} 号座` : '出牌中';
  return isGuandan.value ? gu.resultText.value || '本副结束' : '本局结束';
});
const dockText = computed(() => {
  if (phase.value === 'lobby') {
    const seatsText = `座位顺序 1 号 → ${expectedSeats.value} 号座`;
    if (seats.value.length === 0) {
      return `点击牌桌边缘依次放置 ${expectedSeats.value} 个座位（按 1→${expectedSeats.value} 号顺序，四方各坐一边），随后点座位出示二维码。`;
    }
    if (seats.value.length < expectedSeats.value) {
      return `继续点击牌桌边缘放置剩余座位（${seats.value.length}/${expectedSeats.value}）；点已放置的座位可出示邀请二维码。`;
    }
    return isGuandan.value
      ? `固定四方座位 · 对家同队 · 下 → 右 → 上 → 左 · 已准备 ${readyCount.value}/${expectedSeats.value}`
      : `${seatsText} · 已准备 ${readyCount.value}/${expectedSeats.value}`;
  }
  if (state.value?.message) return state.value.message;
  if (phase.value === 'bidding') return '依次叫分，3 分立即成为地主；全部不叫则重新发牌。';
  if (phase.value === 'tribute') return '进贡/还贡完成前不能出牌；两张大王可以抗贡。';
  if (phase.value === 'playing') {
    return isGuandan.value
      ? '头游与队友先出完（双下）升 3 级；级牌与逢人配由服务器按声明校验。'
      : '地主先出牌，农民配合，先出完手牌的一方获胜。';
  }
  return isGuandan.value
    ? gu.resultText.value || '本副结束'
    : '零和计分：地主 ±2×底分×倍数，农民各取反。';
});
</script>

<template>
  <div
    class="table-screen"
    :class="{ 'is-immersive': immersive, 'is-read-only': readOnly }"
    :data-phase="phase"
    :data-game="game"
  >
    <div v-if="immersive && game" class="table-tutorial-entry">
      <GameTutorialButton :game="game" :live="!['lobby', 'finished'].includes(phase)" />
    </div>
    <PhraseBanner v-if="!readOnly" :phrase="phrase" />
    <header v-if="!readOnly" class="table-header">
      <div class="brand">
        <BrandMark />
        <span>桌游合集</span>
      </div>
      <div v-if="roomCode" class="room-badge">
        房间
        <strong>{{ roomCode }}</strong>
      </div>
      <span v-if="isGuandan" class="guandan-level-chip">
        {{ gu.levelText.value }} · {{ gu.levelsText.value }}
      </span>
      <span class="connection" :class="{ online: connected }">
        <i class="connection-dot"></i>
        {{ connected ? '已连接' : '重连中' }}
      </span>
      <span
        v-if="common.turnClock.active.value"
        class="turn-clock"
        :class="{ urgent: common.turnClock.urgent.value }"
        role="timer"
        :aria-label="`回合倒计时 ${common.turnClock.seconds.value} 秒`"
      >
        <AppIcon name="clock" />
        {{ common.turnClock.seconds.value }}s
      </span>
      <SoundToggle />
      <button
        class="button small ghost table-enter"
        type="button"
        aria-label="进入全屏牌桌模式"
        title="铺满屏幕只显示牌桌；进入后长按空白桌面可打开控制面板"
        @click="enterImmersive"
      >
        <AppIcon name="fullscreen" />
        全屏牌桌
      </button>
      <GameTools :game="props.game" />
    </header>

    <div
      ref="stageEl"
      class="table-stage"
      @click="onStageClick"
      @dblclick="onStageDoubleClick"
      @contextmenu.prevent
      @pointerdown="onStagePointerDown"
      @pointermove="onStagePointerMove"
      @pointerup="clearPress"
      @pointercancel="clearPress"
      @pointerleave="clearPress"
    >
      <div class="table-felt"></div>
      <div class="table-ring"></div>
      <TableDealAnimation :deal="dealMotion" :seats="seats" />
      <div v-if="canConfigure" class="edge-guide"></div>
      <template v-if="canConfigure && isHost">
        <button
          v-for="(position, index) in seatSuggestions"
          v-show="index >= draft.length"
          :key="index"
          class="tablet-seat-suggestion"
          type="button"
          :style="seatStyle(position)"
          :aria-label="`在推荐位置放置 ${index + 1} 号座`"
          :disabled="index !== draft.length"
          @click.stop="placeSeat(position)"
        >
          {{ index + 1 }}
        </button>
      </template>

      <div class="table-center">
        <span
          v-if="(immersive || readOnly) && common.turnClock.active.value"
          class="turn-clock table-turn-clock"
          :class="{ urgent: common.turnClock.urgent.value }"
          role="timer"
          :aria-label="`回合倒计时 ${common.turnClock.seconds.value} 秒`"
        >
          <AppIcon name="clock" />
          {{ common.turnClock.seconds.value }}s
        </span>
        <p v-if="!isPlaying && !immersive" class="phase-label">{{ phaseText }}</p>
        <p v-if="!isPlaying && !immersive" class="table-logo">
          {{ isGuandan ? '掼蛋' : '斗地主' }}
        </p>
        <p v-if="!isPlaying && !immersive && centerHint" class="table-subtitle">{{ centerHint }}</p>
        <div
          v-if="!isGuandan"
          class="physical-bottom-cards"
          :style="{
            '--bottom-card-width': `${bottomWidth}px`,
            '--bottom-angle': `${bottomAngle}deg`,
          }"
        >
          <PlayingCard
            v-for="(card, index) in centerCards"
            :key="index"
            :card="card ?? undefined"
            :back="!card"
          />
        </div>
        <div v-if="isGuandan" ref="levelEl" class="guandan-level-block">
          <p class="guandan-level-team">{{ gu.levelsText.value }}</p>
          <p class="guandan-level-played">
            本副打 {{ gu.rankLabel(gu.playedLevel.value) }} · 第 {{ gu.deal.value }} 副
          </p>
          <p v-if="gu.exchangeStageText.value" class="guandan-level-exchange">
            {{ gu.exchangeStageText.value }}
          </p>
          <GuandanExchangeNotice :view="gu" />
          <p v-if="gu.matchWinner.value !== null" class="guandan-level-match">整场已分胜负</p>
        </div>
        <button
          v-if="phase === 'finished' && !readOnly"
          class="review-button table-result-reopen"
          type="button"
          @click="showResult"
        >
          <AppIcon name="trophy" />
          查看本局结算
        </button>
      </div>

      <TabletSeat
        v-for="seat in seats"
        :key="seat.id"
        :seat="seat"
        :phase="phase"
        :active="(phase === 'playing' || phase === 'bidding') && state?.turn === seat.id"
        :label="seatLabel(seat)"
        :finish="isGuandan ? gu.finishLabel(seat.id) : ''"
        :team="isGuandan ? seat.id % 2 : undefined"
        :offline="seatFlags(seat.id).offline"
        :marker="seatMarker(seat.id)?.title"
        :readonly="readOnly"
        :style="seatStyle(seat)"
        @invite="openInvite(seat)"
      />

      <!-- Public history: every accepted play of the round, newest on top. -->
      <div class="table-throw-layer">
        <div
          v-for="(entry, index) in tableThrows"
          :key="entry.play.id"
          class="table-thrown-play"
          :class="{ 'is-new': entry.isNew }"
          :style="throwStyle(entry, index)"
        >
          <div
            v-for="(row, rowIndex) in entry.rows"
            :key="rowIndex"
            class="physical-card-group"
            :style="throwRowStyle(entry, rowIndex)"
          >
            <PlayingCard v-for="card in row" :key="card.id" class="physical-card" :card="card" />
          </div>
          <span v-if="claimLabel(entry.play)" class="guandan-claim-label">
            {{ claimLabel(entry.play) }}
          </span>
        </div>
      </div>

      <template v-for="seat in seats" :key="`seat-pass-${seat.id}`">
        <div
          v-if="isPlaying && seat.passed"
          :key="`pass-${seat.id}`"
          class="seat-play tablet-pass"
          :style="passStyle(seat)"
        >
          <PassMark prominent />
          <span class="tablet-pass-caption">过牌</span>
        </div>
      </template>
    </div>

    <div v-if="!immersive && !readOnly" class="table-dock">
      <div class="dock-copy">
        <p class="eyebrow">{{ phaseEyebrow }}</p>
        <strong>{{ dockTitle }}</strong>
        <p>{{ dockText }}</p>
      </div>
      <SeatRequestPanel
        v-if="isHost && (isLobby || pendingRequests.length > 0)"
        :requests="pendingRequests"
        :busy="busy"
        @decide="decide"
      />
      <GuandanExchange v-if="isGuandan" :game="props.game" :view="gu" />
      <!-- Host-only lobby seating for robots; humans keep their invite and approval flow. -->
      <div v-if="isHost && isLobby" class="automation-bar">
        <SeatCountControl :game="props.game" />
        <div class="turn-timer-row">
          <TurnTimerControl
            :seconds="state?.turnLimitSeconds ?? 0"
            :busy="busy"
            @change="setTurnTimer"
          />
          <span class="automation-status muted">超时自动过牌；首出自动打最小合法牌</span>
        </div>
        <ul class="score-list">
          <li v-for="seat in state?.seats ?? []" :key="`bot-${seat.id}`" class="score-row">
            <span>
              {{ seat.id + 1 }} 号座 · {{ seat.name ?? '空座' }}
              <span v-if="seatMarker(seat.id)" class="automation-status">
                · {{ seatMarker(seat.id)?.text }}
              </span>
            </span>
            <template v-if="canAddBot(seat.id)">
              <button
                class="button small ghost automation-button"
                type="button"
                :disabled="busy"
                :title="strongBotTitle"
                @click="addBot(seat.id, { strength: 'strong' })"
              >
                <RobotIcon />
                <span>添加强机器人</span>
              </button>
              <button
                class="button small ghost automation-button"
                type="button"
                :disabled="busy"
                :title="easyBotTitle"
                @click="addBot(seat.id, { strength: 'easy' })"
              >
                <RobotIcon />
                <span>添加易机器人</span>
              </button>
            </template>
            <button
              v-else-if="canRemoveBot(seat.id)"
              class="button small ghost automation-button is-active"
              type="button"
              :disabled="busy"
              @click="removeBot(seat.id)"
            >
              <RobotIcon />
              <span>移除机器人</span>
            </button>
          </li>
        </ul>
        <span v-if="!automation.available" class="automation-status muted">
          {{
            automation.message ??
            (isGuandan
              ? '机器人不可用：本机没有可用的 DanLM 运行环境。'
              : '机器人不可用：本机没有可用的 DouZero 运行环境。')
          }}
        </span>
      </div>
      <div class="dock-actions">
        <button
          v-if="canReset"
          class="button small ghost"
          type="button"
          :disabled="busy"
          @click="resetSeats"
        >
          重置座位
        </button>
        <button
          v-if="isLobby"
          class="button primary"
          type="button"
          :disabled="!canStart || busy"
          @click="run(props.game.start)"
        >
          开始游戏
        </button>
        <p v-if="phase === 'lobby'" class="start-status" role="status">
          {{ common.startStatus.value }}
        </p>
        <button
          v-if="phase === 'lobby' && seats.some((s) => s.name === null)"
          class="button ghost fill-bots"
          type="button"
          :disabled="busy || !automation.available"
          @click="run(() => props.game.fillBots())"
        >
          用机器人补齐空位
        </button>
        <button
          v-else-if="phase === 'finished'"
          class="button primary"
          type="button"
          :disabled="busy"
          @click="run(props.game.again)"
        >
          {{ isGuandan ? (gu.matchWinner.value !== null ? '再来一场' : '下一副') : '再来一局' }}
        </button>
        <button
          class="button secondary"
          type="button"
          :disabled="busy"
          aria-label="返回大厅"
          @click="leave"
        >
          <AppIcon name="home" />
          <span>返回大厅</span>
        </button>
        <HostTools
          v-if="isHost"
          :seats="seats"
          room-mode="tablet"
          :self-seat="null"
          :phase="phase"
          :busy="busy"
          :can-clear-empty="canClearEmpty"
          @transfer="transferHost"
          @remove-offline="removeOfflineSeats"
          @clear-empty="clearEmptySeats"
          @dissolve="dissolveRoom"
        />
      </div>
      <p v-if="isHost && pendingRequests.length" class="muted">
        有 {{ pendingRequests.length }} 个入座申请等待处理。
      </p>
      <p v-else-if="!allConnected" class="muted">有玩家离线，其手牌张数会保留，座位不会被清空。</p>
    </div>

    <TabletControlsDialog
      :open="immersive && controlsOpen"
      :game="props.game"
      :common="common"
      :gu="gu"
      :seats="seats"
      :expected-seats="expectedSeats"
      :fullscreen-note="fullscreenNote"
      :dock-title="dockTitle"
      :dock-text="dockText"
      :can-reset="canReset"
      :can-start="canStart"
      :can-clear-empty="canClearEmpty"
      @close="closeControls"
      @show-result="showResult"
      @open-invite="openInvite"
      @decide="decide"
      @reset-seats="resetSeats"
      @exit-immersive="exitImmersive"
      @leave="leave"
      @transfer-host="transferHost"
      @remove-offline-seats="removeOfflineSeats"
      @clear-empty-seats="clearEmptySeats"
      @dissolve-room="dissolveRoom"
    />

    <TabletInviteDialog :seat="inviteSeat" :invite-url="inviteLink" @close="closeInvite" />
  </div>
</template>

<style scoped>
.table-screen.is-read-only {
  flex: 1;
  height: auto;
  min-height: 0;
  padding: 0;
  background: transparent;
}
.is-read-only .table-stage {
  min-height: min(390px, 60dvh);
}
.is-read-only .table-center {
  width: max-content;
  max-width: calc(100% - 20px);
}
.tablet-seat-suggestion {
  position: absolute;
  z-index: calc(var(--z-base) + 3);
  transform: translate(-50%, -50%);
  width: 34px;
  height: 34px;
  padding: 0;
  border: 1px dashed #c8cba8;
  border-radius: 50%;
  background: #244839;
  color: #fff4d7;
}
.tablet-seat-suggestion:disabled {
  pointer-events: none;
  opacity: 0.5;
}
.table-screen:not(.is-immersive):not(.is-read-only) {
  overflow-y: auto;
}
@media (min-width: 761px) and (min-height: 601px) {
  .table-screen:not(.is-immersive):not(.is-read-only) {
    padding-bottom: 14px;
  }
  .table-screen:not(.is-immersive):not(.is-read-only) .table-header {
    height: 60px;
  }
  .table-screen:not(.is-immersive):not(.is-read-only) .table-stage {
    min-height: clamp(260px, 40dvh, 340px);
  }
}
.table-screen:not(.is-immersive):not(.is-read-only) .table-dock {
  align-items: flex-start;
  gap: 8px 16px;
  min-height: 0;
  padding: 10px 4px 0;
}
.table-screen:not(.is-immersive):not(.is-read-only) .dock-copy {
  flex: 1 1 320px;
  min-width: 0;
  gap: 2px;
}
.table-screen:not(.is-immersive):not(.is-read-only) .dock-copy .eyebrow,
.table-screen:not(.is-immersive):not(.is-read-only) .dock-copy p {
  margin: 0;
  line-height: 1.45;
}
.table-screen:not(.is-immersive):not(.is-read-only) .dock-actions {
  flex: 0 1 auto;
  justify-content: flex-end;
  gap: 8px;
}
.table-screen:not(.is-immersive):not(.is-read-only) .dock-actions .start-status {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--ink-muted);
}
.table-screen:not(.is-immersive):not(.is-read-only) .table-dock > .automation-bar {
  order: 3;
  gap: 8px 14px;
  padding-top: 8px;
  border-top: 1px solid var(--surface-paper-border);
}
.table-screen:not(.is-immersive):not(.is-read-only) .turn-timer-row {
  flex: 1 1 auto;
  gap: 8px 12px;
}
.table-screen:not(.is-immersive):not(.is-read-only) .automation-bar .score-list {
  min-height: 0;
  gap: 8px;
}
.table-screen:not(.is-immersive):not(.is-read-only) .automation-bar .score-row {
  padding: 6px 9px;
  gap: 5px 7px;
}
.table-screen:not(.is-immersive):not(.is-read-only) .automation-button {
  min-height: 30px;
  padding: 4px 8px;
}
.table-screen:not(.is-immersive):not(.is-read-only) .table-dock > :deep(.seat-request-panel) {
  order: 4;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  margin-top: 0;
  padding-top: 8px;
  border-top: 1px solid var(--surface-paper-border);
}
.table-screen:not(.is-immersive):not(.is-read-only)
  .table-dock
  > :deep(.seat-request-panel .panel-title) {
  margin: 0;
  font-family: var(--font-sans);
  font-size: var(--text-base);
  font-weight: 600;
}
.table-screen:not(.is-immersive):not(.is-read-only)
  .table-dock
  > :deep(.seat-request-panel > .muted) {
  margin: 0;
  font-size: var(--text-xs);
  line-height: 1.4;
}
.table-screen:not(.is-immersive):not(.is-read-only)
  .table-dock
  > :deep(.seat-request-panel .request-card) {
  flex: 1 1 100%;
  margin-top: 4px;
  padding: 8px 12px;
}
.table-screen:not(.is-immersive):not(.is-read-only) .table-dock > .muted {
  order: 5;
  flex: 1 1 100%;
  margin: 0;
  font-size: var(--text-xs);
  line-height: 1.4;
}
</style>
