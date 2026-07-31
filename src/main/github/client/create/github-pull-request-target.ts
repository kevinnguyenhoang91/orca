import {
  acquire,
  ghExecFileAsync,
  ghRepoExecOptions,
  githubRepoContext,
  release
} from '../../gh-utils'
import {
  githubHostExecOptions,
  githubRepositoryWebHost,
  type GitHubApiRepository
} from '../../github-api-repository'
import {
  getHostedReviewLocalGitOptions,
  type HostedReviewExecutionOptions
} from '../../../source-control/hosted-review-git-options'
import { getRepoUpstream } from '../fetch/repo-slug-upstream'
import { isNotFoundGhError } from '../gh-error-predicates'

function networkRoot(value: unknown): string | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  const root = 'source' in value && value.source ? value.source : value
  if (!root || typeof root !== 'object' || !('full_name' in root)) {
    return null
  }
  return typeof root.full_name === 'string' ? root.full_name.toLowerCase() : null
}

function targetGhOptions(
  repoPath: string,
  repository: GitHubApiRepository,
  connectionId?: string | null,
  options: HostedReviewExecutionOptions = {}
) {
  const localGitOptions = getHostedReviewLocalGitOptions(options)
  return {
    ...ghRepoExecOptions(githubRepoContext(repoPath, connectionId, localGitOptions)),
    ...(connectionId ? {} : localGitOptions),
    ...githubHostExecOptions(repository),
    timeout: 10_000
  }
}

export async function resolveGitHubPullRequestTarget(
  repoPath: string,
  headRepo: GitHubApiRepository,
  connectionId?: string | null,
  options: HostedReviewExecutionOptions = {}
): Promise<GitHubApiRepository> {
  const candidate = await getRepoUpstream(repoPath, connectionId, options).catch(() => null)
  if (
    !candidate ||
    githubRepositoryWebHost(candidate).toLowerCase() !==
      githubRepositoryWebHost(headRepo).toLowerCase()
  ) {
    return headRepo
  }

  const execOptions = targetGhOptions(repoPath, headRepo, connectionId, options)
  await acquire()
  try {
    const [head, target] = await Promise.all(
      [headRepo, candidate].map(async (repository) => {
        const { stdout } = await ghExecFileAsync(
          ['api', `repos/${repository.owner}/${repository.repo}`],
          execOptions
        )
        return networkRoot(JSON.parse(stdout))
      })
    )
    return head && target && head === target ? candidate : headRepo
  } catch {
    return headRepo
  } finally {
    release()
  }
}

export async function githubPullRequestTargetHasBase(
  repoPath: string,
  target: GitHubApiRepository,
  base: string,
  connectionId?: string | null,
  options: HostedReviewExecutionOptions = {}
): Promise<boolean> {
  await acquire()
  try {
    await ghExecFileAsync(
      ['api', `repos/${target.owner}/${target.repo}/branches/${encodeURIComponent(base)}`],
      targetGhOptions(repoPath, target, connectionId, options)
    )
    return true
  } catch (error) {
    if (isNotFoundGhError(error)) {
      return false
    }
    throw error
  } finally {
    release()
  }
}

export async function githubPullRequestTargetDefaultBase(
  repoPath: string,
  target: GitHubApiRepository,
  connectionId?: string | null,
  options: HostedReviewExecutionOptions = {}
): Promise<string | null> {
  await acquire()
  try {
    const { stdout } = await ghExecFileAsync(
      ['api', `repos/${target.owner}/${target.repo}`],
      targetGhOptions(repoPath, target, connectionId, options)
    )
    const value: unknown = JSON.parse(stdout)
    return value &&
      typeof value === 'object' &&
      'default_branch' in value &&
      typeof value.default_branch === 'string'
      ? value.default_branch
      : null
  } finally {
    release()
  }
}
