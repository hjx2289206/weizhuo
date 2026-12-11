// In-memory room: shared authority for one table of any supported game.
//
// The room owns identity/roster/host rights/approvals/expiry and the exact-private-hand slot; the
// game engine owns cards, phases, turn order, legality, results and public play history. This file
// never contains a rule of a specific game, and the engine never sees a peer, socket or token.

import { isBlackFirstGame, GAME_DEFINITIONS, type GameDefinition } from '../shared/gameCatalog';
import { isTableSeatCount, phoneSeats } from '../shared/tableSeats';
import type {
  ErrorCode,
  GameKind,
  Phase,
  PhraseMessage,
  Position,
  RoomMode,
  RoomSnapshotFields,
  RoomSummary,
  Seat,
  SeatRequest,
  ServerMessage,
  Snapshot,
} from '../shared/protocol';
import { quickPhrase } from '../shared/phrases';
import { douZeroPolicy, type DouZeroPolicy } from './bots/douzero';
import { defaultGuandanAgent, guandanPolicy, type GuandanAgentKey, type GuandanPolicy } from './bots/guandan';
import { guandanCollector } from './collect/collector';
import { JunqiGame } from './games/junqi';
import { ChessGame } from './games/chess';
import { XiangqiGame } from './games/xiangqi';
import { StoneGame } from './games/stones';
import { ReversiGame } from './games/reversi';
import { stoneSideName } from '../shared/stones';
import { boardAiLabel, isBoardAiGame } from '../shared/boardAi';
import { boardUndoTarget, type BoardUndoSide } from '../shared/boardUndo';
import { isAnalyzableView } from '../shared/boardAnalysis';
import { boardAnalysisPolicy, type BoardAnalysisPolicy } from './bots/boardAnalysis';
import { boardAiPolicy, type BoardAiPolicy } from './bots/boardAi';
import { BOARD_AI_ADAPTERS } from './bots/boardAiAdapters';
import { GuandanGame } from './games/guandan';
import { PaodekuaiGame } from './games/paodekuai';
import { createPlayStamper } from './games/playLog';
import type { GameCommandType, RoomGame } from './games/types';
import { AutomationController } from './room/automationController';
import { BoardAiController } from './room/boardAiController';
import { BoardClockController } from './room/boardClockController';
import {
  BOUND_ELSEWHERE,
  ENGINE_FACTORIES,
  MAX_REMEMBERED_ACTIONS,
  MAX_REMEMBERED_REQUESTS,
  MAX_SPECTATORS,
  newToken,
  normalizeName,
  PHONE_SEATS,
  PHRASE_COOLDOWN_MS,
  SEAT_WORDS,
  SPECTATOR_PREFIX,
  TWO_SEATS,
  type DealPresentation,
  type Peer,
  type Player,
  type RoomEngineSetup,
  type SeatRequestRecord,
  type Spectator,
} from './room/types';

export type { Peer, RoomEngineSetup } from './room/types';

export class Room {
  private dealSequence = 0;
  private dealPresentation: DealPresentation | null = null;
  readonly code: string;
  readonly roomMode: RoomMode;
  /** Room age only: expiry is driven by continuous empty time, never by this. */
  readonly createdAt = Date.now();
  /** Current seats in this room, taken from the engine. */
  get seatCount(): number { return this.engine.seatCount; }
  /** The game engine for this room: gameplay, never identity. */
  readonly engine: RoomGame;
  private readonly definition: GameDefinition;
  version = 0;
  /** Index === seat id. Guandan and phone rooms always use canonical positions. */
  positions: Position[] = [];
  players: (Player | null)[];
  hostToken = newToken();
  hostPeer: Peer | null = null;
  /** Owner seat of a phone room, or null when nobody connected holds host rights. */
  hostSeatId: number | null = null;
  private seenActions = new Map<string, true>();
  private seenOrder: string[] = [];
  /** Last accepted quick phrase per seat, used only as a local anti-spam guard. */
  private readonly lastPhraseAt: number[] = [];
  private readonly spectators = new Map<string, Spectator>();
  private spectatorPhrases = true;
  /** Socket-layer hook: after a successful dissolution the global registry drops this room. */
  onDissolve: ((room: Room) => void) | null = null;
  private requests = new Map<string, SeatRequestRecord>();
  private requestOrder: string[] = [];
  /** When the room last became continuously empty; null while anybody is bound. */
  private emptySince: number | null;
  private readonly policy: DouZeroPolicy;
  /** Guandan runtime for bots and 托管; injected like the Doudizhu one for tests. */
  private readonly guandanPolicy: GuandanPolicy;
  /** Opt-in collection bookkeeping: which dealSeed instance and deal already recorded a result. */
  private collectSeedRef: object | null = null;
  private collectFinishDeal = -1;
  /** Room-local instance counter of observed deal seeds; joins deals rows with commands. */
  private collectDealSeq = 0;

  private readonly boardClock: BoardClockController;
  private readonly boardAi: BoardAiController;
  private readonly automation: AutomationController;

  constructor(
    code: string,
    roomMode: RoomMode,
    game: GameKind | RoomEngineSetup,
    policy: DouZeroPolicy = douZeroPolicy,
    guandanBridge: GuandanPolicy = guandanPolicy,
    boardPolicy: BoardAiPolicy = boardAiPolicy,
    private readonly boardNow: () => number = () => performance.now(),
    analysisPolicy: BoardAnalysisPolicy = boardAnalysisPolicy,
  ) {
    this.definition = typeof game === 'string' ? GAME_DEFINITIONS[game] : game.definition;
    const { name, roomModes, minSeats, maxSeats, seatCount } = this.definition;
    if (!roomModes.includes(roomMode)) throw new Error(`${name}不支持公共平板模式`);
    if (!isTableSeatCount(minSeats) || !isTableSeatCount(maxSeats) || !isTableSeatCount(seatCount) ||
        seatCount < minSeats || seatCount > maxSeats) throw new Error(`${name}的座位配置无效`);
    this.code = code;
    this.roomMode = roomMode;
    this.emptySince = Date.now();
    this.policy = policy;
    this.guandanPolicy = guandanBridge;
    const context = createPlayStamper(code);
    context.onDeal = (dealtSeats, cardsPerSeat) => {
      this.dealPresentation = { id: ++this.dealSequence, startedAt: Date.now(), seatCount: dealtSeats, cardsPerSeat };
    };
    this.engine = typeof game === 'string' ? ENGINE_FACTORIES[game](context) : game.createEngine(context);
    if (this.seatCount !== seatCount) throw new Error(`${name}的引擎座位数与目录不一致`);
    this.players = Array.from({ length: this.seatCount }, () => null);
    const fixed = typeof game === 'string' ? PHONE_SEATS[game] : undefined;
    if (roomMode === 'phone') this.positions = fixed ? fixed.map((seat) => ({ ...seat })) : phoneSeats(this.seatCount);
    else if (fixed && game !== 'doudizhu') this.positions = fixed.map((seat) => ({ ...seat }));

    const room = this;
    this.automation = new AutomationController({
      get code() { return room.code; },
      get definition() { return room.definition; },
      get engine() { return room.engine; },
      get seatCount() { return room.seatCount; },
      get version() { return room.version; },
      get players() { return room.players; },
      get dealPresentation() { return room.dealPresentation; },
      get policy() { return room.policy; },
      get guandanPolicy() { return room.guandanPolicy; },
      paused: () => room.paused(),
      isManaged: (player) => room.isManaged(player),
      recordCommand: (seatId, type, payload) => room.recordCommand(seatId, type, payload),
      onAutomationCommitted: () => {
        room.version += 1;
        room.refreshAutomation();
        room.automation.refreshTurnTimer();
        room.broadcast();
      },
      onAutomationFailed: () => {
        room.version += 1;
        room.automation.refreshTurnTimer();
        room.broadcast();
      },
      onTurnTimeoutCommitted: () => {
        room.version += 1;
        room.refreshAutomation();
        room.automation.refreshTurnTimer();
        room.broadcast();
      },
    });

    this.boardClock = new BoardClockController({
      get kind() { return room.engine.kind; },
      get phase() { return room.phase; },
      get hostConnected() { return room.hostConnected; },
      boardNow: () => room.boardNow(),
      paused: () => room.paused(),
      turn: () => room.engine.view(null).turn,
      boardAiSide: () => room.boardAi.config?.side ?? null,
      flagSide: (side) => Boolean(room.engine.flag?.(side).ok),
      invalidateAutomation: () => room.invalidateAutomation(),
      onTimeoutExpired: () => {
        room.version += 1;
        room.broadcast();
      },
    });

    this.boardAi = new BoardAiController(
      {
        get sharedChess() { return room.sharedChess; },
        get hostConnected() { return room.hostConnected; },
        view: () => room.engine.view(null),
        command: (seatId, type, payload) => room.engine.command(seatId, type, payload),
        paused: () => room.paused(),
        automationEpoch: () => room.automation.epoch,
        boardNow: () => room.boardNow(),
        hasHumanAt: (side) => {
          const occupant = room.players[side];
          return Boolean(occupant && !occupant.isBot);
        },
        isBotAt: (side) => Boolean(room.players[side]?.isBot),
        setBotSeat: (side, botName) => {
          const bot = room.newBot(side, undefined, 'strong');
          delete bot.botStrength;
          bot.name = botName;
          room.players[side] = bot;
        },
        clearBotSeat: (side) => { room.players[side] = null; },
        cancelPendingSeat: (seatId, message) => room.cancelPendingSeat(seatId, message),
        invalidateAutomation: () => room.invalidateAutomation(),
        onAiMoveCommitted: () => {
          room.version += 1;
          room.boardClock.refresh();
          room.refreshAutomation();
          room.automation.refreshTurnTimer();
          room.broadcast();
        },
        onAiFailed: () => {
          room.version += 1;
          room.broadcast();
        },
        onAnalysisUpdated: () => {
          room.version += 1;
          room.broadcast();
        },
      },
      boardPolicy,
      analysisPolicy,
    );
  }

