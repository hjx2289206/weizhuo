import {
  DEFAULT_PAODEKUAI_OPTIONS, canPaodekuaiPass, createPaodekuaiDeck, detectPaodekuaiPlays, enumeratePaodekuaiPlays,
  scorePaodekuaiRound, scorePaodekuaiTrick, validatePaodekuaiPlay,
  type PaodekuaiCandidate, type PaodekuaiKind, type PaodekuaiOptions, type PaodekuaiPlay,
  type PaodekuaiScores, type PaodekuaiSeat, type PaodekuaiTurn,
} from '../../shared/paodekuai';
import type { Card, PaodekuaiGameFields, TablePlay } from '../../shared/protocol';
import { shuffle, sortHand } from '../rules';
import type { GameCommandType, GameContext, GameResult, HintResult, RoomGame, TimeoutAction } from './types';

const SEATS = [0, 1, 2] as const;
const NEXT_SEAT = [1, 2, 0] as const;
const HAND_SIZE = 16;
const MAX_HINTS = 60;
const LABELS: Record<PaodekuaiKind, string> = {
  single: '单张', pair: '对子', straight: '顺子', pairRun: '连对', triple: '三张',
  tripleSingle: '三带一', tripleTwo: '三带二', airplane: '飞机', fourWithThree: '四带三', bomb: '炸弹',
};

function playAction(candidate: PaodekuaiCandidate): TimeoutAction {
  return { type: 'play', payload: { cards: candidate.cards } };
}

function passAction(): TimeoutAction {
  return { type: 'pass', payload: {} };
}

/** Rank legal candidates using only the same turn information supplied to the shared rules. */
function orderedCandidates(turn: PaodekuaiTurn): PaodekuaiCandidate[] {
  const ranks = new Map(turn.hand.map(({ id, rank }) => [id, rank]));
  const held = new Map<number, Card[]>();
  for (const card of turn.hand) {
    const bucket = held.get(card.rank);
    if (bucket) bucket.push(card);
    else held.set(card.rank, [card]);
  }
  const bombRanks = new Set([...held].filter(([, cards]) =>
    detectPaodekuaiPlays(cards, false, turn.options).some(play => play.kind === 'bomb')).map(([rank]) => rank));

  const ranked = enumeratePaodekuaiPlays(turn).map(candidate => {
    const { cards, play } = candidate;
    const used = new Map<number, number>();
    for (const id of cards) {
      const rank = ranks.get(id)!;
      used.set(rank, (used.get(rank) ?? 0) + 1);
    }
    let bombs = 0, triples = 0, pairs = 0;
    for (const [rank, count] of used) {
      const available = held.get(rank)!.length;
      if (count === available) continue;
      if (bombRanks.has(rank)) bombs += 1;
      else if (available === 3) triples += 1;
      else if (available === 2) pairs += 1;
    }
    const bodyLow = play.mainRank - play.groups + 1;
    const wings = [...used].flatMap(([rank, count]) => rank < bodyLow || rank > play.mainRank
      ? Array<number>(count).fill(rank) : []).sort((a, b) => b - a);
    return {
      candidate, finish: cards.length === turn.hand.length, bomb: play.kind === 'bomb',
      bombs, triples, pairs, wings, ids: [...cards].sort().join(','),
    };
  });

  return ranked.sort((a, b) => {
    const leadOrder = turn.previous === null
      ? Number(b.finish) - Number(a.finish) || Number(a.bomb) - Number(b.bomb) ||
        b.candidate.cards.length - a.candidate.cards.length
      : Number(a.bomb) - Number(b.bomb);
    const order = leadOrder || a.candidate.play.mainRank - b.candidate.play.mainRank ||
      a.bombs - b.bombs || a.triples - b.triples || a.pairs - b.pairs;
    if (order !== 0) return order;
    for (let i = 0; i < Math.min(a.wings.length, b.wings.length); i += 1) {
      if (a.wings[i] !== b.wings[i]) return a.wings[i] - b.wings[i];
    }
    return a.wings.length - b.wings.length || (a.ids < b.ids ? -1 : a.ids > b.ids ? 1 : 0);
  }).map(({ candidate }) => candidate);
}

