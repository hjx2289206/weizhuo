<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue';
import { isBoardGame, isStoneGame } from '../shared/gameCatalog';
import HomeScreen from './screens/HomeScreen.vue';
import { useGame } from './useGame';
import { provideGameTools } from './gameTools';
import { provideSiteScreen } from './siteScreen';
import SiteEntry from './components/SiteEntry.vue';
import ResultDialog from './components/ResultDialog.vue';
import AppIcon from './components/AppIcon.vue';
import { teachingVisible } from './tutorials/visibility';

const GuandanPhoneScreen = defineAsyncComponent(() => import('./screens/GuandanPhoneScreen.vue'));
const XiangqiScreen = defineAsyncComponent(() => import('./screens/XiangqiScreen.vue'));
const ChessScreen = defineAsyncComponent(() => import('./screens/ChessScreen.vue'));
const ReversiScreen = defineAsyncComponent(() => import('./screens/ReversiScreen.vue'));
const StoneScreen = defineAsyncComponent(() => import('./screens/StoneScreen.vue'));
const JunqiScreen = defineAsyncComponent(() => import('./screens/JunqiScreen.vue'));
const HandScreen = defineAsyncComponent(() => import('./screens/HandScreen.vue'));
const RoomInviteScreen = defineAsyncComponent(() => import('./screens/RoomInviteScreen.vue'));
const PhoneTableScreen = defineAsyncComponent(() => import('./screens/PhoneTableScreen.vue'));
const TabletScreen = defineAsyncComponent(() => import('./screens/TabletScreen.vue'));
const SpectatorScreen = defineAsyncComponent(() => import('./screens/SpectatorScreen.vue'));

/**
 * One controller, one screen at a time. The controller owns identity, transport and
 * persistence; each screen renders one board and sends commands back through the same
 * frozen interface, so nothing here has to know how a room is opened or resumed.
 *
 * A phone room picks its board from the live server-confirmed kind, never from a guess: the
 * Doudizhu board is the fallback for a confirmed Doudizhu room only, and while the kind is still
 * unknown the tab stays neutral instead of dressing one game up as the other.
 */
const game = useGame();
const tools = provideGameTools(game);
const portraitBoard = computed(
  () => game.gameKind.value !== null && isBoardGame(game.gameKind.value),
);
const { state, mode, gameKind, connected, busy, error, clearError, leaveRoom } = game;
const orientation = computed(() => {
  const round = state.value;
  if (!round) return null;
  if (portraitBoard.value) return 'portrait';
  if (
    mode.value === 'table' ||
    mode.value === 'spectator' ||
    round.phase === 'bidding' ||
    round.phase === 'tribute' ||
    round.phase === 'playing'
  )
    return 'landscape';
  return null;
});
const siteScreen = provideSiteScreen(orientation);
const showSiteEntry = computed(
  () =>
    state.value &&
    (mode.value === 'spectator' ||
      mode.value === 'table' ||
      (portraitBoard.value && gameKind.value !== 'junqi')),
);
const boardAnimating = ref(false);

const activeScreen = computed(() => {
  const currentMode = mode.value;
  const kind = gameKind.value;
  if (currentMode === 'spectator') return { component: SpectatorScreen, isBoard: false };
  if (currentMode === 'hand' && !state.value)
    return { component: RoomInviteScreen, isBoard: false };
  if (currentMode !== 'home' && kind === 'junqi') return { component: JunqiScreen, isBoard: true };
  if (currentMode !== 'home' && kind === 'xiangqi')
    return { component: XiangqiScreen, isBoard: true };
  if (currentMode !== 'home' && kind === 'chess') return { component: ChessScreen, isBoard: true };
  if (currentMode !== 'home' && kind === 'reversi')
    return { component: ReversiScreen, isBoard: true };
  if (currentMode !== 'home' && kind !== null && isStoneGame(kind))
    return { component: StoneScreen, isBoard: true };
  if (currentMode === 'table') return { component: TabletScreen, isBoard: false };
  if (currentMode === 'home') return { component: HomeScreen, isBoard: false };
  if (currentMode === 'hand') return { component: HandScreen, isBoard: false };
  if (currentMode === 'phone-table' && kind === 'guandan')
    return { component: GuandanPhoneScreen, isBoard: false };
  if (currentMode === 'phone-table' && kind === 'doudizhu')
    return { component: PhoneTableScreen, isBoard: false };
  if (currentMode === 'phone-table') return null;
  return { component: HomeScreen, isBoard: false };
});

/** Same contract as every screen: a rejected command lands in the shared toast, never silently. */
function leave(): void {
  Promise.resolve(leaveRoom()).catch((reason: unknown) => {
    if (!error.value) error.value = reason instanceof Error ? reason.message : '无法返回大厅';
  });
}
</script>

<template>
  <div class="app-shell">
    <component
      :is="activeScreen.component"
      v-if="activeScreen && activeScreen.isBoard"
      :game="game"
      @animating="boardAnimating = $event"
    />
    <component :is="activeScreen.component" v-else-if="activeScreen" :game="game" />
    <section v-else class="hand-screen">
      <header class="hand-header">
        <span class="connection" :class="{ online: connected }">
          <i class="connection-dot"></i>
          {{ connected ? '已连接' : '连接中' }}
        </span>
      </header>
      <div class="phone-status">
        <p class="muted">正在读取房间信息…</p>
      </div>
      <footer class="phone-footer">
        <button class="button secondary" type="button" :disabled="busy" @click="leave()">
          返回大厅
        </button>
      </footer>
    </section>

    <ResultDialog
      v-if="
        !teachingVisible &&
        tools.resultOpen.value &&
        game.state.value?.phase === 'finished' &&
        !(portraitBoard && boardAnimating)
      "
      :game="game"
      @close="tools.resultOpen.value = false"
    />
    <SiteEntry
      v-if="!teachingVisible && showSiteEntry"
      :strict="mode === 'spectator' || portraitBoard"
      :watching="mode === 'spectator'"
      :orientation="orientation ?? 'landscape'"
      :screen="siteScreen"
    />

    <div
      v-if="mode !== 'home' && !(mode === 'hand' && !state) && !connected"
      class="connection-banner"
      role="status"
    >
      <span>连接已中断，正在自动重连；牌局与身份凭证会保留。</span>
      <button class="tool-button" type="button" @click="game.reconnectNow">
        <AppIcon name="rotate" />
        立即重连
      </button>
    </div>

    <div v-if="error && !(mode === 'hand' && !state)" class="toast" role="alert">
      <span>{{ error }}</span>
      <button class="icon-button" type="button" aria-label="关闭提示" @click="clearError()">
        <AppIcon name="close" />
      </button>
    </div>
  </div>
</template>
