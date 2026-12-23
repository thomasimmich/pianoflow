import type { VideoInfo } from './frames.ts'

export interface Key {
  midi: number
  black: boolean
  /** Pixel range [x0, x1) covered by this key's falling bar */
  x0: number
  x1: number
}

export interface Keyboard {
  /** First pixel row of the keys; notes sound when they reach it */
  top: number
  /** Last pixel row of the black keys */
  blackBottom: number
  whiteWidth: number
  keys: Key[]
  octaveGuessed: boolean
}

export class UnsupportedVideoError extends Error {}

const BLACK_PC = [1, 3, 6, 8, 10]
/** Centres of the black keys within an octave, in white-key widths from C */
const BLACK_POS = [0.92, 2.08, 3.87, 5, 6.13]
const WHITE_PC = [0, 2, 4, 5, 7, 9, 11]

type Run = [number, number]

function darkRuns(img: Buffer, width: number, y: number): Run[] {
  const runs: Run[] = []
  let start = -1
  for (let x = 0; x <= width; x++) {
    const i = (y * width + x) * 3
    const dark = x < width && (img[i] * 3 + img[i + 1] * 6 + img[i + 2]) / 10 < 95
    if (dark && start < 0) start = x
    if (!dark && start >= 0) {
      if (x - start >= 5) runs.push([start, x])
      start = -1
    }
  }
  return runs
}

interface Fit { offset: number; white: number; firstBlack: number; error: number }

/** Finds which black key the first run is, and the white-key grid that explains all runs. */
function fitPattern(centres: number[]): Fit | null {
  let best: Fit | null = null
  const n = centres.length
  for (let first = 0; first < 5; first++) {
    const u = centres.map((_, i) => Math.floor((first + i) / 5) * 7 + BLACK_POS[(first + i) % 5])
    const mu = u.reduce((a, b) => a + b, 0) / n
    const mx = centres.reduce((a, b) => a + b, 0) / n
    let sxy = 0
    let sxx = 0
    for (let i = 0; i < n; i++) {
      sxy += (u[i] - mu) * (centres[i] - mx)
      sxx += (u[i] - mu) ** 2
    }
    const white = sxy / sxx
    const offset = mx - white * mu
    const error = Math.max(...centres.map((c, i) => Math.abs(c - offset - white * u[i]))) / white
    if (!best || error < best.error) best = { offset, white, firstBlack: first, error }
  }
  return best
}

export function findKeyboard(img: Buffer, info: VideoInfo): Keyboard {
  const { width, height } = info
  const unsupported = () => new UnsupportedVideoError(
    'No piano keyboard found. The video needs a fixed, fully visible keyboard at the bottom with notes falling onto it.',
  )

  // The black-key area is the tallest block of rows that share one valid key pattern.
  type Row = { fit: Fit; runs: Run[] }
  const rows: (Row | null)[] = []
  for (let y = 0; y < height; y++) {
    const runs = darkRuns(img, width, y).filter(([a, b]) => a > 0 && b < width)
    if (runs.length < 7) { rows.push(null); continue }
    const fit = fitPattern(runs.map(([a, b]) => (a + b) / 2))
    rows.push(fit && fit.error < 0.22 && fit.white > 10 ? { fit, runs } : null)
  }
  let best = { from: 0, to: 0 }
  let from = -1
  for (let y = 0; y <= height; y++) {
    const row = rows[y]
    const prev = y > 0 ? rows[y - 1] : null
    const same = row && prev && row.runs.length === prev.runs.length &&
      Math.abs(row.fit.offset - prev.fit.offset) < 3 && row.fit.firstBlack === prev.fit.firstBlack
    if (from >= 0 && !same) {
      if (y - from > best.to - best.from) best = { from, to: y }
      from = -1
    }
    if (row && from < 0) from = y
  }
  if (best.to - best.from < 15 || best.from < height * 0.2) throw unsupported()

  const { fit, runs } = rows[Math.round(best.from + (best.to - best.from) * 0.5)]!
  const { offset, white } = fit

  // Middle C: a full 88-key keyboard starts on A0, otherwise the C nearest the centre.
  const whiteCount = Math.round(width / white)
  const firstWhite = Math.round(-offset / white)
  const full = whiteCount === 52 && ((firstWhite % 7) + 7) % 7 === 5
  let middleC: number
  if (full) middleC = firstWhite + 23
  else {
    const centre = (width / 2 - offset) / white - 0.5
    middleC = Math.round(centre / 7) * 7
  }

  const keys: Key[] = []
  for (let w = Math.floor(-offset / white) - 1; w <= Math.ceil((width - offset) / white); w++) {
    const x0 = offset + w * white
    const visible = Math.min(width, x0 + white) - Math.max(0, x0)
    if (visible < white * 0.5) continue
    const rel = w - middleC
    const oct = Math.floor(rel / 7)
    keys.push({
      midi: 60 + oct * 12 + WHITE_PC[rel - oct * 7],
      black: false,
      x0: Math.max(0, Math.round(x0)),
      x1: Math.min(width, Math.round(x0 + white)),
    })
  }
  runs.forEach(([x0, x1], i) => {
    const b = fit.firstBlack + i
    const oct = Math.floor(b / 5) - middleC / 7
    keys.push({ midi: 60 + oct * 12 + BLACK_PC[b % 5], black: true, x0, x1 })
  })
  keys.sort((a, b) => a.midi - b.midi)
  return { top: best.from, blackBottom: best.to, whiteWidth: white, keys, octaveGuessed: !full }
}