export class PaodekuaiGame implements RoomGame {
  readonly kind = 'paodekuai';
  readonly seatCount = SEATS.length;
  private phaseValue: PaodekuaiGameFields['phase'] = 'lobby';
  private options: Readonly<PaodekuaiOptions> = DEFAULT_PAODEKUAI_OPTIONS;
  private roundOptions: Readonly<PaodekuaiOptions> = this.options;
  private readonly hands: [Card[], Card[], Card[]] = [[], [], []];
  private turn: PaodekuaiSeat | null = null;
  private nextLeader: PaodekuaiSeat | null = null;
  private firstPlay = false;
  private last: { seat: PaodekuaiSeat; play: PaodekuaiPlay; record: TablePlay } | null = null;
  private history: TablePlay[] = [];
  private trickStartIndex = 0;
  private passCount = 0;
  private readonly passes = [false, false, false];
  private readonly playCounts: [number, number, number] = [0, 0, 0];
  private bombScores: PaodekuaiScores = [0, 0, 0];
  private totalScores: PaodekuaiScores = [0, 0, 0];
  private result: PaodekuaiGameFields['result'] = null;

  constructor(private readonly context: GameContext) {}

  get phase(): PaodekuaiGameFields['phase'] { return this.phaseValue; }

  setOptions(options: PaodekuaiOptions): { ok: true; changed: boolean } | { ok: false; message: string } {
    if (this.phase !== 'lobby') return { ok: false, message: '只能在准备阶段设置跑得快规则' };
    const changed = this.options.mustBeat !== options.mustBeat || this.options.threeAceBomb !== options.threeAceBomb;
    if (changed) this.options = { ...options };
    return { ok: true, changed };
  }

  start(): void {
    if (this.phase !== 'lobby') return;
    const deck = this.context.dealDeck?.() ?? shuffle(createPaodekuaiDeck());
    const leader = this.nextLeader ?? SEATS.find(seat =>
      deck.slice(seat * HAND_SIZE, (seat + 1) * HAND_SIZE).some(card => card.id === 's3'));
    if (leader === undefined) throw new Error('首局牌库缺少黑桃 3');
    for (const seat of SEATS) this.hands[seat] = sortHand(deck.slice(seat * HAND_SIZE, (seat + 1) * HAND_SIZE));
    this.roundOptions = { ...this.options };
    this.turn = leader;
    this.firstPlay = this.nextLeader === null;
    this.phaseValue = 'playing';
    this.context.onDeal?.(this.seatCount, HAND_SIZE);
  }

  command(seatId: number, type: GameCommandType, payload: Record<string, unknown>): GameResult {
    if (this.phase !== 'playing') return { ok: false, message: '当前不是出牌阶段' };
    const seat = this.turn;
    if (seat === null || seatId !== seat) return { ok: false, message: '还没轮到你出牌' };
    const turn = this.turnContext(seat);
    if (type === 'pass') return this.pass(seat, turn);
    if (type !== 'play') return { ok: false, message: '未知的操作类型' };
    const ids = payload.cards;
    if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) {
      return { ok: false, message: '出牌数据无效' };
    }
    const result = validatePaodekuaiPlay(turn, ids);
    if (!result.ok) return result;

