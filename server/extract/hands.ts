import type { Hand } from '../../shared/song.ts'

export type RGB = [number, number, number]

export function hue([r, g, b]: RGB): number {
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  if (!d) return 0
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return h * 60
}

export const hueDistance = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

function meanHue(hues: number[]): number {
  let x = 0
  let y = 0
  for (const h of hues) {
    x += Math.cos((h * Math.PI) / 180)
    y += Math.sin((h * Math.PI) / 180)
  }
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

/**
 * Splits notes into hands by hue. Black keys use a darker shade of the same hue,
 * so brightness is ignored. With a single colour we can only split at middle C.
 */
export function assignHands(notes: { midi: number; colour: RGB }[]): Hand[] {
  const byPitch = () => notes.map((n): Hand => (n.midi < 60 ? 'left' : 'right'))
  if (notes.length < 2) return byPitch()
  const hues = notes.map((n) => hue(n.colour))

  // Seed 2-means with the most distant pair (first note's farthest, then its farthest).
  const farthest = (from: number) => hues.reduce((a, b) => (hueDistance(b, from) > hueDistance(a, from) ? b : a))
  let a = farthest(hues[0])
  let b = farthest(a)
  let inA: boolean[] = []
  for (let i = 0; i < 12; i++) {
    inA = hues.map((h) => hueDistance(h, a) <= hueDistance(h, b))
    const ha = hues.filter((_, k) => inA[k])
    const hb = hues.filter((_, k) => !inA[k])
    if (!ha.length || !hb.length) return byPitch()
    a = meanHue(ha)
    b = meanHue(hb)
  }
  if (hueDistance(a, b) < 30) return byPitch()

  const mean = (want: boolean) => {
    const m = notes.filter((_, k) => inA[k] === want).map((n) => n.midi)
    return m.reduce((s, x) => s + x, 0) / m.length
  }
  const aIsLeft = mean(true) < mean(false)
  return inA.map((x) => (x === aIsLeft ? 'left' : 'right'))
}
