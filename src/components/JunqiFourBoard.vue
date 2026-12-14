<script setup lang="ts">
import { computed, useId } from 'vue';
import {
  JUNQI_FOUR_EDGES,
  JUNQI_NAMES,
  isJunqiCamp,
  isJunqiHQ,
  junqiCoordinate,
  junqiSideName,
  type JunqiBoard,
  type JunqiMove,
} from '../../shared/junqi';
import { junqiPointPosition, junqiEdgePath } from '../../shared/junqiGeometry';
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
  focusArmy?: boolean;
  zoom?: boolean;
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

const FACTION_WASHES = [
  { fill: '#c85a4d14', stroke: '#9b2921' },
  { fill: '#3b70a114', stroke: '#1c4a75' },
  { fill: '#3e7d5414', stroke: '#245a38' },
  { fill: '#89538f14', stroke: '#67356b' },
] as const;

const armyZones = computed(() => {
  const base = props.side ?? 0;
  return [
    { x: 315, y: 577, w: 242, h: 268, side: (base + 0) % 4 },
    { x: 15, y: 315, w: 280, h: 242, side: (base + 1) % 4 },
    { x: 315, y: 30, w: 242, h: 265, side: (base + 2) % 4 },
    { x: 577, y: 315, w: 280, h: 242, side: (base + 3) % 4 },
  ].map((zone) => ({
    ...zone,
    wash: FACTION_WASHES[zone.side] ?? FACTION_WASHES[0],
  }));
});

const sideColor = (s: number) => FACTION_WASHES[((s % 4) + 4) % 4]!.stroke;

const railEdges = computed(() => JUNQI_FOUR_EDGES.filter((e) => e.rail));

const visiblePoints = computed(() =>
  Array.from(
    { length: props.focusArmy && props.side !== null ? 30 : 129 },
    (_, p) => p + (props.focusArmy && props.side !== null ? props.side * 30 : 0),
  ),
);
const positions = computed(() =>
  Array.from({ length: 129 }, (_, p) => junqiPointPosition(p, 'four', props.side)),
);
const x = (p: number) => positions.value[p]!.x;
const y = (p: number) => positions.value[p]!.y;
const path = (a: number, b: number, curve: boolean) =>
  junqiEdgePath(a, b, 'four', props.side, curve);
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
function label(p: number) {
  const piece = props.board[p];
  return `${junqiCoordinate(p, 'four')} ${piece ? `${junqiSideName(piece.side)}${piece.rank ? JUNQI_NAMES[piece.rank] : '暗子'}` : isJunqiCamp(p, 'four') ? '行营' : isJunqiHQ(p, 'four') ? '大本营' : '空兵站'}${props.targets.includes(p) ? '，可选位置' : ''}`;
}
</script>

