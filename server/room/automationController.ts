import { isBoardAiGame } from '../../shared/boardAi';
import { dealDuration } from '../../shared/dealAnimation';
import type { GameDefinition } from '../../shared/gameCatalog';
import { guandanRankStrength } from '../../shared/guandan';
import type { DoudizhuGameFields, GuandanGameFields, RoomAutomation } from '../../shared/protocol';
import type { DouZeroPolicy, DouZeroState } from '../bots/douzero';
import { defaultGuandanAgent, type GuandanPolicy, type GuandanTurnInput } from '../bots/guandan';
import { GuandanGame } from '../games/guandan';
import type { GameCommandType, GameResult, RoomGame, TimeoutAction } from '../games/types';
import {
  AUTOMATION_INTERVAL_MS,
  AUTOMATION_TIMEOUT_MS,
  GUANDAN_AUTOMATION_INTERVAL_MS,
  type DealPresentation,
  type PendingDecision,
  type Player,
  type TurnTimerTarget,
} from './types';

export interface AutomationHost {
  readonly code: string;
  readonly definition: GameDefinition;
  readonly engine: RoomGame;
  readonly seatCount: number;
  readonly version: number;
  readonly players: (Player | null)[];
  readonly dealPresentation: DealPresentation | null;
  readonly policy: DouZeroPolicy;
  readonly guandanPolicy: GuandanPolicy;
  paused(): boolean;
  isManaged(player: Player): boolean;
  recordCommand(seatId: number | null, type: GameCommandType, payload: Record<string, unknown>): void;
  onAutomationCommitted(): void;
  onAutomationFailed(): void;
  onTurnTimeoutCommitted(): void;
}

/** Owns card-game bot/托管 automation decisions and the per-decision human turn clock. */
export class AutomationController {
  /** Public runtime failure for this room; null until automation actually fails here. */
  private automationFailure: string | null = null;
  /** Bumped whenever pending automation must be discarded (toggle, takeover, restart, ...). */
  private automationEpoch = 0;
  private pendingDecision: PendingDecision | null = null;
  private nextAutomationAt = 0;

  /** Host-selected per-decision clock; 0 keeps the previous untimed behaviour. */
  private _turnLimitSeconds = 0;
  private turnTimer: NodeJS.Timeout | null = null;
  private turnTimerDeadline: number | null = null;
  private _turnTimerSeat: number | null = null;
  private turnTimerSignature: string | null = null;
  /** Bumped whenever the armed timer is cleared, so a queued callback cannot act twice. */
  private turnTimerEpoch = 0;

  constructor(private readonly host: AutomationHost) {}

  get hasPendingDecision(): boolean {
    return this.pendingDecision !== null;
  }

  get epoch(): number {
    return this.automationEpoch;
  }

  get turnLimitSeconds(): number {
    return this._turnLimitSeconds;
  }

  get turnTimerSeat(): number | null {
    return this._turnTimerSeat;
  }

  get turnRemainingMs(): number | null {
    return this.turnTimerDeadline === null ? null : Math.max(0, this.turnTimerDeadline - Date.now());
  }

  clearFailure(): void {
    this.automationFailure = null;
  }

  setTurnTimer(seconds: number): void {
    this._turnLimitSeconds = seconds;
    this.refreshTurnTimer();
  }

  /** Public automation status; the honest reason whenever this room cannot use bots. */
  state(): RoomAutomation {
    if (this.automationFailure !== null) return { available: false, message: this.automationFailure };
    if (this.host.definition.category === 'board') {
      return {
        available: false,
        message: isBoardAiGame(this.host.engine.kind)
          ? '请在棋类准备页设置人机对弈'
          : this.host.engine.kind === 'junqi'
            ? '军棋仅支持真人联机'
            : '本游戏仅支持真人对弈',
      };
    }
    const policy =
      this.host.engine.kind === 'doudizhu'
        ? this.host.policy
        : this.host.engine.kind === 'guandan'
          ? this.host.guandanPolicy
          : null;
    if (policy) {
      const { available, message } = policy.availability();
      return { available, message };
    }
    return this.host.engine.botAction
      ? { available: true, message: null }
      : { available: false, message: '本游戏暂不支持托管和电脑玩家' };
  }

