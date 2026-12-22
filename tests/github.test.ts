import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { GitHub } from '../github.ts'
const identity = ['-c', 'user.name=Owner', '-c', 'user.email=owner@localhost', '-c', 'commit.gpgsign=false']
// A bare repo stands in for GitHub, "owner" for the person's checkout and "server" for the Azure one.
function setup(t: any) {
  const root = mkdtempSync(join(tmpdir(), 'nightshift-git-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (dir: string, ...args: string[]) =>
    execFileSync('git', [...identity, ...args], {
      cwd: join(root, dir),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  git('.', 'init', '-q', '--bare', 'origin.git')
  git('.', 'init', '-q', '-b', 'revamp', 'owner')
  git('owner', 'remote', 'add', 'origin', '../origin.git')
  const write = (dir: string, files: Record<string, string | Buffer>) => {
    for (const [name, data] of Object.entries(files)) {
      mkdirSync(dirname(join(root, dir, name)), { recursive: true })
      writeFileSync(join(root, dir, name), data)
    }
  }
  const commit = (files: Record<string, string | Buffer>, branch = 'revamp') => {
    write('owner', files)
    git('owner', 'add', '-A')
    git('owner', 'commit', '-qm', 'owner work')
    git('owner', 'push', '-q', 'origin', 'HEAD:refs/heads/' + branch)
    return git('owner', 'rev-parse', 'HEAD')
  }
  commit({ 'game.txt': 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n', 'other.txt': 'x\n' })
  git('.', 'clone', '-q', 'origin.git', 'server')
  const github = new GitHub(join(root, 'server'), {
    base: 'revamp',
    branch: 'nightshift',
    web: 'https://example.test/game',
  })
  let n = 0
  // Mirrors a worker: an unrelated snapshot repo whose diff is the only thing that leaves it.
  const work = (ref: string, files: Record<string, string | Buffer>) => {
    const dir = 'work' + n++
    mkdirSync(join(root, dir))
    execFileSync('tar', ['xf', '-', '-C', join(root, dir)], {
      input: execFileSync('git', ['archive', ref], { cwd: join(root, 'server') }),
    })
    git(dir, 'init', '-q')
    git(dir, 'add', '-f', '.')
    git(dir, 'commit', '-qm', 'snapshot')
    write(dir, files)
    git(dir, 'add', '-A')
    return execFileSync('git', ['diff', '--cached', '--binary', '--no-ext-diff', 'HEAD'], {
      cwd: join(root, dir),
    })
  }
  const show = (ref: string) => git('origin.git', 'show', ref)
  return { git, commit, github, work, show }
}
test('each task builds on the last one and the base branch is never written', async (t) => {
  const { git, github, work, show } = setup(t)
  const base = git('origin.git', 'rev-parse', 'revamp')
  const first = await github.start()
  assert.equal(first.ref, base)
  const image = Buffer.from([0, 255, 128, 10, 0, 7])
  const a = await github.publish(
    first.ref,
    work(first.ref, { 'one.txt': '1\n', 'art.bin': image }),
    'Add one',
  )
  const second = await github.start()
  assert.equal(second.ref, a)
  await github.publish(second.ref, work(second.ref, { 'two.txt': '2\n' }), 'Add two')
  assert.equal(show('nightshift:one.txt'), '1')
  assert.equal(show('nightshift:two.txt'), '2')
  assert.deepEqual(
    execFileSync('git', ['show', 'nightshift:art.bin'], {
      cwd: github.cwd.replace(/server$/, 'origin.git'),
    }),
    image,
  )
  assert.equal(git('origin.git', 'rev-parse', 'revamp'), base)
  assert.equal(git('server', 'status', '--porcelain'), '')
})
test('new owner work on the base branch is included in the next task', async (t) => {
  const { commit, github, work, show } = setup(t)
  const { ref } = await github.start()
  await github.publish(ref, work(ref, { 'night.txt': 'n\n' }), 'Night work')
  commit({ 'day.txt': 'd\n' })
  const next = await github.start()
  assert.equal(next.note, undefined)
  await github.publish(next.ref, work(next.ref, { 'more.txt': 'm\n' }), 'More')
  assert.equal(show('nightshift:day.txt'), 'd')
  assert.equal(show('nightshift:night.txt'), 'n')
  assert.equal(show('nightshift:more.txt'), 'm')
})
test('after the branch is merged or deleted, tasks start from the base branch again', async (t) => {
  const { git, github, work } = setup(t)
  const { ref } = await github.start()
  const done = await github.publish(ref, work(ref, { 'a.txt': 'a\n' }), 'A')
  git('origin.git', 'update-ref', 'refs/heads/revamp', done!)
  assert.equal((await github.start()).ref, done)
  git('origin.git', 'update-ref', '-d', 'refs/heads/nightshift')
  assert.equal((await github.start()).ref, done)
})
test('a conflict with the base branch is reported and work continues on the nightshift branch', async (t) => {
  const { commit, github, work } = setup(t)
  const { ref } = await github.start()
  const night = await github.publish(ref, work(ref, { 'other.txt': 'night\n' }), 'Night')
  commit({ 'other.txt': 'day\n' })
  const next = await github.start()
  assert.equal(next.ref, night)
  assert.match(next.note!, /revamp/)
})
test('a resumed older task merges with newer work, and a real conflict changes nothing', async (t) => {
  const { git, github, work, show } = setup(t)
  const { ref } = await github.start()
  const early = work(ref, { 'game.txt': 'ONE\ntwo\nthree\nfour\nfive\nsix\nseven\n' })
  const clash = work(ref, { 'game.txt': 'one\ntwo\nthree\nfour\nfive\nsix\n7\n' })
  await github.publish(ref, work(ref, { 'game.txt': 'one\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n' }), 'Newer')
  await github.publish(ref, early, 'Older')
  assert.equal(show('nightshift:game.txt'), 'ONE\ntwo\nthree\nfour\nfive\nsix\nSEVEN')
  const before = git('origin.git', 'rev-parse', 'nightshift')
  await assert.rejects(github.publish(ref, clash, 'Clash'), /conflict/i)
  assert.equal(git('origin.git', 'rev-parse', 'nightshift'), before)
})
test('no changes push nothing, and workflow or secret files are refused', async (t) => {
  const { git, github, work } = setup(t)
  const { ref } = await github.start()
  assert.equal(await github.publish(ref, Buffer.alloc(0), 'Nothing'), undefined)
  for (const name of ['.github/workflows/ci.yml', '.env', 'deep/.env.local', 'server.pem', 'id_rsa'])
    await assert.rejects(github.publish(ref, work(ref, { [name]: 'x\n' }), 'Bad'), /protected/)
  assert.equal(git('origin.git', 'branch', '--list', 'nightshift'), '')
  assert.ok(await github.publish(ref, work(ref, { '.env.example': 'x\n' }), 'Fine'))
})
test('commit titles stay one short line however long the prompt is', async (t) => {
  const { git, github, work } = setup(t)
  const { ref } = await github.start()
  await github.publish(ref, work(ref, { 'a.txt': 'a\n' }), 'Fix the shop\nand ' + 'keep going '.repeat(40))
  const title = git('origin.git', 'log', '-1', '--format=%s', 'nightshift')
  assert.equal(title, 'Fix the shop')
  assert.match(git('origin.git', 'log', '-1', '--format=%b', 'nightshift'), /keep going/)
})
