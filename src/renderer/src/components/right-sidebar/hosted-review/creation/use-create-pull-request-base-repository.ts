import { useCallback, useMemo, useState } from 'react'
import type { GitHubRepositoryIdentity } from '../../../../../../shared/github/repositories/repository-identity'
import type {
  HostedReviewBaseRepository,
  HostedReviewCreationEligibility
} from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import {
  resolveSelectedBaseRepository,
  selectableBaseRepositories,
  type CreatePullRequestBaseRepositoryPicker
} from './create-pull-request-base-repository'

/** Review target for the open composer: the user's pick for this context, else the host default. */
export function useCreatePullRequestBaseRepository(
  eligibility: HostedReviewCreationEligibility | null,
  contextKey: string | null
): {
  target: HostedReviewBaseRepository | null
  picker: CreatePullRequestBaseRepositoryPicker | null
  resetSelection: () => void
} {
  const [selection, setSelection] = useState<{
    key: string
    repository: GitHubRepositoryIdentity
  } | null>(null)
  const options = selectableBaseRepositories(eligibility)
  const target = resolveSelectedBaseRepository(
    eligibility,
    selection?.key === contextKey ? selection.repository : null
  )
  const resetSelection = useCallback(() => setSelection(null), [])
  const picker = useMemo<CreatePullRequestBaseRepositoryPicker | null>(
    () =>
      target && contextKey
        ? {
            options,
            selected: target,
            onSelect: (repository) => setSelection({ key: contextKey, repository })
          }
        : null,
    [contextKey, options, target]
  )
  return { target, picker, resetSelection }
}
