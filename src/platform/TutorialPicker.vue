<script setup lang="ts">
import { GAME_DEFINITIONS, GAME_KINDS } from '../../shared/gameCatalog';
import DialogShell from '../components/DialogShell.vue';
import GameTutorialButton from '../components/GameTutorialButton.vue';
import { categoryLabel } from './gameShelf';

/** Every game's animated tutorial in one place, until the tutorial hub replaces this list. */
const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <DialogShell title="教程" class="tutorial-picker" @close="emit('close')">
    <p class="tutorial-picker-lead">选一款游戏，看完动画教程再上桌。</p>
    <ul class="tutorial-picker-list">
      <li v-for="game in GAME_KINDS" :key="game" :data-game="game">
        <span>
          <strong>{{ GAME_DEFINITIONS[game].name }}</strong>
          <small>{{ categoryLabel(game) }} · {{ GAME_DEFINITIONS[game].brief }}</small>
        </span>
        <GameTutorialButton :game="game" />
      </li>
    </ul>
  </DialogShell>
</template>