    const chosen = new Set(ids);
    const cards = this.hands[seat].filter(card => chosen.has(card.id));
    const record = this.context.stampPlay(seat, cards, result.play.kind);
    this.hands[seat] = this.hands[seat].filter(card => !chosen.has(card.id));
    this.firstPlay = false;
    this.clearPasses();
    this.playCounts[seat] += 1;
    this.last = { seat, play: result.play, record };
    this.history.push(record);
    if (this.hands[seat].length === 0) this.finish(seat);
    else this.turn = NEXT_SEAT[seat];
    return { ok: true };
  }

  hint(seatId: number): HintResult {
    if (this.phase !== 'playing') return { ok: false, message: '当前不是出牌阶段', plays: [] };
    if (this.turn === null || seatId !== this.turn) return { ok: false, message: '还没轮到你出牌', plays: [] };
    const plays = orderedCandidates(this.turnContext(this.turn)).slice(0, MAX_HINTS).map(({ cards, play }) => ({
      cards, label: play.kind === 'airplane' && play.wings > 0 ? '飞机带翅膀' : LABELS[play.kind],
    }));
    return { ok: true, plays };
  }

  timeoutAction(seatId: number): TimeoutAction | null {
    if (this.phase !== 'playing' || this.turn === null || seatId !== this.turn) return null;
    const turn = this.turnContext(this.turn);
    if (canPaodekuaiPass(turn)) return passAction();
    const candidate = turn.previous === null
      ? enumeratePaodekuaiPlays(turn).filter(({ play }) => play.kind === 'single')
        .sort((a, b) => a.play.mainRank - b.play.mainRank)[0]
      : orderedCandidates(turn)[0];
    return candidate ? playAction(candidate) : null;
  }

  botAction(seatId: number): TimeoutAction | null {
    if (this.phase !== 'playing' || this.turn === null || seatId !== this.turn) return null;
    const turn = this.turnContext(this.turn);
    const candidate = orderedCandidates(turn)[0];
    if (candidate) return playAction(candidate);
    return canPaodekuaiPass(turn) ? passAction() : null;
  }

  view(selfSeat: number | null): PaodekuaiGameFields {
    return {
      game: this.kind, phase: this.phase, turn: this.turn, lastPlay: this.last?.record ?? null,
      tablePlays: this.history.slice(), trickStartIndex: this.trickStartIndex, firstPlay: this.firstPlay,
      options: { ...(this.phase === 'lobby' ? this.options : this.roundOptions) }, totalScores: [...this.totalScores],
      result: this.result ? { winner: this.result.winner, scores: this.result.scores.map(score => ({ ...score })) } : null,
      ...(this.phase === 'playing' && this.turn !== null && selfSeat === this.turn
        ? { mayPass: canPaodekuaiPass(this.turnContext(this.turn)) } : {}),
    };
  }

  handOf(seatId: number): readonly Card[] { return this.hands[seatId] ?? []; }
  passedAt(seatId: number): boolean { return this.passes[seatId] ?? false; }
  requiresConnection(seatId: number): boolean { return this.phase === 'playing' && seatId >= 0 && seatId < this.seatCount; }

  statusText(selfSeat: number | null, nameOf: (seatId: number) => string): string {
    if (this.result) return `${nameOf(this.result.winner)}获胜`;
    if (this.turn === null) return '';
    if (selfSeat !== this.turn) return `等待 ${nameOf(this.turn)} 出牌`;
    if (this.firstPlay) return '第一手须带黑桃 3';
    return this.last ? '轮到你出牌' : '轮到你领出';
  }

  restart(): GameResult {
    if (this.phase !== 'finished') return { ok: false, message: '本局尚未结束' };
    for (const seat of SEATS) {
      this.hands[seat] = [];
      this.playCounts[seat] = 0;
    }
    this.clearPasses();
    this.phaseValue = 'lobby';
    this.turn = null;
    this.last = null;
    this.history = [];
    this.trickStartIndex = 0;
    this.bombScores = [0, 0, 0];
    this.result = null;
    return { ok: true };
  }

  private turnContext(seat: PaodekuaiSeat): PaodekuaiTurn {
    return {
      hand: this.hands[seat], previous: this.last?.play ?? null, firstPlay: this.firstPlay,
      nextSeatSingle: this.hands[NEXT_SEAT[seat]].length === 1, options: this.roundOptions,
    };
  }

  private pass(seat: PaodekuaiSeat, turn: PaodekuaiTurn): GameResult {
    const last = this.last;
    if (!last) return { ok: false, message: '领出时不能不要' };
    if (!canPaodekuaiPass(turn)) return { ok: false, message: '有牌能管，请出牌' };
    this.passes[seat] = true;
    this.passCount += 1;
    if (this.passCount === this.seatCount - 1) {
      this.scoreTrick();
      this.last = null;
      this.trickStartIndex = this.history.length;
      this.clearPasses();
      this.turn = last.seat;
    } else {
      this.turn = NEXT_SEAT[seat];
    }
    return { ok: true };
  }

  private clearPasses(): void {
    this.passes.fill(false);
    this.passCount = 0;
  }

  private scoreTrick(): void {
    const delta = scorePaodekuaiTrick(this.last);
    const [a, b, c] = this.bombScores;
    this.bombScores = [a + delta[0], b + delta[1], c + delta[2]];
  }

  private finish(winner: PaodekuaiSeat): void {
    this.scoreTrick();
    const scores = scorePaodekuaiRound({
      winner, remainingCards: [this.hands[0].length, this.hands[1].length, this.hands[2].length],
      playCounts: this.playCounts, bombScores: this.bombScores, previousScores: this.totalScores,
    });
    this.totalScores = [scores[0].totalScore, scores[1].totalScore, scores[2].totalScore];
    this.result = { winner, scores };
    this.nextLeader = winner;
    this.phaseValue = 'finished';
    this.turn = null;
  }
}