  /** Drop the pending decision, aborting an in-flight inference and its guard timers. */
  cancel(): void {
    const pending = this.pendingDecision;
    if (!pending) return;
    this.pendingDecision = null;
    clearTimeout(pending.timer);
    clearTimeout(pending.guard);
    pending.controller?.abort();
  }

  /** Discard pending work because the state that authorised it changed. */
  invalidate(): void {
    this.automationEpoch += 1;
    this.cancel();
  }

  /** Re-arm after any change: cancel while the room is paused or unavailable, else look for a turn. */
  refresh(): void {
    if (this.host.paused() || this.state().available === false) {
      this.cancel();
      return;
    }
    this.scheduleAutomation();
  }

  // ---------------------------------------------------------------- turn clock
  //
  // The room owns the deadline; engines only supply one legal fallback. A managed seat is omitted
  // because automation already drives it, and a disconnected required seat pauses the whole room,
  // so reconnect gets a fresh clock rather than losing time to an offline screen.

  /** Re-evaluate the clock after any state change; keep an unchanged running deadline intact. */
  refreshTurnTimer(): void {
    const target = this.turnTimerTarget();
    const signature = target === null ? null : this.turnTimerKey(target);
    if (signature !== null && signature === this.turnTimerSignature && this.turnTimer !== null) return;
    this.clearTurnTimer();
    if (target === null || signature === null) return;

    // The visible deal comes first; the player should get the full limit after the cards settle.
    const presentation = this.host.dealPresentation;
    const dealWait = presentation
      ? Math.max(0, presentation.startedAt + dealDuration(presentation.seatCount, presentation.cardsPerSeat) - Date.now())
      : 0;
    const delay = dealWait + this._turnLimitSeconds * 1000;
    const epoch = ++this.turnTimerEpoch;
    this._turnTimerSeat = target.seatId;
    this.turnTimerDeadline = Date.now() + delay;
    this.turnTimerSignature = signature;
    this.turnTimer = setTimeout(() => {
      this.turnTimer = null;
      this.expireTurn(epoch, target.seatId);
    }, delay);
    this.turnTimer.unref();
  }

  clearTurnTimer(): void {
    this.turnTimerEpoch += 1;
    if (this.turnTimer !== null) clearTimeout(this.turnTimer);
    this.turnTimer = null;
    this.turnTimerDeadline = null;
    this._turnTimerSeat = null;
    this.turnTimerSignature = null;
  }

  /** The human decision that should be timed right now, or null. */
  private turnTimerTarget(): TurnTimerTarget | null {
    if (this.host.definition.category === 'board') return null;
    if (this._turnLimitSeconds <= 0 || this.host.paused()) return null;
    const view = this.host.engine.view(null);
    if (view.game === 'doudizhu') {
      if (view.phase !== 'bidding' && view.phase !== 'playing') return null;
      const seatId = view.turn;
      if (seatId === null) return null;
      const player = this.host.players[seatId];
      if (!player || this.host.isManaged(player) || !player.connected) return null;
      return {
        seatId,
        kind: view.phase === 'bidding' ? 'bid' : 'play',
        token: player.token,
        eligibleSignature: '',
      };
    }
    if (view.game === 'guandan' && view.phase === 'tribute') {
      // Guandan can owe two human picks at once. The first pending seat is timed, then the next.
      for (let seat = 0; seat < this.host.seatCount; seat += 1) {
        const player = this.host.players[seat];
        if (!player || this.host.isManaged(player) || !player.connected) continue;
        const scope = this.host.engine.view(seat);
        if (scope.game !== 'guandan' || scope.privateAction === null) continue;
        if (scope.privateAction.committed !== null) continue;
        return {
          seatId: seat,
          kind: scope.privateAction.kind,
          token: player.token,
          eligibleSignature: scope.privateAction.eligibleIds.join(','),
        };
      }
      return null;
    }
    // Ordinary card turns use the public turn. expireTurn asks the engine for its own fallback.
    if (view.phase !== 'playing' || view.turn === null) return null;
    const player = this.host.players[view.turn];
    if (!player || this.host.isManaged(player) || !player.connected) return null;
    return { seatId: view.turn, kind: 'play', token: player.token, eligibleSignature: '' };
  }

