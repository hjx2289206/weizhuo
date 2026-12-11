import { randomBytes } from 'node:crypto';
import type { GameDefinition } from '../../shared/gameCatalog';
import type { BoardAiConfig } from '../../shared/boardAi';
import type { AnalysisPosition } from '../../shared/boardAnalysis';
import type { GameKind, Position, RoomRole, ServerMessage } from '../../shared/protocol';
import type { GuandanAgentKey } from '../bots/guandan';
import { ChessGame } from '../games/chess';
import { DoudizhuGame } from '../games/doudizhu';
import { GuandanGame } from '../games/guandan';
import { JunqiGame } from '../games/junqi';
import { PaodekuaiGame } from '../games/paodekuai';
import { ReversiGame } from '../games/reversi';
import { StoneGame } from '../games/stones';
import type { GameContext, RoomGame } from '../games/types';
import { XiangqiGame } from '../games/xiangqi';
import type { Room } from '../room';

export const MAX_REMEMBERED_ACTIONS = 256;
export const MAX_REMEMBERED_REQUESTS = 64;
export const MAX_SPECTATORS = 8;
export const ANALYSIS_PROGRESS_MS = 500;

/** The separator is outside the alphabet of player and table credentials. */
export const SPECTATOR_PREFIX = 'spectator:';

/** Bot action cadence: a visible, cancellable gap between two automatic actions. */
export const AUTOMATION_INTERVAL_MS = 600;
/** Guandan keeps a short readable pause without adding 600ms to every model call. */
export const GUANDAN_AUTOMATION_INTERVAL_MS = 250;
/** Hard cap on one inference round trip before the room gives up and reports it. */
export const AUTOMATION_TIMEOUT_MS = 20_000;
/** Quick phrases are human-paced; this only suppresses accidental double taps. */
export const PHRASE_COOLDOWN_MS = 900;

/** One socket owns one identity: a bound connection returns to the hall before taking another. */
export const BOUND_ELSEWHERE = '你已经在一个房间里，请先返回大厅';

export const ENGINE_FACTORIES: Record<GameKind, (context: GameContext) => RoomGame> = {
  doudizhu: (context) => new DoudizhuGame(context),
  guandan: (context) => new GuandanGame(context),
  paodekuai: (context) => new PaodekuaiGame(context),
  xiangqi: () => new XiangqiGame(),
  go: () => new StoneGame('go'),
  gomoku: () => new StoneGame('gomoku'),
  reversi: () => new ReversiGame(),
  chess: () => new ChessGame(),
  junqi: () => new JunqiGame(),
};

export const TWO_SEATS: readonly Position[] = [
  { x: 0.5, y: 0.88, angle: 0 },
  { x: 0.5, y: 0.12, angle: 180 },
];

/**
 * Canonical phone seats per game, in seat order, following the table convention
 * (bottom 0deg, left 90deg, top 180deg, right -90deg): Doudizhu bottom/left/right,
 * Guandan bottom/right/top/left so that next=right and partner=opposite.
 */
export const PHONE_SEATS: Partial<Record<GameKind, readonly Position[]>> = {
  chess: TWO_SEATS,
  go: TWO_SEATS,
  gomoku: TWO_SEATS,
  reversi: TWO_SEATS,
  xiangqi: TWO_SEATS,
  junqi: TWO_SEATS,
  doudizhu: [
    { x: 0.5, y: 0.88, angle: 0 },
    { x: 0.1, y: 0.5, angle: 90 },
    { x: 0.9, y: 0.5, angle: -90 },
  ],
  guandan: [
    { x: 0.5, y: 0.88, angle: 0 },
    { x: 0.9, y: 0.5, angle: -90 },
    { x: 0.5, y: 0.12, angle: 180 },
    { x: 0.1, y: 0.5, angle: 90 },
  ],
};

export const SEAT_WORDS: Record<number, string> = {
  2: '两',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
  7: '七',
  8: '八',
};

