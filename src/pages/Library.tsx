import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toSong, type ImportProgress, type Song, type SongSummary } from '../../shared/song.ts'
import { api, clock, ONLINE } from '../api.ts'
import { packSongs, readSongs } from '../library.ts'

const count = (n: number) => `${n} ${n === 1 ? 'song' : 'songs'}`

const STAGES = { download: 'Getting the video', keyboard: 'Finding the keyboard', notes: 'Reading the notes' }

/** True when the stored song already equals the one from the file. */
const isSame = async (s: Song) => {
  try { return JSON.stringify(toSong(await api.song(s.id))) === JSON.stringify(s) } catch { return false }
}

export function Library() {
  const navigate = useNavigate()
  const [songs, setSongs] = useState<SongSummary[] | null>(null)
  const [url, setUrl] = useState('')
  const [progress, setProgress] = useState<ImportProgress | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [working, setWorking] = useState(false)
  const stop = useRef(() => {})

  const refresh = useCallback(() => api.songs().then(setSongs, (e) => { setSongs([]); setError(e.message) }), [])
  useEffect(() => { void refresh(); return () => stop.current() }, [refresh])

  const begin = async (start: () => Promise<{ jobId: string }>) => {
    setError('')
    setMessage('')
    setProgress({ stage: 'download', progress: 0 })
    try {
      const { jobId } = await start()
      stop.current = api.watchImport(jobId, (p) => {
        if (p.stage === 'done') navigate(`/songs/${p.songId}/review`)
        else if (p.stage === 'error') { setProgress(null); setError(p.error ?? 'The import failed.') }
        else setProgress(p)
      })
    } catch (e) {
      setProgress(null)
      setError((e as Error).message)
    }
  }
  const submit = (e: FormEvent) => { e.preventDefault(); void begin(() => api.importUrl(url)) }

  const remove = async (s: SongSummary) => {
    if (!confirm(ONLINE ? `Remove “${s.title}” from this browser? Your file is not touched.` : `Delete “${s.title}”? This cannot be undone.`)) return
    try { await api.remove(s.id) } catch (e) { setError((e as Error).message) }
    void refresh()
  }

  const openFile = async (file: File) => {
    setError('')
    setMessage('')
    setWorking(true)
    try {
      const { songs: found, skipped, zip } = await readSongs(file)
      const here = new Set((await api.songs()).map((s) => s.id))
      const fresh: Song[] = [], changed: Song[] = []
      for (const s of found) {
        if (!here.has(s.id)) fresh.push(s)
        else if (!(await isSame(s))) changed.push(s)
      }
      const replace = changed.length > 0 && confirm(found.length === 1
        ? `“${found[0].title}” is already here. Replace it with the one from the file?`
        : `${count(changed.length)} from this file ${changed.length === 1 ? 'is' : 'are'} already here in a different version. Replace ${changed.length === 1 ? 'it' : 'them'} with the file’s? Cancel keeps yours.`)
      let added = 0, replaced = 0, failure = ''
      for (const s of replace ? [...fresh, ...changed] : fresh) {
        try {
          await api.add(s)
          if (here.has(s.id)) replaced++
          else added++
        } catch (e) { failure = (e as Error).message }
      }
      if (!zip && !failure) return navigate(`/songs/${found[0].id}`)
      const kept = found.length - fresh.length - (replace ? changed.length : 0)
      const failed = found.length - added - replaced - kept
      setMessage([
        added && `${count(added)} added.`, replaced && `${count(replaced)} replaced.`,
        kept && `${count(kept)} already here, left as ${kept === 1 ? 'it was' : 'they were'}.`,
        skipped && `${count(skipped)} in the file could not be read.`,
      ].filter(Boolean).join(' '))
      if (failure) setError(`${count(failed)} could not be added. ${failure}`)
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setWorking(false)
    }
  }

  const saveAll = async () => {
    setError('')
    setMessage('')
    setWorking(true)
    try {
      const all = await Promise.all((await api.songs()).map((s) => api.song(s.id)))
      const url = URL.createObjectURL(new Blob([packSongs(all)], { type: 'application/zip' }))
      const a = document.createElement('a')
      a.href = url
      a.download = 'pianoflow.zip'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setWorking(false)
    }
  }

  const busy = progress && progress.stage !== 'done' && progress.stage !== 'error' ? progress : null
  const opener = (className: string, label: string) => (
    <label className={className}>
      {label}
      <input type="file" accept=".json,.zip,application/json,application/zip" disabled={working} onChange={(e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void openFile(file)
      }} />
    </label>
  )
  return (
    <main className="page">
      <h1>What do you want to play?</h1>
      {ONLINE ? (
        <div className="import">
          <p>Open a song file (.json) or a whole library (pianoflow.zip) made with this app. It stays in this browser and is not uploaded.</p>
          {opener('button primary open', 'Open song file')}
          {message && <p role="status">{message}</p>}
          {error && <p className="error" role="alert">{error}</p>}
        </div>
      ) : <form className="import" onSubmit={submit}>
        <label htmlFor="url">YouTube link to a video with falling notes above a keyboard</label>
        <div className="row">
          <input id="url" type="text" inputMode="url" autoComplete="off" required placeholder="https://www.youtube.com/watch?v=…"
            value={url} onChange={(e) => setUrl(e.target.value)} disabled={!!busy} />
          <button className="primary" disabled={!!busy}>Add song</button>
        </div>
        {busy ? (
          <div className="progress" role="status">
            <span>{STAGES[busy.stage as keyof typeof STAGES]}…</span>
            <progress max={1} value={busy.progress || undefined} />
          </div>
        ) : (
          <div className="files"><label className="file">
            Or use a video file
            <input type="file" accept="video/*" onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void begin(() => api.importFile(file))
            }} />
          </label>
          {opener('file', 'Open a song file or pianoflow.zip')}</div>
        )}
        {message && <p role="status">{message}</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </form>}

      {songs && songs.length > 0 && (
        <section>
          <div className="songs-head">
            <h2>Your songs</h2>
            <button onClick={() => void saveAll()} disabled={working}>Save all songs</button>
          </div>
          <ul className="songs">
            {songs.map((s) => (
              <li key={s.id}>
                <Link className="song" to={`/songs/${s.id}`}>
                  <strong>{s.title}</strong>
                  <span>{clock(s.duration)}, {s.noteCount} notes</span>
                </Link>
                {!ONLINE && <>
                  <Link className="button" to={`/songs/${s.id}/review`}>Edit</Link>
                  <a className="button" href={`/api/songs/${s.id}`} download={`${s.title.replace(/[\\/:*?"<>|]+/g, ' ')}.json`}
                    aria-label={`Save ${s.title} as a file`}>Save file</a>
                </>}
                <button onClick={() => remove(s)} aria-label={`${ONLINE ? 'Remove' : 'Delete'} ${s.title}`}>{ONLINE ? 'Remove' : 'Delete'}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}
