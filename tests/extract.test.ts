import { mkdtemp, rm } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { extractFromVideo, UnsupportedVideoError } from '../server/extract/index.ts'
import { renderClip, type Style, type TruthNote } from './render.ts'

let dir: string
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 'piano-test-')) })
afterAll(() => rm(dir, { recursive: true, force: true }))

/** Repeats, chords, neighbours, black keys, held bass. */
function music(shift = 0): TruthNote[] {
  const out: TruthNote[] = []
  const add = (hand: 'left' | 'right', start: number, duration: number, ...midi: number[]) =>
    midi.forEach((m) => out.push({ hand, start: start + 3.5, duration, midi: m + shift }))
  add('left', 0, 2, 45, 52)
  add('right', 0, 0.25, 69); add('right', 0.25, 0.25, 68); add('right', 0.5, 0.25, 69); add('right', 0.75, 0.25, 69)
  add('right', 1, 0.5, 72, 76, 79)
  add('right', 1.5, 0.5, 72, 74)
  add('left', 2, 1, 50); add('left', 3, 1, 54, 57)
  add('right', 2, 0.15, 73); add('right', 2.15, 0.15, 75); add('right', 2.3, 0.7, 76)
  add('right', 3, 0.4, 70); add('right', 3.4, 0.4, 70); add('right', 3.8, 0.4, 70, 73)
  add('left', 4, 2, 48, 55)
  add('right', 4.3, 0.2, 71); add('right', 4.5, 0.2, 72); add('right', 4.7, 1.3, 71, 72)
  return out
}

const base: Style = {
  width: 1280, height: 720, fps: 30, low: 36, high: 84, speed: 180,
  left: [205, 120, 255], right: [180, 245, 0], letters: true, glow: true, intro: 0,
}

const cases: [string, Partial<Style>, TruthNote[]][] = [
  ['partial keyboard with letters and glow', {}, music()],
  ['60 fps with a title card', { fps: 60, intro: 1.5 }, music()],
  ['full 88 keys, other colours, small picture', { width: 854, height: 480, low: 21, high: 108, left: [60, 140, 255], right: [255, 150, 40], letters: false }, music()],
  ['full 88 keys at 1080p, fast scrolling', { width: 1920, height: 1080, low: 21, high: 108, speed: 420, letters: false }, music(5)],
  ['one note repeated through the whole song', {}, ostinato()],
]

/** The same note all the time, with a slower tune around it. */
function ostinato(): TruthNote[] {
  const out: TruthNote[] = []
  for (let i = 0; i < 26; i++) out.push({ hand: 'right', midi: 64, start: 3.5 + i * 0.5, duration: 0.5 })
  for (let i = 0; i < 6; i++) out.push({ hand: 'left', midi: [45, 48, 50, 43, 46, 47][i], start: 3.5 + i * 2, duration: 1.5 })
  return out
}

describe('reading notes from video', () => {
  it.concurrent.each(cases)('%s', async (name, over, truth) => {
    const file = join(dir, name.replace(/\W+/g, '-') + '.mp4')
    await renderClip(file, truth, { ...base, ...over })
    const { notes } = await extractFromVideo(file)
    const left = [...notes]
    const missing: TruthNote[] = []
    for (const t of truth) {
      const i = left.findIndex((n) => n.midi === t.midi && Math.abs(n.start - t.start) < 0.05)
      if (i < 0) { missing.push(t); continue }
      expect(Math.abs(left[i].duration - t.duration)).toBeLessThan(0.08)
      expect(left[i].hand).toBe(t.hand)
      left.splice(i, 1)
    }
    expect({ missing, extra: left }).toEqual({ missing: [], extra: [] })
  }, 60_000)

  it('explains when there is no keyboard', async () => {
    const file = join(dir, 'none.mp4')
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:d=3', file])
    await expect(extractFromVideo(file)).rejects.toBeInstanceOf(UnsupportedVideoError)
  }, 30_000)
})
