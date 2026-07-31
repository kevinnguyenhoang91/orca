import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFile } from 'node:fs/promises'

const {
  ghExecFileAsyncMock,
  getOwnerRepoMock,
  getOwnerRepoForRemoteMock,
  getEnterpriseGitHubRepoSlugMock,
  getEnterpriseGitHubRepoSlugForRemoteMock,
  gitExecFileAsyncMock,
  extractExecErrorMock,
  acquireMock,
  releaseMock
} = vi.hoisted(() => ({
  ghExecFileAsyncMock: vi.fn(),
  getOwnerRepoMock: vi.fn(),
  getOwnerRepoForRemoteMock: vi.fn(),
  getEnterpriseGitHubRepoSlugMock: vi.fn(),
  getEnterpriseGitHubRepoSlugForRemoteMock: vi.fn(),
  gitExecFileAsyncMock: vi.fn(),
  extractExecErrorMock: vi.fn((error: unknown) => {
    const value = error as { stderr?: string; stdout?: string; message?: string }
    return {
      stderr: value?.stderr ?? value?.message ?? '',
      stdout: value?.stdout ?? ''
    }
  }),
  acquireMock: vi.fn(),
  releaseMock: vi.fn()
}))

vi.mock('./gh-utils', () => ({
  execFileAsync: vi.fn(),
  ghExecFileAsync: ghExecFileAsyncMock,
  getOwnerRepo: getOwnerRepoMock,
  getIssueOwnerRepo: vi.fn(),
  getOwnerRepoForRemote: getOwnerRepoForRemoteMock,
  githubRepoContext: vi.fn((repoPath: string, connectionId?: string | null) => ({
    repoPath,
    connectionId: connectionId ?? null
  })),
  ghRepoExecOptions: vi.fn((context: { repoPath: string; connectionId?: string | null }) =>
    context.connectionId ? {} : { cwd: context.repoPath }
  ),
  gitExecFileAsync: gitExecFileAsyncMock,
  extractExecError: extractExecErrorMock,
  classifyGhError: vi.fn((message: string) => ({
    type: message.includes('404') ? 'not_found' : 'unknown'
  })),
  parseGitHubOwnerRepo: vi.fn(),
  acquire: acquireMock,
  release: releaseMock,
  _resetOwnerRepoCache: vi.fn()
}))

vi.mock('../git/runner', () => ({
  gitExecFileAsync: gitExecFileAsyncMock
}))

vi.mock('./github-enterprise-repository', () => ({
  getEnterpriseGitHubRepoSlug: getEnterpriseGitHubRepoSlugMock,
  getEnterpriseGitHubRepoSlugForRemote: getEnterpriseGitHubRepoSlugForRemoteMock,
  isGitHubHostAuthenticated: vi.fn().mockResolvedValue(true)
}))

import { createGitHubPullRequest } from './client/create/create-github-pull-request'

import { _resetOriginGitHubApiRepositoryCache } from './github-api-repository'

// The origin-repository cache is module-level state; reset it so slugs
// resolved by one test cannot leak into the next.
beforeEach(() => {
  _resetOriginGitHubApiRepositoryCache()
})

