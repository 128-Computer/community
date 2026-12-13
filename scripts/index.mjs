#!/usr/bin/env node
// Writes index.json: every song with its header, files and dates.
//   node scripts/index.mjs [repo] > index.json
import {readdirSync, readFileSync, statSync, existsSync} from 'node:fs'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {parseHeader, checkSong} from './check.mjs'

const root = process.argv[2] ?? '.'
const git = (...args) => { try { return execFileSync('git', ['-C', root, ...args], {encoding: 'utf8'}).trim() } catch { return '' } }
const dir = join(root, 'songs')
const songs = []
for (const slug of existsSync(dir) ? readdirSync(dir).sort() : []) {
  const folder = join(dir, slug)
  if (!statSync(folder).isDirectory() || !existsSync(join(folder, 'song.js'))) continue
  if (checkSong(root, slug).errors.length) { console.error(`skip ${slug}: it doesn't pass the checks`); continue }
  const code = readFileSync(join(folder, 'song.js'), 'utf8')
  const meta = parseHeader(code)
  const files = readdirSync(folder)
  const samplesDir = join(folder, 'samples')
  const samples = existsSync(samplesDir) ? readdirSync(samplesDir).sort().map(f => ({file: f, bytes: statSync(join(samplesDir, f)).size})) : []
  const dates = git('log', '--format=%cI', '--', `songs/${slug}`).split('\n').filter(Boolean)
  songs.push({
    slug, title: meta.title, by: meta.by,
    genre: meta.genre ?? '', bpm: Number(meta.bpm) || null, key: meta.key ?? '', bars: Number(meta.bars) || null,
    description: meta.description ?? '', remix: meta.remix ?? null,
    song: `songs/${slug}/song.js`,
    notes: files.includes('notes.md') ? `songs/${slug}/notes.md` : null,
    cover: (f => f ? `songs/${slug}/${f}` : null)(files.find(f => /^cover\.(webp|png|jpe?g)$/.test(f))),
    samples,
    added: dates.at(-1) ?? null, updated: dates[0] ?? null,
  })
}
songs.sort((a, b) => String(b.added).localeCompare(String(a.added)) || a.slug.localeCompare(b.slug))
process.stdout.write(JSON.stringify({version: 1, commit: git('rev-parse', 'HEAD') || null, songs}, null, 2) + '\n')
