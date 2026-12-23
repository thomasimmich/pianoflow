import { useEffect, useMemo, useRef, type PointerEvent } from 'react'
import { isBlack, pitchName, type Hand, type Note } from '../../shared/song.ts'
import { AHEAD, type Hands, type Result } from './engine.ts'
import { keyRange, layoutKeys, type KeyBox } from './layout.ts'

export interface Frame {
  time: number
  hands?: Hands
  results?: ReadonlyMap<number, Result>
  /** Keys the player should press now */
  waitingFor?: number[]
  /** Keys just recognised by the microphone */
  heard?: number[]
  /** Ids of notes that already count as played */
  taken?: ReadonlySet<number>
  loop?: { from: number; to: number } | null
}

interface Props {
  notes: Note[]
  /** Called once per screen refresh with the seconds passed (0 while the notes are being dragged); returns what to draw */
  onFrame: (dt: number) => Frame
  onPick?: (note: Note | null) => void
  /** The player drags the notes up or down; `done` is true once, when they let go */
  onDrag: (time: number, done: boolean) => void
  selected?: number | null
  label: string
}

const COLOURS: Record<Hand, { fill: string; dark: string; ink: string }> = {
  left: { fill: '#6fa3ef', dark: '#4777bf', ink: '#0d1a2e' },
  right: { fill: '#f0b445', dark: '#bf8522', ink: '#2b1c02' },
}
/** Keys and notes the player got right */
const RIGHT = '#58b368'
/** Moving less than this many pixels is a click, not a drag */
const DRAG_START = 6

/** Starts a path with rounded corners. Safari before version 16 has no `roundRect`. */
function roundedRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, top: number, bottom: number) {
  g.beginPath()
  g.moveTo(x + top, y)
  g.arcTo(x + w, y, x + w, y + h, top)
  g.arcTo(x + w, y + h, x, y + h, bottom)
  g.arcTo(x, y + h, x, y, bottom)
  g.arcTo(x, y, x + w, y, top)
  g.closePath()
}

