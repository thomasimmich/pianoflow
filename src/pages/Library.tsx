import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { ImportProgress, SongSummary } from '../../shared/song.ts'
import { api, clock, ONLINE } from '../api.ts'
import { songFiles } from '../songFiles.ts'

const STAGES = { download: 'Getting the video', keyboard: 'Finding the keyboard', notes: 'Reading the notes' }

export function Library() {
  const navigate = useNavigate()
  const [songs, setSongs] = useState<SongSummary[] | null>(null)
  const [url, setUrl] = useState('')
  const [progress, setProgress] = useState<ImportProgress | null>(null)
  const [error, setError] = useState('')
  const stop = useRef(() => {})

  const refresh = useCallback(() => api.songs().then(setSongs, (e) => { setSongs([]); setError(e.message) }), [])
  useEffect(() => { void refresh(); return () => stop.current() }, [refresh])

  const begin = async (start: () => Promise<{ jobId: string }>) => {
    setError('')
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
    try { navigate(`/songs/${(await songFiles.open(file)).id}`) } catch (e) { setError((e as Error).message) }
  }

  const busy = progress && progress.stage !== 'done' && progress.stage !== 'error' ? progress : null
  return (
    <main className="page">
      <h1>What do you want to play?</h1>
      {ONLINE ? (
        <div className="import">
          <p>Open a song file (.json) made with this app. It stays in this browser and is not uploaded.</p>
          <label className="button primary open">
            Open song file
            <input type="file" accept=".json,application/json" onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void openFile(file)
            }} />
          </label>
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
          <label className="file">
            Or use a video file
            <input type="file" accept="video/*" onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void begin(() => api.importFile(file))
            }} />
          </label>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </form>}

      {songs && songs.length > 0 && (
        <section>
          <h2>Your songs</h2>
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
