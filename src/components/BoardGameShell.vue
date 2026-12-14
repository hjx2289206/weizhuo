<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Phase, RoomMode, Seat, SeatRequest } from '../../shared/protocol';
import type { GameController } from '../useGame';
import { runBoardAction } from '../screens/useBoardScreen';
import AppIcon from './AppIcon.vue';
import BoardAiControl from './BoardAiControl.vue';
import BrandMark from './BrandMark.vue';
import DialogShell from './DialogShell.vue';
import GameTools from './GameTools.vue';
import HostTools from './HostTools.vue';
import SeatRequestPanel from './SeatRequestPanel.vue';

const props = defineProps<{
  game: GameController;
  title: string;
  roomCode: string;
  eyebrow?: string;
  statusTitle?: string;
  instruction?: string;
  metaLeft?: string;
  metaRight?: string;
  lastBanner?: string;
  rosterLabel?: string;
  homeBusy?: boolean;
  locked?: boolean;
  shared?: boolean;
  computer?: boolean;
  seats?: Seat[];
  sideName?: (seatId: number) => string;
  inviteTitle?: string;
  inviteNote?: string;
  seatRequests?: SeatRequest[];
  isHost?: boolean;
  phase?: Phase;
  roomMode?: RoomMode;
  selfSeat?: number | null;
}>();

const shellBusy = ref(false);
const inviteOpen = ref(false);
const requestsOpen = ref(false);
const copied = ref('');

const showInvite = computed(
  () => !props.shared && !props.computer && Boolean(props.seats?.length) && Boolean(props.sideName),
);
const hasSeatRequests = computed(() => Boolean(props.isHost && props.seatRequests?.length));
const actionLocked = computed(() => Boolean(props.locked || shellBusy.value));

watch(showInvite, (visible) => {
  if (!visible) inviteOpen.value = false;
});
watch(hasSeatRequests, (has) => {
  if (!has) requestsOpen.value = false;
});

async function run(action: () => Promise<void> | void): Promise<void> {
  await runBoardAction(props.game, shellBusy, action);
}

async function copyInvite(seatId: number, sideName: (seat: number) => string): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.game.inviteUrl(seatId));
    copied.value = `已复制${sideName(seatId)}链接`;
  } catch {
    copied.value = '可以长按下方链接复制';
  }
}
</script>

<template>
  <section class="board-shell">
    <header class="board-header">
      <div class="board-brand">
        <BrandMark />
        <strong>{{ title }}</strong>
        <span class="board-room-code">房间 {{ roomCode }}</span>
      </div>
      <div class="board-header-tools">
        <GameTools :game="game" />
        <button
          class="tool-button"
          type="button"
          :disabled="homeBusy || shellBusy"
          @click="run(game.leaveRoom)"
        >
          <AppIcon name="home" />
          <span>大厅</span>
        </button>
      </div>
    </header>

    <div class="board-layout">
      <div class="board-intro">
        <slot name="intro">
          <p v-if="eyebrow" class="eyebrow">{{ eyebrow }}</p>
          <h1>{{ statusTitle }}</h1>
          <p role="status">{{ instruction }}</p>
        </slot>
      </div>

      <div class="board-column">
        <div v-if="$slots['board-meta'] || metaLeft || metaRight || lastBanner" class="board-meta">
          <slot name="board-meta">
            <div v-if="metaLeft || metaRight" class="board-meta-row">
              <span>{{ metaLeft }}</span>
              <span>{{ metaRight }}</span>
            </div>
            <p v-if="lastBanner" class="board-last-banner" role="status">{{ lastBanner }}</p>
          </slot>
        </div>
        <div class="board-frame">
          <slot name="board" />
        </div>
      </div>

      <aside class="board-panel">
        <slot name="panel-top" />
        <div v-if="$slots.roster" class="board-roster" :aria-label="rosterLabel">
          <slot name="roster" />
        </div>
        <div v-if="$slots.actions" class="board-actions">
          <slot name="actions" />
        </div>
        <slot name="panel-extra" />
        <div class="board-utilities">
          <button v-if="showInvite" class="tool-button" type="button" @click="inviteOpen = true">
            <AppIcon name="users" />
            邀请朋友
          </button>
          <slot name="utilities" />
          <BoardAiControl :game="game" />
          <button
            v-if="hasSeatRequests"
            class="tool-button"
            type="button"
            @click="requestsOpen = true"
          >
            处理入座申请（{{ seatRequests!.length }}）
          </button>
          <HostTools
            v-if="isHost && phase && roomMode && seats"
            :phase="phase"
            :room-mode="roomMode"
            :seats="seats"
            :self-seat="selfSeat ?? null"
            :busy="actionLocked"
            @remove-offline="run(game.removeOfflineSeats)"
            @transfer="(seat) => run(() => game.transferHost(seat))"
            @dissolve="run(game.dissolveRoom)"
          />
        </div>
        <slot name="panel-footer" />
      </aside>
    </div>

    <DialogShell
      v-if="inviteOpen && showInvite && seats && sideName"
      :title="inviteTitle || `邀请朋友下${title}`"
      class="board-dialog"
      @close="inviteOpen = false"
    >
      <p>{{ inviteNote || '朋友连接同一局域网，打开对应一方的链接即可入座。' }}</p>
      <div v-for="seat in seats" :key="seat.id" class="board-invite-row">
        <button class="button secondary" type="button" @click="copyInvite(seat.id, sideName)">
          复制{{ sideName(seat.id) }}链接
        </button>
        <a :href="game.inviteUrl(seat.id)">{{ game.inviteUrl(seat.id) }}</a>
      </div>
      <p role="status">{{ copied }}</p>
    </DialogShell>

    <DialogShell
      v-if="requestsOpen && hasSeatRequests"
      title="入座申请"
      class="board-dialog"
      @close="requestsOpen = false"
    >
      <SeatRequestPanel
        :requests="seatRequests!"
        :busy="actionLocked"
        @decide="(id, approve) => run(() => game.decideSeatRequest(id, approve))"
      />
    </DialogShell>

    <slot name="dialogs" />
  </section>
