import * as z from 'zod'
import {
  hostedReviewBaseRepositorySchema,
  type MobileGitHubRepositoryIdentity,
  type MobileHostedReviewBaseRepository
} from './hosted-review-reply-schema'

// GitHub owner/repo names are case-insensitive; the host keeps GHES apart from github.com.
export function sameMobileBaseRepository(
  a: MobileGitHubRepositoryIdentity,
  b: MobileGitHubRepositoryIdentity
): boolean {
  return (
    (a.host ?? '').toLowerCase() === (b.host ?? '').toLowerCase() &&
    a.owner.toLowerCase() === b.owner.toLowerCase() &&
    a.repo.toLowerCase() === b.repo.toLowerCase()
  )
}

export function mobileBaseRepositoryLabel(repository: MobileGitHubRepositoryIdentity): string {
  return `${repository.owner}/${repository.repo}`
}

// Generation diffs against the target's remote ref; the bare name could resolve to the fork's branch.
export function mobileGenerationDiffBase(
  base: string,
  target: MobileHostedReviewBaseRepository | null
): string {
  return target?.remoteName ? `${target.remoteName}/${base}` : base
}

/** Hosts that ignore `baseRepository` publish fewer than two targets; then the client must not offer a choice. */
export function selectableMobileBaseRepositories(
  targets: readonly MobileHostedReviewBaseRepository[] | undefined
): MobileHostedReviewBaseRepository[] {
  return targets && targets.length >= 2 ? [...targets] : []
}

export function defaultMobileBaseRepository(
  targets: readonly MobileHostedReviewBaseRepository[],
  preferred: MobileGitHubRepositoryIdentity | null | undefined
): MobileHostedReviewBaseRepository | null {
  return (
    (preferred &&
      targets.find((target) => sameMobileBaseRepository(target.repository, preferred))) ||
    targets.find((target) => target.isHeadRepository) ||
    targets[0] ||
    null
  )
}

const keptTargetsSchema = z.array(hostedReviewBaseRepositorySchema)

// Draft fields are strings, so the targets ride along as JSON; '' means the host offered no choice.
export function encodeMobileBaseRepositories(
  targets: readonly MobileHostedReviewBaseRepository[]
): string {
  return targets.length > 0 ? JSON.stringify(targets) : ''
}

export function decodeMobileBaseRepositories(text: string): MobileHostedReviewBaseRepository[] {
  if (!text) {
    return []
  }
  try {
    const parsed = keptTargetsSchema.safeParse(JSON.parse(text))
    return parsed.success ? selectableMobileBaseRepositories(parsed.data) : []
  } catch {
    return []
  }
}

export function mobileBaseRepositoryKey(repository: MobileGitHubRepositoryIdentity): string {
  return [repository.host ?? '', repository.owner, repository.repo].join('/').toLowerCase()
}

export function findMobileBaseRepository(
  targets: readonly MobileHostedReviewBaseRepository[],
  key: string
): MobileHostedReviewBaseRepository | null {
  return targets.find((target) => mobileBaseRepositoryKey(target.repository) === key) ?? null
}

/**
 * What to send with create. The fresh eligibility must still list the chosen target: an older host drops
 * `baseRepository`, and a non-head target sent there would silently open the review in the fork.
 */
export function resolveMobileCreateBaseRepository(
  selected: MobileHostedReviewBaseRepository | null | undefined,
  freshTargets: readonly MobileHostedReviewBaseRepository[] | undefined
): { ok: true; baseRepository?: MobileGitHubRepositoryIdentity } | { ok: false } {
  if (!selected) {
    return { ok: true }
  }
  const offered = selectableMobileBaseRepositories(freshTargets).some((target) =>
    sameMobileBaseRepository(target.repository, selected.repository)
  )
  if (offered) {
    return { ok: true, baseRepository: selected.repository }
  }
  return selected.isHeadRepository ? { ok: true } : { ok: false }
}