export function FallingNotes({ notes, onFrame, onPick, onDrag, selected, label }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const latest = useRef({ onFrame, selected, onPick })
  latest.current = { onFrame, selected, onPick }
  const hitboxes = useRef<{ note: Note; x: number; y: number; w: number; h: number }[]>([])
  /** What the last frame showed, to turn pixels into seconds */
  const view = useRef({ time: 0, scale: 1 })
  /** `from` is the song time that was showing when the pointer was at `y`; null until it has moved far enough */
  const drag = useRef<{ pointer: number; y: number; from: number | null; time: number } | null>(null)
  const dragged = useRef(false)
  const range = useMemo(() => keyRange(notes), [notes])

  useEffect(() => {
    const el = canvas.current!
    const g = el.getContext('2d')!
    let raf = 0
    let last = performance.now()
    let boxes: KeyBox[] = []
    let byMidi = new Map<number, KeyBox>()
    let W = 0
    let H = 0

    const resize = () => {
      const r = el.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      W = r.width
      H = r.height
      el.width = Math.round(W * dpr)
      el.height = Math.round(H * dpr)
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      boxes = layoutKeys(range, W)
      byMidi = new Map(boxes.map((b) => [b.midi, b]))
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    resize()

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw)
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const f = latest.current.onFrame(drag.current?.from != null ? 0 : dt)
      if (!W || !H) return
      const whiteW = boxes[0].w
      const keysH = Math.min(H * 0.32, Math.max(80, whiteW * 4.6))
      const top = H - keysH
      const scale = top / AHEAD
      view.current = { time: f.time, scale }
      const y = (t: number) => top - (t - f.time) * scale

      g.fillStyle = '#17151a'
      g.fillRect(0, 0, W, H)
      if (f.loop) {
        const y0 = Math.max(0, y(f.loop.to))
        const y1 = Math.min(top, y(f.loop.from))
        g.fillStyle = '#211e26'
        if (y1 > y0) g.fillRect(0, y0, W, y1 - y0)
      }
      for (const b of boxes) if (!b.black && [0, 5].includes(b.midi % 12)) {
        g.fillStyle = b.midi % 12 === 0 ? '#39343f' : '#26222b'
        g.fillRect(Math.round(b.x), 0, 1, top)
      }

      hitboxes.current = []
      const down = new Map<number, string>()
      g.textAlign = 'center'
      g.textBaseline = 'alphabetic'
      for (const black of [false, true]) for (const n of notes) {
        if (isBlack(n.midi) !== black) continue
        if (n.start > f.time + AHEAD || n.start + n.duration < f.time - 0.3) continue
        const b = byMidi.get(n.midi)
        if (!b) continue
        const c = COLOURS[n.hand]
        const active = !f.hands || f.hands === 'both' || f.hands === n.hand
        const result = f.results?.get(n.id)
        const y1 = Math.min(top, y(n.start)) - 1
        const y0 = y(n.start + n.duration) + 1
        const x = b.x + 1.5
        const w = b.w - 3
        const h = Math.max(4, y1 - y0)
        if (active && n.start <= f.time + (f.waitingFor?.length ? 0.05 : 0.001) && n.start + n.duration - 0.04 > f.time) down.set(n.midi, black ? c.dark : c.fill)
        if (y1 <= 0 || y0 >= top) continue
        g.globalAlpha = active ? (result === 'miss' ? 0.35 : 1) : 0.22
        const taken = f.taken?.has(n.id)
        g.fillStyle = taken ? RIGHT : black ? c.dark : c.fill
        const r = Math.min(6, w / 4, h / 2)
        roundedRect(g, x, y1 - h, w, h, r, r)
        g.fill()
        if (latest.current.selected === n.id) {
          g.strokeStyle = '#fff'
          g.lineWidth = 2.5
          g.stroke()
        }
        if (active && h > 15 && w > 11) {
          g.fillStyle = black && !taken ? '#fff' : c.ink
          g.font = `600 ${Math.min(14, w * (black ? 0.6 : 0.5))}px system-ui, sans-serif`
          g.fillText(pitchName(n.midi), x + w / 2, y1 - 5)
        }
        g.globalAlpha = 1
        hitboxes.current.push({ note: n, x, y: y1 - h, w, h })
      }

      const want = new Set(f.waitingFor)
      const heard = new Set(f.heard)
      for (const black of [false, true]) for (const b of boxes) {
        if (b.black !== black) continue
        const h = black ? keysH * 0.62 : keysH
        const colour = down.get(b.midi)
        g.fillStyle = heard.has(b.midi) ? RIGHT : colour ?? (black ? '#1d1a20' : '#f8f5ee')
        const keyW = b.w - (black ? 0 : 1)
        roundedRect(g, b.x + (black ? 0 : 0.5), top, keyW, h - (black ? 0 : 2), 0, Math.min(4, keyW / 2))
        g.fill()
        if (black && !colour) { g.strokeStyle = '#000'; g.lineWidth = 1; g.stroke() }
        if (want.has(b.midi) && !heard.has(b.midi)) {
          g.fillStyle = black ? '#fff' : '#17151a'
          g.beginPath()
          g.arc(b.x + b.w / 2, top + h - b.w * (black ? 0.6 : 0.55), Math.min(7, b.w * 0.2), 0, 7)
          g.fill()
        } else if (!black && b.midi % 12 === 0 && !colour) {
          g.fillStyle = '#8b8378'
          g.font = `500 ${Math.min(12, b.w * 0.42)}px system-ui, sans-serif`
          g.fillText(`C${b.midi / 12 - 1}`, b.x + b.w / 2, H - 9)
        }
      }
      // The strip of red felt that lines the keys of a real piano.
      g.fillStyle = '#a3262f'
      g.fillRect(0, top - 3, W, 4)
    }
    raf = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(raf); observer.disconnect() }
  }, [notes, range])

  const endDrag = (e: PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current
    if (d?.pointer !== e.pointerId) return
    drag.current = null
    if (d.from !== null) onDrag(d.time, true)
  }

  return (
    <canvas
      ref={canvas} className="stage" role="img" aria-label={label}
      onPointerDown={(e) => {
        if (drag.current || e.button !== 0) return
        dragged.current = false
        drag.current = { pointer: e.pointerId, y: e.clientY, from: null, time: 0 }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (d?.pointer !== e.pointerId) return
        if (d.from === null) {
          if (Math.abs(e.clientY - d.y) < DRAG_START) return
          dragged.current = true
          d.from = view.current.time
          d.y = e.clientY
        }
        // The notes stay under the finger: pulling them down moves the song forward.
        d.time = d.from + (e.clientY - d.y) / view.current.scale
        onDrag(d.time, false)
      }}
      onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}
      onClick={(e) => {
        if (!latest.current.onPick || dragged.current) return
        const r = e.currentTarget.getBoundingClientRect()
        const px = e.clientX - r.left
        const py = e.clientY - r.top
        const hit = hitboxes.current.findLast((b) => px >= b.x && px <= b.x + b.w && py >= b.y - 3 && py <= b.y + b.h + 3)
        latest.current.onPick(hit?.note ?? null)
      }}
    />
  )
}
