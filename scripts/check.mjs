#!/usr/bin/env node
// Checks community songs and picks without running them.
//   node scripts/check.mjs <repo> --all
//   node scripts/check.mjs <repo> --changed changed.txt [--maintainer]
// CI runs this file from the main branch against the pull request's files,
// so a pull request cannot change its own checks. Picks are fetched at their
// pinned commit and only read as files: nothing from them is run.
import {readFileSync, readdirSync, statSync, existsSync, writeFileSync, mkdtempSync, mkdirSync, rmSync} from 'node:fs'
import {join, extname, basename, dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync, execFileSync} from 'node:child_process'

export const OWNER = '128-Computer/community'
export const LIMITS = {song: 200_000, notes: 50_000, cover: 1_000_000, sample: 8_000_000, folder: 30_000_000, samples: 64, pickFiles: 5000, pickBytes: 200_000_000}
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SAMPLE = /^[a-z0-9_]{1,40}\.(wav|flac|mp3|ogg|m4a)$/
const COVER = /^cover\.(webp|png|jpe?g)$/
const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/
const SHA = /^[0-9a-f]{40}$/
const SEGMENT = /^[A-Za-z0-9_.-]+$/
const PICK_KEYS = ['repo', 'commit', 'path', 'by', 'note', 'title', 'description']
const TEXT_LIMITS = {by: 80, note: 280, title: 80, description: 500}

const SHARED = [
  'https://raw.githubusercontent.com/tidalcycles/',
  'https://raw.githubusercontent.com/felixroos/dough-samples/',
  'github:tidalcycles/',
  'https://strudel.cc/',
  'https://128.computer/packs/',
  'https://cdn.freesound.org/previews/',
]

// Places a song may load from: its own folder, and the standard sample sets.
export function allowedSources(slug) {
  return [
    `https://raw.githubusercontent.com/${OWNER}/main/songs/${slug}/`,
    `https://cdn.jsdelivr.net/gh/${OWNER}@main/songs/${slug}/`,
    ...SHARED,
  ]
}

