<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId } from 'vue'
import { GAME_DEFINITIONS } from '../../shared/gameCatalog'
import { KIND_LABELS, type TablePlay } from '../../shared/protocol'
import { replayCardCounts, type CardReplaySnapshot } from '../cardReplay'
import { bottomCardText } from '../screens/cardText'
import { keepReplaySelectionVisible, useReplayPlayer } from '../useReplayPlayer'
import AppIcon from './AppIcon.vue'
import PlayingCard from './PlayingCard.vue'
import ReplayStage from './ReplayStage.vue'
import ReplayTimeline from './ReplayTimeline.vue'

const props = defineProps<{ snapshot: CardReplaySnapshot }>()
const emit = defineEmits<{ close: [] }>()
const plays = computed(() => props.snapshot.tablePlays)
const frames = computed(() => replayCardCounts(props.snapshot.seats, plays.value))
const { step, speed, playing, seek, toggle } = useReplayPlayer(computed(() => plays.value.length))
const history = ref<HTMLElement | null>(null)
const historyOpen = ref(false)
const historyTrigger = ref<HTMLButtonElement | null>(null)
const historyClose = ref<HTMLButtonElement | null>(null)
const historyId = useId()
keepReplaySelectionVisible(history, computed(() => Math.max(0, step.value - 1)))
onMounted(() => seek(1))
const current = computed(() => plays.value[step.value - 1])

const seats = computed(() => {
  const snapshot = props.snapshot
  const seatCount = snapshot.seats.length
  const self = snapshot.selfSeat ?? 0
  const positions = seatCount === 4 ? ['near', 'right', 'far', 'left'] : ['near', 'right', 'left']
  return snapshot.seats.map(seat => ({
    id: seat.id,
    name: seat.name || `${seat.id + 1} 号座`,
    count: frames.value[step.value]?.get(seat.id) ?? seat.count,
    position: positions[(seat.id - self + seatCount) % seatCount],
    role: snapshot.game === 'doudizhu' ? seat.id === snapshot.landlord ? '地主' : '农民' : `${seat.id + 1} 号座`,
    self: seat.id === snapshot.selfSeat,
  }))
})
const actor = computed(() => seats.value.find(seat => seat.id === current.value?.seatId))
function name(id: number) {
  return seats.value.find(seat => seat.id === id)?.name ?? `${id + 1} 号座`
}
function cardText(play: TablePlay) {
  return play.cards.map(card => bottomCardText(card).text).join(' ')
}
function playType(play: TablePlay) {
  return play.claim?.label ?? KIND_LABELS[play.kind] ?? `${play.cards.length} 张牌`
}

async function toggleHistory(open = !historyOpen.value) {
  historyOpen.value = open
  await nextTick()
  if (open) historyClose.value?.focus()
  else historyTrigger.value?.focus()
}

function selectPlay(index: number) {
  seek(index + 1)
  void toggleHistory(false)
}
</script>

<template>
  <ReplayStage :title="GAME_DEFINITIONS[snapshot.game].name" subtitle="公开出牌回放" @close="emit('close')">
    <template #tools>
      <button ref="historyTrigger" class="replay-stage-button" type="button" :aria-controls="historyId"
        :aria-expanded="historyOpen" @click="toggleHistory()"><AppIcon name="history" />出牌记录</button>
    </template>

    <section class="card-replay-board" :class="{ 'card-replay-board--three': seats.length === 3 }" aria-label="虚拟牌桌">
      <div class="card-replay-felt" aria-hidden="true"></div>
      <ul class="card-replay-seats" aria-label="各座剩余牌数">
        <li v-for="seat in seats" :key="seat.id" :data-seat="seat.id" :data-position="seat.position"
          :class="{ 'is-actor': actor?.id === seat.id }"
          :aria-label="`${seat.name}，${seat.role}，剩余 ${seat.count} 张${seat.self ? '，我' : ''}`"
          :aria-current="actor?.id === seat.id ? 'true' : undefined">
          <div class="card-replay-avatar" aria-hidden="true">{{ Array.from(seat.name)[0] }}</div>
          <div class="card-replay-person">
            <strong :title="seat.name">{{ seat.name }}</strong>
            <small>{{ seat.role }}<template v-if="seat.self"> · 我</template></small>
          </div>
          <div class="card-replay-count"><strong>{{ seat.count }}</strong><span>张</span></div>
        </li>
      </ul>
      <div class="card-replay-play" :data-step="step">
        <template v-if="current">
          <div class="card-replay-action">
            <span>{{ actor?.name }}</span><h3>{{ playType(current) }}</h3><small v-if="step === plays.length">最后一手</small>
          </div>
          <div :key="current.id" class="card-replay-faces" :data-from="actor?.position" role="group" :aria-label="cardText(current)">
            <PlayingCard v-for="card in current.cards" :key="card.id" :card="card" />
          </div>
        </template>
        <div v-else class="card-replay-start">
          <AppIcon name="cards" /><h3>出牌前</h3><p>点击播放，或拖动时间轴选一手。</p>
        </div>
      </div>
    </section>

    <aside v-if="historyOpen" :id="historyId" class="card-replay-history" aria-label="出牌记录">
      <header>
        <h3>出牌记录</h3>
        <button ref="historyClose" class="replay-stage-button" type="button" aria-label="关闭出牌记录" @click="toggleHistory(false)"><AppIcon name="close" /></button>
      </header>
      <ol ref="history" aria-label="公开出牌记录">
        <li v-for="(play, index) in plays" :key="play.id">
          <button type="button" :aria-current="step === index + 1" @click="selectPlay(index)">
            <span>{{ index + 1 }}</span>
            <div><strong>{{ name(play.seatId) }} · {{ playType(play) }}</strong><small>{{ cardText(play) }}</small></div>
          </button>
        </li>
      </ol>
    </aside>

    <template #transport>
      <ReplayTimeline :step="step" :total="plays.length" :speed="speed" :playing="playing" unit="手"
        @seek="seek" @toggle="toggle" @speed="speed = $event" />
    </template>
  </ReplayStage>
