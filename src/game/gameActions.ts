import type { Ref } from 'vue';
import type { BoardAnalyzeAction } from '../../shared/boardAnalysis';
import { isBoardAiGame, type BoardAiDifficulty, type BoardAiGame } from '../../shared/boardAi';
import type { BoardClockPreset } from '../../shared/boardClock';
import type { BoardUndoClientAction } from '../../shared/boardUndo';
import type { ChessPromotion } from '../../shared/chess';
import { isBoardGame, isGameKind } from '../../shared/gameCatalog';
import type { PaodekuaiOptions } from '../../shared/paodekuai';
import { quickPhrase } from '../../shared/phrases';
import type {
  ClientMessageType,
  ClientPayload,
  GameKind,
  Position,
  RoomMode,
  RoomSummary,
  SeatRequestMessage,
  Snapshot,
} from '../../shared/protocol';
import type { GomokuRule } from '../../shared/stones';
import {
  forgetRoom,
  normalizeCode,
  persistCredential,
  readRoomRecord,
  readRoomToken,
  readSavedSession,
  resolveCredential,
  type Credential,
  type SavedSession,
  type Stores,
} from '../sessionStore';
import { ServerError, clamp01, isBidValue, type WaitingSeat } from './helpers';

export interface GameActionsContext {
  stores: Stores;
  state: Ref<Snapshot | null>;
  busy: Ref<boolean>;
  error: Ref<string>;
  roomCode: Ref<string>;
  seatId: Ref<number | null>;
  selected: Ref<string[]>;
  roomInfo: Ref<RoomSummary | null>;
  seatRequest: Ref<SeatRequestMessage | null>;
  savedSession: Ref<SavedSession | null>;
  boardAiSetupRequested: Ref<boolean>;
  getSession: () => Credential | null;
  setPendingName: (name: string) => void;
  setLastInspectCode: (code: string) => void;
  setWaitingSeat: (waiting: WaitingSeat | null) => void;
  beginSwitch: (keepPreviewFor?: string) => void;
  bindResume: (credential: Credential) => Promise<void>;
  returnToHall: (notice: string) => void;
  setWorkflowBusy: (active: boolean) => void;
  waitForRoomState: (code: string, accepts: (snapshot: Snapshot) => boolean) => Promise<void>;
  request: (
    type: ClientMessageType,
    payload: ClientPayload,
    timeoutMs?: number,
    id?: string,
  ) => Promise<void>;
}

/**
 * Creates the typed room, board-game, and card-table command methods bound to `useGame`'s
 * session and transport context.
 */
