import { describe, expect, it } from 'vitest'
import { neighborIndex, shuffleWithFirst } from './queue'

const tracks = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }))

describe('shuffleWithFirst', () => {
  it('keeps the chosen song first and every song once', () => {
    const shuffled = shuffleWithFirst(tracks, 'c')
    expect(shuffled[0].id).toBe('c')
    expect(shuffled.map((t) => t.id).sort()).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('does not mutate the original list', () => {
    shuffleWithFirst(tracks, 'a', () => 0)
    expect(tracks.map((t) => t.id)).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('shuffles everything when no song is chosen', () => {
    expect(shuffleWithFirst(tracks, null, () => 0)).toHaveLength(5)
  })
})

describe('neighborIndex', () => {
  it('moves within the list', () => {
    expect(neighborIndex(1, 3, 1, false)).toBe(2)
    expect(neighborIndex(1, 3, -1, false)).toBe(0)
  })

  it('stops at the ends without repeat', () => {
    expect(neighborIndex(2, 3, 1, false)).toBe(-1)
    expect(neighborIndex(0, 3, -1, false)).toBe(-1)
  })

  it('wraps around with repeat', () => {
    expect(neighborIndex(2, 3, 1, true)).toBe(0)
    expect(neighborIndex(0, 3, -1, true)).toBe(2)
  })

  it('has no neighbor when nothing is playing', () => {
    expect(neighborIndex(-1, 3, 1, true)).toBe(-1)
  })
})
