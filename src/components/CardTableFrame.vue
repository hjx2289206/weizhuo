<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import type { GameController } from '../useGame';
import AppIcon from './AppIcon.vue';
import PhraseBanner from './PhraseBanner.vue';
import TableMoreMenu from './TableMoreMenu.vue';

/**
 * Shared frame of every phone card table: one felt surface, a slim header and slots.
 * Game screens fill the slots; the frame never knows game rules.
 *
 *   #info  header chips that belong to the game (bottom cards, level, score)
 *   #tools header controls that must stay one tap away (托管, 快捷语, 房主)
 *   #more  rows of the overflow menu (记牌器, 音效, 设置)
 *   default the table itself: board, ready layer, actions, hand, overlays
 *
 * mode="replay" is a finished game played back without a live room: no game controller,
 * so no room code, connection or phrase banner. The replay screen puts a timeline where
 * the actions and hand would be, and open hands into CardTableBoard's #seat slot.
 */
const props = withDefaults(
  defineProps<{ game?: GameController; title: string; phase: string; mode?: 'live' | 'replay' }>(),
  { game: undefined, mode: 'live' },
);
const emit = defineEmits<{ leave: [] }>();
const roomCode = computed(() => props.game?.roomCode.value ?? '');
const connected = computed(() => props.game?.connected.value ?? false);
const phrase = computed(() => props.game?.phrase.value ?? null);
const live = computed(() => props.mode === 'live' && !!props.game);

const copied = ref('');
let timer: ReturnType<typeof setTimeout> | undefined;
async function copyCode(): Promise<void> {
  if (!roomCode.value) return;
  try {
    await navigator.clipboard.writeText(roomCode.value);
    copied.value = '已复制';
  } catch {
    // LAN HTTP pages have no clipboard: the code itself is the fallback, so say so honestly.
    copied.value = '请记下房间号';
  }
  clearTimeout(timer);
  timer = setTimeout(() => {
    copied.value = '';
  }, 1600);
}
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div class="phone-table-screen card-table-frame" :data-phase="phase" :data-mode="mode">
    <PhraseBanner v-if="live" :phrase="phrase" />
    <header class="phone-table-header card-table-header">
      <button
        class="table-icon-button table-back"
        type="button"
        :aria-label="live ? '返回大厅' : '退出回放'"
        :title="live ? '返回大厅' : '退出回放'"
        @click="emit('leave')"
      >
        <AppIcon name="left" />
      </button>
      <span class="table-title brand">{{ title }}</span>
      <button
        v-if="live && roomCode"
        class="room-badge table-room"
        type="button"
        :title="`复制房间号 ${roomCode}`"
        @click="copyCode"
      >
        <span class="table-room-label">房间</span>
        <strong>{{ roomCode }}</strong>
        <AppIcon name="copy" />
        <span v-if="copied" class="table-room-copied" role="status">{{ copied }}</span>
      </button>
      <span
        v-if="live"
        class="connection table-connection"
        :class="{ online: connected }"
        :title="connected ? '已连接' : '连接中'"
      >
        <i class="connection-dot"></i>
        <span class="table-connection-text">{{ connected ? '已连接' : '连接中' }}</span>
      </span>
      <slot name="info" />
      <span class="table-header-spacer" aria-hidden="true"></span>
      <slot name="tools" />
      <TableMoreMenu v-if="$slots.more"><slot name="more" /></TableMoreMenu>
    </header>
    <slot />
  </div>
</template>
