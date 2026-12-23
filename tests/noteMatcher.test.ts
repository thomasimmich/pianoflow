import { expect, it } from 'vitest'
import { HOP, NoteMatcher } from '../src/audio/noteMatcher.ts'

const RATE = 44100

/** A plain piano-like tone: decaying, slightly inharmonic partials plus a hammer knock. */
function sound(strikes: [midi: number, at: number][], seconds: number, detune = 0) {
  const out = new Float32Array(seconds * RATE)
  let seed = 7
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
  for (let i = 0; i < out.length; i++) out[i] = noise() * 0.0006
  for (const [m, at] of strikes) {
    const f = 440 * 2 ** ((m - 69 + detune / 100) / 12)
    const start = Math.round(at * RATE)
    for (let i = start; i < out.length; i++) {
      const t = (i - start) / RATE
      let v = t < 0.01 ? noise() * 0.3 * (1 - t / 0.01) : 0
      for (let h = 1; h <= 10 && f * h < 9000; h++)
        v += (Math.sin(2 * Math.PI * f * h * Math.sqrt(1 + 0.0003 * h * h) * t) * Math.exp(-t * (1 + h * 0.6))) / h ** 1.3
      out[i] += v * 0.08 * Math.min(1, t / 0.003)
    }
  }
  return out
}

function hear(audio: Float32Array, expected: (t: number) => number[]) {
  const m = new NoteMatcher(RATE)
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
