export type RepeatMode = 'off' | 'all' | 'one'

export const REPEAT_CYCLE: Record<RepeatMode, RepeatMode> = { off: 'all', all: 'one', one: 'off' }

// Fisher–Yates shuffle that keeps `firstId` at the top, so turning shuffle on
// doesn't jump away from the song that is playing
export function shuffleWithFirst<T extends { id: string }>(list: T[], firstId: string | null, random = Math.random): T[] {
  const rest = list.filter((t) => t.id !== firstId)
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[rest[i], rest[j]] = [rest[j], rest[i]]
  }
  const first = list.find((t) => t.id === firstId)
  return first ? [first, ...rest] : rest
}

// Index of the song `step` places away, wrapping around the ends when `wrap` is set; -1 if there is none
export function neighborIndex(index: number, length: number, step: 1 | -1, wrap: boolean): number {
  if (index < 0 || length === 0) return -1
  const next = index + step
  if (next >= 0 && next < length) return next
  return wrap ? (next + length) % length : -1
}
