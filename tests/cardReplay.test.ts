import assert from 'node:assert/strict'
import test from 'node:test'
import type { TablePlay } from '../shared/protocol'
import { replayCardCounts } from '../src/cardReplay'

function play(seatId: number, ids: string[]): TablePlay {
  return {
    id: ids.join('-'), seatId, kind: ids.length === 1 ? 'single' : 'pair',
    cards: ids.map(id => ({ id, rank: Number(id.slice(1)), suit: id.startsWith('s') ? 'spade' : 'heart' })),
    scatter: { x: 0, y: 0, angle: 0 },
  }
}

test('public card replay rewinds from a finished deal, retaining unplayed cards at each seat', () => {
  const seats = [{ id: 0, count: 0 }, { id: 1, count: 3 }, { id: 2, count: 2 }, { id: 3, count: 0 }]
  const plays = [play(0, ['s4', 'h4']), play(3, ['s7', 'h7']), play(0, ['s9'])]

  assert.deepEqual(replayCardCounts(seats, plays).map(frame => seats.map(seat => frame.get(seat.id))), [
    [3, 3, 2, 2],
    [1, 3, 2, 2],
    [1, 3, 2, 0],
    [0, 3, 2, 0],
  ])
  assert.deepEqual(seats.map(seat => seat.count), [0, 3, 2, 0])
})
