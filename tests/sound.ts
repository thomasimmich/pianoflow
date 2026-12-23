export const RATE = 44100

/** A plain piano-like tone: decaying, slightly inharmonic partials plus a hammer knock. */
export function sound(strikes: [midi: number, at: number][], seconds: number, detune = 0) {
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
