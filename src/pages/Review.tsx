import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { noteName, type Note, type Song } from '../../shared/song.ts'
import { api, clock, useSong } from '../api.ts'
import { Piano } from '../audio/piano.ts'
import { Segmented } from '../components.tsx'
import { FallingNotes } from '../practice/FallingNotes.tsx'
import { loadYouTube, type YouTubePlayer } from './youtube.ts'

export function Review() {
  const { song, error } = useSong(useParams().id!)
  if (error) return <main className="page"><p className="error" role="alert">{error}</p><Link to="/">Back to your songs</Link></main>
  return song ? <Editor key={song.id} original={song} /> : null
}

type Sound = 'video' | 'notes'

function Editor({ original }: { original: Song }) {
  const navigate = useNavigate()
  const [history, setHistory] = useState<Song[]>([original])
  const song = history[history.length - 1]
  const [selected, setSelected] = useState<number | null>(null)
  const [sound, setSound] = useState<Sound>('video')
  const [playing, setPlaying] = useState(false)
  const [now, setNow] = useState(0)
  const [error, setError] = useState('')
  const [playerReady, setPlayerReady] = useState(false)
  /** Without a working embedded video the notes are played instead */
  const [videoOff, setVideoOff] = useState(!original.videoId)

  const piano = useMemo(() => new Piano(), [])
  const holder = useRef<HTMLDivElement>(null)
  const player = useRef<YouTubePlayer | null>(null)
  /** Song time shown; follows the video when there is one */
  const time = useRef(-1)
  const running = useRef(false)
  const dragging = useRef(false)
  /** Until then the player may still report the position from before a jump */
  const jumpingUntil = useRef(0)

  const edit = useCallback((change: Partial<Song>) => setHistory((h) => [...h, { ...h[h.length - 1], ...change }]), [])
  const setNotes = (notes: Note[]) => { edit({ notes }); setSelected(null) }

  useEffect(() => {
    if (videoOff) return
    let gone = false
    let made: YouTubePlayer | null = null
    const el = document.createElement('div')
    holder.current!.append(el)
    loadYouTube().then(() => {
      if (gone) return
      made = new window.YT!.Player(el, {
        videoId: original.videoId, width: '100%', height: '100%',
        playerVars: { start: Math.max(0, Math.floor(original.videoOffset - 1)), playsinline: 1, rel: 0 },
        events: {
          onReady: () => { if (!gone) { player.current = made; setPlayerReady(true) } },
          onError: (e: { data: number }) => { console.info('YouTube player error', e.data); if (!gone) setVideoOff(true) },
        },
      })
    }, () => !gone && setVideoOff(true))
    return () => { gone = true; player.current = null; running.current = false; setPlayerReady(false); made?.destroy?.(); holder.current?.replaceChildren() }
  }, [original, videoOff])

  useEffect(() => {
    if (!playerReady) return
    if (sound === 'video') player.current?.unMute()
    else player.current?.mute()
  }, [sound, playerReady])
  useEffect(() => () => piano.stop(), [piano])
  useEffect(() => {
    const t = setInterval(() => { setNow(time.current); setPlaying(running.current) }, 100)
    return () => clearInterval(t)
  }, [])

  const pitches = () => original.notes.flatMap((n) => [n.midi - 12, n.midi, n.midi + 12]).filter((m) => m >= 21 && m <= 108)
  const pickSound = async (s: Sound) => {
    setSound(s)
    piano.stop()
    if (s === 'notes') try { await piano.load(pitches()) } catch (e) { setError((e as Error).message) }
  }
  const toggle = async () => {
    if (player.current) {
      if (running.current) player.current.pauseVideo()
      else player.current.playVideo()
    } else {
      if (!running.current) try { await piano.load(pitches()) } catch (e) { setError((e as Error).message) }
      if (time.current >= song.duration) time.current = -1
      running.current = !running.current
    }
    piano.stop()
  }
  const seek = (t: number) => {
    piano.stop()
    time.current = t
    if (!player.current) return
    player.current.seekTo(Math.max(0, t + song.videoOffset), true)
    jumpingUntil.current = performance.now() + 1500
  }
  const drag = (to: number, done: boolean) => {
    const t = Math.min(song.duration, Math.max(-1, to))
    // The video is silent during the drag and jumps only once, at the end.
    if (!dragging.current) { piano.stop(); if (running.current) player.current?.pauseVideo() }
    dragging.current = !done
    time.current = t
    if (!done) return
    seek(t)
    if (running.current) player.current?.playVideo()
  }

  const frame = (dt: number) => {
    if (!dt) return { time: time.current }
    const before = time.current
    const p = player.current
    if (p) {
      const actual = p.getCurrentTime() - song.videoOffset
      if (performance.now() < jumpingUntil.current) {
        if (Math.abs(actual - before) > 0.25) return { time: before }
        jumpingUntil.current = 0
      }
      running.current = p.getPlayerState() === 1
      // The player reports its time only a few times per second: run freely in between.
      const guess = before + (running.current ? dt : 0)
      time.current = Math.abs(guess - actual) > 0.25 ? actual : guess + (actual - guess) * 0.03
    } else if (running.current) {
      time.current += dt
      if (time.current >= song.duration + 0.5) running.current = false
    }
    const step = time.current - before
    if (running.current && step > 0 && step < 0.3 && (sound === 'notes' || !p))
      for (const n of song.notes) if (n.start > before && n.start <= time.current) piano.play(n.midi, n.duration)
    return { time: time.current }
  }

  const shift = (d: number) => {
    const notes = song.notes.map((n) => ({ ...n, midi: n.midi + d }))
    if (notes.some((n) => n.midi < 21 || n.midi > 108)) { setError('That would move notes off the piano.'); return }
    setError('')
    edit({ notes, octaveGuessed: false })
  }
  const trim = (side: 'before' | 'after') => {
    const t = time.current
    const kept = song.notes.filter((n) => (side === 'before' ? n.start >= t - 0.02 : n.start <= t))
    if (!kept.length) { setError('That would remove every note.'); return }
    setError('')
    const offset = kept[0].start
    edit({
      notes: kept.map((n) => ({ ...n, start: n.start - offset })),
      videoOffset: song.videoOffset + offset,
      duration: Math.max(...kept.map((n) => n.start - offset + n.duration)),
    })
    setSelected(null)
    time.current -= offset
  }
  const note = song.notes.find((n) => n.id === selected)
  const change = (c: Partial<Note>) => edit({ notes: song.notes.map((n) => (n.id === selected ? { ...n, ...c } : n)) })
  const removeSelected = () => { if (note && song.notes.length > 1) setNotes(song.notes.filter((n) => n.id !== note.id)) }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT') return
      if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); removeSelected() }
      else if (e.code === 'Space' && tag !== 'BUTTON' && tag !== 'A') { e.preventDefault(); void toggle() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const save = async () => {
    if (!song.title.trim()) { setError('Give the song a title.'); return }
    try {
      if (history.length > 1) await api.save(song)
      navigate(`/songs/${song.id}`)
    } catch (e) { setError((e as Error).message) }
  }

  const doubtful = song.confidence < 0.9
  return (
    <div className="review">
      <header>
        <Link to="/" className="button">Songs</Link>
        <h1>Check the notes</h1>
        <button onClick={() => { setHistory((h) => h.slice(0, -1)); setSelected(null) }} disabled={history.length < 2}>Undo</button>
        <button className="primary" onClick={save}>{history.length > 1 ? 'Save and practise' : 'Practise'}</button>
      </header>
      {error && <p className="error bar" role="alert">{error}</p>}
      <div className="split">
        <aside>
          {!videoOff && <div className="video" ref={holder} />}
          {videoOff && original.videoId && <p>
            This video cannot play inside other pages. Press Play to hear the notes, and{' '}
            <a target="_blank" rel="noreferrer" href={`https://www.youtube.com/watch?v=${original.videoId}&t=${Math.floor(original.videoOffset)}s`}>open it on YouTube</a> to compare.
          </p>}
          {doubtful && <p className="note">Only {Math.round(song.confidence * 100)}% of the notes matched a key lighting up in the video. Check this one carefully.</p>}
          <label className="field">Title
            <input type="text" value={song.title} maxLength={200} onChange={(e) => {
              const title = e.target.value
              // Typing is one undo step, not one per letter.
              setHistory((h) => {
                const last = h[h.length - 1]
                const prev = h[h.length - 2]
                return prev && prev.title !== last.title && prev.notes === last.notes ? [...h.slice(0, -1), { ...last, title }] : [...h, { ...last, title }]
              })
            }} />
          </label>
          <fieldset>
            <legend>Octave</legend>
            {song.octaveGuessed && <p>The video shows only part of a keyboard, so the octave is a guess. Compare the sound and move it if needed.</p>}
            <div className="row"><button onClick={() => shift(-12)}>Octave down</button><button onClick={() => shift(12)}>Octave up</button></div>
          </fieldset>
          <fieldset>
            <legend>Hands</legend>
            <p><b className="dot left" /> Left <b className="dot right" /> Right</p>
            <button onClick={() => edit({ notes: song.notes.map((n) => ({ ...n, hand: n.hand === 'left' ? 'right' : 'left' })) })}>Swap hands</button>
          </fieldset>
          <fieldset>
            <legend>Trim</legend>
            <div className="row"><button onClick={() => trim('before')}>Remove everything before</button><button onClick={() => trim('after')}>Remove everything after</button></div>
          </fieldset>
          <fieldset>
            <legend>{note ? `Selected note: ${noteName(note.midi)}` : 'Single notes'}</legend>
            {note ? (
              <div className="row">
                <button onClick={removeSelected}>Delete note</button>
                <button onClick={() => change({ hand: note.hand === 'left' ? 'right' : 'left' })}>Move to {note.hand === 'left' ? 'right' : 'left'} hand</button>
              </div>
            ) : <p>Pause and click a falling note to delete it or change its hand.</p>}
          </fieldset>
        </aside>
        <div className="preview">
          <FallingNotes notes={song.notes} onFrame={frame} onDrag={drag} selected={selected}
            onPick={(n) => setSelected(n?.id ?? null)} label="Notes read from the video" />
          <div className="controls">
            <button className="primary" onClick={toggle}>{playing ? 'Pause' : 'Play'}</button>
            {!videoOff && <Segmented<Sound> label="Sound" value={sound} onChange={pickSound} options={[['video', 'Hear the video'], ['notes', 'Hear the notes']]} />}
            <input className="grow" type="range" aria-label="Position" min={-1} max={song.duration} step={0.1} value={Math.min(song.duration, Math.max(-1, now))} onChange={(e) => seek(Number(e.target.value))} />
            <span className="time">{clock(now)} / {clock(song.duration)}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
