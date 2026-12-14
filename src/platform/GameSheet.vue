<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { GAME_DEFINITIONS, isBoardGame } from '../../shared/gameCatalog';
import type { GameKind } from '../../shared/protocol';
import AppIcon from '../components/AppIcon.vue';
import GameCover from '../components/GameCover.vue';
import GameTutorialButton from '../components/GameTutorialButton.vue';
import { GAME_NOTES } from '../gamePresentation';
import { gameEntries, type EntryKind } from './gameShelf';

/**
 * A game's detail sheet, sliding in from the side of the hall: cover, facts, every way to start
 * with the line that tells them apart, and the nickname right where a phone room needs it (P12).
 * The hall owns the actions; the sheet only says which one was chosen.
 */
const props = defineProps<{ game: GameKind; busy: boolean; notice: string; recordCount: number }>();
const nickname = defineModel<string>('nickname', { required: true });
const tier = defineModel<'easy' | 'strong'>('tier', { required: true });
const emit = defineEmits<{ close: []; start: [kind: EntryKind]; rules: []; records: [] }>();

const entries = computed(() => gameEntries(props.game));
const board = computed(() => isBoardGame(props.game));
const root = ref<HTMLElement | null>(null);
const nameInput = ref<HTMLInputElement | null>(null);

function keydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
    return;
  }
  if (event.key !== 'Tab' || !root.value) return;
  const items = [
    ...root.value.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), a[href]',
    ),
  ];
  const first = items[0],
    last = items.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}
onMounted(() =>
  root.value?.querySelector<HTMLButtonElement>('.sheet-entry')?.focus({ preventScroll: true }),
);

const RANDOM_NICKNAMES = [
  '清风',
  '墨竹',
  '云松',
  '听雨',
  '青岚',
  '松月',
  '白鹭',
  '竹溪',
  '南山',
  '素问',
  '扶摇',
  '知秋',
];

function pickRandomNickname(): void {
  const current = nickname.value.trim();
  const pool = RANDOM_NICKNAMES.filter((name) => name !== current);
  nickname.value = pool[Math.floor(Math.random() * pool.length)] ?? RANDOM_NICKNAMES[0]!;
}

/** Called by the hall when a phone room is refused for want of a name. */
async function focusName(): Promise<void> {
  await nextTick();
  nameInput.value?.focus();
  nameInput.value?.scrollIntoView({ block: 'nearest' });
}
defineExpose({ focusName });
</script>

<template>
  <div class="sheet-layer">
    <div class="sheet-scrim" aria-hidden="true" @click="emit('close')"></div>
    <aside
      ref="root"
      class="game-sheet"
      role="dialog"
      aria-modal="true"
      :aria-label="`${GAME_DEFINITIONS[game].name}开局`"
      :data-game="game"
      @keydown="keydown"
    >
      <header class="sheet-cover" :class="board ? 'is-paper' : 'is-felt'">
        <GameCover :game="game" />
        <button class="sheet-close" type="button" aria-label="关闭" @click="emit('close')">
          <AppIcon name="close" />
        </button>
        <div class="sheet-title">
          <h2>{{ GAME_DEFINITIONS[game].name }}</h2>
          <small>{{ GAME_NOTES[game] }}</small>
        </div>
      </header>
      <div class="sheet-body">
        <div class="sheet-name" :class="{ 'is-invalid': notice }">
          <label for="sheet-nickname">昵称</label>
          <input
            id="sheet-nickname"
            ref="nameInput"
            v-model="nickname"
            autocomplete="nickname"
            enterkeyhint="done"
            maxlength="8"
            placeholder="最多 8 个字"
            :aria-invalid="notice ? true : undefined"
            :aria-describedby="notice ? 'sheet-name-notice' : undefined"
            @keydown.enter="nameInput?.blur()"
          />
          <button
            class="sheet-name-random"
            type="button"
            aria-label="随机生成昵称"
            @click="pickRandomNickname"
          >
            随机
          </button>
        </div>
        <p v-if="notice" id="sheet-name-notice" class="sheet-notice" role="alert">{{ notice }}</p>
        <div class="sheet-entries">
          <div
            v-for="(entry, index) in entries"
            :key="entry.kind"
            class="sheet-entry-row"
            :class="{ 'is-primary': index === 0 }"
          >
            <button
              class="sheet-entry"
              type="button"
              :disabled="busy"
              :data-entry="entry.kind"
              @click="emit('start', entry.kind)"
            >
              <AppIcon :name="entry.icon" />
              <span>
                <strong>{{ entry.title }}</strong>
                <small>{{ entry.note }}</small>
              </span>
              <AppIcon class="sheet-entry-go" name="right" />
            </button>
            <span
              v-if="entry.kind === 'practice'"
              class="sheet-tier"
              role="group"
              aria-label="练习难度"
            >
              <button type="button" :aria-pressed="tier === 'easy'" @click="tier = 'easy'">
                轻松
              </button>
              <button type="button" :aria-pressed="tier === 'strong'" @click="tier = 'strong'">
                挑战
              </button>
            </span>
          </div>
        </div>
        <footer class="sheet-foot">
          <button class="sheet-link" type="button" @click="emit('rules')">
            <AppIcon name="book" />
            规则
          </button>
          <GameTutorialButton :game="game" />
          <button class="sheet-link sheet-records" type="button" @click="emit('records')">
            <AppIcon name="trophy" />
            {{ recordCount ? `战绩 ${recordCount} 局` : '还没有战绩' }}
          </button>
        </footer>
      </div>
    </aside>
  </div>
</template>
