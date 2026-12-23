import { isBlack, type Note } from '../../shared/song.ts'

export interface KeyBox { midi: number; black: boolean; x: number; w: number }

/** Lowest and highest white key to show: whole octaves around the song, at least three. */
export function keyRange(notes: Note[]): [number, number] {
  let lo = Infinity
  let hi = -Infinity
  for (const n of notes) { lo = Math.min(lo, n.midi); hi = Math.max(hi, n.midi) }
  if (!notes.length) { lo = 48; hi = 83 }
  lo = Math.floor(lo / 12) * 12
  hi = Math.ceil((hi + 1) / 12) * 12 - 1
  while (hi - lo < 35) (lo > 36 ? (lo -= 12) : (hi += 12))
  return [Math.max(21, lo), Math.min(108, hi)]
}

export function layoutKeys([lo, hi]: [number, number], width: number): KeyBox[] {
  const whites: number[] = []
  for (let m = lo; m <= hi; m++) if (!isBlack(m)) whites.push(m)
  const w = width / whites.length
  const boxes: KeyBox[] = whites.map((midi, i) => ({ midi, black: false, x: i * w, w }))
  const nudge: Record<number, number> = { 1: -0.08, 3: 0.08, 6: -0.12, 8: 0, 10: 0.12 }
  for (const b of [...boxes]) {
    const m = b.midi + 1
    if (m <= hi && isBlack(m)) boxes.push({ midi: m, black: true, x: b.x + w * (1 + nudge[m % 12]) - w * 0.3, w: w * 0.6 })
  }
  return boxes
}