  /** Two local people share one authenticated tablet; neither occupies a remote seat. */
  private get sharedChess(): boolean {
    return this.roomMode === 'tablet' && this.definition.category === 'board' && this.engine.kind !== 'junqi';
  }

  get phase(): Phase {
    return this.engine.phase;
  }

  /**
   * Expiry input: a room is empty when no human socket is bound and no automatic action is
   * scheduled, so a progressing all-managed round is never swept while a bot-only lobby still is.
   */
  get empty(): boolean {
    if (this.hostPeer !== null) return false;
    if (this.automation.hasPendingDecision) return false;
    return this.players.every((p) => p === null || p.isBot || !p.connected);
  }

  get hostConnected(): boolean {
    if (this.roomMode === 'tablet') return this.hostPeer !== null;
    const host = this.hostSeatId === null ? null : (this.players[this.hostSeatId] ?? null);
    return host !== null && host.connected && !host.isBot;
  }

  /**
   * Continuous-empty expiry: a long-lived room that just lost its last connection keeps the full
   * `ttlMs` retention, while any legitimate bind resets the clock.
   */
  isExpired(now: number, ttlMs: number): boolean {
    if (!this.empty) return false;
    return this.emptySince !== null && now - this.emptySince >= ttlMs;
  }

  // ---------------------------------------------------------------- binding

  /** Tablet creation: the caller becomes the shared table screen. */
  bindHost(peer: Peer, requestId: string): void {
    if (this.roomMode !== 'tablet') {
      this.fail(peer, requestId, '手机开一桌由玩家创建，没有独立的桌面端');
      return;
    }
    // One socket owns one identity: it may re-bind the host it already is, never a second one.
    if (peer.room !== null && !(peer.room === this && this.isHost(peer))) {
      this.fail(peer, requestId, BOUND_ELSEWHERE);
      return;
    }
    if (this.hostPeer && this.hostPeer !== peer) this.hostPeer.supersede();
    this.claimPeer(peer);
    this.hostPeer = peer;
    peer.room = this;
    peer.role = 'table';
    peer.seatId = null;
    peer.token = this.hostToken;
    peer.send({
      type: 'session',
      id: requestId,
      code: this.code,
      game: this.engine.kind,
      roomMode: this.roomMode,
      token: this.hostToken,
      role: 'table',
      seatId: null,
    });
    peer.send({ type: 'ack', id: requestId });
    this.touchAndBroadcast();
  }

  /**
   * Creation for both modes: a phone room gives the creator seat 0, a real private hand and the
   * host rights of that seat, exactly like any other player otherwise.
   */
  bindCreator(peer: Peer, requestId: string, name?: string): void {
    if (peer.room !== null) {
      this.fail(peer, requestId, BOUND_ELSEWHERE);
      return;
    }
    if (this.roomMode === 'tablet') {
      this.bindHost(peer, requestId);
      return;
    }
    if (this.players[0]) {
      this.fail(peer, requestId, '房间已经创建');
      return;
    }
    this.players[0] = this.newPlayer(0, normalizeName(name, 0), peer);
    this.hostSeatId = 0;
    this.bindPlayer(peer, this.players[0], requestId);
  }

  bindJoin(peer: Peer, seatId: number, name: string, requestId: string): void {
    if (this.sharedChess) { this.fail(peer, requestId, '这是同屏象棋，两人直接在平板上行棋，无需手机入座'); return; }
    // A socket that already holds a seat here (or a room elsewhere) must leave before joining:
    // silently taking a second seat would leave the first one bound to a dead connection.
    if (peer.room !== null && !this.spectatorFor(peer)) {
      this.fail(peer, requestId, BOUND_ELSEWHERE);
      return;
    }
    if (this.engine.phase !== 'lobby') {
      this.fail(peer, requestId, '本局已经开始，无法加入');
      return;
    }
    if (!Number.isInteger(seatId) || seatId < 0 || seatId >= this.seatCount) {
      this.fail(peer, requestId, '座位号无效');
      return;
    }
    if (this.players[seatId]) {
      this.fail(peer, requestId, '该座位已被占用，可向房主申请顶替', 'SEAT_OCCUPIED');
      return;
    }
    if (seatId >= this.positions.length) {
      this.fail(peer, requestId, '该座位尚未放置');
      return;
    }
    this.players[seatId] = this.newPlayer(seatId, normalizeName(name, seatId), peer);
    this.bindPlayer(peer, this.players[seatId], requestId);
  }

  private get spectatorCount(): number {
    return [...this.spectators.values()].filter((spectator) => spectator.peer !== null).length;
  }

  bindSpectator(peer: Peer, requestId: string): void {
    if (peer.room !== null) {
      if (!this.spectatorFor(peer)) { this.fail(peer, requestId, BOUND_ELSEWHERE); return; }
      this.sendSpectatorSession(peer, requestId);
      peer.send({ type: 'state', state: this.snapshotFor(peer) });
      return;
    }
    if (this.spectatorCount >= MAX_SPECTATORS) {
      this.fail(peer, requestId, '房间旁观人数已满（最多 8 人）');
      return;
    }
    // Retain disconnected credentials for refreshes. A new viewer can reuse a vacant slot.
    if (this.spectators.size >= MAX_SPECTATORS) {
      for (const [token, spectator] of this.spectators) {
        if (spectator.peer === null) { this.spectators.delete(token); break; }
      }
    }
    const token = SPECTATOR_PREFIX + newToken();
    this.spectators.set(token, { peer, lastPhraseAt: 0 });
    this.attachSpectator(peer, token, requestId);
  }

  private attachSpectator(peer: Peer, token: string, requestId: string): void {
    this.claimPeer(peer);
    peer.room = this;
    peer.role = 'spectator';
    peer.seatId = null;
    peer.token = token;
    this.sendSpectatorSession(peer, requestId);
    this.publishSpectators();
  }

  private sendSpectatorSession(peer: Peer, requestId: string): void {
    peer.send({
      type: 'session',
      id: requestId,
      code: this.code,
      game: this.engine.kind,
      roomMode: this.roomMode,
      token: peer.token!,
      role: 'spectator',
      seatId: null,
    });
    peer.send({ type: 'ack', id: requestId });
  }

  private resumeSpectator(peer: Peer, token: string, requestId: string): void {
    const spectator = this.spectators.get(token);
    if (!spectator) {
      this.fail(peer, requestId, '旁观凭证已失效，请重新进入旁观', 'INVALID_CREDENTIAL');
      return;
    }
    if (peer.room !== null && this.spectatorFor(peer) !== spectator) {
      this.fail(peer, requestId, BOUND_ELSEWHERE);
      return;
    }
    if (spectator.peer === peer) {
      this.sendSpectatorSession(peer, requestId);
      peer.send({ type: 'state', state: this.snapshotFor(peer) });
      return;
    }
    const previous = spectator.peer;
    spectator.peer = peer;
    if (previous) {
      this.cancelRequestsOf(previous);
      previous.supersede();
    }
    this.attachSpectator(peer, token, requestId);
  }

  bindResume(peer: Peer, token: string, requestId: string): void {
    if (typeof token !== 'string' || token.length === 0) {
      this.fail(peer, requestId, '凭证无效', 'INVALID_CREDENTIAL');
      return;
    }
    if (token.startsWith(SPECTATOR_PREFIX)) {
      this.resumeSpectator(peer, token, requestId);
      return;
    }
    if (this.roomMode === 'tablet' && token === this.hostToken) {
      this.bindHost(peer, requestId);
      return;
    }
    const player = this.players.find((p) => p !== null && p.token === token) ?? null;
    if (!player) {
      this.fail(peer, requestId, '房间凭证已失效，请重新加入或申请顶替', 'INVALID_CREDENTIAL');
      return;
    }
    // Same identity on the same socket stays allowed; switching seats or rooms needs a leave.
    if (peer.room !== null && !(peer.room === this && this.playerFor(peer) === player)) {
      this.fail(peer, requestId, BOUND_ELSEWHERE);
      return;
    }
    if (player.peer && player.peer !== peer) player.peer.supersede();
    player.peer = peer;
    player.connected = true;
    // Nobody connected holds host rights: the first legitimate resume takes them. A resume never
    // takes rights back from a live host.
    if (this.roomMode === 'phone' && this.hostSeatId === null) this.hostSeatId = player.seatId;
    this.bindPlayer(peer, player, requestId);
  }

