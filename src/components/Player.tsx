import { useRef, useState, useEffect } from 'react'
import type { Track } from '../types'
import { isPitchRouted, preloadPitch, releasePitch, setPitch } from '../lib/pitch'
import logo from '../assets/logo.png'
import { formatSemitones, transposeKey } from '../lib/transpose'
import type { RepeatMode } from '../lib/queue'
import {
  MicIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon, RepeatIcon, RepeatOneIcon, ShuffleIcon,
  VolumeHighIcon, VolumeLowIcon, VolumeMuteIcon,
} from './Icons'
import LyricsPanel from './LyricsPanel'

const MAX_SHIFT = 6
const VOLUME_STORAGE_KEY = 'music-drop:volume'
// Keep in sync with the mobile breakpoint in App.css
const MOBILE_QUERY = '(max-width: 700px)'
// Keep in sync with .volume-popover width on mobile
const POPOVER_WIDTH = 48

function loadVolume() {
  try {
    const stored = localStorage.getItem(VOLUME_STORAGE_KEY)
    const v = stored === null ? 1 : Number(stored)
    return v >= 0 && v <= 1 ? v : 1
  } catch {
    return 1
  }
}

interface Props {
  track: Track
  audioUrl: string
  semitones: number
  onSemitonesChange: (semitones: number) => void
  onPrev: () => void
  onNext: () => void
  hasPrev: boolean
  hasNext: boolean
  // Restart the song when it ends instead of moving on
  loop: boolean
  repeat: RepeatMode
  shuffle: boolean
  onCycleRepeat: () => void
  onToggleShuffle: () => void
}

// Says what is on now (the icon alone barely tells "all" from "one"); a tap moves to the next mode
const REPEAT_TITLES: Record<RepeatMode, string> = {
  off: 'Repetir: desligado',
  all: 'Repetir: repertório',
  one: 'Repetir: esta música',
}

