<script setup lang="ts">
import { computed, useId } from 'vue';
import { xiangqiName, type XiangqiPiece } from '../../shared/xiangqi';

const props = defineProps<{
  piece: XiangqiPiece;
  x: number;
  y: number;
  checked?: boolean;
  facingAway?: boolean;
}>();

const uid = useId();
const rimId = `xq-rim-${uid}`;
const faceId = `xq-face-${uid}`;
const checkId = `xq-check-${uid}`;

const inkColor = computed(() => (props.piece.side === 0 ? '#a62d22' : '#1c2822'));
const textTransform = computed(() => (props.facingAway ? 'rotate(180 0 -1.6)' : undefined));
</script>
<template>
  <g
    class="xiangqi-token"
    :class="{ 'is-red': piece.side === 0, 'is-checked': checked }"
    :transform="`translate(${x} ${y})`"
    :data-piece-id="piece.id"
    :data-piece-side="piece.side"
    :data-piece-rank="piece.rank"
    :data-piece-facing="facingAway ? 'away' : 'near'"
  >
    <defs>
      <linearGradient :id="rimId" x1="15%" y1="0%" x2="85%" y2="100%">
        <stop offset="0%" stop-color="#e6c68c" />
        <stop offset="100%" stop-color="#b7894b" />
      </linearGradient>
      <radialGradient :id="faceId" cx="36%" cy="28%" r="72%">
        <stop offset="0%" stop-color="#fdf2d6" />
        <stop offset="60%" stop-color="#efd9a7" />
        <stop offset="100%" stop-color="#d9bc82" />
      </radialGradient>
      <radialGradient :id="checkId" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#d94b38" stop-opacity="0.58" />
        <stop offset="62%" stop-color="#d94b38" stop-opacity="0.22" />
        <stop offset="100%" stop-color="#d94b38" stop-opacity="0" />
      </radialGradient>
    </defs>
    <template v-if="checked">
      <circle r="29" :fill="`url(#${checkId})`" />
      <circle r="26" fill="none" stroke="#b83226" stroke-width="2" stroke-dasharray="4.5 3.5" />
    </template>
    <ellipse cx="0" cy="3.6" rx="23.6" ry="22.4" fill="#3a231036" />
    <ellipse cx="0" cy="2.1" rx="22" ry="20.8" fill="#3a231020" />
    <circle r="23" :fill="`url(#${rimId})`" stroke="#8a6332" stroke-width="1.3" />
    <circle cy="-1.6" r="21.1" :fill="`url(#${faceId})`" stroke="#d2ad6e" stroke-width="0.9" />
    <path
      d="M-14 -16.5Q0 -23.5 14 -16.5"
      fill="none"
      stroke="#fffcf0"
      stroke-width="1.3"
      stroke-linecap="round"
      opacity="0.82"
    />
    <circle cy="-1.6" r="18" fill="none" :stroke="inkColor" stroke-width="1.15" />
    <circle cy="-1.6" r="15.8" fill="none" :stroke="inkColor" stroke-width="0.6" opacity="0.38" />
    <g transform="translate(0 0.8)">
      <text
        :transform="textTransform"
        x="0"
        y="7"
        text-anchor="middle"
        font-size="25"
        font-weight="700"
        font-family="Songti SC, Noto Serif SC, serif"
        fill="#fffaf0"
        opacity="0.55"
      >
        {{ xiangqiName(piece) }}
      </text>
    </g>
    <text
      :transform="textTransform"
      x="0"
      y="7"
      text-anchor="middle"
      font-size="25"
      font-weight="700"
      font-family="Songti SC, Noto Serif SC, serif"
      :fill="inkColor"
    >
      {{ xiangqiName(piece) }}
    </text>
  </g>
</template>