  /** Called by the socket layer when a bound connection drops. */
  detach(peer: Peer): void {
    let changed = this.cancelRequestsOf(peer);
    const spectator = this.spectatorFor(peer);
    if (spectator) {
      spectator.peer = null;
      this.publishSpectators();
      return;
    }
    if (this.hostPeer === peer) {
      this.hostPeer = null;
      changed = true;
    } else {
      const player = peer.seatId !== null ? this.players[peer.seatId] : null;
      // Only the live occupant may detach a seat: a superseded socket must not disturb the peer
      // that replaced it.
      if (player && player.peer === peer) {
        player.peer = null;
        player.connected = false;
        if (this.roomMode === 'phone' && this.hostSeatId === player.seatId) this.reassignHost();
        changed = true;
      }
    }
    if (changed) this.touchAndBroadcast();
  }

  // ---------------------------------------------------------------- seat replacement

  /**
   * Register a newcomer's request to replace the occupant of `seatId`. Nothing about the target
   * changes until the host approves: hand, name, token, counters and connection all stay put.
   */
  requestSeat(peer: Peer, seatId: number, name: string, requestId: string): void {
    if (this.boardAi.config?.side === seatId) { this.fail(peer, requestId, '这是电脑座位，请房主先关闭人机对弈'); return; }
    if (this.sharedChess) { this.fail(peer, requestId, '这是同屏象棋，无需申请座位'); return; }
    if (!requestId) {
      this.fail(peer, requestId, '申请编号无效');
      return;
    }
    const known = this.requests.get(requestId);
    if (known) {
      if (known.peer !== peer) {
        this.fail(peer, requestId, '申请编号冲突，请重试');
        return;
      }
      // Idempotent repeat: replay the recorded outcome instead of filing a second request.
      this.replayRequest(peer, known, requestId);
      return;
    }
    if (peer.room && !this.spectatorFor(peer)) {
      this.fail(peer, requestId, peer.room === this ? '你已经在这个房间中，无需申请' : '你已经在一个房间中');
      return;
    }
    if (!Number.isInteger(seatId) || seatId < 0 || seatId >= this.seatCount) {
      this.fail(peer, requestId, '座位号无效');
      return;
    }
    const target = this.players[seatId];
    if (!target) {
      this.fail(peer, requestId, '该座位还没有玩家，可直接加入');
      return;
    }
    // One connection waits in exactly one room and holds at most one slot in that room's queue. A
    // valid new request therefore retires the pending intent this socket was still waiting on — in
    // another host's queue or in this one — before the pointer moves and the new record is filed,
    // so no queue can later approve a seat to a socket that no longer waits there. Invalid requests
    // return earlier, so they cannot destroy a still-current intent.
    const previous = peer.requestRoom;
    if (previous && previous !== this) previous.cancelSeatRequest(peer);
    this.cancelSeatRequest(peer);
    const record: SeatRequestRecord = {
      id: requestId,
      peer,
      seatId,
      name: normalizeName(name, seatId),
      previousName: target.name,
      previousToken: target.token,
      status: 'pending',
      message: '已提交申请，等待房主确认',
    };
    this.requests.set(requestId, record);
    this.requestOrder.push(requestId);
    this.pruneRequests();
    peer.requestRoom = this;
    peer.send(this.seatRequestMessage(requestId, seatId, 'pending', record.message));
    peer.send({ type: 'ack', id: requestId });
    this.touchAndBroadcast();
  }

  /** Called by the socket layer when an unbound waiting connection closes. */
  cancelSeatRequest(peer: Peer): void {
    if (this.cancelRequestsOf(peer)) this.touchAndBroadcast();
  }

  // ---------------------------------------------------------------- commands

  /** Route an in-room command. Sends ack + audience snapshot on success. */
  command(peer: Peer, type: string, payload: Record<string, unknown>, requestId: string): void {
    // Identity first: a superseded or unbound socket may neither replay nor read any snapshot.
    if (!this.authenticated(peer)) {
      peer.send({
        type: 'error',
        id: requestId || undefined,
        message: '连接已失效，请重新进入房间',
        code: 'INVALID_CREDENTIAL',
      });
      return;
    }
    if (peer.role === 'spectator' && type !== 'phrase') {
      this.fail(peer, requestId, '旁观者不能操作对局');
      return;
    }
    // Dissolution tears the room down and unblocks every peer's credential, so it cannot run
    // through the normal success path (which would broadcast a snapshot of a dead room).
    if (type === 'dissolve') {
      this.dissolve(peer, requestId);
      return;
    }
    if (requestId && this.seenActions.has(requestId)) {
      peer.send({ type: 'ack', id: requestId });
      peer.send({ type: 'state', state: this.snapshotFor(peer) });
      return;
    }
    const readOnly = type === 'hint' || type === 'phrase';
    const arrivedAt = this.boardNow();
    if (!readOnly && this.boardClock.expire(arrivedAt)) {
      this.fail(peer, requestId, '用时已耗尽，本局已结束');
      this.version += 1;
      this.broadcast();
      return;
    }
    if (!this.dispatch(peer, type, payload, requestId)) return;
    if (requestId) {
      this.seenActions.set(requestId, true);
      this.seenOrder.push(requestId);
      while (this.seenOrder.length > MAX_REMEMBERED_ACTIONS) {
        const oldest = this.seenOrder.shift();
        if (oldest !== undefined) this.seenActions.delete(oldest);
      }
      peer.send({ type: 'ack', id: requestId });
    }
    // Hints are private reads and phrases are ephemeral messages: neither mutates the table, so
    // neither bumps the version or broadcasts a layout-triggering snapshot.
    if (readOnly) return;
    this.version += 1;
    if (type === 'chessMove' || type === 'xiangqiMove' || type === 'stoneMove' || type === 'reversiMove' || type === 'stonePass') {
      this.boardClock.completeTurn(arrivedAt);
    }
    this.boardClock.refresh(arrivedAt);
    this.refreshAutomation();
    this.automation.refreshTurnTimer();
    this.broadcast();
  }

  private dispatch(peer: Peer, type: string, payload: Record<string, unknown>, id: string): boolean {
    switch (type) {
      case 'chessUndo':
      case 'xiangqiUndo':
      case 'stoneUndo':
      case 'reversiUndo':
        return this.boardUndo(peer, type, payload.action, id);
      case 'boardAnalyze':
        return this.analyzeBoard(peer, payload.action, id);
      case 'boardAi':
        return this.configureBoardAi(peer, payload, id);
      case 'boardAiRetry':
        if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以重试电脑行棋');
        if (this.phase !== 'playing' || !this.boardAi.retry()) return this.fail(peer, id, '当前没有需要重试的电脑行棋');
        return true;
      case 'junqiMode':
        return this.setJunqiMode(peer, payload, id);
      case 'stoneSetup': {
        if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以设置棋盘或规则');
        if (!(this.engine instanceof StoneGame)) return this.fail(peer, id, '当前不是围棋或五子棋房间');
        const result = this.engine.kind === 'gomoku' ? this.engine.setRule(payload.rule) : this.engine.setSize(payload.size);
        if (!result.ok) return this.fail(peer, id, result.message);
        for (const player of this.players) if (player && !player.isBot) player.ready = false;
        return true;
      }
      case 'seats':
        return this.configureSeats(peer, payload, id);
      case 'seatCount':
        return this.configureSeatCount(peer, payload.count, id);
      case 'paodekuaiSetup': {
        if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以设置跑得快规则');
        if (!(this.engine instanceof PaodekuaiGame)) return this.fail(peer, id, '当前不是跑得快房间');
        const { mustBeat, threeAceBomb } = payload;
        if (typeof mustBeat !== 'boolean' || typeof threeAceBomb !== 'boolean') {
          return this.fail(peer, id, '跑得快规则设置无效');
        }
        const result = this.engine.setOptions({ mustBeat, threeAceBomb });
        if (!result.ok) return this.fail(peer, id, result.message);
        if (result.changed) {
          for (const player of this.players) if (player && !this.isManaged(player)) player.ready = false;
        }
        return true;
      }
      case 'ready':
        return this.setReady(peer, payload, id);
      case 'rename':
        return this.renameSelf(peer, payload, id);
      case 'decideSeat':
        return this.decideSeat(peer, payload, id);
      case 'start':
        return this.start(peer, id);
      case 'again':
        return this.again(peer, id);
      case 'addBot':
        return this.addBot(peer, payload, id);
      case 'removeBot':
        return this.removeBot(peer, payload, id);
      case 'autoPlay':
        return this.setAutoPlay(peer, payload, id);
      case 'hint':
        return this.hint(peer, id);
      case 'phrase':
        return this.sayPhrase(peer, payload, id);
      case 'spectatorPhrases':
        if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以设置旁观快捷语');
        if (typeof payload.enabled !== 'boolean') return this.fail(peer, id, '快捷语设置无效');
        this.spectatorPhrases = payload.enabled;
        return true;
      case 'removeOffline':
        return this.removeOfflineSeats(peer, id);
      case 'transferHost':
        return this.transferHost(peer, payload, id);
      case 'clearEmptySeats':
        return this.clearEmptySeats(peer, id);
      case 'turnTimer':
        return this.setTurnTimer(peer, payload, id);
      case 'boardClock':
        return this.configureBoardClock(peer, payload.preset, id);
      case 'bid':
      case 'chessMove':
      case 'stoneMove':
      case 'reversiMove':
      case 'reversiResign':
      case 'stonePass':
      case 'stoneResign':
      case 'stoneScore':
      case 'chessResign':
      case 'chessDraw':
      case 'xiangqiMove':
      case 'xiangqiResign':
      case 'xiangqiDraw':
      case 'junqiSetup':
      case 'junqiMove':
      case 'junqiResign':
      case 'play':
      case 'pass':
      case 'tribute':
      case 'returnTribute':
        return this.gameCommand(peer, type, payload, id);
      default:
        return this.fail(peer, id, '未知的操作类型');
    }
  }

