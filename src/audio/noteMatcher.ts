/**
 * Decides whether expected piano notes were just played, from raw microphone samples.
 *
 * Every block, all 88 keys compete to explain the current spectrum (non-negative matrix
 * factorisation with fixed templates). Overtones are claimed by the key that really
 * sounds, so an octave above or a neighbour gets almost nothing. The caller says which
 * pitches come next; one counts as played when its own share is large enough and has
 * just risen.
 */
export interface MatcherSettings {
  /** Tuning offset of the piano in cents */
  tuning: number
  /** Loudness (dB) the room must exceed, from the setup step */
  floor: number
  /** 0 = normal. Higher needs clearer notes, lower is more forgiving. */
  strictness: number
}

export const DEFAULT_SETTINGS: MatcherSettings = { tuning: 0, floor: -62, strictness: 0 }

/** `strictness` for weak microphones. Anything looser starts accepting octaves that were not played. */
export const HIGH_SENSITIVITY = -2

export interface MatcherEvent {
  type: 'note' | 'other'
  midi?: number
}

const SIZE = 8192
export const HOP = 1024
const LOW = 21
const KEYS = 88
/** Frequency axis: thirds of a semitone from F1 up to about 5.5 kHz */
const FIRST = 29
const PER_SEMITONE = 3
const BINS = 80 * PER_SEMITONE
const ITERATIONS = 14
/** Compresses loudness so quiet partials still count */
const POWER = 0.6

/** Chosen by testing against recordings of a real grand piano at three loudness levels. */
const TUNE = {
  /** Needed share of the strongest key that should not be sounding */
  share: 0.2,
  /** Needed share of the strongest key overall: high notes over a loud bass are faint */
  chord: 0.12,
  /** Needed increase, as a share of the same: first strike / repeated strike */
  rise: 0.15,
  again: 0.08,
  /** Blocks in a row that must agree, and extra ones for low notes */
  need: 4,
  low: 3,
  /** Multiple of the room noise that counts as sound */
  abs: 2.5,
  /** Must be this much stronger than a neighbour / than a key it could be an overtone of */
  side: 1.3,
  octave: 0.8,
  /** Share of new energy that makes an attack, and for how many blocks it stays valid */
  flux: 0.25,
  recent: 10,
}

/** For naming what was played without knowing what to expect. Only used for display. */
const HEAR = {
  /** Blocks to wait after the attack: before that the pitch is blurred and ghosts appear */
  settle: 8,
  /** Needed share of the strongest key, and needed increase as a share of the same */
  share: 0.35,
  rise: 0.25,
  /** Needed share of a sounding key that this one could be an overtone / undertone of */
  overtone: 0.6,
  undertone: 0.4,
  /** A deep note must show its 3rd to 6th partials this strongly, or it is only the thud of a hammer */
  body: 0.15,
  /** Blocks a name stays readable at least */
  stay: 65,
}

export class NoteMatcher {
  readonly settings: MatcherSettings
  /** Loudness of the last block in dB */
  level = -100
  /** How strongly each key sounds, index 0 = A0 */
  readonly activation = new Float32Array(KEYS)

  /** Names of the latest note or chord, whether or not it was expected. Lowest first. */
  heard: number[] = []
  private heardAt = -100
  /** The attack being listened to: when it began, how each key sounded before, what the song check accepted */
  private strike: { at: number; before: Float32Array; accepted: number[] } | null = null
  private lastFlux = -100

  private readonly rate: number
  private readonly ring = new Float32Array(SIZE)
  private readonly re = new Float32Array(SIZE)
  private readonly im = new Float32Array(SIZE)
  private readonly window = new Float32Array(SIZE)
  private readonly spectrum = new Float32Array(BINS)
  /** Steady background per bin: fan, hum, traffic */
  private readonly background = new Float32Array(BINS)
  private readonly model = new Float32Array(BINS)
  private readonly pool: [number, number][] = []
  /** Per key: the bins its harmonics touch, and their weights (sum 1) */
  private readonly templates: { bins: Int16Array; weights: Float32Array }[] = []
  private expected: number[] = []
  private history: Float32Array[] = []
  private streak = new Map<number, number>()
  private hold = new Map<number, number>()
  /** Level a key must climb from after it was accepted */
  private base = new Map<number, number>()
  private hops = 0
  private spectra: Float32Array[] = []
  /** When a hammer last struck anything */
  private attack = -100
  private levels: number[] = []
  private pendingOnset = -1
  private lastHit = -100
  private hits = new Map<number, number>()

