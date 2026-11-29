import type { ExecutionHostId } from '../../shared/execution-host/execution-host'
import type { GitHubRepositoryIdentity } from '../../shared/github/repositories/repository-identity'
import { githubRepoIdentityKey } from '../../shared/github/repositories/repository-identity-key'
import type { HostedReviewBaseRepository } from '../../shared/source-control/hosted-review/hosted-review-contracts'
import { listCachedRemoteNames } from '../git/remotes/remote-name-listing'
import { ghExecFileAsync } from '../git/command-runner/hosted-cli/gh-exec-file'
import {
  resolveGitHubApiRepository,
  resolveGitHubApiRepositoryCandidates
} from '../github/repositories/github-api-repository'
import { getGitHubApiRepositoryForRemote } from '../github/repositories/github-api-repository-remote-probe'
import {
  ghRepoExecOptions,
  githubRepoContext
} from '../github/repositories/github-repository-identity'
import {
  githubHostExecOptions,
  githubRepositoryWebHost
} from '../github/repositories/github-repository-host'
import { baseRefExistsOnRemote, getRemoteHeadBranch } from './hosted-review-creation-git-state'
import { hostedReviewSshConnectionId } from './hosted-review-execution-host'
import {
  getHostedReviewLocalGitOptions,
  type HostedReviewExecutionOptions
} from './hosted-review-git-options'

export type HostedReviewTargetRepositories = {
  /** Origin: the repository the head branch is pushed to. */
  headRepository: GitHubRepositoryIdentity
  /** Fork parent first when known, then the head repository. */
  repositories: GitHubRepositoryIdentity[]
}

export type HostedReviewBaseRepositories = {
  baseRepositories: HostedReviewBaseRepository[]
  defaultBaseRepository: GitHubRepositoryIdentity
}

function sameRepository(left: GitHubRepositoryIdentity, right: GitHubRepositoryIdentity): boolean {
  return githubRepoIdentityKey(left) === githubRepoIdentityKey(right)
}

/** GitHub repositories a review from this clone may target: origin and its fork parent (`upstream` remote, else `Repo.upstream`). */
export async function resolveHostedReviewTargetRepositories(
  repoPath: string,
  executionHostId: ExecutionHostId,
  options: HostedReviewExecutionOptions = {}
): Promise<HostedReviewTargetRepositories | null> {
  const { candidates, headRepo } = await resolveGitHubApiRepositoryCandidates(
    repoPath,
    hostedReviewSshConnectionId(executionHostId),
    getHostedReviewLocalGitOptions(options),
    options.persistedForkParent
  )
  if (!headRepo) {
    return null
  }
  const parent = candidates.find((candidate) => !sameRepository(candidate, headRepo))
  // GitHub cannot open a pull request across servers.
  const usableParent =
    parent &&
    githubRepositoryWebHost(parent).toLowerCase() ===
      githubRepositoryWebHost(headRepo).toLowerCase()
      ? parent
      : null
  return {
    headRepository: headRepo,
    repositories: usableParent ? [usableParent, headRepo] : [headRepo]
  }
}

/** The allowed target matching a client-supplied repository, host-verified; null when it is not a target. */
export async function findHostedReviewTargetRepository(
  repoPath: string,
  requested: GitHubRepositoryIdentity,
  targets: HostedReviewTargetRepositories,
  executionHostId: ExecutionHostId,
  options: HostedReviewExecutionOptions = {}
): Promise<GitHubRepositoryIdentity | null> {
  const verified = await resolveGitHubApiRepository(
    repoPath,
    requested,
    hostedReviewSshConnectionId(executionHostId),
    getHostedReviewLocalGitOptions(options)
  )
  return verified
    ? (targets.repositories.find((repository) => sameRepository(repository, verified)) ?? null)
    : null
}

async function remoteNameForRepository(
  repository: GitHubRepositoryIdentity,
  preferredRemote: string,
  skippedRemotes: ReadonlySet<string>,
  repoPath: string,
  executionHostId: ExecutionHostId,
  options: HostedReviewExecutionOptions
): Promise<string | null> {
  const connectionId = hostedReviewSshConnectionId(executionHostId)
  const localGitOptions = getHostedReviewLocalGitOptions(options)
  // SSH listings are unavailable; the conventional name is still probed.
  const listed = await listCachedRemoteNames(repoPath, connectionId, localGitOptions).catch(
    () => null
  )
  const remotes = [
    preferredRemote,
    ...(listed ?? []).filter((name) => name !== preferredRemote)
  ].filter((name) => !skippedRemotes.has(name))
  for (const remote of remotes) {
    const remoteRepository = await getGitHubApiRepositoryForRemote(
      repoPath,
      remote,
      connectionId,
      localGitOptions
    ).catch(() => null)
    if (remoteRepository && sameRepository(remoteRepository, repository)) {
      return remote
    }
  }
  return null
}

const DEFAULT_BRANCH_TTL_MS = 10 * 60_000
const DEFAULT_BRANCH_FAILURE_TTL_MS = 60_000
const DEFAULT_BRANCH_CACHE_MAX_ENTRIES = 256
const defaultBranchCache = new Map<string, { value: Promise<string | null>; expiresAt: number }>()

/** @internal - exposed for tests only */
export function _resetHostedReviewDefaultBranchCache(): void {
  defaultBranchCache.clear()
}

