import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { resolveGitHubApiRepositoryCandidates } from './github-api-repository'

const repoPaths: string[] = []

function cloneWithRemotes(remotes: Record<string, string>): string {
  const repoPath = mkdtempSync(join(tmpdir(), 'orca-repo-candidates-'))
  repoPaths.push(repoPath)
  execFileSync('git', ['init', '-q'], { cwd: repoPath })
  for (const [name, url] of Object.entries(remotes)) {
    execFileSync('git', ['remote', 'add', name, url], { cwd: repoPath })
  }
  return repoPath
}

afterEach(() => {
  for (const repoPath of repoPaths.splice(0)) {
    rmSync(repoPath, { recursive: true, force: true })
  }
})

const parent = { owner: 'parent', repo: 'proj' }
async function candidateSlugs(repoPath: string): Promise<string[]> {
  const { candidates } = await resolveGitHubApiRepositoryCandidates(repoPath, null, {}, parent)
  return candidates.map((candidate) => `${candidate.owner}/${candidate.repo}`)
}

it('appends the persisted fork parent after origin only when no upstream remote names a parent', async () => {
  const remoteless = cloneWithRemotes({ origin: 'https://github.com/me/proj.git' })
  // Origin first: bare-number links in remote-less forks name fork PRs.
  expect(await candidateSlugs(remoteless)).toEqual(['me/proj', 'parent/proj'])

  const withUpstream = cloneWithRemotes({
    origin: 'https://github.com/me/proj.git',
    upstream: 'https://github.com/real-parent/proj.git'
  })
  expect(await candidateSlugs(withUpstream)).toEqual(['real-parent/proj', 'me/proj'])
})
