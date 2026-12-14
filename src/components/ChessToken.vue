<script setup lang="ts">
import { computed, useId } from 'vue';
import type { ChessPiece } from '../../shared/chess';

const props = defineProps<{
  piece: ChessPiece;
  x?: number;
  y?: number;
  facingAway?: boolean;
  checked?: boolean;
  opacity?: number;
}>();

const uid = useId();
const whiteBodyId = `chess-white-body-${uid}`;
const blackBodyId = `chess-black-body-${uid}`;
const checkGlowId = `chess-check-glow-${uid}`;

const bodyFill = computed(() => `url(#${props.piece.side === 0 ? whiteBodyId : blackBodyId})`);
const outerStroke = computed(() => (props.piece.side === 0 ? '#5e4a2d' : '#dfd3b4'));
const detailStroke = computed(() => (props.piece.side === 0 ? '#7d6542' : '#97a298'));
const sheenStroke = computed(() => (props.piece.side === 0 ? '#fffef8' : '#b2beb3'));
const sheenOpacity = computed(() => (props.piece.side === 0 ? 0.72 : 0.34));
</script>
<template>
  <g
    class="chess-token"
    :data-piece-id="piece.id"
    :data-rank="piece.rank"
    :data-side="piece.side"
    :data-facing="facingAway ? 'away' : 'down'"
    :opacity="opacity ?? 1"
    :transform="`translate(${x ?? 0} ${y ?? 0}) rotate(${facingAway ? 180 : 0})`"
    pointer-events="none"
  >
    <defs>
      <linearGradient :id="whiteBodyId" x1="20%" y1="5%" x2="85%" y2="95%">
        <stop offset="0%" stop-color="#fffef8" />
        <stop offset="55%" stop-color="#f4e7c6" />
        <stop offset="100%" stop-color="#d8c293" />
      </linearGradient>
      <linearGradient :id="blackBodyId" x1="20%" y1="5%" x2="85%" y2="95%">
        <stop offset="0%" stop-color="#4b5350" />
        <stop offset="52%" stop-color="#222927" />
        <stop offset="100%" stop-color="#0e1413" />
      </linearGradient>
      <radialGradient :id="checkGlowId" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#d94b38" stop-opacity="0.55" />
        <stop offset="65%" stop-color="#d94b38" stop-opacity="0.22" />
        <stop offset="100%" stop-color="#d94b38" stop-opacity="0" />
      </radialGradient>
    </defs>
    <template v-if="checked">
      <circle r="27" :fill="`url(#${checkGlowId})`" />
      <circle r="24" fill="none" stroke="#c73e2c" stroke-width="2" stroke-dasharray="5 3.5" />
    </template>
    <ellipse cy="21.5" rx="20" ry="4.5" fill="#10231b38" />
    <ellipse cy="21" rx="15" ry="2.8" fill="#0d1d1633" />
    <g
      transform="translate(-25 -27) scale(.5)"
      :fill="bodyFill"
      :stroke="outerStroke"
      stroke-width="2.6"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <template v-if="piece.rank === 'p'">
        <circle cx="50" cy="24" r="13" />
        <path d="M42 38Q39 51 35 60L29 72H71L65 60Q61 51 58 38Z" />
        <path d="M30 72L25 83H75L70 72Z" />
        <path d="M39 39H61M32 76H68" fill="none" :stroke="detailStroke" stroke-width="2" />
        <path
          d="M41.5 18.5A10 10 0 0 1 51 14.5M32 74H46"
          fill="none"
          :stroke="sheenStroke"
          :opacity="sheenOpacity"
          stroke-width="2"
        />
      </template>
      <template v-else-if="piece.rank === 'r'">
        <path d="M25 14H36V24H44V14H56V24H64V14H75V38L66 44V69L73 77V84H27V77L34 69V44L25 38Z" />
        <path d="M34 44H66M34 68H66M28 77H72" fill="none" :stroke="detailStroke" stroke-width="2" />
        <path
          d="M29 18H33M48 18H53M38 48V64M31 80H48"
          fill="none"
          :stroke="sheenStroke"
          :opacity="sheenOpacity"
          stroke-width="2"
        />
      </template>
      <template v-else-if="piece.rank === 'n'">
        <path
          d="M28 79Q31 58 53 48L45 39L36 49L23 44L26 34L43 15L43 8L55 14Q77 18 76 40Q74 59 71 71L77 83H24Z"
        />
        <path
          d="M53 23L42 33M60 32Q63 43 49 55M28 76H73"
          fill="none"
          :stroke="detailStroke"
          stroke-width="2"
        />
        <circle cx="48" cy="26" r="2.4" :fill="outerStroke" stroke="none" />
        <path
          d="M30 35L44 19M29 79H47"
          fill="none"
          :stroke="sheenStroke"
          :opacity="sheenOpacity"
          stroke-width="2"
        />
      </template>
      <template v-else-if="piece.rank === 'b'">
        <path d="M50 10Q23 30 34 43L43 51L38 66L29 75H71L62 66L57 51L66 43Q77 30 50 10Z" />
        <path d="M31 75L26 84H74L69 75Z" />
        <circle cx="50" cy="8" r="4" />
        <path
          d="M51 21L43 34M39 52H61M30 79H70"
          fill="none"
          :stroke="detailStroke"
          stroke-width="2"
        />
        <path
          d="M46 16Q34 28 36 37M32 77H47"
          fill="none"
          :stroke="sheenStroke"
          :opacity="sheenOpacity"
          stroke-width="2"
        />
      </template>
      <template v-else-if="piece.rank === 'q'">
        <path d="M28 27L38 43L50 23L62 43L73 27L66 57H34Z" />
        <path d="M34 57H66L62 66L72 78V84H28V78L38 66Z" />
        <circle cx="25" cy="23" r="5" />
        <circle cx="50" cy="18" r="5" />
        <circle cx="76" cy="23" r="5" />
        <path d="M38 66H62M30 77H70" fill="none" :stroke="detailStroke" stroke-width="2" />
        <path
          d="M32 35L37 52M33 80H50"
          fill="none"
          :stroke="sheenStroke"
          :opacity="sheenOpacity"
          stroke-width="2"
        />
      </template>
      <template v-else>
        <path d="M46 8H54V16H62V24H54V33H46V24H38V16H46Z" />
        <path d="M50 33Q25 27 28 43L37 59H63L72 43Q75 27 50 33Z" />
        <path d="M37 59H63L61 68L71 78V84H29V78L39 68Z" />
        <path d="M39 68H61M30 78H70" fill="none" :stroke="detailStroke" stroke-width="2" />
        <path
          d="M48 11V17M32 39Q32 34 42 35M34 80H50"
          fill="none"
          :stroke="sheenStroke"
          :opacity="sheenOpacity"
          stroke-width="2"
        />
      </template>
    </g>
  </g>
</template>