</template>

<style scoped>
:global(html:has(.board-shell)),
:global(body:has(.board-shell)) {
  height: 100%;
  overflow: hidden;
  overscroll-behavior: none;
}

.board-shell {
  height: 100dvh;
  width: 100%;
  overflow: hidden;
  padding: max(8px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right))
    max(10px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: var(--ink-primary);
  background: var(--surface-paper);
}

.board-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  min-height: 42px;
  gap: 12px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--surface-paper-border);
  flex: none;
}

.board-brand,
.board-header-tools {
  display: flex;
  align-items: center;
  gap: 10px;
}

.board-brand > strong {
  font: 22px var(--font-serif);
  font-weight: 500;
  white-space: nowrap;
}

.board-room-code {
  font-size: var(--text-xs);
  color: var(--ink-muted);
  letter-spacing: 0.06em;
  white-space: nowrap;
}

.board-brand :deep(.brand-mark) {
  width: 28px;
  height: 28px;
}

.board-layout {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(260px, 0.66fr);
  grid-template-rows: auto minmax(0, 1fr);
  column-gap: clamp(16px, 3vw, 44px);
  row-gap: clamp(8px, 1.5vh, 14px);
  max-width: 1180px;
  width: 100%;
  margin: 0 auto;
  padding-top: clamp(4px, 1vh, 12px);
}

.board-column {
  grid-column: 1;
  grid-row: 1 / span 2;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.board-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: none;
  padding-bottom: 6px;
}

.board-meta :deep(.board-meta-row),
.board-meta-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 2px 8px;
  font-size: var(--text-xs);
  color: var(--ink-muted);
}

.board-meta :deep(.board-last-banner),
.board-last-banner {
  margin: 0 4px;
  padding: 4px 10px;
  border: 1px solid var(--surface-paper-border);
  border-left: 3px solid var(--accent-gold);
  border-radius: var(--radius-sm);
  background: var(--surface-paper-elevated);
  box-shadow: var(--shadow-sm);
  color: var(--ink-secondary);
  font-size: var(--text-xs);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.board-frame {
  flex: 1;
  min-height: 0;
  display: grid;
  place-items: center;
}

.board-frame :deep(svg) {
  max-width: 100%;
  max-height: 100%;
}

.board-intro {
  grid-column: 2;
  grid-row: 1;
  min-width: 0;
}

.board-intro :deep(.eyebrow) {
  font-size: var(--text-xs);
  color: var(--accent-gold-ink);
  margin: 0 0 8px;
}

.board-intro :deep(h1) {
  font: clamp(22px, 2.8vw, 32px) var(--font-serif);
  line-height: 1.35;
  margin: 0 0 8px;
}

.board-intro :deep(p[role='status']) {
  font-size: var(--text-xs);
  line-height: 1.65;
  color: var(--ink-muted);
  margin: 0;
  min-height: 36px;
}

.board-panel {
  grid-column: 2;
  grid-row: 2;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: clamp(8px, 1.8vh, 16px);
  padding-bottom: clamp(4px, 1vh, 14px);
}

.board-roster {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 9px;
}

.board-roster :deep(article) {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 10px;
  border: 1px solid var(--surface-paper-border);
  background: var(--surface-paper-elevated);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-sm);
  min-width: 0;
}

