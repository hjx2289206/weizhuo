<script setup lang="ts">
import { computed, useId } from 'vue';
import { JUNQI_NAMES, type JunqiPiece, type JunqiVariant } from '../../shared/junqi';

const props = defineProps<{ piece: JunqiPiece; x: number; y: number; variant: JunqiVariant }>();

const uid = useId();
const ivoryId = `${uid}-ivory`;
const hiddenId = `${uid}-hidden`;

const four = computed(() => props.variant === 'four');

interface FactionPalette {
  ink: string;
  rim: string;
  base3d: string;
  hiddenTop: string;
  hiddenBot: string;
  emblem: string;
}

const PALETTES: readonly FactionPalette[] = [
  {
    ink: '#9b2921',
    rim: '#b54035',
    base3d: '#6d1e18',
    hiddenTop: '#a6352b',
    hiddenBot: '#7d221a',
    emblem: '#f2d9a4',
  },
  {
    ink: '#1c4a75',
    rim: '#2f6696',
    base3d: '#143554',
    hiddenTop: '#275782',
    hiddenBot: '#193c5e',
    emblem: '#e8d8b0',
  },
  {
    ink: '#245a38',
    rim: '#3b7850',
    base3d: '#183d25',
    hiddenTop: '#2f6944',
    hiddenBot: '#1e492e',
    emblem: '#e8dbb2',
  },
  {
    ink: '#67356b',
    rim: '#844d89',
    base3d: '#47224a',
    hiddenTop: '#734078',
    hiddenBot: '#522956',
    emblem: '#efe0be',
  },
];

const palette = computed(() => PALETTES[props.piece.side] ?? PALETTES[0]!);
const revealed = computed(() => Boolean(props.piece.rank));
const isFlag = computed(() => props.piece.rank === 'flag');
const isVip = computed(() => props.piece.rank === 'commander' || props.piece.rank === 'bomb');

const dims = computed(() =>
  four.value
    ? {
        x: -22,
        y: -17,
        w: 44,
        h: 34,
        rx: 5,
        depth: 3,
        insetX: -18.5,
        insetY: -13.5,
        insetW: 37,
        insetH: 27,
        insetRx: 3,
        innerGoldX: -16,
        innerGoldY: -11,
        innerGoldW: 32,
        innerGoldH: 22,
        sheenY: -15.6,
        sheenHalfW: 16.5,
        strokeW: 1.6,
        fontSize: 17.5,
        textY: 6.5,
        starTransform: 'scale(0.82)',
      }
    : {
        x: -34,
        y: -20,
        w: 68,
        h: 38,
        rx: 6,
        depth: 3.5,
        insetX: -30,
        insetY: -16,
        insetW: 60,
        insetH: 30,
        insetRx: 3.5,
        innerGoldX: -27,
        innerGoldY: -13,
        innerGoldW: 54,
        innerGoldH: 24,
        sheenY: -18.5,
        sheenHalfW: 27,
        strokeW: 1.8,
        fontSize: 19,
        textY: 6,
        starTransform: 'translate(0 -1)',
      },
);

const starPoints =
  '0,-9 2.12,-2.91 8.56,-2.78 3.42,1.11 5.29,7.28 0,3.6 -5.29,7.28 -3.42,1.11 -8.56,-2.78 -2.12,-2.91';
</script>

