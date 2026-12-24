import { useEffect, useRef, useState } from 'react'
import { noteName } from '../../shared/song.ts'
import { Mic, savedSettings, saveSettings } from '../audio/mic.ts'
import { DEFAULT_SETTINGS, HIGH_SENSITIVITY } from '../audio/noteMatcher.ts'
import { Segmented } from '../components.tsx'

const TEST_NOTES = [60, 69, 52]
const QUIET_SECONDS = 2.5

/** Two-step setup: measure the room, then hear three known notes to learn the tuning. */
export function MicSetup({ mic, onDone, onCancel }: { mic: Mic; onDone: () => void; onCancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [step, setStep] = useState<'intro' | 'quiet' | number>('intro')
  const floor = useRef(DEFAULT_SETTINGS.floor)
  const cents = useRef<number[]>([])
  const [hint, setHint] = useState(false)
  const [strictness, setStrictness] = useState(() => savedSettings()?.strictness ?? DEFAULT_SETTINGS.strictness)

  /** Takes effect at once on a device that is already set up. Otherwise `finish` saves it. */
  const chooseSensitivity = (value: number) => {
    setStrictness(value)
    const saved = savedSettings()
    if (!saved) return
    const settings = { ...saved, strictness: value }
    saveSettings(settings)
    mic.configure(settings)
  }

  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal() }, [])

  const finish = () => {
    const c = [...cents.current].sort((a, b) => a - b)
    const settings = { ...DEFAULT_SETTINGS, strictness, floor: floor.current, tuning: c.length ? c[c.length >> 1] : 0 }
    saveSettings(settings)
    mic.configure(settings)
    onDone()
  }

  useEffect(() => {
    if (step !== 'quiet') return
    const levels: number[] = []
    mic.onLevel = (db) => levels.push(db)
    const t = setTimeout(() => {
      levels.sort((a, b) => a - b)
      // Never so high that a soft note is lost, never so low that hiss counts.
      const noise = levels[Math.floor(levels.length * 0.9)] ?? -70
      floor.current = Math.max(-75, Math.min(-35, noise + 5))
      mic.configure({ ...DEFAULT_SETTINGS, strictness, floor: floor.current })
      setStep(0)
    }, QUIET_SECONDS * 1000)
    return () => { clearTimeout(t); mic.onLevel = () => {} }
  }, [step, mic])

  useEffect(() => {
    if (typeof step !== 'number') return
    setHint(false)
    const midi = TEST_NOTES[step]
    mic.matcher.setExpected([midi])
    const slow = setTimeout(() => setHint(true), 8000)
    mic.onEvent = (e) => {
      if (e.type !== 'note') return
      const c = mic.matcher.measureCents(midi)
      if (c !== null) cents.current.push(c)
      if (step + 1 < TEST_NOTES.length) setStep(step + 1)
      else finish()
    }
    return () => { clearTimeout(slow); mic.onEvent = () => {}; mic.matcher.setExpected([]) }
  }, [step, mic])

  return (
    <dialog ref={dialog} className="setup" onCancel={(e) => { e.preventDefault(); onCancel() }}>
      {step === 'intro' && <>
        <h2>Set up the microphone</h2>
        <p>Put this computer close to the piano. We listen to the quiet room first, then to three notes. Sound stays on this computer.</p>
        <div className="sensitivity">
          <strong aria-hidden="true">Microphone sensitivity</strong>
          <Segmented label="Microphone sensitivity" value={strictness < 0 ? 'high' : 'normal'}
            onChange={(v) => chooseSensitivity(v === 'high' ? HIGH_SENSITIVITY : DEFAULT_SETTINGS.strictness)}
            options={[['normal', 'Normal'], ['high', 'High']]} />
          <p>Choose High if notes played together are often missed.</p>
        </div>
        <div className="row end">
          <button onClick={onCancel}>{savedSettings() ? 'Close' : 'Cancel'}</button>
          <button className="primary" autoFocus onClick={() => setStep('quiet')}>Start</button>
        </div>
      </>}
      {step === 'quiet' && <>
        <h2>Quiet, please</h2>
        <p>Measuring the room for {Math.round(QUIET_SECONDS)} seconds.</p>
        <progress />
        <div className="row end"><button onClick={onCancel}>Cancel</button></div>
      </>}
      {typeof step === 'number' && <>
        <h2>Play {noteName(TEST_NOTES[step])}</h2>
        <p>{step === 0 ? 'That is middle C. ' : ''}Note {step + 1} of {TEST_NOTES.length}.</p>
        {hint && <p className="note">Nothing recognised yet. Play a single note, a bit louder, or move the computer closer.</p>}
        <div className="row end">
          <button onClick={onCancel}>Cancel</button>
          <button onClick={finish}>Skip the test</button>
        </div>
      </>}
    </dialog>
  )
}