// A pick may also load its own repository's files, at the pinned commit only.
export function pickSources(repo, commit) {
  return [
    `https://raw.githubusercontent.com/${repo}/${commit}/`,
    `https://cdn.jsdelivr.net/gh/${repo}@${commit}/`,
    `github:${repo}/${commit}/`,
    ...SHARED,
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
const CONTROL = /[\u0000-\u001f\u007f]/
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
const mb = n => (n / 1e6).toFixed(n < 1e6 ? 2 : 1) + ' MB'
const isDir = p => existsSync(p) && statSync(p).isDirectory()
const isFile = p => existsSync(p) && statSync(p).isFile()
const startsWithAny = (url, list) => list.some(a => url.toLowerCase().startsWith(a.toLowerCase()))

function syntax(code, name) {
  const dir = mkdtempSync(join(tmpdir(), 'song-'))
  try {
    const file = join(dir, 'song.mjs')
    writeFileSync(file, code)
    const r = spawnSync(process.execPath, ['--check', file], {encoding: 'utf8'})
    if (r.status === 0) return null
    const line = (r.stderr.match(/song\.mjs:(\d+)/) ?? [])[1]
    const why = r.stderr.split('\n').find(l => /Error/.test(l)) ?? 'syntax error'
    return `${name} doesn't parse${line ? ' (line ' + line + ')' : ''}: ${why.trim()}`
  } finally { rmSync(dir, {recursive: true, force: true}) }
}

// The checks on a song's code. `allowed` lists where it may load audio from.
export function checkSource(buf, {name = 'song.js', allowed, samples = [], headers = true, audioHint}) {
  const errors = [], warnings = [], review = []
  if (buf.length > LIMITS.song) errors.push(`${name} is ${mb(buf.length)}; the limit is ${mb(LIMITS.song)}.`)
  const code = buf.toString('utf8')
  if (/\u0000|�/.test(code)) errors.push(`${name} isn't plain UTF-8 text.`)
  if (HIDDEN.test(code)) errors.push(`${name} contains invisible or direction-changing characters.`)
  if (SECRETS.test(code)) errors.push(`${name} looks like it contains a key or token. Remove it and rotate the key.`)
  const meta = parseHeader(code)
  if (headers && !meta.title) errors.push(`${name} needs a // @title line at the top.`)
  if (headers && !meta.by) errors.push(`${name} needs a // @by line at the top (who made it, and the agent if one helped).`)
  if (!/setcpm|setcps|@bpm/.test(code)) warnings.push('No tempo: add setcpm(BPM/4) or // @bpm.')
  const bad = syntax(code, name)
  if (bad) errors.push(bad)
  const body = stripComments(code)
  for (const [re, what] of FORBIDDEN) {
    const m = body.match(re)
    if (m) errors.push(`${name} ${what} (found "${m[0].trim().slice(0, 40)}"). Songs can only make sound.`)
  }
  for (const [re, what] of REVIEW) {
    const m = body.match(re)
    if (m) review.push(`${name} ${what} (line ${body.slice(0, m.index).split('\n').length}).`)
  }
  for (const m of body.matchAll(/(?:https?:\/\/|github:)[^\s'"`)]+/g)) {
    if (!startsWithAny(m[0], allowed)) errors.push(`${name} loads from ${m[0].slice(0, 80)}. ${audioHint}`)
  }
  for (const m of body.matchAll(/['"`]([\w./-]+\.(?:wav|flac|mp3|ogg|m4a))['"`]/g)) {
    const file = basename(m[1])
    if (!/^https?:|^github:/.test(m[1]) && !samples.includes(file) && !/location\.origin\s*\+\s*['"`]\/packs\//.test(body)) warnings.push(`${name} uses ${m[1]}, which isn't in samples/. Check it loads from a 128.computer pack.`)
  }
  for (const s of samples) if (!code.includes(s)) warnings.push(`samples/${s} isn't used by ${name}.`)
  return {meta, code, errors, warnings, review}
}

function checkNotes(buf) {
  const errors = []
  if (buf.length > LIMITS.notes) errors.push(`notes.md is ${mb(buf.length)}; the limit is ${mb(LIMITS.notes)}.`)
  const text = buf.toString('utf8')
  if (/<\s*(script|iframe|object|embed|style|form|link|meta)\b|\son\w+\s*=|javascript:/i.test(text)) errors.push('notes.md contains HTML that could run code. Use plain Markdown.')
  if (HIDDEN.test(text)) errors.push('notes.md contains invisible or direction-changing characters.')
  if (SECRETS.test(text)) errors.push('notes.md looks like it contains a key or token.')
  return errors
}

// A song folder: song.js, notes.md, a cover and samples/. With strict, nothing else may be there.
function checkFolder(dir, {strict = true, ...opts}) {
  const errors = [], warnings = []
  let total = 0, notes = null, cover = null
  const samples = []
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name), st = statSync(path)
    if (name === 'samples' && st.isDirectory()) {
      for (const s of readdirSync(path).sort()) {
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
    if (!st.isFile()) { if (strict) errors.push(`${name}: only song.js, notes.md, a cover and samples/ belong in a song folder.`); continue }
    if (name === 'song.js') { total += st.size; continue }
    if (name === 'notes.md') { total += st.size; notes = name; errors.push(...checkNotes(readFileSync(path))); continue }
    if (COVER.test(name)) {
      total += st.size
      cover ??= name
      if (st.size > LIMITS.cover) errors.push(`${name} is ${mb(st.size)}; the limit is ${mb(LIMITS.cover)}.`)
      if (!MAGIC[extname(name).slice(1)](readFileSync(path).subarray(0, 16))) errors.push(`${name} isn't really an image of that type.`)
      continue
    }
    if (strict) { total += st.size; errors.push(`${name}: only song.js, notes.md, cover.webp|png|jpg and samples/ belong in a song folder.`) }
  }
  if (total > LIMITS.folder) errors.push(`The folder is ${mb(total)}; the limit is ${mb(LIMITS.folder)}.`)
  const songPath = join(dir, 'song.js')
  if (!isFile(songPath)) return {errors: [...errors, 'song.js is missing.'], warnings, review: [], meta: {}, samples, notes, cover}
  const src = checkSource(readFileSync(songPath), {...opts, samples})
  return {...src, errors: [...errors, ...src.errors], warnings: [...warnings, ...src.warnings], samples, notes, cover}
}

export function checkSong(root, slug) {
  const errors = []
  const dir = join(root, 'songs', slug)
  if (!SLUG.test(slug) || slug.length > 48) errors.push(`Folder name "${slug}" must be lowercase words joined by hyphens, at most 48 characters.`)
  if (!existsSync(dir)) return {slug, errors, warnings: [], deleted: true}
  const r = checkFolder(dir, {allowed: allowedSources(slug), audioHint: `Put audio in songs/${slug}/samples/ and load it from this repository.`})
  return {slug, title: r.meta.title, meta: r.meta, errors: [...errors, ...r.errors], warnings: r.warnings, review: r.review, notes: r.notes, cover: r.cover, samples: r.samples}
}

// Picks: songs that live in someone else's public repository, pinned to a commit.

function textProblem(key, v) {
  if (typeof v !== 'string') return `"${key}" must be text.`
  if (key === 'by' && !v.trim()) return '"by" must say who made it.'
  if (v.length > TEXT_LIMITS[key]) return `"${key}" is ${v.length} characters; the limit is ${TEXT_LIMITS[key]}.`
  if (HIDDEN.test(v) || CONTROL.test(v)) return `"${key}" contains invisible or control characters.`
  if (SECRETS.test(v)) return `"${key}" looks like it contains a key or token.`
  return null
}

export function checkPickEntry(id, entry) {
  const errors = []
  if (!SLUG.test(id) || id.length > 40) errors.push(`Pick id "${id}" must be lowercase words joined by hyphens, at most 40 characters.`)
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [...errors, 'The pick must be a JSON object.']
  for (const k of Object.keys(entry)) if (!PICK_KEYS.includes(k)) errors.push(`Unknown field "${k}". Fields are ${PICK_KEYS.join(', ')}.`)
  const {repo, commit, path} = entry
  const name = typeof repo === 'string' ? repo.split('/')[1] : ''
  if (typeof repo !== 'string' || !REPO.test(repo) || name === '.' || name === '..' || name.endsWith('.git')) errors.push('"repo" must be owner/name of a GitHub repository.')
  if (typeof commit !== 'string' || !SHA.test(commit)) errors.push('"commit" must be a full 40-character commit SHA in lowercase.')
  if (typeof path !== 'string') errors.push('"path" must be text: a .js file, a folder, or "" for the whole repository.')
  else if (path !== '' && (path.length > 200 || path.split('/').some(s => !SEGMENT.test(s) || s === '.' || s === '..' || s === '.git'))) errors.push(`"path" must be a plain relative path (letters, numbers, . _ - and /), not "${path.slice(0, 80)}".`)
  if (entry.by === undefined) errors.push('"by" is required: who made it.')
  for (const k of ['by', 'note', 'title', 'description']) {
    if (entry[k] === undefined) continue
    const p = textProblem(k, entry[k])
    if (p) errors.push(p)
  }
  return errors
}

export const pickKind = entry => entry.path.endsWith('.js') ? 'song' : 'collection'
export const nameSlug = name => name.toLowerCase().replace(/\.js$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
const tidy = s => s.replace(HIDDEN, '').replace(CONTROL, ' ').trim().slice(0, 100)
const prettify = name => (name.replace(/\.js$/, '').replace(/[-_]+/g, ' ').trim() || name).replace(/^\w/, c => c.toUpperCase())

function quotedTitle(code) {
  for (const line of code.split('\n').slice(0, 3)) {
    const m = line.match(/^\/\/\s*["“]([^"”]{1,80})["”]/)
    if (m) return m[1]
  }
  return null
}

const authEnv = token => ({
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
  GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from('x-access-token:' + token).toString('base64')}`,
})

// Copies the regular files under `path` at `commit` into a new folder. Symlinks,
// submodules, LFS and filters are skipped: blobs are read straight from git.
export function fetchCommit(repo, commit, {path = '', token, gitBase = 'https://github.com/'} = {}) {
  if (!REPO.test(repo) || !SHA.test(commit)) throw new Error('bad repo or commit')
  const work = mkdtempSync(join(tmpdir(), 'pick-'))
  const gitDir = join(work, 'git'), tree = join(work, 'tree')
  const cleanup = () => rmSync(work, {recursive: true, force: true})
  const baseEnv = {...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1', GIT_LITERAL_PATHSPECS: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_ASKPASS: 'true'}
  delete baseEnv.GIT_CONFIG_COUNT
  const git = (args, {env = {}, encoding = 'utf8', input} = {}) =>
    execFileSync('git', ['--git-dir', gitDir, '-c', 'core.hooksPath=/dev/null', '-c', 'protocol.version=2', ...args], {env: {...baseEnv, ...env}, encoding, input, maxBuffer: LIMITS.pickBytes + 1e7, stdio: ['pipe', 'pipe', 'pipe']})
  try {
    execFileSync('git', ['init', '-q', '--bare', gitDir], {env: baseEnv, stdio: 'ignore'})
    const url = `${gitBase}${repo}.git`
    const pull = env => git(['fetch', '-q', '--depth', '1', '--no-tags', url, commit], {env})
    try {
      pull(token && gitBase.startsWith('https://github.com/') ? authEnv(token) : {})
    } catch (e) {
      if (!token) throw e
      pull({})
    }
    if (git(['rev-parse', `${commit}^{commit}`]).trim() !== commit) throw new Error('the fetched commit does not match')
    const date = git(['log', '-1', '--format=%cI', commit]).trim()
    const listing = git(['ls-tree', '-r', '-l', '-z', '--full-tree', commit, ...(path ? ['--', path] : [])])
    const files = []
    let bytes = 0
    for (const rec of listing.split('\0').filter(Boolean)) {
      const m = rec.match(/^(\d+) (\w+) ([0-9a-f]+)\s+(-|\d+)\t([\s\S]+)$/)
      if (!m || m[2] !== 'blob' || (m[1] !== '100644' && m[1] !== '100755')) continue
      const rel = m[5]
      if (rel.split('/').some(s => !s || s === '.' || s === '..' || s.toLowerCase() === '.git')) continue
      const size = Number(m[4])
      if (size > LIMITS.folder) continue
      bytes += size
      files.push({sha: m[3], rel, size})
      if (files.length > LIMITS.pickFiles || bytes > LIMITS.pickBytes) throw new Error(`more than ${LIMITS.pickFiles} files or ${mb(LIMITS.pickBytes)} under "${path}"`)
    }
    mkdirSync(tree)
    if (files.length) {
      const out = git(['cat-file', '--batch'], {encoding: null, input: files.map(f => f.sha).join('\n') + '\n'})
      let at = 0
      for (const f of files) {
        const nl = out.indexOf(0x0a, at)
        const [sha, type, size] = out.toString('latin1', at, nl).split(' ')
        if (sha !== f.sha || type !== 'blob') throw new Error('unexpected output from git')
        const start = nl + 1, end = start + Number(size)
        const dest = join(tree, ...f.rel.split('/'))
        mkdirSync(dirname(dest), {recursive: true})
        writeFileSync(dest, out.subarray(start, end))
        at = end + 1
      }
    }
    return {dir: tree, date, cleanup}
  } catch (e) {
    cleanup()
    const msg = String(e.stderr || e.message || e).split('\n').map(s => s.trim()).filter(Boolean).pop() ?? 'fetch failed'
    throw new Error(msg.replace(/^fatal:\s*/, '').slice(0, 200))
  }
}

// The songs a pick names, in a fetched tree.
export function listPickSongs(id, entry, tree) {
  const base = join(tree, ...entry.path.split('/').filter(Boolean))
  if (pickKind(entry) === 'song') {
    if (!isFile(base)) return {error: `${entry.path} isn't a file at commit ${entry.commit.slice(0, 7)}.`}
    return {songs: [{slug: id, name: basename(entry.path), path: entry.path, file: base}]}
  }
  if (!isDir(base)) return {error: `${entry.path || 'The repository root'} isn't a folder at commit ${entry.commit.slice(0, 7)}.`}
  const prefix = entry.path ? entry.path + '/' : ''
  const songs = []
  for (const name of readdirSync(base).sort()) {
    const p = join(base, name)
    if (name.endsWith('.js') && isFile(p)) songs.push({slug: `${id}-${nameSlug(name)}`, name, path: prefix + name, file: p})
    else if (isDir(p) && isFile(join(p, 'song.js'))) songs.push({slug: `${id}-${nameSlug(name)}`, name, path: `${prefix}${name}/song.js`, folder: p, dir: prefix + name})
  }
  return {songs}
}

function checkPickSong(song, id, entry) {
  const opts = {allowed: pickSources(entry.repo, entry.commit), headers: false, audioHint: `Load audio from ${entry.repo} at commit ${entry.commit.slice(0, 7)}, or a shared sample set.`}
  const r = song.folder ? checkFolder(song.folder, {...opts, strict: false}) : checkSource(readFileSync(song.file), {...opts, name: song.name})
  const errors = [...r.errors]
  if (!SLUG.test(song.slug) || song.slug.length > 80) errors.unshift(`"${song.name}" doesn't make a usable slug ("${song.slug}"). Rename it with letters and numbers.`)
  const single = pickKind(entry) === 'song'
  const title = tidy(r.meta.title || quotedTitle(r.code ?? '') || (single && entry.title) || prettify(song.folder ? song.name : song.name.replace(/\.js$/, '')))
  return {
    slug: song.slug, path: song.path, title, by: tidy(r.meta.by || entry.by), meta: r.meta,
    errors, warnings: r.warnings, review: r.review,
    notes: song.folder && r.notes ? `${song.dir}/${r.notes}` : null,
    cover: song.folder && r.cover ? `${song.dir}/${r.cover}` : null,
    samples: r.samples?.length ?? 0,
  }
}

// Fetches a pick and checks every song in it. `commit` checks a different commit than the entry's;
// `listOnly` just lists the songs' slugs.
export function checkPick(id, entry, {token, gitBase, commit, listOnly = false} = {}) {
  const e = commit ? {...entry, commit} : entry
  const out = {id, entry: e, kind: null, errors: checkPickEntry(id, e), warnings: [], songs: [], date: null}
  if (out.errors.length) return out
  out.kind = pickKind(e)
  let fetched
  try { fetched = fetchCommit(e.repo, e.commit, {path: e.path, token, gitBase}) } catch (err) {
    out.errors.push(`Couldn't fetch ${e.repo} at ${e.commit.slice(0, 7)}: ${err.message}`)
    return out
  }
  try {
    out.date = fetched.date
    const listed = listPickSongs(id, e, fetched.dir)
    if (listed.error) { out.errors.push(listed.error); return out }
    if (!listed.songs.length) out.errors.push(`No songs in ${e.path || 'the repository root'}: a collection needs top-level .js files or <name>/song.js folders.`)
    out.songs = listed.songs.map(s => listOnly ? {slug: s.slug, path: s.path, title: s.name, errors: [], warnings: []} : checkPickSong(s, id, e))
  } finally { fetched.cleanup() }
  return out
}

// A pick passes if its entry is sound and, for a single song, the song passes;
// a collection needs at least one passing song (the others are left out).
export const pickOk = p => !p.errors.length && (p.kind === 'collection' ? p.songs.some(s => !s.errors.length) : p.songs.every(s => !s.errors.length))

function readJson(root, file) {
  const path = join(root, file)
  if (!existsSync(path)) return {value: null}
  try { return {value: JSON.parse(readFileSync(path, 'utf8'))} } catch (e) { return {value: null, error: `${file} isn't valid JSON: ${e.message}`} }
}

export function loadReserved(root) {
  const {value, error} = readJson(root, 'reserved.json')
  if (error) return {slugs: [], errors: [error]}
  if (value === null) return {slugs: [], errors: []}
  const errors = []
  const list = Array.isArray(value?.slugs) ? value.slugs : (errors.push('reserved.json must look like {"slugs": ["demo", ...]}.'), [])
  const slugs = list.filter(s => typeof s === 'string' && SLUG.test(s))
  if (slugs.length !== list.length) errors.push('reserved.json: every slug must be lowercase words joined by hyphens.')
  if (new Set(slugs).size !== slugs.length) errors.push('reserved.json lists a slug twice.')
  return {slugs, errors}
}

export function loadFeatured(root) {
  const {value, error} = readJson(root, 'featured.json')
  if (error) return {songs: [], collections: [], errors: [error]}
  if (value === null) return {songs: [], collections: [], errors: []}
  const errors = []
  const field = k => {
    const v = value?.[k] ?? []
    if (!Array.isArray(v) || v.some(s => typeof s !== 'string' || !SLUG.test(s))) { errors.push(`featured.json: "${k}" must be a list of slugs.`); return [] }
    if (new Set(v).size !== v.length) errors.push(`featured.json lists the same ${k === 'songs' ? 'song' : 'collection'} twice.`)
    return v
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {songs: [], collections: [], errors: ['featured.json must look like {"songs": [...], "collections": [...]}.']}
  for (const k of Object.keys(value)) if (k !== 'songs' && k !== 'collections') errors.push(`featured.json: unknown field "${k}".`)
  return {songs: field('songs'), collections: field('collections'), errors}
}

export function loadPicks(root) {
  const dir = join(root, 'picks')
  if (!isDir(dir)) return []
  return readdirSync(dir).sort().filter(n => n !== 'README.md').map(name => {
    const file = `picks/${name}`
    if (!name.endsWith('.json') || !isFile(join(dir, name))) return {id: name, file, entry: null, errors: [`${file}: picks/ only holds <id>.json files.`]}
    const id = name.slice(0, -5)
    const {value, error} = readJson(root, file)
    return {id, file, entry: value, errors: error ? [error] : checkPickEntry(id, value)}
  })
}

export const localSongs = root => isDir(join(root, 'songs')) ? readdirSync(join(root, 'songs')).filter(n => isDir(join(root, 'songs', n))).sort() : []

// Who claims each slug: reserved.json, a copied song, or a song from a pick.
export function slugOwners(reserved, songs, picks) {
  const owners = new Map()
  const own = (slug, who) => owners.set(slug, [...(owners.get(slug) ?? []), who])
  for (const s of reserved) own(s, 'reserved.json')
  for (const s of songs) own(s, `songs/${s}`)
  for (const p of picks) for (const s of p.songs) own(s.slug, `picks/${p.id}.json (${s.path})`)
  return owners
}

export function run(root, {changed = null, maintainer = false, token, gitBase} = {}) {
  const problems = []
  const focus = {songs: new Set(), picks: new Set(), lists: !changed}
  if (changed) {
    for (const f of changed) {
      const song = f.match(/^songs\/([^/]+)\//), pick = f.match(/^picks\/([^/]+)\.json$/)
      if (song) { focus.songs.add(song[1]); continue }
      if (!maintainer) { problems.push(`${f}: pull requests from contributors can only change files under songs/. A maintainer will handle repository files.`); continue }
      if (pick) focus.picks.add(pick[1])
      else if (f.startsWith('picks/') && f !== 'picks/README.md') problems.push(`${f}: picks/ only holds <id>.json files.`)
      else if (f === 'featured.json' || f === 'reserved.json') focus.lists = true
    }
  } else {
    for (const s of localSongs(root)) focus.songs.add(s)
    for (const p of loadPicks(root)) focus.picks.add(p.id)
  }

  const reserved = loadReserved(root), featured = loadFeatured(root)
  if (focus.lists) problems.push(...reserved.errors, ...featured.errors)
  const results = [...focus.songs].sort().map(s => checkSong(root, s))
  const entries = loadPicks(root)
  const picks = entries.map(p => {
    const inFocus = focus.picks.has(p.id)
    if (p.errors.length) return {id: p.id, entry: p.entry, kind: null, errors: p.errors, warnings: [], songs: [], focus: inFocus}
    return {...checkPick(p.id, p.entry, {token, gitBase, listOnly: !inFocus && !focus.lists}), focus: inFocus}
  })
  for (const id of focus.picks) if (!entries.some(p => p.id === id)) picks.push({id, deleted: true, errors: [], warnings: [], songs: [], focus: true})

  const owners = slugOwners(reserved.slugs, localSongs(root), picks)
  const clash = (slug, self) => {
    const others = (owners.get(slug) ?? []).filter(o => o !== self)
    return others.length ? `The slug "${slug}" is already taken by ${others.join(', ')}. Pick another name.` : null
  }
  for (const r of results) {
    if (r.deleted) continue
    const c = clash(r.slug, `songs/${r.slug}`)
    if (c) r.errors.push(c)
  }
  for (const p of picks) {
    for (const s of p.songs) {
      const c = clash(s.slug, `picks/${p.id}.json (${s.path})`)
      if (c) s.errors.push(c)
    }
  }
  if (changed && focus.lists) {
    for (const [slug, who] of owners) if (who.length > 1) problems.push(`The slug "${slug}" is claimed by ${who.join(' and ')}.`)
  }
  const unlisted = picks.filter(p => !p.focus && p.errors.length)
  const notes = unlisted.map(p => `picks/${p.id}.json couldn't be read, so slug clashes with it weren't checked: ${p.errors[0]}`)

  if (focus.lists) {
    const passing = new Set([
      ...localSongs(root).filter(s => !results.find(r => r.slug === s)?.errors.length),
      ...picks.flatMap(p => p.songs.filter(s => !s.errors.length).map(s => s.slug)),
    ])
    for (const s of featured.songs) if (!passing.has(s)) problems.push(`featured.json features the song "${s}", which isn't a song that passes the checks.`)
    for (const c of featured.collections) if (!picks.some(p => p.id === c && p.kind === 'collection' && pickOk(p))) problems.push(`featured.json features the collection "${c}", which isn't a pick of a folder that passes the checks.`)
  }

  const shown = picks.filter(p => p.focus)
  return {problems, notes, results, picks: shown, ok: !problems.length && results.every(r => !r.errors.length) && shown.every(p => p.deleted || pickOk(p))}
}

export function formatPick(p) {
  const lines = []
  if (p.deleted) return [`✓ picks/${p.id}.json (removed)`]
  const where = p.entry?.repo ? ` · ${p.entry.repo}@${String(p.entry.commit).slice(0, 7)}${p.entry.path ? ' ' + p.entry.path : ''}` : ''
  const pass = p.songs.filter(s => !s.errors.length).length
  const what = p.kind === 'collection' ? ` (collection: ${pass} of ${p.songs.length} songs pass)` : ''
  lines.push(`${pickOk(p) ? '✓' : '✗'} picks/${p.id}.json${where}${what}`)
  for (const e of p.errors) lines.push(`  ✗ ${e}`)
  for (const s of p.songs) {
    const left = s.errors.length && p.kind === 'collection' ? ' (left out)' : ''
    lines.push(`  ${s.errors.length ? '✗' : '✓'} ${s.slug} · ${s.title}${left}`)
    for (const e of s.errors) lines.push(`    ✗ ${e}`)
    for (const w of s.warnings) lines.push(`    ! ${w}`)
    for (const w of s.review ?? []) lines.push(`    ? Read closely: ${w}`)
  }
  return lines
}

export function format({problems, notes = [], results, picks}) {
  const lines = []
  for (const p of problems) lines.push(`✗ ${p}`)
  for (const r of results) {
    lines.push(`${r.errors.length ? '✗' : '✓'} songs/${r.slug}${r.title ? ' · ' + r.title : ''}${r.deleted ? ' (removed)' : ''}`)
    for (const e of r.errors) lines.push(`  ✗ ${e}`)
    for (const w of r.warnings) lines.push(`  ! ${w}`)
    for (const w of r.review ?? []) lines.push(`  ? Read closely: ${w}`)
  }
  for (const p of picks) lines.push(...formatPick(p))
  for (const n of notes) lines.push(`! ${n}`)
  if (!results.length && !picks.length && !problems.length) lines.push('No songs changed.')
  return lines
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [root = '.', ...args] = process.argv.slice(2)
  const at = args.indexOf('--changed')
  const changed = at >= 0 ? readFileSync(args[at + 1], 'utf8').split('\n').map(s => s.trim()).filter(Boolean) : null
  const out = run(root, {changed, maintainer: args.includes('--maintainer'), token: process.env.GITHUB_TOKEN || undefined})
  const lines = format(out)
  console.log(lines.join('\n'))
  if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, '```\n' + lines.join('\n') + '\n```\n', {flag: 'a'})
  const review = out.results.some(r => r.review?.length) || out.picks.some(p => p.songs.some(s => s.review?.length))
  if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `review=${review ? 'yes' : 'no'}\n`, {flag: 'a'})
  process.exit(out.ok ? 0 : 1)
}
