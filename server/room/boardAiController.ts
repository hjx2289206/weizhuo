import { BOARD_AI_DIFFICULTIES, boardAiLabel, isBoardAiDifficulty, type BoardAiConfig, type BoardAiGame } from '../../shared/boardAi';
import { analysisRecord, isAnalyzableView, type AnalyzableView, type AnalysisPosition, type BoardAnalysisResult } from '../../shared/boardAnalysis';
import type { GameView, RoomSnapshotFields } from '../../shared/protocol';
import type { BoardAiPolicy } from '../bots/boardAi';
import { boardAiContext } from '../bots/boardAiAdapters';
import type { BoardAnalysisPolicy } from '../bots/boardAnalysis';
import type { GameCommandType, GameResult } from '../games/types';
import { ANALYSIS_PROGRESS_MS, type PendingBoardAi, type PendingBoardAnalysis } from './types';

/** Retain the server's single slot until the policy has closed its engine session. */
let activeBoardAnalysis: PendingBoardAnalysis | null = null;

export interface BoardAiHost {
  readonly sharedChess: boolean;
  readonly hostConnected: boolean;
  view(): GameView;
  command(seatId: number, type: GameCommandType, payload: Record<string, unknown>): GameResult;
  paused(): boolean;
  automationEpoch(): number;
  boardNow(): number;
  hasHumanAt(side: 0 | 1): boolean;
  isBotAt(side: 0 | 1): boolean;
  setBotSeat(side: 0 | 1, name: string): void;
  clearBotSeat(side: 0 | 1): void;
  cancelPendingSeat(seatId: number, message: string): void;
  invalidateAutomation(): void;
  onAiMoveCommitted(): void;
  onAiFailed(): void;
  onAnalysisUpdated(): void;
}

/** Owns both board-game computer opponent moves and finished-board post-game analysis. */
export class BoardAiController {
  private _config: BoardAiConfig | null = null;
  private _error: string | null = null;
  private pending: PendingBoardAi | null = null;
  private pendingAnalysis: PendingBoardAnalysis | null = null;
  private analysis: BoardAnalysisResult | null = null;

  constructor(
    private readonly host: BoardAiHost,
    private readonly boardPolicy: BoardAiPolicy,
    private readonly analysisPolicy: BoardAnalysisPolicy,
  ) {}

  get config(): BoardAiConfig | null {
    return this._config;
  }

  get error(): string | null {
    return this._error;
  }

  get thinking(): boolean {
    return this.pending !== null;
  }

  clearError(): void {
    this._error = null;
  }

  retry(): boolean {
    if (!this._config || !this._error) return false;
    this._error = null;
    return true;
  }

  view(kind: BoardAiGame): NonNullable<RoomSnapshotFields['boardAi']> {
    return {
      config: this._config ? { ...this._config } : null,
      levels: BOARD_AI_DIFFICULTIES.map((item) => ({ ...item, ...this.boardPolicy.availability(kind, item.id) })),
      thinking: this.pending !== null,
      error: this._error,
    };
  }

  configure(kind: BoardAiGame, payload: Record<string, unknown>): { ok: true } | { ok: false; message: string } {
    if (!payload.enabled) {
      if (this._config && !this.host.sharedChess && this.host.isBotAt(this._config.side)) {
        this.host.clearBotSeat(this._config.side);
      }
      this._config = null;
      this._error = null;
      this.host.invalidateAutomation();
      return { ok: true };
    }
    const side = payload.side;
    const difficulty = payload.difficulty;
    if ((side !== 0 && side !== 1) || !isBoardAiDifficulty(difficulty)) {
      return { ok: false, message: '请选择电脑执子和有效难度' };
    }
    const status = this.boardPolicy.availability(kind, difficulty);
    if (!status.available) {
      return { ok: false, message: status.message ?? '这个难度的电脑暂不可用' };
    }
    if (!this.host.sharedChess) {
      if (this.host.hasHumanAt(side)) {
        return { ok: false, message: '该位置已有真人，不能替换成电脑' };
      }
      if (this._config && this._config.side !== side && this.host.isBotAt(this._config.side)) {
        this.host.clearBotSeat(this._config.side);
      }
      this.host.setBotSeat(side, `电脑·${boardAiLabel(difficulty)}`);
      this.host.cancelPendingSeat(side, '该座位已设为电脑，请选择其他房间');
    }
    this._config = { side, difficulty };
    this._error = null;
    this.host.invalidateAutomation();
    return { ok: true };
  }

  cancel(): void {
    const pending = this.pending;
    this.pending = null;
    if (!pending) return;
    clearTimeout(pending.timer);
    clearTimeout(pending.guard);
    pending.controller.abort();
  }

  isCurrent(pending: PendingBoardAi, view: GameView): boolean {
    if (this.pending !== pending || pending.epoch !== this.host.automationEpoch() || !this.host.hostConnected || this.host.paused()) {
      return false;
    }
    if (this._config?.side !== pending.side || this._config.difficulty !== pending.difficulty || this._error) {
      return false;
    }
    if (view.phase !== 'playing' || view.turn !== pending.side) return false;
    const board = boardAiContext(view);
    return board?.roundId === pending.roundId && board.ply === pending.ply;
  }

