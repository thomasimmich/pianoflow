import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

export interface VideoInfo {
  duration: number
  /** Size after normalising the width */
  width: number
  height: number
}

/** Every video is scaled to this width so pixel thresholds mean the same thing. */
export const WIDTH = 1280

export async function probe(file: string): Promise<VideoInfo> {
  const { stdout } = await run('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height:format=duration', '-of', 'json', '--', file,
  ])
  const json = JSON.parse(stdout)
  const s = json.streams?.[0]
  const duration = Number(json.format?.duration)
  if (!s || !(duration > 0)) throw new Error('This file does not contain a readable video.')
  return { duration, width: WIDTH, height: Math.round((s.height * WIDTH) / s.width / 2) * 2 }
}

/**
 * Streams RGB frames. The buffer passed to `onFrame` is reused, copy it to keep it.
 */
export async function readFrames(
  file: string,
  opts: { info: VideoInfo; fps: number; top?: number; rows?: number },
  onFrame: (rgb: Buffer, index: number) => void,
): Promise<number> {
  const { info, fps } = opts
  const top = opts.top ?? 0
  const rows = opts.rows ?? info.height - top
  const size = info.width * rows * 3
  const filter = [
    `fps=${fps}`,
    `scale=${info.width}:${info.height}:flags=bilinear`,
    // rgb first: cropping yuv420 would snap to even rows
    'format=rgb24',
    `crop=${info.width}:${rows}:0:${top}`,
  ].join(',')
  const child = spawn('ffmpeg', [
    '-v', 'error', '-i', file, '-an', '-vf', filter, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ], { stdio: ['ignore', 'pipe', 'pipe'] })

  let stderr = ''
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000) })
  const closed = new Promise<number | null>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  closed.catch(() => {})

  const frame = Buffer.allocUnsafe(size)
  let filled = 0
  let index = 0
  try {
    for await (const chunk of child.stdout as AsyncIterable<Buffer>) {
      let offset = 0
      while (offset < chunk.length) {
        const n = Math.min(size - filled, chunk.length - offset)
        chunk.copy(frame, filled, offset, offset + n)
        filled += n
        offset += n
        if (filled === size) {
          onFrame(frame, index++)
          filled = 0
        }
      }
    }
  } finally {
    if (child.exitCode === null) child.kill()
  }
  const code = await closed
  if (code !== 0) throw new Error(`ffmpeg could not decode the video: ${stderr.trim()}`)
  return index
}

/** Per-pixel median of frames spread over the whole video: moving notes disappear. */
export async function medianFrame(file: string, info: VideoInfo, count = 31): Promise<Buffer> {
  const frames: Buffer[] = []
  await readFrames(file, { info, fps: count / info.duration }, (f) => frames.push(Buffer.from(f)))
  if (!frames.length) throw new Error('The video has no frames.')
  const out = Buffer.allocUnsafe(frames[0].length)
  const n = frames.length
  const hist = new Uint8Array(n)
  for (let i = 0; i < out.length; i++) {
    for (let k = 0; k < n; k++) hist[k] = frames[k][i]
    hist.sort()
    out[i] = hist[n >> 1]
  }
  repairConstantNotes(out, frames, info)
  return out
}

const chroma = (b: Buffer, i: number) => Math.max(b[i], b[i + 1], b[i + 2]) - Math.min(b[i], b[i + 1], b[i + 2])
const COLOURED = 38

/**
 * A note repeated all through a song is on screen most of the time and ends up in the
 * median. Such pixels are colourful, unlike the rest of their row, and yet not always:
 * that separates them from logos and coloured backgrounds.
 */
function repairConstantNotes(img: Buffer, frames: Buffer[], { width, height }: VideoInfo) {
  const row = new Uint8Array(width)
  for (let y = 0; y < height; y++) {
    const start = y * width * 3
    let coloured = 0
    for (let x = 0; x < width; x++) if (chroma(img, start + x * 3) > COLOURED) coloured++
    if (!coloured || coloured > width * 0.4) continue
    const usual = [0, 1, 2].map((q) => {
      for (let x = 0; x < width; x++) row[x] = img[start + x * 3 + q]
      return row.slice().sort()[width >> 1]
    })
    for (let x = 0; x < width; x++) {
      const i = start + x * 3
      if (chroma(img, i) <= COLOURED) continue
      let plain = 0
      for (const f of frames) if (chroma(f, i) < COLOURED / 2) plain++
      if (plain >= 3) for (let q = 0; q < 3; q++) img[i + q] = usual[q]
    }
  }
}
