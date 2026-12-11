import { GAME_DEFINITIONS } from '../shared/gameCatalog';
import {
  detectPaodekuaiPlays,
  validatePaodekuaiPlay,
  type PaodekuaiKind,
  type PaodekuaiPlay,
} from '../shared/paodekuai';
import type { PaodekuaiSnapshot, Seat } from '../shared/protocol';

type SelectionSnapshot = Pick<
  PaodekuaiSnapshot,
  'phase' | 'turn' | 'selfSeat' | 'hand' | 'lastPlay' | 'firstPlay' | 'options' | 'mayPass'
> & {
  seats: readonly Pick<Seat, 'id' | 'count'>[];
};

export type PaodekuaiSelection = { canPass: boolean } & (
  { canPlay: true; label: string } | { canPlay: false; reason: string }
);

const LABELS: Record<PaodekuaiKind, string> = {
  single: '单张',
  pair: '对子',
  straight: '顺子',
  pairRun: '连对',
  triple: '三张',
  tripleSingle: '三带一',
  tripleTwo: '三带二',
  airplane: '飞机',
  fourWithThree: '四带三',
  bomb: '炸弹',
};

/** The engine owns table permissions. Validate a selection using the same rules and public cursor. */
export function paodekuaiSelection(
  snapshot: SelectionSnapshot,
  cardIds: readonly string[],
): PaodekuaiSelection {
  if (snapshot.phase !== 'playing')
    return { canPlay: false, canPass: false, reason: '当前不是出牌阶段' };
  const { selfSeat, turn, hand, lastPlay, firstPlay, options, seats } = snapshot;
  if (selfSeat === null || selfSeat !== turn)
    return { canPlay: false, canPass: false, reason: '还没轮到你出牌' };

  const canPass = snapshot.mayPass === true;
  let previous: PaodekuaiPlay | null = null;
  if (lastPlay) {
    // A play that emptied its seat would already have ended the round. During playing, the
    // table cursor must have exactly one ordinary (non-terminal) reading under the locked rules.
    const readings = detectPaodekuaiPlays(lastPlay.cards, false, options);
    if (readings.length !== 1 || readings[0].kind !== lastPlay.kind) {
      return { canPlay: false, canPass, reason: '无法识别前一手牌' };
    }
    previous = readings[0];
  }

  const nextSeat = (selfSeat + 1) % GAME_DEFINITIONS.paodekuai.seatCount;
  const nextSeatSingle = seats.some((seat) => seat.id === nextSeat && seat.count === 1);
  const result = validatePaodekuaiPlay(
    { hand, previous, firstPlay, nextSeatSingle, options },
    cardIds,
  );
  if (!result.ok) return { canPlay: false, canPass, reason: result.message };
  const { kind, wings } = result.play;
  return {
    canPlay: true,
    canPass,
    label: kind === 'airplane' && wings > 0 ? '飞机带翅膀' : LABELS[kind],
  };
}