  constructor(sampleRate: number, settings: MatcherSettings = DEFAULT_SETTINGS) {
    this.rate = sampleRate
    this.settings = settings
    for (let i = 0; i < SIZE; i++) this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE)
    const hz = sampleRate / SIZE
    for (let j = 0; j < BINS; j++) {
      const f = (d: number) => this.frequency(FIRST + (j + d) / PER_SEMITONE) / hz
      const lo = Math.ceil(f(-0.5))
      const hi = Math.floor(f(0.5))
      // Low bins are narrower than the FFT grid: read the nearest line there.
      this.pool.push(lo <= hi ? [lo, hi] : [Math.round(f(0)), Math.round(f(0))])
    }
    for (let k = 0; k < KEYS; k++) this.templates.push(this.template(LOW + k))
  }

  private frequency(midi: number) {
    return 440 * 2 ** ((midi - 69 + this.settings.tuning / 100) / 12)
  }

  /** The spectrum we expect from one key, on the same axis and through the same window. */
  private template(midi: number) {
    const hz = this.rate / SIZE
    const f0 = this.frequency(midi)
    const line = new Float32Array(SIZE / 2)
    // Strings are stiff: upper partials are slightly sharp, more so for high notes.
    const b = midi < 45 ? 0.0002 : 0.0002 * 2 ** ((midi - 45) / 10)
    for (let h = 1; h <= 14; h++) {
      const at = (f0 * h * Math.sqrt(1 + b * h * h)) / hz
      if (at > SIZE / 2 - 4) break
      // Low strings barely radiate their fundamental.
      const weak = h === 1 && midi < 45 ? 0.35 : 1
      const amp = (weak * 1) / h ** (midi < 48 ? 0.8 : midi < 72 ? 1.2 : 1.8)
      for (let i = Math.max(0, Math.floor(at) - 3); i <= Math.ceil(at) + 3; i++) line[i] += amp * hann(i - at)
    }
    const bins: number[] = []
    const weights: number[] = []
    let sum = 0
    this.pool.forEach(([lo, hi], j) => {
      let m = 0
      for (let i = lo; i <= hi; i++) m = Math.max(m, line[i])
      m = m ** POWER
      if (m > 0.04) { bins.push(j); weights.push(m); sum += m }
    })
    return { bins: Int16Array.from(bins), weights: Float32Array.from(weights, (w) => w / (sum || 1)) }
  }

  setExpected(midi: number[]) { this.expected = midi }

  /** Feed exactly HOP samples. */
  push(block: Float32Array): MatcherEvent[] {
    this.ring.copyWithin(0, HOP)
    this.ring.set(block, SIZE - HOP)
    this.hops++
    let e = 0
    for (let i = 0; i < HOP; i++) e += block[i] * block[i]
    this.level = 10 * Math.log10(e / HOP + 1e-10)
    this.analyse()
    this.decompose()
    this.history.push(this.activation.slice())
    if (this.history.length > 10) this.history.shift()

    this.detectAttack()

    const events: MatcherEvent[] = []
    // Below this, activations are just room noise being explained by some key.
    const quietest = TUNE.abs * 10 ** ((this.settings.floor / 20) * POWER)
    const loudest = Math.max(quietest, ...this.activation)
    let stranger = quietest
    for (let k = 0; k < KEYS; k++) if (!this.belongs(k + LOW)) stranger = Math.max(stranger, this.activation[k])
    // Everything below is measured against this.
    const strongest = Math.max(stranger, (loudest * TUNE.chord) / TUNE.share)
    const loud = Math.max(this.level, ...this.levels) > this.settings.floor
    const strict = 1.25 ** this.settings.strictness
    for (const m of this.expected) {
      const k = m - LOW
      if (k < 0 || k >= KEYS) continue
      const now = this.activation[k]
      if ((this.hold.get(m) ?? 0) > this.hops) { this.base.set(m, now); continue }
      let from = Infinity
      for (const h of this.history) from = Math.min(from, h[k])
      // Right after a hit the old quiet moment must not count as the start of a new rise.
      const base = this.base.get(m)
      if (base !== undefined) {
        const low = Math.min(base, now)
        from = Math.max(from, low)
        this.base.set(m, low)
        if (low < quietest) this.base.delete(m)
      }
      const rise = base === undefined ? TUNE.rise : TUNE.again
      const good = loud && this.hops - this.attack < TUNE.recent && now > TUNE.share * strict * strongest &&
        now - from > rise * strict * strongest && !this.betterExplanation(m)
      const n = good ? (this.streak.get(m) ?? 0) + 1 : 0
      this.streak.set(m, n)
      // While the attack enters the analysis window the pitch is still blurred, longer for low notes.
      if (n >= TUNE.need + (m < 48 ? TUNE.low : 0)) {
        this.streak.set(m, 0)
        this.hold.set(m, this.hops + 8)
        this.lastHit = this.hops
        this.hits.set(m, this.hops)
        events.push({ type: 'note', midi: m })
      }
    }
    this.hear(quietest, events)
    if (this.unexplainedOnset()) events.push({ type: 'other' })
    return events
  }

  /** Keeps `heard` up to date: names a whole note or chord once its attack has settled. */
  private hear(quietest: number, events: MatcherEvent[]) {
    const a = this.activation
    // Quiet noise fluctuates too: something must really be sounding.
    if (this.attack === this.hops && a.some((v) => v > quietest)) {
      if (this.lastFlux < this.hops - 2) {
        if (this.strike) this.nameStrike(this.strike, quietest)
        const before = new Float32Array(KEYS).fill(Infinity)
        for (const h of this.history) for (let k = 0; k < KEYS; k++) before[k] = Math.min(before[k], h[k])
        this.strike = { at: this.hops, before, accepted: [] }
      }
      this.lastFlux = this.hops
    }
    const accepted = events.flatMap((e) => (e.midi === undefined ? [] : [e.midi]))
    if (accepted.length) {
      // Already certain, so no need to wait. The rest of the chord follows.
      if (this.strike) this.strike.accepted.push(...accepted)
      const soFar = this.strike?.accepted ?? [...this.heard, ...accepted]
      this.show(soFar)
    }
    if (this.strike && this.hops - this.strike.at >= HEAR.settle) {
      this.nameStrike(this.strike, quietest)
      this.strike = null
    }
    if (this.hops - this.heardAt > HEAR.stay && this.heard.every((m) => a[m - LOW] < quietest)) this.heard = []
  }

  private show(midi: number[]) {
    this.heard = [...new Set(midi)].sort((x, y) => x - y)
    this.heardAt = this.hops
  }

  /** Strongest first, each key must be more than a side effect of those already named. */
  private nameStrike(strike: { before: Float32Array; accepted: number[] }, quietest: number) {
    const a = this.activation
    const gain = a.map((v, k) => v - strike.before[k])
    const order = [...a.keys()].filter((k) => a[k] > quietest && gain[k] > 0).sort((x, y) => gain[y] - gain[x])
    const top = order.length ? gain[order[0]] : 0
    const named: number[] = []
    for (const k of order) {
      if (a[k] < HEAR.share * top || gain[k] < HEAR.rise * top) continue
      const ghost = named.some((n) => Math.abs(n - k) === 1 ||
        ([12, 19, 24, 28].includes(k - n) && a[k] < HEAR.overtone * a[n]) ||
        ([12, 19, 24, 28].includes(n - k) && a[k] < HEAR.undertone * a[n]))
      if (!ghost && (k + LOW >= 52 || this.hasBody(k + LOW))) named.push(k)
    }
    const all = [...strike.accepted, ...named.map((k) => k + LOW)]
    if (all.length) this.show(all)
  }

  private hasBody(midi: number) {
    const top = this.spectrum.reduce((m, v) => Math.max(m, v), 0)
    return [19, 24, 28, 31].filter((d) => {
      const j = Math.round((midi + d - FIRST) * PER_SEMITONE)
      return Math.max(this.spectrum[j - 1], this.spectrum[j], this.spectrum[j + 1]) > HEAR.body * top
    }).length >= 3
  }

  /** Expected, or part of what was just recognised: no evidence against another note. */
  private belongs(midi: number) {
    return this.expected.includes(midi) || this.hops - (this.hits.get(midi) ?? -100) < 45
  }

  /** New energy appearing across the spectrum, compared with three blocks ago. */
  private detectAttack() {
    this.spectra.push(this.spectrum.slice())
    if (this.spectra.length <= 3) return
    const old = this.spectra.shift()!
    let gained = 0
    let total = 0
    for (let j = 0; j < BINS; j++) {
      gained += Math.max(0, this.spectrum[j] - old[j])
      total += this.spectrum[j]
    }
    if (gained > TUNE.flux * total) this.attack = this.hops
  }

  /** How far the sounding note is from its ideal pitch, in cents. Call right after a hit. */
  measureCents(midi: number): number | null {
    const hz = this.rate / SIZE
    const at = (440 * 2 ** ((midi - 69) / 12)) / hz
    const db = (i: number) => Math.log(this.re[i] ** 2 + this.im[i] ** 2 + 1e-20)
    let k = Math.round(at)
    for (let i = Math.floor(at * 0.965); i <= Math.ceil(at * 1.035); i++) if (db(i) > db(k)) k = i
    const d = db(k - 1) - 2 * db(k) + db(k + 1)
    if (d >= 0) return null
    const cents = 1200 * Math.log2((k + (0.5 * (db(k - 1) - db(k + 1))) / d) / at)
    return Math.abs(cents) < 60 ? cents : null
  }

  /** Is a key next door, or one whose overtone this could be, the more likely culprit? */
  private betterExplanation(midi: number): boolean {
    const own = this.activation[midi - LOW]
    const struck = (m: number) => {
      const k = m - LOW
      if (k < 0 || k >= KEYS || this.belongs(m)) return 0
      let from = Infinity
      for (const h of this.history) from = Math.min(from, h[k])
      const now = this.activation[k]
      // Itself only an overtone of a note that is meant to sound.
      for (const d of [12, 19, 24, 28]) if (this.belongs(m - d) && (this.activation[k - d] ?? 0) > now) return 0
      // A note that was already ringing is no explanation for a new attack.
      return now - from > now * 0.3 ? now : 0
    }
    return own < TUNE.side * Math.max(struck(midi - 1), struck(midi + 1)) ||
      own < TUNE.octave * Math.max(struck(midi - 12), struck(midi - 19), struck(midi - 24))
  }

  /** A clear attack that no expected note accounts for. Deliberately cautious. */
  private unexplainedOnset(): boolean {
    this.levels.push(this.level)
    if (this.levels.length > 6) this.levels.shift()
    const jump = this.level - Math.min(...this.levels)
    if (this.pendingOnset < 0 && jump > 12 && this.level > this.settings.floor + 12) this.pendingOnset = this.hops
    if (this.pendingOnset < 0 || this.hops - this.pendingOnset < 16) return false
    const explained = this.lastHit >= this.pendingOnset - 4
    this.pendingOnset = -1
    this.levels = []
    return !explained && this.expected.length > 0
  }

  private analyse() {
    const { re, im } = this
    for (let i = 0; i < SIZE; i++) { re[i] = this.ring[i] * this.window[i]; im[i] = 0 }
    fft(re, im)
    this.pool.forEach(([lo, hi], j) => {
      let m = 0
      for (let i = lo; i <= hi; i++) m = Math.max(m, re[i] * re[i] + im[i] * im[i])
      this.spectrum[j] = m
    })
    const { spectrum: x, background: bg } = this
    for (let j = 0; j < BINS; j++) {
      const v = ((Math.sqrt(x[j]) * 4) / SIZE) ** POWER
      bg[j] = this.hops < 8 || v < bg[j] ? bg[j] + (v - bg[j]) * 0.2 : bg[j] * 1.003 + 1e-6
      x[j] = Math.max(0, v - 1.5 * bg[j])
    }
  }

  /** Multiplicative updates for the Kullback-Leibler distance, templates fixed. */
  private decompose() {
    const { activation: a, spectrum: x, model: y, templates } = this
    let total = 0
    for (let j = 0; j < BINS; j++) total += x[j]
    a.fill(total / KEYS + 1e-9)
    for (let it = 0; it < ITERATIONS; it++) {
      y.fill(1e-7)
      for (let k = 0; k < KEYS; k++) {
        const { bins, weights } = templates[k]
        for (let i = 0; i < bins.length; i++) y[bins[i]] += a[k] * weights[i]
      }
      for (let k = 0; k < KEYS; k++) {
        const { bins, weights } = templates[k]
        let g = 0
        for (let i = 0; i < bins.length; i++) g += (weights[i] * x[bins[i]]) / y[bins[i]]
        a[k] *= g
      }
    }
  }
}

/** Shape of a pure tone seen through the Hann window, `d` bins off centre. */
function hann(d: number) {
  if (Math.abs(d) < 1e-6) return 1
  if (Math.abs(Math.abs(d) - 1) < 1e-6) return 0.5
  return Math.abs(Math.sin(Math.PI * d) / (Math.PI * d * (1 - d * d)))
}

let cos: Float32Array
let sin: Float32Array

/** In-place radix-2 FFT. */
function fft(re: Float32Array, im: Float32Array) {
  const n = re.length
  if (cos?.length !== n / 2) {
    cos = Float32Array.from({ length: n / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / n))
    sin = Float32Array.from({ length: n / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / n))
  }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const a = re[i]; re[i] = re[j]; re[j] = a
      const b = im[i]; im[i] = im[j]; im[j] = b
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1
    const step = n / len
    for (let i = 0; i < n; i += len) for (let k = 0; k < half; k++) {
      const c = cos[k * step]
      const s = sin[k * step]
      const x = re[i + k + half] * c - im[i + k + half] * s
      const y = re[i + k + half] * s + im[i + k + half] * c
      re[i + k + half] = re[i + k] - x
      im[i + k + half] = im[i + k] - y
      re[i + k] += x
      im[i + k] += y
    }
  }
}