  private boardUndo(peer: Peer, type: 'chessUndo' | 'xiangqiUndo' | 'stoneUndo' | 'reversiUndo', action: unknown, id: string): boolean {
    if (action === 'direct') return this.fail(peer, id, '请使用悔棋请求');
    const view = this.engine.view(null);
    const board = view.game === 'chess' && type === 'chessUndo' ? view.chess
      : view.game === 'xiangqi' && type === 'xiangqiUndo' ? view.xiangqi
      : view.game === 'reversi' && type === 'reversiUndo' ? view.reversi
      : (view.game === 'go' || view.game === 'gomoku') && type === 'stoneUndo' ? view.stones : null;
    if (!board) return this.fail(peer, id, '本游戏不支持这个操作');

    const computer = this.boardAi.config;
    let seat: BoardUndoSide | undefined;
    if (this.sharedChess) {
      if (!this.isHost(peer)) return this.fail(peer, id, '请在创建本局的平板上操作');
      seat = computer ? (computer.side === 0 ? 1 : 0) : board.moves[boardUndoTarget(board.moves)]?.side;
    } else {
      const player = this.requiredPlayer(peer, id);
      if (!player) return false;
      if (this.isManaged(player)) return this.fail(peer, id, '托管中，请先取消托管');
      if (this.paused()) return this.fail(peer, id, '有玩家掉线，等待重连');
      if (player.seatId === 0 || player.seatId === 1) seat = player.seatId;
    }

    const immediate = this.sharedChess || computer !== null;
    if (immediate && action !== 'request') return this.fail(peer, id, '当前对局没有协商悔棋请求');
    if (seat === undefined) return this.fail(peer, id, '本局还没有可以撤销的着法');
    // A request can race a computer reply. Stop the search before changing its history.
    if (computer && boardUndoTarget(board.moves, seat) >= 0) this.boardAi.cancel();
    const result = this.engine.command(seat, type, { action: immediate ? 'direct' : action }, { unlimitedUndo: computer !== null });
    if (!result.ok) {
      if (computer) this.boardAi.refresh();
      return this.fail(peer, id, result.message);
    }
    if (immediate || action === 'accept') {
      if (computer) this.boardAi.clearError();
      this.invalidateAutomation();
      // The command success path refreshes automation before publishing the new snapshot.
    }
    return true;
  }

  /** Authoritative command facts for the opt-in collector; any error stays inside the collector. */
  private recordCommand(seatId: number | null, type: GameCommandType, payload: Record<string, unknown>): void {
    const kind = this.engine.kind;
    if (!guandanCollector.enabled || (kind !== 'doudizhu' && kind !== 'guandan')) return;
    const seed: GuandanGame | null = this.engine instanceof GuandanGame ? this.engine : null;
    guandanCollector.command({
      roomCode: this.code,
      game: kind,
      phase: this.engine.phase,
      dealSeq: this.collectDealSeq,
      deal: seed ? seed.deal : null,
      seatId,
      type,
      payload: seed && type === 'play' ? { ...payload, claim: seed.lastAcceptedClaim!.key } : payload,
    });
  }

  /**
   * Delegated game action: identity first, then the room's pause policy, then the engine. The engine
   * never receives a request id, so a replayed command cannot reach it twice.
   */
  private gameCommand(peer: Peer, type: GameCommandType, payload: Record<string, unknown>, id: string): boolean {
    const computer = this.boardAi.config, kind = this.engine.kind;
    if (computer && isBoardAiGame(kind)) {
      if (type === 'chessDraw' || type === 'xiangqiDraw') return this.fail(peer, id, '人机对弈按棋规自动判和，不提供协议和棋');
      const adapter = BOARD_AI_ADAPTERS[kind];
      if (this.sharedChess && type === adapter.move && this.engine.view(null).turn === computer.side) return this.fail(peer, id, '轮到电脑行棋，请稍候');
      if (this.sharedChess && type === adapter.resign && payload.side === computer.side) return this.fail(peer, id, '只能替自己认输');
    }
    if (this.sharedChess && this.engine instanceof ReversiGame) {
      if (!this.isHost(peer)) return this.fail(peer, id, '请在创建本局的平板上操作');
      if (type !== 'reversiMove' && type !== 'reversiResign') return this.fail(peer, id, '黑白棋不支持这个操作');
      const side = type === 'reversiMove' ? this.engine.view().turn : payload.side;
      if (side !== 0 && side !== 1) return this.fail(peer, id, '请选择操作的一方');
      const result = this.engine.command(side, type, payload);
      return result.ok || this.fail(peer, id, result.message);
    }
    if (this.sharedChess && this.engine instanceof StoneGame) {
      if (!this.isHost(peer)) return this.fail(peer, id, '请在创建本局的平板上操作');
      if (!['stoneMove', 'stonePass', 'stoneResign', 'stoneScore'].includes(type)) return this.fail(peer, id, '本游戏不支持这个操作');
      const side = type === 'stoneMove' || type === 'stonePass' ? this.engine.view().turn : payload.side;
      if (side !== 0 && side !== 1) return this.fail(peer, id, '请选择操作的一方');
      const result = this.engine.command(side, type, payload);
      return result.ok || this.fail(peer, id, result.message);
    }
    if (this.sharedChess && (this.engine instanceof XiangqiGame || this.engine instanceof ChessGame)) {
      if (!this.isHost(peer)) return this.fail(peer, id, '请在创建本局的平板上行棋');
      const view = this.engine.view();
      if (view.phase !== 'playing') return this.fail(peer, id, '请先开始对弈');
      // Same-screen agreement still passes through the engine's offer/accept rules.
      const prefix = view.game === 'chess' ? 'chess' : 'xiangqi';
      if (type === `${prefix}Draw` && payload.action === 'agree') {
        const offering = view.game === 'chess' ? view.chess.drawOffer : view.xiangqi.drawOffer;
        if (offering === null) {
          const offer = this.engine.command(0, type, { action: 'offer' });
          if (!offer.ok) return this.fail(peer, id, offer.message);
        }
        const result = this.engine.command(offering === 1 ? 0 : 1, type, { action: 'accept' });
        return result.ok || this.fail(peer, id, result.message);
      }
      if (type !== `${prefix}Move` && type !== `${prefix}Resign` && type !== `${prefix}Draw`) return this.fail(peer, id, '同屏象棋不支持这个操作');
      const side = type === `${prefix}Move` ? view.turn : payload.side;
      if (side !== 0 && side !== 1) return this.fail(peer, id, '请选择行棋一方');
      const result = this.engine.command(side, type, payload);
      return result.ok || this.fail(peer, id, result.message);
    }
    const player = this.requiredPlayer(peer, id);
    if (!player) return false;
    // A managed seat is played by Room: manual bid/play/pass is refused until 托管 is cancelled.
    if (this.isManaged(player)) return this.fail(peer, id, '托管中，请先取消托管');
    if (this.paused()) return this.fail(peer, id, '有玩家掉线，等待重连');
    const result = this.engine.command(player.seatId, type, payload);
    if (!result.ok) return this.fail(peer, id, result.message);
    this.recordCommand(player.seatId, type, payload);
    return true;
  }

  /**
   * Private, read-only suggestion channel. The engine sees only the requesting seat's hand; the
   * room sends the list to that peer alone and deliberately skips version/broadcast.
   */
  private hint(peer: Peer, id: string): boolean {
    const player = this.requiredPlayer(peer, id);
    if (!player) return false;
    if (this.isManaged(player)) return this.fail(peer, id, '托管中，请先取消托管');
    const result = this.engine.hint(player.seatId);
    if (!result.ok) return this.fail(peer, id, result.message ?? '暂时无法提示');
    peer.send({ type: 'hint', id, plays: result.plays });
    return true;
  }

  /**
   * Fixed-preset quick phrase. The server accepts only a whitelisted id, so there is no field a
   * client could use for free-form chat. Delivery is ephemeral and deliberately not in snapshots.
   */
  private sayPhrase(peer: Peer, payload: Record<string, unknown>, id: string): boolean {
    const spectator = this.spectatorFor(peer);
    if (spectator && !this.spectatorPhrases) return this.fail(peer, id, '房主已关闭旁观快捷语');
    const player = spectator ? null : this.requiredPlayer(peer, id);
    if (!spectator && !player) return false;
    const phrase = quickPhrase(payload.phraseId);
    if (!phrase) return this.fail(peer, id, '快捷语无效');
    const now = Date.now();
    const last = player ? this.lastPhraseAt[player.seatId] ?? 0 : spectator!.lastPhraseAt;
    if (now - last < PHRASE_COOLDOWN_MS) {
      return this.fail(peer, id, '快捷语发得太快了，请稍后再试');
    }
    if (player) this.lastPhraseAt[player.seatId] = now;
    else spectator!.lastPhraseAt = now;
    const message: PhraseMessage = {
      type: 'phrase',
      seatId: player?.seatId ?? null,
      name: player?.name ?? '旁观者',
      phraseId: phrase.id,
      text: `${phrase.emoji} ${phrase.text}`,
      at: now,
    };
    this.sendToAudience(message);
    return true;
  }

