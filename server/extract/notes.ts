import type { Note } from '../../shared/song.ts'
import { readFrames, type VideoInfo } from './frames.ts'
import { assignHands, type RGB } from './hands.ts'
import { UnsupportedVideoError, type Key, type Keyboard } from './keyboard.ts'

const FPS = 30
/** A bar pixel is colourful, or bright white where a note letter is printed on it. */
const MIN_CHROMA = 38
const MIN_WHITE = 170
/** Small letters on black keys blur into the bar: paler than any bar colour, but not white. */
const MIN_PALE = 110
/** Longest dark stretch, in rows, that can be a letter's outline without any white in it. */
const MAX_OUTLINE = 8
const MIN_BG_DIFF = 45

export interface Extraction {
  /** Times are video times in seconds */
  notes: Note[]
  /** Falling speed in pixels per second, at the normalised width */
  speed: number
  /** Seconds between a bar touching the key area and its key lighting up (usually negative) */
  shift: number
  confidence: number
}

interface Column {
  key: Key
  xs: number[]
  /** Indices into xs: before `left` / from `right` the pixel is clear of the upper / lower white neighbour */
  left: number
  right: number
  leftOf: number
  rightOf: number
}

/**
 * Pixels to look at for each key. White bars are partly hidden by black ones, so
 * only their exclusive middle is used. Black columns also know their white neighbours.
 */
function buildColumns(kb: Keyboard): Column[] {
  const at = new Map(kb.keys.map((k, i) => [k.midi, i]))
  return kb.keys.map((key) => {
    let { x0, x1 } = key
    // On narrow keyboards only a few pixels of a black key are clear of its neighbour.
    const inset = key.black ? (x1 - x0 < 20 ? 1 : 3) : 2
    x0 += inset
    x1 -= inset
    if (!key.black) {
      const below = kb.keys[at.get(key.midi - 1) ?? -1]
      const above = kb.keys[at.get(key.midi + 1) ?? -1]
      if (below?.black) x0 = Math.max(x0, below.x1 + 2)
      if (above?.black) x1 = Math.min(x1, above.x0 - 2)
    }
    const xs: number[] = []
    for (let x = x0; x < x1; x++) xs.push(x)
    let left = Math.floor(xs.length / 3)
    let right = xs.length - left
    const edge = kb.keys[at.get(key.midi + 1) ?? -1]?.x0
    if (key.black && edge) {
      left = Math.min(left, Math.max(2, edge - 1 - x0))
      right = Math.max(right, Math.min(xs.length - 2, edge + 2 - x0))
    }
    return {
      key, xs, left, right,
      leftOf: key.black ? at.get(key.midi - 1) ?? -1 : -1,
      rightOf: key.black ? at.get(key.midi + 1) ?? -1 : -1,
    }
  })
}

/** What the camera saw in one horizontal band, for every frame. */
interface Band {
  frames: number
  rows: number
  cols: number
  /** Filled share 0..255, [frame][row][key] */
  fill: Uint8Array
  /** Mean bar colour, same layout x3, zero when not coloured */
  rgb: Uint8Array
  /** Mean colourfulness 0..255, [frame][row][key]; dips where two bars meet */
  chroma: Uint8Array
  /** Share of white (letter) pixels 0..255, [frame][row][key] */
  white: Uint8Array
  /** Per frame and key: is the piano key itself lit */
  lit: Uint8Array
}

