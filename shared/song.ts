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
