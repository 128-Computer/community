// node --test test/
// Network tests fetch eefano/strudel-songs-collection; set NO_NETWORK=1 to skip them.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync} from 'node:fs'
import {join, dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {checkPickEntry, checkPick, checkSource, pickSources, pickOk, run} from '../scripts/check.mjs'
import {buildIndex} from '../scripts/index.mjs'
import {planBumps} from '../scripts/bump.mjs'

const SHA = 'a'.repeat(40)
const env = {...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com'}
const tmp = () => mkdtempSync(join(tmpdir(), 'community-test-'))
const write = (root, files) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), {recursive: true})
    writeFileSync(join(root, path), typeof text === 'string' ? text : JSON.stringify(text, null, 2))
  }
}
const commit = (dir, files) => {
  const g = (...a) => execFileSync('git', ['-C', dir, ...a], {encoding: 'utf8', env}).trim()
  mkdirSync(dir, {recursive: true})
  g('init', '-q', '-b', 'main')
  g('config', 'uploadpack.allowAnySHA1InWant', 'true')
  write(dir, files)
  g('add', '-A')
  g('commit', '-qm', 'songs')
  return g('rev-parse', 'HEAD')
}
const song = (title, body = 's("bd sd")') => `// @title ${title}\n// @by Alice\nsetcpm(120/4)\n${body}\n`

// An upstream "GitHub" of local repositories, fetched over file://.
const hub = tmp()
const gitBase = `file://${hub}/`
const tunes = join(hub, 'alice', 'tunes.git')
const tunesSha = commit(tunes, {
  'songs/a.js': song('Song A'),
  'songs/b/song.js': song('Song B'),
  'songs/b/notes.md': 'Liner notes.',
  'songs/b/README.md': 'Extra files in someone else\'s repo are ignored.',
  'songs/bad.js': song('Bad', 'fetch("https://example.com")'),
  'songs/plain.js': '// "Plain Tune"\nsetcpm(90/4)\nnote("c e g").s("piano")\n',
  'songs/helpers/util.js': 'export const x = 1\n',
  'evil.js': song('Evil', 'const v = localStorage.getItem("k")\ns("bd")'),
  'README.md': '# tunes',
})
symlinkSync('/etc/passwd', join(tunes, 'songs', 'link.js'))
execFileSync('git', ['-C', tunes, 'add', '-A'], {env})
execFileSync('git', ['-C', tunes, 'commit', '-qm', 'link'], {env})
const tunesSha2 = execFileSync('git', ['-C', tunes, 'rev-parse', 'HEAD'], {encoding: 'utf8'}).trim()

test('pick entries: valid and invalid', () => {
  const ok = {repo: 'alice/tunes', commit: SHA, path: 'songs/a.js', by: 'Alice', note: 'Lovely.'}
  assert.deepEqual(checkPickEntry('alice-a', ok), [])
  assert.deepEqual(checkPickEntry('alice-root', {...ok, path: ''}), [])
  const bad = (id, entry, pattern) => assert.ok(checkPickEntry(id, entry).some(e => pattern.test(e)), `${JSON.stringify(entry)} should fail with ${pattern}`)
  bad('Alice', ok, /Pick id/)
  bad('a'.repeat(41), ok, /Pick id/)
  bad('x', {...ok, repo: 'alice'}, /"repo"/)
  bad('x', {...ok, repo: 'alice/tunes/extra'}, /"repo"/)
  bad('x', {...ok, repo: 'alice/..'}, /"repo"/)
  bad('x', {...ok, repo: 'https://github.com/alice/tunes'}, /"repo"/)
  bad('x', {...ok, commit: 'abc1234'}, /40-character/)
  bad('x', {...ok, commit: 'A'.repeat(40)}, /40-character/)
  bad('x', {...ok, path: '../secrets.js'}, /"path"/)
  bad('x', {...ok, path: '/etc/passwd'}, /"path"/)
  bad('x', {...ok, path: 'songs//a.js'}, /"path"/)
  bad('x', {...ok, path: '.git/config'}, /"path"/)
  bad('x', {...ok, path: 'songs\\a.js'}, /"path"/)
  bad('x', {...ok, path: undefined}, /"path"/)
  bad('x', {...ok, by: undefined}, /"by" is required/)
  bad('x', {...ok, by: '  '}, /"by" must say/)
  bad('x', {...ok, note: 'x'.repeat(281)}, /limit is 280/)
  bad('x', {...ok, note: 'hi\u202ethere'}, /invisible/)
  bad('x', {...ok, stars: 5}, /Unknown field "stars"/)
  bad('x', [ok], /JSON object/)
})

