import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Song, SongSummary } from '../shared/song.ts'

const dir = process.env.PIANO_DATA ?? join(import.meta.dirname, '..', 'data', 'songs')
const ID = /^[0-9a-f-]{36}$/
export const isSongId = (id: string) => ID.test(id)
const path = (id: string) => {
  if (!isSongId(id)) throw Object.assign(new Error('Unknown song'), { statusCode: 404 })
  return join(dir, `${id}.json`)
}

export async function saveSong(song: Song) {
  await mkdir(dir, { recursive: true })
  const target = path(song.id)
  await writeFile(`${target}.tmp`, JSON.stringify(song))
  await rename(`${target}.tmp`, target)
}

export async function loadSong(id: string): Promise<Song | null> {
  const file = path(id)
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

export const deleteSong = (id: string) => rm(path(id), { force: true })

export async function listSongs(): Promise<SongSummary[]> {
  const files = await readdir(dir).catch(() => [] as string[])
  const out: SongSummary[] = []
  for (const f of files.filter((f) => f.endsWith('.json'))) {
    const song = await loadSong(f.slice(0, -5)).catch(() => null)
    if (!song) continue
    const { notes, ...rest } = song
    out.push({ ...rest, noteCount: notes.length })
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}
