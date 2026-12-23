import type { Hand, Note } from '../../shared/song.ts'

export type Mode = 'listen' | 'wait' | 'play'
export type Hands = Hand | 'both'
export type Result = 'hit' | 'miss'

/** Seconds of empty run-up before the first note */
export const LEAD_IN = 2.5
/** Notes starting this close together are one chord */
const CHORD_SPREAD = 0.05
/** Seconds of music visible above the keys. Wait mode accepts the next notes as soon as they are visible. */
export const AHEAD = 3.2
/** Wait mode takes this long to catch up with a player who is ahead, in real seconds */
const CATCH_UP = 0.2
/** After a chord, the tail of the same strike must not count as the next one, in real seconds... */
const GUARD = 0.15
/** ...unless the next one is due this soon anyway, in real seconds */
const EARLY = 0.35
/** Play-along accepts notes this far off, in real seconds */
const TOLERANCE = 0.28
/** All notes of a chord must arrive within this time, in real seconds */
const CHORD_WINDOW = 2
/** After this long, a chord of three or more with one note unheard still counts */
const CHORD_GRACE = 0.45

/**
 * Keeps track of where we are in the song and what the player should do.
 * It knows nothing about audio or drawing: feed it time and played notes.
 */
export class PracticeEngine {
  time = -LEAD_IN
  playing = false
  finished = false
  mode: Mode = 'wait'
  hands: Hands = 'both'
  speed = 1
  loop: { from: number; to: number } | null = null
  accompany = false
  readonly results = new Map<number, Result>()
  /** True while wait mode has stopped the song */
  waiting = false

  readonly duration: number
  private readonly notes: Note[]
  private chords: Note[][] = []
  private nextSound = 0
  private nextChord = 0
  private heard = new Map<number, number>()
  private clock = 0
  /** Where the song is hurrying to because the player is ahead, and how fast */
  private catchUp: { to: number; rate: number } | null = null
  private advancedAt = -Infinity

  constructor(notes: Note[]) {
    this.notes = [...notes].sort((a, b) => a.start - b.start || a.midi - b.midi)
    this.duration = notes.reduce((m, n) => Math.max(m, n.start + n.duration), 0)
    this.rebuild()
  }

  isPractised = (n: Note) => this.hands === 'both' || n.hand === this.hands

  setHands(hands: Hands) { this.hands = hands; this.rebuild() }
  setMode(mode: Mode) { this.mode = mode; this.rebuild() }

  private rebuild() {
    this.chords = []
    for (const n of this.notes) {
      if (!this.isPractised(n)) continue
      const last = this.chords.at(-1)
      if (last && n.start - last[0].start <= CHORD_SPREAD) last.push(n)
      else this.chords.push([n])
    }
    this.seek(this.time)
  }

  seek(time: number) {
    this.time = Math.max(-LEAD_IN, Math.min(time, this.duration))
    this.finished = false
    this.waiting = false
    this.catchUp = null
    this.advancedAt = -Infinity
    this.heard.clear()
    const at = this.time - 0.001
    this.nextSound = this.notes.findIndex((n) => n.start >= at)
    if (this.nextSound < 0) this.nextSound = this.notes.length
    this.nextChord = this.chords.findIndex((c) => c[0].start >= at)
    if (this.nextChord < 0) this.nextChord = this.chords.length
    for (const n of this.notes) if (n.start >= at) this.results.delete(n.id)
  }

  restart() { this.seek(this.loop ? this.loop.from - 1 : -LEAD_IN) }

  play() {
    if (this.finished) this.restart()
    this.playing = true
  }

  pause() { this.playing = false }

  /** Pitches worth listening for right now. */
  expected(): number[] {
    if (!this.playing || this.mode === 'listen') return []
    if (this.mode === 'wait') {
      const chord = this.awaited()
      if (!chord || chord[0].start - (this.catchUp?.to ?? this.time) > AHEAD) return []
      if (this.clock - this.advancedAt < GUARD && chord[0].start - this.time > EARLY * this.speed) return []
      return pitches(chord.filter((n) => !this.heard.has(n.midi)))
    }
    return pitches(this.open(this.time))
  }

  /** Every pitch of the chord the song is waiting for, heard or not. */
  waitingFor(): number[] {
    return this.waiting ? pitches(this.chords[this.nextChord] ?? []) : []
  }

  /** The part of `waitingFor` that has not been heard yet. */
  missing(): number[] { return this.waitingFor().filter((m) => !this.heard.has(m)) }

