import type { Ref } from 'vue';
import { isGameKind } from '../../shared/gameCatalog';
import { quickPhrase } from '../../shared/phrases';
import type {
  GameKind,
  PhraseMessage,
  RoomMode,
  RoomSummary,
  SeatRequestMessage,
  ServerMessage,
  Snapshot,
} from '../../shared/protocol';
import {
  forgetCredential,
  forgetRoom,
  normalizeCode,
  persistCredential,
  readSavedSession,
  type Credential,
  type Role,
  type SavedSession,
  type Stores,
} from '../sessionStore';
import { ServerError, type WaitingSeat } from './helpers';

export interface MessageHandlerContext {
  stores: Stores;
  state: Ref<Snapshot | null>;
  stateReceivedAt: Ref<number>;
  restoringSession: Ref<boolean>;
  gameKind: Ref<GameKind | null>;
  roomCode: Ref<string>;
  error: Ref<string>;
  roomInfo: Ref<RoomSummary | null>;
  seatRequest: Ref<SeatRequestMessage | null>;
  phrase: Ref<PhraseMessage | null>;
  savedSession: Ref<SavedSession | null>;
  getSession: () => Credential | null;
  getPendingName: () => string;
  clearPendingName: () => void;
  getLastInspectCode: () => string;
  clearLastInspectCode: () => void;
  getWaitingSeat: () => WaitingSeat | null;
  setWaitingSeat: (waiting: WaitingSeat | null) => void;
  applySession: (credential: Credential) => void;
  adoptName: (name: string) => void;
  syncMode: () => void;
  returnToHall: (notice: string) => void;
  markCurrentSocketResumed: () => void;
  pong: (id: string) => void;
  hasPending: (id: string) => boolean;
  settle: (id: string, failure: Error | null) => void;
  acceptHintMessage: (id: string, plays: unknown) => void;
}

/**
 * Dispatches incoming server WebSocket messages into `useGame`'s reactive state,
 * request settlement, and session lifecycle.
 */
