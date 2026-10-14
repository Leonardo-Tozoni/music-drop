import { describe, expect, it } from 'vitest'
import { findLineIndex, parseLyrics, toLrc } from './lyrics'

describe('parseLyrics', () => {
  it('parses LRC timestamps in seconds, sorted', () => {
    const { synced, lines } = parseLyrics('[ar:Some Band]\n[00:12.50] first line\n[01:02.00] second line\n[00:30.25] middle line')
    expect(synced).toBe(true)
    expect(lines).toEqual([
      { time: 12.5, text: 'first line' },
      { time: 30.25, text: 'middle line' },
      { time: 62, text: 'second line' },
    ])
  })

  it('expands lines with several tags (repeated chorus)', () => {
    const { lines } = parseLyrics('[00:10.00][00:40.00] chorus\n[00:20.00] verse')
    expect(lines.map((l) => [l.time, l.text])).toEqual([[10, 'chorus'], [20, 'verse'], [40, 'chorus']])
  })

  it('keeps empty timed lines as instrumental breaks', () => {
    expect(parseLyrics('[00:05.00]\n[00:09.00] line').lines[0]).toEqual({ time: 5, text: '' })
  })

  it('falls back to plain text without timestamps', () => {
    const { synced, lines } = parseLyrics('line one\r\nline two')
    expect(synced).toBe(false)
    expect(lines.map((l) => l.text)).toEqual(['line one', 'line two'])
  })
})

describe('findLineIndex', () => {
  const lines = [{ time: 10, text: 'a' }, { time: 20, text: 'b' }, { time: 30, text: 'c' }]

  it('returns -1 before the first line', () => {
    expect(findLineIndex(lines, 5)).toBe(-1)
  })

  it('returns the last line that already started', () => {
    expect(findLineIndex(lines, 10)).toBe(0)
    expect(findLineIndex(lines, 25)).toBe(1)
    expect(findLineIndex(lines, 300)).toBe(2)
  })
})

describe('toLrc', () => {
  it('writes mm:ss.cc tags that parse back to the same lines', () => {
    const lines = [{ time: 7.5, text: 'first' }, { time: 65.25, text: 'second' }]
    const lrc = toLrc(lines)
    expect(lrc).toBe('[00:07.50] first\n[01:05.25] second')
    expect(parseLyrics(lrc).lines).toEqual(lines)
  })
})