  /** Wait mode: ids of the notes the player has already got right, including those of an unfinished chord. */
  taken(): Set<number> {
    const ids = new Set<number>()
    if (this.mode !== 'wait') return ids
    for (const [id, r] of this.results) if (r === 'hit') ids.add(id)
    for (const n of this.chords[this.nextChord] ?? []) if (this.heard.has(n.midi)) ids.add(n.id)
    return ids
  }

  /** The next chord to play in wait mode, if it lies inside the loop. */
  private awaited(): Note[] | undefined {
    const chord = this.chords[this.nextChord]
    return chord && (!this.loop || chord[0].start < this.loop.to) ? chord : undefined
  }

  private open(at: number): Note[] {
    const tol = TOLERANCE * this.speed
    const out: Note[] = []
    for (let i = this.nextChord; i < this.chords.length && this.chords[i][0].start <= at + tol; i++)
      for (const n of this.chords[i]) if (!this.results.has(n.id) && Math.abs(n.start - at) <= tol) out.push(n)
    return out
  }

  /** The player sounded a note. `latency` is how long ago that was, in real seconds. */
  notePlayed(midi: number, latency = 0): boolean {
    if (!this.playing) return false
    if (this.mode === 'play') {
      const at = this.time - latency * this.speed
      const match = this.open(at).filter((n) => n.midi === midi)
        .sort((a, b) => Math.abs(a.start - at) - Math.abs(b.start - at))[0]
      if (match) this.results.set(match.id, 'hit')
      return !!match
    }
    if (this.mode !== 'wait' || !this.expected().includes(midi)) return false
    this.heard.set(midi, this.clock)
    this.checkChord()
    return true
  }

  skip() {
    if (this.mode !== 'wait' || !this.waiting) return
    for (const n of this.chords[this.nextChord]) if (!this.heard.has(n.midi)) this.results.set(n.id, 'miss')
    this.advance()
  }

  private checkChord() {
    const chord = this.chords[this.nextChord]
    if (!chord) return
    const want = pitches(chord)
    const missing = want.length - this.heard.size
    const first = Math.min(...this.heard.values())
    const forgiven = want.length >= 3 && missing === 1 && this.clock - first >= CHORD_GRACE
    if (missing === 0 || forgiven) this.advance()
    else if (this.heard.size && this.clock - first > CHORD_WINDOW) this.heard.clear()
  }

  private advance() {
    const chord = this.chords[this.nextChord]
    for (const n of chord) if (!this.results.has(n.id)) this.results.set(n.id, 'hit')
    const to = chord[0].start
    if (to > this.time) this.catchUp = { to, rate: (to - this.time) / CATCH_UP }
    this.advancedAt = this.clock
    this.nextChord++
    this.heard.clear()
    this.waiting = false
  }

  /** Moves on by `dt` real seconds and returns the notes the app should sound. */
  tick(dt: number): Note[] {
    if (!this.playing) return []
    this.clock += dt
    if (this.mode === 'wait' && this.heard.size) this.checkChord()

    let to = this.time + dt * this.speed
    if (this.catchUp) {
      to = Math.max(to, Math.min(this.catchUp.to, this.time + dt * this.catchUp.rate))
      if (to >= this.catchUp.to) this.catchUp = null
    }
    if (this.mode === 'wait') {
      const chord = this.awaited()
      if (chord && to >= chord[0].start) {
        to = Math.max(this.time, chord[0].start)
        this.waiting = true
      }
    }
    this.time = to

    const sound: Note[] = []
    while (this.nextSound < this.notes.length && this.notes[this.nextSound].start <= this.time) {
      const n = this.notes[this.nextSound++]
      if (this.loop && n.start >= this.loop.to) continue
      if (this.mode === 'listen' ? this.isPractised(n) : this.mode === 'play' && this.accompany && !this.isPractised(n)) sound.push(n)
    }

    if (this.mode === 'play') {
      const gone = this.time - (TOLERANCE + 0.2) * this.speed
      while (this.nextChord < this.chords.length && this.chords[this.nextChord][0].start < gone) {
        for (const n of this.chords[this.nextChord]) if (!this.results.has(n.id)) this.results.set(n.id, 'miss')
        this.nextChord++
      }
    }

    if (this.loop && this.time >= this.loop.to) this.seek(this.loop.from - 1)
    else if (this.time >= this.duration + 0.5) {
      this.playing = false
      this.finished = true
    }
    return sound
  }

  score() {
    let hits = 0
    let misses = 0
    for (const r of this.results.values()) r === 'hit' ? hits++ : misses++
    return { hits, misses, total: hits + misses }
  }
}

const pitches = (notes: Note[]) => [...new Set(notes.map((n) => n.midi))].sort((a, b) => a - b)
