<script setup lang="ts">
import { computed } from 'vue';
import type { GamePlayController } from '../playController';
import type { GuandanActionsApi } from '../useGuandanActions';
import type { GuandanView } from '../screens/useGuandanView';
import PlayActions from './PlayActions.vue';
const props = defineProps<{
  game: GamePlayController;
  view: GuandanView;
  actions: GuandanActionsApi;
}>();
const hintEnabled = computed(() => props.view.playEnabled.value && !props.game.busy.value);
</script>

<template>
  <PlayActions
    class="guandan-actions"
    :selected-count="game.selected.value.length"
    :can-play="actions.canPlay.value"
    :can-pass="view.canPass.value"
    :can-hint="hintEnabled"
    @play="view.run(actions.play)"
    @pass="view.run(game.pass)"
    @hint="game.nextHint"
    @clear="game.clearSelection()"
  >
    <span class="guandan-selection-status" role="status" :title="actions.statusText.value">
      {{ view.managed.value ? '托管中' : actions.statusText.value }}
    </span>
  </PlayActions>
</template>

<style scoped>
.guandan-actions :deep(.play-actions-buttons) {
  gap: 9px;
}
.guandan-actions :deep(.play-actions-buttons .button) {
  min-height: 40px;
  min-width: 56px;
  padding: 7px 13px;
}
.guandan-actions :deep(.play-actions-buttons .primary) {
  min-width: 96px;
  margin-inline: 2px 6px;
  font-weight: 700;
}
.guandan-actions :deep(.play-actions-buttons .secondary) {
  font-weight: 600;
}
.guandan-selection-status {
  max-width: 190px;
  overflow: hidden;
  color: var(--ink-muted);
  font-size: var(--text-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (min-width: 900px) and (min-height: 551px) {
  .guandan-actions :deep(.play-actions-buttons .button) {
    min-height: 42px;
  }
}
@media (max-width: 560px), (max-height: 550px) and (orientation: landscape) {
  .guandan-actions :deep(.play-actions-buttons) {
    gap: 6px;
  }
  .guandan-actions :deep(.play-actions-buttons .button) {
    min-height: 38px;
    min-width: 48px;
    padding: 6px 10px;
  }
  .guandan-actions :deep(.play-actions-buttons .primary) {
    min-width: 82px;
    margin-inline: 2px 4px;
  }
  .guandan-selection-status {
    max-width: 100%;
    font-size: var(--text-compact);
  }
}
</style>