export function createGameActions(ctx: GameActionsContext) {
  const {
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
    request,
  } = ctx;

  async function sendCommand(type: ClientMessageType, payload: ClientPayload): Promise<void> {
    error.value = '';
    await request(type, payload);
  }

  /* ---- room & identity ---- */

  async function createRoom(options: {
    game: GameKind;
    roomMode: RoomMode;
    name?: string;
  }): Promise<void> {
    // An unknown kind is refused outright: guessing here would open a Doudizhu room under a wrong name.
    const game = options?.game;
    if (!isGameKind(game)) throw new Error('请选择要创建的游戏');
    const roomMode: RoomMode = options && options.roomMode === 'phone' ? 'phone' : 'tablet';
    const name = typeof options?.name === 'string' ? options.name.trim() : '';
    // A phone table has no separate big screen, so the creator needs a visible name up front.
    if (roomMode === 'phone' && !name) throw new Error('请输入昵称');
    if (ctx.getSession()) throw new Error('请先返回大厅再开新房间');
    ctx.beginSwitch();
    ctx.setPendingName(name);
    const payload: { game: GameKind; roomMode: RoomMode; name?: string } = { game, roomMode };
    if (name) payload.name = name;
    try {
      await request('create', payload);
    } catch (caught) {
      ctx.setPendingName('');
      throw caught;
    }
  }

  async function joinRoom(code: string, seat: number, name: string): Promise<void> {
    const room = normalizeCode(code);
    const nickname = name.trim();
    if (!room) throw new Error('请输入房间号');
    if (!Number.isSafeInteger(seat) || seat < 0) throw new Error('请选择座位');
    if (!nickname) throw new Error('请输入昵称');
    const session = ctx.getSession();
    const watchingHere = session?.role === 'spectator' && session.code === room;
    if (session && !watchingHere) throw new Error('请先返回大厅再切换房间');
    if (!watchingHere) ctx.beginSwitch(room);
    // Owned seat: resume that exact identity instead of asking the server to give the seat away.
    const token = watchingHere ? null : readRoomToken(stores.durable, room, 'player', seat);
    if (token) {
      const record = readRoomRecord(stores.durable, room);
      await ctx.bindResume({
        code: room,
        token,
        role: 'player',
        seatId: seat,
        roomMode: record && record.roomMode === 'phone' ? 'phone' : 'tablet',
        ...(record && record.name ? { name: record.name } : {}),
      });
      return;
    }
    ctx.setPendingName(nickname);
    try {
      await request('join', { code: room, seatId: seat, name: nickname });
    } catch (caught) {
      ctx.setPendingName('');
      if (caught instanceof ServerError && caught.code === 'ROOM_NOT_FOUND')
        forgetRoom(stores, room);
      throw caught;
    }
  }

  async function spectateRoom(code: string): Promise<void> {
    const room = normalizeCode(code);
    if (!room) throw new Error('请输入房间号');
    if (ctx.getSession()) throw new Error('请先返回大厅再切换房间');
    ctx.beginSwitch(room);
    const remembered = resolveCredential({ code: room, seat: null, view: 'spectator' }, stores);
    if (remembered) {
      try {
        await ctx.bindResume(remembered);
        return;
      } catch (failure) {
        if (!(failure instanceof ServerError) || failure.code !== 'INVALID_CREDENTIAL')
          throw failure;
      }
    }
    await request('spectate', { code: room });
  }

  async function setSpectatorPhrases(enabled: boolean): Promise<void> {
    await request('spectatorPhrases', { enabled });
  }

  async function inspectRoom(code: string): Promise<void> {
    const room = normalizeCode(code);
    if (!room) throw new Error('请输入房间号');
    error.value = '';
    ctx.setLastInspectCode(room);
    if (roomInfo.value?.code !== room) roomInfo.value = null;
    await request('inspect', { code: room });
  }

  /** Ask the host of `code` to hand seat `seat` to this client. No session, hence no cards. */
  async function requestSeat(code: string, seat: number, name: string): Promise<void> {
    const room = normalizeCode(code);
    const nickname = name.trim();
    if (!room) throw new Error('请输入房间号');
    if (!Number.isSafeInteger(seat) || seat < 0) throw new Error('请选择座位');
    if (!nickname) throw new Error('请输入昵称');
    const session = ctx.getSession();
    if (session && !(session.role === 'spectator' && session.code === room))
      throw new Error('请先返回大厅再申请座位');
    error.value = '';
    if (roomInfo.value?.code !== room) roomInfo.value = null;
    seatRequest.value = null;
    ctx.setWaitingSeat({ code: room, seatId: seat });
    ctx.setPendingName(nickname);
    try {
      await request('requestSeat', { code: room, seatId: seat, name: nickname });
    } catch (caught) {
      ctx.setWaitingSeat(null);
      ctx.setPendingName('');
      if (caught instanceof ServerError && caught.code === 'ROOM_NOT_FOUND')
        forgetRoom(stores, room);
      throw caught;
    }
  }

  async function decideSeatRequest(requestId: string, approve: boolean): Promise<void> {
    if (!ctx.getSession()) throw new Error('尚未加入房间');
    if (state.value?.isHost !== true) throw new Error('只有房主可以处理替换申请');
    const id = requestId.trim();
    if (!id) throw new Error('该申请已失效');
    await sendCommand('decideSeat', { requestId: id, approve: approve === true });
  }

  async function renameSelf(name: string): Promise<void> {
    const nickname = name.trim();
    if (!nickname) throw new Error('请输入昵称');
    const session = ctx.getSession();
    if (!session) throw new Error('尚未加入房间');
    await sendCommand('rename', { name: nickname });
    if (ctx.getSession() === session && session.name !== nickname) {
      session.name = nickname;
      savedSession.value = persistCredential(stores, session);
    }
  }

  /** Re-enter the room this browser was last in, using its stored seat credential. */
  async function resumeLastRoom(): Promise<void> {
    if (ctx.getSession()) throw new Error('请先返回大厅');
    const record = savedSession.value ?? readSavedSession(stores);
    if (!record) throw new Error('没有可恢复的房间');
    const token = readRoomToken(stores.durable, record.code, record.role, record.seatId);
    if (!token) {
      savedSession.value = readSavedSession(stores);
      throw new Error('本机没有该房间的凭证，请重新加入');
    }
    ctx.beginSwitch();
    await ctx.bindResume({ ...record, token });
  }

  /** Temporary detach: the server keeps the seat, this tab keeps the credential. */
  function leaveRoom(): void {
    ctx.returnToHall('');
  }

  /* ---- board games ---- */

  async function junqiSetup(
    action: 'shuffle' | 'confirm' | 'swap',
    from?: number,
    to?: number,
  ): Promise<void> {
    await sendCommand('junqiSetup', {
      action,
      ...(from !== undefined ? { from } : {}),
      ...(to !== undefined ? { to } : {}),
    });
  }

  async function junqiMove(from: number, to: number): Promise<void> {
    await sendCommand('junqiMove', { from, to });
  }

  async function junqiResign(): Promise<void> {
    await sendCommand('junqiResign', {});
  }

  async function setJunqiMode(variant: 'two' | 'four'): Promise<void> {
    await sendCommand('junqiMode', { variant });
  }

  async function boardAnalyze(action: BoardAnalyzeAction): Promise<void> {
    await sendCommand('boardAnalyze', { action });
  }

  async function configureBoardAi(
    enabled: boolean,
    side: 0 | 1 = 1,
    difficulty: BoardAiDifficulty = 'normal',
  ): Promise<void> {
    await sendCommand('boardAi', { enabled, side, difficulty });
  }

  async function retryBoardAi(): Promise<void> {
    await sendCommand('boardAiRetry', {});
  }

  async function createBoardPractice(game: BoardAiGame, name: string): Promise<void> {
    if (busy.value) return;
    ctx.setWorkflowBusy(true);
    try {
      await createRoom({ game, roomMode: 'phone', name });
      await ctx.waitForRoomState(
        roomCode.value,
        (snapshot) => snapshot.isHost && snapshot.phase === 'lobby',
      );
      boardAiSetupRequested.value = true;
    } finally {
      ctx.setWorkflowBusy(false);
    }
  }

  async function chessMove(from: number, to: number, promotion?: ChessPromotion): Promise<void> {
    await sendCommand('chessMove', { from, to, ...(promotion ? { promotion } : {}) });
  }

  async function chessResign(side?: 0 | 1): Promise<void> {
    await sendCommand('chessResign', side === undefined ? {} : { side });
  }

  async function chessDraw(
    action: 'offer' | 'accept' | 'decline' | 'agree',
    side?: 0 | 1,
  ): Promise<void> {
    await sendCommand('chessDraw', { action, ...(side === undefined ? {} : { side }) });
  }

  async function xiangqiMove(from: number, to: number): Promise<void> {
    await sendCommand('xiangqiMove', { from, to });
  }

  async function xiangqiResign(side?: 0 | 1): Promise<void> {
    await sendCommand('xiangqiResign', side === undefined ? {} : { side });
  }

  async function xiangqiDraw(
    action: 'offer' | 'accept' | 'decline' | 'agree',
    side?: 0 | 1,
  ): Promise<void> {
    await sendCommand('xiangqiDraw', { action, ...(side === undefined ? {} : { side }) });
  }

  async function stoneMove(point: number): Promise<void> {
    await sendCommand('stoneMove', { point });
  }

  async function stonePass(): Promise<void> {
    await sendCommand('stonePass', {});
  }

  async function stoneResign(side?: 0 | 1): Promise<void> {
    await sendCommand('stoneResign', side === undefined ? {} : { side });
  }

  async function stoneScore(
    action: 'mark' | 'confirm' | 'resume',
    point?: number,
    side?: 0 | 1,
  ): Promise<void> {
    const current = state.value;
    const agreement =
      action === 'confirm' && current?.game === 'go'
        ? { revision: current.stones.scoreRevision, roundId: current.stones.roundId }
        : {};
    await sendCommand('stoneScore', {
      action,
      ...agreement,
      ...(point === undefined ? {} : { point }),
      ...(side === undefined ? {} : { side }),
    });
  }

  async function stoneSetup(setting: number | GomokuRule): Promise<void> {
    await sendCommand(
      'stoneSetup',
      typeof setting === 'number' ? { size: setting } : { rule: setting },
    );
  }

  async function reversiMove(point: number): Promise<void> {
    await sendCommand('reversiMove', { point });
  }

  async function reversiResign(side?: 0 | 1): Promise<void> {
    await sendCommand('reversiResign', side === undefined ? {} : { side });
  }

  async function boardUndo(action: BoardUndoClientAction): Promise<void> {
    const game = state.value?.game;
    const type =
      game === 'chess'
        ? 'chessUndo'
        : game === 'xiangqi'
          ? 'xiangqiUndo'
          : game === 'reversi'
            ? 'reversiUndo'
            : game === 'go' || game === 'gomoku'
              ? 'stoneUndo'
              : null;
    if (!type) throw new Error('本游戏不支持悔棋');
    await sendCommand(type, { action });
  }

  /* ---- card / table / host controls ---- */

  async function paodekuaiSetup(options: PaodekuaiOptions): Promise<void> {
    await sendCommand('paodekuaiSetup', {
      mustBeat: options.mustBeat,
      threeAceBomb: options.threeAceBomb,
    });
  }

  async function setSeatCount(count: number): Promise<void> {
    await sendCommand('seatCount', { count });
  }

  async function setSeats(positions: Position[]): Promise<void> {
    if (!Array.isArray(positions)) throw new Error('座位位置无效');
    await sendCommand('seats', {
      positions: positions.map((position) => ({
        x: clamp01(position.x),
        y: clamp01(position.y),
        angle: Number.isFinite(position.angle) ? position.angle : 0,
      })),
    });
  }

  /** Host-only: seat a robot in a placed empty lobby seat; Guandan bots also carry a strength tier. */
  async function addBot(seatId: number, options?: { strength?: 'strong' | 'easy' }): Promise<void> {
    if (!Number.isSafeInteger(seatId) || seatId < 0) throw new Error('座位号无效');
    await sendCommand('addBot', { seatId, ...(options ? options : {}) });
  }

  /** Sequentially use the existing host commands, stopping on the first failed seat. */
  async function fillBots(strength: 'strong' | 'easy' = 'easy'): Promise<void> {
    const snapshot = state.value;
    if (!snapshot?.isHost || snapshot.phase !== 'lobby')
      throw new Error('只有房主能在准备阶段补齐机器人');
    if (!snapshot.automation.available)
      throw new Error(snapshot.automation.message ?? '本机机器人暂不可用');
    const code = snapshot.code;
    for (const seat of snapshot.seats.filter((s) => s.name === null)) {
      if (state.value?.code !== code || state.value.phase !== 'lobby' || !state.value.isHost)
        throw new Error('房间已变化，请重新确认空位');
      if (state.value.seats.find((s) => s.id === seat.id)?.name !== null) continue;
      await addBot(seat.id, { strength });
    }
  }

  async function quickPractice(
    game: GameKind,
    name: string,
    strength: 'strong' | 'easy',
  ): Promise<void> {
    if (isBoardGame(game))
      throw new Error(isBoardAiGame(game) ? '请使用棋类的人机对弈入口' : '本游戏仅支持真人对弈');
    if (busy.value) return;
    ctx.setWorkflowBusy(true);
    try {
      await createRoom({ game, roomMode: 'phone', name });
      // The server may acknowledge before the following state frame is delivered.
      // Wait for authority, rather than guessing host rights from the session message.
      const code = roomCode.value;
      await ctx.waitForRoomState(code, (snapshot) => snapshot.isHost && snapshot.phase === 'lobby');
      await fillBots(strength);
      if (!state.value?.seats.find((s) => s.id === seatId.value)?.ready) await ready();
      await start();
    } catch (reason) {
      // A partial room stays available for manual invites or retry; never abandon its credential.
      error.value =
        reason instanceof Error ? reason.message : '快速练习未能启动，可在房间中继续准备';
      throw reason;
    } finally {
      ctx.setWorkflowBusy(false);
    }
  }

  /** Host-only: take a robot seat back. Humans are never removable this way. */
  async function removeBot(targetSeatId: number): Promise<void> {
    if (!Number.isSafeInteger(targetSeatId) || targetSeatId < 0) throw new Error('座位号无效');
    await sendCommand('removeBot', { seatId: targetSeatId });
  }

  /** Host-only: dissolve the room for everyone, including this device. */
  async function dissolveRoom(): Promise<void> {
    await sendCommand('dissolve', {});
  }

  /** Host-only: remove all disconnected human seats while the room is in its lobby. */
  async function removeOfflineSeats(): Promise<void> {
    await sendCommand('removeOffline', {});
  }

  /** Host-only phone rooms: hand host rights to another connected human seat. */
  async function transferHost(nextSeatId: number): Promise<void> {
    if (!Number.isSafeInteger(nextSeatId) || nextSeatId < 0) throw new Error('座位号无效');
    await sendCommand('transferHost', { seatId: nextSeatId });
  }

  /** Host-only tablet Doudizhu: trim the trailing seats nobody occupies. */
  async function clearEmptySeats(): Promise<void> {
    await sendCommand('clearEmptySeats', {});
  }

  /** 房主专用，只能在准备阶段设置棋钟档位。 */
  async function setBoardClock(preset: BoardClockPreset): Promise<void> {
    await sendCommand('boardClock', { preset });
  }

  /** Host-only: set the per-decision clock; 0 disables it. The server accepts between deals. */
  async function setTurnTimer(seconds: number): Promise<void> {
    if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > 300)
      throw new Error('倒计时秒数无效');
    await sendCommand('turnTimer', { seconds });
  }

  /**
   * The authenticated human's own opt-in: let this game's local AI play this seat. No target
   * seat is sent, so one device can only ever host itself, and nothing is remembered for a later
   * reconnect — the server keeps that state.
   */
  async function setAutoPlay(enabled: boolean): Promise<void> {
    await sendCommand('autoPlay', { enabled: enabled === true });
  }

  async function ready(): Promise<void> {
    const currentSeat = seatId.value;
    if (currentSeat === null) throw new Error('尚未加入座位');
    const seat = state.value?.seats.find((entry) => entry.id === currentSeat);
    await sendCommand('ready', { ready: !(seat?.ready ?? false) });
  }

  async function start(): Promise<void> {
    await sendCommand('start', {});
  }

  async function bid(value: number): Promise<void> {
    if (!isBidValue(value)) throw new Error('叫分无效');
    await sendCommand('bid', { value });
  }

  async function playSelected(claim?: string): Promise<void> {
    const cards = [...selected.value];
    if (cards.length === 0) {
      error.value = '请先选择要出的牌';
      return;
    }
    error.value = '';
    // One play wire for both games: Guandan adds only the claim key, and the server revalidates it.
    const key = typeof claim === 'string' ? claim.trim() : '';
    await request('play', key ? { cards, claim: key } : { cards });
  }

  /** Guandan exchange: commit one physical card as tribute. The server revalidates eligibility. */
  async function tribute(cardId: string): Promise<void> {
    if (!cardId) throw new Error('请选择要进贡的牌');
    await sendCommand('tribute', { cardId });
  }

  /** Guandan exchange: return one eligible card to the tribute giver. */
  async function returnTribute(cardId: string): Promise<void> {
    if (!cardId) throw new Error('请选择要还贡的牌');
    await sendCommand('returnTribute', { cardId });
  }

  async function pass(): Promise<void> {
    await sendCommand('pass', {});
  }

  async function again(): Promise<void> {
    await sendCommand('again', {});
  }

  /** Send one fixed-preset phrase. The server rejects anything outside the shared whitelist. */
  async function sayPhrase(phraseId: string): Promise<void> {
    if (!quickPhrase(phraseId)) throw new Error('快捷语无效');
    await sendCommand('phrase', { phraseId });
  }

  return {
    createRoom,
    joinRoom,
    spectateRoom,
    setSpectatorPhrases,
    inspectRoom,
    requestSeat,
    decideSeatRequest,
    renameSelf,
    resumeLastRoom,
    leaveRoom,
    junqiSetup,
    junqiMove,
    junqiResign,
    setJunqiMode,
    boardAnalyze,
    configureBoardAi,
    retryBoardAi,
    createBoardPractice,
    chessMove,
    chessResign,
    chessDraw,
    xiangqiMove,
    xiangqiResign,
    xiangqiDraw,
    stoneMove,
    stonePass,
    stoneResign,
    stoneScore,
    stoneSetup,
    reversiMove,
    reversiResign,
    boardUndo,
    paodekuaiSetup,
    setSeatCount,
    setSeats,
    addBot,
    fillBots,
    quickPractice,
    removeBot,
    dissolveRoom,
    removeOfflineSeats,
    transferHost,
    clearEmptySeats,
    setBoardClock,
    setTurnTimer,
    setAutoPlay,
    ready,
    start,
    bid,
    playSelected,
    tribute,
    returnTribute,
    pass,
    again,
    sayPhrase,
  };
}
