<script setup lang="ts">
const props = defineProps<{ step: number; total: number; playing: boolean; speed: number; unit: string }>()
const emit = defineEmits<{ seek: [step: number]; toggle: []; speed: [rate: number] }>()
</script>

<template>
  <div class="replay-transport" role="group" aria-label="回放控制">
    <input class="replay-slider" type="range" min="0" :max="total" :value="step" :disabled="!total"
      aria-label="回放时间轴" :aria-valuetext="`第 ${step} / ${total} ${unit}`"
      @input="emit('seek', Number(($event.target as HTMLInputElement).value))" />
    <div class="replay-transport-row">
      <button type="button" :disabled="step === 0" @click="emit('seek', step - 1)">上一{{ unit }}</button>
      <button type="button" class="replay-play" :disabled="!total" @click="emit('toggle')">{{ playing ? '暂停' : '播放' }}</button>
      <button type="button" :disabled="step === total" @click="emit('seek', step + 1)">下一{{ unit }}</button>
      <span>{{ step }} / {{ total }} {{ unit }}</span>
      <select aria-label="播放速度" :value="props.speed" @change="emit('speed', Number(($event.target as HTMLSelectElement).value))">
        <option :value="0.5">0.5×</option><option :value="1">1×</option><option :value="2">2×</option>
      </select>
    </div>
  </div>
</template>

<style scoped>
.replay-transport { min-width: 0; display: grid; gap: 5px; padding: 8px 0; font-size: 12px; }
.replay-slider { width: 100%; margin: 0; accent-color: var(--replay-accent, #38614c); }
.replay-transport-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.replay-transport-row button, select { min-height: 34px; padding: 3px 9px; border: 1px solid currentColor; border-radius: 8px; background: transparent; color: inherit; font: inherit; }
.replay-transport-row .replay-play { background: var(--replay-accent, #38614c); color: var(--replay-play-ink, #fffaf0); border-color: transparent; }
.replay-transport-row button:disabled { opacity: .45; }
.replay-transport-row span { flex: 1; padding-inline: 4px; text-align: end; white-space: nowrap; font-variant-numeric: tabular-nums; }
@media (orientation: landscape) and (max-height: 440px) {
  .replay-transport { padding: 5px 0; font-size: 11px; }
  .replay-transport-row { gap: 4px; }
  .replay-transport-row button, select { padding-inline: 5px; }
  .replay-transport-row span { padding-inline: 1px; }
}
</style>
