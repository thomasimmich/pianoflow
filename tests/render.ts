import { spawn } from 'node:child_process'
import { isBlack } from '../shared/song.ts'

export interface TruthNote { midi: number; start: number; duration: number; hand: 'left' | 'right' }

export interface Style {
  width: number
  height: number
  fps: number
  /** Lowest and highest visible white key */
  low: number
  high: number
  speed: number
  left: [number, number, number]
  right: [number, number, number]
  /** 'small': blurred two-letter names on black keys, white letters filling short white-key bars */
  letters: boolean | 'small'
  glow: boolean
  /** Seconds of blank white title card */
  intro: number
}

const BLACK_OFFSET: Record<number, number> = { 1: 0.92, 3: 2.08, 6: 3.87, 8: 5, 10: 6.13 }
const WHITE_INDEX: Record<number, number> = { 0: 0, 2: 1, 4: 2, 5: 3, 7: 4, 9: 5, 11: 6 }

/** Draws a Synthesia-like clip of known notes and encodes it with ordinary lossy H.264. */
export async function renderClip(file: string, notes: TruthNote[], s: Style): Promise<void> {
  const unit = (m: number) => Math.floor(m / 12) * 7 + (isBlack(m) ? BLACK_OFFSET[m % 12] : WHITE_INDEX[m % 12])
  const first = unit(s.low)
  const ww = s.width / (unit(s.high) - first + 1)
  const bw = ww * 0.6
  const range = (m: number): [number, number] => {
    const x = (unit(m) - first) * ww
    return isBlack(m) ? [Math.round(x - bw / 2), Math.round(x + bw / 2)] : [Math.round(x), Math.round(x + ww)]
  }
  const keyTop = Math.round(s.height * 0.69)
  const blackBottom = Math.round(s.height * 0.88)
  const px = s.speed * (s.width / 1280)
  // Synthesia leaves a 2-3 px gap at 720p and scales it with the picture
  const gap = (1.3 * s.width) / 1280

  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${s.width}x${s.height}`,
    '-r', String(s.fps), '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', file])
  const done = new Promise<void>((res, rej) => ff.on('close', (c) => (c ? rej(new Error(`ffmpeg ${c}`)) : res())))

  const img = Buffer.alloc(s.width * s.height * 3)
  const rect = (x0: number, y0: number, x1: number, y1: number, c: number[], clipBottom = s.height) => {
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(clipBottom, Math.round(y1)); y++)
      for (let x = Math.max(0, x0); x < Math.min(s.width, x1); x++) {
        const i = (y * s.width + x) * 3
        img[i] = c[0]; img[i + 1] = c[1]; img[i + 2] = c[2]
      }
  }
  const shade = (n: TruthNote) => s[n.hand].map((v) => (isBlack(n.midi) ? v * 0.6 : v))
  const keys = Array.from({ length: s.high - s.low + 1 }, (_, i) => s.low + i)
  const end = Math.max(...notes.map((n) => n.start + n.duration)) + 1

  for (let f = 0; f < end * s.fps; f++) {
    const t = f / s.fps
    if (t < s.intro) img.fill(250)
    else {
      img.fill(24)
      for (const m of keys) if (m % 12 === 0) rect(range(m)[0], 0, range(m)[0] + 1, keyTop, [75, 75, 75])
      for (const black of [false, true]) for (const n of notes) {
        if (isBlack(n.midi) !== black) continue
        const [x0, x1] = range(n.midi)
        const bottom = keyTop - (n.start - t) * px - gap
        const top = keyTop - (n.start + n.duration - t) * px + gap
        if (bottom < 0 || top > keyTop) continue
        rect(x0 + 1, top, x1 - 1, bottom, shade(n), keyTop)
        if (s.letters === 'small') {
          const c = shade(n)
          // Rounded corners with a dark rim, as in recent Synthesia versions
          const radius = Math.min(8, Math.floor((bottom - top) / 3))
          if (!black) for (let r = 0; r < radius; r++) {
            const cut = Math.round(radius - Math.sqrt(radius ** 2 - (radius - r - 0.5) ** 2))
            for (const y of [top + r, bottom - r - 1]) for (const [from, to] of [[x0, x0 + 1 + cut], [x1 - 1 - cut, x1]]) {
              rect(from, y, to, y + 1, [24, 24, 24], keyTop)
              rect(from === x0 ? to : from - 1, y, from === x0 ? to + 1 : from, y + 1, c.map((v) => v * 0.4), keyTop)
            }
          }
          if (black) {
            rect(x0 + 3, bottom - 19, x1 - 3, bottom - 5, c.map((v) => v * 0.4), keyTop)
            for (let x = x0 + 6; x < x1 - 6; x += 4) rect(x, bottom - 16, x + 2, bottom - 8, c.map((v) => v * 0.35 + 125), keyTop)
          } else {
            // On long bars the letter stands a little above the lower edge.
            const base = bottom - (bottom - top > 50 ? 7 : 0)
            const high = Math.min(bottom - top, 34)
            const inset = Math.round((x1 - x0) * 0.26)
            rect(x0 + inset, base - high, x1 - inset, base, c.map((v) => v * 0.4), keyTop)
            // Long bars show the letter as strokes with their outline, short ones as a solid block.
            const strokes = base < bottom ? 8 : 1
            for (let x = x0 + inset + 2; x < x1 - inset - 2; x += strokes)
              rect(x, base - high + 2, Math.min(x + Math.ceil(strokes / 2), x1 - inset - 2), base - 2, [255, 255, 255], keyTop)
          }
        } else if (s.letters && bottom - top > 14) {
          const inset = Math.round((x1 - x0) * (black ? 0.04 : 0.25))
          rect(x0 + inset, bottom - 14, x1 - inset, bottom - 4, [0, 0, 0], keyTop)
          for (let x = x0 + inset + 2; x < x1 - inset - 2; x += 4) rect(x, bottom - 12, x + 2, bottom - 6, [255, 255, 255], keyTop)
        }
      }
      const active = notes.filter((n) => n.start <= t && t < n.start + n.duration)
      if (s.glow) for (const n of active) {
        const [x0, x1] = range(n.midi)
        rect(x0 - 8, keyTop - 22 + (f % 5) * 2, x1 + 8, keyTop, [255, 255, 255])
      }
      const lit = new Map(active.map((n) => [n.midi, shade(n)]))
      for (const m of keys) if (!isBlack(m)) {
        const [x0, x1] = range(m)
        rect(x0, keyTop, x1, s.height, lit.get(m) ?? [245, 245, 240])
        rect(x1 - 1, keyTop, x1, s.height, [60, 60, 60])
      }
      for (const m of keys) if (isBlack(m)) {
        const [x0, x1] = range(m)
        rect(x0, keyTop, x1, blackBottom, lit.get(m) ?? [12, 12, 12])
      }
    }
    if (!ff.stdin.write(Buffer.from(img))) await new Promise((r) => ff.stdin.once('drain', r))
  }
  ff.stdin.end()
  await done
}