test('a pick may load audio only from its own repository at the pinned commit', () => {
  const allowed = pickSources('alice/tunes', SHA)
  const check = url => checkSource(Buffer.from(`setcpm(1)\nsamples({k: 'k.wav'}, '${url}')\n`), {allowed, headers: false, audioHint: ''}).errors
  assert.deepEqual(check(`https://raw.githubusercontent.com/alice/tunes/${SHA}/samples/`), [])
  assert.deepEqual(check(`https://cdn.jsdelivr.net/gh/alice/tunes@${SHA}/samples/`), [])
  assert.deepEqual(check(`github:alice/tunes/${SHA}/samples/`), [])
  assert.deepEqual(check('https://raw.githubusercontent.com/tidalcycles/Dirt-Samples/master/'), [])
  assert.equal(check('https://raw.githubusercontent.com/alice/tunes/main/samples/').length, 1)
  assert.equal(check(`https://raw.githubusercontent.com/alice/other/${SHA}/`).length, 1)
  assert.deepEqual(check('https://cdn.freesound.org/previews/1/1.mp3'), [])
  assert.equal(check('https://freesound.org/apiv2/sounds/1/').length, 1)
})

test('a collection lists top-level .js files and <name>/song.js folders, and leaves out failures', () => {
  const p = checkPick('tunes', {repo: 'alice/tunes', commit: tunesSha2, path: 'songs', by: 'Alice'}, {gitBase})
  assert.deepEqual(p.errors, [])
  assert.equal(p.kind, 'collection')
  assert.deepEqual(p.songs.map(s => s.slug), ['tunes-a', 'tunes-b', 'tunes-bad', 'tunes-plain'])
  const by = Object.fromEntries(p.songs.map(s => [s.slug, s]))
  assert.deepEqual(by['tunes-a'].errors, [])
  assert.equal(by['tunes-b'].notes, 'songs/b/notes.md')
  assert.equal(by['tunes-b'].path, 'songs/b/song.js')
  assert.match(by['tunes-bad'].errors.join(), /talks to the network/)
  assert.equal(by['tunes-plain'].title, 'Plain Tune')
  assert.equal(by['tunes-plain'].by, 'Alice')
  assert.ok(pickOk(p), 'a collection passes when at least one song passes')
})

test('a single-song pick with a forbidden pattern fails', () => {
  const p = checkPick('evil', {repo: 'alice/tunes', commit: tunesSha, path: 'evil.js', by: 'Alice'}, {gitBase})
  assert.equal(p.kind, 'song')
  assert.deepEqual(p.songs.map(s => s.slug), ['evil'])
  assert.match(p.songs[0].errors.join(), /storage/)
  assert.equal(pickOk(p), false)
})

