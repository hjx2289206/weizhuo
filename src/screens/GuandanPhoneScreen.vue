<script setup lang="ts">
import CardTableBoard from '../components/CardTableBoard.vue'
import CardTableFrame from '../components/CardTableFrame.vue'
import ReadyTable from '../components/ReadyTable.vue'
import GameTools from '../components/GameTools.vue'
import { inject } from 'vue'
import { GAME_TOOLS } from '../gameTools'
import AppIcon from '../components/AppIcon.vue'
import { computed, ref, watch } from 'vue'
import type { GameController } from '../useGame'
import { useGuandanActions } from '../useGuandanActions'
import AutoPlayControl from '../components/AutoPlayControl.vue'
import CounterFloat from '../components/CounterFloat.vue'
import FanHand from '../components/FanHand.vue'
import GuandanActions from '../components/GuandanActions.vue'
import HandSortControl from '../components/HandSortControl.vue'
import GuandanExchange from '../components/GuandanExchange.vue'
import GuandanExchangeNotice from '../components/GuandanExchangeNotice.vue'
import SoundToggle from '../components/SoundToggle.vue'
import HostTools from '../components/HostTools.vue'
import QuickPhraseControl from '../components/QuickPhraseControl.vue'
import SeatRequestPanel from '../components/SeatRequestPanel.vue'
import { useDealAnimation } from '../useDealAnimation'
import { useHandMotion } from '../useHandMotion'
import { useGameScreen } from '../siteScreen'
import { useHandSort } from '../useHandSort'
import { useGuandanView } from './useGuandanView'

const props = defineProps<{ game: GameController }>()
const tools = inject(GAME_TOOLS)
function showResult(): void { if (tools) tools.resultOpen.value = true }
const { state, connected, busy, selected } = props.game
const stageEl = ref<HTMLElement | null>(null)
const dealMotion = useDealAnimation(state)
useHandMotion(state, stageEl, dealMotion, false)
const view = useGuandanView(props.game)
const actions = useGuandanActions(props.game)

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
const {
  phase,
  phaseText,
  mySeat,
  myHand,
  isMyTurn,
  turnText,
  trickPlayFor,
  isSeatFinished,
  seats,
  privateAction,
  levelText,
  levelsText,
  deckCount,
  playedLevel,
  matchWinner,
  resultText,
  finishLabel,
  relativeSeat,
  canAddBot,
  canRemoveBot,
  addBot,
  removeBot,
  automation,
  autoPlayEnabled,
  seatFlags,
  seatMarker,
  run,
} = view

const isHost = computed(() => state.value?.isHost === true)
const pendingRequests = computed(() => state.value?.seatRequests ?? [])
const joined = computed(() => state.value?.role === 'player' && state.value.selfSeat != null)
/** Local-only ordering; Guandan sorts by the live level before combination grouping. */
const handSort = useHandSort({
  game: () => 'guandan',
  hand: () => myHand.value,
  level: () => playedLevel.value,
})
/** Phone board rows are avatar-first: an initial plus the live remaining count or lobby fact. */
const selfName = computed(() => mySeat.value?.name?.trim() || '我')
const selfInitial = computed(() => selfName.value.slice(0, 1))

const eligibleIds = computed<readonly string[] | null>(() => privateAction.value?.eligibleIds ?? null)

const counterOpen = ref(false)
const counterReady = computed(() => phase.value === 'playing' || phase.value === 'finished')

/* ---------------------------------------------------------- screen / gate */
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

const phoneInGame = computed(() => phase.value === 'playing' || phase.value === 'tribute')
const phoneScreenSettled = computed(() => screenLandscape.value && (screenActive.value || screenDismissed.value))
const showPhoneGate = computed(() => joined.value && phoneInGame.value && !phoneScreenSettled.value)
const phoneGateCanRetry = computed(() => screenSupported.value)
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

function again(): void {
  run(() => props.game.again())
}
</script>

<template>
  <CardTableFrame class="guandan-phone-screen" data-game="guandan" :game="props.game" title="掼蛋" :phase="phase" @leave="leave">
    <template #info>
      <span class="phone-own-identity">
        <span class="phone-player-avatar is-self" :title="selfName" :aria-label="selfName">{{ selfInitial }}</span>
      </span>
      <span class="guandan-level-chip">{{ levelText }}</span>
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
        :disabled="!counterReady"
        :title="counterReady ? '打开记牌器' : '开局后可记牌'"
        @click="counterOpen = !counterOpen"
      ><AppIcon name="counter" /><span>记牌器</span><small v-if="!counterReady">开局后可用</small></button>
      <SoundToggle class="table-more-row" label />
      <GameTools class="table-more-row" :game="props.game" label="设置与规则" />
    </template>

    <ReadyTable
      v-if="phase === 'lobby'"
      :game="props.game"
      :view="view"
      bot-engine="DanLM"
      :note="`4 人两副牌；1+3 号座、2+4 号座各为一队，你在 ${(state?.selfSeat ?? 0) + 1} 号座。`"
      @ready="onReady"
    />
    <template v-else>
      <CardTableBoard :state="state" :deal="dealMotion" :self-hint="phase === 'finished' ? (matchWinner != null ? '整场结束' : '本副结束') : turnText"><GuandanExchangeNotice :view="view" /></CardTableBoard>
      <GuandanExchange compact :game="props.game" :view="view" />
      <div v-if="phase === 'playing' && autoPlayEnabled" class="phone-table-actions table-autoplay-note" role="status">托管中，机器人替你出牌；点右上角「取消托管」接回</div>
      <GuandanActions v-else-if="phase === 'playing'" class="phone-table-actions" :game="props.game" :view="view" :actions="actions" />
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
          :play="actions.playFromGesture"
          :enabled="view.playEnabled.value"
          :level-rank="playedLevel"
          :eligible-ids="eligibleIds"
        />
      </div>
      <div v-if="phase === 'finished'" class="result-reopen"><button class="review-button" type="button" @click="showResult"><AppIcon name="trophy" />查看本副结算</button></div>
    </template>
    <SeatRequestPanel v-if="isHost && pendingRequests.length" :requests="pendingRequests" :busy="busy" @decide="decide" />
    <CounterFloat
      v-if="counterOpen"
      :hand="handSort.displayHand.value"
      :plays="view.plays.value"
      :ready="counterReady"
      :deck-count="deckCount"
      :level-rank="playedLevel"
      @close="counterOpen = false"
    />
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
