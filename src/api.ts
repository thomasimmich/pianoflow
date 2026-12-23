import { useEffect, useState } from 'react'
import type { ImportProgress, Song, SongSummary } from '../shared/song.ts'

/** The published site has no converter: songs are plain files, and nothing can be added or changed. */
export const ONLINE = import.meta.env.MODE === 'online'

async function file<T>(name: string): Promise<T> {
  const res = await fetch(`${import.meta.env.BASE_URL}songs/${name}.json`, { cache: 'no-cache' }).catch(() => null)
  if (!res?.ok) throw new Error(res?.status === 404 ? 'This song is not online.' : 'The songs could not be loaded. Check your internet connection.')
  return res.json()
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, init)
  } catch {
    throw new Error('The converter is not running. Start it with "npm run dev".')
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new Error(body?.message ?? 'The converter is not running. Start it with "npm run dev".')
  }
  return res.json()
}

const json = (method: string, body: unknown): RequestInit =>
  ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const api = {
  songs: () => (ONLINE ? file<SongSummary[]>('index') : call<SongSummary[]>('/songs')),
  song: (id: string) => (ONLINE ? file<Song>(encodeURIComponent(id)) : call<Song>(`/songs/${id}`)),
  save: (song: Song) => call<Song>(`/songs/${song.id}`, json('PUT', song)),
  remove: (id: string) => call(`/songs/${id}`, { method: 'DELETE' }),
  importUrl: (url: string) => call<{ jobId: string }>('/imports', json('POST', { url })),
  importFile: (file: File) => {
    const body = new FormData()
    body.append('file', file)
    return call<{ jobId: string }>('/imports/file', { method: 'POST', body })
  },
  /** Reports progress until the import ends. Returns a function that stops listening. */
  watchImport(jobId: string, onProgress: (p: ImportProgress) => void) {
    const source = new EventSource(`/api/imports/${jobId}`)
    source.onmessage = (e) => {
      const p: ImportProgress = JSON.parse(e.data)
      if (p.stage === 'done' || p.stage === 'error') source.close()
      onProgress(p)
    }
    source.onerror = () => {
      if (source.readyState === EventSource.CLOSED) onProgress({ stage: 'error', progress: 0, error: 'Lost the connection to the converter.' })
    }
    return () => source.close()
  },
}

export function useSong(id: string) {
  const [song, setSong] = useState<Song | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    api.song(id).then((s) => live && setSong(s), (e) => live && setError(e.message))
    return () => { live = false }
  }, [id])
  return { song, setSong, error }
}

export const clock = (s: number) => {
  const t = Math.max(0, Math.floor(s))
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}
