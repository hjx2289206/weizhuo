<script setup lang="ts">
import { computed, useId } from 'vue';
import {
  JUNQI_EDGES,
  JUNQI_NAMES,
  isJunqiCamp,
  isJunqiHQ,
  junqiRailEdge,
  junqiCoordinate,
  type JunqiBoard,
  type JunqiMove,
} from '../../shared/junqi';
import { junqiPointPosition } from '../../shared/junqiGeometry';
import type { ChessMotion } from '../tutorials/chessMotion';
import JunqiToken from './JunqiToken.vue';
import JunqiMoveOverlay from './JunqiMoveOverlay.vue';
import type { BoardPlayback } from '../useBoardPlayback';
import JunqiMoveTrail from './JunqiMoveTrail.vue';

const props = defineProps<{
  board: JunqiBoard;
  side: number | null;
  selected: number | null;
  targets: number[];
  disabled?: boolean;
  last?: JunqiMove | null;
  camera?: string;
  motion?: ChessMotion | null;
  playback?: BoardPlayback<JunqiBoard, JunqiMove> | null;
  fadingSides?: number[];
  fade?: number;
}>();
const emit = defineEmits<{ select: [point: number] }>();

const uid = useId();
const bezelId = `${uid}-bezel`;
const parchmentId = `${uid}-parchment`;
const hqId = `${uid}-hq`;

const flipped = computed(() => props.side === 1);
const railEdges = computed(() => JUNQI_EDGES.filter(([a, b]) => junqiRailEdge(a, b)));

function x(p: number) {
  return junqiPointPosition(p, 'two', props.side).x;
}
function y(p: number) {
  return junqiPointPosition(p, 'two', props.side).y;
}
function hidden(p: number) {
  return (
    (props.playback && (props.playback.move.from === p || props.playback.move.to === p)) ||
    (props.motion &&
      ((props.motion.from === p && props.motion.phase >= 0.14 && props.motion.phase < 0.84) ||
        (props.motion.to === p &&
          props.motion.combat &&
          props.motion.phase > 0.66 &&
          props.motion.phase < 0.84)))
  );
}
function label(p: number): string {
  const piece = props.board[p];
  return `${junqiCoordinate(p)} ${piece ? `${piece.side === 0 ? '红方' : '蓝方'}${piece.rank ? JUNQI_NAMES[piece.rank] : '暗子'}` : isJunqiCamp(p) ? '行营' : isJunqiHQ(p) ? '大本营' : '空兵站'}${props.targets.includes(p) ? '，可选位置' : ''}`;
}
</script>