.board-roster :deep(article.active) {
  border-color: var(--accent-gold);
  background: var(--surface-paper-warm);
  box-shadow: 0 0 0 2px #b8964e3d;
  animation: board-turn-pulse 2.4s ease-in-out infinite;
}

@keyframes board-turn-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 2px #b8964e33;
  }
  50% {
    box-shadow:
      0 0 0 5px #b8964e18,
      0 0 12px #b8964e29;
  }
}

@media (prefers-reduced-motion: reduce) {
  .board-roster :deep(article.active) {
    animation: none;
  }
}

.board-roster :deep(article > div) {
  min-width: 0;
}

.board-roster :deep(strong) {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: var(--text-xs);
}

.board-roster :deep(strong small) {
  font-size: var(--text-xs);
  margin-left: 4px;
  font-weight: normal;
  color: var(--ink-muted);
}

.board-roster :deep(.seat-status) {
  display: block;
  font-size: var(--text-xs);
  color: var(--ink-subtle);
  margin-top: 3px;
}

.board-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.board-actions :deep(.button) {
  flex: 1;
  min-height: 40px;
  font-size: var(--text-xs);
  padding: 7px 10px;
  white-space: nowrap;
}

.board-actions :deep(.board-offer) {
  width: 100%;
  font-size: var(--text-xs);
  color: var(--accent-gold-ink);
}

.board-panel :deep(.board-last) {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 11px 13px;
  border: 1px solid var(--surface-paper-border);
  border-radius: var(--radius-md);
  background: var(--surface-paper-elevated);
  box-shadow: var(--shadow-sm);
  font-size: var(--text-xs);
}

.board-panel :deep(.board-last > span) {
  font-size: var(--text-xs);
  color: var(--ink-muted);
}

.board-panel :deep(.board-last > strong) {
  font-weight: 500;
}

.board-panel :deep(.board-note) {
  font-size: var(--text-xs);
  color: var(--accent-gold-ink);
  line-height: 1.6;
  margin: 0;
}

.board-panel :deep(.board-score) {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--surface-paper-border);
  background: var(--surface-paper-elevated);
  box-shadow: var(--shadow-sm);
}

.board-panel :deep(.board-score strong) {
  display: block;
  font-size: var(--text-sm);
  font-weight: 500;
}

.board-panel :deep(.board-score span) {
  display: block;
  font-size: var(--text-xs);
  color: var(--ink-muted);
  margin-top: 4px;
}

.board-panel :deep(.board-short-rule) {
  color: var(--ink-subtle);
  font-size: var(--text-xs);
  line-height: 1.75;
  margin: 0;
}

.board-utilities {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: auto;
}

.board-utilities :deep(.host-tools) {
  margin-left: auto;
}

.board-utilities :deep(.host-tools-menu) {
  top: auto;
  bottom: calc(100% + 7px);
}

:global(.board-dialog) {
  overflow: hidden;
}

:global(.board-dialog > p) {
  font-size: var(--text-xs);
  color: var(--ink-muted);
  line-height: 1.8;
}

:global(.board-dialog .board-dialog-actions) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
}

:global(.board-dialog .board-dialog-actions .button) {
  flex: 1;
  min-height: 38px;
  font-size: var(--text-xs);
  padding: 7px 10px;
}

:global(.board-dialog .board-invite-row) {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 14px 0;
}

:global(.board-dialog .board-invite-row .button) {
  min-height: 36px;
  font-size: var(--text-xs);
  flex: none;
}

:global(.board-dialog .board-invite-row > a) {
  min-width: 0;
  font-size: var(--text-xs);
  overflow-wrap: anywhere;
  color: var(--ink-secondary);
}

