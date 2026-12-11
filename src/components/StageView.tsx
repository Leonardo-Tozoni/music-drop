import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { INSTRUMENTAL, fetchLyrics, parseLyrics } from '../lib/lyrics'
import { isChordLine, transposeKey, transposeSheet } from '../lib/transpose'
import type { Playlist, PlaylistTrackWithTrack, Track } from '../types'

export type StageMode = 'letras' | 'cifras'

interface Props {
  mode: StageMode
  playlists: Playlist[]
  fetchPlaylistTracks: (playlistId: string) => Promise<PlaylistTrackWithTrack[]>
  semitonesFor: (trackId: string) => number
}

const FONT_KEY = 'music-drop:stage-font'
const DEFAULT_FONT: Record<StageMode, number> = { letras: 26, cifras: 17 }

function loadFont(mode: StageMode): number {
  try {
    return JSON.parse(localStorage.getItem(FONT_KEY) ?? '{}')[mode] ?? DEFAULT_FONT[mode]
  } catch {
    return DEFAULT_FONT[mode]
  }
}

/** Text to sing: the band's own sheet without chord lines, else the looked-up lyrics. */
function lyricsText(track: Track, fetched?: string | null): string | null {
  if (track.chords.trim()) return track.chords.split('\n').filter((l) => !isChordLine(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim()
  const raw = track.lyrics ?? fetched
  if (!raw || raw === INSTRUMENTAL) return null
  // Synced lyrics mark pauses with empty lines; keep at most one in a row
  return parseLyrics(raw).lines.map((l) => l.text).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export default function StageView({ mode, playlists, fetchPlaylistTracks, semitonesFor }: Props) {
  const { playlistId } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [list, setList] = useState<{ id: string; tracks: Track[] } | null>(null)
  // Lyrics looked up here are kept in memory only: with no audio length the match may be
  // another recording, whose timing must not end up cached for the player
  const [fetched, setFetched] = useState<Record<string, string | null>>({})
  const [font, setFont] = useState(() => loadFont(mode))

  useEffect(() => { setFont(loadFont(mode)) }, [mode])

  useEffect(() => {
    if (!playlistId) return
    let cancelled = false
    fetchPlaylistTracks(playlistId).then((rows) => {
      if (!cancelled) setList({ id: playlistId, tracks: rows.map((r) => r.track) })
    })
    return () => { cancelled = true }
  }, [playlistId, fetchPlaylistTracks])

  const tracks = list && list.id === playlistId ? list.tracks : null

  // Load every missing lyric up front, so the whole show works even if the signal drops later
  useEffect(() => {
    if (mode !== 'letras' || !tracks) return
    for (const t of tracks) {
      if (t.chords.trim() || t.lyrics != null || t.id in fetched) continue
      fetchLyrics(t.name, t.band)
        .catch(() => null)
        .then((raw) => setFetched((f) => ({ ...f, [t.id]: raw })))
    }
    // fetched is left out on purpose: each lookup adds to it and must not start the loop again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, tracks])

  // Keep the phone screen on while reading; the browser drops the lock when the tab hides
  useEffect(() => {
    if (!playlistId || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    const request = () => {
      if (document.visibilityState === 'visible') navigator.wakeLock.request('screen').then((l) => { lock = l }).catch(() => {})
    }
    request()
    document.addEventListener('visibilitychange', request)
    return () => {
      document.removeEventListener('visibilitychange', request)
      lock?.release()
    }
  }, [playlistId])

  const index = Math.max(0, Math.min(Number(params.get('m')) || 0, (tracks?.length ?? 1) - 1))
  const track = tracks?.[index]
  const go = (i: number) => {
    setParams({ m: String(i) }, { replace: true })
    document.querySelector('.stage')?.scrollTo(0, 0)
  }

  const changeFont = (delta: number) => {
    const next = Math.max(12, Math.min(48, font + delta))
    setFont(next)
    try {
      localStorage.setItem(FONT_KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(FONT_KEY) ?? '{}'), [mode]: next }))
    } catch { /* private mode: size just isn't remembered */ }
  }

  const body = useMemo(() => {
    if (!track) return null
    if (mode === 'cifras') return track.chords.trim() ? transposeSheet(track.chords, semitonesFor(track.id), track.key) : null
    return lyricsText(track, fetched[track.id])
  }, [track, mode, fetched, semitonesFor])

  const title = mode === 'letras' ? 'Letras' : 'Cifras'

  if (!playlistId) {
    return (
      <div className="stage-pick">
        <h2 className="pv-title">{title}</h2>
        <p className="pv-meta">Escolha o repertório do show.</p>
        {playlists.map((pl) => (
          <Link key={pl.id} to={`/${mode}/${pl.id}`} className="stage-pick-item">♪ {pl.name}</Link>
        ))}
        {playlists.length === 0 && <p className="pv-meta">Nenhum repertório.</p>}
      </div>
    )
  }

  const semitones = track ? semitonesFor(track.id) : 0
  const key = track && semitones !== 0 && track.key ? transposeKey(track.key, semitones) : track?.key

  return (
    <div className="stage">
      <div className="stage-top">
        <button className="btn-secondary" onClick={() => navigate(`/${mode}`)} aria-label="Voltar">←</button>
        {tracks && tracks.length > 0 ? (
          <select className="stage-select" value={index} onChange={(e) => go(Number(e.target.value))} aria-label="Música">
            {tracks.map((t, i) => <option key={t.id} value={i}>{i + 1}. {t.name}</option>)}
          </select>
        ) : <span className="stage-select" />}
        <button className="btn-secondary" onClick={() => changeFont(-2)} aria-label="Diminuir letra">A−</button>
        <button className="btn-secondary" onClick={() => changeFont(2)} aria-label="Aumentar letra">A+</button>
      </div>

      {!tracks ? (
        <p className="lyrics-status">Carregando...</p>
      ) : !track ? (
        <p className="lyrics-status">Repertório vazio.</p>
      ) : (
        <>
          <p className="stage-meta">{track.band}{key && ` · Tom: ${key}`}</p>
          {body ? (
            <pre className={`stage-text ${mode}`} style={{ fontSize: font }}>{body}</pre>
          ) : (
            <p className="lyrics-status">
              {mode === 'cifras' ? 'Sem cifra cadastrada.'
                : (track.lyrics ?? fetched[track.id]) === INSTRUMENTAL ? 'Música instrumental.'
                : track.lyrics == null && !(track.id in fetched) ? 'Buscando letra...'
                : 'Letra não encontrada. Cole a letra na cifra da música.'}
            </p>
          )}
        </>
      )}

      {tracks && tracks.length > 1 && (
        <div className="stage-nav">
          <button className="btn-secondary" disabled={index === 0} onClick={() => go(index - 1)}>‹ Anterior</button>
          <button className="btn-primary" disabled={index >= tracks.length - 1} onClick={() => go(index + 1)}>Próxima ›</button>
        </div>
      )}
    </div>
  )
}
