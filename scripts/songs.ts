import { mkdir, writeFile } from 'node:fs/promises'
import { listSongs, loadSong } from '../server/store.ts'

// Puts the local songs next to the built site.
const out = 'dist-online/songs'
await mkdir(out, { recursive: true })
const songs = await listSongs()
for (const s of songs) await writeFile(`${out}/${s.id}.json`, JSON.stringify(await loadSong(s.id)))
await writeFile(`${out}/index.json`, JSON.stringify(songs))
await writeFile('dist-online/.nojekyll', '')
console.log(`Songs that will be public:\n${songs.map((s) => `  ${s.title}`).join('\n') || '  none'}`)
