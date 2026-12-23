/**
 * Try the converter without the app:
 *   npm run extract -- video.mp4 [--overlay out.png 12.5 30 60]
 * The overlay outlines the detected notes on real frames.
 */
import { spawnSync } from 'node:child_process'
import { extractFromVideo } from './extract/index.ts'
import { readFrames } from './extract/frames.ts'
import { noteName } from '../shared/song.ts'

const [file, flag, out, ...times] = process.argv.slice(2)
if (!file) throw new Error('Usage: npm run extract -- <video file> [--overlay out.png <seconds>...]')

const { notes, speed, confidence, shift, keyboard, info } = await extractFromVideo(file)
for (const n of notes) console.log(`${n.start.toFixed(3)}\t${n.duration.toFixed(3)}\t${noteName(n.midi)}\t${n.hand}`)
console.error(`${notes.length} notes, ${speed.toFixed(1)} px/s, ${(confidence * 100).toFixed(1)}% confirmed by lit keys`)

if (flag === '--overlay' && out) {
  const want = times.map(Number)
  const shots: Buffer[] = []
  await readFrames(file, { info, fps: 30 }, (f, i) => {
    for (const t of want) if (Math.round(t * 30) === i) {
      const img = Buffer.from(f)
      const dot = (x: number, y: number, c: number[]) => {
        if (x < 0 || y < 0 || x >= info.width || y >= keyboard.top) return
        for (let q = 0; q < 3; q++) img[(y * info.width + x) * 3 + q] = c[q]
      }
      for (const n of notes) {
        const key = keyboard.keys.find((k) => k.midi === n.midi)!
        const y1 = Math.round(keyboard.top - (n.start - shift - i / 30) * speed)
        const y0 = Math.round(keyboard.top - (n.start - shift + n.duration - i / 30) * speed)
        const c = n.hand === 'left' ? [255, 40, 40] : [40, 200, 255]
        for (let x = key.x0; x < key.x1; x++) for (const d of [0, 1]) { dot(x, y0 + d, c); dot(x, y1 - d, c) }
        for (let y = y0; y < y1; y++) for (const d of [0, 1]) { dot(key.x0 + d, y, c); dot(key.x1 - 1 - d, y, c) }
      }
      shots.push(img)
    }
  })
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
    '-s', `${info.width}x${info.height * shots.length}`, '-i', '-', '-frames:v', '1', out], { input: Buffer.concat(shots) })
}
