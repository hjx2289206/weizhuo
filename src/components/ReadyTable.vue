<script setup lang="ts">
import QRCode from 'qrcode';
import { computed, ref, watch } from 'vue';
import type { Seat } from '../../shared/protocol';
import { isLoopbackHost, type GameController } from '../useGame';
import type { GameViewCommon } from '../screens/useGameView';
import AppIcon from './AppIcon.vue';
import NicknameEditor from './NicknameEditor.vue';
import RobotIcon from './RobotIcon.vue';
import SeatCountControl from './SeatCountControl.vue';
import TurnTimerControl from './TurnTimerControl.vue';

/**
 * The lobby is the table itself: seats sit where they will play, empty seats offer
 * invite and robot right there, the room code sits in the middle of the felt and the
 * settings live in a side drawer. Any card game with 2–4 seats can use it; game-only
 * settings go into the #rules slot.
 */
const props = defineProps<{
  game: GameController;
  view: GameViewCommon;
  /** Robot engine name shown in tooltips, e.g. DouZero. */
  botEngine?: string;
  /** One line of table facts under the settings, e.g. Guandan teams. */
  note?: string;
}>();
const emit = defineEmits<{ ready: [] }>();

const { state, busy, connected, roomCode } = props.game;
const v = props.view;
const isHost = computed(() => state.value?.isHost === true);
const self = computed(() => state.value?.selfSeat ?? 0);
const count = computed(() => v.seatCount.value);
const seats = computed(() => v.seats.value);
const mySeat = computed(() => v.mySeat.value);
const autoPlay = computed(() => v.autoPlayEnabled.value);

type Position = 'left' | 'top' | 'right';
/** Same relative placement as the playing board, so nobody moves when the game starts. */
const lanes = computed(() => {
  const n = count.value;
  const offsets: { offset: number; position: Position }[] =
    n === 2
      ? [{ offset: 1, position: 'top' }]
      : n === 4
        ? [
            { offset: -1, position: 'left' },
            { offset: 2, position: 'top' },
            { offset: 1, position: 'right' },
          ]
        : [
            { offset: -1, position: 'left' },
            { offset: 1, position: 'right' },
          ];
  return offsets.map((lane) => {
    const id = (self.value + lane.offset + n) % n;
    return { ...lane, id, seat: seats.value.find((seat) => seat.id === id) as Seat | undefined };
  });
});

function initial(name: string | null | undefined): string {
  return (name?.trim() || '待').slice(0, 1);
}
function seatState(seat: Seat | undefined): string {
  if (!seat?.name) return '空位';
  if (seat.isBot) return seat.botTier === 'easy' ? '易机器人' : '强机器人';
  if (!seat.connected && !seat.autoPlay) return '离线';
  return seat.ready ? '已准备' : '未准备';
}

const emptySeats = computed(() =>
  lanes.value
    .filter((lane) => !lane.seat?.name)
    .map((lane) => lane.id)
    .sort((a, b) => a - b),
);
const qrSeat = computed(() => emptySeats.value[0] ?? null);
const qrUrl = computed(() => {
  if (qrSeat.value === null || !roomCode.value) return '';
  const url = props.game.inviteUrl(qrSeat.value);
  return isLoopbackHost(new URL(url).hostname) ? '' : url;
});
const qr = ref('');
watch(
  qrUrl,
  (url) => {
    qr.value = '';
    if (!url) return;
    QRCode.toDataURL(url, { margin: 1, width: 240, color: { dark: '#193c34', light: '#fffdf5' } })
      .then((data) => {
        if (qrUrl.value === url) qr.value = data;
      })
      .catch(() => {});
  },
  { immediate: true },
);

/* invites: copy a seat link, or hand over a selectable URL when the LAN page has no clipboard */
const inviteLink = ref('');
const manualLink = ref(false);
const copyState = ref('');
async function shareSeat(seat: number): Promise<void> {
  inviteLink.value = props.game.inviteUrl(seat);
  manualLink.value = false;
  try {
    await navigator.clipboard.writeText(inviteLink.value);
    copyState.value = `已复制 ${seat + 1} 号座邀请链接`;
  } catch {
    copyState.value = '请长按下面的链接手动复制';
    manualLink.value = true;
  }
}

const fillStrength = ref<'easy' | 'strong'>('easy');
const turnLimitText = computed(() =>
  state.value?.turnLimitSeconds ? `${state.value.turnLimitSeconds} 秒` : '关闭',
);
const drawerOpen = ref(false);
const botTitle = (strength: 'strong' | 'easy') =>
  props.botEngine
    ? `${props.botEngine}：${strength === 'strong' ? '始终选估值最高的走法' : '会犯一些合理的错误'}`
    : undefined;

const readyLabel = computed(() =>
  autoPlay.value ? '托管已准备' : mySeat.value?.ready ? '取消准备' : '准备',
);
</script>