<template>
  <div class="junqi-four-scroll" :class="{ 'is-zoomed': zoom && !focusArmy }">
    <svg
      class="junqi-four-board"
      :viewBox="camera ?? (focusArmy && side !== null ? '304 550 264 302' : '0 0 872 872')"
      xmlns="http://www.w3.org/2000/svg"
      role="group"
      aria-label="四国四暗棋盘，对坐同队，只显示自己的棋子身份"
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

      <!-- Outer brass bezel & vintage parchment surface -->
      <rect width="872" height="872" rx="22" :fill="`url(#${bezelId})`" />
      <rect
        x="8"
        y="8"
        width="856"
        height="856"
        rx="16"
        :fill="`url(#${parchmentId})`"
        stroke="#bcae8a"
        stroke-width="1.2"
      />

      <!-- Faction territory washes & delicate corner borders -->
      <g v-if="!focusArmy" aria-hidden="true">
        <g v-for="(zone, idx) in armyZones" :key="idx">
          <rect
            :x="zone.x"
            :y="zone.y"
            :width="zone.w"
            :height="zone.h"
            rx="16"
            :fill="zone.wash.fill"
            :stroke="zone.wash.stroke"
            stroke-opacity="0.35"
            stroke-width="1.2"
          />
        </g>
      </g>

      <!-- Highways -->
      <g stroke="#9b8e72" stroke-width="2.2" stroke-linecap="round" fill="none">
        <path
          v-for="edge in JUNQI_FOUR_EDGES"
          :key="`${edge.a}-${edge.b}`"
          :data-edge="`${edge.a}-${edge.b}`"
          :d="path(edge.a, edge.b, edge.curve)"
        />
      </g>

      <!-- Railroads: iron-slate bed + crisp ivory sleepers -->
      <g
        v-for="edge in railEdges"
        :key="`rail-${edge.a}-${edge.b}`"
        fill="none"
        stroke-linecap="round"
      >
        <path :d="path(edge.a, edge.b, edge.curve)" stroke="#48594f" stroke-width="7" />
        <path
          :d="path(edge.a, edge.b, edge.curve)"
          stroke="#f6eedc"
          stroke-width="3.2"
          stroke-dasharray="5 5"
        />
      </g>

      <!-- Faction labels & corner cartography stamps -->
      <g
        v-if="!focusArmy"
        font-family="Songti SC, Noto Serif SC, serif"
        font-weight="600"
        text-anchor="middle"
      >
        <text
          x="436"
          y="19"
          font-size="14"
          dominant-baseline="central"
          :fill="sideColor((side ?? 0) + 2)"
        >
          {{ junqiSideName(((side ?? 0) + 2) % 4) }} · 对家
        </text>
        <text x="145" y="602" font-size="18" :fill="sideColor((side ?? 0) + 1)">
          {{ junqiSideName(((side ?? 0) + 1) % 4) }}
        </text>
        <text x="727" y="602" font-size="18" :fill="sideColor((side ?? 0) + 3)">
          {{ junqiSideName(((side ?? 0) + 3) % 4) }}
        </text>
        <text
          x="436"
          y="855"
          font-size="14"
          dominant-baseline="central"
          :fill="sideColor(side ?? 0)"
        >
          {{ junqiSideName(side ?? 0) }} · {{ side === null ? '南方' : '我的阵地' }}
        </text>
        <g fill="#736a52" opacity="0.85">
          <rect
            x="66"
            y="174"
            width="158"
            height="52"
            rx="10"
            fill="#f7f0de66"
            stroke="#c2b28d"
            stroke-width="1"
          />
          <text x="145" y="208" font-size="22" letter-spacing="6">四国暗棋</text>
          <rect
            x="648"
            y="174"
            width="158"
            height="52"
            rx="10"
            fill="#f7f0de66"
            stroke="#c2b28d"
            stroke-width="1"
          />
          <text x="727" y="208" font-size="19" letter-spacing="3">对坐同盟</text>
        </g>
      </g>

      <!-- Stations & Pieces -->
      <g
        v-for="p in visiblePoints"
        :key="p"
        class="junqi-four-point"
        :class="[
          `side-${board[p]?.side}`,
          {
            selected: selected === p,
            target: targets.includes(p),
            occupied: !!board[p],
            'last-move': last?.from === p || last?.to === p,
          },
        ]"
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
          class="junqi-four-hit"
          :x="x(p) - 24"
          :y="y(p) - 23"
          width="48"
          height="46"
          rx="7"
          fill="transparent"
        />

        <!-- Camp (行营): sage-olive double-ring medallion -->
        <template v-if="isJunqiCamp(p, 'four')">
          <ellipse :cx="x(p)" :cy="y(p) + 1.2" rx="20.5" ry="17" fill="#30402916" />
          <ellipse
            :cx="x(p)"
            :cy="y(p)"
            rx="20.5"
            ry="17"
            fill="#dde6d1"
            stroke="#6e855f"
            stroke-width="1.7"
          />
          <ellipse
            :cx="x(p)"
            :cy="y(p)"
            rx="16.5"
            ry="13.5"
            fill="none"
            stroke="#8ca37d"
            stroke-width="1"
            stroke-dasharray="2.5 2"
          />
        </template>

        <!-- HQ (大本营): burnished gold command bunker -->
        <template v-else-if="isJunqiHQ(p, 'four')">
          <rect :x="x(p) - 22" :y="y(p) - 15" width="44" height="33" rx="4" fill="#5c471b1a" />
          <rect
            :x="x(p) - 22"
            :y="y(p) - 16.5"
            width="44"
            height="33"
            rx="4"
            :fill="`url(#${hqId})`"
            stroke="#a88740"
            stroke-width="1.5"
          />
          <rect
            :x="x(p) - 19"
            :y="y(p) - 13.5"
            width="38"
            height="27"
            rx="2.5"
            fill="none"
            stroke="#a88740"
            stroke-width="0.8"
            opacity="0.7"
          />
        </template>

        <!-- Normal soldier post (兵站) -->
        <template v-else>
          <rect :x="x(p) - 21" :y="y(p) - 14.5" width="42" height="32" rx="7" fill="#5c4e3212" />
          <rect
            :x="x(p) - 21"
            :y="y(p) - 16"
            width="42"
            height="32"
            rx="7"
            fill="#fbf6e9"
            stroke="#b9ae92"
            stroke-width="1.15"
          />
        </template>

        <text
          v-if="!board[p] && (isJunqiCamp(p, 'four') || isJunqiHQ(p, 'four'))"
          :x="x(p)"
          :y="y(p) + 4"
          text-anchor="middle"
          :fill="isJunqiCamp(p, 'four') ? '#556c47' : '#806323'"
          font-size="10.5"
          font-weight="600"
          font-family="Songti SC, Noto Serif SC, serif"
        >
          {{ isJunqiCamp(p, 'four') ? '行营' : '大本营' }}
        </text>

        <!-- Last move marker -->
        <rect
          v-if="last?.from === p || last?.to === p"
          :x="x(p) - 24"
          :y="y(p) - 19"
          width="48"
          height="38"
          rx="7"
          fill="none"
          stroke="#c99532"
          stroke-width="1.5"
          stroke-dasharray="3.5 2.5"
          opacity="0.7"
        />

        <JunqiToken
          v-if="board[p]"
          :piece="board[p]!"
          :x="x(p)"
          :y="y(p)"
          variant="four"
          :opacity="fadingSides?.includes(board[p]!.side) ? fade : undefined"
          :style="{ visibility: hidden(p) ? 'hidden' : undefined }"
        />

        <!-- Selected gold glow -->
        <g v-if="selected === p" pointer-events="none">
          <rect
            :x="x(p) - 25"
            :y="y(p) - 22"
            width="50"
            height="44"
            rx="8"
            fill="none"
            stroke="#e8c66a"
            stroke-width="4.5"
            opacity="0.45"
          />
          <rect
            :x="x(p) - 24"
            :y="y(p) - 21"
            width="48"
            height="42"
            rx="7"
            fill="none"
            stroke="#b88928"
            stroke-width="2.6"
          />
        </g>

        <!-- Vivid emerald target ring & pip -->
        <g v-if="targets.includes(p)" pointer-events="none">
          <rect
            :x="x(p) - 23"
            :y="y(p) - 19"
            width="46"
            height="38"
            rx="7"
            fill="none"
            stroke="#2f7d52"
            stroke-width="1.8"
            stroke-dasharray="4 2.5"
            opacity="0.78"
          />
          <circle
            :cx="x(p) + 17"
            :cy="y(p) - 16"
            r="6"
            fill="#2d7a4f"
            stroke="#fffdf4"
            stroke-width="2"
          />
        </g>
      </g>

      <JunqiMoveOverlay v-if="motion" :board="board" :side="side" variant="four" :motion="motion" />
      <JunqiMoveTrail
        v-if="last && !motion"
        :move="last"
        variant="four"
        :side="side"
        :playback="playback"
      />
    </svg>
  </div>