  /**
   * Identity of the current decision. Refresh keeps a running clock when this is unchanged, so a
   * rename or another player's non-turn action cannot be used to reset the countdown.
   */
  private turnTimerKey(target: TurnTimerTarget): string {
    const view = this.host.engine.view(null);
    return [
      this._turnLimitSeconds,
      this.host.dealPresentation?.id ?? 0,
      target.seatId,
      target.kind,
      target.token,
      target.eligibleSignature,
      view.phase,
      view.turn,
      view.tablePlays.length,
      view.trickStartIndex,
      this.host.engine.handOf(target.seatId).map((card) => card.id).join(','),
    ].join('|');
  }

  /** One legal fallback from the engine, committed exactly like any other game command. */
  private expireTurn(epoch: number, seatId: number): void {
    if (epoch !== this.turnTimerEpoch || this._turnTimerSeat !== seatId) return;
    const target = this.turnTimerTarget();
    if (target === null || target.seatId !== seatId) {
      this.refreshTurnTimer();
      return;
    }
    const action = this.host.engine.timeoutAction(seatId);
    if (action !== null) {
      const result = this.host.engine.command(seatId, action.type, action.payload);
      if (result.ok) this.host.recordCommand(seatId, action.type, action.payload);
    }
    // Publish the next deadline even when the engine returned no action (for example the seat
    // changed at the same instant), otherwise every client would sit at zero.
    this.host.onTurnTimeoutCommitted();
  }

  // ---------------------------------------------------------------- decision loop

  /** True while a fresh decision may still be committed; identity, generation and public state. */
  private decisionIsCurrent(decision: PendingDecision): boolean {
    if (this.pendingDecision !== decision) return false;
    if (decision.generation !== this.automationEpoch) return false;
    const player = this.host.players[decision.seatId];
    if (!player || !this.host.isManaged(player) || player.token !== decision.token) return false;
    if (this.host.paused()) return false;
    const view = this.host.engine.view(null);
    if (this.host.definition.category === 'board') return false;
    if (view.game === 'guandan') {
      if (view.phase !== decision.phase) return false;
      if (view.phase === 'tribute') {
        if (decision.tributeKind === undefined) return false;
        const scope = this.host.engine.view(decision.seatId);
        if (scope.game !== 'guandan' || scope.privateAction === null) return false;
        const action = scope.privateAction;
        if (action.kind !== decision.tributeKind || action.committed !== null) return false;
        return action.eligibleIds.join(',') === decision.eligibleSignature;
      }
      if (view.turn !== decision.seatId) return false;
      if (view.tablePlays.length !== decision.historyLength) return false;
      if (view.trickStartIndex !== decision.trickStartIndex) return false;
      return this.host.engine.handOf(decision.seatId).map((card) => card.id).join(',') === decision.handSignature;
    }
    if (view.phase !== decision.phase || view.turn !== decision.seatId) return false;
    if (view.tablePlays.length !== decision.historyLength) return false;
    if (view.trickStartIndex !== decision.trickStartIndex) return false;
    return this.host.engine.handOf(decision.seatId).map((card) => card.id).join(',') === decision.handSignature;
  }

  /** Schedule at most one automatic action, spaced by the visible action cadence. */
  private scheduleAutomation(): void {
    if (this.pendingDecision !== null) return;
    if (this.host.paused()) return;
    if (this.state().available === false) return;
    const view = this.host.engine.view(null);
    if (this.host.definition.category === 'board') return;
    if (view.game === 'guandan') {
      this.scheduleGuandanTurn(view);
      return;
    }
    if (view.phase !== 'playing' && !(view.game === 'doudizhu' && view.phase === 'bidding')) return;
    const turn = view.turn;
    if (turn === null) return;
    const player = this.host.players[turn];
    if (!player || !this.host.isManaged(player)) return;
    this.armDecision({
      seatId: turn,
      generation: this.automationEpoch,
      phase: view.phase,
      turn,
      version: this.host.version,
      historyLength: view.tablePlays.length,
      trickStartIndex: view.trickStartIndex,
      handSignature: this.host.engine.handOf(turn).map((card) => card.id).join(','),
      token: player.token,
      timer: undefined,
      guard: undefined,
      controller: null,
    });
  }