  refresh(): void {
    const config = this._config;
    if (!config || this._error || !this.host.hostConnected || this.host.paused()) {
      this.cancel();
      return;
    }
    const view = this.host.view();
    const board = boardAiContext(view);
    if (!board || view.phase !== 'playing' || view.turn !== config.side) {
      this.cancel();
      return;
    }
    if (this.pending && this.isCurrent(this.pending, view)) return;
    this.cancel();
    const pending: PendingBoardAi = {
      controller: new AbortController(),
      roundId: board.roundId,
      ply: board.ply,
      side: config.side,
      epoch: this.host.automationEpoch(),
      difficulty: config.difficulty,
    };
    this.pending = pending;
    pending.timer = setTimeout(() => void this.run(pending), board.delayMs);
    pending.timer.unref();
    // Includes queue time: a busy or hung engine never leaves the UI thinking forever.
    pending.guard = setTimeout(() => {
      if (this.pending === pending) this.fail('电脑响应超时，请重试');
    }, 15000);
    pending.guard.unref();
  }

  private async run(pending: PendingBoardAi): Promise<void> {
    const view = this.host.view();
    const board = boardAiContext(view);
    if (!board || !this.isCurrent(pending, view)) {
      if (this.pending === pending) this.cancel();
      return;
    }
    try {
      const move = await this.boardPolicy.chooseMove(board.position(), pending.difficulty, pending.controller.signal);
      if (!this.isCurrent(pending, this.host.view())) return;
      const { type, payload } = board.command(move);
      const result = this.host.command(pending.side, type, payload);
      if (!result.ok) {
        this.fail(`电脑返回的走法无效：${result.message}`);
        return;
      }
      this.cancel();
      this.host.onAiMoveCommitted();
    } catch (error) {
      if (this.pending === pending) {
        this.fail(error instanceof Error ? error.message : '电脑行棋失败');
      }
    }
  }

  private fail(message: string): void {
    this.cancel();
    this._error = message;
    this.host.onAiFailed();
  }

  // ---------------------------------------------------------------- finished-board analysis

  analyze(view: AnalyzableView, action: unknown): { ok: true } | { ok: false; message: string } {
    const record = analysisRecord(view);
    if (action === 'cancel') {
      if (this.pendingAnalysis?.roundId !== record.roundId) {
        return { ok: false, message: '当前没有正在运行的分析' };
      }
      this.cancelAnalysis();
      return { ok: true };
    }
    if (action !== 'start') return { ok: false, message: '分析操作无效' };
    if (this.pendingAnalysis) return { ok: false, message: '本局正在分析' };
    if (activeBoardAnalysis) {
      const message = activeBoardAnalysis.owner === this
        ? '上一次分析正在停止，请稍后再试'
        : '服务器正在分析其他对局，请稍后再试';
      return { ok: false, message };
    }
    const availability = this.analysisPolicy.availability(view.game);
    if (!availability.available) {
      return { ok: false, message: availability.message ?? '棋类引擎不可用' };
    }

    const pending: PendingBoardAnalysis = {
      owner: this,
      roundId: record.roundId,
      controller: new AbortController(),
      positions: [],
      lastPublishedAt: this.host.boardNow(),
    };
    this.pendingAnalysis = activeBoardAnalysis = pending;
    this.analysis = this.analysisState(view, 'running');
    void this.runAnalysis(pending, view);
    return { ok: true };
  }

  analysisSnapshot(view: AnalyzableView): NonNullable<RoomSnapshotFields['boardAnalysis']> {
    const { roundId } = analysisRecord(view);
    if (this.analysis && this.analysis.roundId !== roundId) this.cancelAnalysis();
    const availability = this.analysisPolicy.availability(view.game);
    return {
      ...(this.analysis ?? this.analysisState(view, 'idle')),
      available: availability.available,
      unavailableReason: availability.message,
    };
  }

  cancelAnalysis(): void {
    const pending = this.pendingAnalysis;
    this.pendingAnalysis = null;
    this.analysis = null;
    pending?.controller.abort();
  }

  private analysisState(
    view: AnalyzableView,
    status: BoardAnalysisResult['status'],
    positions: AnalysisPosition[] = [],
    error: string | null = null,
  ): BoardAnalysisResult {
    const { roundId, moves } = analysisRecord(view);
    return { roundId, status, total: moves.length + 1, completed: positions.length, positions: [...positions], error };
  }

  private analysisCurrent(pending: PendingBoardAnalysis): boolean {
    if (this.pendingAnalysis !== pending || pending.controller.signal.aborted) return false;
    const view = this.host.view();
    if (view.phase === 'finished' && isAnalyzableView(view) && analysisRecord(view).roundId === pending.roundId) {
      return true;
    }
    this.cancelAnalysis();
    return false;
  }

  private async runAnalysis(pending: PendingBoardAnalysis, view: AnalyzableView): Promise<void> {
    const publish = (status: BoardAnalysisResult['status'], error: string | null = null) => {
      this.analysis = this.analysisState(view, status, pending.positions, error);
      this.host.onAnalysisUpdated();
    };
    try {
      // Let the command publish its acknowledgment and initial state before progress callbacks.
      await Promise.resolve();
      if (!this.analysisCurrent(pending)) return;
      await this.analysisPolicy.analyze(view, pending.controller.signal, (position) => {
        if (!this.analysisCurrent(pending)) return;
        pending.positions.push(position);
        const now = this.host.boardNow();
        if (now - pending.lastPublishedAt < ANALYSIS_PROGRESS_MS) return;
        pending.lastPublishedAt = now;
        publish('running');
      });
      if (this.analysisCurrent(pending)) publish('done');
    } catch (error) {
      if (this.analysisCurrent(pending)) {
        publish('failed', error instanceof Error ? error.message : '棋类引擎异常');
      }
    } finally {
      if (this.pendingAnalysis === pending) this.pendingAnalysis = null;
      if (activeBoardAnalysis === pending) activeBoardAnalysis = null;
    }
  }
}
