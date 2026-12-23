import { expect, it } from 'vitest'
import { parseVideoId } from '../server/youtube.ts'

it.each([
  ['https://www.youtube.com/watch?v=w7mole4Cfak&list=RDw7mole4Cfak&start_radio=1', 'w7mole4Cfak'],
  ['youtu.be/w7mole4Cfak?t=3', 'w7mole4Cfak'],
  ['https://www.youtube.com/shorts/w7mole4Cfak', 'w7mole4Cfak'],
  ['https://evil.com/watch?v=w7mole4Cfak', null],
  ['https://www.youtube.com/watch?v=--exec=rm', null],
  ['hello', null],
])('%s', (link, id) => expect(parseVideoId(link)).toBe(id))