<template>
  <svg
    class="junqi-board"
    :viewBox="camera ?? '0 0 500 760'"
    xmlns="http://www.w3.org/2000/svg"
    role="group"
    aria-label="双人暗棋棋盘，红蓝双方各二十五枚棋子"
  >
    <defs>
      <linearGradient :id="bezelId" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#dfd0ae" />
        <stop offset="100%" stop-color="#c9b68c" />
      </linearGradient>
      <linearGradient :id="parchmentId" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f7f0de" />
        <stop offset="100%" stop-color="#ece0c6" />
      </linearGradient>
      <linearGradient :id="hqId" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f0dfa8" />
        <stop offset="100%" stop-color="#e0c884" />
      </linearGradient>
    </defs>

    <!-- Outer command-table brass/wood bezel & vintage parchment surface -->
    <rect x="7" y="10" width="486" height="744" rx="22" fill="#2c24161a" />
    <rect
      x="9"
      y="9"
      width="482"
      height="742"
      rx="20"
      :fill="`url(#${bezelId})`"
      stroke="#9c875c"
      stroke-width="1.5"
    />
    <rect
      x="23"
      y="23"
      width="454"
      height="714"
      rx="12"
      :fill="`url(#${parchmentId})`"
      stroke="#bcae8a"
      stroke-width="1.2"
    />
    <rect
      x="28"
      y="28"
      width="444"
      height="704"
      rx="9"
      fill="none"
      stroke="#d4c5a3"
      stroke-width="0.9"
    />

    <!-- Highways -->
    <g stroke="#9b8e72" stroke-width="2.2" stroke-linecap="round">
      <line
        v-for="[a, b] in JUNQI_EDGES"
        :key="`${a}-${b}`"
        :data-edge="`${a}-${b}`"
        :x1="x(a)"
        :y1="y(a)"
        :x2="x(b)"
        :y2="y(b)"
      />
    </g>

    <!-- Railroads: iron-slate bed + ivory sleepers -->
    <g v-for="[a, b] in railEdges" :key="`rail-${a}-${b}`" stroke-linecap="round">
      <line :x1="x(a)" :y1="y(a)" :x2="x(b)" :y2="y(b)" stroke="#48594f" stroke-width="7" />
      <line
        :x1="x(a)"
        :y1="y(a)"
        :x2="x(b)"
        :y2="y(b)"
        stroke="#f6eedc"
        stroke-width="3.2"
        stroke-dasharray="5 5"
      />
    </g>

    <!-- Engraved mountain frontier divider -->
    <g class="junqi-frontier" aria-hidden="true">
      <g v-for="cx in [160, 340]" :key="cx" :transform="`translate(${cx} 384)`">
        <line x1="-66" y1="-1" x2="-34" y2="-1" stroke="#b6a887" stroke-width="1" />
        <line x1="34" y1="-1" x2="66" y2="-1" stroke="#b6a887" stroke-width="1" />
        <path
          d="M-58 3 L-52 -4 L-46 3 M-47 3 L-42 -2.5 L-37 3"
          fill="none"
          stroke="#8a7f63"
          stroke-width="1.2"
          stroke-linejoin="round"
          stroke-linecap="round"
        />
        <path
          d="M37 3 L42 -2.5 L47 3 M46 3 L52 -4 L58 3"
          fill="none"
          stroke="#8a7f63"
          stroke-width="1.2"
          stroke-linejoin="round"
          stroke-linecap="round"
        />
        <text
          x="0"
          y="4.5"
          fill="#6a634d"
          font-size="13"
          font-weight="600"
          font-family="Songti SC, Noto Serif SC, serif"
          text-anchor="middle"
          letter-spacing="5"
        >
          山界
        </text>
      </g>
    </g>

    <!-- Board coordinates -->
    <g fill="#7c735a" font-size="10" font-weight="600" text-anchor="middle" aria-hidden="true">
      <text
        v-for="c in 5"
        :key="`col${c}`"
        :x="70 + (c - 1) * 90"
        y="16"
        dominant-baseline="central"
      >
        {{ 'ABCDE'[flipped ? 5 - c : c - 1] }}
      </text>
      <text v-for="r in 12" :key="`row${r}`" x="16" :y="52 + (r - 1) * 56 + (r > 6 ? 48 : 0) + 3.5">
        {{ flipped ? r : 13 - r }}
      </text>
    </g>

    <!-- Stations & Pieces -->
    <g
      v-for="(_, p) in board"
      :key="p"
      class="junqi-point"
      :class="{
        selected: selected === p,
        target: targets.includes(p),
        red: board[p]?.side === 0,
        blue: board[p]?.side === 1,
        occupied: !!board[p],
        'last-move': last?.from === p || last?.to === p,
      }"
      role="button"
      :data-point="p"
      :data-side="board[p]?.side"
      :tabindex="disabled ? -1 : 0"
      :aria-disabled="disabled || undefined"
      :aria-label="label(p)"
      :aria-pressed="selected === p"
      @click="!disabled && emit('select', p)"
      @keydown.enter.prevent="!disabled && emit('select', p)"
      @keydown.space.prevent="!disabled && emit('select', p)"
    >
      <title>{{ label(p) }}</title>
      <rect
        class="junqi-hit"
        :x="x(p) - 43"
        :y="y(p) - 26"
        width="86"
        height="52"
        rx="8"
        fill="transparent"
      />

      <!-- Camp (行营): protected sage-olive medallion -->
      <template v-if="isJunqiCamp(p)">
        <ellipse :cx="x(p)" :cy="y(p) + 1.5" rx="27" ry="20" fill="#30402916" />
        <ellipse
          class="junqi-station"
          :cx="x(p)"
          :cy="y(p)"
          rx="27"
          ry="20"
          fill="#dde6d1"
          stroke="#6e855f"
          stroke-width="1.8"
        />
        <ellipse
          :cx="x(p)"
          :cy="y(p)"
          rx="22"
          ry="15.5"
          fill="none"
          stroke="#8ca37d"
          stroke-width="1.1"
          stroke-dasharray="3 2.5"
        />
      </template>

      <!-- HQ (大本营): burnished gold command bunker -->
      <template v-else-if="isJunqiHQ(p)">
        <rect :x="x(p) - 32" :y="y(p) - 17.5" width="64" height="38" rx="5" fill="#5c471b1c" />
        <rect
          class="junqi-station"
          :x="x(p) - 32"
          :y="y(p) - 19"
          width="64"
          height="38"
          rx="5"
          :fill="`url(#${hqId})`"
          stroke="#a88740"
          stroke-width="1.6"
        />
        <rect
          :x="x(p) - 28"
          :y="y(p) - 15"
          width="56"
          height="30"
          rx="3"
          fill="none"
          stroke="#a88740"
          stroke-width="0.9"
          opacity="0.7"
        />
      </template>

      <!-- Normal soldier post (兵站) -->
      <template v-else>
        <rect :x="x(p) - 31" :y="y(p) - 16.5" width="62" height="36" rx="8" fill="#5c4e3214" />
        <rect
          class="junqi-station"
          :x="x(p) - 31"
          :y="y(p) - 18"
          width="62"
          height="36"
          rx="8"
          fill="#fbf6e9"
          stroke="#b9ae92"
          stroke-width="1.2"
        />
        <rect
          :x="x(p) - 28"
          :y="y(p) - 15"
          width="56"
          height="30"
          rx="6"
          fill="none"
          stroke="#e5dac0"
          stroke-width="0.8"
        />
      </template>

      <text
        v-if="!board[p] && (isJunqiCamp(p) || isJunqiHQ(p))"
        :x="x(p)"
        :y="y(p) + 4"
        text-anchor="middle"
        :fill="isJunqiCamp(p) ? '#556c47' : '#806323'"
        font-size="11"
        font-weight="600"
        font-family="Songti SC, Noto Serif SC, serif"
      >
        {{ isJunqiCamp(p) ? '行营' : '大本营' }}
      </text>

      <!-- Last move marker underneath / framing point -->
      <rect
        v-if="last?.from === p || last?.to === p"
        class="junqi-last-ring"
        :x="x(p) - 37"
        :y="y(p) - 23"
        width="74"
        height="44"
        rx="9"
        fill="none"
        stroke="#c99532"
        stroke-width="1.6"
        stroke-dasharray="4 3"
        opacity="0.7"
      />

      <JunqiToken
        v-if="board[p]"
        :piece="board[p]!"
        :x="x(p)"
        :y="y(p)"
        variant="two"
        :opacity="fadingSides?.includes(board[p]!.side) ? fade : undefined"
        :style="{ visibility: hidden(p) ? 'hidden' : undefined }"
      />

      <!-- Selected gold glow -->
      <g v-if="selected === p" class="junqi-selected-ring" pointer-events="none">
        <rect
          :x="x(p) - 40"
          :y="y(p) - 26"
          width="80"
          height="50"
          rx="11"
          fill="none"
          stroke="#e8c66a"
          stroke-width="5"
          opacity="0.45"
        />
        <rect
          :x="x(p) - 39"
          :y="y(p) - 25"
          width="78"
          height="48"
          rx="10"
          fill="none"
          stroke="#b88928"
          stroke-width="2.6"
        />
      </g>

      <!-- Vivid emerald target ring & pip -->
      <g v-if="targets.includes(p)" class="junqi-target-ring" pointer-events="none">
        <rect
          :x="x(p) - 36"
          :y="y(p) - 22"
          width="72"
          height="42"
          rx="9"
          fill="none"
          stroke="#2f7d52"
          stroke-width="2"
          stroke-dasharray="5 3"
          opacity="0.75"
        />
        <circle
          :cx="x(p) + 30"
          :cy="y(p) - 18"
          r="7"
          fill="#2d7a4f"
          stroke="#fffdf4"
          stroke-width="2"
        />
      </g>
    </g>

    <JunqiMoveOverlay v-if="motion" :board="board" :side="side" variant="two" :motion="motion" />
    <JunqiMoveTrail
      v-if="last && !motion"
      :move="last"
      variant="two"
      :side="side"
      :playback="playback"
    />
  </svg>
</template>

<style scoped>
.junqi-board {
  display: block;
  width: 100%;
  height: 100%;
  max-height: inherit;
  user-select: none;
  touch-action: manipulation;
}
.junqi-point {
  cursor: pointer;
  outline: none;
  color: #1c4a75;
}
.junqi-point.red {
  color: #9b2921;
}
.junqi-point:focus-visible .junqi-hit {
  stroke: #2f7d52;
  stroke-width: 3;
}
.junqi-point[aria-disabled='true'] {
  cursor: default;
}
.junqi-point.target .junqi-hit {
  fill: #2f7d521a;
}
.junqi-point.last-move:not(.occupied) .junqi-hit {
  fill: #c9953218;
}
@media (prefers-reduced-motion: no-preference) {
  .junqi-point:hover .junqi-hit {
    fill: #2f7d520e;
  }
}
</style>
