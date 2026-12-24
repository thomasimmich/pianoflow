export type Hand = 'left' | 'right'

export interface Note {
  id: number
  /** MIDI pitch, 60 = middle C */
  midi: number
  /** Seconds from the start of the song */
  start: number
  duration: number
  hand: Hand
}

export interface Song {
  id: string
  title: string
  createdAt: string
  /** YouTube video id, absent for songs made from a local file */
  videoId?: string
  /** Video time that corresponds to song time 0 */
  videoOffset: number
  duration: number
  notes: Note[]
  /** Share of notes confirmed by a key lighting up, 0..1 */
  confidence: number
  /** True when the octave was guessed from a partial keyboard */
  octaveGuessed: boolean
}

export type SongSummary = Omit<Song, 'notes'> & { noteCount: number }

export type ImportStage = 'download' | 'keyboard' | 'notes' | 'done' | 'error'
export interface ImportProgress {
  stage: ImportStage
  /** 0..1 within the stage */
  progress: number
  songId?: string
  error?: string
}

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
export const pitchName = (midi: number) => NAMES[((midi % 12) + 12) % 12]
export const noteName = (midi: number) => pitchName(midi) + (Math.floor(midi / 12) - 1)
export const isBlack = (midi: number) => [1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12)

export const isNote = (n: Note) => n && Number.isInteger(n.id) && Number.isInteger(n.midi) && n.midi >= 21 && n.midi <= 108 &&
  Number.isFinite(n.start) && n.start >= 0 && Number.isFinite(n.duration) && n.duration > 0 && (n.hand === 'left' || n.hand === 'right')

/** Checks the contents of a song file and keeps only what belongs to a song. */
export function toSong(value: unknown): Song {
  const s = value as Partial<Song> | null | undefined
  if (!s || typeof s.id !== 'string' || !/^[\w-]{1,64}$/.test(s.id) || typeof s.title !== 'string' ||
    !Array.isArray(s.notes) || !s.notes.length || !s.notes.every(isNote))
    throw new Error('That is not a song file from this app.')
  const notes = s.notes.map(({ id, midi, start, duration, hand }) => ({ id, midi, start, duration, hand }))
  return {
    id: s.id, title: s.title.trim().slice(0, 200) || 'Untitled', createdAt: typeof s.createdAt === 'string' ? s.createdAt : '',
    ...(typeof s.videoId === 'string' && /^[\w-]{11}$/.test(s.videoId) && { videoId: s.videoId }),
    videoOffset: Number.isFinite(s.videoOffset) ? s.videoOffset! : 0,
    confidence: Number.isFinite(s.confidence) ? Math.min(1, Math.max(0, s.confidence!)) : 1,
    octaveGuessed: s.octaveGuessed === true, notes,
    duration: notes.reduce((m, n) => Math.max(m, n.start + n.duration), 0),
  }
}

/** Reads the text of a song file. */
export function parseSong(text: string): Song {
  let value: unknown = null
  try { value = JSON.parse(text) } catch { /* toSong explains it */ }
  return toSong(value)
}
