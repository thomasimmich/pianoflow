import type { Note, Song, SongSummary } from '../shared/song.ts'

/** Songs opened from files. They stay in this browser and are never uploaded. */
const PREFIX = 'song:'

const isNote = (n: Note) => n && Number.isInteger(n.id) && Number.isInteger(n.midi) && n.midi >= 21 && n.midi <= 108 &&
  Number.isFinite(n.start) && n.start >= 0 && Number.isFinite(n.duration) && n.duration > 0 && (n.hand === 'left' || n.hand === 'right')

/** Reads the contents of a song file, or explains what is wrong with it. */
export function parseSong(text: string): Song {
  let s: Partial<Song> | null = null
  try { s = JSON.parse(text) } catch { /* handled below */ }
  if (!s || typeof s.id !== 'string' || !/^[\w-]{1,64}$/.test(s.id) || typeof s.title !== 'string' ||
    !Array.isArray(s.notes) || !s.notes.length || !s.notes.every(isNote))
    throw new Error('That is not a song file from this app.')
  const notes = s.notes
  return {
    id: s.id, title: s.title.slice(0, 200) || 'Untitled', createdAt: typeof s.createdAt === 'string' ? s.createdAt : '',
    videoOffset: 0, confidence: 1, octaveGuessed: false, notes,
    duration: notes.reduce((m, n) => Math.max(m, n.start + n.duration), 0),
  }
}

export const songFiles = {
  async open(file: File): Promise<Song> {
    if (file.size > 5_000_000) throw new Error('That is not a song file from this app.')
    const song = parseSong(await file.text())
    try {
      localStorage.setItem(PREFIX + song.id, JSON.stringify(song))
    } catch {
      throw new Error('This browser has no room for the song. Remove another one first.')
    }
    return song
  },
  async songs(): Promise<SongSummary[]> {
    return Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).flatMap((k) => {
      try {
        const { notes, ...rest } = parseSong(localStorage.getItem(k)!)
        return [{ ...rest, noteCount: notes.length }]
      } catch { return [] }
    }).sort((a, b) => a.title.localeCompare(b.title))
  },
  async song(id: string): Promise<Song> {
    const text = localStorage.getItem(PREFIX + id)
    if (!text) throw new Error('This song is not in this browser. Open its file first.')
    return parseSong(text)
  },
  async remove(id: string) { localStorage.removeItem(PREFIX + id) },
}