<template>
  <section
    class="ready-table"
    :class="{ 'drawer-open': drawerOpen }"
    :data-seats="count"
    aria-label="准备开局"
  >
    <div class="ready-felt">
      <div class="ready-oval" aria-hidden="true"></div>
      <div class="ready-center">
        <img v-if="qr" class="ready-qr" :src="qr" :alt="`${(qrSeat ?? 0) + 1} 号座入座二维码`" />
        <div class="ready-code">
          <small>房间号</small>
          <strong>{{ roomCode }}</strong>
          <small>
            {{
              qrSeat === null
                ? '座位已满'
                : qr
                  ? `扫码入座 ${qrSeat + 1} 号座`
                  : '暂无可扫码的局域网地址'
            }}
          </small>
        </div>
      </div>

      <div
        v-for="lane in lanes"
        :key="lane.position"
        class="ready-seat"
        :class="[`is-${lane.position}`, { 'is-empty': !lane.seat?.name }]"
        :data-seat-id="lane.id"
      >
        <template v-if="lane.seat?.name">
          <span class="ready-avatar">
            {{ initial(lane.seat.name) }}
            <span v-if="lane.seat.isBot" class="ready-avatar-bot"><RobotIcon /></span>
          </span>
          <span class="ready-seat-text">
            <strong>{{ lane.seat.name }}</strong>
            <span :class="{ 'is-ready': lane.seat.ready }">
              <AppIcon v-if="lane.seat.ready" name="check" />
              {{ seatState(lane.seat) }}
            </span>
          </span>
          <button
            v-if="isHost && v.canRemoveBot(lane.id)"
            class="ready-seat-action"
            type="button"
            :disabled="busy"
            :aria-label="`移除 ${lane.id + 1} 号座机器人`"
            title="移除机器人"
            @click="v.removeBot(lane.id)"
          >
            <AppIcon name="close" />
          </button>
        </template>
        <template v-else>
          <span class="ready-empty-title">
            <AppIcon name="plus" />
            空位 · {{ lane.id + 1 }} 号座
          </span>
          <span class="ready-empty-actions">
            <button type="button" :disabled="busy" @click="shareSeat(lane.id)">
              <AppIcon name="share" />
              邀请
            </button>
            <template v-if="isHost && v.canAddBot(lane.id)">
              <button
                type="button"
                :disabled="busy"
                :title="botTitle('easy')"
                @click="v.addBot(lane.id, { strength: 'easy' })"
              >
                <RobotIcon />
                易
              </button>
              <button
                type="button"
                :disabled="busy"
                :title="botTitle('strong')"
                @click="v.addBot(lane.id, { strength: 'strong' })"
              >
                <RobotIcon />
                强
              </button>
            </template>
          </span>
        </template>
      </div>

      <div class="ready-seat is-self" :class="{ 'is-ready': mySeat?.ready }">
        <span class="ready-avatar is-self">{{ initial(mySeat?.name) }}</span>
        <span class="ready-seat-text">
          <strong>{{ mySeat?.name ?? '我' }}</strong>
          <span :class="{ 'is-ready': mySeat?.ready }">
            <AppIcon v-if="mySeat?.ready" name="check" />
            {{ mySeat?.ready ? '已准备' : '未准备' }}
          </span>
        </span>
        <span v-if="isHost" class="ready-host-tag">
          <AppIcon name="crown" />
          房主
        </span>
      </div>
    </div>

    <aside class="ready-drawer" aria-label="本桌设置">
      <div class="ready-drawer-heading">
        <h2>本桌设置</h2>
        <button
          class="ready-drawer-close"
          type="button"
          aria-label="收起设置"
          @click="drawerOpen = false"
        >
          <AppIcon name="close" />
        </button>
      </div>
      <label class="ready-field">
        <span>我的昵称</span>
        <NicknameEditor
          :name="mySeat?.name ?? null"
          :busy="busy"
          @save="(name) => v.run(() => props.game.renameSelf(name))"
        />
      </label>
      <TurnTimerControl
        v-if="isHost"
        :seconds="state?.turnLimitSeconds ?? 0"
        :busy="busy"
        @change="(seconds) => v.run(() => props.game.setTurnTimer(seconds))"
      />
      <p v-else class="ready-fact">
        <span>回合倒计时</span>
        <strong>{{ turnLimitText }}</strong>
      </p>
      <SeatCountControl :game="props.game" />
      <div v-if="isHost && emptySeats.length" class="ready-field">
        <span>补位机器人</span>
        <span class="ready-segment" role="radiogroup" aria-label="补位机器人强度">
          <button
            type="button"
            role="radio"
            :aria-checked="fillStrength === 'easy'"
            @click="fillStrength = 'easy'"
          >
            轻松
          </button>
          <button
            type="button"
            role="radio"
            :aria-checked="fillStrength === 'strong'"
            @click="fillStrength = 'strong'"
          >
            挑战
          </button>
        </span>
      </div>
      <slot name="rules" />
      <p v-if="isHost && !v.automation.value.available" class="ready-note">
        {{ v.automation.value.message ?? '机器人暂不可用' }}
      </p>
      <p v-if="note" class="ready-note">{{ note }}</p>
    </aside>

    <footer class="ready-bar">
      <div class="ready-status">
        <p role="status">{{ copyState || v.startStatus.value }}</p>
        <input
          v-if="manualLink"
          class="invite-url phone-invite-url"
          type="text"
          readonly
          :value="inviteLink"
          aria-label="邀请链接"
          @focus="($event.target as HTMLInputElement).select()"
        />
      </div>
      <button
        class="button ready-settings-toggle"
        type="button"
        :aria-expanded="drawerOpen"
        @click="drawerOpen = !drawerOpen"
      >
        <AppIcon name="settings" />
        <span>设置</span>
      </button>
      <button
        class="button"
        :class="mySeat?.ready || autoPlay ? 'ghost' : 'primary'"
        type="button"
        :disabled="busy || !connected || autoPlay"
        @click="emit('ready')"
      >
        {{ readyLabel }}
      </button>
      <button
        v-if="isHost && emptySeats.length"
        class="button"
        :class="{ primary: mySeat?.ready || autoPlay }"
        type="button"
        :disabled="busy || !v.automation.value.available"
        @click="v.run(() => props.game.fillBots(fillStrength))"
      >
        <RobotIcon />
        机器人补齐
      </button>
      <button
        v-if="isHost"
        class="button primary ready-start"
        type="button"
        :disabled="busy || !v.canStart.value"
        @click="v.run(props.game.start)"
      >
        开始游戏
      </button>
    </footer>
  </section>
</template>
