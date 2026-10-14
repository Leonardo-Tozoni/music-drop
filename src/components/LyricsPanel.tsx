import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Track } from '../types'
import { getPitchLatency } from '../lib/pitch'
import { INSTRUMENTAL, fetchLyrics, findLineIndex, isUnsynced, parseLyrics } from '../lib/lyrics'
import { supabase } from '../lib/supabase'
import { CloseIcon } from './Icons'
import LyricsSync from './LyricsSync'

interface Props {
  track: Track
  audio: HTMLAudioElement | null
  // Length of this track's audio; 0 until it has loaded
  duration: number
  semitones: number
  onClose: () => void
}

type Status = 'loading' | 'ready' | 'none' | 'error'

const OFFSET_STEP_MS = 500
// LRC timestamps mark when singing starts; lighting the line a bit before gives time to read it
const LEAD_S = 0.4
// After the user scrolls the lyrics by hand, wait this long before following the song again
const MANUAL_SCROLL_PAUSE_MS = 4000

export default function LyricsPanel({ track, audio, duration, semitones, onClose }: Props) {
  // Fetched lyrics are kept per track id, so switching songs never shows the previous ones
  const [fetched, setFetched] = useState<{ id: string; raw: string | null; error?: boolean } | null>(null)
  const [retry, setRetry] = useState(0)
  const [offsetMs, setOffsetMs] = useState(track.lyrics_offset_ms ?? 0)
  const [active, setActive] = useState(-1)
  const [latency, setLatency] = useState(0)
  const lineRefs = useRef<(HTMLElement | null)[]>([])
  const manualScrollUntil = useRef(0)
  const [syncing, setSyncing] = useState(false)

  const cached = track.lyrics
  const ownFetch = fetched?.id === track.id ? fetched : null
  // A fresh lookup wins over the cache; while it runs (or if it finds nothing), show the cache
  const raw = ownFetch?.raw || (cached ?? ownFetch?.raw)
  const status: Status =
    raw ? 'ready'
    : raw === null ? 'none'
    : ownFetch?.error ? 'error'
    : 'loading'

  useEffect(() => { setOffsetMs(track.lyrics_offset_ms ?? 0) }, [track.id, track.lyrics_offset_ms])

  // Look the song up once and cache it on the track for the whole band. Lyrics cached
  // without timing are looked up again, since a synced version may be found now
  useEffect(() => {
    if (cached != null && !isUnsynced(cached)) return
    // LRCLIB matches by length, so a lookup with another song's length finds nothing:
    // wait until this track's audio has loaded
    if (!Number.isFinite(duration) || duration <= 0) return
    let cancelled = false
    fetchLyrics(track.name, track.band, duration)
      .then((found) => {
        if (cancelled) return
        setFetched({ id: track.id, raw: found })
        // Fails quietly until migration 002_lyrics.sql is run; lyrics then just aren't cached
        if (found && found !== cached) supabase.from('tracks').update({ lyrics: found }).eq('id', track.id).then(() => {})
      })
      .catch(() => { if (!cancelled) setFetched({ id: track.id, raw: null, error: true }) })
    return () => { cancelled = true }
  }, [track.id, track.name, track.band, cached, duration, retry])

  const lyrics = useMemo(() => (raw && raw !== INSTRUMENTAL ? parseLyrics(raw) : null), [raw])

  // With the pitch shifted, what we hear lags behind currentTime by the shifter's latency
  useEffect(() => {
    let cancelled = false
    getPitchLatency().then((l) => { if (!cancelled) setLatency(l) })
    return () => { cancelled = true }
  }, [semitones])

  // Follow the song every frame: timeupdate only fires ~4x/s, too coarse for highlighting
  useEffect(() => {
    if (!audio || !lyrics?.synced) return
    let frame = 0
    const tick = () => {
      setActive(findLineIndex(lyrics.lines, audio.currentTime - latency + LEAD_S + offsetMs / 1000))
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [audio, lyrics, latency, offsetMs])

  useEffect(() => {
    if (active < 0 || Date.now() < manualScrollUntil.current) return
    lineRefs.current[active]?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [active])

  const seekTo = (time: number) => {
    if (!audio) return
    audio.currentTime = Math.max(0, time + latency - offsetMs / 1000)
    manualScrollUntil.current = 0
  }

  const shiftOffset = (delta: number) => {
    const next = offsetMs + delta
    setOffsetMs(next)
    supabase.from('tracks').update({ lyrics_offset_ms: next }).eq('id', track.id).then(() => {})
  }

  // A manual sync replaces the lyrics and makes any previous offset meaningless
  const saveSync = (lrc: string) => {
    setFetched({ id: track.id, raw: lrc })
    setOffsetMs(0)
    setSyncing(false)
    supabase.from('tracks').update({ lyrics: lrc, lyrics_offset_ms: 0 }).eq('id', track.id).then(() => {})
  }

  const pauseFollow = () => { manualScrollUntil.current = Date.now() + MANUAL_SCROLL_PAUSE_MS }

  // Portal: the player is position: fixed with a backdrop-filter, which would trap a fixed child
  return createPortal(
    <aside className="lyrics-panel" aria-label="Letra">
      <div className="lyrics-header">
        <div className="lyrics-title">
          <strong>{track.name}</strong>
          <span>{track.band}</span>
        </div>
        {lyrics && !syncing && (
          <button className="lyrics-sync-btn" onClick={() => setSyncing(true)} title="Marcar os tempos de cada linha">
            Sincronizar
          </button>
        )}
        {lyrics?.synced && !syncing && (
          <div className="lyrics-offset" title="Ajustar sincronia">
            <button onClick={() => shiftOffset(-OFFSET_STEP_MS)} title="Atrasar letra" aria-label="Atrasar letra">−</button>
            <span>{offsetMs === 0 ? 'sync' : `${offsetMs > 0 ? '+' : ''}${(offsetMs / 1000).toFixed(1)}s`}</span>
            <button onClick={() => shiftOffset(OFFSET_STEP_MS)} title="Adiantar letra" aria-label="Adiantar letra">+</button>
          </div>
        )}
        <button className="menu-btn lyrics-close" onClick={onClose} title="Fechar letra" aria-label="Fechar letra">
          <CloseIcon size={22} />
        </button>
      </div>

      {syncing && lyrics ? (
        <LyricsSync
          initialText={lyrics.lines.map((l) => l.text).filter(Boolean).join('\n')}
          audio={audio}
          latency={latency}
          onCancel={() => setSyncing(false)}
          onSave={saveSync}
        />
      ) : (
      <div className="lyrics-body" onWheel={pauseFollow} onTouchMove={pauseFollow}>
        {status === 'loading' && <p className="lyrics-status">Buscando letra...</p>}
        {status === 'error' && (
          <div className="lyrics-status">
            <p>Não foi possível buscar a letra agora.</p>
            <button className="btn-secondary" onClick={() => setRetry((r) => r + 1)}>Tentar de novo</button>
          </div>
        )}
        {status === 'none' && <p className="lyrics-status">Letra não encontrada para esta música.</p>}
        {raw === INSTRUMENTAL && <p className="lyrics-status">Música instrumental.</p>}

        {lyrics && !lyrics.synced && <p className="lyrics-hint">Só encontramos esta letra sem os tempos, então ela não acompanha a música.</p>}
        {lyrics?.lines.map((line, i) => (
          <p
            key={i}
            ref={(el) => { lineRefs.current[i] = el }}
            className={`lyrics-line${i === active ? ' active' : ''}${i < active ? ' past' : ''}${lyrics.synced ? ' synced' : ''}`}
            onClick={lyrics.synced ? () => seekTo(line.time) : undefined}
          >
            {line.text || (lyrics.synced ? '♪' : ' ')}
          </p>
        ))}
      </div>
      )}
    </aside>,
    document.body,
  )
}
