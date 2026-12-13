#!/usr/bin/env node
// For each pick, looks for a newer commit on its repository's default branch.
// When there is one, checks the pick at that commit and writes, into <out>:
//   <id>.json  the pick with the new commit
//   <id>.md    a pull request body with the check results
//   <id>.txt   a pull request title
//   node scripts/bump.mjs <repo> <out>
// It never changes picks/ itself; the bump workflow opens the pull requests.
import {mkdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {checkPick, formatPick, loadPicks, pickOk} from './check.mjs'

export async function github(path, token) {
  const headers = {accept: 'application/vnd.github+json', 'user-agent': 'community-bump', 'x-github-api-version': '2022-11-28'}
  if (token) headers.authorization = `Bearer ${token}`
  const res = await globalThis.fetch(`https://api.github.com${path}`, {headers})
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path.split('?')[0]}`)
  return res.json()
}

const touches = (files, path) => !path || files.some(f => [f.filename, f.previous_filename].some(n => n && (n === path || n.startsWith(path + '/'))))
const fence = s => s.replace(/```/g, "'''")

export async function planBumps(root, {token, api = github, gitBase} = {}) {
  const plans = [], log = []
  for (const p of loadPicks(root)) {
    if (p.errors.length) { log.push(`${p.file}: skipped, ${p.errors[0]}`); continue }
    const {repo, commit, path} = p.entry
    try {
      const info = await api(`/repos/${repo}`, token)
      const branch = info.default_branch
      const head = (await api(`/repos/${repo}/commits/${encodeURIComponent(branch)}`, token)).sha
      if (!/^[0-9a-f]{40}$/.test(head ?? '')) throw new Error(`unexpected head commit for ${branch}`)
      if (head === commit) { log.push(`${p.file}: up to date`); continue }
      const cmp = await api(`/repos/${repo}/compare/${commit}...${head}`, token)
      if (cmp.status === 'identical' || cmp.status === 'behind') { log.push(`${p.file}: ${branch} is ${cmp.status}, nothing to do`); continue }
      const files = cmp.files ?? []
      if (cmp.status === 'ahead' && files.length && files.length < 300 && !touches(files, path)) { log.push(`${p.file}: ${branch} moved, but nothing under "${path}" changed`); continue }
      const result = checkPick(p.id, p.entry, {token, gitBase, commit: head})
      const ok = pickOk(result)
      const lines = formatPick(result)
      const body = [
        `Bumps the pick **${p.id}** (\`${repo}\`${path ? `, \`${path}\`` : ''}) from \`${commit.slice(0, 7)}\` to \`${head.slice(0, 7)}\`, the head of \`${branch}\`.`,
        '',
        `[See what changed upstream](https://github.com/${repo}/compare/${commit}...${head}): ${cmp.ahead_by ?? '?'} new commit(s).`,
        cmp.status === 'diverged' ? `\n**The upstream history was rewritten**: the pinned commit isn't an ancestor of \`${branch}\` any more. Read the whole pick again, not just the diff.` : '',
        '',
        `### Checks: ${ok ? 'pass' : 'fail'}`,
        '',
        '```',
        fence(lines.join('\n')),
        '```',
        '',
        'Read the upstream changes and listen before merging. This pull request is never merged automatically; close it to stay on the current commit (a new one opens only when upstream moves again).',
      ].filter(l => l !== null).join('\n')
      plans.push({id: p.id, file: p.file, entry: {...p.entry, commit: head}, title: `Bump pick ${p.id} to ${head.slice(0, 7)}${ok ? '' : ' (checks fail)'}`, body, ok})
      log.push(`${p.file}: ${commit.slice(0, 7)} -> ${head.slice(0, 7)}, checks ${ok ? 'pass' : 'fail'}`)
    } catch (e) {
      log.push(`${p.file}: couldn't check for updates: ${e.message}`)
    }
  }
  return {plans, log}
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [root = '.', out] = process.argv.slice(2)
  if (!out) { console.error('usage: node scripts/bump.mjs <repo> <out>'); process.exit(2) }
  const {plans, log} = await planBumps(root, {token: process.env.GITHUB_TOKEN || undefined})
  mkdirSync(out, {recursive: true})
  for (const p of plans) {
    writeFileSync(join(out, `${p.id}.json`), JSON.stringify(p.entry, null, 2) + '\n')
    writeFileSync(join(out, `${p.id}.md`), p.body + '\n')
    writeFileSync(join(out, `${p.id}.txt`), p.title + '\n')
  }
  console.log(log.join('\n') || 'No picks.')
  if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, '## Pick updates\n\n' + (log.map(l => `- ${l}`).join('\n') || 'No picks.') + '\n', {flag: 'a'})
}
