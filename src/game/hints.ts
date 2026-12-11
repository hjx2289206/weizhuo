import { ref, watch, type Ref } from 'vue';
import type { ClientMessageType, ClientPayload, HintPlay, Snapshot } from '../../shared/protocol';
import { receivesGameAudio, sfx } from '../sound';
import { REQUEST_TIMEOUT_MS, newId } from './helpers';

export interface CardHintsOptions {
  state: Ref<Snapshot | null>;
  selected: Ref<string[]>;
  error: Ref<string>;
  hasPending: (id: string) => boolean;
  request: (
    type: ClientMessageType,
    payload: ClientPayload,
    timeoutMs?: number,
    id?: string,
  ) => Promise<void>;
}

/**
 * Manages server-requested play suggestions (including Paodekuai turn-token validation)
 * and local card selection state.
 */
export function createCardHints(options: CardHintsOptions) {
  const { state, selected, error, hasPending, request } = options;

  /** Latest private hint list and its cycling cursor. */
  const hintPlays = ref<HintPlay[]>([]);
  const hintIndex = ref(0);
  let hintRequestInFlight = false;
  let paodekuaiHintRequest: { id: string; turn: string | null } | null = null;

  function paodekuaiHintTurn(snapshot: Snapshot | null): string | null {
    if (
      snapshot?.game !== 'paodekuai' ||
      snapshot.phase !== 'playing' ||
      snapshot.role !== 'player' ||
      snapshot.selfSeat === null ||
      snapshot.turn !== snapshot.selfSeat
    )
      return null;
    const last = snapshot.lastPlay;
    return JSON.stringify([
      snapshot.code,
      snapshot.dealAnimation?.id,
      snapshot.selfSeat,
      snapshot.trickStartIndex,
      snapshot.tablePlays.length,
      last?.seatId,
      last?.kind,
      last?.cards.map((card) => card.id),
      snapshot.hand.map((card) => card.id),
    ]);
  }

  watch(
    () => paodekuaiHintTurn(state.value),
    (turn, previous) => {
      if (turn === previous) return;
      if (paodekuaiHintRequest) paodekuaiHintRequest.turn = null;
      hintPlays.value = [];
      hintIndex.value = 0;
    },
    { flush: 'sync' },
  );

  /** Select one server suggestion without submitting it. The player still presses 出牌. */
  function applyHintAt(index: number): void {
    const play = hintPlays.value[index];
    if (!play) return;
    selected.value = play.cards.slice();
    hintIndex.value = index;
    if (receivesGameAudio(state.value)) sfx('select');
  }

  function acceptHintMessage(id: string, rawPlays: unknown): void {
    const snapshot = state.value;
    if (snapshot?.game === 'paodekuai' || paodekuaiHintRequest?.id === id) {
      if (
        paodekuaiHintRequest?.id !== id ||
        paodekuaiHintRequest.turn === null ||
        !hasPending(id) ||
        paodekuaiHintRequest.turn !== paodekuaiHintTurn(snapshot)
      )
        return;
      paodekuaiHintRequest.turn = null;
    }
    const live = new Set(snapshot?.hand.map((card) => card.id) ?? []);
    const plays = Array.isArray(rawPlays)
      ? rawPlays.filter(
          (play): play is HintPlay =>
            Boolean(play) &&
            typeof play === 'object' &&
            Array.isArray((play as HintPlay).cards) &&
            (play as HintPlay).cards.length > 0 &&
            (play as HintPlay).cards.every(
              (cardId: unknown) => typeof cardId === 'string' && live.has(cardId),
            ),
        )
      : [];
    // A hint computed for an older turn or a hand that has since changed is discarded rather
    // than selecting cards the player no longer owns.
    const canApply =
      snapshot != null &&
      snapshot.role === 'player' &&
      snapshot.phase === 'playing' &&
      snapshot.turn === snapshot.selfSeat;
    hintPlays.value = canApply ? plays : [];
    hintIndex.value = 0;
    if (!canApply) return;
    if (plays.length === 0) {
      const mustFollow =
        snapshot.lastPlay != null && snapshot.lastPlay.seatId !== snapshot.selfSeat;
      error.value = mustFollow
        ? snapshot.game === 'paodekuai'
          ? '没有能管的牌，可以不要'
          : '没有能管上的牌，只能不出'
        : '暂时没有可提示的出牌';
      return;
    }
    applyHintAt(0);
  }

  /**
   * Ask the authority for legal plays. Only one request is in flight; the reply is delivered as a
   * `hint` message and applied there, so a slow answer can never overwrite a newer selection.
   */
  async function requestHint(): Promise<void> {
    if (hintRequestInFlight) return;
    const turn = paodekuaiHintTurn(state.value);
    if (state.value?.game === 'paodekuai' && turn === null) return;
    const hint = turn === null ? null : { id: newId(), turn };
    paodekuaiHintRequest = hint;
    hintRequestInFlight = true;
    try {
      await request('hint', {}, REQUEST_TIMEOUT_MS, hint?.id);
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message : typeof caught === 'string' ? caught : '';
      if (message && !error.value) error.value = message;
    } finally {
      if (paodekuaiHintRequest === hint) paodekuaiHintRequest = null;
      hintRequestInFlight = false;
    }
  }

  /** One button: fetch once, then cycle through the ordered suggestions. */
  function nextHint(): void {
    if (hintPlays.value.length <= 1) {
      void requestHint();
      return;
    }
    applyHintAt((hintIndex.value + 1) % hintPlays.value.length);
  }

  function toggleCard(id: string): void {
    const snapshot = state.value;
    if (snapshot && snapshot.role === 'player' && !snapshot.hand.some((card) => card.id === id))
      return;
    const current = selected.value;
    const index = current.indexOf(id);
    selected.value = index >= 0 ? current.filter((entry) => entry !== id) : [...current, id];
    if (receivesGameAudio(snapshot)) sfx('select');
  }

  function clearSelection(): void {
    if (selected.value.length > 0) selected.value = [];
  }

  function resetHints(): void {
    hintPlays.value = [];
    hintIndex.value = 0;
  }

  return {
    hintPlays,
    hintIndex,
    acceptHintMessage,
    requestHint,
    nextHint,
    toggleCard,
    clearSelection,
    resetHints,
  };
}
