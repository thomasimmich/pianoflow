import { expect, it } from 'vitest'
import { parseSong } from '../src/songFiles.ts'

const song = { id: 'a-1', title: 'Test', notes: [{ id: 0, midi: 60, start: 1, duration: 2, hand: 'left' }] }

it('reads a song file', () => {
  expect(parseSong(JSON.stringify(song))).toMatchObject({ id: 'a-1', title: 'Test', duration: 3, notes: song.notes })
})
it.each([
  'nonsense', 'null', '[]', '{}',
  JSON.stringify({ ...song, notes: [] }),
  JSON.stringify({ ...song, id: '../x' }),
  JSON.stringify({ ...song, notes: [{ ...song.notes[0], midi: 500 }] }),
])('rejects %s', (text) => { expect(() => parseSong(text)).toThrow('not a song file') })
