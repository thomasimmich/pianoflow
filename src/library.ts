import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { parseSong, type Song } from '../shared/song.ts'

const MAX_ZIP = 50_000_000
const MAX_SONG = 5_000_000
const MAX_SONGS = 1000
const MAX_TOTAL = 200_000_000

/** Packs songs into one zip with a JSON file per song. */
export const packSongs = (songs: Song[]) =>
  zipSync(Object.fromEntries(songs.map((s) => [`${s.id}.json`, strToU8(JSON.stringify(s))])))

export interface SongFile { songs: Song[]; /** Song files in the zip that could not be read */ skipped: number; zip: boolean }

/** Reads a single song file or a zip of them. */
export async function readSongs(file: Blob): Promise<SongFile> {
  if (file.size > MAX_ZIP) throw new Error('The file is too large to be a song library.')
  const data = new Uint8Array(await file.arrayBuffer())
  // Every zip starts with "PK". The name says little: phones often change it.
  if (data[0] !== 0x50 || data[1] !== 0x4b) {
    if (data.length > MAX_SONG) throw new Error('That is not a song file from this app.')
    return { songs: [parseSong(strFromU8(data))], skipped: 0, zip: false }
  }

  // List the contents first, so that nothing oversized is ever unpacked.
  const names = new Set<string>()
  let skipped = 0, total = 0
  try {
    unzipSync(data, { filter: ({ name, originalSize }) => {
      if (!/\.json$/i.test(name) || /(^|\/)(__MACOSX\/|\._)/.test(name)) return false
      if (originalSize > MAX_SONG) skipped++
      else { names.add(name); total += originalSize }
      return false
    } })
  } catch {
    throw new Error('The zip file is damaged.')
  }
  if (names.size > MAX_SONGS || total > MAX_TOTAL) throw new Error('The zip file holds too many songs.')

  const songs = new Map<string, Song>()
  for (const name of names) {
    // One by one, so that a damaged song does not take the others with it.
    try {
      const song = parseSong(strFromU8(unzipSync(data, { filter: (f) => f.name === name })[name]))
      if (!songs.has(song.id)) songs.set(song.id, song)
    } catch { skipped++ }
  }
  if (!songs.size) throw new Error('There are no songs from this app in the zip file.')
  return { songs: [...songs.values()], skipped, zip: true }
}
