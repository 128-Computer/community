#!/usr/bin/env node
// Checks community songs without running them.
//   node scripts/check.mjs <repo> --all
//   node scripts/check.mjs <repo> --changed changed.txt [--maintainer]
// CI runs this file from the main branch against the pull request's files,
// so a pull request cannot change its own checks.
import {readFileSync, readdirSync, statSync, existsSync, writeFileSync, mkdtempSync, rmSync} from 'node:fs'
import {join, extname, basename, relative} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'

export const OWNER = '128-Computer/community'
export const LIMITS = {song: 200_000, notes: 50_000, cover: 1_000_000, sample: 8_000_000, folder: 30_000_000, samples: 64}
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SAMPLE = /^[a-z0-9_]{1,40}\.(wav|flac|mp3|ogg|m4a)$/
const COVER = /^cover\.(webp|png|jpe?g)$/

// Places a song may load from: its own folder, and the standard sample sets.
export function allowedSources(slug) {
  return [
    `https://raw.githubusercontent.com/${OWNER}/main/songs/${slug}/`,
    `https://cdn.jsdelivr.net/gh/${OWNER}@main/songs/${slug}/`,
    'https://raw.githubusercontent.com/tidalcycles/',
    'https://raw.githubusercontent.com/felixroos/dough-samples/',
    'github:tidalcycles/',
    'https://strudel.cc/',
    'https://128.computer/packs/',
  ]
}