function formatTime(s: number) {
  if (!s || isNaN(s)) return '0:00'
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${m}:${sec.toString().padStart(2, '0')}`
}

export default function Player({
  track, audioUrl, semitones, onSemitonesChange, onPrev, onNext, hasPrev, hasNext,
  loop, repeat, shuffle, onCycleRepeat, onToggleShuffle,
}: Props) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const onNextRef = useRef(onNext)
  const onPrevRef = useRef(onPrev)
  const semitonesRef = useRef(semitones)
  // Bumped to swap in a fresh <audio> element (see the loading effect)
  const [audioKey, setAudioKey] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  // Which song `duration` belongs to
  const [durationUrl, setDurationUrl] = useState('')
  const loadingUrlRef = useRef('')
  const [volume, setVolume] = useState(loadVolume)
  const [muted, setMuted] = useState(false)
  // Screen position of the mobile volume pop-up; null while closed
  const [volumePos, setVolumePos] = useState<{ right: number; bottom: number } | null>(null)
  const volumeOpen = volumePos !== null
  const [lyricsOpen, setLyricsOpen] = useState(false)

  useEffect(() => { onNextRef.current = onNext })
  useEffect(() => { onPrevRef.current = onPrev })
  useEffect(() => { semitonesRef.current = semitones })
  useEffect(() => { preloadPitch() }, [])

  // The pop-up position is measured once; rotating the phone would leave it floating elsewhere
  useEffect(() => {
    if (!volumeOpen) return
    // Not 'resize': mobile browsers fire it whenever the address bar shows or hides
    const orientation = window.matchMedia('(orientation: portrait)')
    const close = () => setVolumePos(null)
    orientation.addEventListener('change', close)
    return () => orientation.removeEventListener('change', close)
  }, [volumeOpen])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    audio.volume = volume
    audio.muted = muted
  }, [volume, muted, audioKey])

  // With loop set the element restarts by itself and never fires 'ended'
  useEffect(() => {
    if (audioRef.current) audioRef.current.loop = loop
  }, [loop, audioKey])

  // Pitch can also change from the chord sheet while this track plays
  useEffect(() => {
    if (audioRef.current) setPitch(audioRef.current, semitones)
  }, [semitones])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    // Mobile browsers freeze Web Audio when the screen locks, and an element routed through it
    // can never go back to plain playback. A song in the original key gets a fresh element
    // instead, so it keeps playing in the background; this effect then runs again for it.
    if (semitonesRef.current === 0 && isPitchRouted(audio)) {
      releasePitch(audio)
      setAudioKey((k) => k + 1)
      return
    }
    audio.src = audioUrl
    loadingUrlRef.current = audioUrl
    setCurrentTime(0)
    setDuration(0)
    setPitch(audio, semitonesRef.current)
    audio.play().catch(() => { /* autoplay blocked; the play button still works */ })
  }, [audioUrl, audioKey])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    const session = 'mediaSession' in navigator ? navigator.mediaSession : null
    // Keeps the lock screen's progress bar in step; it extrapolates from here while playing
    const syncPosition = () => {
      if (!session || !Number.isFinite(audio.duration)) return
      try {
        session.setPositionState({
          duration: audio.duration,
          position: Math.min(audio.currentTime, audio.duration),
          playbackRate: audio.playbackRate,
        })
      } catch { /* not supported */ }
    }
    // Synced from the element so pauses from the OS (calls, lock screen, headphones) show up too
    const onPlay = () => { setPlaying(true); if (session) session.playbackState = 'playing'; syncPosition() }
    const onPause = () => { setPlaying(false); if (session) session.playbackState = 'paused'; syncPosition() }
    const onTimeUpdate = () => setCurrentTime(audio.currentTime)
    const onLoaded = () => {
      setDuration(audio.duration)
      setDurationUrl(loadingUrlRef.current)
      syncPosition()
    }
    const onEnded = () => onNextRef.current()
    const events: [string, () => void][] = [
      ['play', onPlay], ['pause', onPause], ['timeupdate', onTimeUpdate],
      ['loadedmetadata', onLoaded], ['seeked', syncPosition], ['ended', onEnded],
    ]
    for (const [name, fn] of events) audio.addEventListener(name, fn)
    return () => {
      for (const [name, fn] of events) audio.removeEventListener(name, fn)
    }
  }, [audioKey])

  // Lock screen / notification card. Also marks the page as a media player, which makes the
  // OS keep it alive in the background and lets it start the next song on its own
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.name,
      artist: track.band,
      artwork: [{ src: new URL(logo, location.href).href, type: 'image/png' }],
    })
  }, [track.name, track.band])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const session = navigator.mediaSession
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ['play', () => { audioRef.current?.play().catch(() => {}) }],
      ['pause', () => audioRef.current?.pause()],
      ['seekto', (d) => { if (audioRef.current && d.seekTime != null) audioRef.current.currentTime = d.seekTime }],
      // Without prev/next handlers iOS shows ±10s buttons in their place
      ['previoustrack', hasPrev ? () => onPrevRef.current() : null],
      ['nexttrack', hasNext ? () => onNextRef.current() : null],
    ]
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try { session.setActionHandler(action, handler) } catch { /* action not supported */ }
    }
    for (const [action, handler] of handlers) set(action, handler)
    return () => { for (const [action] of handlers) set(action, null) }
  }, [hasPrev, hasNext])

  useEffect(() => () => {
    if (!('mediaSession' in navigator)) return
    navigator.mediaSession.metadata = null
    navigator.mediaSession.playbackState = 'none'
  }, [])

  const togglePlay = () => {
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) audio.play().catch(() => {})
    else audio.pause()
  }

  const seek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const audio = audioRef.current
    if (!audio) return
    const t = Number(e.target.value)
    audio.currentTime = t
    setCurrentTime(t)
  }

  const shift = (next: number) => {
    const audio = audioRef.current
    if (!audio) return
    const clamped = Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, next))
    // Called inside the click so the AudioContext can be unlocked
    setPitch(audio, clamped)
    onSemitonesChange(clamped)
  }

  const changeVolume = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = Number(e.target.value)
    setVolume(v)
    setMuted(v === 0)
    try { localStorage.setItem(VOLUME_STORAGE_KEY, String(v)) } catch { /* storage unavailable */ }
  }

  // On mobile the slider is tucked into a pop-up so it doesn't crowd the player;
  // the icon opens it there and mutes on desktop, where the slider is always visible
  const onVolumeIcon = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!window.matchMedia(MOBILE_QUERY).matches) { setMuted((m) => !m); return }
    if (volumePos) { setVolumePos(null); return }
    // The pop-up is position: fixed and placed from the icon, so no ancestor's overflow
    // (the player clips horizontally) can hide it, which happened on real phones
    const r = e.currentTarget.getBoundingClientRect()
    setVolumePos({ right: window.innerWidth - r.right - (POPOVER_WIDTH - r.width) / 2, bottom: window.innerHeight - r.top + 10 })
  }

  const progress = duration ? (currentTime / duration) * 100 : 0
  const fill = (pct: number) => `linear-gradient(to right, var(--primary), var(--accent) ${pct}%, var(--border) ${pct}%)`
  const shiftedKey = semitones !== 0 && track.key ? transposeKey(track.key, semitones) : null

  return (
    <div className="player">
      <audio key={audioKey} ref={audioRef} crossOrigin="anonymous" />
      {lyricsOpen && (
        <LyricsPanel
          track={track}
          audio={audioRef.current}
          // Right after a song change the element still reports the previous song's length
          duration={durationUrl === audioUrl ? duration : 0}
          semitones={semitones}
          onClose={() => setLyricsOpen(false)}
        />
      )}
      <div className="player-info">
        <div className="player-name">{track.name}</div>
        <div className="player-meta">{track.band} · {track.key}</div>
      </div>
      <div className="player-center">
        <div className="player-controls">
          <button
            className={`ctrl-btn mode-btn${shuffle ? ' active' : ''}`}
            onClick={onToggleShuffle}
            title={shuffle ? 'Desativar ordem aleatória' : 'Ordem aleatória'}
            aria-pressed={shuffle}
          >
            <ShuffleIcon />
          </button>
          <button className="ctrl-btn" onClick={onPrev} disabled={!hasPrev} title="Anterior"><PrevIcon /></button>
          <button className="ctrl-btn play-btn" onClick={togglePlay} title={playing ? 'Pausar' : 'Tocar'}>
            {playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
          </button>
          <button className="ctrl-btn" onClick={onNext} disabled={!hasNext} title="Próxima"><NextIcon /></button>
          <button
            className={`ctrl-btn mode-btn${repeat !== 'off' ? ' active' : ''}`}
            onClick={onCycleRepeat}
            title={REPEAT_TITLES[repeat]}
            aria-label={REPEAT_TITLES[repeat]}
          >
            {repeat === 'one' ? <RepeatOneIcon size={18} /> : <RepeatIcon size={18} />}
          </button>
        </div>
        <div className="player-progress">
          <span className="time">{formatTime(currentTime)}</span>
          <input
            type="range"
            className="seek-bar"
            min={0}
            max={duration || 0}
            value={currentTime}
            onChange={seek}
            style={{ background: fill(progress) }}
          />
          <span className="time">{formatTime(duration)}</span>
          <div className={`volume-control${volumeOpen ? ' open' : ''}`}>
            {/* Swallows the tap that closes the pop-up so it can't start another song */}
            {volumeOpen && <div className="volume-backdrop" onClick={() => setVolumePos(null)} />}
            <button
              className="ctrl-btn volume-btn"
              onClick={onVolumeIcon}
              title="Volume"
              aria-expanded={volumeOpen}
            >
              {muted || volume === 0 ? <VolumeMuteIcon /> : volume < 0.5 ? <VolumeLowIcon /> : <VolumeHighIcon />}
            </button>
            <div className="volume-popover" style={volumePos ?? undefined}>
              <input
                type="range"
                className="seek-bar volume-bar"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={changeVolume}
                aria-label="Volume"
                style={{ background: fill((muted ? 0 : volume) * 100) }}
              />
            </div>
          </div>
        </div>
      </div>
      <div className="player-right">
        <button
          className={`ctrl-btn lyrics-btn${lyricsOpen ? ' active' : ''}`}
          onClick={() => setLyricsOpen((o) => !o)}
          title={lyricsOpen ? 'Fechar letra' : 'Ver letra'}
          aria-pressed={lyricsOpen}
        >
          <MicIcon />
        </button>
        <div className="pitch-control">
          <span className="pitch-label">Tom</span>
          <button
            className="pitch-btn"
            onClick={() => shift(semitones - 1)}
            disabled={semitones <= -MAX_SHIFT}
            title="Meio tom abaixo"
          >−</button>
          <span className={`pitch-value${semitones !== 0 ? ' shifted' : ''}`}>
            {shiftedKey ? `${track.key} → ${shiftedKey}` : track.key || '—'}
            {semitones !== 0 && <small> ({formatSemitones(semitones)})</small>}
          </span>
          <button
            className="pitch-btn"
            onClick={() => shift(semitones + 1)}
            disabled={semitones >= MAX_SHIFT}
            title="Meio tom acima"
          >+</button>
          {semitones !== 0 && (
            <button className="pitch-reset" onClick={() => shift(0)} title="Tom original">↺</button>
          )}
        </div>
      </div>
    </div>
  )
}
