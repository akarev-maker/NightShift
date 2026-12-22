// Moves finished work to one review branch. Runs on the host, never inside a worker, so agents
// cannot reach the repository key. Works on Git objects only and leaves the checkout untouched.
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
export type Target = { base: string; branch: string; web: string }
const secret = /(^|\/)(\.env(?!\.example$)[^/]*|id_(rsa|ed25519)|[^/]+\.(pem|key))$/
const author = ['-c', 'user.name=Nightshift', '-c', 'user.email=nightshift@localhost']
class GitError extends Error {
  code: number | null
  constructor(message: string, code: number | null) {
    super(message)
    this.code = code
  }
}
export class GitHub {
  cwd: string
  target: Target
  constructor(cwd: string, target: Target) {
    this.cwd = cwd
    this.target = target
  }
  git(args: string[], input?: Buffer, env: Record<string, string> = {}) {
    return new Promise<string>((resolve, reject) => {
      const child = spawn('git', [...author, '-c', 'commit.gpgsign=false', ...args], {
        cwd: this.cwd,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env },
        timeout: 180000,
      })
      let out = '',
        err = ''
      child.stdout.setEncoding('utf8').on('data', (s) => (out += s))
      child.stderr.setEncoding('utf8').on('data', (s) => (err = (err + s).slice(-2000)))
      child.stdin.on('error', () => {})
      child.stdin.end(input)
      child.on('error', reject)
      child.on('close', (code) =>
        code === 0
          ? resolve(out.trim())
          : reject(new GitError(err.trim() || 'git ' + args[0] + ' failed', code)),
      )
    })
  }
  tip(branch: string) {
    return this.git([
      'rev-parse',
      '--verify',
      '--quiet',
      'refs/remotes/origin/' + branch + '^{commit}',
    ]).catch(() => '')
  }
  // Exit code 1 means "no". Anything else is a real failure.
  async contains(newer: string, older: string) {
    try {
      await this.git(['merge-base', '--is-ancestor', older, newer])
      return true
    } catch (e) {
      if (e instanceof GitError && e.code === 1) return false
      throw e
    }
  }
  async fetch(tries = 3) {
    for (let i = 1; ; i++)
      try {
        await this.git(['fetch', '--quiet', '--prune', 'origin', '+refs/heads/*:refs/remotes/origin/*'])
        return
      } catch (e) {
        if (i >= tries) throw Error('Could not reach GitHub. ' + (e as Error).message)
        await new Promise((r) => setTimeout(r, i * 5000))
      }
  }
  async merge(ours: string, theirs: string, message: string) {
    try {
      const out = await this.git(['merge-tree', '--write-tree', '--no-messages', ours, theirs])
      return await this.git(['commit-tree', out.split('\n')[0], '-p', ours, '-p', theirs, '-m', message])
    } catch (e) {
      if (e instanceof GitError && e.code === 1) return ''
      throw e
    }
  }
  // Newest known starting commit, without touching the network or creating commits.
  async latest() {
    return (await this.tip(this.target.branch)) || (await this.tip(this.target.base))
  }
  async start(): Promise<{ ref: string; note?: string }> {
    const { base, branch } = this.target
    await this.fetch()
    const main = await this.tip(base),
      night = await this.tip(branch)
    if (!main) throw Error('GitHub has no branch named ' + base)
    if (!night || (await this.contains(main, night))) return { ref: main }
    if (await this.contains(night, main)) return { ref: night }
    const ref = await this.merge(night, main, 'Merge ' + base + ' into ' + branch)
    return ref
      ? { ref }
      : {
          ref: night,
          note: `${base} and ${branch} changed the same lines, so this task starts without your newest ${base} work. Merge ${branch} on GitHub to clear this.`,
        }
  }
  async commit(ref: string, patch: Buffer, message: string) {
    if (!patch.length) return
    const dir = await mkdtemp(join(tmpdir(), 'nightshift-'))
    try {
      const env = { GIT_INDEX_FILE: join(dir, 'index') }
      await this.git(['read-tree', ref], undefined, env)
      await this.git(['apply', '--cached', '--binary', '--whitespace=nowarn'], patch, env)
      const tree = await this.git(['write-tree'], undefined, env)
      const names = await this.git(['diff-tree', '-r', '-z', '--name-only', '--no-renames', ref, tree])
      const bad = names.split('\0').filter((n) => n.startsWith('.github/') || secret.test(n))
      if (bad.length)
        throw Error('Not saved. This task changed protected files: ' + bad.slice(0, 5).join(', '))
      if (!names) return
      const [first, ...rest] = message.trim().split('\n')
      const title = first.length > 72 ? first.slice(0, 71) + '…' : first
      const body = first.length > 72 ? message.trim() : rest.join('\n').trim()
      return await this.git(
        ['commit-tree', tree, '-p', ref, '-F', '-'],
        Buffer.from(title + '\n\n' + body + '\n'),
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  // Only ever adds commits to the review branch. No force push and no writes to the base branch.
  async publish(ref: string, patch: Buffer, message: string) {
    const { branch } = this.target
    const made = await this.commit(ref, patch, message)
    if (!made) return
    for (let i = 1; ; i++) {
      await this.fetch()
      const tip = await this.tip(branch)
      const next =
        !tip || (await this.contains(made, tip))
          ? made
          : await this.merge(tip, made, 'Merge task into ' + branch)
      if (!next)
        throw Error(
          'Not saved. This work conflicts with newer work on ' +
            branch +
            '. Download the patch to keep it.',
        )
      try {
        await this.git(['push', '--quiet', 'origin', next + ':refs/heads/' + branch])
        await this.git(['update-ref', 'refs/remotes/origin/' + branch, next])
        return next
      } catch (e) {
        if (i >= 2) throw Error('Could not save to GitHub. ' + (e as Error).message)
      }
    }
  }
}
