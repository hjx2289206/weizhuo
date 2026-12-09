<script setup lang="ts">
import { computed, ref } from 'vue'
import { GAME_DEFINITIONS } from '../../shared/gameCatalog'
import { KIND_LABELS, type TablePlay } from '../../shared/protocol'
import { replayCardCounts, type CardReplaySnapshot } from '../cardReplay'
import { bottomCardText } from '../screens/cardText'
import { keepReplaySelectionVisible, useReplayPlayer } from '../useReplayPlayer'
import DialogShell from './DialogShell.vue'
import PlayingCard from './PlayingCard.vue'
import ReplayTimeline from './ReplayTimeline.vue'

const props = defineProps<{ snapshot: CardReplaySnapshot }>()
const emit = defineEmits<{ close: [] }>()
const plays = computed(() => props.snapshot.tablePlays)
const frames = computed(() => replayCardCounts(props.snapshot.seats, plays.value))
const { step, speed, playing, seek, toggle } = useReplayPlayer(computed(() => plays.value.length))
const history = ref<HTMLElement | null>(null)
keepReplaySelectionVisible(history, computed(() => Math.max(0, step.value - 1)))
const current = computed(() => plays.value[step.value - 1])
const seats = computed(() => props.snapshot.seats.map(seat => ({
  id: seat.id,
  name: seat.name || `${seat.id + 1} 号座`,
  count: frames.value[step.value]?.get(seat.id) ?? seat.count,
  role: props.snapshot.game === 'doudizhu' ? seat.id === props.snapshot.landlord ? '地主' : '农民' : `${seat.id + 1} 号座`,
})))
function name(id: number) {
  return seats.value.find(seat => seat.id === id)?.name ?? `${id + 1} 号座`
}
function cardText(play: TablePlay) {
  return play.cards.map(card => bottomCardText(card).text).join(' ')
}
function playType(play: TablePlay) {
  return play.claim?.label ?? KIND_LABELS[play.kind] ?? `${play.cards.length} 张牌`
}
</script>

<template>
  <DialogShell :title="`${GAME_DEFINITIONS[snapshot.game].name} · 公开出牌回放`" class="card-replay-dialog" @close="emit('close')">
    <p class="card-replay-note">回放本{{ snapshot.game === 'guandan' ? '副' : '局' }}有效出牌及各座剩余张数。</p>
    <div class="card-replay-layout">
      <div class="card-replay-table">
        <ul class="card-replay-seats" aria-label="各座剩余牌数">
          <li v-for="seat in seats" :key="seat.id" :data-seat="seat.id" :class="{ 'is-actor': current?.seatId === seat.id }">
            <small>{{ seat.role }}</small><strong>{{ seat.name }}</strong><span>剩 {{ seat.count }} 张</span>
          </li>
        </ul>
        <div class="card-replay-play" :data-step="step">
          <template v-if="current">
            <p><strong>{{ name(current.seatId) }}</strong> · {{ playType(current) }}<span v-if="step === plays.length"> · 最后一手</span></p>
            <div class="card-replay-faces" role="group" :aria-label="cardText(current)">
              <PlayingCard v-for="card in current.cards" :key="card.id" :card="card" />
            </div>
          </template>
          <p v-else>出牌前 · 选一手查看或播放</p>
        </div>
        <ReplayTimeline :step="step" :total="plays.length" :speed="speed" :playing="playing" unit="手"
          @seek="seek" @toggle="toggle" @speed="speed = $event" />
      </div>
      <section class="card-replay-history">
        <h3>出牌记录</h3>
        <ol ref="history" aria-label="公开出牌记录">
          <li v-for="(play, index) in plays" :key="play.id">
            <button type="button" :aria-current="step === index + 1" @click="seek(index + 1)">
              <span>{{ index + 1 }}</span><strong>{{ name(play.seatId) }}</strong><small>{{ cardText(play) }}</small>
            </button>
          </li>
        </ol>
      </section>
    </div>
  </DialogShell>
</template>

<style scoped>
:global(.tools-dialog.card-replay-dialog) { width: min(900px, 100%); }
.card-replay-note { margin: 0 0 12px; color: var(--ui-muted); font-size: 12px; }
.card-replay-layout { display: grid; grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr); gap: 14px; }
.card-replay-table { --replay-accent: #e4ca89; --replay-play-ink: #213b31; display: grid; grid-template-rows: auto 1fr auto; gap: 7px; min-width: 0; padding: 14px; border-radius: 14px; color: #fbf3dc; background: radial-gradient(ellipse at center, #28624f, #143e34); }
.card-replay-seats { display: flex; gap: 7px; margin: 0; padding: 0; list-style: none; }
.card-replay-seats li { flex: 1; min-width: 0; display: grid; padding: 5px 8px; border: 1px solid #d6be875c; border-radius: 9px; background: #112e285c; font-size: 11px; }
.card-replay-seats li.is-actor { border-color: #e4ca89; box-shadow: inset 0 0 0 1px #e4ca8977; }
.card-replay-seats strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
.card-replay-seats small, .card-replay-play span { color: #e4ca89; }
.card-replay-play { display: grid; align-content: center; gap: 5px; min-height: 132px; text-align: center; }
.card-replay-play p { margin: 0; overflow-wrap: anywhere; }
.card-replay-faces { display: flex; align-items: center; justify-content: safe center; overflow-x: auto; padding: 3px 1px 6px; }
.card-replay-faces .playing-card { flex: none; width: clamp(38px, 7vw, 64px); height: auto; }
.card-replay-faces .playing-card + .playing-card { margin-left: -15px; }
.card-replay-history { min-width: 0; }
.card-replay-history h3 { margin: 0 0 4px; font-size: 14px; }
.card-replay-history ol { max-height: 270px; overflow-y: auto; padding: 0; margin: 0; border: 1px solid var(--ui-line); border-radius: 9px; list-style: none; }
.card-replay-history button { display: grid; width: 100%; grid-template-columns: 2ch minmax(0, 1fr) minmax(0, 1.4fr); gap: 8px; align-items: baseline; min-height: 36px; padding: 5px 8px; text-align: start; border: 0; border-bottom: 1px solid #d9decc; background: transparent; color: inherit; font: inherit; font-size: 12px; overflow-wrap: anywhere; }
.card-replay-history button:focus-visible { outline-offset: -2px; }
.card-replay-history button[aria-current="true"] { background: #e0eadb; }
.card-replay-history button > span { color: var(--ui-muted); }
@media (max-width: 560px) {
  :global(.tools-dialog.card-replay-dialog) { padding: 14px; }
  .card-replay-layout { grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .card-replay-table { padding: 9px; }
  .card-replay-history ol { max-height: 176px; }
}
@media (orientation: landscape) and (max-height: 440px) {
  :global(.tools-dialog.card-replay-dialog) { padding: 10px 14px; }
  .card-replay-note { margin-bottom: 6px; line-height: 1.3; }
  .card-replay-table { gap: 3px; padding: 8px; }
  .card-replay-seats { gap: 4px; }
  .card-replay-seats li { padding: 3px 6px; font-size: 10px; line-height: 1.35; }
  .card-replay-seats strong { font-size: 11px; }
  .card-replay-play { min-height: 78px; gap: 0; font-size: 12px; }
  .card-replay-faces { padding-bottom: 2px; }
  .card-replay-faces .playing-card { width: 34px; }
  .card-replay-history ol { max-height: 170px; }
}
</style>
