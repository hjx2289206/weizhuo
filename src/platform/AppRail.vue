<script setup lang="ts">
import BrandMark from '../components/BrandMark.vue';
import AppIcon from '../components/AppIcon.vue';
import type { IconName } from '../icons';
import type { ShelfFilter } from './gameShelf';

/**
 * The platform's side rail on landscape screens: hall, the two shelves, tutorials and records,
 * with the settings tool at the foot. Wide screens show labels, narrow ones only icons. Rooms
 * never show it: a table owns the whole screen and keeps a single way back.
 */
defineProps<{ filter: ShelfFilter }>();
const emit = defineEmits<{ select: [filter: ShelfFilter]; tutorials: []; records: [] }>();
const SHELVES: { filter: ShelfFilter; icon: IconName; label: string }[] = [
  { filter: 'all', icon: 'home', label: '大厅' },
  { filter: 'cards', icon: 'cards', label: '牌类' },
  { filter: 'board', icon: 'piece', label: '棋类' },
];
</script>

<template>
  <nav class="app-rail" aria-label="主导航">
    <div class="app-rail-brand">
      <BrandMark />
      <span>桌游合集</span>
    </div>
    <button
      v-for="item in SHELVES"
      :key="item.filter"
      class="app-rail-item"
      type="button"
      :class="{ 'is-on': filter === item.filter }"
      :aria-label="item.label"
      :aria-current="filter === item.filter ? 'true' : undefined"
      @click="emit('select', item.filter)"
    >
      <AppIcon :name="item.icon" />
      <span>{{ item.label }}</span>
    </button>
    <button class="app-rail-item" type="button" aria-label="教程" @click="emit('tutorials')">
      <AppIcon name="book" />
      <span>教程</span>
    </button>
    <button class="app-rail-item" type="button" aria-label="战绩" @click="emit('records')">
      <AppIcon name="trophy" />
      <span>战绩</span>
    </button>
    <div class="app-rail-foot"><slot /></div>
  </nav>
</template>
