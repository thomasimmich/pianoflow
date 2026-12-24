import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { noteName, type Song } from '../../shared/song.ts'
import { clock, useSong } from '../api.ts'
import { Mic, MIC_LATENCY, savedSettings } from '../audio/mic.ts'
import { DEFAULT_SETTINGS } from '../audio/noteMatcher.ts'
import { audioContext, Piano } from '../audio/piano.ts'
import { FullscreenButton, Segmented, useLeaveFullscreen, useMedia } from '../components.tsx'
import { LEAD_IN, PracticeEngine, type Hands, type Mode } from '../practice/engine.ts'
import { FallingNotes } from '../practice/FallingNotes.tsx'
import { MicSetup } from '../practice/MicSetup.tsx'

/** Phones: too little room for all controls and the notes. The rest of the controls move into a menu. */
const COMPACT = '(max-height: 500px), (max-width: 600px)'

export function Practice() {
  const { song, error } = useSong(useParams().id!)
  if (error) return <main className="page"><p className="error" role="alert">{error}</p><Link to="/">Back to your songs</Link></main>
  return song ? <Player key={song.id} song={song} /> : null
}

function Player({ song }: { song: Song }) {
  const engine = useMemo(() => new PracticeEngine(song.notes), [song])
  const piano = useMemo(() => new Piano(), [])
  const mic = useRef<Mic | null>(null)
  const heard = useRef(new Map<number, number>())
  const [, redraw] = useState(0)
  const [setup, setSetup] = useState<Mic | null>(null)
  const [message, setMessage] = useState('')
  const [other, setOther] = useState(false)
  const [loading, setLoading] = useState(false)
  const [level, setLevel] = useState(-100)
  const levelNow = useRef(-100)
  const compact = useMedia(COMPACT)
  useLeaveFullscreen()
  const [menu, setMenu] = useState(false)
  const otherUntil = useRef(0)

  const update = useCallback(() => redraw((n) => n + 1), [])

  const attach = useCallback((m: Mic) => {
    m.onLevel = (db) => {
      levelNow.current = Math.max(db, levelNow.current - 1.5)
      m.matcher.setExpected(engine.expected())
    }
    m.onEvent = (e) => {
      if (e.type === 'other') { if (engine.waiting) otherUntil.current = performance.now() + 1500; return }
      if (engine.notePlayed(e.midi!, MIC_LATENCY)) {
        heard.current.set(e.midi!, performance.now() + 350)
        otherUntil.current = 0
      }
    }
  }, [engine])

  // The setup removes its own handlers when it closes, so the player's can only be attached after that.
  useEffect(() => { if (!setup && mic.current) attach(mic.current) }, [setup, attach])

  // Controls and readouts do not need every frame.
  useEffect(() => {
    const t = setInterval(() => {
      setLevel(levelNow.current)
      setOther(performance.now() < otherUntil.current)
      update()
    }, 100)
    return () => clearInterval(t)
  }, [update])

  useEffect(() => () => { engine.pause(); piano.stop(); mic.current?.close(); mic.current = null }, [engine, piano])

  const pause = useCallback(() => { engine.pause(); piano.stop(); update() }, [engine, piano, update])

  const play = useCallback(async () => {
    setMessage('')
    audioContext()
    const needsMic = engine.mode !== 'listen'
    const needsPiano = engine.mode === 'listen' || (engine.mode === 'play' && engine.accompany)
    setLoading(true)
    try {
      if (needsPiano) await piano.load(song.notes.map((n) => n.midi))
      if (needsMic && !mic.current) {
        const saved = savedSettings()
        const m = await Mic.open(saved ?? DEFAULT_SETTINGS)
        mic.current = m
        if (!saved) { setSetup(m); return }
        attach(m)
      }
      engine.play()
      update()
    } catch (e) {
      setMessage((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [engine, piano, song, attach, update])

  const toggle = useCallback(() => { if (engine.playing) pause(); else void play() }, [engine, pause, play])
  const seek = (t: number) => { piano.stop(); engine.seek(t); update() }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (setup || e.metaKey || e.ctrlKey || e.altKey) return
      const tag = (e.target as HTMLElement).tagName
      if (e.key === 'Escape') setMenu(false)
      if (e.code === 'Space' && !['BUTTON', 'INPUT', 'A'].includes(tag)) { e.preventDefault(); toggle() }
      else if (e.key === 's') { engine.skip(); update() }
      else if (tag !== 'INPUT' && e.key === 'ArrowLeft') seek(engine.time - 3)
      else if (tag !== 'INPUT' && e.key === 'ArrowRight') seek(engine.time + 3)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const setMode = (mode: Mode) => { pause(); engine.setMode(mode); engine.results.clear(); update() }
  const setHands = (hands: Hands) => { piano.stop(); engine.setHands(hands); engine.results.clear(); update() }

  const openSetup = async () => {
    pause()
    setMenu(false)
    setMessage('')
    try {
      mic.current ??= await Mic.open(savedSettings() ?? DEFAULT_SETTINGS)
      setSetup(mic.current)
    } catch (e) { setMessage((e as Error).message) }
  }

  const setLoop = (edge: 'from' | 'to') => {
    const t = Math.max(0, engine.time)
    const cur = engine.loop ?? { from: 0, to: song.duration }
    const next = { ...cur, [edge]: t }
    if (next.to - next.from < 1) {
      setMessage('A loop needs to be at least one second long.')
      return
    }
    setMessage('')
    engine.loop = next
    update()
  }

  const waiting = engine.missing()
  const score = engine.score()
  const heardNotes = mic.current?.matcher.heard ?? []
  const { mode, loop } = engine
  const status = message ? '' : setup ? '' : engine.finished
    ? mode === 'play' && score.total ? `You played ${score.hits} of ${score.total} notes (${Math.round((100 * score.hits) / score.total)}%).` : 'Finished.'
    : waiting.length ? `${other ? 'Not quite. ' : ''}Play ${waiting.map(noteName).join(' + ')}`
    : mode === 'play' && score.total ? `${score.hits} of ${score.total}` : ''

  const restart = () => { piano.stop(); engine.results.clear(); engine.restart(); update() }
  const skip = () => { engine.skip(); update() }
  const playButton = <button className="primary" onClick={() => { setMenu(false); toggle() }} disabled={loading}>{loading ? 'Loading…' : engine.playing ? 'Pause' : 'Play'}</button>
  const micButton = mode !== 'listen' && (
    <div className="mic">
      <button onClick={openSetup} title="Set up the microphone again">
        Microphone <meter aria-label="Input level" min={-70} max={-10} value={Math.max(-70, level)} />
      </button>
      <p title="What the microphone just heard">Heard: <b>{heardNotes.length ? heardNotes.map(noteName).join(' ') : '–'}</b></p>
    </div>
  )
  const seekBar = (
    <div className="seek">
      <span>{clock(engine.time)}</span>
      <div className="track">
        {loop && <i style={{ left: `${(100 * loop.from) / song.duration}%`, right: `${100 - (100 * loop.to) / song.duration}%` }} />}
        <input type="range" aria-label="Position" min={0} max={song.duration} step={0.1}
          value={Math.max(0, engine.time)} onChange={(e) => seek(Number(e.target.value))} />
      </div>
      <span>{clock(song.duration)}</span>
    </div>
  )
  const settings = <>
    <Segmented<Mode> label="Mode" value={mode} onChange={setMode}
      options={[['listen', 'Listen'], ['wait', 'Wait for me'], ['play', 'Play along']]} />
    <Segmented<Hands> label="Hands" value={engine.hands} onChange={setHands}
      options={[['left', 'Left'], ['both', 'Both'], ['right', 'Right']]} />
    <label className="speed">Speed
      <input type="range" min={25} max={100} step={5} value={Math.round(engine.speed * 100)}
        onChange={(e) => { engine.speed = Number(e.target.value) / 100; update() }} />
      <output>{Math.round(engine.speed * 100)}%</output>
    </label>
    <div className="segmented" role="group" aria-label="Loop">
      <button onClick={() => setLoop('from')}>Loop from here</button>
      <button onClick={() => setLoop('to')}>Loop to here</button>
      {loop && <button onClick={() => { engine.loop = null; update() }}>Clear loop</button>}
    </div>
    {mode === 'play' && engine.hands !== 'both' && (
      <label className="check">
        <input type="checkbox" checked={engine.accompany} onChange={(e) => { pause(); engine.accompany = e.target.checked; update() }} />
        Play the other hand for me (use headphones)
      </label>
    )}
  </>

  return (
    <div className={compact ? 'player compact' : 'player'}>
      {compact ? (
        <header>
          <Link to="/" className="button icon" aria-label="Songs" title="Songs"><Icon path="M11 2 4 9l7 7" /></Link>
          {playButton}
          <button className="icon" onClick={restart} aria-label={loop ? 'Loop start' : 'Restart'} title={loop ? 'Loop start' : 'Restart'}><Icon path="M3 2v14M15 3 7 9l8 6z" /></button>
          {mode === 'wait' && <button onClick={skip} disabled={!engine.waiting}>Skip</button>}
          <p className="status" role="status">{status && <span>{status}</span>}</p>
          <FullscreenButton />
          <button className="icon more" onClick={() => setMenu(!menu)} aria-expanded={menu} aria-controls="player-menu" aria-label="More controls" title="More controls">
            <Icon path={menu ? 'M3 3l12 12M15 3 3 15' : 'M2 4h14M2 9h14M2 14h14'} />
          </button>
        </header>
      ) : (
        <header>
          <Link to="/" className="button">Songs</Link>
          <h1 title={song.title}>{song.title}</h1>
          <p className="status" role="status">{status}</p>
          {micButton}
        </header>
      )}
      {message && <p className="error bar" role="alert">{message}</p>}

      <FallingNotes notes={song.notes} label={`Falling notes for ${song.title}`} onDrag={seek}
        onPick={compact ? () => { setMenu(false); setMessage('') } : undefined} onFrame={(dt) => {
        if (dt) for (const n of engine.tick(dt)) piano.play(n.midi, n.duration / engine.speed)
        const now = performance.now()
        for (const [m, until] of heard.current) if (until < now) heard.current.delete(m)
        return {
          time: engine.time, hands: engine.hands, results: engine.results, loop: engine.loop,
          waitingFor: engine.missing(), heard: [...heard.current.keys()], taken: engine.taken(),
        }
      }} />

      {compact ? menu && (
        <div className="menu" id="player-menu" role="group" aria-label="More controls">
          <h1>{song.title}</h1>
          {seekBar}
          <div className="controls">{settings}{micButton}</div>
        </div>
      ) : (
        <footer>
          {seekBar}
          <div className="controls">
            {playButton}
            <button onClick={restart}>{loop ? 'Loop start' : 'Restart'}</button>
            {mode === 'wait' && <button onClick={skip} disabled={!engine.waiting} title="Keyboard: S">Skip note</button>}
            {settings}
            <FullscreenButton />
          </div>
        </footer>
      )}

      {setup && <MicSetup mic={setup}
        onCancel={() => {
          // The setup may already have replaced the settings on the live microphone.
          const saved = savedSettings()
          if (saved) setup.configure(saved)
          setSetup(null)
          if (!saved) { mic.current?.close(); mic.current = null }
        }}
        onDone={() => { setSetup(null); if (engine.time <= -LEAD_IN + 0.1) engine.play(); update() }} />}
    </div>
  )
}

const Icon = ({ path }: { path: string }) => (
  <svg viewBox="0 0 18 18" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d={path} /></svg>
)