async function readBand(
  file: string, info: VideoInfo, kb: Keyboard, background: Buffer, cols: Column[],
  bandTop: number, rows: number, onProgress: (p: number) => void,
): Promise<Band> {
  const nk = cols.length
  const w = info.width
  const est = Math.ceil(info.duration * FPS) + 60
  const band: Band = {
    frames: 0, rows, cols: nk,
    fill: new Uint8Array(est * rows * nk),
    rgb: new Uint8Array(est * rows * nk * 3),
    chroma: new Uint8Array(est * rows * nk),
    white: new Uint8Array(est * rows * nk),
    lit: new Uint8Array(est * nk),
  }
  const keyRow = Math.round(kb.top + (kb.blackBottom - kb.top) * 0.6)
  const cropRows = keyRow + 1 - bandTop
  const mean = new Float32Array(nk * 3)

  await readFrames(file, { info, fps: FPS, top: bandTop, rows: cropRows }, (f, i) => {
    if (i >= est) return
    if (i % 60 === 0) onProgress(Math.min(1, i / (info.duration * FPS)))
    band.frames = i + 1

    // Is the keyboard on screen? Title cards and outros must not count as notes.
    const kr = (keyRow - bandTop) * w * 3
    const bkr = keyRow * w * 3
    let ok = 0
    for (let k = 0; k < nk; k++) {
      const xs = cols[k].xs
      const x = xs[xs.length >> 1] * 3
      const r = f[kr + x], g = f[kr + x + 1], b = f[kr + x + 2]
      const r0 = background[bkr + x], g0 = background[bkr + x + 1], b0 = background[bkr + x + 2]
      const diff = Math.max(Math.abs(r - r0), Math.abs(g - g0), Math.abs(b - b0))
      const chroma = Math.max(r, g, b) - Math.min(r, g, b)
      const chroma0 = Math.max(r0, g0, b0) - Math.min(r0, g0, b0)
      // A key pressed most of the time looks lit even in the background picture.
      if (chroma > MIN_CHROMA && (chroma - chroma0 > 30 || chroma0 > MIN_CHROMA)) band.lit[i * nk + k] = 1
      if (diff < 60) ok++
    }
    if (ok < nk * 0.6) { band.lit.fill(0, i * nk, (i + 1) * nk); return }

    for (let y = 0; y < rows; y++) {
      const row = y * w * 3
      const bg = (bandTop + y) * w * 3
      const base = (i * rows + y) * nk
      let filledKeys = 0
      for (let k = 0; k < nk; k++) {
        const { xs, left, right } = cols[k]
        let n = 0
        let coloured = 0
        let sr = 0, sg = 0, sb = 0
        let letter = 0
        let pale = 0
        let vivid = 0
        let under = 0
        let over = 0
        for (let j = 0; j < xs.length; j++) {
          const x = xs[j] * 3
          const r = f[row + x], g = f[row + x + 1], b = f[row + x + 2]
          const max = Math.max(r, g, b)
          const min = Math.min(r, g, b)
          const diff = Math.max(Math.abs(r - background[bg + x]), Math.abs(g - background[bg + x + 1]), Math.abs(b - background[bg + x + 2]))
          vivid += max - min
          if (min > MIN_PALE) pale++
          if (diff < MIN_BG_DIFF) continue
          if (max - min > MIN_CHROMA) { coloured++; sr += r; sg += g; sb += b } else if (min < MIN_WHITE) continue
          else letter++
          n++
          if (j < left) under++
          else if (j >= right) over++
        }
        let fill = n / xs.length
        // A black key's column must be covered edge to edge: white neighbours reach under part of it.
        if (cols[k].key.black) fill = Math.min(fill, under / left, over / (xs.length - right))
        band.chroma[base + k] = vivid / xs.length
        // Pale from edge to edge is a pastel bar, not letters.
        if (cols[k].key.black && pale < xs.length * 0.8) letter = Math.max(letter, pale)
        band.white[base + k] = Math.round((letter / xs.length) * 255)
        mean[k * 3] = coloured ? sr / coloured : 0
        mean[k * 3 + 1] = coloured ? sg / coloured : 0
        mean[k * 3 + 2] = coloured ? sb / coloured : 0
        band.fill[base + k] = Math.min(255, Math.round(fill * 255))
        if (fill > 0.4) filledKeys++
      }
      // A banner or flash across the picture, not music.
      if (filledKeys > nk * 0.4) { band.fill.fill(0, base, base + nk); continue }
      for (let k = 0; k < nk; k++) {
        const c = cols[k]
        if (c.key.black && band.fill[base + k] > 0) {
          // Same colour on both white neighbours: two white bars side by side, nothing on top.
          const same = (o: number) => o >= 0 && band.fill[base + o] > 100 &&
            Math.abs(mean[k * 3] - mean[o * 3]) + Math.abs(mean[k * 3 + 1] - mean[o * 3 + 1]) + Math.abs(mean[k * 3 + 2] - mean[o * 3 + 2]) < 40
          if (same(c.leftOf) && same(c.rightOf)) { band.fill[base + k] = 0; continue }
        }
        for (let q = 0; q < 3; q++) band.rgb[(base + k) * 3 + q] = mean[k * 3 + q]
      }
    }
  })
  return band
}

