<script setup lang="ts">
import { ref, watch } from 'vue';
import QRCode from 'qrcode';
import type { Seat } from '../../shared/protocol';
import AppIcon from './AppIcon.vue';

const props = defineProps<{
  seat: Seat | null;
  inviteUrl: string;
}>();

const emit = defineEmits<{
  close: [];
}>();

const qrData = ref('');
const copyState = ref('复制链接');
const urlInput = ref<HTMLInputElement | null>(null);

watch(
  () => [props.seat?.id ?? null, props.inviteUrl] as const,
  ([seatId, link]) => {
    qrData.value = '';
    copyState.value = '复制链接';
    if (seatId === null || !link) return;
    QRCode.toDataURL(link, {
      margin: 1,
      width: 420,
      color: { dark: '#193c34', light: '#fffdf5' },
    })
      .then((data) => {
        if (props.seat?.id === seatId && props.inviteUrl === link) qrData.value = data;
      })
      .catch(() => {
        if (props.seat?.id === seatId && props.inviteUrl === link)
          copyState.value = '二维码生成失败';
      });
  },
  { immediate: true },
);

function selectInviteInput(): void {
  urlInput.value?.select();
}

async function copyInvite(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.inviteUrl);
    copyState.value = '已复制';
  } catch {
    selectInviteInput();
    copyState.value = '请手动复制';
  }
}
</script>

<template>
  <div v-if="seat" class="modal-backdrop" @click.self="emit('close')">
    <div
      class="invite-dialog"
      role="dialog"
      aria-modal="true"
      :aria-label="`${seat.id + 1} 号座邀请`"
    >
      <div class="dialog-heading">
        <div>
          <p class="eyebrow">Seat Invite</p>
          <h2>{{ seat.id + 1 }} 号座</h2>
        </div>
        <button class="icon-button" type="button" aria-label="关闭" @click="emit('close')">
          <AppIcon name="close" />
        </button>
      </div>
      <img v-if="qrData" class="qr-image" :src="qrData" :alt="`${seat.id + 1} 号座邀请二维码`" />
      <input
        ref="urlInput"
        class="invite-url"
        type="text"
        readonly
        :value="inviteUrl"
        aria-label="邀请链接"
        @focus="selectInviteInput"
      />
      <button class="button primary" type="button" @click="copyInvite">{{ copyState }}</button>
      <p class="dialog-footnote">手机需与平板连接同一 Wi-Fi，扫码后选择座位与昵称即可入座。</p>
    </div>
  </div>
</template>
