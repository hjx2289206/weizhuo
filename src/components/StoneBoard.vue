<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import {
  createRenjuAnalyzer,
  renjuForbiddenText,
  stoneCoordinate,
  stonePositionKey,
  stoneSideName,
  type RenjuForbidden,
  type StoneBoard,
  type StoneMove,
  type StoneSide,
} from '../../shared/stones';
import type { BoardPlayback } from '../useBoardPlayback';
const props = withDefaults(
  defineProps<{
    board: StoneBoard;
    size: number;
    selected?: number | null;
    previewSide?: StoneSide;
    disabled?: boolean;
    last?: number | null;
    dead?: number[];
    winningLine?: number[];
    ownership?: (StoneSide | null)[];
    focusPoints?: number[];
    live?: BoardPlayback<StoneBoard, StoneMove> | null;
    renjuBoard?: StoneBoard | null;
  }>(),
  {
    selected: null,
    previewSide: 0,
    last: null,
    dead: () => [],
    winningLine: () => [],
    focusPoints: () => [],
  },
);
const emit = defineEmits<{ select: [point: number] }>();
const art = `stones-${useId()}`,
  root = ref<SVGSVGElement | null>(null),
  cursor = ref(Math.floor(props.size ** 2 / 2));
const step = computed(() => 520 / (props.size - 1)),
  radius = computed(() => step.value * 0.45);
