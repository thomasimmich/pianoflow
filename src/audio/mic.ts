import { audioContext } from './piano.ts'
import { DEFAULT_SETTINGS, HOP, NoteMatcher, type MatcherEvent, type MatcherSettings } from './noteMatcher.ts'

const WORKLET = `
registerProcessor('capture', class extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${HOP}); this.n = 0 }
  process([input]) {
    const ch = input[0]
    if (ch) for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i]
      if (this.n === ${HOP}) { this.port.postMessage(this.buf.slice()); this.n = 0 }
    }
    return true
  }
})`

const KEY = 'mic-settings'

export function savedSettings(): MatcherSettings | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (!s || !Number.isFinite(s.floor) || !Number.isFinite(s.tuning)) return null
    return { ...DEFAULT_SETTINGS, ...s, strictness: Number.isFinite(s.strictness) ? s.strictness : DEFAULT_SETTINGS.strictness }
  } catch {
    return null
  }
}
export const saveSettings = (s: MatcherSettings) => localStorage.setItem(KEY, JSON.stringify(s))

/** Typical time between striking a key and the matcher reporting it, in seconds */
export const MIC_LATENCY = 0.13

/** The microphone, connected to a note matcher. */
export class Mic {
  matcher: NoteMatcher
  onEvent: (e: MatcherEvent) => void = () => {}
  onLevel: (db: number) => void = () => {}
  private stopAll = () => {}
  private readonly rate: number

  private constructor(rate: number, settings: MatcherSettings) {
    this.rate = rate
    this.matcher = new NoteMatcher(rate, settings)
  }

  static async open(settings: MatcherSettings): Promise<Mic> {
    if (!navigator.mediaDevices) throw new Error('This browser does not offer microphone access here.')
    let stream: MediaStream
    try {
      // Voice-call processing would mangle piano notes.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      })
    } catch (e) {
      throw new Error((e as Error).name === 'NotFoundError'
        ? 'No microphone found.'
        : 'Microphone access was blocked. Allow it in the address bar, then try again.')
    }
    const ctx = audioContext()
    try {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))
      await ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url))
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop())
      throw e
    }
    const mic = new Mic(ctx.sampleRate, settings)
    const source = ctx.createMediaStreamSource(stream)
    const node = new AudioWorkletNode(ctx, 'capture', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' })
    node.port.onmessage = (e: MessageEvent<Float32Array>) => {
      const events = mic.matcher.push(e.data)
      mic.onLevel(mic.matcher.level)
      events.forEach((ev) => mic.onEvent(ev))
    }
    source.connect(node)
    mic.stopAll = () => {
      node.port.onmessage = null
      source.disconnect()
      stream.getTracks().forEach((t) => t.stop())
    }
    return mic
  }

  configure(settings: MatcherSettings) { this.matcher = new NoteMatcher(this.rate, settings) }

  close() { this.stopAll() }
}
