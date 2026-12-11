import { computed, getCurrentScope, onScopeDispose, ref, watch } from 'vue';
import type {
  GameKind,
  PhraseMessage,
  RoomSummary,
  SeatRequestMessage,
  Snapshot,
} from '../shared/protocol';
import {
  browserStores,
  forgetCredential,
  persistCredential,
  readIntent,
  readSavedSession,
  resolveCredential,
  writeTabCredential,
  type Credential,
  type SavedSession,
} from './sessionStore';
import { attachGameSounds } from './sound';
import { HAPTIC_TURN, vibrate } from './haptics';
import { paodekuaiSelection } from './paodekuaiSelection';
import {
  DEFINITIVE_CODES,
  RESUME_TIMEOUT_MS,
  SUPERSEDED_CLOSE_CODE,
  ServerError,
  TransportError,
  isLoopbackHost,
  type Mode,
  type WaitingSeat,
} from './game/helpers';
import { createSocketTransport } from './game/socketTransport';
import { createGameActions } from './game/gameActions';
import { createCardHints } from './game/hints';
import { createMessageHandler } from './game/messageHandler';
import {
  buildInviteUrl,
  clearUrlIntent,
  fetchInviteBase,
  resolveMode,
  syncUrl,
} from './game/urlState';

export { isLoopbackHost };

/**
 * Orchestrates live game state, session credentials, reconnect/resume, and command dispatch
 * for all table, hand, and board screens.
 */