export function createMessageHandler(ctx: MessageHandlerContext) {
  let phraseTimer: number | null = null;

  function applySnapshot(snapshot: Snapshot): void {
    ctx.stateReceivedAt.value = performance.now();
    ctx.state.value = snapshot;
    ctx.restoringSession.value = false;
    ctx.gameKind.value = snapshot.game;
    const credential = ctx.getSession();
    if (!credential) return;
    const roomMode: RoomMode = snapshot.roomMode === 'phone' ? 'phone' : 'tablet';
    // The server owns both facts. A legacy record that never carried `game` is backfilled here,
    // which is the only place a stored identity learns its kind.
    if (roomMode !== credential.roomMode || credential.game !== snapshot.game) {
      credential.roomMode = roomMode;
      credential.game = snapshot.game;
      const record = persistCredential(ctx.stores, credential);
      if (credential.role !== 'spectator') ctx.savedSession.value = record;
      ctx.syncMode();
    }
    if (credential.role !== 'player' || snapshot.selfSeat === null) return;
    const seat = snapshot.seats.find((entry) => entry.id === snapshot.selfSeat);
    if (seat && seat.name) ctx.adoptName(seat.name);
  }

  /** A pending request cannot survive the socket that carried it: the server drops it on close. */
  function cancelWaitingSeat(reason: string): void {
    const waiting = ctx.getWaitingSeat();
    ctx.setWaitingSeat(null);
    if (!waiting) return;
    const current = ctx.seatRequest.value;
    if (current && current.code === waiting.code && current.seatId === waiting.seatId) {
      ctx.seatRequest.value = { ...current, status: 'cancelled', message: reason };
    }
  }

  function handleMessage(raw: unknown): void {
    if (typeof raw !== 'string') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object') return;
    const message = parsed as ServerMessage;
    switch (message.type) {
      case 'pong': {
        ctx.pong(message.id);
        return;
      }
      case 'session': {
        const code = normalizeCode(message.code);
        const token = typeof message.token === 'string' ? message.token : '';
        if (!code || !token) return;
        const role: Role =
          message.role === 'table' || message.role === 'spectator' ? message.role : 'player';
        const seat =
          typeof message.seatId === 'number' && Number.isSafeInteger(message.seatId)
            ? message.seatId
            : null;
        const name = ctx.getPendingName() || ctx.getSession()?.name || '';
        // A session reply authenticates the current socket after create/join as well as resume.
        // Otherwise the first foreground refresh repeatedly resumes an already bound socket.
        ctx.markCurrentSocketResumed();
        ctx.setWaitingSeat(null);
        ctx.clearPendingName();
        ctx.seatRequest.value = null;
        ctx.clearLastInspectCode();
        ctx.roomInfo.value = null;
        ctx.applySession({
          code,
          token,
          role,
          seatId: seat,
          roomMode: message.roomMode === 'phone' ? 'phone' : 'tablet',
          ...(isGameKind(message.game) ? { game: message.game } : {}),
          ...(name && role !== 'spectator' ? { name } : {}),
        });
        return;
      }
      case 'state': {
        if (message.state && typeof message.state === 'object') applySnapshot(message.state);
        return;
      }
      case 'room-info': {
        const info = message.room;
        if (
          info &&
          typeof info.code === 'string' &&
          normalizeCode(info.code) === ctx.getLastInspectCode()
        )
          ctx.roomInfo.value = info;
        return;
      }
      case 'seat-request': {
        const code = normalizeCode(message.code);
        const status =
          message.status === 'pending'
            ? 'pending'
            : message.status === 'rejected'
              ? 'rejected'
              : 'cancelled';
        ctx.seatRequest.value = {
          type: 'seat-request',
          id: typeof message.id === 'string' ? message.id : '',
          requestId: typeof message.requestId === 'string' ? message.requestId : '',
          code,
          seatId: typeof message.seatId === 'number' ? message.seatId : 0,
          status,
          message: typeof message.message === 'string' ? message.message : '',
        };
        if (status !== 'pending') ctx.setWaitingSeat(null);
        return;
      }
      case 'phrase': {
        if (
          (message.seatId !== null && typeof message.seatId !== 'number') ||
          typeof message.text !== 'string'
        )
          return;
        const valid = quickPhrase(message.phraseId);
        if (!valid) return;
        ctx.phrase.value = {
          type: 'phrase',
          seatId: message.seatId,
          name: typeof message.name === 'string' ? message.name : '玩家',
          phraseId: valid.id,
          text: message.text,
          at: typeof message.at === 'number' ? message.at : Date.now(),
        };
        if (phraseTimer !== null) window.clearTimeout(phraseTimer);
        phraseTimer = window.setTimeout(() => {
          ctx.phrase.value = null;
          phraseTimer = null;
        }, 3600);
        return;
      }
      case 'hint': {
        if (typeof message.id === 'string') ctx.acceptHintMessage(message.id, message.plays);
        return;
      }
      case 'dissolved': {
        const code = normalizeCode(typeof message.code === 'string' ? message.code : '');
        if (code && ctx.roomCode.value && code !== ctx.roomCode.value) return;
        const credential = ctx.getSession();
        ctx.returnToHall(
          typeof message.message === 'string' && message.message
            ? message.message
            : '房间已被房主解散',
        );
        if (credential) forgetCredential(ctx.stores, credential);
        if (code) forgetRoom(ctx.stores, code);
        ctx.savedSession.value = readSavedSession(ctx.stores);
        return;
      }
      case 'ack': {
        if (typeof message.id === 'string') ctx.settle(message.id, null);
        return;
      }
      case 'error': {
        const text =
          typeof message.message === 'string' && message.message
            ? message.message
            : '服务器返回错误';
        const code = typeof message.code === 'string' && message.code ? message.code : null;
        if (typeof message.id === 'string' && ctx.hasPending(message.id))
          ctx.settle(message.id, new ServerError(text, code));
        else ctx.error.value = text;
        return;
      }
      default:
        return;
    }
  }

  function clearPhraseTimer(): void {
    if (phraseTimer !== null) {
      window.clearTimeout(phraseTimer);
      phraseTimer = null;
    }
  }

  return {
    cancelWaitingSeat,
    handleMessage,
    clearPhraseTimer,
  };
}
