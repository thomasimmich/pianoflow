import { describe, expect, it } from 'vitest'
import type { Hand, Note } from '../shared/song.ts'
import { PracticeEngine } from '../src/practice/engine.ts'

let id = 0
const n = (midi: number, start: number, hand: Hand = 'right', duration = 0.5): Note => ({ id: id++, midi, start, duration, hand })
const run = (e: PracticeEngine, seconds: number) => {
  const out: Note[] = []
  for (let t = 0; t < seconds - 1e-9; t += 0.02) out.push(...e.tick(0.02))
  return out
}

describe('wait mode', () => {
  it('stops at a note until it is played, then moves on', () => {
    const e = new PracticeEngine([n(60, 0), n(62, 1)])
    e.play(); run(e, 6)
    expect(e.time).toBe(0)
    expect(e.waitingFor()).toEqual([60])
    expect(e.notePlayed(61)).toBe(false)
    run(e, 1); expect(e.time).toBe(0)
    expect(e.notePlayed(60)).toBe(true)
    run(e, 3); expect(e.time).toBe(1)
  })
  it('needs the whole chord within the window', () => {
    const e = new PracticeEngine([n(60, 0), n(64, 0.02), n(62, 1)])
    e.play(); run(e, 4)
    e.notePlayed(60); run(e, 2.5)
    e.notePlayed(64); run(e, 0.5)
    expect(e.time).toBe(0)
    e.notePlayed(60); run(e, 0.5)
    expect(e.time).toBeGreaterThan(0.3)
  })
  it('forgives one unheard note in a big chord', () => {
    const e = new PracticeEngine([n(60, 0), n(64, 0), n(67, 0), n(62, 5)])
    e.play(); run(e, 4)
    e.notePlayed(60); e.notePlayed(67)
    expect(e.waiting).toBe(true)
    run(e, 0.6); expect(e.time).toBeGreaterThan(0)
  })
  it('does not stop when the note comes slightly early', () => {
    const e = new PracticeEngine([n(60, 0), n(62, 1)])
    e.play(); run(e, 2.3)
    expect(e.notePlayed(60)).toBe(true)
    run(e, 0.6); expect(e.time).toBeGreaterThan(0.2)
  })
  it('only waits for the chosen hand, and stays silent', () => {
    const e = new PracticeEngine([n(40, 0, 'left'), n(60, 1)])
    e.setHands('right'); e.play()
    expect(run(e, 6)).toEqual([])
    expect(e.time).toBe(1)
  })
  it('can skip', () => {
    const e = new PracticeEngine([n(60, 0), n(62, 1)])
    e.play(); run(e, 3); e.skip(); run(e, 2)
    expect(e.time).toBe(1)
    expect(e.score()).toMatchObject({ hits: 0, misses: 1 })
  })
})