export function useGame() {
  const state = ref<Snapshot | null>(null);
  const stateReceivedAt = ref(0);
  // Synthesized table audio: accepted plays, 不要, your-turn chime, tribute bell, win/lose.
  attachGameSounds(state);
  // A real change of turn (or a new deal) is the only moment that earns a haptic pulse; ordinary
  // snapshots such as renames must stay silent.
  watch(state, (snapshot, previous) => {
    const becameMyTurn =
      snapshot !== null &&
      previous !== null &&
      snapshot.role === 'player' &&
      snapshot.selfSeat !== null &&
      snapshot.turn === snapshot.selfSeat &&
      (previous.turn !== snapshot.turn || previous.phase !== snapshot.phase);
    if (becameMyTurn) vibrate(HAPTIC_TURN);
  });

  const connected = ref(false);
  const restoringSession = ref(false);
  const busy = ref(false);
  const error = ref('');
  const mode = ref<Mode>('home');
  const roomCode = ref('');
  const seatId = ref<number | null>(null);
  const inviteBase = ref(location.origin);
  const selected = ref<string[]>([]);
  const paodekuaiSelectionState = computed(() => {
    const snapshot = state.value;
    return snapshot?.game === 'paodekuai' ? paodekuaiSelection(snapshot, selected.value) : null;
  });
  /** Read-only public preview of a room the user asked to inspect. */
  const roomInfo = ref<RoomSummary | null>(null);
  /** Latest answer to this client's own seat-replacement request. */
  const seatRequest = ref<SeatRequestMessage | null>(null);
  /** Latest quick phrase shown as a short-lived table banner; never part of game state. */
  const phrase = ref<PhraseMessage | null>(null);
  /** Resumable identity of this browser, without its secret; null when nothing is resumable. */
  const savedSession = ref<SavedSession | null>(null);
  /**
   * Kind of the room this client is bound to, as last confirmed by the server. Null while nothing
   * is confirmed, so no screen renders a Guandan board from a merely remembered Doudizhu room.
   */
  const gameKind = ref<GameKind | null>(null);
  const boardAiSetupRequested = ref(false);

  let session: Credential | null = null;
  let resumePass: Promise<ServerError | null> | null = null;
  let lastHandSignature = '';
  let lastPhaseSignature = '';
  let lastTurnSignature: number | null = null;
  let lastPlaySignature = '';
  let waitingSeat: WaitingSeat | null = null;
  let pendingName = '';
  let lastInspectCode = '';
  const stores = browserStores();

  const transport = createSocketTransport({
    connected,
    busy,
    hasSession: () => session !== null,
    onOpen: (ws) => resumeOnSocket(ws),
    onMessage: (raw) => messages.handleMessage(raw),
    onClose: (code) => {
      messages.cancelWaitingSeat('连接已断开，请重新申请');
      // 4000 = the server superseded this socket because another window/device resumed the seat.
      // Reconnecting would only supersede that newer window in return, so give the seat up here.
      if (code === SUPERSEDED_CLOSE_CODE && session) {
        returnToHall('这个座位已在另一个窗口或设备继续，本窗口已退出。可点击“继续牌局”重新进入。');
      }
    },
    onOnlineResume: () => {
      void resumeSession();
    },
  });

  const hints = createCardHints({
    state,
    selected,
    error,
    hasPending: transport.hasPending,
    request: transport.request,
  });

  const messages = createMessageHandler({
    stores,
    state,
    stateReceivedAt,
    restoringSession,
    gameKind,
    roomCode,
    error,
    roomInfo,
    seatRequest,
    phrase,
    savedSession,
    getSession: () => session,
    getPendingName: () => pendingName,
    clearPendingName: () => {
      pendingName = '';
    },
    getLastInspectCode: () => lastInspectCode,
    clearLastInspectCode: () => {
      lastInspectCode = '';
    },
    getWaitingSeat: () => waitingSeat,
    setWaitingSeat: (waiting) => {
      waitingSeat = waiting;
    },
    applySession,
    adoptName,
    syncMode,
    returnToHall,
    markCurrentSocketResumed: () => transport.markSocketResumed(transport.getSocket()),
    pong: transport.pong,
    hasPending: transport.hasPending,
    settle: transport.settle,
    acceptHintMessage: hints.acceptHintMessage,
  });

  /* ---- identity & session ---- */

  function syncMode(): void {
    mode.value = resolveMode(session);
  }

  function beginSwitch(keepPreviewFor?: string): void {
    restoringSession.value = false;
    waitingSeat = null;
    seatRequest.value = null;
    lastInspectCode = '';
    if (roomInfo.value?.code !== keepPreviewFor) roomInfo.value = null;
    pendingName = '';
    error.value = '';
    state.value = null;
    gameKind.value = null;
    selected.value = [];
    lastHandSignature = '';
    lastPhaseSignature = '';
  }

  function applySession(credential: Credential): void {
    if (session?.role === 'spectator' && credential.role === 'player') {
      forgetCredential(stores, session);
      state.value = null;
    }
    session = credential;
    const record = persistCredential(stores, credential);
    savedSession.value = credential.role === 'spectator' ? readSavedSession(stores) : record;
    gameKind.value = credential.game ?? null;
    roomCode.value = credential.code;
    seatId.value = credential.seatId;
    error.value = '';
    syncUrl(session);
    syncMode();
  }

  /**
   * The server rejected this identity for good (revoked token / vanished room). Drop the
   * credential, keep an actionable message, and fall back to the URL intent so a seat invite
   * still lands on the join / replacement screen.
   */
  function dropIdentity(credential: Credential, failure: ServerError): void {
    forgetCredential(stores, credential);
    if (session === credential) {
      session = null;
      restoringSession.value = false;
      state.value = null;
      gameKind.value = null;
      selected.value = [];
      lastHandSignature = '';
      lastPhaseSignature = '';
      waitingSeat = null;
      seatRequest.value = null;
    }
    savedSession.value = readSavedSession(stores);
    error.value =
      failure.code === 'ROOM_NOT_FOUND'
        ? '房间不存在或已过期，请重新创建或加入'
        : credential.role === 'spectator'
          ? '旁观凭证已失效，请重新旁观'
          : '本机凭证已失效，请重新加入或向房主申请替换座位';
    syncMode();
  }

  /** The snapshot's seat name is authoritative; keep the saved record in step with it. */
  function adoptName(name: string): void {
    if (!session || !name || session.name === name) return;
    session.name = name;
    savedSession.value = persistCredential(stores, session);
  }

  /**
   * Drop this tab back to the hall without touching durable seat credentials, so "继续牌局" can
   * take the seat back later. Used by 返回大厅 and by a socket the server superseded.
   */
  function returnToHall(notice: string): void {
    transport.clearReconnectTimer();
    session = null;
    restoringSession.value = false;
    waitingSeat = null;
    seatRequest.value = null;
    lastInspectCode = '';
    roomInfo.value = null;
    pendingName = '';
    state.value = null;
    gameKind.value = null;
    selected.value = [];
    lastHandSignature = '';
    lastPhaseSignature = '';
    roomCode.value = '';
    seatId.value = null;
    // This tab forgets the room; the durable seat credential stays for a later resume.
    writeTabCredential(stores.tab, null);
    transport.closeSocket();
    clearUrlIntent();
    savedSession.value = readSavedSession(stores);
    error.value = notice;
    syncMode();
  }

  /* ---- resume ---- */

  function resumeOnSocket(ws: WebSocket | null): void {
    if (!session || !ws || resumePass || transport.isResumedSocket(ws)) return;
    transport.markSocketResumed(ws);
    void resumeSession();
  }

  function resumeSession(): Promise<ServerError | null> {
    if (resumePass) return resumePass;
    const pass = runResumePass().then((result) => {
      resumePass = null;
      const current = transport.getSocket();
      if (session && current && !transport.isResumedSocket(current)) void resumeSession();
      return result;
    });
    resumePass = pass;
    return pass;
  }

  async function runResumePass(): Promise<ServerError | null> {
    const credential = session;
    if (!credential || transport.isDisposed()) return null;
    try {
      await transport.request(
        'resume',
        { code: credential.code, token: credential.token },
        RESUME_TIMEOUT_MS,
      );
      return null;
    } catch (caught) {
      if (transport.isDisposed() || session !== credential) return null;
      if (caught instanceof TransportError) {
        if (transport.isSocketOpen()) {
          transport.closeSocket();
          transport.scheduleReconnect();
        }
        return null;
      }
      if (
        caught instanceof ServerError &&
        caught.code !== null &&
        DEFINITIVE_CODES[caught.code] === true
      ) {
        dropIdentity(credential, caught);
        return caught;
      }
      error.value = caught instanceof Error ? caught.message : '恢复会话失败';
      return null;
    }
  }

  /** Resume a known identity and report a definitive rejection to the caller. */
  async function bindResume(credential: Credential): Promise<void> {
    await transport.waitForOpen();
    const background = resumePass;
    transport.markSocketResumed(transport.getSocket());
    session = credential;
    restoringSession.value = true;
    roomCode.value = credential.code;
    seatId.value = credential.seatId;
    syncMode();
    // A pass for the previous identity must end before this credential gets its own.
    if (background) await background;
    const failure = await resumeSession();
    if (failure) throw failure;
  }

  /* ---- state waiter & commands ---- */

  function waitForRoomState(code: string, accepts: (snapshot: Snapshot) => boolean): Promise<void> {
    const snapshot = state.value;
    if (snapshot?.code === code && accepts(snapshot)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        stop();
        reject(new TransportError('房间状态同步超时，可在房间中继续准备'));
      }, RESUME_TIMEOUT_MS);
      const stop = watch([state, mode], ([next, currentMode]) => {
        if (currentMode === 'home' || (next && next.code !== code)) {
          window.clearTimeout(timer);
          stop();
          reject(new Error('已离开练习房间'));
          return;
        }
        if (next?.code === code && accepts(next)) {
          window.clearTimeout(timer);
          stop();
          resolve();
        }
      });
    });
  }

  const actions = createGameActions({
    stores,
    state,
    busy,
    error,
    roomCode,
    seatId,
    selected,
    roomInfo,
    seatRequest,
    savedSession,
    boardAiSetupRequested,
    getSession: () => session,
    setPendingName: (name) => {
      pendingName = name;
    },
    setLastInspectCode: (code) => {
      lastInspectCode = code;
    },
    setWaitingSeat: (waiting) => {
      waitingSeat = waiting;
    },
    beginSwitch,
    bindResume,
    returnToHall,
    setWorkflowBusy: transport.setWorkflowBusy,
    waitForRoomState,
    request: transport.request,
  });

  function clearError(): void {
    error.value = '';
  }

  watch(state, (snapshot) => {
    const hand = snapshot && Array.isArray(snapshot.hand) ? snapshot.hand : [];
    const handSignature = hand.map((card) => card.id).join(',');
    const phaseSignature = snapshot ? snapshot.phase : '';
    const handChanged = handSignature !== lastHandSignature;
    const phaseChanged = phaseSignature !== lastPhaseSignature;
    const turn = snapshot?.turn ?? null;
    const turnChanged = turn !== lastTurnSignature;
    const last = snapshot?.lastPlay;
    const playSignature = last
      ? `${last.seatId}|${last.kind}|${last.cards.map((card) => card.id).join(',')}`
      : '';
    const playChanged = playSignature !== lastPlaySignature;
    lastHandSignature = handSignature;
    lastPhaseSignature = phaseSignature;
    lastTurnSignature = turn;
    lastPlaySignature = playSignature;
    // A hint is tied to one exact turn and cursor; never carry it into another decision.
    if (phaseChanged || handChanged || turnChanged || playChanged) hints.resetHints();
    if (phaseChanged || handChanged) {
      hints.clearSelection();
      return;
    }
    if (selected.value.length > 0) {
      const live = new Set(hand.map((card) => card.id));
      const pruned = selected.value.filter((id) => live.has(id));
      if (pruned.length !== selected.value.length) selected.value = pruned;
    }
  });

  /* ---- teardown & boot ---- */

  function dispose(): void {
    messages.clearPhraseTimer();
    transport.dispose();
  }

  const intent = readIntent(new URLSearchParams(location.search));
  roomCode.value = intent.code;
  seatId.value = intent.seat;
  const initial = resolveCredential(intent, stores);
  if (initial) {
    session = initial;
    restoringSession.value = true;
    roomCode.value = initial.code;
    seatId.value = initial.seatId;
  } else if (intent.view === 'table') {
    error.value = intent.code ? '未找到主持凭证，请重新创建房间' : '缺少房间号，请重新创建房间';
  }
  savedSession.value = readSavedSession(stores);
  syncMode();
  transport.ensureSocket();
  if (!initial && intent.code && intent.view === 'spectator') {
    void actions.spectateRoom(intent.code).catch((failure) => {
      error.value = failure instanceof Error ? failure.message : '无法旁观房间';
    });
  }
  void fetchInviteBase(location.origin).then((base) => {
    inviteBase.value = base;
  });
  transport.bindListeners();
  if (getCurrentScope()) onScopeDispose(dispose);

  return {
    ...actions,
    boardAiSetupRequested,
    state,
    stateReceivedAt,
    connected,
    restoringSession,
    reconnectNow: transport.reconnectNow,
    busy,
    error,
    mode,
    roomCode,
    seatId,
    inviteBase,
    selected,
    paodekuaiSelectionState,
    hintPlays: hints.hintPlays,
    hintIndex: hints.hintIndex,
    requestHint: hints.requestHint,
    nextHint: hints.nextHint,
    roomInfo,
    seatRequest,
    phrase,
    savedSession,
    gameKind,
    toggleCard: hints.toggleCard,
    clearSelection: hints.clearSelection,
    clearError,
    inviteUrl: (seat: number | null) => buildInviteUrl(inviteBase.value, roomCode.value, seat),
  };
}

/** Controller surface handed to screens; `ReturnType` keeps it in step with useGame itself. */
export type GameController = ReturnType<typeof useGame>;
