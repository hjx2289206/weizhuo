<script setup lang="ts">
import { computed, inject, nextTick, ref, watch } from 'vue';
import { GAME_DEFINITIONS, GAME_KINDS, isBoardGame } from '../../shared/gameCatalog';
import { isBoardAiGame } from '../../shared/boardAi';
import type { GameKind, RoomMode } from '../../shared/protocol';
import type { GameController } from '../useGame';
import GameCover from '../components/GameCover.vue';
import GameRules from '../components/GameRules.vue';
import GameTools from '../components/GameTools.vue';
import AppIcon from '../components/AppIcon.vue';
import DialogShell from '../components/DialogShell.vue';
import JoinForm from '../components/JoinForm.vue';
import { GAME_TOOLS } from '../gameTools';
import { useGameView } from './useGameView';
import AppRail from '../platform/AppRail.vue';
import GameSheet from '../platform/GameSheet.vue';
import TutorialPicker from '../platform/TutorialPicker.vue';
import {
  categoryLabel,
  lastPlayed,
  playersLabel,
  SHELF_EXTRAS,
  shelfCounts,
  shelfGames,
  weekCount,
  type EntryKind,
  type ShelfFilter,
} from '../platform/gameShelf';
import '../platform/lobby.css';

/**
 * The hall: rail on the side, the player and a join box on top, the last room or a way to open
 * one, then every game on one shelf. Picking a game opens its sheet with the ways to start.
 */
const props = defineProps<{ game: GameController }>();
const { busy, error, roomCode, seatId, roomInfo, seatRequest, savedSession } = props.game;
const { run } = useGameView(props.game);
const tools = inject(GAME_TOOLS, null);
const records = computed(() => tools?.records.value ?? []);

const filter = ref<ShelfFilter>('all');
const counts = shelfCounts();
const played = computed(() => lastPlayed(records.value, savedSession.value?.game ?? null));
const games = computed(() => shelfGames(filter.value, played.value));
const FILTERS: { key: ShelfFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'cards', label: '牌类' },
  { key: 'board', label: '棋类' },
];

const nickname = ref(savedSession.value?.name ?? '');
const initial = computed(() => nickname.value.trim().slice(0, 1) || '我');
const thisWeek = computed(() => weekCount(records.value));
const practiceTier = ref<'strong' | 'easy'>('easy');
/** Quick practice deals the card game played most recently, Doudizhu by default. */
const practiceGame = computed<GameKind>(() => shelfGames('cards', played.value)[0] ?? 'doudizhu');

const sheetGame = ref<GameKind | null>(null);
const sheet = ref<InstanceType<typeof GameSheet> | null>(null);
const notice = ref('');
const rulesGame = ref<GameKind | null>(null);
const tutorialsOpen = ref(false);
const toolsMenu = ref<InstanceType<typeof GameTools> | null>(null);
const shelf = ref<HTMLElement | null>(null);
watch(filter, () => {
  if (shelf.value) shelf.value.scrollLeft = 0;
});
watch(nickname, () => {
  notice.value = '';
});
const sheetRecords = computed(() =>
  sheetGame.value ? records.value.filter((record) => record.game === sheetGame.value).length : 0,
);

let sheetTrigger: HTMLElement | null = null;
function openSheet(game: GameKind, event: MouseEvent): void {
  sheetTrigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  notice.value = '';
  sheetGame.value = game;
}
function closeSheet(): void {
  const trigger = sheetTrigger;
  sheetTrigger = null;
  notice.value = '';
  sheetGame.value = null;
  void nextTick(() => trigger?.focus({ preventScroll: true }));
}

function create(game: GameKind, roomMode: RoomMode): void {
  notice.value = '';
  const name = nickname.value.trim();
  if (name.length > 8) {
    notice.value = '昵称最多 8 个字';
    void sheet.value?.focusName();
    return;
  }
  if (roomMode === 'phone' && !name) {
    notice.value = isBoardGame(game)
      ? '先填昵称，朋友才知道在和谁下棋'
      : '先填昵称，朋友才知道在和谁打牌';
    void sheet.value?.focusName();
    return;
  }
  run(() => props.game.createRoom({ game, roomMode, ...(name ? { name } : {}) }));
}

function practice(game: GameKind): void {
  run(() => props.game.quickPractice(game, nickname.value.trim() || '我', practiceTier.value));
}

function start(kind: EntryKind): void {
  const game = sheetGame.value;
  if (!game) return;
  if (kind === 'phone' || kind === 'tablet') create(game, kind);
  else if (kind === 'practice') practice(game);
  else if (isBoardAiGame(game))
    run(() => props.game.createBoardPractice(game, nickname.value.trim() || '我'));
}