/** Mean mismatch when frame i, moved down by s rows, is compared with frame i + lag. */
function shiftCost(b: Band, from: number, to: number, lag: number, s: number): number {
  let cost = 0
  let n = 0
  const stride = b.rows * b.cols
  for (let i = from; i + lag < to; i += 2) {
    const p = i * stride
    const q = (i + lag) * stride + s * b.cols
    const len = (b.rows - s) * b.cols
    for (let j = 0; j < len; j++) cost += Math.abs(b.fill[p + j] - b.fill[q + j])
    n += len
  }
  return n ? cost / n : Infinity
}

/** Falling speed in rows per frame within a frame range, or null when nothing moves. */
function measureSpeed(b: Band, from: number, to: number, near?: number): number | null {
  const search = (lag: number, lo: number, hi: number): number | null => {
    const costs: number[] = []
    for (let s = lo; s <= hi; s++) costs.push(shiftCost(b, from, to, lag, s))
    let m = 0
    for (let k = 1; k < costs.length; k++) if (costs[k] < costs[m]) m = k
    const worst = Math.max(...costs)
    if (!(worst > 0.5) || costs[m] > worst * 0.7) return null
    let s = lo + m
    if (m > 0 && m < costs.length - 1) {
      const [l, c, r] = [costs[m - 1], costs[m], costs[m + 1]]
      // The mismatch grows linearly on both sides, so fit a V rather than a parabola.
      const slope = Math.max(l, r) - c
      if (slope > 0) s += (l - r) / (2 * slope)
    }
    return s / lag
  }
  const maxShift = Math.floor(b.rows * 0.6)
  let v = near ?? search(3, 1, maxShift)
  if (!v) return null
  for (let lag = 6; lag * v <= maxShift; lag *= 2) {
    const c = lag * v
    const next = search(lag, Math.max(0, Math.floor(c * 0.8) - 2), Math.min(maxShift, Math.ceil(c * 1.2) + 2))
    if (!next) break
    v = next
  }
  return v
}

