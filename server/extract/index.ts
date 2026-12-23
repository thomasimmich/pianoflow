import { medianFrame, probe } from './frames.ts'
import { findKeyboard } from './keyboard.ts'
import { extractNotes } from './notes.ts'

export { UnsupportedVideoError } from './keyboard.ts'

export async function extractFromVideo(
  file: string,
  onProgress: (stage: 'keyboard' | 'notes', p: number) => void = () => {},
) {
  onProgress('keyboard', 0)
  const info = await probe(file)
  const background = await medianFrame(file, info)
  const keyboard = findKeyboard(background, info)
  const result = await extractNotes(file, info, keyboard, background, (p) => onProgress('notes', p))
  return { ...result, keyboard, info }
}