async function openRecords(): Promise<void> {
  const game = sheetGame.value;
  closeSheet();
  await nextTick();
  toolsMenu.value?.openHistory(game);
}

/* last room, resumed with the credential this browser kept */
const savedGameName = computed(() =>
  savedSession.value?.game ? GAME_DEFINITIONS[savedSession.value.game].name : '牌局',
);
const savedRole = computed(() => {
  const session = savedSession.value;
  if (!session) return '';
  const how = session.roomMode === 'tablet' ? '平板公共桌' : '手机房';
  if (session.role === 'spectator') return `${how} · 旁观`;
  return session.seatId !== null ? `${how} · ${session.seatId + 1} 号座` : how;
});
function resume(): void {
  run(() => props.game.resumeLastRoom());
}

/* joining a friend's room: the code box opens the full join form */
const joinExpanded = ref(false);
const joinCode = ref('');
function openJoin(): void {
  const code = joinCode.value.trim().toUpperCase();
  props.game.clearError();
  joinExpanded.value = true;
  if (/^[A-Z0-9]{3,10}$/.test(code)) inspect(code);
}
const joinGame = computed<GameKind | null>(() => roomInfo.value?.game ?? null);
function join(payload: { code: string; seat: number; name: string }): void {
  run(() => props.game.joinRoom(payload.code, payload.seat, payload.name));
}
function request(payload: { code: string; seat: number; name: string }): void {
  run(() => props.game.requestSeat(payload.code, payload.seat, payload.name));
}
function inspect(code: string): void {
  run(() => props.game.inspectRoom(code));
}
function closeJoin(): void {
  joinExpanded.value = false;
}

/** The requester holds no session while waiting: this tab must not look like it is seated. */
const waiting = computed(() => seatRequest.value?.status === 'pending');
const requestStatus = computed(() => {
  const pending = seatRequest.value;
  if (!pending) return '';
  if (pending.status === 'pending') return '等待房主同意…';
  return pending.status === 'rejected' ? '房主拒绝了这次替换申请' : '申请已取消';
});
</script>

