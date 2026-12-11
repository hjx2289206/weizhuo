<script setup lang="ts">
import { computed } from 'vue';
import type { Seat } from '../../shared/protocol';
import type { GameController } from '../useGame';
import type { GameViewCommon } from '../screens/useGameView';
import type { GuandanView } from '../screens/useGuandanView';
import AppIcon from './AppIcon.vue';
import GameTools from './GameTools.vue';
import GuandanExchange from './GuandanExchange.vue';
import HostTools from './HostTools.vue';
import SeatCountControl from './SeatCountControl.vue';
import SeatRequestPanel from './SeatRequestPanel.vue';

const props = defineProps<{
  open: boolean;
  game: GameController;
  common: GameViewCommon;
  gu: GuandanView;
  seats: Seat[];
  expectedSeats: number;
  fullscreenNote: string;
  dockTitle: string;
  dockText: string;
  canReset: boolean;
  canStart: boolean;
  canClearEmpty: boolean;
}>();

const emit = defineEmits<{
  close: [];
  showResult: [];
  openInvite: [seat: Seat];
  decide: [requestId: string, approve: boolean];
  resetSeats: [];
  exitImmersive: [];
  leave: [];
  transferHost: [seatId: number];
  removeOfflineSeats: [];
  clearEmptySeats: [];
  dissolveRoom: [];
}>();

const { state, connected, busy, roomCode } = props.game;
const { phase, automation, run } = props.common;
const isGuandan = computed(() => state.value?.game === 'guandan');
const isLobby = computed(() => phase.value === 'lobby');
const isHost = computed(() => state.value?.isHost === true);
const pendingRequests = computed(() => state.value?.seatRequests ?? []);
</script>

<template>
  <!-- on-demand controls: the only chrome the table-only mode allows -->
  <div v-if="open" class="table-controls-backdrop" @pointerdown.self="emit('close')">
    <div class="table-controls-panel" role="dialog" aria-modal="true" aria-label="牌桌控制">
      <div class="dialog-heading">
        <div>
          <p class="eyebrow">Table</p>
          <h2>牌桌控制</h2>
        </div>
        <button class="icon-button" type="button" aria-label="关闭控制面板" @click="emit('close')">
          <AppIcon name="close" />
        </button>
      </div>

      <div v-if="roomCode" class="room-badge">
        房间
        <strong>{{ roomCode }}</strong>
      </div>
      <span class="connection" :class="{ online: connected }">
        <i class="connection-dot"></i>
        {{ connected ? '已连接' : '重连中' }}
      </span>
      <p class="muted">{{ fullscreenNote }}</p>

      <button
        v-if="phase === 'finished'"
        class="review-button"
        type="button"
        @click="emit('showResult')"
      >
        <AppIcon name="trophy" />
        查看本局结算
      </button>
      <p v-else class="muted">{{ dockTitle }} · {{ dockText }}</p>

      <template v-if="isLobby">
        <SeatCountControl :game="props.game" />
        <div class="score-list">
          <div v-for="seat in seats" :key="seat.id" class="score-row">
            <span>
              {{ seat.id + 1 }} 号座 · {{ seat.name ?? '待加入' }} ·
              {{ seat.ready ? '已准备' : '未准备' }}
            </span>
            <button class="button small ghost" type="button" @click="emit('openInvite', seat)">
              <AppIcon name="share" />
              邀请
            </button>
          </div>
        </div>
        <p v-if="seats.length < expectedSeats" class="muted">
          关闭面板后继续轻点牌桌边缘放置座位（{{ seats.length }}/{{ expectedSeats }}）。
        </p>
      </template>

      <SeatRequestPanel
        v-if="isHost"
        :requests="pendingRequests"
        :busy="busy"
        @decide="(id, approve) => emit('decide', id, approve)"
      />
      <GuandanExchange v-if="isGuandan" :game="props.game" :view="gu" />

      <GameTools :game="props.game" />
      <p v-if="isLobby" class="start-status" role="status">{{ common.startStatus.value }}</p>
      <button
        v-if="isLobby && seats.some((s) => s.name === null)"
        class="button ghost fill-bots"
        type="button"
        :disabled="busy || !automation.available"
        @click="run(() => props.game.fillBots())"
      >
        用机器人补齐空位
      </button>
      <div class="dock-actions">
        <button
          v-if="canReset"
          class="button small ghost"
          type="button"
          :disabled="busy"
          @click="emit('resetSeats')"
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
        <button
          v-else-if="phase === 'finished'"
          class="button primary"
          type="button"
          :disabled="busy"
          @click="run(props.game.again)"
        >
          {{ isGuandan ? (gu.matchWinner.value !== null ? '再来一场' : '下一副') : '再来一局' }}
        </button>
        <button class="button secondary" type="button" @click="emit('exitImmersive')">
          退出纯牌桌
        </button>
        <button
          class="button secondary"
          type="button"
          :disabled="busy"
          aria-label="返回大厅"
          @click="emit('leave')"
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
          @transfer="(id) => emit('transferHost', id)"
          @remove-offline="emit('removeOfflineSeats')"
          @clear-empty="emit('clearEmptySeats')"
          @dissolve="emit('dissolveRoom')"
        />
      </div>

      <p class="muted">长按空白桌面可再次打开控制面板 · Esc 返回控制视图</p>
    </div>
  </div>
</template>
