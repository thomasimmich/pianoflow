import { CacheStorage, SplendidGrandPiano } from 'smplr'

let context: AudioContext | null = null

/** One shared context; must first be called from a click so the browser allows sound. */
export function audioContext() {
  context ??= new AudioContext({ latencyHint: 'interactive' })
  if (context.state === 'suspended') void context.resume()
  return context
}

/** Sampled grand piano. Recordings are downloaded once and then kept by the browser. */
export class Piano {
  private instrument: ReturnType<typeof SplendidGrandPiano> | null = null

  async load(pitches: number[]) {
    if (this.instrument) return
    const inst = SplendidGrandPiano(audioContext(), {
      storage: CacheStorage('piano-samples'),
      notesToLoad: { notes: [...new Set(pitches)], velocityRange: [75, 80] },
      decayTime: 0.4,
    })
    this.instrument = inst
    try {
      await inst.ready
    } catch {
      this.instrument = null
      throw new Error('The piano sound could not be loaded. The first time, this needs an internet connection.')
    }
  }

  play(midi: number, seconds: number) {
    this.instrument?.start({ note: midi, velocity: 78, duration: Math.max(0.12, seconds) })
  }

  stop() { this.instrument?.stop() }
}
