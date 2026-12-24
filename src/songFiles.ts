import { parseSong, type Song, type SongSummary } from '../shared/song.ts'

/** Songs opened from files. They stay in this browser and are never uploaded. */
const PREFIX = 'song:'

export const songFiles = {
  async put(song: Song): Promise<Song> {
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
