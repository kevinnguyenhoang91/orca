import { normalizeHostedReviewBaseRef as stripBaseRef } from '../../../../../../shared/source-control/hosted-review/hosted-review-refs'

export function resolveCreateReviewDefaultBaseRef({
  currentBaseRef,
  eligibilityDefaultBaseRef
}: {
  currentBaseRef?: string | null
  eligibilityDefaultBaseRef?: string | null
}): string {
  // Prefer remote-validated defaults over local-only stack parents; manual base edits still win through resync suppression.
  return stripBaseRef(eligibilityDefaultBaseRef?.trim() || currentBaseRef?.trim() || '')
}

/** Qualify the AI diff base with the target's remote so the description matches the review's real base. */
export function pullRequestGenerationDiffBase(base: string, remoteName?: string | null): string {
  const branch = stripBaseRef(base.trim())
  return remoteName && branch ? `${remoteName}/${branch}` : branch
}

/** Generation echoes its diff base; submission and the form need the bare branch. */
export function pullRequestGenerationResultBase(base: string, remoteName?: string | null): string {
  const prefix = remoteName ? `${remoteName}/` : null
  return stripBaseRef(prefix && base.startsWith(prefix) ? base.slice(prefix.length) : base)
}
