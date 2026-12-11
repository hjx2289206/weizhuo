<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { GAME_DEFINITIONS } from '../../shared/gameCatalog';
import type { GameController } from '../useGame';
import AppIcon from '../components/AppIcon.vue';
import BrandMark from '../components/BrandMark.vue';
import JoinForm from '../components/JoinForm.vue';
import { useGameView } from './useGameView';

const props = defineProps<{ game: GameController }>();
const {
  roomCode,
  seatId,
  roomInfo,
  savedSession,
  seatRequest,
  busy,
  connected,
  error,
  restoringSession: restoring,
} = props.game;
const { run } = useGameView(props.game);
const room = computed(() => (roomInfo.value?.code === roomCode.value ? roomInfo.value : null));
const gameName = computed(() => (room.value ? GAME_DEFINITIONS[room.value.game].name : ''));
const emptySeats = computed(() => room.value?.seats.filter((seat) => !seat.name).length ?? 0);
const seatingStatus = computed(() => {
  if (!room.value?.seats.length) return '等待房主设置座位';
  if (room.value.phase === 'finished') return '本局已结束';
  if (room.value.phase !== 'lobby') return '对局进行中';
  return emptySeats.value ? `还差 ${emptySeats.value} 人` : '座位已满';
});
const requestStatus = computed(() =>
  seatRequest.value?.code === roomCode.value ? seatRequest.value : null,
);
const loading = ref(false);

async function inspect(): Promise<void> {
  if (loading.value) return;
  loading.value = true;
  try {
    await props.game.inspectRoom(roomCode.value);
  } finally {
    loading.value = false;
  }
}

watch(
  [roomCode, restoring],
  ([code, resuming]) => {
    if (code && !resuming && !room.value && !error.value) run(inspect);
  },
  { immediate: true },
);
</script>

<template>
  <main class="room-invite">
    <div class="room-invite-content">
      <header class="room-invite-nav">
        <div>
          <BrandMark />
          <span>桌游合集</span>
        </div>
        <button class="button ghost" type="button" @click="game.leaveRoom">
          <AppIcon name="left" />
          返回大厅
        </button>
      </header>

      <section class="room-invite-card" aria-labelledby="room-invite-title">
        <header class="room-invite-heading">
          <div>
            <p v-if="room">{{ room.roomMode === 'tablet' ? '平板开桌' : '手机联机' }}</p>
            <h1 id="room-invite-title">
              {{ restoring ? '正在恢复对局' : gameName ? `加入${gameName}` : '加入朋友的房间' }}
            </h1>
          </div>
          <div class="room-invite-code">
            <small>房间号</small>
            <strong>{{ roomCode }}</strong>
          </div>
        </header>

        <div class="room-invite-body">
          <p v-if="error" class="room-invite-error" role="alert">{{ error }}</p>
          <template v-if="room && !restoring">
            <div class="room-invite-summary">
              <div>
                <strong>{{ seatingStatus }}</strong>
                <small v-if="room.seats.length">
                  {{ room.seats.length - emptySeats }} / {{ room.seats.length }} 人入座
                </small>
              </div>
              <button
                class="tool-button"
                type="button"
                :disabled="busy || loading || requestStatus?.status === 'pending'"
                @click="run(inspect)"
              >
                <AppIcon name="rotate" />
                刷新座位
              </button>
            </div>
            <JoinForm
              v-if="room.seats.length"
              compact
              readonly-room
              :saved-session="savedSession"
              :initial-code="roomCode"
              :initial-seat="seatId"
              :initial-name="savedSession?.name ?? ''"
              :roster="room.seats"
              :host-seat-id="room.hostSeatId"
              :game="room.game"
              :request="requestStatus"
              :busy="busy || !connected || loading"
              @spectate="(code) => run(() => game.spectateRoom(code))"
              @resume="run(game.resumeLastRoom)"
              @join="(entry) => run(() => game.joinRoom(entry.code, entry.seat, entry.name))"
              @request="(entry) => run(() => game.requestSeat(entry.code, entry.seat, entry.name))"
            />
            <button
              v-else
              class="button secondary"
              type="button"
              :disabled="busy || !connected"
              @click="run(() => game.spectateRoom(roomCode))"
            >
              旁观
            </button>
          </template>
          <p v-else-if="loading || restoring" role="status">
            {{ restoring ? '正在验证本机座位…' : '正在读取房间和座位…' }}
          </p>
          <button v-else class="button secondary" type="button" @click="run(inspect)">
            重新查看房间
          </button>
          <button
            v-if="restoring && (!connected || error)"
            class="button secondary"
            type="button"
            @click="game.reconnectNow"
          >
            立即重连
          </button>
          <button
            v-if="room && !connected && !loading"
            class="button secondary"
            type="button"
            @click="run(inspect)"
          >
            重新连接并刷新座位
          </button>
        </div>
      </section>
    </div>
  </main>
