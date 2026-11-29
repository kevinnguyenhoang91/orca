import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ghExecFileAsync } from '../../../git/command-runner/hosted-cli/gh-exec-file'
import { createGitHubPullRequest } from './create-github-pull-request'

vi.mock('../../../git/command-runner/hosted-cli/gh-exec-file', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  ghExecFileAsync: vi.fn()
}))

let repoPath = ''

function cloneWithRemotes(remotes: Record<string, string>): void {
  repoPath = mkdtempSync(join(tmpdir(), 'orca-create-pr-'))
  execFileSync('git', ['init', '-q'], { cwd: repoPath })
  for (const [name, url] of Object.entries(remotes)) {
    execFileSync('git', ['remote', 'add', name, url], { cwd: repoPath })
  }
}

function createArgv(): string[] {
  const call = vi
    .mocked(ghExecFileAsync)
    .mock.calls.find(([argv]) => argv[0] === 'pr' && argv[1] === 'create')
  return call ? [...call[0]] : []
}

const input = { provider: 'github' as const, base: 'main', head: 'feature', title: 'Fix' }

beforeEach(() => {
  vi.mocked(ghExecFileAsync).mockResolvedValue({
    stdout: 'https://github.com/parent/proj/pull/7\n',
    stderr: ''
  })
})

afterEach(() => {
  vi.mocked(ghExecFileAsync).mockReset()
  rmSync(repoPath, { recursive: true, force: true })
})

it('opens a fork-parent review in the parent with an owner-qualified head', async () => {
  cloneWithRemotes({
    origin: 'https://github.com/me/proj.git',
    upstream: 'https://github.com/parent/proj.git'
  })

  const result = await createGitHubPullRequest(
    repoPath,
    { ...input, baseRepository: { owner: 'parent', repo: 'proj' } },
    'local'
  )

  expect(result).toMatchObject({ ok: true, number: 7 })
  expect(createArgv()).toEqual([
    'pr',
    'create',
    '--repo',
    'parent/proj',
    '--base',
    'main',
    '--title',
    'Fix',
    '--body-file',
    expect.any(String),
    '--head',
    'me:feature'
  ])
})

it('targets the persisted fork parent when no upstream remote names it', async () => {
  cloneWithRemotes({ origin: 'https://github.com/me/proj.git' })

  await createGitHubPullRequest(
    repoPath,
    // A fork's main may target the parent's main.
    { ...input, head: 'main', baseRepository: { owner: 'parent', repo: 'proj' } },
    'local',
    { persistedForkParent: { owner: 'parent', repo: 'proj' } }
  )

  expect(createArgv()).toEqual(
    expect.arrayContaining(['--repo', 'parent/proj', '--head', 'me:main'])
  )
})

it('keeps origin-only arguments when no base repository is chosen', async () => {
  cloneWithRemotes({
    origin: 'https://github.com/me/proj.git',
    upstream: 'https://github.com/parent/proj.git'
  })

  await createGitHubPullRequest(repoPath, input, 'local')

  expect(createArgv()).toEqual([
    'pr',
    'create',
    '--repo',
    'me/proj',
    '--base',
    'main',
    '--title',
    'Fix',
    '--body-file',
    expect.any(String),
    '--head',
    'feature'
  ])
})

it('refuses a repository that is neither origin nor its fork parent', async () => {
  cloneWithRemotes({ origin: 'https://github.com/me/proj.git' })

  const result = await createGitHubPullRequest(
    repoPath,
    { ...input, baseRepository: { owner: 'parent', repo: 'proj' } },
    'local',
    { persistedForkParent: { owner: 'someone-else', repo: 'proj' } }
  )

  expect(result).toMatchObject({ ok: false, code: 'validation' })
  expect(createArgv()).toEqual([])
})
