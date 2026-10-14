import { useEffect, useRef, useState } from 'react'
import type { LyricLine } from '../lib/lyrics'
import { toLrc } from '../lib/lyrics'

interface Props {
  /** Current lines, used as the starting text so only fixes need typing */
  initialText: string
  audio: HTMLAudioElement | null
  /** Pitch-shifter latency: taps follow what is heard, which lags currentTime */
  latency: number
  onCancel: () => void
  onSave: (lrc: string) => void
}

/**
 * Manual sync for songs whose LRCLIB timing is wrong: the user fixes the text if needed,
 * then taps "Marcar" as each line starts while the song plays from the beginning.
 */
export default function LyricsSync({ initialText, audio, latency, onCancel, onSave }: Props) {
  const [step, setStep] = useState<'edit' | 'tap'>('edit')
  const [text, setText] = useState(initialText)
  const [times, setTimes] = useState<number[]>([])
  const lineRefs = useRef<(HTMLElement | null)[]>([])

  // Blank lines would need a tap too; dropping them keeps the rhythm one tap per sung line
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  const next = times.length

  const start = () => {
    if (!audio || lines.length === 0) return
    setTimes([])
    setStep('tap')
    audio.currentTime = 0
    audio.play()
  }

  const mark = () => {
    if (!audio || next >= lines.length) return
    setTimes((t) => [...t, Math.max(0, audio.currentTime - latency)])
  }

  const undo = () => setTimes((t) => t.slice(0, -1))

  const save = () => {
    const synced: LyricLine[] = lines.map((line, i) => ({ time: times[i], text: line }))
    onSave(toLrc(synced))
  }

  // Space/Enter mark on desktop, so eyes can stay on the lyrics
  const markRef = useRef(mark)
  useEffect(() => { markRef.current = mark })
  useEffect(() => {
    if (step !== 'tap') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); markRef.current() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [step])

  useEffect(() => {
    lineRefs.current[next]?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [next])

  if (step === 'edit') {
    return (
      <div className="lyrics-sync">
        <p className="lyrics-hint">
          Corrija a letra se precisar (uma linha por verso, repita refrões quantas vezes forem cantados).
          Depois, a música volta pro início e você toca em <strong>Marcar</strong> sempre que uma linha começar.
        </p>
        <textarea
          className="lyrics-sync-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
        />
        <div className="lyrics-sync-bar">
          <button className="btn-secondary" onClick={onCancel}>Cancelar</button>
          <button className="btn-primary" onClick={start} disabled={lines.length === 0}>Começar a marcar</button>
        </div>
      </div>
    )
  }

  const done = next >= lines.length
  return (
    <div className="lyrics-sync">
      <div className="lyrics-sync-list">
        {lines.map((line, i) => (
          <p
            key={i}
            ref={(el) => { lineRefs.current[i] = el }}
            className={`lyrics-line synced${i === next ? ' active' : ''}${i < next ? ' past' : ''}`}
          >
            {line}
          </p>
        ))}
      </div>
      <div className="lyrics-sync-bar">
        <button className="btn-secondary" onClick={undo} disabled={next === 0}>Desfazer</button>
        {done ? (
          <button className="btn-primary lyrics-sync-mark" onClick={save}>Salvar sincronia</button>
        ) : (
          <button className="btn-primary lyrics-sync-mark" onClick={mark}>
            Marcar <small>{next + 1}/{lines.length}</small>
          </button>
        )}
        <button className="btn-secondary" onClick={onCancel}>Cancelar</button>
      </div>
    </div>
  )
}