</template>

<style scoped>
.room-invite {
  height: 100dvh;
  overflow: auto;
  padding: max(16px, env(safe-area-inset-top)) max(14px, env(safe-area-inset-right))
    max(18px, env(safe-area-inset-bottom)) max(14px, env(safe-area-inset-left));
  background: radial-gradient(ellipse at 10% 0%, #e6eddf, transparent 68%), var(--surface-paper);
  color: var(--ink-primary);
}
.room-invite-content {
  width: min(100%, 490px);
  margin: auto;
}
.room-invite-nav,
.room-invite-nav > div,
.room-invite-heading,
.room-invite-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.room-invite-nav {
  margin-bottom: clamp(12px, 3dvh, 28px);
}
.room-invite-nav > div {
  font-size: 18px;
  font-weight: 700;
}
.room-invite-nav :deep(.brand-mark) {
  width: 28px;
  height: 28px;
}
.room-invite-nav button {
  gap: 3px;
  min-height: 44px;
  padding: 4px 6px;
  white-space: nowrap;
}
.room-invite-nav button .app-icon {
  width: 15px;
  height: 15px;
}
.room-invite-card {
  border: 1px solid var(--surface-paper-border);
  border-radius: var(--radius-xl);
  overflow: hidden;
  background: var(--surface-paper-elevated);
  box-shadow: var(--shadow-sm);
}
.room-invite-heading {
  padding: clamp(14px, 5vw, 24px);
  background: linear-gradient(140deg, var(--surface-felt-bright), var(--surface-felt-deep));
  color: var(--felt-ink);
}
.room-invite-heading h1 {
  margin: 0;
  font: 700 clamp(22px, 6vw, 32px) / 1.2 var(--font-serif);
  overflow-wrap: anywhere;
}
.room-invite-heading p {
  margin: 0 0 6px;
  color: var(--felt-muted);
  font-size: var(--text-xs);
}
.room-invite-code {
  display: grid;
  flex: none;
  gap: 3px;
  padding: 6px 10px;
  border: 1px solid var(--felt-line);
  border-radius: var(--radius-sm);
  text-align: center;
  color: var(--felt-gold);
}
.room-invite-code strong {
  font-size: var(--text-md);
  letter-spacing: 0.08em;
}
.room-invite-code small {
  font-size: var(--text-xs);
}
.room-invite-body {
  padding: clamp(12px, 4vw, 22px);
}
.room-invite-body > p {
  margin: 0;
  font-size: 14px;
}
.room-invite-body > .button {
  margin-top: 10px;
}
.room-invite-body .room-invite-error {
  margin-bottom: 10px;
  color: #8e362b;
}
.room-invite-summary > div {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 8px;
}
.room-invite-summary small {
  color: var(--ink-muted);
  font-size: var(--text-xs);
}
.room-invite-summary button {
  flex: none;
}
.room-invite-summary button .app-icon {
  width: 15px;
  height: 15px;
}
.room-invite-body :deep(.join-panel) {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 0;
  margin: 10px 0 0;
  border: 0;
  background: none;
  box-shadow: none;
}
.room-invite-body :deep(.room-roster) {
  order: -1;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin: 0 0 4px;
}
.room-invite-body :deep(.roster-row) {
  padding: 6px 8px;
  border-radius: 8px;
}
.room-invite-body :deep(.roster-row.is-empty) {
  border-style: dashed;
  background: #faf8ef;
}
.room-invite-body :deep(.seat-name) {
  margin: 0;
  font-size: 14px;
}
.room-invite-body :deep(.automation-status) {
  font-size: var(--text-xs);
}
.room-invite-body :deep(.form-grid) {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.room-invite-body :deep(.form-grid input),
.room-invite-body :deep(.form-grid select) {
  font-size: 16px;
}
.room-invite-body :deep(.dock-actions) {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
  gap: 8px;
}
.room-invite-body :deep(.dock-actions button) {
  min-height: 44px;
}
.room-invite-body :deep(.join-panel > p) {
  margin: 0;
}
@media (orientation: landscape) and (min-width: 520px) {
  .room-invite-body :deep(.form-grid) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
