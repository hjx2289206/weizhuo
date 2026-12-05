<script setup lang="ts">
import CardTableBoard from '../components/CardTableBoard.vue'
import CardTableFrame from '../components/CardTableFrame.vue'
import ReadyTable from '../components/ReadyTable.vue'
import GameTools from '../components/GameTools.vue'
import { inject } from 'vue'
import { GAME_TOOLS } from '../gameTools'
import AppIcon from '../components/AppIcon.vue'
import { computed, ref, watch } from 'vue'
import type { TablePlay } from '../../shared/protocol'
import type { GameController } from '../useGame'
import AutoPlayControl from '../components/AutoPlayControl.vue'
import PlayActions from '../components/PlayActions.vue'
import CounterFloat from '../components/CounterFloat.vue'
import FanHand from '../components/FanHand.vue'
import HandSortControl from '../components/HandSortControl.vue'
import HostTools from '../components/HostTools.vue'
import QuickPhraseControl from '../components/QuickPhraseControl.vue'
import SoundToggle from '../components/SoundToggle.vue'
import SeatRequestPanel from '../components/SeatRequestPanel.vue'
import { useDealAnimation } from '../useDealAnimation'
import { useHandMotion } from '../useHandMotion'
import { useGameScreen } from '../siteScreen'
import { useHandSort } from '../useHandSort'
import { useDoudizhuView } from './useDoudizhuView'

const props = defineProps<{ game: GameController }>()
const tools = inject(GAME_TOOLS)
function showResult(): void { if (tools) tools.resultOpen.value = true }
const { state, connected, busy, selected } = props.game
const stageEl = ref<HTMLElement | null>(null)
const dealMotion = useDealAnimation(state)
useHandMotion(state, stageEl, dealMotion, false)
const view = useDoudizhuView(props.game)
const {
  ddz,
  phase,
  phaseText,
  winnerText,
  seats,
  mySeat,
  myHand,
  isMyTurn,
  myRole,
  myScore,
  playEnabled,
  canPlay,
  canPass,
  canStart,
  canBid,
  turnText,
  bidStatusText,
  roleLabel,
  trickPlayFor,
  fmtScore,
  run,
  playFromGesture,
  seatMarker,
  seatFlags,
  automation,
  canHostBots,
  canAddBot,
  canRemoveBot,
  addBot,
  removeBot,
  autoPlayEnabled,
} = view

const joined = computed(() => state.value?.role === 'player' && state.value.selfSeat != null)

function sayPhrase(phraseId: string): void {
  view.run(() => props.game.sayPhrase(phraseId))
}

function transferHost(nextSeatId: number): void {
  view.run(() => props.game.transferHost(nextSeatId))
}

function removeOfflineSeats(): void {
  view.run(() => props.game.removeOfflineSeats())
}

function dissolveRoom(): void {
  view.run(() => props.game.dissolveRoom())
}
const isHost = computed(() => state.value?.isHost === true)
/** Local-only ordering: this game has no server-side hand order to preserve. */
const handSort = useHandSort({ game: () => 'doudizhu', hand: () => myHand.value })
const pendingRequests = computed(() => state.value?.seatRequests ?? [])
const plays = computed<TablePlay[]>(() => state.value?.tablePlays ?? [])

/* ---------------------------------------------------- 记牌器 + public bottom */
const counterOpen = ref(false)
/** Landlord decided: the bottom has an owner, so it is public and counting is meaningful. */
const landlordSettled = computed(
  () => (phase.value === 'playing' || phase.value === 'finished') && ddz.value?.landlord != null,
)

/** Caption over the private hand was removed: the phone keeps only a small self avatar. */
const selfName = computed(() => mySeat.value?.name?.trim() || '我')
const selfInitial = computed(() => selfName.value.slice(0, 1))

/* ---------------------------------------------------------- screen / gate */
// Fullscreen and orientation lock are gesture-gated, so the phone asks for them
// on the 准备 tap and afterwards shows an honest gate instead of pretending.
const phoneScreen = useGameScreen()
const {
  supported: screenSupported,
  active: screenActive,
  landscape: screenLandscape,
  busy: screenBusy,
  limited: screenLimited,
  dismissed: screenDismissed,
  note: screenNote,
} = phoneScreen

/** The gate matters while the hand is actually being played. */
const phoneInGame = computed(() => phase.value === 'bidding' || phase.value === 'playing')
/** Landscape with the screen actually granted, or an explicit landscape fallback. */
const phoneScreenSettled = computed(() => screenLandscape.value && (screenActive.value || screenDismissed.value))
const showPhoneGate = computed(() => joined.value && phoneInGame.value && !phoneScreenSettled.value)
const phoneGateCanRetry = computed(() => screenSupported.value)
/** The browser fallback is only offered once the phone is really landscape. */
const phoneGateCanContinue = computed(() => screenLandscape.value && screenLimited.value)

watch([phase, joined], () => {
  phoneScreen.refresh()
})

/** 准备: ask for the game screen first, then send the ready command. */
function onReady(): void {
  phoneScreen.enter()
  run(props.game.ready)
}

function decide(requestId: string, approve: boolean): void {
  run(() => props.game.decideSeatRequest(requestId, approve))
}

