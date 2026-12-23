import { spawn } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtube-nocookie.com'])

/** Returns the video id for a YouTube link; playlist and tracking parameters are dropped. */
export function parseVideoId(link: string): string | null {
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(link.trim()) ? link.trim() : `https://${link.trim()}`)
  } catch {
    return null
  }
  if (!HOSTS.has(url.hostname)) return null
  const [, first, second] = url.pathname.split('/')
  const id = url.hostname === 'youtu.be' ? first
    : ['embed', 'shorts', 'live', 'v'].includes(first) ? second
    : url.searchParams.get('v')
  return id && /^[\w-]{11}$/.test(id) ? id : null
}

export const MAX_MINUTES = 15

/** Fetches the picture only (no sound) into `dir`. */
export async function fetchVideo(id: string, dir: string, onProgress: (p: number) => void) {
  const args = [
    '--ignore-config', '--js-runtimes', 'node', '--no-playlist', '--newline',
    '--match-filters', `!is_live & duration <= ${MAX_MINUTES * 60}`,
    '-f', 'bv*[height<=720][ext=mp4]/bv*[height<=720]/b[height<=720]',
    '-o', join(dir, 'video.%(ext)s'),
    '--no-simulate', '--progress', '--print', 'before_dl:TITLE %(title)s',
    '--', id,
  ]
  let title = ''
  let stderr = ''
  const code = await new Promise<number | null>((resolve, reject) => {
    const child = spawn('yt-dlp', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let rest = ''
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      const lines = (rest + d).split('\n')
      rest = lines.pop()!
      for (const line of lines) {
        if (line.startsWith('TITLE ')) title = line.slice(6).trim()
        const m = /\[download\]\s+([\d.]+)%/.exec(line)
        if (m) onProgress(Number(m[1]) / 100)
      }
    })
    child.stderr.setEncoding('utf8').on('data', (d: string) => { stderr = (stderr + d).slice(-3000) })
    child.on('error', (e: NodeJS.ErrnoException) => reject(
      e.code === 'ENOENT' ? new Error('yt-dlp is not installed. Run "brew install yt-dlp" and try again.') : e))
    child.on('close', resolve)
  })
  const file = (await readdir(dir)).find((f) => f.startsWith('video.') && !f.endsWith('.part'))
  if (code !== 0) {
    const reason = stderr.split('\n').filter((l) => l.startsWith('ERROR')).pop()?.replace(/^ERROR:\s*(\[\w+\]\s*[\w-]+:\s*)?/, '')
    throw new Error(`YouTube did not hand over the video${reason ? `: ${reason}` : '.'} If other videos fail too, run "brew upgrade yt-dlp", or import a video file instead.`)
  }
  if (!file) throw new Error(`This video is live or longer than ${MAX_MINUTES} minutes.`)
  return { file: join(dir, file), title: title || id }
}