<template>
  <g
    class="junqi-token"
    :data-token-side="piece.side"
    :data-token-rank="piece.rank ?? 'hidden'"
    :transform="`translate(${x} ${y})`"
    :style="{ color: palette.ink }"
  >
    <defs>
      <linearGradient :id="ivoryId" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#fffdf7" />
        <stop offset="100%" stop-color="#f2e7cf" />
      </linearGradient>
      <linearGradient :id="hiddenId" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" :stop-color="palette.hiddenTop" />
        <stop offset="100%" :stop-color="palette.hiddenBot" />
      </linearGradient>
    </defs>

    <!-- Soft ground shadow -->
    <rect
      class="junqi-piece-shadow"
      :x="dims.x + 1"
      :y="dims.y + dims.depth + 2.5"
      :width="dims.w"
      :height="dims.h"
      :rx="dims.rx + 0.5"
      fill="#16261d2e"
    />

    <!-- Solid 3D lower bevel / thickness edge -->
    <rect
      class="junqi-piece-base"
      :x="dims.x"
      :y="dims.y + dims.depth"
      :width="dims.w"
      :height="dims.h"
      :rx="dims.rx"
      :fill="palette.base3d"
    />

    <!-- Top face -->
    <rect
      :class="four ? 'junqi-four-piece' : 'junqi-piece'"
      :x="dims.x"
      :y="dims.y"
      :width="dims.w"
      :height="dims.h"
      :rx="dims.rx"
      :fill="revealed ? `url(#${ivoryId})` : `url(#${hiddenId})`"
      :stroke="revealed ? palette.rim : palette.base3d"
      :stroke-width="dims.strokeW"
    />

    <!-- Top bevel highlight sheen -->
    <line
      :x1="-dims.sheenHalfW"
      :y1="dims.sheenY"
      :x2="dims.sheenHalfW"
      :y2="dims.sheenY"
      :stroke="revealed ? '#ffffffbb' : '#ffffff38'"
      stroke-width="1"
      stroke-linecap="round"
    />

    <template v-if="revealed">
      <!-- Subtle inset inner frame -->
      <rect
        class="junqi-piece-inset"
        :x="dims.insetX"
        :y="dims.insetY"
        :width="dims.insetW"
        :height="dims.insetH"
        :rx="dims.insetRx"
        fill="none"
        :stroke="isFlag ? '#c49c49' : palette.ink"
        :stroke-width="isFlag ? 1.15 : 0.9"
        :opacity="isFlag ? 0.9 : 0.24"
      />
      <!-- Double gold inner border for Flag -->
      <rect
        v-if="isFlag"
        :x="dims.innerGoldX"
        :y="dims.innerGoldY"
        :width="dims.innerGoldW"
        :height="dims.innerGoldH"
        :rx="dims.insetRx - 1"
        fill="none"
        stroke="#c49c49"
        stroke-width="0.9"
        opacity="0.72"
      />
      <!-- Gold corner ticks for Commander & Bomb -->
      <g
        v-if="isVip"
        fill="none"
        stroke="#c49c49"
        stroke-width="1.35"
        stroke-linecap="round"
        opacity="0.9"
      >
        <path
          :d="`M${dims.insetX + 1.5} ${dims.insetY + 6} V${dims.insetY + 1.5} H${dims.insetX + 6}`"
        />
        <path
          :d="`M${dims.insetX + dims.insetW - 6} ${dims.insetY + 1.5} H${dims.insetX + dims.insetW - 1.5} V${dims.insetY + 6}`"
        />
        <path
          :d="`M${dims.insetX + 1.5} ${dims.insetY + dims.insetH - 6} V${dims.insetY + dims.insetH - 1.5} H${dims.insetX + 6}`"
        />
        <path
          :d="`M${dims.insetX + dims.insetW - 6} ${dims.insetY + dims.insetH - 1.5} H${dims.insetX + dims.insetW - 1.5} V${dims.insetY + dims.insetH - 6}`"
        />
      </g>
      <text
        x="0"
        :y="dims.textY"
        text-anchor="middle"
        :font-size="dims.fontSize"
        font-weight="700"
        font-family="Songti SC, Noto Serif SC, serif"
        :fill="palette.ink"
      >
        {{ JUNQI_NAMES[piece.rank!] }}
      </text>
    </template>

    <template v-else>
      <!-- Burnished brass inner border on dark lacquer tile -->
      <rect
        class="junqi-piece-inset"
        :x="dims.insetX"
        :y="dims.insetY"
        :width="dims.insetW"
        :height="dims.insetH"
        :rx="dims.insetRx"
        fill="none"
        :stroke="palette.emblem"
        stroke-width="1"
        opacity="0.55"
      />
      <!-- Embossed 5-point military star emblem inside fine medallion ring -->
      <g :transform="dims.starTransform">
        <circle
          r="11.5"
          fill="#00000018"
          :stroke="palette.emblem"
          stroke-width="0.9"
          stroke-opacity="0.52"
        />
        <polygon :points="starPoints" :fill="palette.emblem" opacity="0.94" />
      </g>
    </template>
  </g>
</template>
