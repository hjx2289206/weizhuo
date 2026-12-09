<script setup lang="ts">
import AppIcon from './AppIcon.vue'

defineProps<{ step: number; total: number; playing: boolean; speed: number; unit: string }>()
const emit = defineEmits<{ seek: [step: number]; toggle: []; speed: [rate: number] }>()
</script>

<template>
  <div class="replay-transport" role="group" aria-label="回放控制">
    <input class="replay-slider" type="range" min="0" :max="total" :value="step" :disabled="!total"
      aria-label="回放时间轴" :aria-valuetext="`第 ${step} / ${total} ${unit}`"
      :style="{ '--replay-progress': total ? `${100 * step / total}%` : '0%' }"
      @input="emit('seek', Number(($event.target as HTMLInputElement).value))" />
    <div class="replay-transport-row">
      <span class="replay-time"><strong>{{ step }}</strong> / {{ total }} {{ unit }}</span>
      <div class="replay-playback">
        <button type="button" class="replay-jump replay-jump-start" aria-label="回到开局" title="回到开局" :disabled="step === 0" @click="emit('seek', 0)"><AppIcon name="left" /></button>
        <button type="button" :aria-label="`上一${unit}`" :title="`上一${unit}`" :disabled="step === 0" @click="emit('seek', step - 1)"><AppIcon name="left" /></button>
        <button type="button" class="replay-play" :aria-label="playing ? '暂停' : '播放'" :disabled="!total" @click="emit('toggle')">
          <AppIcon :name="playing ? 'pause' : 'play'" /><span>{{ playing ? '暂停' : '播放' }}</span>
        </button>
        <button type="button" :aria-label="`下一${unit}`" :title="`下一${unit}`" :disabled="step === total" @click="emit('seek', step + 1)"><AppIcon name="right" /></button>
        <button type="button" class="replay-jump replay-jump-end" aria-label="跳到终局" title="跳到终局" :disabled="step === total" @click="emit('seek', total)"><AppIcon name="right" /></button>
      </div>
      <select aria-label="播放速度" :value="speed" @change="emit('speed', Number(($event.target as HTMLSelectElement).value))">
        <option :value="0.5">0.5×</option>
        <option :value="1">1×</option>
        <option :value="2">2×</option>
      </select>
    </div>
  </div>
</template>

<style scoped>
.replay-transport {
  max-width: 1040px;
  min-width: 0;
  margin: auto;
  display: grid;
  gap: 2px;
  color: var(--replay-ink);
  font-size: 14px;
}
.replay-slider {
  appearance: none;
  width: 100%;
  height: 25px;
  margin: 0;
  background: transparent;
  cursor: pointer;
}
.replay-slider::-webkit-slider-runnable-track {
  height: 5px;
  border-radius: 99px;
  background: linear-gradient(to right, var(--replay-accent) var(--replay-progress), #ffffff30 var(--replay-progress));
}
.replay-slider::-moz-range-track {
  height: 5px;
  border-radius: 99px;
  background: linear-gradient(to right, var(--replay-accent) var(--replay-progress), #ffffff30 var(--replay-progress));
}
.replay-slider::-webkit-slider-thumb {
  appearance: none;
  width: 15px;
  height: 15px;
  margin-top: -5px;
  border: 0;
  border-radius: 50%;
  background: var(--replay-accent);
}
.replay-slider::-moz-range-thumb {
  width: 15px;
  height: 15px;
  border: 0;
  border-radius: 50%;
  background: var(--replay-accent);
}
.replay-transport-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}
.replay-time { color: var(--replay-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.replay-time strong { font-size: 18px; color: var(--replay-ink); }
.replay-playback { display: flex; gap: 6px; }
.replay-transport-row button, select {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 44px;
  min-height: 44px;
  padding: 4px 8px;
  border: 1px solid var(--replay-edge);
  border-radius: 10px;
  background: #edf0db11;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.replay-transport-row select { justify-self: end; }
.replay-transport-row .replay-play {
  min-width: 92px;
  border-color: transparent;
  background: var(--replay-accent);
  color: var(--replay-play-ink);
  font-weight: 650;
}
.replay-transport-row button:disabled { opacity: .42; cursor: default; }
.replay-jump .app-icon { border-inline-start: 1px solid currentColor; }
.replay-jump-end .app-icon { border-inline: 0 1px solid currentColor; }
@media (max-width: 520px), (max-height: 500px) {
  .replay-transport { font-size: 13px; }
  .replay-playback { gap: 4px; }
  .replay-transport-row button, select { min-width: 38px; min-height: 37px; padding-inline: 6px; }
  .replay-transport-row .replay-play { min-width: 63px; }
}
@media (max-width: 460px) {
  .replay-jump { display: none !important; }
}
@media (max-height: 370px) {
  .replay-slider { height: 20px; }
}
</style>