/** In-process engine construction for tests; the socket create path only passes a GameKind. */
export interface RoomEngineSetup {
  definition: GameDefinition;
  createEngine(context: GameContext): RoomGame;
}

/** Transport-agnostic connection handle owned by the socket layer. */
export interface Peer {
  id: string;
  role: RoomRole;
  seatId: number | null;
  token: string | null;
  /** Room this peer is bound to; set by the bind* methods below. */
  room: Room | null;
  /**
   * Room holding this still-unbound connection's pending seat request, so the socket layer can
   * cancel the request when the socket closes. Null for bound peers and idle waiters.
   */
  requestRoom: Room | null;
  send(message: ServerMessage): void;
  /** Close the underlying socket when a fresher connection resumes the same identity. */
  supersede(): void;
}

/** Roster/identity/automation only: cards and per-seat play state belong to the game engine. */
export interface Player {
  seatId: number;
  name: string;
  token: string;
  ready: boolean;
  connected: boolean;
  peer: Peer | null;
  /** Host-added DouZero robot: no socket, and never granted host rights. */
  isBot: boolean;
  /** Played automatically by Room: a bot, or a human who opted into 托管 themselves. */
  autoPlay: boolean;
  /** Guandan bots only: which DanLM bundle plays this seat (strong transformer or the small ONNX). */
  botAgent?: GuandanAgentKey;
  /** Both games: the difficulty tier the host chose for this robot. */
  botStrength?: 'strong' | 'easy';
}

export interface Spectator {
  peer: Peer | null;
  lastPhraseAt: number;
}

/** One scheduled or in-flight automatic action; the room keeps at most one at a time. */
export interface PendingDecision {
  seatId: number;
  /** Room automation generation when this decision was authorised. */
  generation: number;
  phase: 'bidding' | 'playing' | 'tribute';
  turn: number | null;
  version: number;
  historyLength: number;
  trickStartIndex: number;
  handSignature: string;
  token: string;
  /** Guandan exchange decisions only: which owed card this seat still owes. */
  tributeKind?: 'tribute' | 'return';
  eligibleSignature?: string;
  timer: NodeJS.Timeout | undefined;
  guard: NodeJS.Timeout | undefined;
  controller: AbortController | null;
}

export interface PendingBoardAi {
  controller: AbortController;
  timer?: NodeJS.Timeout;
  guard?: NodeJS.Timeout;
  roundId: string;
  ply: number;
  side: 0 | 1;
  epoch: number;
  difficulty: BoardAiConfig['difficulty'];
}

export interface PendingBoardAnalysis {
  owner: object;
  roundId: string;
  controller: AbortController;
  positions: AnalysisPosition[];
  lastPublishedAt: number;
}

/** One human decision covered by the host's turn clock. */
export interface TurnTimerTarget {
  seatId: number;
  kind: 'bid' | 'play' | 'tribute' | 'return';
  /** Credential of the occupant: a seat takeover starts a fresh clock. */
  token: string;
  /** Guandan exchange choices only: exact eligible set, so a hand change re-arms. */
  eligibleSignature: string;
}

export interface SeatRequestRecord {
  id: string;
  peer: Peer;
  seatId: number;
  name: string;
  previousName: string;
  /** Occupant token when the request was filed; a newer occupant makes the request stale. */
  previousToken: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  message: string;
}

export interface DealPresentation {
  id: number;
  startedAt: number;
  seatCount: number;
  cardsPerSeat: number;
}

export function newToken(): string {
  return randomBytes(24).toString('base64url');
}

/** Free-form display name: trimmed, capped at 8 chars, seat default when empty. */
export function normalizeName(raw: unknown, seatId: number): string {
  const trimmed = typeof raw === 'string' ? raw.trim().slice(0, 8) : '';
  return trimmed.length > 0 ? trimmed : `玩家${seatId + 1}`;
}