  /** Guandan: one play/pass decision in `playing`, or the next owed exchange pick in `tribute`. */
  private scheduleGuandanTurn(view: GuandanGameFields): void {
    let seatId: number | null = null;
    let tributeKind: 'tribute' | 'return' | undefined;
    let eligibleSignature: string | undefined;
    if (view.phase === 'tribute') {
      for (let seat = 0; seat < this.host.seatCount; seat += 1) {
        const player = this.host.players[seat];
        if (!player || !this.host.isManaged(player)) continue;
        const scope = this.host.engine.view(seat);
        if (scope.game !== 'guandan' || scope.privateAction === null) continue;
        if (scope.privateAction.committed !== null) continue;
        seatId = seat;
        tributeKind = scope.privateAction.kind;
        eligibleSignature = scope.privateAction.eligibleIds.join(',');
        break;
      }
      if (seatId === null) return;
    } else if (view.phase === 'playing') {
      seatId = view.turn;
      if (seatId === null) return;
    } else {
      return;
    }
    const player = this.host.players[seatId];
    if (!player || !this.host.isManaged(player)) return;
    this.armDecision({
      seatId,
      generation: this.automationEpoch,
      phase: view.phase,
      turn: view.turn,
      version: this.host.version,
      historyLength: view.tablePlays.length,
      trickStartIndex: view.trickStartIndex,
      handSignature: this.host.engine.handOf(seatId).map((card) => card.id).join(','),
      token: player.token,
      timer: undefined,
      guard: undefined,
      controller: null,
      ...(tributeKind !== undefined ? { tributeKind, eligibleSignature } : {}),
    });
  }

  /** Publish one scheduled decision and arm its visible delay. */
  private armDecision(decision: PendingDecision): void {
    this.pendingDecision = decision;
    const presentation = this.host.dealPresentation;
    const dealWait = presentation
      ? presentation.startedAt + dealDuration(presentation.seatCount, presentation.cardsPerSeat) - Date.now()
      : 0;
    const interval = this.host.engine.kind === 'guandan' ? GUANDAN_AUTOMATION_INTERVAL_MS : AUTOMATION_INTERVAL_MS;
    const delay = Math.max(dealWait, Math.min(Math.max(interval, this.nextAutomationAt - Date.now()), interval * 5));
    decision.timer = setTimeout(() => {
      decision.timer = undefined;
      void this.runAutomation(decision);
    }, delay);
    decision.timer.unref();
  }

  /** Run one automatic action: local rule bidding, or one runtime inference for card play. */
  private async runAutomation(decision: PendingDecision): Promise<void> {
    if (!this.decisionIsCurrent(decision) || decision.generation !== this.automationEpoch) {
      if (this.pendingDecision === decision) this.cancel();
      return;
    }
    const view = this.host.engine.view(null);
    if (this.host.definition.category === 'board') return;
    if (view.game === 'guandan') {
      if (view.phase !== decision.phase) {
        this.cancel();
        return;
      }
      if (view.phase === 'tribute') {
        // Deterministic local picks: DanLM covers accepted plays, not the tribute exchange.
        this.applyGuandanTribute(decision);
        return;
      }
      if (view.phase !== 'playing') {
        this.cancel();
        return;
      }
      await this.runModelDecision(
        decision,
        (signal) => this.host.guandanPolicy.chooseTurn(this.guandanRuntimeState(decision.seatId, view), signal),
        (error) => console.error(`[guandan] room ${this.host.code} seat ${decision.seatId}: inference failed`, error),
      );
      return;
    }
    if (view.game !== 'doudizhu') {
      this.runEngineBot(decision);
      return;
    }
    if (view.phase !== decision.phase) {
      this.cancel();
      return;
    }
    if (view.phase === 'bidding') {
      // DouZero ships no bidding net: this is a clearly named deterministic local rule policy.
      this.applyAutomation(decision.seatId, 'bid', { value: this.localBid(decision.seatId, view.bid) });
      return;
    }
    await this.runModelDecision(decision, (signal) =>
      this.host.policy.chooseMove(
        this.runtimeState(decision.seatId, view),
        signal,
        this.host.players[decision.seatId]?.botStrength ?? 'strong',
      ),
    );
  }