<template>
  <main class="lobby-viewport platform-lobby">
    <AppRail
      :filter="filter"
      :inert="sheetGame !== null"
      @select="filter = $event"
      @tutorials="tutorialsOpen = true"
      @records="openRecords"
    >
      <GameTools ref="toolsMenu" :game="game" label="设置" />
    </AppRail>

    <div class="lobby-main" :inert="sheetGame !== null">
      <header class="lobby-top">
        <label class="player-card">
          <span class="player-seal" aria-hidden="true">{{ initial }}</span>
          <span class="player-text">
            <input
              v-model="nickname"
              autocomplete="nickname"
              enterkeyhint="done"
              maxlength="8"
              placeholder="填个昵称"
              aria-label="昵称"
              @keydown.enter="($event.target as HTMLInputElement).blur()"
            />
            <small>{{ thisWeek ? `本周 ${thisWeek} 局` : '本周还没开局' }}</small>
          </span>
        </label>
        <form class="lobby-join" @submit.prevent="openJoin">
          <label>
            <AppIcon name="users" />
            <input
              v-model="joinCode"
              maxlength="10"
              autocapitalize="characters"
              autocomplete="off"
              spellcheck="false"
              placeholder="房间号"
              aria-label="朋友的房间号"
            />
          </label>
          <button class="button primary" type="submit" :disabled="busy">加入</button>
        </form>
      </header>

      <section class="lobby-hero">
        <article v-if="savedSession" class="lobby-feature is-felt">
          <div class="lobby-feature-copy">
            <small>上次房间</small>
            <h2>{{ savedGameName }} · 房间 {{ savedSession.code }}</h2>
            <p>{{ savedRole }}</p>
            <button class="button lobby-gold" type="button" :disabled="busy" @click="resume">
              <AppIcon name="play" />
              回到{{ savedSession.game && isBoardGame(savedSession.game) ? '棋盘' : '牌桌' }}
            </button>
          </div>
          <div class="lobby-feature-art"><GameCover :game="savedSession.game ?? 'doudizhu'" /></div>
        </article>
        <article v-else class="lobby-feature is-felt">
          <div class="lobby-feature-copy">
            <small>约上朋友</small>
            <h2>开一桌{{ GAME_DEFINITIONS[practiceGame].name }}</h2>
            <p>每人一部手机，扫码就能入座</p>
            <button
              class="button lobby-gold"
              type="button"
              :disabled="busy"
              @click="openSheet(practiceGame, $event)"
            >
              <AppIcon name="plus" />
              选开局方式
            </button>
          </div>
          <div class="lobby-feature-art"><GameCover :game="practiceGame" /></div>
        </article>
        <div class="lobby-quick">
          <button
            class="quick-tile"
            type="button"
            :aria-label="`快速练习 · ${GAME_DEFINITIONS[practiceGame].name}，${playersLabel(practiceGame)}，${categoryLabel(practiceGame)}`"
            :disabled="busy"
            @click="practice(practiceGame)"
          >
            <AppIcon name="bolt" />
            <span>
              <strong>快速练习</strong>
              <small>{{ GAME_DEFINITIONS[practiceGame].name }} · 和机器人打一局</small>
            </span>
          </button>
          <button
            class="quick-tile"
            type="button"
            aria-label="打开教程列表"
            @click="tutorialsOpen = true"
          >
            <AppIcon name="book" />
            <span>
              <strong>教程</strong>
              <small>边看边学，再上桌</small>
            </span>
          </button>
        </div>
      </section>

      <section class="lobby-shelf" aria-label="游戏">
        <div class="shelf-head">
          <div class="shelf-tabs" role="group" aria-label="游戏分类">
            <button
              v-for="item in FILTERS"
              :key="item.key"
              type="button"
              :aria-pressed="filter === item.key"
              @click="filter = item.key"
            >
              {{ item.label }}
              <span>{{ counts[item.key] }}</span>
            </button>
          </div>
          <small>最近玩过在前</small>
        </div>
        <div ref="shelf" class="shelf-tiles">
          <button
            v-for="entry in games"
            :key="entry"
            class="shelf-tile"
            type="button"
            :data-game="entry"
            :aria-label="`${GAME_DEFINITIONS[entry].name}，${playersLabel(entry)}，${categoryLabel(entry)}`"
            @click="openSheet(entry, $event)"
          >
            <span class="shelf-cover" :class="isBoardGame(entry) ? 'is-paper' : 'is-felt'">
              <GameCover :game="entry" />
              <i v-if="SHELF_EXTRAS[entry]?.isNew" class="shelf-new">新</i>
            </span>
            <strong>{{ GAME_DEFINITIONS[entry].name }}</strong>
            <small>{{ playersLabel(entry) }} · {{ categoryLabel(entry) }}</small>
          </button>
        </div>
      </section>
    </div>

    <GameSheet
      v-if="sheetGame"
      ref="sheet"
      v-model:nickname="nickname"
      v-model:tier="practiceTier"
      :game="sheetGame"
      :busy="busy"
      :notice="notice"
      :record-count="sheetRecords"
      @close="closeSheet"
      @start="start"
      @rules="rulesGame = sheetGame"
      @records="openRecords"
    />
    <GameRules v-if="rulesGame" :initial-game="rulesGame" @close="rulesGame = null" />
    <TutorialPicker v-if="tutorialsOpen" @close="tutorialsOpen = false" />

    <DialogShell
      v-if="joinExpanded && !waiting"
      :title="
        joinGame
          ? `加入${GAME_DEFINITIONS[joinGame].name} · ${roomInfo?.code ?? roomCode}`
          : '加入朋友的房间'
      "
      class="home-join-dialog"
      @close="closeJoin"
    >
      <JoinForm
        :compact="true"
        :saved-session="savedSession"
        :initial-code="roomInfo?.code ?? (roomCode || joinCode.trim().toUpperCase())"
        :initial-seat="seatId"
        :initial-name="nickname || savedSession?.name || ''"
        :roster="roomInfo?.seats ?? null"
        :spectator-count="roomInfo?.spectatorCount"
        :game="joinGame"
        :busy="busy"
        @inspect="inspect"
        @spectate="(code) => run(() => game.spectateRoom(code))"
        @join="join"
        @request="request"
        @resume="resume"
      />
      <p v-if="error" class="muted">{{ error }}</p>
    </DialogShell>
    <DialogShell
      v-if="seatRequest && waiting && joinExpanded"
      title="替换申请"
      class="home-join-dialog"
      @close="joinExpanded = false"
    >
      <p>房间 {{ seatRequest.code }} · {{ seatRequest.seatId + 1 }} 号座 · {{ requestStatus }}</p>
      <p>{{ seatRequest.message || '房主同意后会自动进入，请保持本页面打开。' }}</p>
    </DialogShell>
  </main>
</template>
