import { expect, it } from 'vitest'
import { DEFAULT_SETTINGS, HIGH_SENSITIVITY, HOP, NoteMatcher } from '../src/audio/noteMatcher.ts'
import { RATE, sound } from './sound.ts'

function hear(audio: Float32Array, expected: (t: number) => number[], strictness = 0) {
  const m = new NoteMatcher(RATE, { ...DEFAULT_SETTINGS, strictness })
  const notes: number[] = []
  let others = 0
  for (let i = 0; i + HOP <= audio.length; i += HOP) {
    m.setExpected(expected(i / RATE))
    for (const e of m.push(audio.subarray(i, i + HOP))) e.type === 'note' ? notes.push(e.midi!) : others++
  }
  return { notes: notes.sort((a, b) => a - b), others }
}

it.each([45, 52, 60, 69, 73, 81])('hears %i and not its neighbours or octaves', (m) => {
  expect(hear(sound([[m, 0.5]], 1.4), () => [m]).notes).toEqual([m])
  for (const d of [-12, -2, -1, 1, 2, 12]) expect(hear(sound([[m + d, 0.5]], 1.4), () => [m]).notes, `played ${d}`).toEqual([])
})
it('hears every note of a two-handed chord', () => {
  const chord = [45, 57, 64, 69, 73]
  expect(hear(sound(chord.map((m) => [m, 0.5]), 1.6), () => chord).notes).toEqual(chord)
})
it('counts repeated notes', () => {
  expect(hear(sound([[69, 0.4], [69, 0.9], [69, 1.4]], 2), () => [69]).notes).toEqual([69, 69, 69])
})
it('ignores a note that is still ringing', () => {
  expect(hear(sound([[69, 0.3]], 2), (t) => (t > 0.9 ? [69] : [])).notes).toEqual([])
})
it('copes with a piano 20 cents flat, silence and noise', () => {
  expect(hear(sound([[69, 0.5]], 1.4, -20), () => [69]).notes).toEqual([69])
  expect(hear(sound([], 3), () => [57, 69, 81])).toEqual({ notes: [], others: 0 })
})
it('notices that something else was played', () => {
  expect(hear(sound([[64, 0.5]], 1.6), () => [69])).toEqual({ notes: [], others: 1 })
})

/** Every name shown while nothing in particular is expected. */
function shown(audio: Float32Array, expected: number[] = []) {
  const m = new NoteMatcher(RATE)
  m.setExpected(expected)
  const all: string[] = []
  for (let i = 0; i + HOP <= audio.length; i += HOP) {
    m.push(audio.subarray(i, i + HOP))
    const now = m.heard.join(' ')
    if (now !== (all.at(-1) ?? '')) all.push(now)
  }
  return all
}
it('names what was played, expected or not, then clears it', () => {
  expect(shown(sound([[60, 0.4], [64, 0.9], [67, 1.4]], 2))).toEqual(['60', '64', '67'])
  expect(shown(sound([[62, 0.4]], 1.4), [60])).toEqual(['62'])
  expect(shown(sound([[60, 0.4], [64, 0.4], [67, 0.4]], 1.4))).toEqual(['60 64 67'])
  expect(shown(sound([[72, 0.4]], 9)).at(-1)).toBe('')
  expect(shown(sound([], 3))).toEqual([])
})

/** Notes accepted while a chord is expected. As in the engine, a note is no longer expected once heard. */
function hearChord(audio: Float32Array, chord: number[], strictness: number) {
  const m = new NoteMatcher(RATE, { ...DEFAULT_SETTINGS, strictness })
  const notes: number[] = []
  for (let i = 0; i + HOP <= audio.length; i += HOP) {
    m.setExpected(chord.filter((n) => !notes.includes(n)))
    for (const e of m.push(audio.subarray(i, i + HOP))) if (e.type === 'note') notes.push(e.midi!)
  }
  return notes.sort((a, b) => a - b)
}
it.each([[48, 60], [43, 67]])('high sensitivity hears %i with a much quieter %i', (loud, quiet) => {
  const soft = sound([[quiet, 0.5]], 1.6)
  const both = sound([[loud, 0.5]], 1.6).map((v, i) => v + 0.25 * soft[i])
  expect(hearChord(both, [loud, quiet], 0)).toEqual([loud])
  expect(hearChord(both, [loud, quiet], HIGH_SENSITIVITY)).toEqual([loud, quiet])
})
it.each([[60, 72], [48, 60], [43, 67], [60, 64]])('high sensitivity does not accept half of %i + %i as both', (a, b) => {
  for (const m of [a, b]) expect(hearChord(sound([[m, 0.5]], 1.6), [a, b], HIGH_SENSITIVITY), `played ${m}`).toEqual([m])
})
it.each([45, 52, 60, 69, 73, 81])('high sensitivity hears %i and not its neighbours or octaves', (m) => {
  expect(hear(sound([[m, 0.5]], 1.4), () => [m], HIGH_SENSITIVITY).notes).toEqual([m])
  for (const d of [-12, -2, -1, 1, 2, 12]) expect(hear(sound([[m + d, 0.5]], 1.4), () => [m], HIGH_SENSITIVITY).notes, `played ${d}`).toEqual([])
})
it('high sensitivity ignores silence and noise', () => {
  expect(hear(sound([], 3), () => [57, 69, 81], HIGH_SENSITIVITY)).toEqual({ notes: [], others: 0 })
})
