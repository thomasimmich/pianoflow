import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Replaces the gh-pages branch with the built site. Your own branches are not touched.
const remote = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim()
const dir = mkdtempSync(join(tmpdir(), 'piano-site-'))
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'inherit' })
try {
  cpSync('dist-online', dir, { recursive: true })
  writeFileSync(join(dir, '.nojekyll'), '')
  git('init', '-q', '-b', 'gh-pages')
  git('add', '-A')
  // A neutral author keeps your e-mail address out of the public branch.
  git('-c', 'user.name=Site deploy', '-c', 'user.email=deploy@localhost', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Publish site')
  git('push', '--force', remote, 'gh-pages')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
