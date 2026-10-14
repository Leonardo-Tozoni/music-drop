export interface LyricLine {
  /** Seconds from the start of the song; -1 for unsynced (plain) lyrics */
  time: number
  text: string
}

export interface Lyrics {
  synced: boolean
  lines: LyricLine[]
}

/** Marker stored for songs LRCLIB knows as instrumental, so they aren't looked up again */
export const INSTRUMENTAL = '[instrumental]'

const TIME_TAG = /\[(\d+):(\d+(?:[.:]\d+)?)\]/g

/** Parses LRC ("[01:23.45] line", several tags per line allowed) or falls back to plain text. */
export function parseLyrics(raw: string): Lyrics {
  const rows = raw.replace(/\r/g, '').split('\n')
  const synced: LyricLine[] = []

  for (const row of rows) {
    const times = [...row.matchAll(TIME_TAG)].map((m) => Number(m[1]) * 60 + Number(m[2].replace(':', '.')))
    if (times.length === 0) continue
    const text = row.replace(TIME_TAG, '').trim()
    for (const time of times) synced.push({ time, text })
  }

  if (synced.length > 0) {
    synced.sort((a, b) => a.time - b.time)
    return { synced: true, lines: synced }
  }

  // Metadata tags like [ar:Artist] only make sense in LRC
  const plain = rows.filter((r) => !/^\[[a-z]+:.*\]$/i.test(r.trim()))
  return { synced: false, lines: plain.map((text) => ({ time: -1, text: text.trim() })) }
}

/** Index of the line being sung at `time` (the last one that started), or -1 before the first. */
export function findLineIndex(lines: LyricLine[], time: number): number {
  let lo = 0
  let hi = lines.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].time <= time) { found = mid; lo = mid + 1 }
    else hi = mid - 1
  }
  return found
}

interface LrclibRecord {
  duration: number
  instrumental: boolean
  plainLyrics: string | null
  syncedLyrics: string | null
}

const LRCLIB = 'https://lrclib.net/api'
// Versions further apart than this are probably a different recording (live, remaster, edit)
const MAX_DURATION_DIFF = 15

function toRaw(record: LrclibRecord): string | null {
  if (record.instrumental) return INSTRUMENTAL
  return record.syncedLyrics || record.plainLyrics || null
}

/**
 * Looks lyrics up on LRCLIB (free, no key, CORS enabled). Prefers synced lyrics from the
 * recording whose length is closest to ours. Returns null when nothing matches.
 */
export async function fetchLyrics(name: string, artist: string, duration?: number): Promise<string | null> {
  const params = new URLSearchParams({ track_name: name, artist_name: artist })
  if (duration) params.set('duration', String(Math.round(duration)))
  const exact = await fetch(`${LRCLIB}/get?${params}`)
  // The exact match is sometimes a plain-only record while other uploads of the same
  // recording are synced, so only stop here when it's synced (or instrumental)
  let fallback: string | null = null
  if (exact.ok) {
    const record: LrclibRecord = await exact.json()
    const raw = toRaw(record)
    if (raw && (record.syncedLyrics || record.instrumental)) return raw
    fallback = raw
  } else if (exact.status !== 404) {
    throw new Error(`LRCLIB respondeu ${exact.status}`)
  }

  const search = await fetch(`${LRCLIB}/search?${new URLSearchParams({ track_name: name, artist_name: artist })}`)
  if (!search.ok) return fallback ?? Promise.reject(new Error(`LRCLIB respondeu ${search.status}`))
  const results: LrclibRecord[] = await search.json()
  const diff = (r: LrclibRecord) => (duration ? Math.abs(r.duration - duration) : 0)
  const best = results
    .filter((r) => toRaw(r) && diff(r) <= MAX_DURATION_DIFF)
    .sort((a, b) => Number(!!b.syncedLyrics) - Number(!!a.syncedLyrics) || diff(a) - diff(b))[0]
  if (best?.syncedLyrics) return best.syncedLyrics
  return fallback ?? (best ? toRaw(best) : null)
}

/** True when stored lyrics are worth looking up again in hope of a synced version. */
export const isUnsynced = (raw: string) => raw !== INSTRUMENTAL && !parseLyrics(raw).synced

const pad = (n: number, width: number) => String(n).padStart(width, '0')

/** Serializes timed lines back to LRC ("[mm:ss.cc] text"), the format stored on the track. */
export function toLrc(lines: LyricLine[]): string {
  return lines
    .map(({ time, text }) => {
      const cs = Math.round(Math.max(0, time) * 100)
      return `[${pad(Math.floor(cs / 6000), 2)}:${pad(Math.floor(cs / 100) % 60, 2)}.${pad(cs % 100, 2)}] ${text}`
    })
    .join('\n')
}
