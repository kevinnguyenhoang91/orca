import type { GitHubRepositoryIdentity } from '../../../../../../shared/github/repositories/repository-identity'
import { githubRepoIdentityKey } from '../../../../../../shared/github/repositories/repository-identity-key'
import type {
  HostedReviewBaseRepository,
  HostedReviewCreationEligibility
} from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { normalizeHostedReviewBaseRef as stripBaseRef } from '../../../../../../shared/source-control/hosted-review/hosted-review-refs'

export type CreatePullRequestBaseRepositoryPicker = {
  options: HostedReviewBaseRepository[]
  selected: HostedReviewBaseRepository
  onSelect: (repository: GitHubRepositoryIdentity) => void
}

/** Fewer than two targets means an older host or a non-fork: no picker, and `baseRepository` is never sent. */
export function selectableBaseRepositories(
  eligibility: Pick<HostedReviewCreationEligibility, 'baseRepositories'> | null | undefined
): HostedReviewBaseRepository[] {
  const options = eligibility?.baseRepositories
  return options && options.length >= 2 ? options : []
}

export function resolveSelectedBaseRepository(
  eligibility:
    | Pick<HostedReviewCreationEligibility, 'baseRepositories' | 'defaultBaseRepository'>
    | null
    | undefined,
  chosen: GitHubRepositoryIdentity | null
): HostedReviewBaseRepository | null {
  const options = selectableBaseRepositories(eligibility)
  const find = (repository: GitHubRepositoryIdentity | null | undefined) => {
    const key = repository ? githubRepoIdentityKey(repository) : null
    return key ? options.find((option) => githubRepoIdentityKey(option.repository) === key) : null
  }
  return (
    find(chosen) ??
    find(eligibility?.defaultBaseRepository) ??
    options.find((option) => option.isHeadRepository) ??
    options[0] ??
    null
  )
}

/** A review into another repository: same-name branches are valid and stacking is unsupported. */
export function isCrossRepositoryTarget(
  target: HostedReviewBaseRepository | null | undefined
): boolean {
  return Boolean(target && !target.isHeadRepository)
}

/** Another repository starts on its own default branch; the head repository keeps the worktree default. */
export function resolveBaseRepositoryDefaultBaseRef(
  target: HostedReviewBaseRepository | null,
  fallbackBaseRef: string
): string {
  const targetDefault = stripBaseRef(target?.defaultBranch?.trim() ?? '')
  if (isCrossRepositoryTarget(target) && targetDefault) {
    return targetDefault
  }
  return fallbackBaseRef || targetDefault
}

export function createReviewBaseRepositoryInput(
  target: HostedReviewBaseRepository | null | undefined
): { baseRepository?: GitHubRepositoryIdentity } {
  return target ? { baseRepository: target.repository } : {}
}