:global(.board-dialog .board-history) {
  list-style: none;
  margin: 0 0 12px;
  padding: 0;
}

:global(.board-dialog .board-history li) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 8px 4px;
  border-bottom: 1px solid var(--surface-paper-border);
  font-size: var(--text-xs);
}

:global(.board-dialog .board-history li > span),
:global(.board-dialog .board-history li small) {
  color: var(--ink-muted);
  font-size: var(--text-xs);
}

:global(.board-dialog .board-history li > strong) {
  font-weight: 500;
}

:global(.board-dialog .board-history-pager) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  font-size: var(--text-xs);
  color: var(--ink-muted);
  margin-top: 12px;
}

@media (orientation: landscape) and (max-height: 550px) {
  .board-shell {
    padding: 4px max(12px, env(safe-area-inset-right)) 5px max(12px, env(safe-area-inset-left));
    gap: 4px;
  }

  .board-header {
    min-height: 32px;
    padding-bottom: 3px;
  }

  .board-brand > strong {
    font-size: var(--text-lg);
  }

  .board-brand :deep(.brand-mark) {
    width: 23px;
    height: 23px;
  }

  .board-header :deep(.tool-button) {
    min-height: 28px;
    padding: 4px 7px;
  }

  .board-header :deep(.tool-button > span) {
    font-size: var(--text-compact);
  }

  .board-layout {
    grid-template-columns: minmax(0, 1fr) minmax(270px, 0.85fr);
    column-gap: 18px;
    row-gap: 4px;
    padding-top: 2px;
  }

  .board-meta {
    padding-bottom: 3px;
  }

  .board-meta :deep(.board-meta-row),
  .board-meta-row,
  .board-meta :deep(.board-last-banner),
  .board-last-banner {
    font-size: var(--text-compact);
  }

  .board-intro :deep(.eyebrow) {
    margin-bottom: 4px;
    font-size: var(--text-compact);
  }

  .board-intro :deep(h1) {
    font-size: 21px;
    margin-bottom: 4px;
  }

  .board-intro :deep(p[role='status']) {
    font-size: var(--text-compact);
    min-height: 26px;
  }

  .board-panel {
    gap: 7px;
    padding-bottom: 2px;
  }

  .board-roster :deep(article) {
    padding: 7px;
    border-radius: var(--radius-sm);
  }

  .board-roster :deep(strong),
  .board-roster :deep(.seat-status) {
    font-size: var(--text-compact);
  }

  .board-roster :deep(.seat-status) {
    margin-top: 2px;
  }

  .board-actions :deep(.button) {
    min-height: 32px;
    font-size: var(--text-compact);
    padding: 5px 9px;
  }

  .board-panel :deep(.board-last) {
    gap: 3px;
    padding: 7px 10px;
    font-size: var(--text-compact);
  }

  .board-panel :deep(.board-short-rule) {
    font-size: var(--text-compact);
  }

  .board-utilities :deep(.tool-button) {
    min-height: 28px;
    padding: 5px 8px;
    font-size: var(--text-compact);
  }

  :global(.board-dialog.tools-dialog) {
    padding: 14px 18px;
  }

  :global(.board-dialog .tools-dialog-heading) {
    margin-bottom: 6px;
  }

  :global(.board-dialog .board-history li) {
    padding: 5px;
    font-size: var(--text-compact);
  }

  :global(.board-dialog .board-history-pager) {
    margin-top: 7px;
  }
}

@media (max-height: 340px) and (orientation: landscape) {
  .board-intro :deep(.eyebrow),
  .board-panel :deep(.board-short-rule) {
    display: none;
  }

  .board-intro :deep(h1) {
    font-size: var(--text-lg);
  }

  .board-panel {
    gap: 5px;
  }

  .board-panel :deep(.board-last) {
    padding: 4px 8px;
  }

  .board-roster :deep(article) {
    padding: 5px;
  }
}