  /** Execute one guarded inference call and apply the resulting play or pass. */
  private async runModelDecision(
    decision: PendingDecision,
    choose: (signal: AbortSignal) => Promise<string[]>,
    onError?: (error: unknown) => void,
  ): Promise<void> {
    const controller = new AbortController();
    decision.controller = controller;
    decision.guard = setTimeout(() => {
      decision.guard = undefined;
      controller.abort();
      if (this.pendingDecision === decision) {
        this.failAutomation('机器人推理超时，已停止自动出牌');
      }
    }, AUTOMATION_TIMEOUT_MS);
    decision.guard.unref();
    let move: string[];
    try {
      move = await choose(controller.signal);
    } catch (error) {
      clearTimeout(decision.guard);
      decision.guard = undefined;
      if (this.pendingDecision === decision) {
        onError?.(error);
        this.failAutomation('机器人推理失败，已停止自动出牌');
      }
      return;
    }
    clearTimeout(decision.guard);
    decision.guard = undefined;
    if (this.pendingDecision !== decision) return; // cancelled while the model was thinking
    if (!this.decisionIsCurrent(decision)) {
      this.cancel();
      return;
    }
    if (move.length === 0) {
      this.applyAutomation(decision.seatId, 'pass', {});
      return;
    }
    this.applyAutomation(decision.seatId, 'play', { cards: move });
  }

  /** Deterministic local picks for 纳贡/还贡, mirroring the localBid rule precedent. */
  private applyGuandanTribute(decision: PendingDecision): void {
    if (decision.tributeKind === undefined) {
      this.cancel();
      return;
    }
    const scope = this.host.engine.view(decision.seatId);
    const action = scope.game === 'guandan' ? scope.privateAction : null;
    if (action === null || action.kind !== decision.tributeKind || action.committed !== null) {
      this.cancel();
      return;
    }
    const hand = this.host.engine.handOf(decision.seatId);
    const faces = new Map(hand.map((card) => [card.id, card] as const));
    const eligible = action.eligibleIds.flatMap((id) => {
      const card = faces.get(id);
      return card ? [card] : [];
    });
    if (eligible.length === 0) {
      this.failAutomation('机器人无法交贡：没有可选的牌');
      return;
    }
    let cardId = eligible[0]!.id;
    if (action.kind === 'return') {
      // Give back what helps the receiver least: a face they hold fewest of first, then the
      // weakest strength (both engines keep hands strength-sorted, so ties stay deterministic).
      const seed: GuandanGame | null = this.host.engine instanceof GuandanGame ? this.host.engine : null;
      const mine = seed ? seed.exchange.pairs.find((pair) => pair.receiver === decision.seatId) : undefined;
      const level = seed ? seed.playedLevel : 15;
      const receiverFaces = new Map<number, number>();
      if (mine) {
        for (const card of this.host.engine.handOf(mine.giver)) {
          receiverFaces.set(card.rank, (receiverFaces.get(card.rank) ?? 0) + 1);
        }
      }
      const best = eligible
        .map((card, index) => ({ card, index }))
        .sort(
          (a, b) =>
            (receiverFaces.get(a.card.rank) ?? 0) - (receiverFaces.get(b.card.rank) ?? 0) ||
            guandanRankStrength(a.card.rank, level) - guandanRankStrength(b.card.rank, level) ||
            a.index - b.index,
        )[0];
      if (best) cardId = best.card.id;
    }
    this.applyAutomation(decision.seatId, action.kind === 'tribute' ? 'tribute' : 'returnTribute', { cardId });
  }