  /**
   * Host removes every disconnected human seat in the lobby. Bots and opted-in 托管 seats are not
   * "offline"; they are already played by the room and stay. Positions are kept so newcomers can
   * still claim the now-empty seats.
   */
  private removeOfflineSeats(peer: Peer, id: string): boolean {
    if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以清理离线座位');
    if (this.engine.phase !== 'lobby') return this.fail(peer, id, '只能在准备阶段清理离线座位');
    const offline = this.players.filter(
      (player): player is Player => player !== null && !player.isBot && !player.autoPlay && !player.connected,
    );
    if (offline.length === 0) return this.fail(peer, id, '没有需要清理的离线座位');
    for (const player of offline) {
      this.cancelPendingSeat(player.seatId, '座位已被房主清理');
      this.players[player.seatId] = null;
    }
    this.invalidateAutomation();
    return true;
  }

  /**
   * Phone rooms hand host rights to another connected human. The table arrangement has no player
   * host, so it is refused there rather than inventing a hidden second owner.
   */
  private transferHost(peer: Peer, payload: Record<string, unknown>, id: string): boolean {
    if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以转让房主');
    if (this.roomMode !== 'phone') return this.fail(peer, id, '平板房主是公共牌桌，无需转让');
    const seatId = payload.seatId;
    if (typeof seatId !== 'number' || !Number.isInteger(seatId) || seatId < 0 || seatId >= this.seatCount) {
      return this.fail(peer, id, '座位号无效');
    }
    const target = this.players[seatId] ?? null;
    if (!target) return this.fail(peer, id, '该座位没有玩家');
    if (target.isBot) return this.fail(peer, id, '不能把房主转让给机器人');
    if (!target.connected) return this.fail(peer, id, '只能转让给在线玩家');
    if (this.hostSeatId === target.seatId) return this.fail(peer, id, '你已经是房主');
    this.hostSeatId = target.seatId;
    return true;
  }

  /**
   * Trim trailing empty tablet placements for manually seated rooms. Occupied indexes never
   * move, so no player's seat id changes.
   */
  private clearEmptySeats(peer: Peer, id: string): boolean {
    if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以清理空位');
    if (this.roomMode !== 'tablet') return this.fail(peer, id, '手机开一桌使用固定座位，不能清理空位');
    if (this.engine.kind !== 'doudizhu' && !this.canResizeSeats) return this.fail(peer, id, `${this.definition.name}使用固定座位，不能清理空位`);
    if (this.engine.phase !== 'lobby') return this.fail(peer, id, '只能在准备阶段清理空位');
    let end = this.positions.length;
    while (end > 0 && this.players[end - 1] === null) end -= 1;
    if (end === this.positions.length) return this.fail(peer, id, '没有空位需要清理');
    for (let seatId = end; seatId < this.positions.length; seatId += 1) {
      this.cancelPendingSeat(seatId, '座位已被房主清理');
    }
    this.positions = this.positions.slice(0, end);
    this.invalidateAutomation();
    return true;
  }

  /** Cancel one seat's still-pending replacement request because the seat itself disappeared. */
  private cancelPendingSeat(seatId: number, message: string): void {
    for (const record of this.requests.values()) {
      if (record.seatId !== seatId || record.status !== 'pending') continue;
      record.status = 'cancelled';
      record.message = message;
      this.releaseRequestPointer(record.peer);
      record.peer.send(this.seatRequestMessage(record.id, record.seatId, 'cancelled', message));
    }
  }

  /**
   * Host closes the room for everyone: all bound sockets receive `dissolved` first, then every
   * credential pointer is cleared so they may create or join another room without reconnecting.
   */
  private dissolve(peer: Peer, id: string): void {
    if (!this.isHost(peer)) {
      this.fail(peer, id, '只有房主可以解散房间');
      return;
    }
    const message: ServerMessage = { type: 'dissolved', code: this.code, message: '房主已解散房间' };
    if (id) peer.send({ type: 'ack', id });
    const notified = new Set<Peer>();
    const notify = (target: Peer | null): void => {
      if (!target || notified.has(target)) return;
      notified.add(target);
      target.send(message);
    };
    notify(this.hostPeer);
    for (const player of this.players) notify(player?.peer ?? null);
    for (const spectator of this.spectators.values()) notify(spectator.peer);
    for (const record of this.requests.values()) {
      if (record.status === 'pending') notify(record.peer);
    }
    for (const target of notified) {
      if (target.room === this) {
        target.room = null;
        target.role = 'table';
        target.seatId = null;
        target.token = null;
      }
      if (target.requestRoom === this) target.requestRoom = null;
    }
    this.hostPeer = null;
    this.players.fill(null);
    this.spectators.clear();
    this.requests.clear();
    this.requestOrder.length = 0;
    this.dispose();
    this.onDissolve?.(this);
  }