export async function extractNotes(
  file: string, info: VideoInfo, kb: Keyboard, background: Buffer,
  onProgress: (p: number) => void = () => {},
): Promise<Extraction> {
  // Watch a band well above the keys, clear of the glow and sparks at the key line.
  const rows = Math.min(100, Math.floor(kb.top * 0.25))
  const bandTop = Math.round(kb.top * 0.84) - rows
  const cols = buildColumns(kb)
  const nk = cols.length
  const band = await readBand(file, info, kb, background, cols, bandTop, rows, onProgress)

  const v = measureSpeed(band, 0, band.frames)
  if (!v) throw new UnsupportedVideoError('A keyboard was found, but no notes falling onto it.')

  // Total distance scrolled by each frame. Follows real tempo changes and pauses.
  const win = FPS * 4
  const speeds: number[] = []
  for (let i = 0; i < band.frames; i += win) {
    const local = measureSpeed(band, i, Math.min(band.frames, i + win), v)
    speeds.push(local && Math.abs(local / v - 1) > 0.03 && Math.abs(local / v - 1) < 0.25 ? local : v)
  }
  const scrolled = new Float64Array(band.frames + 1)
  for (let i = 0; i < band.frames; i++) scrolled[i + 1] = scrolled[i] + speeds[Math.floor(i / win)]

  // Unroll the scrolling picture into one long strip. Each bar is seen in many frames,
  // so averaging removes noise and keeps the thin gaps between repeated notes.
  const firstRow = kb.top - bandTop - rows
  const len = Math.ceil(scrolled[band.frames] + kb.top) + 2
  const sum = new Float32Array(len * nk)
  const seen = new Float32Array(len)
  const letters = new Float32Array(len * nk)
  const chroma = new Float32Array(len * nk)
  const col = new Float32Array(len * nk * 3)
  const colN = new Float32Array(len * nk)
  for (let i = 0; i < band.frames; i++) {
    for (let y = 0; y < rows; y++) {
      const pos = Math.round(scrolled[i] + firstRow + (rows - y))
      seen[pos]++
      const base = (i * rows + y) * nk
      for (let k = 0; k < nk; k++) {
        const o = pos * nk + k
        letters[o] += band.white[base + k] / 255
        chroma[o] += band.chroma[base + k]
        const fill = band.fill[base + k]
        if (!fill) continue
        sum[o] += fill / 255
        const c = (base + k) * 3
        if (band.rgb[c] + band.rgb[c + 1] + band.rgb[c + 2] > 0) {
          colN[o]++
          for (let q = 0; q < 3; q++) col[o * 3 + q] += band.rgb[c + q]
        }
      }
    }
  }

  const frameAt = (pos: number) => {
    let lo = 0
    let hi = band.frames
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (scrolled[mid] < pos) lo = mid + 1
      else hi = mid
    }
    if (lo === 0) return 0
    const step = scrolled[lo] - scrolled[lo - 1]
    // Past the last frame, continue at the last known speed.
    return pos > scrolled[band.frames] ? band.frames + (pos - scrolled[band.frames]) / v : lo - 1 + (pos - scrolled[lo - 1]) / step
  }

  interface Raw { k: number; start: number; end: number; colour: RGB }
  const raw: Raw[] = []
  const minLen = Math.max(4, v * 1.2)
  const maxLabel = kb.whiteWidth * 0.7
  const filledAt = new Uint8Array(len + 1)
  for (let k = 0; k < nk; k++) {
    for (let p = 0; p < len; p++) filledAt[p] = seen[p] > 0 && sum[p * nk + k] / seen[p] > 0.3 ? 1 : 0
    // A label nearly as wide as its bar looks like a hole. Unlike a real gap between two notes,
    // it contains white, or is the thin dark outline directly touching the white letters.
    const whiteAt = (p: number) => (p >= 0 && p < len && seen[p] ? letters[p * nk + k] / seen[p] : 0)
    for (let p = 1; p < len; p++) {
      if (filledAt[p] || !filledAt[p - 1]) continue
      let e = p
      while (e < len && !filledAt[e] && e - p <= maxLabel) e++
      let white = 0
      // On very short bars the letters reach the edge, so white beside a longer hole proves nothing.
      const reach = e - p > MAX_OUTLINE ? -3 : 3
      for (let q = p - reach; q < e + reach; q++) white = Math.max(white, whiteAt(q))
      if (filledAt[e] && white > 0.08) filledAt.fill(1, p, e)
    }
    // In small or blurry videos the gap between repeated notes is only a dip in colour.
    const chromaAt = (p: number) => (p >= 0 && p < len && seen[p] ? chroma[p * nk + k] / seen[p] : 0)
    const around = (from: number) => [0, 1, 2, 3, 4].map((d) => chromaAt(from + d)).sort((a, b) => a - b)[2]
    const dips: number[] = []
    for (let p = 8; p < len - 8; p++) {
      const c = chromaAt(p)
      if (!filledAt[p] || c > chromaAt(p - 1) || c >= chromaAt(p + 1)) continue
      if (c > 0.72 * Math.min(around(p - 7), around(p + 3))) continue
      let clear = true
      for (let d = -4; d <= 4; d++) if (whiteAt(p + d) > 0.04 || !filledAt[p + d]) clear = false
      if (clear) dips.push(p)
    }
    for (const p of dips) filledAt[p] = 0
    let s = -1
    for (let p = 0; p <= len; p++) {
      if (filledAt[p] && s < 0) s = p
      if (!filledAt[p] && s >= 0) {
        if (p - s >= minLen) {
          let n = 0
          let filled = 0
          const c: RGB = [0, 0, 0]
          for (let q = s; q < p; q++) {
            const o = q * nk + k
            n += colN[o]
            filled += seen[q]
            for (let z = 0; z < 3; z++) c[z] += col[o * 3 + z]
          }
          // White or grey shapes (text, logos) are not notes.
          if (n > filled * 0.35) raw.push({ k, start: frameAt(s) / FPS, end: frameAt(p) / FPS, colour: [c[0] / n, c[1] / n, c[2] / n] })
        }
        s = -1
      }
    }
  }
  // A sharp lying between two sounding white notes may just be those two bars seen side by
  // side. A real one has a darker shade; one as short as a printed letter is the letters.
  const light = (r: Raw) => Math.max(...r.colour)
  /** Darkest shade of the notes that keep key k sounding from a to b, or null. Repeats count as one: the seam may run across them. */
  const over = (k: number, a: number, b: number) => {
    const notes = raw.filter((r) => r.k === k && r.start < b && r.end > a).sort((x, y) => x.start - y.start)
    let until = a
    for (const n of notes) {
      if (n.start > until + 0.02) return null
      until = Math.max(until, n.end)
    }
    return notes.length && until >= b - 0.02 ? Math.min(...notes.map(light)) : null
  }
  const labelTime = maxLabel / (v * FPS)
  for (let i = raw.length - 1; i >= 0; i--) {
    const r = raw[i]
    if (!cols[r.k].key.black) continue
    // Starts and ends together with the white note next to it, in the same shade: its edge.
    const twin = raw.some((o) => (o.k === cols[r.k].leftOf || o.k === cols[r.k].rightOf) &&
      Math.abs(o.start - r.start) < 0.08 && Math.abs(o.end - r.end) < 0.08 && light(r) > 0.8 * light(o))
    if (twin) { raw.splice(i, 1); continue }
    const lower = over(cols[r.k].leftOf, r.start, r.end)
    const upper = over(cols[r.k].rightOf, r.start, r.end)
    if (!lower || !upper) continue
    if (r.end - r.start < labelTime || light(r) > 0.8 * Math.min(lower, upper)) raw.splice(i, 1)
  }
  if (raw.length < 4) throw new UnsupportedVideoError('A keyboard was found, but no notes falling onto it.')

  // The piano keys light up as notes land: use that to correct the timing and to rate the result.
  const lags: number[] = []
  for (const r of raw) {
    const at = Math.round(r.start * FPS)
    let bestLag = NaN
    for (let d = -8; d <= 8; d++) {
      const i = at + d
      if (i < 1 || i >= band.frames) continue
      if (band.lit[i * nk + r.k] && !band.lit[(i - 1) * nk + r.k] && !(Math.abs(d) >= Math.abs(bestLag))) bestLag = d
    }
    if (!Number.isNaN(bestLag)) lags.push(at + bestLag - 0.5 - r.start * FPS)
  }
  lags.sort((a, b) => a - b)
  const shift = lags.length > raw.length * 0.3 ? lags[lags.length >> 1] / FPS : 0

  raw.sort((a, b) => a.start - b.start || a.k - b.k)
  const hands = assignHands(raw.map((r) => ({ midi: cols[r.k].key.midi, colour: r.colour })))
  const notes = raw.map((r, id): Note => ({
    id, midi: cols[r.k].key.midi, hand: hands[id],
    start: round(r.start + shift), duration: round(r.end - r.start),
  }))

  let confirmed = 0
  for (const r of raw) {
    const a = Math.max(0, Math.round((r.start + shift) * FPS))
    const b = Math.min(band.frames, Math.max(a + 2, Math.round((r.end + shift) * FPS)))
    let on = 0
    for (let i = a; i < b; i++) on += band.lit[i * nk + r.k]
    if (on >= (b - a) * 0.5) confirmed++
  }
  return { notes, speed: v * FPS, shift, confidence: round(confirmed / raw.length) }
}

const round = (x: number) => Math.round(x * 1000) / 1000