  /** Public deal facts for the runtime: the captured deal seed plus this deal's official rows. */
  private guandanRuntimeState(seatId: number, view: GuandanGameFields): GuandanTurnInput {
    if (!(this.host.engine instanceof GuandanGame) || this.host.engine.dealSeed === null) {
      throw new Error('掼蛋机器人缺少本副重放上下文');
    }
    const seed = this.host.engine.dealSeed;
    const player = this.host.players[seatId];
    return {
      agent: player?.botAgent ?? defaultGuandanAgent(),
      level: seed.playedLevel,
      teamLevels: [seed.teamLevels[0], seed.teamLevels[1]],
      firstPlayer: seed.leader,
      dealHands: seed.hands,
      rows: this.host.engine.replayRows().slice(seed.playStart),
      tribute: this.host.engine.exchange.pairs,
      selfSeat: seatId,
      hand: this.host.engine.handOf(seatId),
      cursor: view.lastPlay,
    };
  }

  private runEngineBot(decision: PendingDecision): void {
    const { seatId } = decision;
    const attempt = (choose: () => TimeoutAction | null): string | null => {
      let action: TimeoutAction | null;
      try {
        action = choose();
      } catch (error) {
        return error instanceof Error ? error.message : '无法选择操作';
      }
      if (!this.decisionIsCurrent(decision)) return null;
      if (!action) return '当前座位没有可执行操作';
      const result = this.submitAutomation(seatId, action.type, action.payload);
      return result.ok ? null : result.message;
    };

    if (attempt(() => this.host.engine.botAction?.(seatId) ?? null) === null || !this.decisionIsCurrent(decision)) return;
    const fallbackFailure = attempt(() => this.host.engine.timeoutAction(seatId));
    if (fallbackFailure !== null && this.decisionIsCurrent(decision)) {
      this.failAutomation(`电脑操作无效：${fallbackFailure}`);
    }
  }

  /** Private authority path: an automatic action from a managed seat, never a fabricated peer. */
  private applyAutomation(seatId: number, type: GameCommandType, payload: Record<string, unknown>): void {
    const player = this.host.players[seatId];
    if (!player || !this.host.isManaged(player)) {
      this.cancel();
      return;
    }
    const result = this.submitAutomation(seatId, type, payload);
    if (!result.ok) {
      const kind = this.host.engine.kind;
      const label = kind === 'doudizhu' || kind === 'guandan' ? player.name : '电脑操作无效';
      this.failAutomation(`${label}：${result.message}`);
    }
  }

  private submitAutomation(seatId: number, type: GameCommandType, payload: Record<string, unknown>): GameResult {
    const result = this.host.engine.command(seatId, type, payload);
    if (!result.ok) return result;
    this.host.recordCommand(seatId, type, payload);
    this.nextAutomationAt =
      Date.now() + (this.host.engine.kind === 'guandan' ? GUANDAN_AUTOMATION_INTERVAL_MS : AUTOMATION_INTERVAL_MS);
    this.cancel();
    this.host.onAutomationCommitted();
    return result;
  }

  /** Honest public failure: stop automatic progress here and tell the room why. */
  private failAutomation(reason: string): void {
    this.cancel();
    this.automationFailure = reason;
    this.host.onAutomationFailed();
  }

  /** Deterministic local bidding: never passes at the opening bid, so no all-pass redeal loop. */
  private localBid(seatId: number, currentBid: number): 0 | 1 | 2 | 3 {
    if (currentBid === 0) return 1;
    let strength = 0;
    for (const card of this.host.engine.handOf(seatId)) {
      if (card.rank >= 15) strength += 1;
    }
    if (currentBid === 1) return strength >= 3 ? 2 : 0;
    if (currentBid === 2) return strength >= 4 ? 3 : 0;
    return 0;
  }

  /** Public snapshot of the table for the runtime: own hand plus public facts only. */
  private runtimeState(seatId: number, view: DoudizhuGameFields): DouZeroState {
    const counts = this.host.players.map((player) => (player ? this.host.engine.handOf(player.seatId).length : 0));
    return {
      selfSeat: seatId,
      turn: view.turn ?? seatId,
      landlord: view.landlord ?? seatId,
      hand: this.host.engine.handOf(seatId),
      bottom: view.bottom,
      counts: [counts[0] ?? 0, counts[1] ?? 0, counts[2] ?? 0],
      tablePlays: view.tablePlays,
      lastPlay: view.lastPlay,
    };
  }
}
