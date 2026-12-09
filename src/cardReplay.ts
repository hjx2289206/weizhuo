import type { Seat, Snapshot, TablePlay } from '../shared/protocol'

export type CardReplaySnapshot = Extract<Snapshot, { game: 'doudizhu' | 'guandan' | 'paodekuai' }>

export function hasCardReplay(snapshot: Snapshot | null): snapshot is CardReplaySnapshot {
  return snapshot?.phase === 'finished' && snapshot.role !== 'spectator' && snapshot.tablePlays.length > 0
    && (snapshot.game === 'doudizhu' || snapshot.game === 'guandan' || snapshot.game === 'paodekuai')
}

/** Start after bidding or tribute. Rewind only public card counts, using the accepted
 * plays from this deal and the terminal counts (including cards left in losing hands). */
export function replayCardCounts(seats: readonly Pick<Seat, 'id' | 'count'>[], plays: readonly TablePlay[]) {
  const frames = new Array<ReadonlyMap<number, number>>(plays.length + 1)
  const counts = new Map(seats.map(seat => [seat.id, seat.count]))
  frames[plays.length] = new Map(counts)
  for (let index = plays.length - 1; index >= 0; index--) {
    const play = plays[index]!
    counts.set(play.seatId, (counts.get(play.seatId) ?? 0) + play.cards.length)
    frames[index] = new Map(counts)
  }
  return frames
}