</template>

<style scoped>
.card-replay-board {
  --card-size: clamp(60px, 11dvh, 108px);
  position: relative;
  isolation: isolate;
  display: grid;
  grid-template-columns: minmax(124px, 1fr) minmax(0, 3fr) minmax(124px, 1fr);
  grid-template-rows: auto minmax(0, 1fr) auto;
  grid-template-areas: "left far right" "left play right" ". near .";
  gap: 9px 12px;
  max-width: 1420px;
  height: 100%;
  margin-inline: auto;
  padding: clamp(12px, 3dvh, 34px) max(20px, env(safe-area-inset-right)) clamp(12px, 3dvh, 34px) max(20px, env(safe-area-inset-left));
}
.card-replay-felt {
  position: absolute;
  z-index: -1;
  inset: 7% 6%;
  border: clamp(7px, 1.4vw, 16px) solid #49392c;
  border-radius: 34% / 43%;
  background:
    radial-gradient(ellipse at 50% 40%, #ffffff12, transparent 76%),
    repeating-linear-gradient(135deg, #fff2 0 1px, transparent 1px 4px),
    #26563e;
  background-blend-mode: screen, soft-light, normal;
  box-shadow: inset 0 0 0 2px #d0aa6859, inset 0 0 52px #08190ed4,
    0 0 0 1px #8d7351, 0 16px 32px #06130c75;
}
.card-replay-felt::after {
  content: "";
  position: absolute;
  inset: 10% 6%;
  border: 1px solid #d3b88365;
  border-radius: inherit;
}
.card-replay-seats { display: contents; }
.card-replay-seats li {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  align-self: center;
  gap: 9px;
  width: min(100%, 202px);
  min-width: 0;
  padding: 8px 11px 8px 8px;
  border: 1px solid #bdc9a261;
  border-radius: 15px;
  background: #11261ef5;
  box-shadow: 0 4px 17px #0a1c1354;
}
.card-replay-seats li[data-position="left"] { grid-area: left; justify-self: start; }
.card-replay-seats li[data-position="right"] { grid-area: right; justify-self: end; }
.card-replay-seats li[data-position="far"] { grid-area: far; justify-self: center; }
.card-replay-seats li[data-position="near"] { grid-area: near; justify-self: center; }
.card-replay-seats li.is-actor {
  border-color: var(--replay-accent);
  background: #233823;
  box-shadow: 0 0 0 2px #f5d59130, 0 5px 18px #0a1c13a5;
}
.card-replay-avatar {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border: 1px solid #ccd2ae85;
  border-radius: 50%;
  background: #304d3b;
  font-size: 17px;
  font-weight: 650;
}
.is-actor .card-replay-avatar { border-color: var(--replay-accent); background: var(--replay-accent); color: #263221; }
.card-replay-person { display: grid; min-width: 0; gap: 2px; line-height: 1.2; }
.card-replay-person strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: clamp(13px, 1.8vw, 17px); }
.card-replay-person small, .card-replay-count span { color: var(--replay-muted); font-size: 11px; }
.card-replay-count { display: flex; align-items: baseline; gap: 3px; line-height: 1; }
.card-replay-count strong { color: var(--replay-accent); font-size: clamp(19px, 2.4vw, 29px); font-variant-numeric: tabular-nums; }
.card-replay-play {
  grid-area: play;
  display: grid;
  align-content: center;
  gap: clamp(5px, 2dvh, 19px);
  min-width: 0;
  min-height: 0;
  text-align: center;
}
.card-replay-action { display: flex; align-items: baseline; justify-content: center; flex-wrap: wrap; gap: 4px 10px; }
.card-replay-action h3, .card-replay-start h3 { margin: 0; color: var(--replay-accent); font-size: clamp(20px, 3.5vw, 33px); line-height: 1.12; }
.card-replay-action span { max-width: 50%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: clamp(15px, 2.3vw, 22px); }
.card-replay-action small { color: var(--replay-muted); font-size: 12px; }
.card-replay-start { color: var(--replay-muted); padding-inline: 10px; }
.card-replay-start .app-icon { width: 44px; height: 44px; margin: 0 auto 10px; color: var(--replay-accent); }
.card-replay-start p { margin: 6px 0 0; font-size: 14px; }
.card-replay-faces {
  display: flex;
  align-items: center;
  justify-content: safe center;
  overflow: auto hidden;
  min-height: calc(var(--card-size) * 1.44 + 15px);
  padding: 5px 7px 10px;
  scrollbar-width: thin;
}
.card-replay-faces .playing-card {
  width: var(--card-size);
  height: auto;
  flex: none;
  filter: drop-shadow(-1px 3px 2px #10201650);
  animation: card-replay-enter .24s cubic-bezier(.2,.75,.45,1) both;
}
.card-replay-faces .playing-card + .playing-card { margin-left: calc(var(--card-size) * -.45); }
.card-replay-faces[data-from="left"] { --card-entry-x: -23px; }
.card-replay-faces[data-from="right"] { --card-entry-x: 23px; }
.card-replay-faces[data-from="far"] { --card-entry-y: -14px; }
.card-replay-faces[data-from="near"] { --card-entry-y: 14px; }
@keyframes card-replay-enter {
  from { transform: translate(var(--card-entry-x, 0px), var(--card-entry-y, 0px)); opacity: .25; }
}
@media (prefers-reduced-motion: reduce) {
  .card-replay-faces .playing-card { animation: none; }
}
.card-replay-history {
  position: absolute;
  z-index: 2;
  inset: 0 0 0 auto;
  width: min(100%, 375px);
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  min-height: 0;
  padding-right: env(safe-area-inset-right);
  border-left: 1px solid var(--replay-edge);
  background: #162a21;
  box-shadow: -15px 0 32px #081a1359;
}
.card-replay-history header { display: flex; justify-content: space-between; align-items: center; padding: 8px 14px; border-bottom: 1px solid var(--replay-edge); }
.card-replay-history h3 { margin: 0; font-size: 17px; }
.card-replay-history ol { overflow-y: auto; padding: 0; margin: 0; list-style: none; overscroll-behavior: contain; }
.card-replay-history li button {
  display: grid;
  grid-template-columns: minmax(24px, auto) minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 9px 14px;
  border: 0;
  border-bottom: 1px solid var(--replay-edge);
  background: transparent;
  color: var(--replay-ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.card-replay-history li button[aria-current="true"] { background: #dbc49028; border-inline-start: 3px solid var(--replay-accent); padding-inline-start: 11px; }
.card-replay-history li button:focus-visible { outline-offset: -2px; }
.card-replay-history li button div { display: grid; gap: 2px; overflow-wrap: anywhere; }
.card-replay-history li button > span, .card-replay-history small { color: var(--replay-muted); }
@media (max-width: 720px), (max-height: 490px) {
  .card-replay-board { grid-template-columns: minmax(90px, 1fr) minmax(0, 3fr) minmax(90px, 1fr); padding-block: 7px; }
  .card-replay-seats li { padding: 5px 7px; gap: 6px; border-radius: 10px; }
  .card-replay-avatar { display: none; }
  .card-replay-seats li { grid-template-columns: minmax(0, 1fr) auto; }
  .card-replay-count span { font-size: 10px; }
}
@media (orientation: portrait) and (max-width: 720px) {
  .card-replay-board {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    grid-template-areas: "left far right" "play play play" ". near .";
    gap: 6px;
    padding: max(22px, 5dvh) max(12px, env(safe-area-inset-right)) max(22px, 5dvh) max(12px, env(safe-area-inset-left));
  }
  .card-replay-board--three {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-template-areas: "left right" "play play" "near near";
  }
  .card-replay-board--three li[data-position] { justify-self: center; max-width: 145px; }
  .card-replay-felt { inset: 8% 4%; border-radius: 42% / 26%; }
  .card-replay-seats li { max-width: 140px; }
  .card-replay-action { padding-inline: 10px; }
}
@media (orientation: landscape) and (max-height: 490px) {
  .card-replay-board { --card-size: clamp(35px, 14dvh, 66px); gap: 3px 8px; padding-inline: max(12px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-left)); }
  .card-replay-felt { inset: 3% 8%; }
  .card-replay-action h3, .card-replay-start h3 { font-size: 19px; }
  .card-replay-action span { font-size: 15px; }
  .card-replay-play { gap: 2px; }
  .card-replay-faces { padding-block: 2px 4px; min-height: calc(var(--card-size) * 1.44 + 6px); }
}
</style>