  /**
   * Host setting for the per-decision clock. It may only change between deals, so a host cannot
   * shorten or disable the clock a player is already racing. The UI offers conventional presets;
   * the server accepts any whole second up to five minutes.
   */
  private setTurnTimer(peer: Peer, payload: Record<string, unknown>, id: string): boolean {
    if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以设置回合倒计时');
    if (this.engine.phase !== 'lobby' && this.engine.phase !== 'finished') {
      return this.fail(peer, id, '牌局进行中，不能修改回合倒计时');
    }
    const seconds = payload.seconds;
    if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds < 0 || seconds > 300) {
      return this.fail(peer, id, '倒计时秒数无效');
    }
    this.automation.setTurnTimer(seconds);
    return true;
  }

  // ---------------------------------------------------------------- board clock, AI and analysis

  private configureBoardClock(peer: Peer, choice: unknown, id: string): boolean {
    if (!this.engine.flag) return this.fail(peer, id, '当前游戏不支持棋钟');
    if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以设置棋钟');
    if (this.phase !== 'lobby') return this.fail(peer, id, '只能在准备阶段设置棋钟');
    const result = this.boardClock.configure(choice);
    if (!result.ok) return this.fail(peer, id, result.message);
    if (result.changed) {
      for (const player of this.players) if (player && !player.isBot) player.ready = false;
    }
    return true;
  }

  private analyzeBoard(peer: Peer, action: unknown, id: string): boolean {
    const view = this.engine.view(null);
    if (!isAnalyzableView(view)) return this.fail(peer, id, '当前游戏不支持复盘分析');
    if (view.phase !== 'finished') return this.fail(peer, id, '对局结束后才能分析本局');
    if (!this.playerFor(peer) && !(this.sharedChess && this.isHost(peer))) return this.fail(peer, id, '只有入座玩家或同屏主机可以分析');
    const result = this.boardAi.analyze(view, action);
    return result.ok || this.fail(peer, id, result.message);
  }

  /** One computer opponent, configured only by the live host before a round starts. */
  private configureBoardAi(peer: Peer, payload: Record<string, unknown>, id: string): boolean {
    const kind = this.engine.kind;
    if (!isBoardAiGame(kind)) return this.fail(peer, id, '当前游戏不支持棋类电脑对弈');
    if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以设置人机对弈');
    if (this.phase !== 'lobby') return this.fail(peer, id, '请在开局前设置电脑和难度');
    if (typeof payload.enabled !== 'boolean') return this.fail(peer, id, '人机对弈参数无效');
    const result = this.boardAi.configure(kind, payload);
    return result.ok || this.fail(peer, id, result.message);
  }

  // ---------------------------------------------------------------- bots and 托管

  /** Host adds a robot to an empty, already-placed seat in the lobby (either game). */
  private addBot(peer: Peer, payload: Record<string, unknown>, id: string): boolean {
    if (this.definition.category === 'board') return this.fail(peer, id, isBoardAiGame(this.engine.kind) ? '请在棋类准备页设置人机对弈' : this.engine.kind === 'junqi' ? '军棋仅支持真人联机' : '本游戏仅支持真人对弈');
    if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以添加机器人');
    const status = this.automation.state();
    if (!status.available) return this.fail(peer, id, status.message ?? '机器人服务暂不可用');
    if (this.engine.phase !== 'lobby') return this.fail(peer, id, '只能在准备阶段添加机器人');
    const seatId = payload.seatId;
    if (!Number.isInteger(seatId) || typeof seatId !== 'number' || seatId < 0 || seatId >= this.seatCount) {
      return this.fail(peer, id, '座位号无效');
    }
    if (seatId >= this.positions.length) return this.fail(peer, id, '该座位尚未放置');
    if (this.players[seatId]) return this.fail(peer, id, '该座位已被占用', 'SEAT_OCCUPIED');
    // Guandan bots choose a brain: strong = DanLM transformer; easy = the small DanZero ONNX.
    let agentKey: GuandanAgentKey | undefined;
    if (this.engine.kind === 'guandan') {
      agentKey = payload.strength === 'easy' ? 'danzero_v1t' : defaultGuandanAgent();
    }
    // Doudizhu carries no second model: the tier switches how the pick is drawn from the
    // official ranked action values (strong = argmax, easy = value-weighted sampling).
    const modelBacked = this.engine.kind === 'doudizhu' || this.engine.kind === 'guandan';
    const strength = modelBacked ? (payload.strength === 'easy' ? 'easy' : 'strong') : undefined;
    this.players[seatId] = this.newBot(seatId, agentKey, strength);
    return true;
  }

  /** Host removes a robot again; humans and mid-game seats are never touched. */
  private removeBot(peer: Peer, payload: Record<string, unknown>, id: string): boolean {
    if (this.definition.category === 'board') return this.fail(peer, id, isBoardAiGame(this.engine.kind) ? '请在棋类准备页设置人机对弈' : this.engine.kind === 'junqi' ? '军棋仅支持真人联机' : '本游戏仅支持真人对弈');
    if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以移除机器人');
    if (this.engine.phase !== 'lobby') return this.fail(peer, id, '只能在准备阶段移除机器人');
    const seatId = payload.seatId;
    if (!Number.isInteger(seatId) || typeof seatId !== 'number' || seatId < 0 || seatId >= this.seatCount) {
      return this.fail(peer, id, '座位号无效');
    }
    const player = this.players[seatId];
    if (!player || !player.isBot) return this.fail(peer, id, '该座位没有机器人');
    this.players[seatId] = null;
    this.invalidateAutomation();
    return true;
  }

  /** 托管: the exact authenticated player opts their own seat into automatic play or cancels it. */
  private setAutoPlay(peer: Peer, payload: Record<string, unknown>, id: string): boolean {
    if (this.definition.category === 'board') return this.fail(peer, id, isBoardAiGame(this.engine.kind) ? '请在棋类准备页设置人机对弈' : this.engine.kind === 'junqi' ? '军棋仅支持真人联机' : '本游戏仅支持真人对弈');
    const player = this.requiredPlayer(peer, id);
    if (!player) return false;
    if (typeof payload.enabled !== 'boolean') return this.fail(peer, id, '托管参数无效');
    if (!payload.enabled) {
      // Cancelling is always possible, even after a runtime failure.
      player.autoPlay = false;
      this.automation.clearFailure();
      this.invalidateAutomation();
      return true;
    }
    const status = this.automation.state();
    if (!status.available) return this.fail(peer, id, status.message ?? '托管服务暂不可用');
    if (this.engine.kind === 'guandan') {
      player.botAgent = 'danzero_v1t';
      player.botStrength = 'easy';
    }
    player.autoPlay = true;
    if (this.engine.phase === 'lobby') player.ready = true;
    return true;
  }

  /** A robot seat: no socket, always ready, managed from the start. */
  private newBot(seatId: number, agentKey: GuandanAgentKey | undefined, strength?: 'strong' | 'easy'): Player {
    return {
      seatId,
      name: `机器人${seatId + 1}`,
      token: newToken(),
      ready: true,
      connected: false,
      peer: null,
      isBot: true,
      autoPlay: true,
      ...(agentKey ? { botAgent: agentKey } : {}),
      ...(strength ? { botStrength: strength } : {}),
    };
  }

  private get canResizeSeats(): boolean {
    return this.definition.minSeats < this.definition.maxSeats && !!this.engine.setSeatCount;
  }

  private configureSeatCount(peer: Peer, count: unknown, id: string): boolean {
    if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以更改人数');
    if (this.phase !== 'lobby') return this.fail(peer, id, '只能在准备阶段更改人数');
    if (!this.canResizeSeats || !this.engine.setSeatCount) return this.fail(peer, id, '当前游戏不支持自定义人数');
    const { minSeats, maxSeats } = this.definition;
    if (!isTableSeatCount(count) || count < minSeats || count > maxSeats) {
      return this.fail(peer, id, `人数必须为 ${minSeats} 至 ${maxSeats} 的整数`);
    }
    const previous = this.seatCount;
    if (count === previous) return true;
    const occupied = this.players.slice(count).filter((player): player is Player => player !== null);
    if (occupied.length) {
      const seats = occupied.map((player) => `${player.seatId + 1} 号座`).join('、');
      return this.fail(peer, id, `请先让 ${seats} 的玩家离座`);
    }
    const result = this.engine.setSeatCount(count);
    if (!result.ok) return this.fail(peer, id, result.message);

    for (let seat = count; seat < previous; seat++) this.cancelPendingSeat(seat, '人数已调整，座位已取消');
    this.players = Array.from({ length: count }, (_, seat) => this.players[seat] ?? null);
    if (this.lastPhraseAt.length > count) this.lastPhraseAt.length = count;
    for (const player of this.players) if (player) player.ready = this.isManaged(player);
    this.positions = this.roomMode === 'phone' ? phoneSeats(count) : this.positions.slice(0, count);
    this.invalidateAutomation();
    return true;
  }

  private configureSeats(peer: Peer, payload: Record<string, unknown>, id: string): boolean {
    if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以调整座位');
    if (this.engine.kind === 'guandan') return this.fail(peer, id, '掼蛋固定四方座位，对家同队，无法自定义位置');
    if (this.definition.category === 'board') return this.fail(peer, id, `${this.definition.name}使用固定座位，无法自定义位置`);
    if (this.roomMode === 'phone') return this.fail(peer, id, '手机开一桌的座位是固定的，无法调整');
    if (this.engine.phase !== 'lobby') return this.fail(peer, id, '只能在准备阶段调整座位');
    const positions = payload.positions;
    if (!Array.isArray(positions) || positions.length > this.seatCount) return this.fail(peer, id, '座位配置无效');
    const parsed: Position[] = [];
    for (const raw of positions) {
      const p = raw as Partial<Position> | null;
      if (!p || typeof p.x !== 'number' || typeof p.y !== 'number' || typeof p.angle !== 'number') {
        return this.fail(peer, id, '座位配置无效');
      }
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.angle)) {
        return this.fail(peer, id, '座位配置无效');
      }
      parsed.push({ x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)), angle: p.angle });
    }
    if (this.players.some((p) => p !== null)) {
      // Seating has started: what is already placed is frozen, only append.
      if (parsed.length < this.positions.length) return this.fail(peer, id, '已有玩家入座，只能新增座位');
      for (let seat = 0; seat < this.positions.length; seat += 1) {
        const next = parsed[seat];
        const current = this.positions[seat];
        if (next.x !== current.x || next.y !== current.y || next.angle !== current.angle) {
          return this.fail(peer, id, '已有玩家入座，不能移动或删除已放置的座位');
        }
      }
    }
    this.positions = parsed;
    return true;
  }

  private setReady(peer: Peer, payload: Record<string, unknown>, id: string): boolean {
    const player = this.requiredPlayer(peer, id);
    if (!player) return false;
    if (this.engine.phase !== 'lobby') return this.fail(peer, id, '当前无法准备');
    if (typeof payload.ready !== 'boolean') return this.fail(peer, id, '准备状态无效');
    // A managed seat is ready by construction (a robot from its creation, a 托管 human on opting in),
    // so it may not unready itself and stall hosting: cancelling 托管 returns manual control first.
    if (!payload.ready && this.isManaged(player)) return this.fail(peer, id, '托管中，请先取消托管');
    player.ready = payload.ready;
    return true;
  }

  private renameSelf(peer: Peer, payload: Record<string, unknown>, id: string): boolean {
    const player = this.requiredPlayer(peer, id);
    if (!player) return false;
    const name = typeof payload.name === 'string' ? payload.name.trim().slice(0, 8) : '';
    if (name.length === 0) return this.fail(peer, id, '昵称无效');
    player.name = name;
    return true;
  }

  /** Host decision on a pending replacement request. Idempotent per request id. */
  private decideSeat(peer: Peer, payload: Record<string, unknown>, id: string): boolean {
    if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以处理入座申请');
    const requestId = typeof payload.requestId === 'string' ? payload.requestId : '';
    if (!requestId) return this.fail(peer, id, '申请编号无效');
    const record = this.requests.get(requestId);
    if (!record) return this.fail(peer, id, '该申请不存在或已处理');
    // Repeat decision: report success without touching tokens or seats a second time.
    if (record.status !== 'pending') return true;

    const target = this.players[record.seatId];
    if (!target || target.token !== record.previousToken) {
      record.status = 'cancelled';
      record.message = '该座位已被其他玩家使用，申请已作废';
      this.releaseRequestPointer(record.peer);
      record.peer.send(this.seatRequestMessage(record.id, record.seatId, 'cancelled', record.message));
      return true;
    }
    if (payload.approve !== true) {
      record.status = 'rejected';
      record.message = '房主拒绝了你的入座申请';
      this.releaseRequestPointer(record.peer);
      record.peer.send(this.seatRequestMessage(record.id, record.seatId, 'rejected', record.message));
      return true;
    }

    // Approval: rotate the credential, kick the old socket, keep every bit of game state, and hand
    // the requesting socket a normal session for exactly that seat. The binding itself claims the
    // socket, which cancels any queue it was still waiting in elsewhere.
    const requester = record.peer;
    if (target.peer) target.peer.supersede();
    target.token = newToken();
    target.peer = requester;
    target.name = record.name;
    target.connected = true;
    // A human takes this seat back: manual control, and any pending bot decision dies now, before
    // the session is revealed, so no stale inference can act for the new owner.
    target.isBot = false;
    target.autoPlay = false;
    this.invalidateAutomation();
    record.status = 'approved';
    record.message = '房主已同意你顶替该座位';
    this.sendSession(requester, target, record.id);
    return true;
  }

  private start(peer: Peer, id: string): boolean {
    if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以开始游戏');
    if (this.engine.phase !== 'lobby') return this.fail(peer, id, '游戏已经开始');
    if (!this.hostConnected) return this.fail(peer, id, '房主未连接');
    if (!this.sharedChess) {
      const seated = this.players.filter((p): p is Player => p !== null);
      if (seated.length !== this.seatCount) return this.fail(peer, id, `需要${SEAT_WORDS[this.seatCount]}名玩家入座`);
      // A managed seat (bot or 托管) may be offline: it is played by Room and needs no socket.
      if (!seated.every((p) => p.connected || this.isManaged(p))) return this.fail(peer, id, '有玩家掉线，等待重连');
      if (!seated.every((p) => p.ready)) return this.fail(peer, id, '有玩家尚未准备');
    }
    this.engine.start();
    return true;
  }

  private setJunqiMode(peer: Peer, payload: Record<string, unknown>, id: string): boolean {
    if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以切换军棋模式');
    if (!(this.engine instanceof JunqiGame)) return this.fail(peer, id, '当前不是军棋房间');
    if (this.phase !== 'lobby') return this.fail(peer, id, '只能在准备阶段切换军棋模式');
    const variant = payload.variant;
    if (variant !== 'two' && variant !== 'four') return this.fail(peer, id, '军棋模式无效');
    const size = variant === 'four' ? 4 : 2;
    if (size === this.seatCount) return true;
    if (size < this.seatCount && this.players.slice(size).some(Boolean)) return this.fail(peer, id, '请先让绿方、紫方离座，再切换双人模式');
    this.invalidateAutomation();
    for (let seat = size; seat < this.seatCount; seat++) this.cancelPendingSeat(seat, '军棋模式已切换，座位已取消');
    this.engine.setVariant(variant);
    this.players = Array.from({ length: size }, (_, seat) => this.players[seat] ?? null);
    for (const player of this.players) if (player) player.ready = this.isManaged(player);
    this.positions = (size === 4 ? [
      { x: 0.5, y: 0.88, angle: 0 }, { x: 0.12, y: 0.5, angle: 90 },
      { x: 0.5, y: 0.12, angle: 180 }, { x: 0.88, y: 0.5, angle: -90 },
    ] : TWO_SEATS).map((p) => ({ ...p }));
    return true;
  }

  private again(peer: Peer, id: string): boolean {
    if (!this.isHost(peer)) return this.fail(peer, id, '只有房主可以重开');
    const result = this.engine.restart();
    if (!result.ok) return this.fail(peer, id, result.message);
    for (const player of this.players) {
      if (!player) continue;
      // 托管 survives a new deal, and managed seats are ready for it again.
      player.ready = this.isManaged(player);
    }
    this.automation.clearFailure();
    this.boardAi.clearError();
    this.invalidateAutomation();
    this.boardClock.reset();
    this.boardAi.cancelAnalysis();
    this.seenActions.clear();
    this.seenOrder = [];
    return true;
  }

  // ---------------------------------------------------------------- snapshots

  /** Public read-only preview for `inspect`; no hands and no credentials. */
  summary(): RoomSummary {
    return {
      code: this.code,
      game: this.engine.kind,
      roomMode: this.roomMode,
      phase: this.engine.phase,
      seats: this.seatList(),
      hostSeatId: this.roomMode === 'phone' ? this.hostSeatId : null,
      hostConnected: this.hostConnected,
      spectatorCount: this.spectatorCount,
    };
  }

  snapshotFor(peer: Peer): Snapshot {
    // The private hand belongs to the exact live seat connection only: a superseded or foreign
    // socket gets an empty hand even if it still remembers a seat id.
    const self = this.playerFor(peer);
    const view = this.engine.view(self ? self.seatId : null);
    const kind = view.game;
    const boardAnalysis = isAnalyzableView(view) ? this.boardAi.analysisSnapshot(view) : undefined;
    const base: RoomSnapshotFields = {
      code: this.code,
      roomMode: this.roomMode,
      ...(this.canResizeSeats ? { seatCountSettings: {
        count: this.seatCount, min: this.definition.minSeats, max: this.definition.maxSeats,
      } } : {}),
      seats: this.seatList(),
      hand: self ? this.engine.handOf(self.seatId).slice() : [],
      selfSeat: self ? self.seatId : null,
      role: peer.role,
      spectatorCount: this.spectatorCount,
      spectatorPhrases: this.spectatorPhrases,
      isHost: this.isHost(peer),
      hostSeatId: this.roomMode === 'phone' ? this.hostSeatId : null,
      hostConnected: this.hostConnected,
      turnLimitSeconds: this.automation.turnLimitSeconds,
      turnRemainingMs: this.automation.turnRemainingMs,
      turnSeatId: this.automation.turnTimerSeat,
      ...(this.engine.flag ? { boardClock: this.boardClock.view() } : {}),
      ...(boardAnalysis ? { boardAnalysis } : {}),
      seatRequests: this.isHost(peer) ? this.pendingRequests() : [],
      automation: this.automation.state(),
      ...(isBoardAiGame(kind) ? { boardAi: this.boardAi.view(kind) } : {}),
      message: this.messageFor(peer),
      version: this.version,
      ...(this.dealPresentation && view.phase !== 'lobby' ? {
        dealAnimation: {
          id: this.dealPresentation.id,
          elapsedMs: Math.max(0, Date.now() - this.dealPresentation.startedAt),
          seatCount: this.dealPresentation.seatCount,
          cardsPerSeat: this.dealPresentation.cardsPerSeat,
        },
      } : {}),
    };
    // The engine's own fields decide the variant; spreading a union distributes the variants.
    return { ...base, ...view };
  }

  private seatList(): Seat[] {
    const aiConfig = this.boardAi.config;
    if (this.sharedChess) return this.positions.map((position, id) => ({
      id,
      name: aiConfig?.side === id ? `电脑·${boardAiLabel(aiConfig.difficulty)}` : isBlackFirstGame(this.engine.kind) ? stoneSideName(id) : id === 0 ? this.engine.kind === 'chess' ? '白方' : '红方' : '黑方',
      connected: this.hostConnected,
      ready: true,
      count: 0,
      passed: false,
      isBot: aiConfig?.side === id,
      autoPlay: aiConfig?.side === id,
      ...position,
    }));
    return this.positions.map((position, seat) => {
      const player = this.players[seat] ?? null;
      return {
        id: seat,
        name: player?.name ?? null,
        connected: aiConfig?.side === seat && player?.isBot ? true : player?.connected ?? false,
        ready: player?.ready ?? false,
        count: this.engine.handOf(seat).length,
        passed: this.engine.passedAt(seat),
        isBot: player?.isBot ?? false,
        ...(player?.botStrength ? { botTier: player.botStrength } : {}),
        autoPlay: player?.autoPlay ?? false,
        ...position,
      };
    });
  }

  private pendingRequests(): SeatRequest[] {
    const list: SeatRequest[] = [];
    for (const record of this.requests.values()) {
      if (record.status !== 'pending') continue;
      list.push({
        id: record.id,
        seatId: record.seatId,
        name: record.name,
        previousName: record.previousName,
        connected: this.players[record.seatId]?.connected ?? false,
      });
    }
    return list;
  }

  private messageFor(peer: Peer): string {
    if (this.boardAi.config && this.phase === 'playing') {
      if (this.boardAi.error) return `电脑行棋已暂停：${this.boardAi.error}`;
      if (!this.hostConnected || this.paused()) return '等待玩家重连后继续';
      if (this.boardAi.thinking) return '电脑正在思考，请稍候';
    }
    if (this.engine.phase === 'lobby') {
      if (this.sharedChess) return '两人共用这块平板，直接开始对弈';
      if (this.positions.length < this.seatCount) return `请房主放置座位（${this.positions.length}/${this.seatCount}）`;
      const seated = this.players.filter((player) => player !== null).length;
      if (seated < this.seatCount) return `等待玩家入座（${seated}/${this.seatCount}）`;
      const allReady = this.players.every((player) => player === null || player.ready);
      return allReady ? '等待房主开始游戏' : '等待玩家准备';
    }
    if (this.paused()) return '有玩家掉线，等待重连';
    const self = this.playerFor(peer);
    return this.engine.statusText(self ? self.seatId : null, (seat) => this.sharedChess ? isBlackFirstGame(this.engine.kind) ? stoneSideName(seat) : seat === 0 ? this.engine.kind === 'chess' ? '白方' : '红方' : '黑方' : this.players[seat]?.name ?? `玩家${seat + 1}`);
  }

  // ---------------------------------------------------------------- identity & automation coordination

  /**
   * True while a seat the engine still needs is offline: game commands wait for the reconnect. A
   * managed seat (bot or 托管) keeps playing while offline, so it never pauses the table.
   */
  private paused(): boolean {
    return this.players.some(
      (player) =>
        player !== null &&
        !this.isManaged(player) &&
        !player.connected &&
        this.engine.requiresConnection(player.seatId),
    );
  }

  /** The player this exact live connection owns, or null for tables, waiters and stale sockets. */
  private playerFor(peer: Peer): Player | null {
    if (peer.role !== 'player' || peer.seatId === null) return null;
    const player = this.players[peer.seatId];
    if (!player) return null;
    if (player.peer !== peer || player.token !== peer.token) return null;
    return player;
  }

  private isHost(peer: Peer): boolean {
    if (this.roomMode === 'tablet') {
      return peer.role === 'table' && this.hostPeer === peer && peer.seatId === null && peer.token === this.hostToken;
    }
    if (this.hostSeatId === null) return false;
    const player = this.playerFor(peer);
    return player !== null && player.seatId === this.hostSeatId;
  }

  private spectatorFor(peer: Peer): Spectator | null {
    if (peer.room !== this || peer.role !== 'spectator' || peer.seatId !== null || !peer.token) return null;
    const spectator = this.spectators.get(peer.token);
    return spectator?.peer === peer ? spectator : null;
  }

  private authenticated(peer: Peer): boolean {
    return peer.room === this && (this.isHost(peer) || this.playerFor(peer) !== null || this.spectatorFor(peer) !== null);
  }

  /** A seat Room plays by itself: a host-added bot, or a human who opted into 托管. */
  private isManaged(player: Player): boolean {
    return player.isBot || player.autoPlay;
  }

  /** Discard pending work because the state that authorised it changed. */
  private invalidateAutomation(): void {
    this.automation.invalidate();
    this.boardAi.cancel();
  }

  /** Re-arm after any change: cancel while the room is paused or unavailable, else look for a turn. */
  private refreshAutomation(): void {
    if (isBoardAiGame(this.engine.kind)) { this.boardAi.refresh(); return; }
    this.automation.refresh();
  }

  // ---------------------------------------------------------------- internals

  private newPlayer(seatId: number, name: string, peer: Peer): Player {
    return {
      seatId,
      name,
      token: newToken(),
      ready: false,
      connected: true,
      peer,
      isBot: false,
      autoPlay: false,
    };
  }

  /** Bind a socket to a seat and hand it the session for it. */
  private bindPlayer(peer: Peer, player: Player, requestId: string): void {
    this.sendSession(peer, player, requestId);
    this.touchAndBroadcast();
  }

  /** Session + ack for an existing seat; the caller owns version/broadcast timing. */
  private sendSession(peer: Peer, player: Player, requestId: string): void {
    // A socket holds one identity: an accepted seat ends any replacement request it was waiting in,
    // here or in another room, and clears the pointer.
    this.claimPeer(peer);
    if (this.spectatorFor(peer)) this.spectators.delete(peer.token!);
    peer.room = this;
    peer.role = 'player';
    peer.seatId = player.seatId;
    peer.token = player.token;
    peer.send({
      type: 'session',
      id: requestId,
      code: this.code,
      game: this.engine.kind,
      roomMode: this.roomMode,
      token: player.token,
      role: 'player',
      seatId: player.seatId,
    });
    peer.send({ type: 'ack', id: requestId });
  }

  private seatRequestMessage(
    requestId: string,
    seatId: number,
    status: 'pending' | 'rejected' | 'cancelled',
    message: string,
  ): ServerMessage {
    return { type: 'seat-request', id: requestId, requestId, code: this.code, seatId, status, message };
  }

  /** Re-answer a repeated requestSeat without filing or granting anything twice. */
  private replayRequest(peer: Peer, record: SeatRequestRecord, requestId: string): void {
    if (record.status === 'approved') {
      const occupant = this.players[record.seatId];
      if (occupant && occupant.peer === peer) {
        this.sendSession(peer, occupant, requestId);
        peer.send({ type: 'state', state: this.snapshotFor(peer) });
        return;
      }
      peer.send(this.seatRequestMessage(requestId, record.seatId, 'cancelled', '该座位的顶替已经完成'));
      peer.send({ type: 'ack', id: requestId });
      return;
    }
    if (record.status === 'pending') peer.requestRoom = this;
    else this.releaseRequestPointer(peer);
    peer.send(this.seatRequestMessage(requestId, record.seatId, record.status === 'pending' ? 'pending' : record.status, record.message));
    peer.send({ type: 'ack', id: requestId });
  }

  /**
   * One socket, one room: drop any pending seat request this socket filed elsewhere through that
   * room's own cancel path, so its queue cannot later approve and pull the socket back.
   */
  private claimPeer(peer: Peer): void {
    const other = peer.requestRoom;
    if (other && other !== this) other.cancelSeatRequest(peer);
    this.cancelRequestsOf(peer);
    peer.requestRoom = null;
  }

  /**
   * Drop this room's claim on the socket's pointer once the request it named is finished. A newer
   * request of the same socket may still be pending here (its id superseded the finished one), and
   * only that pending request owns the pointer — otherwise a close would cancel nothing while a
   * dead waiter stayed in the queue.
   */
  private releaseRequestPointer(peer: Peer): void {
    if (peer.requestRoom !== this) return;
    for (const record of this.requests.values()) {
      if (record.peer === peer && record.status === 'pending') return;
    }
    peer.requestRoom = null;
  }

  /** Mark every pending request of this socket cancelled; returns whether anything changed. */
  private cancelRequestsOf(peer: Peer): boolean {
    let changed = false;
    for (const record of this.requests.values()) {
      if (record.peer !== peer || record.status !== 'pending') continue;
      record.status = 'cancelled';
      record.message = '申请已取消';
      changed = true;
    }
    if (peer.requestRoom === this) peer.requestRoom = null;
    return changed;
  }

  private pruneRequests(): void {
    while (this.requests.size > MAX_REMEMBERED_REQUESTS) {
      const index = this.requestOrder.findIndex((id) => this.requests.get(id)?.status !== 'pending');
      if (index < 0) break;
      const [oldest] = this.requestOrder.splice(index, 1);
      if (oldest !== undefined) this.requests.delete(oldest);
    }
  }

  /** Hand host rights of a phone room to a connected player, or to nobody if all are offline. */
  private reassignHost(): void {
    // Robots never gain host rights: only a connected human may take the phone-room seat over.
    const next = this.players.find((p): p is Player => p !== null && p.connected && !p.isBot);
    this.hostSeatId = next ? next.seatId : null;
  }

  private requiredPlayer(peer: Peer, id: string): Player | null {
    if (peer.role !== 'player' || peer.seatId === null) {
      this.fail(peer, id, '只有玩家可以执行该操作');
      return null;
    }
    const player = this.playerFor(peer);
    if (!player) {
      this.fail(peer, id, '连接已失效，请重新进入房间', 'INVALID_CREDENTIAL');
      return null;
    }
    return player;
  }

  private fail(peer: Peer, id: string, message: string, code?: ErrorCode): false {
    peer.send({ type: 'error', id: id || undefined, message, ...(code ? { code } : {}) });
    return false;
  }

  private touchAndBroadcast(): void {
    if (this.empty) {
      if (this.emptySince === null) this.emptySince = Date.now();
    } else {
      this.emptySince = null;
    }
    this.version += 1;
    // Roster/connection changes decide whether automation and clocks may run at all.
    const now = this.boardNow();
    if (!this.boardClock.expire(now)) this.boardClock.refresh(now);
    this.refreshAutomation();
    this.automation.refreshTurnTimer();
    this.broadcast();
  }

  /** Viewers affect the public roster count, never pause, clocks or room retention. */
  private publishSpectators(): void {
    this.version += 1;
    this.broadcast();
  }

  /** Stop every room-owned timer/work item: called before deletion and on process shutdown. */
  dispose(message = '房间已关闭'): void {
    this.invalidateAutomation();
    this.boardAi.cancelAnalysis();
    this.automation.clearTurnTimer();
    this.boardClock.stop(this.boardNow());
    for (const spectator of this.spectators.values()) {
      const peer = spectator.peer;
      if (!peer) continue;
      this.cancelRequestsOf(peer);
      peer.send({ type: 'dissolved', code: this.code, message });
      peer.room = null;
      peer.role = 'table';
      peer.token = null;
    }
    this.spectators.clear();
  }

  broadcast(): void {
    this.collectObserve();
    if (this.hostPeer) this.hostPeer.send({ type: 'state', state: this.snapshotFor(this.hostPeer) });
    for (const player of this.players) {
      if (player?.peer) player.peer.send({ type: 'state', state: this.snapshotFor(player.peer) });
    }
    for (const spectator of this.spectators.values()) {
      if (spectator.peer) spectator.peer.send({ type: 'state', state: this.snapshotFor(spectator.peer) });
    }
  }

  /** One ephemeral message to every currently bound device. */
  private sendToAudience(message: ServerMessage): void {
    if (this.hostPeer) this.hostPeer.send(message);
    for (const player of this.players) {
      if (player?.peer) player.peer.send(message);
    }
    for (const spectator of this.spectators.values()) spectator.peer?.send(message);
  }

  /** The opt-in collector records one deal per seed instance and one result per finish. */
  private collectObserve(): void {
    if (!guandanCollector.enabled || !(this.engine instanceof GuandanGame)) return;
    const engine = this.engine;
    const seed = engine.dealSeed;
    if (seed !== null && seed !== this.collectSeedRef) {
      this.collectSeedRef = seed;
      this.collectFinishDeal = -1;
      this.collectDealSeq += 1;
      guandanCollector.deal(
        {
          roomCode: this.code,
          game: 'guandan',
          dealSeq: this.collectDealSeq,
          deal: engine.deal,
          level: seed.playedLevel,
          teamLevels: [seed.teamLevels[0], seed.teamLevels[1]],
          leader: seed.leader,
          hands: seed.hands,
          tribute: engine.exchange.pairs,
        },
        null,
      );
    }
    if (engine.phase === 'finished' && this.collectFinishDeal !== engine.deal) {
      this.collectFinishDeal = engine.deal;
      guandanCollector.dealResult(
        { roomCode: this.code, game: 'guandan', deal: engine.deal, dealSeq: this.collectDealSeq },
        engine.result,
      );
    }
  }
}