function leave(): void {
  props.game.leaveRoom()
}

const bidValues = [0, 1, 2, 3]
</script>

<template>
  <CardTableFrame :game="props.game" title="斗地主" :phase="phase" @leave="leave">
    <template #info>
      <span class="phone-own-identity">
        <span
          class="phone-player-avatar is-self"
          :class="{ 'is-landlord': myRole === '地主' }"
          :title="selfName"
          :aria-label="myRole === '地主' ? `${selfName} · 地主` : selfName"
        >{{ selfInitial }}<AppIcon v-if="myRole === '地主'" class="landlord-mark" name="crown" /></span>
      </span>
    </template>
    <template #tools>
      <AutoPlayControl :view="view" :busy="busy" :connected="connected" />
      <QuickPhraseControl :busy="busy" :connected="connected" @say="sayPhrase" />
      <HostTools
        v-if="isHost"
        :seats="seats"
        room-mode="phone"
        :self-seat="state?.selfSeat ?? null"
        :phase="phase"
        :busy="busy"
        :can-clear-empty="false"
        @transfer="transferHost"
        @remove-offline="removeOfflineSeats"
        @dissolve="dissolveRoom"
      />
    </template>
    <template #more>
      <button
        class="counter-toggle table-more-row" aria-label="记牌器"
        type="button"
        data-closes-menu
        :aria-pressed="counterOpen"
        :disabled="!landlordSettled"
        :title="landlordSettled ? '打开记牌器' : '确定地主后可记牌'"
        @click="counterOpen = !counterOpen"
      ><AppIcon name="counter" /><span>记牌器</span><small v-if="!landlordSettled">定地主后可用</small></button>
      <SoundToggle class="table-more-row" label />
      <GameTools class="table-more-row" :game="props.game" label="设置与规则" />
    </template>

    <ReadyTable v-if="phase === 'lobby'" :game="props.game" :view="view" bot-engine="DouZero" @ready="onReady" />

    <template v-else>
      <CardTableBoard :state="state" :deal="dealMotion" :self-hint="phase === 'finished' ? winnerText : turnText" />

      <div v-if="phase === 'bidding'" class="phone-table-actions">
        <span class="selection-count">{{ bidStatusText }}</span>
        <div class="bid-controls">
          <button
            v-for="value in bidValues"
            :key="value"
            class="button small"
            type="button"
            :disabled="!canBid(value)"
            @click="run(() => props.game.bid(value))"
          >{{ value === 0 ? '不叫' : `${value} 分` }}</button>
        </div>
      </div>

      <div v-else-if="phase === 'playing' && autoPlayEnabled" class="phone-table-actions table-autoplay-note" role="status">托管中，机器人替你出牌；点右上角「取消托管」接回</div>

      <PlayActions
        v-else-if="phase === 'playing'"
        class="phone-table-actions"
        :selected-count="selected.length"
        :can-play="canPlay"
        :can-pass="canPass"
        :can-hint="playEnabled"
        @play="playFromGesture"
        @pass="run(props.game.pass)"
        @hint="props.game.nextHint"
        @clear="props.game.clearSelection()"
      ><span class="selection-feedback" :class="{ 'is-invalid': selected.length > 0 && !view.selectionValid.value }" role="status">{{ view.selectionStatus.value }}</span></PlayActions>

      <div v-else class="result-reopen"><button class="review-button" type="button" @click="showResult"><AppIcon name="trophy" />查看本局结算</button></div>

      <div ref="stageEl" class="phone-own-hand">
        <HandSortControl
          v-if="myHand.length > 0"
          :mode="handSort.mode.value"
          @cycle="handSort.cycle"
        />
        <FanHand
          :cards="handSort.displayHand.value"
          :selected="selected"
          :toggle-card="props.game.toggleCard"
          :play="playFromGesture"
          :enabled="playEnabled"
        />
      </div>
    </template>

    <SeatRequestPanel v-if="isHost && pendingRequests.length" :requests="pendingRequests" :busy="busy" @decide="decide" />

    <CounterFloat
      v-if="counterOpen"
      :hand="handSort.displayHand.value"
      :plays="plays"
      :ready="landlordSettled"
      @close="counterOpen = false"
    />

    <!-- Honest fullscreen/orientation gate: only real APIs, never a fake lock. -->
    <div v-if="showPhoneGate" class="phone-screen-gate" role="dialog" aria-label="横屏牌局">
      <div class="phone-screen-panel">
        <AppIcon class="phone-rotate-icon" name="rotate" />
        <h2>横屏牌局</h2>
        <p class="phone-screen-hint">{{ screenNote }}</p>
        <button
          v-if="phoneGateCanRetry"
          class="button primary"
          type="button"
          :disabled="screenBusy"
          @click="phoneScreen.enter"
        >点击进入横屏牌局</button>
        <button v-if="phoneGateCanContinue" class="text-link" type="button" @click="phoneScreen.dismiss">
          继续浏览器横屏
        </button>
        <button class="gate-leave" type="button" @click="leave" aria-label="返回大厅"><AppIcon name="home" /><span>返回大厅</span></button>
      </div>
    </div>
  </CardTableFrame>
</template>