</template>

<style scoped>
.junqi-four-scroll {
  width: 100%;
  height: 100%;
  overflow: auto;
  border: 1px solid #b5a37a;
  border-radius: 16px;
  background: #ece0c6;
}
.junqi-four-board {
  display: block;
  width: 100%;
  height: 100%;
  user-select: none;
  touch-action: manipulation;
}
.is-zoomed .junqi-four-board {
  width: 200%;
  height: 200%;
  max-width: none;
}
.junqi-four-point {
  color: #5b6a56;
  cursor: pointer;
  outline: none;
}
.side-0 {
  color: #9b2921;
}
.side-1 {
  color: #1c4a75;
}
.side-2 {
  color: #245a38;
}
.side-3 {
  color: #67356b;
}
.target .junqi-four-hit {
  fill: #2f7d521e;
}
.last-move:not(.occupied) .junqi-four-hit {
  fill: #c9953218;
}
.junqi-four-point:focus-visible .junqi-four-hit {
  stroke: #2f7d52;
  stroke-width: 3;
}
.junqi-four-point[aria-disabled='true'] {
  cursor: default;
}
@media (prefers-reduced-motion: no-preference) {
  .junqi-four-point:hover .junqi-four-hit {
    fill: #2f7d520e;
  }
}
</style>
