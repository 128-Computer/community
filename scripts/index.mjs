#!/usr/bin/env node
// Writes index.json (version 2): copied songs and picks, with what's featured.
//   node scripts/index.mjs [repo] > index.json
// Songs that fail the checks are left out and listed on stderr and in the step summary.
import {writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {OWNER, checkSong, checkPick, loadPicks, loadFeatured, loadReserved, localSongs} from './check.mjs'

const RANK = {reserved: 0, songs: 1, picks: 2}

export function buildIndex(root, {token, gitBase, now = new Date()} = {}) {
  const git = (...args) => { try { return execFileSync('git', ['-C', root, ...args], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim() } catch { return '' } }
  const dates = path => git('log', '--format=%cI', '--', path).split('\n').filter(Boolean).map(iso)
  const commit = git('rev-parse', 'HEAD') || null
  const [owner, repo] = OWNER.split('/')
  const skipped = []
  const featured = loadFeatured(root), reserved = loadReserved(root)
  for (const e of [...featured.errors, ...reserved.errors]) skipped.push({what: 'lists', why: [e]})
  const candidates = reserved.slugs.map(slug => ({slug, from: 'reserved'}))

  for (const slug of localSongs(root)) {
    const r = checkSong(root, slug)
    if (r.errors.length) { skipped.push({what: `songs/${slug}`, why: r.errors}); continue }
    const d = dates(`songs/${slug}`)
    candidates.push({slug, from: 'songs', song: {
      ...header(r.meta, r.meta.title, r.meta.by),
      collection: null, note: null,
      source: {owner, repo, commit, path: `songs/${slug}/song.js`},
      notes: r.notes ? `songs/${slug}/${r.notes}` : null,
      cover: r.cover ? `songs/${slug}/${r.cover}` : null,
      samples: r.samples.length,
      added: d.at(-1) ?? null, updated: d[0] ?? null,
    }})
  }

  const collections = []
  for (const p of loadPicks(root)) {
    if (p.errors.length) { skipped.push({what: p.file, why: p.errors}); continue }
    const r = checkPick(p.id, p.entry, {token, gitBase})
    if (r.errors.length) { skipped.push({what: p.file, why: r.errors}); continue }
    const [o, n] = p.entry.repo.split('/')
    const d = dates(p.file)
    const added = d.at(-1) ?? iso(r.date), updated = d[0] ?? iso(r.date)
    const isCollection = r.kind === 'collection'
    const slugs = []
    for (const s of r.songs) {
      if (s.errors.length) { skipped.push({what: `${p.file}: ${s.path}`, why: s.errors}); continue }
      slugs.push(s.slug)
      candidates.push({slug: s.slug, from: 'picks', label: `${p.file}: ${s.path}`, song: {
        ...header(s.meta, s.title, s.by),
        collection: isCollection ? p.id : null, note: isCollection ? null : p.entry.note ?? null,
        source: {owner: o, repo: n, commit: p.entry.commit, path: s.path},
        notes: s.notes, cover: s.cover, samples: s.samples,
        added, updated,
      }})
    }
    if (isCollection) collections.push({
      id: p.id, title: p.entry.title ?? p.id, by: p.entry.by, description: p.entry.description ?? '', note: p.entry.note ?? null,
      source: {owner: o, repo: n, commit: p.entry.commit, path: p.entry.path},
      songs: slugs, added, updated,
    })
  }

  // A slug belongs to reserved.json first, then a copied song, then a pick. Ties lose.
  const bySlug = new Map()
  for (const c of candidates) bySlug.set(c.slug, [...(bySlug.get(c.slug) ?? []), c])
  const songs = []
  for (const [slug, list] of bySlug) {
    const best = Math.min(...list.map(c => RANK[c.from]))
    const top = list.filter(c => RANK[c.from] === best)
    for (const c of list) {
      if (!c.song) continue
      if (c.from === 'reserved' || top.length > 1 || !top.includes(c)) {
        const by = list.filter(x => x !== c).map(x => x.from === 'reserved' ? 'reserved.json' : x.label ?? `songs/${x.slug}`)
        skipped.push({what: c.label ?? `songs/${slug}`, why: [`The slug "${slug}" is also claimed by ${by.join(', ')}.`]})
        continue
      }
      songs.push({slug, ...c.song})
    }
  }
  const listed = new Set(songs.map(s => s.slug))
  for (const c of collections) c.songs = c.songs.filter(s => listed.has(s))
  const shown = collections.filter(c => {
    if (c.songs.length) return true
    skipped.push({what: `picks/${c.id}.json`, why: ['No songs in this collection pass the checks.']})
    return false
  })
  const shownIds = new Set(shown.map(c => c.id))
  for (const s of songs) if (s.collection && !shownIds.has(s.collection)) s.collection = null

  for (const s of featured.songs) if (!listed.has(s)) skipped.push({what: 'featured.json', why: [`The featured song "${s}" isn't in the index.`]})
  for (const c of featured.collections) if (!shownIds.has(c)) skipped.push({what: 'featured.json', why: [`The featured collection "${c}" isn't in the index.`]})
  const order = (list, key, featuredList) => {
    const at = new Map(featuredList.map((s, i) => [s, i]))
    for (const x of list) x.featured = at.has(x[key])
    return list.sort((a, b) => (at.get(a[key]) ?? Infinity) - (at.get(b[key]) ?? Infinity) || String(b.added).localeCompare(String(a.added)) || a[key].localeCompare(b[key]))
  }

  const index = {
    version: 2,
    commit,
    generated: iso(now),
    songs: order(songs, 'slug', featured.songs).map(({slug, featured: f, ...rest}) => ({slug, ...pickFields(rest, f)})),
    collections: order(shown, 'id', featured.collections).map(({id, title, by, description, note, featured: f, source, songs: list, added, updated}) => ({id, title, by, description, note, featured: f, source, songs: list, added, updated})),
  }
  return {index, skipped}
}

const iso = d => d ? new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z') : null

function header(meta, title, by) {
  return {
    title, by,
    genre: meta.genre ?? '', bpm: Number(meta.bpm) || null, key: meta.key ?? '', bars: Number(meta.bars) || null,
    description: meta.description ?? '', remix: meta.remix ?? null,
  }
}

function pickFields(s, featured) {
  const {title, by, genre, bpm, key, bars, description, remix, collection, note, source, notes, cover, samples, added, updated} = s
  return {title, by, genre, bpm, key, bars, description, remix, featured, collection, note, source, notes, cover, samples, added, updated}
}

export function summary({index, skipped}) {
  const lines = [`## Community index`, '', `${index.songs.length} songs and ${index.collections.length} collections listed.`, '']
  if (skipped.length) {
    lines.push(`### Left out (${skipped.length})`, '')
    for (const s of skipped) lines.push(`- \`${s.what}\`: ${s.why.join(' ').replace(/[\r\n]+/g, ' ')}`)
    lines.push('')
  }
  return lines.join('\n')
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const built = buildIndex(process.argv[2] ?? '.', {token: process.env.GITHUB_TOKEN || undefined})
  for (const s of built.skipped) console.error(`skip ${s.what}: ${s.why.join(' ')}`)
  if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, summary(built) + '\n', {flag: 'a'})
  process.stdout.write(JSON.stringify(built.index, null, 2) + '\n')
}