test('a pick at a missing commit or path fails cleanly', () => {
  assert.match(checkPick('x', {repo: 'alice/tunes', commit: SHA, path: 'songs', by: 'A'}, {gitBase}).errors.join(), /Couldn't fetch/)
  assert.match(checkPick('x', {repo: 'alice/tunes', commit: tunesSha, path: 'nope.js', by: 'A'}, {gitBase}).errors.join(), /isn't a file/)
  assert.match(checkPick('x', {repo: 'alice/tunes', commit: tunesSha, path: 'songs/link.js', by: 'A'}, {gitBase}).errors.join(), /isn't a file/)
})

function community(files) {
  const root = tmp()
  commit(root, files)
  return root
}

test('slugs are unique across copied songs, pick songs and reserved.json', () => {
  const root = community({
    'songs/demo/song.js': song('Demo'),
    'songs/tunes-a/song.js': song('Clash'),
    'songs/fine/song.js': song('Fine'),
    'picks/tunes.json': {repo: 'alice/tunes', commit: tunesSha, path: 'songs', by: 'Alice'},
    'reserved.json': {slugs: ['demo', 'iron-bend']},
  })
  const out = run(root, {gitBase})
  const r = Object.fromEntries(out.results.map(x => [x.slug, x]))
  assert.match(r.demo.errors.join(), /already taken by reserved\.json/)
  assert.match(r['tunes-a'].errors.join(), /already taken by picks\/tunes\.json/)
  assert.deepEqual(r.fine.errors, [])
  const a = out.picks[0].songs.find(s => s.slug === 'tunes-a')
  assert.match(a.errors.join(), /already taken by songs\/tunes-a/)
  assert.equal(out.ok, false)

  const changed = run(root, {changed: ['songs/fine/song.js'], gitBase})
  assert.equal(changed.ok, true, 'an unrelated song still passes')
  const lists = run(root, {changed: ['reserved.json'], maintainer: true, gitBase})
  assert.ok(lists.problems.includes('The slug "demo" is claimed by reserved.json and songs/demo.'))
  const contributor = run(root, {changed: ['picks/tunes.json'], gitBase})
  assert.match(contributor.problems.join(), /can only change files under songs\//)
  rmSync(root, {recursive: true, force: true})
})

test('featured.json must name songs and collections that exist', () => {
  const root = community({
    'songs/fine/song.js': song('Fine'),
    'picks/tunes.json': {repo: 'alice/tunes', commit: tunesSha, path: 'songs', by: 'Alice'},
    'featured.json': {songs: ['fine', 'tunes-a', 'ghost'], collections: ['tunes', 'fine']},
  })
  const out = run(root, {changed: ['featured.json'], maintainer: true, gitBase})
  assert.deepEqual(out.problems.sort(), [
    'featured.json features the collection "fine", which isn\'t a pick of a folder that passes the checks.',
    'featured.json features the song "ghost", which isn\'t a song that passes the checks.',
  ])
  rmSync(root, {recursive: true, force: true})
})

test('index.json version 2 shape', () => {
  const root = community({
    'songs/first-light/song.js': song('First light', 's("bd*4")'),
    'songs/first-light/notes.md': 'Notes.',
    'songs/broken/song.js': 'setcpm(1)\n',
    'picks/tunes.json': {repo: 'alice/tunes', commit: tunesSha, path: 'songs', by: 'Alice', title: 'Tunes', description: 'Some tunes.'},
    'picks/plain.json': {repo: 'alice/tunes', commit: tunesSha, path: 'songs/plain.js', by: 'Alice', note: 'Short and sweet.'},
    'featured.json': {songs: ['tunes-b', 'first-light'], collections: ['tunes']},
    'reserved.json': {slugs: ['demo']},
  })
  const {index, skipped} = buildIndex(root, {gitBase, now: new Date('2026-12-13T00:00:00Z')})
  assert.equal(index.version, 2)
  assert.match(index.commit, /^[0-9a-f]{40}$/)
  assert.equal(index.generated, '2026-12-13T00:00:00Z')
  assert.deepEqual(index.songs.map(s => s.slug).slice(0, 2), ['tunes-b', 'first-light'], 'featured songs come first, in featured.json order')
  assert.deepEqual(index.songs.map(s => s.slug).sort(), ['first-light', 'plain', 'tunes-a', 'tunes-b', 'tunes-plain'])
  const keys = ['slug', 'title', 'by', 'genre', 'bpm', 'key', 'bars', 'description', 'remix', 'featured', 'collection', 'note', 'source', 'notes', 'cover', 'samples', 'added', 'updated']
  for (const s of index.songs) {
    assert.deepEqual(Object.keys(s), keys)
    assert.deepEqual(Object.keys(s.source), ['owner', 'repo', 'commit', 'path'])
    assert.equal(typeof s.samples, 'number')
    assert.match(s.added, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
  }
  const by = Object.fromEntries(index.songs.map(s => [s.slug, s]))
  assert.deepEqual(by['first-light'].source, {owner: '128-Computer', repo: 'community', commit: index.commit, path: 'songs/first-light/song.js'})
  assert.equal(by['first-light'].notes, 'songs/first-light/notes.md')
  assert.equal(by['first-light'].featured, true)
  assert.deepEqual(by['tunes-b'].source, {owner: 'alice', repo: 'tunes', commit: tunesSha, path: 'songs/b/song.js'})
  assert.equal(by['tunes-b'].notes, 'songs/b/notes.md')
  assert.equal(by['tunes-b'].collection, 'tunes')
  assert.equal(by.plain.collection, null)
  assert.equal(by.plain.note, 'Short and sweet.')
  assert.equal(by.plain.title, 'Plain Tune')
  assert.equal(by['tunes-a'].featured, false)

  assert.equal(index.collections.length, 1)
  const c = index.collections[0]
  assert.deepEqual(Object.keys(c), ['id', 'title', 'by', 'description', 'note', 'featured', 'source', 'songs', 'added', 'updated'])
  assert.equal(c.id, 'tunes')
  assert.equal(c.title, 'Tunes')
  assert.equal(c.featured, true)
  assert.deepEqual(c.source, {owner: 'alice', repo: 'tunes', commit: tunesSha, path: 'songs'})
  assert.deepEqual(c.songs, ['tunes-a', 'tunes-b', 'tunes-plain'])

  const left = skipped.map(s => s.what)
  assert.ok(left.includes('songs/broken'))
  assert.ok(left.includes('picks/tunes.json: songs/bad.js'))
  rmSync(root, {recursive: true, force: true})
})

test('bump plans a new commit only when the pick\'s path changed', async () => {
  const root = community({
    'picks/tunes.json': {repo: 'alice/tunes', commit: tunesSha, path: 'songs', by: 'Alice'},
    'picks/evil.json': {repo: 'alice/tunes', commit: tunesSha, path: 'evil.js', by: 'Alice'},
  })
  const api = async path => {
    if (path === '/repos/alice/tunes') return {default_branch: 'main'}
    if (path === '/repos/alice/tunes/commits/main') return {sha: tunesSha2}
    if (path.startsWith('/repos/alice/tunes/compare/')) return {status: 'ahead', ahead_by: 1, files: [{filename: 'songs/link.js'}]}
    throw new Error(path)
  }
  const {plans, log} = await planBumps(root, {api, gitBase})
  assert.equal(plans.length, 1)
  assert.equal(plans[0].id, 'tunes')
  assert.equal(plans[0].entry.commit, tunesSha2)
  assert.match(plans[0].body, /### Checks: pass/)
  assert.match(plans[0].title, /^Bump pick tunes to [0-9a-f]{7}$/)
  assert.ok(log.some(l => /evil\.json: main moved, but nothing under "evil\.js" changed/.test(l)))
  rmSync(root, {recursive: true, force: true})
})

const EEFANO = {repo: 'eefano/strudel-songs-collection', commit: '36f4b70b13a31eac54cf54386a9c678ac8711238', by: 'eefano'}

test('real repo: a single song from eefano/strudel-songs-collection', {skip: !!process.env.NO_NETWORK}, () => {
  const p = checkPick('a-certain-buzz', {...EEFANO, path: 'acertainbuzz.js'})
  assert.deepEqual(p.errors, [])
  assert.deepEqual(p.songs.map(s => [s.slug, s.title, s.by, s.errors.length]), [['a-certain-buzz', 'A Certain Buzz', 'eefano', 0]])
})

test('real repo: a collection from eefano/strudel-songs-collection', {skip: !!process.env.NO_NETWORK}, () => {
  const p = checkPick('eefano-jams', {...EEFANO, path: 'jamsessions'})
  assert.deepEqual(p.errors, [])
  assert.equal(p.kind, 'collection')
  assert.deepEqual(p.songs.map(s => s.slug), ['eefano-jams-nudelimprov1', 'eefano-jams-swampyreggae', 'eefano-jams-xmastevereich'])
  assert.ok(pickOk(p))
  for (const s of p.songs) assert.equal(s.path, `jamsessions/${s.path.split('/').pop()}`)
})

test('real repo: a bad token falls back to an unauthenticated fetch', {skip: !!process.env.NO_NETWORK}, () => {
  const p = checkPick('a-certain-buzz', {...EEFANO, path: 'acertainbuzz.js'}, {token: 'not-a-real-token'})
  assert.deepEqual(p.errors, [])
})

test('real repo: Freesound previews are allowed', {skip: !!process.env.NO_NETWORK}, () => {
  const p = checkPick('eefano', {...EEFANO, path: 'anothersatellite.js'})
  assert.deepEqual(p.songs[0].errors, [])
  assert.ok(pickOk(p))
})

test.after(() => rmSync(hub, {recursive: true, force: true}))