const xy = (point: number) => ({
  x: 40 + (point % props.size) * step.value,
  y: 40 + Math.floor(point / props.size) * step.value,
});
const emptyForbidden = new Map<number, RenjuForbidden>();
let cachedForbidden = { key: '', points: emptyForbidden };
const forbidden = computed(() => {
  const board = props.renjuBoard;
  if (!board) return emptyForbidden;
  const key = `${props.size}:${stonePositionKey(board)}`;
  if (cachedForbidden.key !== key) {
    const analyzer = createRenjuAnalyzer(props.size, (point) => board[point]);
    const points = new Map<number, RenjuForbidden>();
    board.forEach((stone, point) => {
      if (stone !== null) return;
      const reason = analyzer.forbidden(point);
      if (reason) points.set(point, reason);
    });
    cachedForbidden = { key, points };
  }
  return cachedForbidden.points;
});
function intersectionLabel(point: number, stone: StoneSide | null): string {
  const reason = forbidden.value.get(point);
  return `${stoneCoordinate(point, props.size)}，${stone === null ? '空位' : stoneSideName(stone) + '棋子'}${props.dead.includes(point) ? '，已标死子' : ''}${reason ? '，' + renjuForbiddenText(reason) : ''}`;
}
const liveMove = computed(() => props.live?.move ?? null);
const livePoint = computed(() => liveMove.value?.point ?? null);
const shown = computed(() => {
  const point = livePoint.value;
  if (point === null) return props.board;
  const board = props.board.slice();
  board[point] = liveMove.value!.side;
  return board;
});
const captured = computed(() => new Set(liveMove.value?.captured ?? []));
const selectedCoords = computed(() => {
  const point = props.selected;
  if (
    props.live ||
    point === null ||
    point < 0 ||
    point >= props.size ** 2 ||
    shown.value[point] !== null
  ) {
    return null;
  }
  return xy(point);
});
const drop = computed(() => 1 - (1 - Math.min(1, (props.live?.progress ?? 1) / 0.42)) ** 3);
const fade = computed(() => Math.max(0, Math.min(1, ((props.live?.progress ?? 0) - 0.55) / 0.45)));
const ripple = computed(() => {
  const t = Math.min(1, (props.live?.progress ?? 1) / 0.62);
  return { r: radius.value * (1 + 1.3 * t), opacity: props.live ? 0.55 * (1 - t) : 0 };
});
function stoneOpacity(point: number): number {
  const base = props.dead.includes(point) ? 0.35 : 1;
  if (livePoint.value === point) return base * Math.min(1, drop.value * 1.5);
  return captured.value.has(point) ? base * (1 - fade.value) : base;
}
function stoneTransform(point: number): string | undefined {
  if (livePoint.value !== point) return undefined;
  const scale = 0.4 + 0.6 * drop.value,
    { x, y } = xy(point);
  return `translate(${x} ${y - (1 - drop.value) * Math.max(7, radius.value * 0.6)}) scale(${scale}) translate(${-x} ${-y})`;
}
const stars = computed(() => {
  const n = props.size,
    near = n === 9 ? 2 : 3,
    far = n - 1 - near,
    mid = (n - 1) / 2;
  return n === 19
    ? [near, mid, far].flatMap((y) => [near, mid, far].map((x) => y * n + x))
    : [near * n + near, near * n + far, mid * n + mid, far * n + near, far * n + far];
});
watch(
  () => props.size,
  () => {
    cursor.value = Math.floor(props.size ** 2 / 2);
  },
);
function keydown(event: KeyboardEvent, point: number): void {
  const n = props.size,
    x = point % n,
    y = Math.floor(point / n);
  if (['Enter', ' '].includes(event.key)) {
    event.preventDefault();
    if (!props.disabled) emit('select', point);
    return;
  }
  const target =
    event.key === 'ArrowLeft'
      ? y * n + Math.max(0, x - 1)
      : event.key === 'ArrowRight'
        ? y * n + Math.min(n - 1, x + 1)
        : event.key === 'ArrowUp'
          ? Math.max(0, y - 1) * n + x
          : event.key === 'ArrowDown'
            ? Math.min(n - 1, y + 1) * n + x
            : null;
  if (target !== null) {
    event.preventDefault();
    cursor.value = target;
    root.value?.querySelector<SVGGElement>(`[data-stone-point="${target}"]`)?.focus();
  }
}
</script>
<template>
  <svg
    ref="root"
    class="stone-board"
    viewBox="0 0 600 600"
    xmlns="http://www.w3.org/2000/svg"
    :aria-label="`${size} 路棋盘，坐标从左上角开始，字母表示列，数字表示行`"
  >
    <defs>
      <linearGradient :id="`${art}-frame`" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#d9b87a" />
        <stop offset="100%" stop-color="#b58f4f" />
      </linearGradient>
      <linearGradient :id="`${art}-wood`" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#f4e0b4" />
        <stop offset="55%" stop-color="#e9cd90" />
        <stop offset="100%" stop-color="#ddbc78" />
      </linearGradient>
      <radialGradient :id="`${art}-black`" cx="31%" cy="24%" r="72%">
        <stop offset="0%" stop-color="#7e8983" />
        <stop offset="22%" stop-color="#353c38" />
        <stop offset="66%" stop-color="#171c1a" />
        <stop offset="100%" stop-color="#0c100e" />
      </radialGradient>
      <radialGradient :id="`${art}-white`" cx="32%" cy="24%" r="76%">
        <stop offset="0%" stop-color="#ffffff" />
        <stop offset="46%" stop-color="#fcf7ea" />
        <stop offset="82%" stop-color="#e5dbc3" />
        <stop offset="100%" stop-color="#c6ba9e" />
      </radialGradient>
      <clipPath :id="`${art}-board`">
        <rect x="16" y="16" width="568" height="568" rx="8" />
      </clipPath>
    </defs>
    <rect
      x="5"
      y="5"
      width="590"
      height="590"
      rx="14"
      :fill="`url(#${art}-frame)`"
      stroke="#8a6934"
      stroke-width="2"
    />
    <rect
      x="15"
      y="15"
      width="570"
      height="570"
      rx="8"
      :fill="`url(#${art}-wood)`"
      stroke="#c8ad7a"
    />
    <g :clip-path="`url(#${art}-board)`" fill="none" pointer-events="none" aria-hidden="true">
      <path
        d="M16 577 V24 A8 8 0 0 1 24 16 H577"
        stroke="#faf0d5"
        stroke-width="1.4"
        opacity="0.6"
      />
      <g stroke="#9e783d" stroke-width="0.9" opacity="0.11">
        <path d="M56 15 C52 160 62 380 55 585" />
        <path d="M114 15 C119 190 109 390 116 585" />
        <path d="M178 15 C173 210 184 410 176 585" />
        <path d="M241 15 C247 175 236 370 243 585" />
        <path d="M304 15 C299 225 310 420 302 585" />
        <path d="M366 15 C372 185 360 395 368 585" />
        <path d="M428 15 C423 200 434 405 426 585" />
        <path d="M490 15 C496 170 485 385 492 585" />
        <path d="M546 15 C541 215 551 415 544 585" />
      </g>
    </g>
    <g stroke="#5e4b30" stroke-width="1.15">
      <path
        v-for="i in size"
        :key="i"
        :d="`M40 ${40 + (i - 1) * step}H560M${40 + (i - 1) * step} 40V560`"
      />
      <rect x="40" y="40" width="520" height="520" fill="none" stroke-width="2" />
    </g>
    <g fill="#4e3d25">
      <circle v-for="p in stars" :key="p" :cx="xy(p).x" :cy="xy(p).y" r="3.4" />
    </g>
    <g v-if="selectedCoords" class="stone-crosshair" pointer-events="none" aria-hidden="true">
      <line
        x1="40"
        :y1="selectedCoords.y"
        x2="560"
        :y2="selectedCoords.y"
        stroke="#b87d28"
        stroke-width="1.6"
        stroke-dasharray="4 3"
        opacity="0.78"
      />
      <line
        :x1="selectedCoords.x"
        y1="40"
        :x2="selectedCoords.x"
        y2="560"
        stroke="#b87d28"
        stroke-width="1.6"
        stroke-dasharray="4 3"
        opacity="0.78"
      />
    </g>
    <g
      fill="#5c4a30"
      font-family="sans-serif"
      :font-size="size === 19 ? 9.5 : 11"
      font-weight="600"
      text-anchor="middle"
      dominant-baseline="central"
    >
      <template v-for="i in size" :key="i">
        <text :x="40 + (i - 1) * step" y="24">{{ 'ABCDEFGHJKLMNOPQRST'[i - 1] }}</text>
        <text x="22" :y="40 + (i - 1) * step">{{ i }}</text>
      </template>
    </g>
    <g
      v-if="live && livePoint !== null"
      class="stone-live-ripple"
      :clip-path="`url(#${art}-board)`"
      pointer-events="none"
      aria-hidden="true"
    >
      <circle
        :cx="xy(livePoint ?? 0).x"
        :cy="xy(livePoint ?? 0).y"
        :r="ripple.r"
        fill="none"
        stroke="#a8792c"
        stroke-width="2.5"
        :opacity="ripple.opacity"
      />
    </g>
    <g
      v-for="(stone, p) in shown"
      :key="p"
      class="stone-intersection"
      :data-stone-point="p"
      role="button"
      :tabindex="cursor === p ? 0 : -1"
      :aria-disabled="disabled"
      :aria-label="intersectionLabel(p, stone)"
      @focus="cursor = p"
      @keydown="keydown($event, p)"
      @click="!disabled && emit('select', p)"
    >
      <rect
        class="stone-hit"
        :x="xy(p).x - step / 2"
        :y="xy(p).y - step / 2"
        :width="step"
        :height="step"
        fill="transparent"
      />
      <circle
        v-if="focusPoints.includes(p)"
        :cx="xy(p).x"
        :cy="xy(p).y"
        :r="radius + 3"
        fill="#c8a34a70"
      />
      <g
        v-if="stone !== null"
        class="placed-stone"
        :opacity="stoneOpacity(p)"
        :transform="stoneTransform(p)"
        pointer-events="none"
      >
        <ellipse
          :cx="xy(p).x + radius * 0.14"
          :cy="xy(p).y + radius * 0.18"
          :rx="radius * 1.02"
          :ry="radius * 0.98"
          fill="#2d1d0940"
        />
        <circle
          :cx="xy(p).x"
          :cy="xy(p).y"
          :r="radius"
          :fill="`url(#${art}-${stone === 0 ? 'black' : 'white'})`"
          :stroke="stone === 0 ? '#0b0f0d' : '#a59779'"
          :stroke-width="stone === 0 ? '0.8' : '0.9'"
        />
        <circle
          v-if="last === p"
          class="stone-last-mark"
          :cx="xy(p).x"
          :cy="xy(p).y"
          :r="radius * 0.44"
          fill="none"
          :stroke="stone === 0 ? '#e8c468' : '#c44132'"
          stroke-width="2.2"
        />
      </g>
      <rect
        v-if="
          ownership?.[p] !== null &&
          ownership?.[p] !== undefined &&
          (stone === null || dead.includes(p))
        "
        :x="xy(p).x - radius * 0.3"
        :y="xy(p).y - radius * 0.3"
        :width="radius * 0.6"
        :height="radius * 0.6"
        :fill="ownership[p] === 0 ? '#34462d' : '#fffdf0'"
        stroke="#8f916e"
        stroke-width=".5"
        pointer-events="none"
      />
      <path
        v-if="dead.includes(p)"
        :d="`M${xy(p).x - radius * 0.4} ${xy(p).y - radius * 0.4}l${radius * 0.8} ${radius * 0.8}m0 ${-radius * 0.8}l${-radius * 0.8} ${radius * 0.8}`"
        fill="none"
        stroke="#ae4b39"
        stroke-width="2"
        pointer-events="none"
      />
      <g
        v-if="selected === p && stone === null"
        class="stone-preview"
        pointer-events="none"
        aria-hidden="true"
      >
        <circle
          :cx="xy(p).x"
          :cy="xy(p).y"
          :r="radius"
          :fill="previewSide === 0 ? '#233b2b' : '#fffef2'"
          opacity=".68"
          :stroke="previewSide === 0 ? '#f5d88b' : '#7a541e'"
          stroke-width="1.8"
        />
        <circle
          :cx="xy(p).x"
          :cy="xy(p).y"
          :r="radius + Math.max(2.6, radius * 0.22)"
          fill="none"
          stroke="#b87d28"
          stroke-width="2"
        />
      </g>
      <g
        v-if="stone === null && forbidden.has(p)"
        class="stone-forbidden"
        :data-forbidden="forbidden.get(p)"
        :transform="`translate(${xy(p).x} ${xy(p).y})`"
        pointer-events="none"
        aria-hidden="true"
      >
        <circle r="8" fill="#f3d59d" />
        <path
          d="M-4 -4L4 4M4 -4L-4 4"
          fill="none"
          stroke="#a5382a"
          stroke-width="2.6"
          stroke-linecap="round"
        />
      </g>
      <circle
        v-if="winningLine.includes(p)"
        :cx="xy(p).x"
        :cy="xy(p).y"
        :r="radius * 0.72"
        fill="none"
        stroke="#d2aa54"
        stroke-width="2"
        pointer-events="none"
      />
    </g>
  </svg>
</template>
<style scoped>
.stone-board {
  display: block;
  width: 100%;
  height: 100%;
  user-select: none;
  touch-action: manipulation;
}
.stone-intersection {
  cursor: pointer;
  outline: none;
}
.stone-intersection[aria-disabled='true'] {
  cursor: default;
}
.stone-intersection:focus-visible .stone-hit {
  stroke: #a66c2d;
  stroke-width: 2;
}
</style>
