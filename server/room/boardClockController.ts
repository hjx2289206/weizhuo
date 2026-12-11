import {
  BOARD_CLOCK_PRESETS,
  boardClockBudget,
  boardClockOptions,
  initialBoardClockTime,
  spendBoardClock,
  type BoardClockPreset,
  type BoardClockSide,
  type BoardClockTime,
  type BoardClockView,
} from '../../shared/boardClock';
import type { GameKind, Phase } from '../../shared/protocol';

export interface BoardClockHost {
  readonly kind: GameKind;
  readonly phase: Phase;
  readonly hostConnected: boolean;
  boardNow(): number;
  paused(): boolean;
  turn(): number | null;
  boardAiSide(): 0 | 1 | null;
  flagSide(side: BoardClockSide): boolean;
  invalidateAutomation(): void;
  onTimeoutExpired(): void;
}

/** Owns board-game chess clock presets, remaining times, active turn countdowns and flag expiry. */
export class BoardClockController {
  private preset: BoardClockPreset = 'off';
  private times: [BoardClockTime, BoardClockTime] = [initialBoardClockTime('off'), initialBoardClockTime('off')];
  private run: { side: BoardClockSide; startedAt: number } | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly host: BoardClockHost) {}

  configure(choice: unknown): { ok: true; changed: boolean } | { ok: false; message: string } {
    const preset = boardClockOptions(this.host.kind).find((option) => option === choice);
    if (!preset) return { ok: false, message: '棋钟选项无效' };
    if (preset === this.preset) return { ok: true, changed: false };
    this.preset = preset;
    this.reset();
    return { ok: true, changed: true };
  }

  reset(): void {
    this.stop(this.host.boardNow());
    this.times = [initialBoardClockTime(this.preset), initialBoardClockTime(this.preset)];
  }

  time(side: BoardClockSide, at: number): BoardClockTime {
    const run = this.run;
    const time = this.times[side];
    return run?.side === side
      ? spendBoardClock(time, at - run.startedAt, BOARD_CLOCK_PRESETS[this.preset].periodMs)
      : { ...time };
  }

  view(): BoardClockView {
    const at = this.host.boardNow();
    const aiSide = this.host.boardAiSide();
    const time = (side: BoardClockSide) => (this.preset === 'off' || aiSide === side ? null : this.time(side, at));
    return { preset: this.preset, times: [time(0), time(1)], running: this.run?.side ?? null };
  }

  stop(at: number): void {
    const run = this.run;
    if (!run) return;
    this.times[run.side] = this.time(run.side, at);
    this.run = null;
    this.clearTimer();
  }

  completeTurn(at: number): void {
    const side = this.run?.side;
    if (side === undefined) return;
    const preset = BOARD_CLOCK_PRESETS[this.preset];
    this.stop(at);
    const time = this.times[side];
    time.mainMs += preset.incrementMs;
    if (time.periodsLeft > 0) time.periodRemainingMs = preset.periodMs;
  }

  refresh(at = this.host.boardNow()): void {
    if (this.preset === 'off') return;
    // A shared tablet's two local sides aren't in the phone roster checked by paused().
    const turn = this.host.phase === 'playing' && this.host.hostConnected && !this.host.paused() ? this.host.turn() : null;
    const aiSide = this.host.boardAiSide();
    const side = (turn === 0 || turn === 1) && turn !== aiSide ? turn : null;
    if (side === (this.run?.side ?? null)) return;
    this.stop(at);
    if (side === null) return;
    this.run = { side, startedAt: this.host.boardNow() };
    this.arm();
  }

  arm(): void {
    const run = this.run;
    if (!run) return;
    const now = this.host.boardNow();
    const remaining = boardClockBudget(this.time(run.side, now), BOARD_CLOCK_PRESETS[this.preset].periodMs);
    this.timer = setTimeout(() => {
      if (this.run !== run) return;
      this.timer = null;
      if (!this.expire(this.host.boardNow())) {
        this.arm();
        return;
      }
      this.host.onTimeoutExpired();
    }, Math.max(1, Math.ceil(remaining)));
    this.timer.unref();
  }

  /** Both the deadline callback and the command path settle against the same monotonic clock. */
  expire(at: number): boolean {
    const run = this.run;
    if (!run) return false;
    const remaining = this.time(run.side, at);
    if (remaining.mainMs > 0 || remaining.periodsLeft > 0) return false;
    this.stop(at);
    if (!this.host.flagSide(run.side)) return false;
    this.host.invalidateAutomation();
    return true;
  }

  clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
