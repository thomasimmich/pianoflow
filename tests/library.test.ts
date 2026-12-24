import { strToU8, zipSync } from 'fflate'
import { expect, it } from 'vitest'
import { toSong } from '../shared/song.ts'
import { packSongs, readSongs } from '../src/library.ts'

const song = (id: string, title = id) => toSong({
  id, title, createdAt: '2026-12-24T06:27:26.475Z', videoId: 'abcdefghi_-', videoOffset: 4.2, confidence: 0.8, octaveGuessed: true,
  notes: [{ id: 0, midi: 60, start: 1, duration: 2, hand: 'left' }],
})
const text = (id: string, title?: string) => strToU8(JSON.stringify(song(id, title)))
const read = (files: Record<string, Uint8Array>) => readSongs(new Blob([zipSync(files)]))

it('returns every song unchanged after a round trip', async () => {
  const songs = [song('a', 'Comptine d’un autre été'), song('b', 'Starlight')]
  expect(songs[0]).toMatchObject({ videoId: 'abcdefghi_-', videoOffset: 4.2, confidence: 0.8, octaveGuessed: true })
  expect(await readSongs(new Blob([packSongs(songs)]))).toEqual({ songs, skipped: 0, zip: true })
})
it('still reads a single song file', async () => {
  expect(await readSongs(new Blob([text('a')]))).toEqual({ songs: [song('a')], skipped: 0, zip: false })
})
it('reads a zip made by hand from the songs folder', async () => {
  const r = await read({ 'songs/a.json': text('a'), 'songs/copy.json': text('a'), '__MACOSX/songs/._a.json': strToU8('x'), 'songs/.DS_Store': strToU8('x') })
  expect(r).toEqual({ songs: [song('a')], skipped: 0, zip: true })
})
it('skips songs that are broken or too large', async () => {
  const r = await read({ 'a.json': text('a'), 'b.json': strToU8('{'), 'c.json': new Uint8Array(5_000_001) })
  expect(r).toMatchObject({ songs: [{ id: 'a' }], skipped: 2 })
})
it('keeps the other songs when one is damaged inside the zip', async () => {
  const data = zipSync({ 'a.json': text('a'), 'b.json': text('b') })
  data.fill(0xff, 36, 60) // the packed contents of a.json
  expect(await readSongs(new Blob([data]))).toMatchObject({ songs: [{ id: 'b' }], skipped: 1 })
})
it('explains files without songs', async () => {
  await expect(read({ 'readme.txt': strToU8('hi') })).rejects.toThrow('no songs')
  await expect(readSongs(new Blob(['PK nonsense']))).rejects.toThrow('damaged')
  await expect(readSongs(new Blob(['nonsense']))).rejects.toThrow('not a song file')
})
