// Display data for the hall shelf and the game sheet. The shelf iterates GAME_KINDS, so a game
// joins the shelf by joining the catalog; anything a game does not override falls back to the
// catalog facts here. Nothing in this file decides rules or room behaviour.

import { isBoardAiGame } from '../../shared/boardAi';
import {
  GAME_DEFINITIONS,
  GAME_KINDS,
  isBoardGame,
  supportsRoomMode,
} from '../../shared/gameCatalog';
import type { GameKind } from '../../shared/protocol';
import type { IconName } from '../icons';

export type ShelfFilter = 'all' | 'cards' | 'board';

export interface ShelfExtra {
  /** Shows a 「新」 corner on the cover. */
  isNew?: boolean;
  /** Seat label when the catalog range reads badly, e.g. 2 or 4 but never 3. */
  players?: string;
}

/** Optional per-game extras; missing games and fields use catalog defaults. */
export const SHELF_EXTRAS: Partial<Record<GameKind, ShelfExtra>> = {
  paodekuai: { isNew: true },
  junqi: { players: '2 / 4 人' },
};

export function playersLabel(game: GameKind): string {
  const extra = SHELF_EXTRAS[game]?.players;
  if (extra) return extra;
  const { minSeats, maxSeats } = GAME_DEFINITIONS[game];
  return minSeats === maxSeats ? `${minSeats} 人` : `${minSeats}–${maxSeats} 人`;
}

export function categoryLabel(game: GameKind): string {
  return isBoardGame(game) ? '棋类' : '牌类';
}

export function matchesFilter(game: GameKind, filter: ShelfFilter): boolean {
  return filter === 'all' || (filter === 'board') === isBoardGame(game);
}

export function shelfCounts(games: readonly GameKind[] = GAME_KINDS): Record<ShelfFilter, number> {
  const board = games.filter(isBoardGame).length;
  return { all: games.length, board, cards: games.length - board };
}

/** Latest play date per game from local records; a saved room counts as just played. */
export function lastPlayed(
  records: readonly { game: GameKind; date: string }[],
  current?: GameKind | null,
): Map<GameKind, number> {
  const latest = new Map<GameKind, number>();
  for (const record of records) {
    const time = Date.parse(record.date);
    if (Number.isFinite(time) && time > (latest.get(record.game) ?? -Infinity))
      latest.set(record.game, time);
  }
  if (current) latest.set(current, Infinity);
  return latest;
}

/** Shelf order: recently played first, the rest in catalog order. */
export function shelfGames(
  filter: ShelfFilter,
  played: ReadonlyMap<GameKind, number>,
  games: readonly GameKind[] = GAME_KINDS,
): GameKind[] {
  return games
    .map((game, index) => ({ game, index, time: played.get(game) ?? -Infinity }))
    .filter((item) => matchesFilter(item.game, filter))
    .sort((a, b) => b.time - a.time || a.index - b.index)
    .map((item) => item.game);
}

/** Results finished since this week's Monday 00:00, local time. */
export function weekCount(records: readonly { date: string }[], now = new Date()): number {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const from = start.getTime(),
    to = now.getTime();
  return records.filter((record) => {
    const time = Date.parse(record.date);
    return time >= from && time <= to;
  }).length;
}

export type EntryKind = 'phone' | 'tablet' | 'practice' | 'ai';
export interface GameEntry {
  kind: EntryKind;
  title: string;
  note: string;
  icon: IconName;
}

/** The ways to start a game, each with the one line that tells them apart. First is the recommended one. */
export function gameEntries(game: GameKind): GameEntry[] {
  const entries: GameEntry[] = [];
  if (isBoardGame(game)) {
    entries.push({
      kind: 'phone',
      title: '联机对弈',
      icon: 'users',
      note: game === 'junqi' ? '双人或四国，每人一部手机，各自布阵' : '每人一部手机，各自走棋',
    });
    if (supportsRoomMode(game, 'tablet'))
      entries.push({
        kind: 'tablet',
        title: '平板双人同屏',
        icon: 'table',
        note: '一台平板放中间，两人轮流走',
      });
    if (isBoardAiGame(game))
      entries.push({ kind: 'ai', title: '人机对弈', icon: 'bolt', note: '马上和电脑下一盘' });
    return entries;
  }
  entries.push({
    kind: 'phone',
    title: '手机开一桌',
    icon: 'phone',
    note: '每人一部手机，各看各的牌',
  });
  if (supportsRoomMode(game, 'tablet'))
    entries.push({
      kind: 'tablet',
      title: '平板开一桌',
      icon: 'table',
      note: '平板放桌上当公共牌桌，手牌在各自手机',
    });
  entries.push({
    kind: 'practice',
    title: '快速练习',
    icon: 'bolt',
    note: `马上和 ${GAME_DEFINITIONS[game].seatCount - 1} 个机器人开打`,
  });
  return entries;
}