async function readGitHubDefaultBranch(
  repository: GitHubRepositoryIdentity,
  repoPath: string,
  executionHostId: ExecutionHostId,
  options: HostedReviewExecutionOptions
): Promise<string | null> {
  const key = githubRepoIdentityKey(repository)
  const now = Date.now()
  const cached = defaultBranchCache.get(key)
  if (cached && cached.expiresAt > now) {
    return cached.value
  }
  const context = githubRepoContext(
    repoPath,
    hostedReviewSshConnectionId(executionHostId),
    getHostedReviewLocalGitOptions(options)
  )
  const value = ghExecFileAsync(
    ['api', `repos/${repository.owner}/${repository.repo}`, '--jq', '.default_branch'],
    { ...ghRepoExecOptions(context), ...githubHostExecOptions(repository), timeout: 10_000 }
  ).then(
    ({ stdout }) => stdout.trim() || null,
    () => {
      // Failures (including rate-limit refusals) retry after a short window instead of every open.
      defaultBranchCache.set(key, { value, expiresAt: Date.now() + DEFAULT_BRANCH_FAILURE_TTL_MS })
      return null
    }
  )
  defaultBranchCache.delete(key)
  defaultBranchCache.set(key, { value, expiresAt: now + DEFAULT_BRANCH_TTL_MS })
  while (defaultBranchCache.size > DEFAULT_BRANCH_CACHE_MAX_ENTRIES) {
    const oldest = defaultBranchCache.keys().next().value
    if (oldest === undefined) {
      break
    }
    defaultBranchCache.delete(oldest)
  }
  return value
}

/** Selectable review targets with their tracking remote and default branch. */
export async function resolveHostedReviewBaseRepositories(
  repoPath: string,
  executionHostId: ExecutionHostId,
  options: HostedReviewExecutionOptions = {}
): Promise<HostedReviewBaseRepositories | null> {
  const targets = await resolveHostedReviewTargetRepositories(repoPath, executionHostId, options)
  if (!targets) {
    return null
  }
  const { headRepository } = targets
  const headRemote = await remoteNameForRepository(
    headRepository,
    'origin',
    new Set(),
    repoPath,
    executionHostId,
    options
  )
  const baseRepositories = await Promise.all(
    targets.repositories.map(async (repository): Promise<HostedReviewBaseRepository> => {
      const isHeadRepository = sameRepository(repository, headRepository)
      const remoteName = isHeadRepository
        ? headRemote
        : await remoteNameForRepository(
            repository,
            'upstream',
            new Set(headRemote ? [headRemote] : []),
            repoPath,
            executionHostId,
            options
          )
      // Manually added remotes rarely record HEAD; the cached API read covers them too.
      const defaultBranch =
        (remoteName
          ? await getRemoteHeadBranch(repoPath, remoteName, executionHostId, options)
          : null) ?? (await readGitHubDefaultBranch(repository, repoPath, executionHostId, options))
      return { repository, remoteName, defaultBranch, isHeadRepository }
    })
  )
  return { baseRepositories, defaultBaseRepository: targets.repositories[0] }
}

/** The target a request names; absent means the default (origin for create input). Null when it is not a target. */
export function selectHostedReviewBaseRepository(
  resolved: HostedReviewBaseRepositories | null,
  request: {
    baseRepository?: GitHubRepositoryIdentity | null
    absentBaseRepositoryIsHead?: boolean
  }
): HostedReviewBaseRepository | null {
  const candidates = resolved?.baseRepositories ?? []
  const head = candidates.find((candidate) => candidate.isHeadRepository)
  if (!request.baseRepository) {
    return (request.absentBaseRepositoryIsHead ? head : candidates[0]) ?? null
  }
  // Older clients omit host; the fork shares its parent's server.
  const requested = {
    ...request.baseRepository,
    host: request.baseRepository.host ?? head?.repository.host
  }
  return candidates.find((candidate) => sameRepository(candidate.repository, requested)) ?? null
}

/** Review targets (GitHub only), the requested non-head target, and whether the submitted base is on its remote. */
export async function resolveHostedReviewTargetBase(
  args: HostedReviewExecutionOptions & {
    githubProvider: boolean
    repoPath: string
    executionHostId: ExecutionHostId
    base?: string | null
    baseRepository?: GitHubRepositoryIdentity | null
    absentBaseRepositoryIsHead?: boolean
  }
): Promise<{
  baseRepositories: HostedReviewBaseRepositories | null
  crossRepositoryTarget: HostedReviewBaseRepository | null
  candidateBase: string | null
  candidateBaseOnRemote: boolean
}> {
  const baseRepositories = args.githubProvider
    ? await resolveHostedReviewBaseRepositories(args.repoPath, args.executionHostId, args).catch(
        () => null
      )
    : null
  const target = selectHostedReviewBaseRepository(baseRepositories, args)
  const candidateBase = args.base?.trim() || null
  let candidateBaseOnRemote = false
  if (candidateBase) {
    // Non-forks keep the any-remote probe; with a choice, only the target's remote counts.
    // A target without a remote cannot be probed locally; GitHub rejects bad bases at creation.
    const scopedRemote =
      target && (baseRepositories?.baseRepositories.length ?? 0) > 1 ? target.remoteName : undefined
    candidateBaseOnRemote =
      scopedRemote === null ||
      (await baseRefExistsOnRemote(
        candidateBase,
        args.repoPath,
        args.executionHostId,
        args,
        scopedRemote
      ))
  }
  return {
    baseRepositories,
    crossRepositoryTarget: target && !target.isHeadRepository ? target : null,
    candidateBase,
    candidateBaseOnRemote
  }
}