describe('wait mode, player ahead of the song', () => {
  it.each([1, 0.25])('takes an early note and catches up, at speed %d', (speed) => {
    const e = new PracticeEngine([n(60, 0), n(62, 2), n(64, 4)])
    e.play(); run(e, 3); e.notePlayed(60); e.speed = speed; run(e, 0.2)
    expect(e.notePlayed(62)).toBe(true)
    run(e, 0.3); expect(e.time).toBeGreaterThanOrEqual(2); expect(e.time).toBeLessThan(2.2)
    run(e, 9); expect(e.time).toBe(4); expect(e.waitingFor()).toEqual([64])
  })
  it('keeps up with a run of notes and never stops for them again', () => {
    const e = new PracticeEngine([60, 62, 64, 65, 67].map((m, i) => n(m, i)))
    e.play(); run(e, 1)
    for (const m of [60, 62, 64, 65]) {
      expect(e.notePlayed(m)).toBe(true)
      for (let i = 0; i < 9; i++) { e.tick(0.02); expect(e.waiting).toBe(false) }
    }
    run(e, 2); expect(e.waitingFor()).toEqual([67])
    expect(e.score()).toEqual({ hits: 4, misses: 0, total: 4 })
  })
  it('ignores wrong notes and notes out of order', () => {
    const e = new PracticeEngine([n(60, 0), n(62, 1)])
    e.play(); run(e, 1)
    expect(e.notePlayed(62)).toBe(false); expect(e.notePlayed(61)).toBe(false)
    run(e, 0.2); expect(e.time).toBeCloseTo(-1.3)
  })
  it('needs all of an early chord, and shows the part it has', () => {
    const notes = [n(60, 2), n(64, 2)]
    const e = new PracticeEngine(notes)
    e.play(); run(e, 2)
    e.notePlayed(60); expect([...e.taken()]).toEqual([notes[0].id])
    run(e, 2.1); expect(e.taken().size).toBe(0)
    e.notePlayed(60); run(e, 1); expect(e.missing()).toEqual([64])
    e.notePlayed(64); expect(e.taken().size).toBe(2); expect(e.missing()).toEqual([])
  })
  it('does not accept notes that are not visible yet or lie beyond the loop', () => {
    const e = new PracticeEngine([n(60, 0), n(62, 5)])
    e.play(); run(e, 3); e.notePlayed(60); run(e, 0.5)
    expect(e.notePlayed(62)).toBe(false)
    run(e, 1.5); expect(e.notePlayed(62)).toBe(true)
    const l = new PracticeEngine([n(60, 0), n(62, 2)])
    l.loop = { from: 0, to: 1.5 }; l.play(); run(l, 3); l.notePlayed(60); run(l, 0.5)
    expect(l.notePlayed(62)).toBe(false)
  })
  it('stops catching up when the player moves elsewhere', () => {
    const e = new PracticeEngine([n(60, 2), n(62, 6)])
    e.play(); run(e, 2); e.notePlayed(60); run(e, 0.06)
    e.seek(3); run(e, 0.1); expect(e.time).toBeCloseTo(3.1)
  })
})

describe('listen, play along, loop', () => {
  it('sounds every note once, in order, at the chosen speed', () => {
    const e = new PracticeEngine([n(62, 1), n(60, 0), n(64, 2)])
    e.setMode('listen'); e.speed = 0.5; e.play()
    expect(run(e, 7.2).map((x) => x.midi)).toEqual([60, 62])
    expect(run(e, 3).map((x) => x.midi)).toEqual([64])
    expect(e.finished).toBe(false)
    run(e, 3); expect(e.finished).toBe(true)
  })
  it('scores hits and misses and allows for latency', () => {
    const e = new PracticeEngine([n(60, 0), n(62, 1), n(64, 2)])
    e.setMode('play'); e.play()
    run(e, 2.6); expect(e.notePlayed(60)).toBe(true); expect(e.notePlayed(60)).toBe(false)
    run(e, 1.3); expect(e.notePlayed(62)).toBe(false); expect(e.notePlayed(62, 0.15)).toBe(true)
    run(e, 3)
    expect(e.score()).toEqual({ hits: 2, misses: 1, total: 3 })
  })
  it('accompanies with the other hand only when asked', () => {
    const e = new PracticeEngine([n(40, 0, 'left'), n(60, 0)])
    e.setMode('play'); e.setHands('right'); e.accompany = true; e.play()
    expect(run(e, 3).map((x) => x.midi)).toEqual([40])
  })
  it('loops a section and never sounds or waits past its end', () => {
    const e = new PracticeEngine([n(60, 0), n(62, 1), n(64, 2)])
    e.setMode('listen'); e.loop = { from: 1, to: 2 }; e.restart(); e.play()
    expect(run(e, 6).map((x) => x.midi)).toEqual([60, 62, 60, 62, 60, 62])
    e.setMode('wait'); e.loop = { from: 0, to: 1 }; e.restart()
    run(e, 3); e.notePlayed(60); run(e, 2.5)
    expect(e.waitingFor()).toEqual([60])
  })
})