describe('createGitHubPullRequest', () => {
  beforeEach(() => {
    ghExecFileAsyncMock.mockReset()
    getOwnerRepoMock.mockReset()
    getOwnerRepoForRemoteMock.mockReset()
    // Why: createGitHubPullRequest resolves its target via the explicit origin
    // remote (getOwnerRepo became upstream-first in #7331). Delegate the origin
    // probe to getOwnerRepoMock so existing tests keep defining it there.
    getOwnerRepoForRemoteMock.mockImplementation(
      async (repoPath: string, remoteName: string, connectionId?: string | null, opts = {}) =>
        remoteName === 'origin' ? getOwnerRepoMock(repoPath, connectionId, opts) : null
    )
    getEnterpriseGitHubRepoSlugMock.mockReset()
    getEnterpriseGitHubRepoSlugMock.mockResolvedValue(null)
    getEnterpriseGitHubRepoSlugForRemoteMock.mockReset()
    getEnterpriseGitHubRepoSlugForRemoteMock.mockResolvedValue(null)
    gitExecFileAsyncMock.mockReset()
    extractExecErrorMock.mockClear()
    acquireMock.mockReset()
    releaseMock.mockReset()
    acquireMock.mockResolvedValue(undefined)
  })

  const mockNonForkRepository = () => {
    ghExecFileAsyncMock.mockResolvedValueOnce({
      stdout: JSON.stringify({ isFork: false, parent: null })
    })
  }

  it('creates a GitHub pull request with normalized refs and a body file', async () => {
    getOwnerRepoMock.mockResolvedValue({ owner: 'acme', repo: 'widgets' })
    mockNonForkRepository()
    ghExecFileAsyncMock.mockResolvedValueOnce({
      stdout: JSON.stringify({
        number: 42,
        url: 'https://github.com/acme/widgets/pull/42'
      })
    })

    await expect(
      createGitHubPullRequest(
        '/repo-root',
        {
          provider: 'github',
          base: 'origin/main',
          head: 'refs/heads/feature/create-pr',
          title: '  Create PR UI  ',
          body: 'Body text',
          draft: true
        },
        'local'
      )
    ).resolves.toEqual({
      ok: true,
      number: 42,
      url: 'https://github.com/acme/widgets/pull/42'
    })

    const [args, options] = ghExecFileAsyncMock.mock.calls[1]
    expect(args).toEqual(
      expect.arrayContaining([
        'pr',
        'create',
        '--repo',
        'acme/widgets',
        '--base',
        'main',
        '--head',
        'feature/create-pr',
        '--title',
        'Create PR UI',
        '--draft'
      ])
    )
    expect(args[args.indexOf('--body-file') + 1]).toMatch(/body\.md$/)
    expect(options).toMatchObject({
      cwd: '/repo-root',
      timeout: 60_000,
      idempotent: false
    })
    expect(acquireMock).toHaveBeenCalledTimes(2)
    expect(releaseMock).toHaveBeenCalledTimes(2)
  })

  it('keeps the target and head in one repository when upstream matches origin', async () => {
    getOwnerRepoForRemoteMock.mockResolvedValue({ owner: 'acme', repo: 'widgets' })
    mockNonForkRepository()
    ghExecFileAsyncMock.mockResolvedValueOnce({
      stdout: JSON.stringify({ number: 4, url: 'https://github.com/acme/widgets/pull/4' })
    })

    await expect(
      createGitHubPullRequest(
        '/repo-root',
        {
          provider: 'github',
          base: 'main',
          head: 'feature/same-repository',
          title: 'Same repository'
        },
        'local'
      )
    ).resolves.toMatchObject({ ok: true, number: 4 })

    const [args] = ghExecFileAsyncMock.mock.calls[1]
    expect(args[args.indexOf('--repo') + 1]).toBe('acme/widgets')
    expect(args[args.indexOf('--head') + 1]).toBe('feature/same-repository')
  })

  it('targets the upstream parent and qualifies the fork head on a fork checkout', async () => {
    // The target and head repositories are separate GitHub PR topology values.
    getOwnerRepoForRemoteMock.mockImplementation(async (_repoPath: string, remoteName: string) =>
      remoteName === 'origin'
        ? { owner: 'fsdwen', repo: 'orca' }
        : { owner: 'stablyai', repo: 'orca' }
    )
    ghExecFileAsyncMock.mockImplementation(async (args: string[]) => {
      if (args[0] === 'api' && args[2] !== 'POST') {
        return { stdout: JSON.stringify({ source: { full_name: 'stablyai/orca' } }) }
      }
      return {
        stdout: JSON.stringify({
          number: 5,
          url: 'https://api.github.com/repos/stablyai/orca/pulls/5',
          html_url: 'https://github.com/stablyai/orca/pull/5'
        })
      }
    })

    await expect(
      createGitHubPullRequest(
        '/repo-root',
        {
          provider: 'github',
          base: 'main',
          head: 'my-branch',
          title: 'Fork PR'
        },
        'local',
        { localGitExecOptions: { wslDistro: 'Ubuntu' } }
      )
    ).resolves.toEqual({
      ok: true,
      number: 5,
      url: 'https://github.com/stablyai/orca/pull/5'
    })

    const [args, options] =
      ghExecFileAsyncMock.mock.calls.find((call) => call[0][2] === 'POST') ?? []
    expect(args).toEqual(
      expect.arrayContaining(['api', '-X', 'POST', 'repos/stablyai/orca/pulls', '--input'])
    )
    expect(options).toMatchObject({ wslDistro: 'Ubuntu' })
  })

  it('includes the head repository for a fork owned by the target organization', async () => {
    getOwnerRepoForRemoteMock.mockImplementation(async (_repoPath: string, remoteName: string) =>
      remoteName === 'origin'
        ? { owner: 'acme', repo: 'widgets-fork' }
        : { owner: 'acme', repo: 'widgets' }
    )
    let submittedPayload = ''
    ghExecFileAsyncMock.mockImplementation(async (args: string[]) => {
      if (args[0] === 'api' && args[2] === 'POST') {
        submittedPayload = await readFile(args[args.indexOf('--input') + 1], 'utf8')
        return {
          stdout: JSON.stringify({ number: 9, html_url: 'https://github.com/acme/widgets/pull/9' })
        }
      }
      return { stdout: JSON.stringify({ source: { full_name: 'acme/widgets' } }) }
    })

    await expect(
      createGitHubPullRequest(
        '/repo-root',
        { provider: 'github', base: 'main', head: 'feature', title: 'Org fork' },
        'local'
      )
    ).resolves.toMatchObject({ ok: true, number: 9 })
    expect(JSON.parse(submittedPayload)).toMatchObject({
      head: 'acme:feature',
      head_repo: 'widgets-fork',
      base: 'main'
    })
  })

  it('uses the checked-out branch for an organization fork when head is omitted', async () => {
    getOwnerRepoForRemoteMock.mockImplementation(async (_repoPath: string, remoteName: string) =>
      remoteName === 'origin'
        ? { owner: 'acme', repo: 'widgets-fork' }
        : { owner: 'acme', repo: 'widgets' }
    )
    gitExecFileAsyncMock.mockResolvedValue({ stdout: 'feature\n' })
    ghExecFileAsyncMock.mockImplementation(async (args: string[]) =>
      args[2] === 'POST'
        ? {
            stdout: JSON.stringify({
              number: 11,
              html_url: 'https://github.com/acme/widgets/pull/11'
            })
          }
        : { stdout: JSON.stringify({ source: { full_name: 'acme/widgets' } }) }
    )

    await createGitHubPullRequest(
      '/repo-root',
      { provider: 'github', base: 'main', title: 'Implicit head' },
      'local'
    )

    expect(ghExecFileAsyncMock.mock.calls.some((call) => call[0][2] === 'POST')).toBe(true)
  })

  it('falls back to the origin repository when no upstream is available', async () => {
    getOwnerRepoForRemoteMock.mockImplementation(async (_repoPath: string, remoteName: string) =>
      remoteName === 'origin' ? { owner: 'acme', repo: 'widgets' } : null
    )
    mockNonForkRepository()
    ghExecFileAsyncMock.mockResolvedValueOnce({
      stdout: JSON.stringify({ number: 6, url: 'https://github.com/acme/widgets/pull/6' })
    })

    await expect(
      createGitHubPullRequest(
        '/repo-root',
        {
          provider: 'github',
          base: 'main',
          head: 'feature/no-upstream',
          title: 'Origin fallback'
        },
        'local'
      )
    ).resolves.toMatchObject({ ok: true, number: 6 })

    const [args] = ghExecFileAsyncMock.mock.calls[1]
    expect(args[args.indexOf('--repo') + 1]).toBe('acme/widgets')
    expect(args[args.indexOf('--head') + 1]).toBe('feature/no-upstream')
  })

  it('does not target an unrelated upstream repository', async () => {
    getOwnerRepoForRemoteMock.mockImplementation(async (_repoPath: string, remoteName: string) =>
      remoteName === 'origin'
        ? { owner: 'acme', repo: 'widgets' }
        : { owner: 'other', repo: 'project' }
    )
    ghExecFileAsyncMock.mockImplementation(async (args: string[]) => {
      if (args[0] === 'api' && args.includes('repos/acme/widgets')) {
        return { stdout: JSON.stringify({ source: { full_name: 'acme/widgets' } }) }
      }
      if (args[0] === 'api' && args.includes('repos/other/project')) {
        return { stdout: JSON.stringify({ source: { full_name: 'other/project' } }) }
      }
      return { stdout: 'https://github.com/acme/widgets/pull/6' }
    })

    await createGitHubPullRequest(
      '/repo-root',
      { provider: 'github', base: 'main', head: 'feature', title: 'Origin PR' },
      'local'
    )

    const create = ghExecFileAsyncMock.mock.calls.find((call) => call[0][0] === 'pr')
    expect(create?.[0]).toEqual(expect.arrayContaining(['--repo', 'acme/widgets']))
  })

  it('keeps PR creation on origin when upstream is on another GitHub host', async () => {
    getOwnerRepoForRemoteMock.mockImplementation(async (_repoPath: string, remoteName: string) =>
      remoteName === 'origin' ? { owner: 'acme', repo: 'widgets' } : null
    )
    getEnterpriseGitHubRepoSlugForRemoteMock.mockResolvedValue({
      owner: 'team',
      repo: 'widgets',
      host: 'github.enterprise.example'
    })
    ghExecFileAsyncMock.mockResolvedValueOnce({
      stdout: 'https://github.com/acme/widgets/pull/10'
    })

    await createGitHubPullRequest(
      '/repo-root',
      { provider: 'github', base: 'main', head: 'feature', title: 'Origin PR' },
      'local'
    )

    const [args, options] = ghExecFileAsyncMock.mock.calls[0]
    expect(args).toEqual(expect.arrayContaining(['--repo', 'acme/widgets']))
    expect(options).toMatchObject({ host: 'github.com' })
  })

  it('finds an existing fork PR after creation reports a duplicate', async () => {
    getOwnerRepoForRemoteMock.mockImplementation(async (_repoPath: string, remoteName: string) =>
      remoteName === 'origin'
        ? { owner: 'fork', repo: 'widgets' }
        : { owner: 'acme', repo: 'widgets' }
    )
    ghExecFileAsyncMock.mockImplementation(async (args: string[]) => {
      if (args[0] === 'api' && args[1]?.startsWith('repos/') && !args[1].includes('/pulls')) {
        return { stdout: JSON.stringify({ source: { full_name: 'acme/widgets' } }) }
      }
      if (args[0] === 'api' && args[2] === 'POST') {
        throw { stderr: 'a pull request already exists for fork:feature' }
      }
      if (args[0] === 'api' && args[1]?.includes('/pulls?')) {
        return {
          stdout: JSON.stringify([
            { number: 8, html_url: 'https://github.com/acme/widgets/pull/8' }
          ])
        }
      }
      return { stdout: '[]' }
    })

    await expect(
      createGitHubPullRequest(
        '/repo-root',
        { provider: 'github', base: 'main', head: 'feature', title: 'Duplicate' },
        'local'
      )
    ).resolves.toMatchObject({
      ok: false,
      code: 'already_exists',
      existingReview: { number: 8, url: 'https://github.com/acme/widgets/pull/8' }
    })
  })

  it('rejects a base branch missing from the fork PR target', async () => {
    getOwnerRepoForRemoteMock.mockImplementation(async (_repoPath: string, remoteName: string) =>
      remoteName === 'origin'
        ? { owner: 'fork', repo: 'widgets' }
        : { owner: 'acme', repo: 'widgets' }
    )
    ghExecFileAsyncMock.mockImplementation(async (args: string[]) => {
      if (args[0] === 'api' && args[1]?.includes('/branches/main')) {
        throw { stderr: 'HTTP 404: Not Found' }
      }
      if (args[0] === 'api' && args[1]?.startsWith('repos/')) {
        return { stdout: JSON.stringify({ source: { full_name: 'acme/widgets' } }) }
      }
      return { stdout: 'https://github.com/acme/widgets/pull/6' }
    })

    await expect(
      createGitHubPullRequest(
        '/repo-root',
        { provider: 'github', base: 'main', head: 'feature', title: 'Wrong base' },
        'local'
      )
    ).resolves.toMatchObject({ ok: false, code: 'validation' })
    expect(ghExecFileAsyncMock.mock.calls.some((call) => call[0][2] === 'POST')).toBe(false)
  })

  it('routes --repo to the Enterprise server via options.host for a GHES remote (#8312)', async () => {
    // github.com-only slug parsing misses GHES, so creation comes from the
    // enterprise resolver, which carries the host.
    getOwnerRepoMock.mockResolvedValue(null)
    getEnterpriseGitHubRepoSlugMock.mockResolvedValueOnce({
      owner: 'team',
      repo: 'orca',
      host: 'github.acme-corp.com'
    })
    mockNonForkRepository()
    // gh prints the PR URL (not JSON); the GHES host must still parse directly.
    ghExecFileAsyncMock.mockResolvedValueOnce({
      stdout: 'https://github.acme-corp.com/team/orca/pull/7\n'
    })

    await expect(
      createGitHubPullRequest(
        '/repo-root',
        {
          provider: 'github',
          base: 'main',
          head: 'feature/create-pr',
          title: 'GHES PR'
        },
        'local'
      )
    ).resolves.toEqual({
      ok: true,
      number: 7,
      url: 'https://github.acme-corp.com/team/orca/pull/7'
    })

    const [args, options] = ghExecFileAsyncMock.mock.calls[1]
    // The runner host-qualifies argv at spawn time from options.host, so the
    // mocked call sees a bare owner/repo plus the host in exec options.
    expect(args[args.indexOf('--repo') + 1]).toBe('team/orca')
    expect(options).toMatchObject({ host: 'github.acme-corp.com' })
  })

  it('routes the GHES existing-PR fallback lookup through options.host (#8312)', async () => {
    getOwnerRepoMock.mockResolvedValue(null)
    getEnterpriseGitHubRepoSlugMock.mockResolvedValue({
      owner: 'team',
      repo: 'orca',
      host: 'github.acme-corp.com'
    })
    mockNonForkRepository()
    // Create reports "already exists", forcing the pr-list fallback.
    ghExecFileAsyncMock
      .mockRejectedValueOnce(
        Object.assign(new Error('exists'), {
          stderr: 'a pull request for branch "feature/create-pr" already exists',
          stdout: ''
        })
      )
      .mockResolvedValueOnce({
        stdout: JSON.stringify([
          { number: 9, url: 'https://github.acme-corp.com/team/orca/pull/9' }
        ])
      })

    await expect(
      createGitHubPullRequest(
        '/repo-root',
        {
          provider: 'github',
          base: 'main',
          head: 'feature/create-pr',
          title: 'GHES PR'
        },
        'local'
      )
    ).resolves.toMatchObject({
      ok: false,
      code: 'already_exists',
      existingReview: { number: 9, url: 'https://github.acme-corp.com/team/orca/pull/9' }
    })

    const [listArgs, listOptions] = ghExecFileAsyncMock.mock.calls[2]
    expect(listArgs).toEqual(expect.arrayContaining(['pr', 'list']))
    expect(listArgs[listArgs.indexOf('--repo') + 1]).toBe('team/orca')
    expect(listOptions).toMatchObject({ host: 'github.acme-corp.com' })
  })

  it('runs local WSL project pull request creation through the selected distro', async () => {
    getOwnerRepoMock.mockResolvedValue({ owner: 'acme', repo: 'widgets' })
    mockNonForkRepository()
    ghExecFileAsyncMock.mockResolvedValueOnce({
      stdout: JSON.stringify({
        number: 43,
        url: 'https://github.com/acme/widgets/pull/43'
      })
    })

    await expect(
      createGitHubPullRequest(
        '/repo-root',
        {
          provider: 'github',
          base: 'main',
          head: 'feature/wsl-create-pr',
          title: 'WSL Create PR'
        },
        'local',
        { localGitExecOptions: { wslDistro: 'Ubuntu' } }
      )
    ).resolves.toEqual({
      ok: true,
      number: 43,
      url: 'https://github.com/acme/widgets/pull/43'
    })

    const [, options] = ghExecFileAsyncMock.mock.calls[1]
    expect(options).toMatchObject({
      cwd: '/repo-root',
      wslDistro: 'Ubuntu',
      timeout: 60_000,
      idempotent: false
    })
  })

  it('creates SSH-backed pull requests without using the remote path as a local cwd', async () => {
    getOwnerRepoMock.mockResolvedValue({ owner: 'acme', repo: 'widgets' })
    mockNonForkRepository()
    ghExecFileAsyncMock.mockResolvedValueOnce({
      stdout: JSON.stringify({
        number: 45,
        url: 'https://github.com/acme/widgets/pull/45'
      })
    })

    await expect(
      createGitHubPullRequest(
        '/remote/repo-root',
        {
          provider: 'github',
          base: 'main',
          head: 'feature/ssh-create-pr',
          title: 'SSH Create PR'
        },
        'ssh:ssh-1'
      )
    ).resolves.toEqual({
      ok: true,
      number: 45,
      url: 'https://github.com/acme/widgets/pull/45'
    })

    expect(getOwnerRepoForRemoteMock).toHaveBeenCalledWith(
      '/remote/repo-root',
      'origin',
      'ssh-1',
      {}
    )
    const [args, options] = ghExecFileAsyncMock.mock.calls[1]
    expect(args).toEqual(
      expect.arrayContaining([
        'pr',
        'create',
        '--repo',
        'acme/widgets',
        '--base',
        'main',
        '--head',
        'feature/ssh-create-pr'
      ])
    )
    expect(options).toMatchObject({
      timeout: 60_000,
      idempotent: false
    })
    expect(options).not.toHaveProperty('cwd')
  })

  it('falls back to parsing the PR URL for older gh output', async () => {
    getOwnerRepoMock.mockResolvedValue({ owner: 'acme', repo: 'widgets' })
    mockNonForkRepository()
    ghExecFileAsyncMock.mockResolvedValueOnce({
      stdout: 'https://github.com/acme/widgets/pull/43\n'
    })

    await expect(
      createGitHubPullRequest(
        '/repo-root',
        {
          provider: 'github',
          base: 'main',
          head: 'feature/url-output',
          title: 'URL output'
        },
        'local'
      )
    ).resolves.toEqual({
      ok: true,
      number: 43,
      url: 'https://github.com/acme/widgets/pull/43'
    })
  })

  it('returns the existing PR when gh reports an already-open pull request', async () => {
    getOwnerRepoMock.mockResolvedValue({ owner: 'acme', repo: 'widgets' })
    mockNonForkRepository()
    ghExecFileAsyncMock
      .mockRejectedValueOnce({ stderr: 'a pull request already exists for feature/existing' })
      .mockResolvedValueOnce({
        stdout: JSON.stringify([
          {
            number: 44,
            url: 'https://github.com/acme/widgets/pull/44'
          }
        ])
      })

    await expect(
      createGitHubPullRequest(
        '/repo-root',
        {
          provider: 'github',
          base: 'main',
          head: 'refs/remotes/origin/feature/existing',
          title: 'Existing'
        },
        'local'
      )
    ).resolves.toEqual({
      ok: false,
      code: 'already_exists',
      error: 'A pull request already exists for this branch.',
      existingReview: {
        number: 44,
        url: 'https://github.com/acme/widgets/pull/44'
      }
    })

    expect(ghExecFileAsyncMock.mock.calls[2]).toEqual([
      [
        'pr',
        'list',
        '--repo',
        'acme/widgets',
        '--head',
        'feature/existing',
        '--base',
        'main',
        '--state',
        'open',
        '--limit',
        '2',
        '--json',
        'number,url'
      ],
      // Why: dotcom slugs resolve with host:'github.com' so creation stays
      // pinned against a process-level GH_HOST.
      { cwd: '/repo-root', host: 'github.com' }
    ])
  })

  it('validates base, head, and title before invoking gh', async () => {
    getOwnerRepoMock.mockResolvedValue({ owner: 'acme', repo: 'widgets' })
    mockNonForkRepository()

    await expect(
      createGitHubPullRequest(
        '/repo-root',
        {
          provider: 'github',
          base: 'refs/heads/feature',
          head: 'feature',
          title: 'Feature'
        },
        'local'
      )
    ).resolves.toEqual({
      ok: false,
      code: 'validation',
      error: 'Create PR failed: choose a different base branch before creating a pull request.'
    })

    expect(ghExecFileAsyncMock).not.toHaveBeenCalled()
    expect(acquireMock).not.toHaveBeenCalled()
  })
})