@media (orientation: portrait) {
  .board-shell {
    gap: 9px;
  }

  .board-header {
    min-height: 36px;
    gap: 8px;
  }

  .board-brand {
    gap: 8px;
  }

  .board-brand > strong {
    font-size: 20px;
  }

  .board-header-tools {
    gap: 7px;
  }

  .board-layout {
    display: flex;
    flex-direction: column;
    gap: 9px;
    max-width: 820px;
    padding-top: 0;
  }

  .board-intro {
    order: 0;
    flex: none;
  }

  .board-intro :deep(.eyebrow) {
    display: none;
  }

  .board-intro :deep(h1) {
    font-size: clamp(22px, 3vw, 30px);
    margin: 0 0 4px;
  }

  .board-intro :deep(p[role='status']) {
    font-size: var(--text-xs);
    min-height: 0;
    line-height: 1.6;
  }

  .board-column {
    order: 1;
    flex: 1 1 auto;
    min-height: 0;
    justify-content: center;
  }

  .board-frame {
    flex: 0 1 auto;
    min-height: 0;
    max-height: 100%;
    grid-template-rows: minmax(0, 1fr);
  }

  .board-meta {
    padding-bottom: 4px;
  }

  .board-meta :deep(.board-meta-row),
  .board-meta-row {
    padding: 0 6px;
  }

  .board-panel {
    order: 2;
    flex: none;
    padding: 2px 0 4px;
    gap: 10px;
  }

  .board-roster :deep(article) {
    padding: 8px 10px;
  }

  .board-roster :deep(.seat-status) {
    margin-top: 2px;
  }

  .board-actions :deep(.button) {
    min-height: 40px;
  }

  .board-panel :deep(.board-last) {
    flex-direction: row;
    align-items: baseline;
    flex-wrap: wrap;
    row-gap: 2px;
    gap: 10px;
    border: 0;
    background: transparent;
    box-shadow: none;
    padding: 2px;
  }

  .board-utilities {
    margin: 0;
    padding-top: 5px;
    border-top: 1px solid var(--surface-paper-border);
  }

  .board-panel :deep(.board-short-rule) {
    display: none;
  }
}

@media (orientation: portrait) and (max-width: 600px) {
  .board-shell {
    padding-left: max(10px, env(safe-area-inset-left));
    padding-right: max(10px, env(safe-area-inset-right));
    gap: 6px;
  }

  .board-layout,
  .board-panel {
    gap: 9px;
  }

  .board-brand > strong {
    font-size: 17px;
  }

  .board-brand :deep(.brand-mark) {
    width: 25px;
    height: 25px;
  }

  .board-room-code {
    font-size: var(--text-compact);
    letter-spacing: 0;
  }

  .board-header :deep(.tool-button) {
    min-height: 30px;
    padding: 5px 7px;
    font-size: var(--text-compact);
  }

  .board-header :deep(.tools-trigger) {
    width: 31px;
    height: 31px;
  }

  .board-intro :deep(h1) {
    font-size: 22px;
  }

  .board-roster :deep(article) {
    padding: 7px 9px;
  }

  .board-roster :deep(strong),
  .board-roster :deep(.seat-status) {
    font-size: var(--text-compact);
  }

  .board-actions :deep(.button) {
    min-height: 40px;
    font-size: var(--text-xs);
  }

  .board-utilities :deep(.tool-button) {
    min-height: 31px;
    font-size: var(--text-compact);
  }
}

@media (orientation: portrait) and (max-height: 740px) {
  .board-shell {
    padding-block: 5px;
    gap: 4px;
  }

  .board-layout,
  .board-panel {
    gap: 5px;
  }

  .board-header {
    min-height: 32px;
  }

  .board-intro :deep(h1) {
    font-size: 20px;
    margin-bottom: 2px;
  }

  .board-intro :deep(p[role='status']) {
    font-size: var(--text-compact);
  }

  .board-meta :deep(.board-meta-row),
  .board-meta-row,
  .board-meta :deep(.board-last-banner),
  .board-last-banner {
    font-size: var(--text-compact);
  }

  .board-roster :deep(article) {
    padding: 5px 8px;
  }

  .board-actions :deep(.button) {
    min-height: 36px;
  }

  .board-panel :deep(.board-last) {
    padding: 1px 2px;
    font-size: var(--text-compact);
  }

  .board-panel :deep(.board-score) {
    padding: 5px 7px;
  }

  .board-panel :deep(.board-score strong),
  .board-panel :deep(.board-score span) {
    font-size: var(--text-compact);
  }

  .board-utilities {
    padding-top: 3px;
  }

  .board-utilities :deep(.tool-button) {
    min-height: 28px;
  }
}

@media (orientation: portrait) and (max-width: 360px) {
  .board-room-code {
    display: none;
  }
}
</style>