// Things a song never needs. Each one fails the check.
const FORBIDDEN = [
  [/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|RTCPeerConnection/, 'talks to the network directly'],
  [/\bimport\s*\(|\bimport\s+[\w{*]|import\.meta|importScripts|new\s+Worker|SharedWorker|serviceWorker|addModule|createObjectURL|\bBlob\b|data:text|data:application/, 'loads other code'],
  [/\beval\s*\(|\bFunction\s*\(|\bnew\s+Function\b|setTimeout\s*\(\s*['"`]|setInterval\s*\(\s*['"`]/, 'builds code from text'],
  [/localStorage|sessionStorage|indexedDB|caches\s*\.|document\.cookie|cookieStore/, "reads or writes the browser's storage"],
  [/showDirectoryPicker|showOpenFilePicker|showSaveFilePicker|FileSystem\w*Handle|navigator\.storage/, 'touches files on the computer'],
  [/\blocation\b(?!\.origin\b)|window\.open|history\.(push|replace)State|\bdocument\b|innerHTML|outerHTML|insertAdjacent/, 'reaches outside the music into the page'],
  [/postMessage|BroadcastChannel|navigator\.(clipboard|credentials|geolocation|mediaDevices|usb|serial|bluetooth|hid)|Notification|getUserMedia/, 'uses browser features beyond audio'],
  [/\bwindow\s*\[|\bglobalThis\s*\[|\bself\s*\[|\bparent\b|\btop\s*\.|\bopener\b|\bframes\b/, 'reaches the page through a side door'],
  [/\bstudio\s*\.|window\.studio|webaudio\s*\.\s*(soundMap|getSuperdough)/, 'drives the studio itself'],
  [/\batob\s*\(|\bbtoa\s*\(|fromCharCode|fromCodePoint|\\x[0-9a-f]{2}|\\u\{|\\u[0-9a-f]{4}|unescape\s*\(|decodeURI/i, 'hides text in an encoding'],
  [/\bconstructor\b|__proto__|prototype\s*\[|Reflect\s*\.|Proxy\s*\(|Object\s*\.\s*(defineProperty|setPrototypeOf|getOwnPropertyDescriptor)/, 'reaches into JavaScript internals'],
]
// Not forbidden, but a maintainer reads these lines closely before merging.
const REVIEW = [
  [/\[[^\]\n]*[+`][^\]\n]*\]/, 'builds a property name from pieces'],
  [/\[\s*[A-Za-z_$][\w$]*\s*\]\s*[\[(.]/, 'reaches a property through a variable name'],
  [/getAudioContext|AudioContext|audioWorklet/, 'drives Web Audio directly'],
  [/['"`][^'"`\n]{400,}['"`]/, 'has a very long string'],
  [/String\s*\.\s*raw|\.split\s*\(\s*['"`]{2}\s*\)\s*\.\s*reverse/, 'reshapes strings in an unusual way'],
]
const SECRETS = /(ghp_|gho_|ghu_|ghs_|github_pat_)[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9-_]{20,}|AKIA[0-9A-Z]{16}|xox[abpr]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|sfa_[A-Za-z0-9]{16,}/
const HIDDEN = /[​-‏‪-‮⁠-⁤⁦-⁩﻿]/
const MAGIC = {
  wav: b => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE',
  flac: b => b.toString('latin1', 0, 4) === 'fLaC',
  mp3: b => b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0),
  ogg: b => b.toString('latin1', 0, 4) === 'OggS',
  m4a: b => b.toString('latin1', 4, 8) === 'ftyp',
  png: b => b.toString('latin1', 1, 4) === 'PNG',
  jpg: b => b[0] === 0xff && b[1] === 0xd8,
  jpeg: b => b[0] === 0xff && b[1] === 0xd8,
  webp: b => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
}

export function parseHeader(code) {
  const meta = {}
  for (const line of code.split('\n')) {
    const m = line.match(/^\/\/\s*@(\w+)\s+(.*)$/)
    if (!m) { if (line.trim() && !line.startsWith('//')) break; continue }
    if (m[1] === 'section') (meta.sections ??= []).push(m[2].trim())
    else meta[m[1]] = m[2].trim()
  }
  return meta
}

const stripComments = code => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1')

function syntax(code) {
  const dir = mkdtempSync(join(tmpdir(), 'song-'))
  try {
    const file = join(dir, 'song.mjs')
    writeFileSync(file, code)
    const r = spawnSync(process.execPath, ['--check', file], {encoding: 'utf8'})
    if (r.status === 0) return null
    const line = (r.stderr.match(/song\.mjs:(\d+)/) ?? [])[1]
    const why = r.stderr.split('\n').find(l => /Error/.test(l)) ?? 'syntax error'
    return `song.js doesn't parse${line ? ' (line ' + line + ')' : ''}: ${why.trim()}`
  } finally { rmSync(dir, {recursive: true, force: true}) }
}

export function checkSong(root, slug) {
  const errors = [], warnings = [], review = []
  const dir = join(root, 'songs', slug)
  if (!SLUG.test(slug) || slug.length > 48) errors.push(`Folder name "${slug}" must be lowercase words joined by hyphens, at most 48 characters.`)
  if (!existsSync(dir)) return {slug, errors, warnings, deleted: true}
  let total = 0
  const samples = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name), st = statSync(path)
    if (name === 'samples' && st.isDirectory()) {
      for (const s of readdirSync(path)) {
        const p = join(path, s), sst = statSync(p)
        total += sst.size
        if (!sst.isFile() || !SAMPLE.test(s)) { errors.push(`samples/${s}: names are lowercase letters, numbers and _, ending in .wav, .flac, .mp3, .ogg or .m4a.`); continue }
        if (sst.size > LIMITS.sample) errors.push(`samples/${s} is ${mb(sst.size)}; the limit is ${mb(LIMITS.sample)} per file.`)
        if (!MAGIC[extname(s).slice(1)](readFileSync(p).subarray(0, 16))) errors.push(`samples/${s} isn't really a ${extname(s).slice(1)} file.`)
        samples.push(s)
      }
      if (samples.length > LIMITS.samples) errors.push(`${samples.length} samples; the limit is ${LIMITS.samples}.`)
      continue
    }
    total += st.size
    if (!st.isFile()) { errors.push(`${name}: only song.js, notes.md, a cover and samples/ belong in a song folder.`); continue }
    if (name === 'song.js' || name === 'notes.md') continue
    if (COVER.test(name)) {
      if (st.size > LIMITS.cover) errors.push(`${name} is ${mb(st.size)}; the limit is ${mb(LIMITS.cover)}.`)
      if (!MAGIC[extname(name).slice(1)](readFileSync(path).subarray(0, 16))) errors.push(`${name} isn't really an image of that type.`)
      continue
    }
    errors.push(`${name}: only song.js, notes.md, cover.webp|png|jpg and samples/ belong in a song folder.`)
  }
  if (total > LIMITS.folder) errors.push(`The folder is ${mb(total)}; the limit is ${mb(LIMITS.folder)}.`)

  const songPath = join(dir, 'song.js')
  if (!existsSync(songPath)) return {slug, errors: [...errors, 'song.js is missing.'], warnings}
  const buf = readFileSync(songPath)
  if (buf.length > LIMITS.song) errors.push(`song.js is ${mb(buf.length)}; the limit is ${mb(LIMITS.song)}.`)
  const code = buf.toString('utf8')
  if (/\u0000|�/.test(code)) errors.push("song.js isn't plain UTF-8 text.")
  if (HIDDEN.test(code)) errors.push('song.js contains invisible or direction-changing characters.')
  if (SECRETS.test(code)) errors.push('song.js looks like it contains a key or token. Remove it and rotate the key.')
  const meta = parseHeader(code)
  if (!meta.title) errors.push('song.js needs a // @title line at the top.')
  if (!meta.by) errors.push('song.js needs a // @by line at the top (who made it, and the agent if one helped).')
  if (!/setcpm|setcps|@bpm/.test(code)) warnings.push('No tempo: add setcpm(BPM/4) or // @bpm.')
  const bad = syntax(code)
  if (bad) errors.push(bad)
  const body = stripComments(code)
  for (const [re, what] of FORBIDDEN) {
    const m = body.match(re)
    if (m) errors.push(`song.js ${what} (found "${m[0].trim().slice(0, 40)}"). Songs can only make sound.`)
  }
  for (const [re, what] of REVIEW) {
    const m = body.match(re)
    if (m) review.push(`song.js ${what} (line ${body.slice(0, m.index).split('\n').length}).`)
  }
  const allowed = allowedSources(slug)
  for (const m of body.matchAll(/(?:https?:\/\/|github:)[^\s'"`)]+/g)) {
    if (!allowed.some(a => m[0].startsWith(a))) errors.push(`song.js loads from ${m[0].slice(0, 80)}. Put audio in songs/${slug}/samples/ and load it from this repository.`)
  }
  for (const m of body.matchAll(/['"`]([\w./-]+\.(?:wav|flac|mp3|ogg|m4a))['"`]/g)) {
    const file = basename(m[1])
    if (!/^https?:|^github:/.test(m[1]) && !samples.includes(file) && !/location\.origin\s*\+\s*['"`]\/packs\//.test(body)) warnings.push(`song.js uses ${m[1]}, which isn't in samples/. Check it loads from a 128.computer pack.`)
  }
  for (const s of samples) if (!code.includes(s)) warnings.push(`samples/${s} isn't used by song.js.`)

  const notesPath = join(dir, 'notes.md')
  if (existsSync(notesPath)) {
    const notes = readFileSync(notesPath)
    if (notes.length > LIMITS.notes) errors.push(`notes.md is ${mb(notes.length)}; the limit is ${mb(LIMITS.notes)}.`)
    const text = notes.toString('utf8')
    if (/<\s*(script|iframe|object|embed|style|form|link|meta)\b|\son\w+\s*=|javascript:/i.test(text)) errors.push('notes.md contains HTML that could run code. Use plain Markdown.')
    if (HIDDEN.test(text)) errors.push('notes.md contains invisible or direction-changing characters.')
    if (SECRETS.test(text)) errors.push('notes.md looks like it contains a key or token.')
  }
  return {slug, title: meta.title, errors, warnings, review}
}

const mb = n => (n / 1e6).toFixed(n < 1e6 ? 2 : 1) + ' MB'

export function run(root, {changed = null, maintainer = false} = {}) {
  const problems = []
  let slugs
  if (changed) {
    slugs = new Set()
    for (const f of changed) {
      const m = f.match(/^songs\/([^/]+)\//)
      if (m) slugs.add(m[1])
      else if (!maintainer) problems.push(`${f}: pull requests from contributors can only change files under songs/. A maintainer will handle repository files.`)
    }
  } else slugs = new Set(existsSync(join(root, 'songs')) ? readdirSync(join(root, 'songs')).filter(n => statSync(join(root, 'songs', n)).isDirectory()) : [])
  const results = [...slugs].map(s => checkSong(root, s))
  return {problems, results, ok: !problems.length && results.every(r => !r.errors.length)}
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [root = '.', ...args] = process.argv.slice(2)
  const at = args.indexOf('--changed')
  const changed = at >= 0 ? readFileSync(args[at + 1], 'utf8').split('\n').map(s => s.trim()).filter(Boolean) : null
  const {problems, results, ok} = run(root, {changed, maintainer: args.includes('--maintainer')})
  const lines = []
  for (const p of problems) lines.push(`✗ ${p}`)
  for (const r of results) {
    lines.push(`${r.errors.length ? '✗' : '✓'} songs/${r.slug}${r.title ? ' · ' + r.title : ''}${r.deleted ? ' (removed)' : ''}`)
    for (const e of r.errors) lines.push(`  ✗ ${e}`)
    for (const w of r.warnings) lines.push(`  ! ${w}`)
    for (const w of r.review ?? []) lines.push(`  ? Read closely: ${w}`)
  }
  if (!results.length && !problems.length) lines.push('No songs changed.')
  console.log(lines.join('\n'))
  if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, '```\n' + lines.join('\n') + '\n```\n', {flag: 'a'})
  if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `review=${results.some(r => r.review?.length) ? 'yes' : 'no'}\n`, {flag: 'a'})
  process.exit(ok ? 0 : 1)
}
