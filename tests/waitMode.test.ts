import { expect, it } from 'vitest'
import type { Note } from '../shared/song.ts'
import { HOP, NoteMatcher } from '../src/audio/noteMatcher.ts'
import { PracticeEngine } from '../src/practice/engine.ts'
import { RATE, sound } from './sound.ts'

/** Plays `strikes` into the microphone while the song waits; returns how many notes were taken. */
function taken(song: number[], strikes: [midi: number, at: number][], gap = 1) {
  const e = new PracticeEngine(song.map((midi, id): Note => ({ id, midi, start: id * gap, duration: 0.5, hand: 'right' })))
  const m = new NoteMatcher(RATE)
  const audio = sound(strikes, strikes.at(-1)![1] + 1.5)
  e.play()
  for (let i = 0; i + HOP <= audio.length; i += HOP) {
    m.setExpected(e.expected())
    for (const ev of m.push(audio.subarray(i, i + HOP))) if (ev.type === 'note') e.notePlayed(ev.midi!)
    e.tick(HOP / RATE)
  }
  return e.taken().size
}

it.each([[60, 72], [48, 60], [60, 79], [72, 60], [60, 60], [60, 61], [45, 57]])('one strike of %i does not also take the %i that follows', (a, b) => {
  for (const at of [0.5, 1.5, 2.6]) expect(taken([a, b], [[a, at]]), `struck at ${at}`).toBe(1)
})
it.each([[[60, 62, 64, 65, 67, 69]], [[60, 72, 60, 72]], [[69, 69, 69, 69]], [[48, 55, 52, 55]]])('takes all of %j played ahead of the song', (song) => {
  expect(taken(song, song.map((m, i) => [m, 0.5 + i * 0.25]))).toBe(song.length)
})
