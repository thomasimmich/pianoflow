import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { pipeline } from 'node:stream/promises'
import multipart from '@fastify/multipart'
import Fastify from 'fastify'
import { isNote, toSong, type ImportProgress, type Song } from '../shared/song.ts'
import { extractFromVideo } from './extract/index.ts'
import { deleteSong, isSongId, listSongs, loadSong, saveSong } from './store.ts'
import { fetchVideo, parseVideoId } from './youtube.ts'

const app = Fastify({ bodyLimit: 5_000_000 })
await app.register(multipart, { limits: { files: 1, fileSize: 1_000_000_000 } })

// Only pages served from this computer may talk to the server.
const LOCAL = /^(localhost|127\.0\.0\.1)(:\d+)?$/
app.addHook('onRequest', async (req, reply) => {
  const origin = req.headers.origin
  const okOrigin = !origin || (URL.canParse(origin) && LOCAL.test(new URL(origin).host))
  if (!LOCAL.test(req.headers.host ?? '') || !okOrigin) return reply.code(403).send({ message: 'Local use only' })
})

interface Job { state: ImportProgress; listeners: Set<(p: ImportProgress) => void> }
const jobs = new Map<string, Job>()
let queue: Promise<unknown> = Promise.resolve()

type Source = { videoId: string } | { file: string; title: string; dir: string }

/** Runs imports one after another: each one already uses every CPU core. */
function startImport(source: Source): string {
  const id = randomUUID()
  const job: Job = { state: { stage: 'download', progress: 0 }, listeners: new Set() }
  jobs.set(id, job)
  const update = (p: ImportProgress) => {
    job.state = p
    job.listeners.forEach((l) => l(p))
  }
  const work = async () => {
    const dir = 'dir' in source ? source.dir : await mkdtemp(join(tmpdir(), 'piano-'))
    try {
      const video = 'videoId' in source
        ? await fetchVideo(source.videoId, dir, (progress) => update({ stage: 'download', progress }))
        : source
      const r = await extractFromVideo(video.file, (stage, progress) => update({ stage, progress }))
      const offset = r.notes[0].start
      const notes = r.notes.map((n) => ({ ...n, start: Math.round((n.start - offset) * 1000) / 1000 }))
      const song: Song = {
        id: randomUUID(), title: video.title, createdAt: new Date().toISOString(),
        videoId: 'videoId' in source ? source.videoId : undefined,
        videoOffset: offset, duration: Math.max(...notes.map((n) => n.start + n.duration)),
        notes, confidence: r.confidence, octaveGuessed: r.keyboard.octaveGuessed,
      }
      await saveSong(song)
      update({ stage: 'done', progress: 1, songId: song.id })
    } catch (e) {
      update({ stage: 'error', progress: 0, error: e instanceof Error ? e.message : String(e) })
    } finally {
      await rm(dir, { recursive: true, force: true })
      setTimeout(() => jobs.delete(id), 10 * 60_000).unref()
    }
  }
  queue = queue.then(work, work)
  return id
}

app.post<{ Body: { url?: unknown } }>('/api/imports', async (req, reply) => {
  const id = typeof req.body?.url === 'string' ? parseVideoId(req.body.url) : null
  if (!id) return reply.code(400).send({ message: 'That is not a link to a YouTube video.' })
  return { jobId: startImport({ videoId: id }) }
})

app.post('/api/imports/file', async (req, reply) => {
  const part = await req.file()
  if (!part) return reply.code(400).send({ message: 'No file received.' })
  const dir = await mkdtemp(join(tmpdir(), 'piano-'))
  try {
    const file = join(dir, 'upload')
    await pipeline(part.file, createWriteStream(file))
    if (part.file.truncated) throw new Error('The file is larger than 1 GB.')
    return { jobId: startImport({ file, dir, title: parse(part.filename).name || 'Untitled' }) }
  } catch (e) {
    await rm(dir, { recursive: true, force: true })
    return reply.code(400).send({ message: (e as Error).message })
  }
})

app.get<{ Params: { id: string } }>('/api/imports/:id', (req, reply) => {
  const job = jobs.get(req.params.id)
  if (!job) { reply.code(404).send({ message: 'Unknown import' }); return }
  reply.hijack()
  reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
  const send = (p: ImportProgress) => {
    reply.raw.write(`data: ${JSON.stringify(p)}\n\n`)
    if (p.stage === 'done' || p.stage === 'error') { job.listeners.delete(send); reply.raw.end() }
  }
  job.listeners.add(send)
  req.raw.on('close', () => job.listeners.delete(send))
  send(job.state)
})

app.get('/api/songs', listSongs)

app.get<{ Params: { id: string } }>('/api/songs/:id', async (req, reply) =>
  (await loadSong(req.params.id)) ?? reply.code(404).send({ message: 'Unknown song' }))

/** Adds a song from a file, or replaces the one with the same id. */
app.post('/api/songs', async (req, reply) => {
  let song: Song
  try { song = toSong(req.body) } catch (e) { return reply.code(400).send({ message: (e as Error).message }) }
  if (!isSongId(song.id)) return reply.code(400).send({ message: 'That is not a song file from this app.' })
  const old = await loadSong(song.id)
  // Files that passed through an older online version have lost their link to the video.
  if (old?.videoId && !song.videoId) {
    const { videoId, videoOffset, confidence, octaveGuessed } = old
    song = { ...song, videoId, videoOffset, confidence, octaveGuessed }
  }
  await saveSong(song)
  return song
})

app.put<{ Params: { id: string }; Body: Partial<Song> }>('/api/songs/:id', async (req, reply) => {
  const old = await loadSong(req.params.id)
  if (!old) return reply.code(404).send({ message: 'Unknown song' })
  const { title, notes, videoOffset, octaveGuessed } = req.body ?? {}
  if (typeof title !== 'string' || !title.trim() || !Array.isArray(notes) || !notes.length || !notes.every(isNote) || !Number.isFinite(videoOffset))
    return reply.code(400).send({ message: 'The song is not valid.' })
  const song: Song = {
    ...old, title: title.trim().slice(0, 200), videoOffset: videoOffset!, octaveGuessed: octaveGuessed === true,
    notes: notes.map(({ id, midi, start, duration, hand }) => ({ id, midi, start, duration, hand })).sort((a, b) => a.start - b.start || a.midi - b.midi),
    duration: Math.max(...notes.map((n) => n.start + n.duration)),
  }
  await saveSong(song)
  return song
})

app.delete<{ Params: { id: string } }>('/api/songs/:id', async (req) => {
  await deleteSong(req.params.id)
  return { ok: true }
})

await app.listen({ host: '127.0.0.1', port: Number(process.env.PORT ?? 5174) })
console.log('Converter ready')
