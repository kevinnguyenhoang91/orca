import type { HostedReviewProvider } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import type { WorkspaceAttachmentMutation } from '../../../../../../shared/workspace-attachments/workspace-attachment-mutation'
import type { WorkspaceAttachment } from '../../../../../../shared/worktree/types'
import { getGitHubItemUrlRepository } from '../../../../../../shared/worktree/github-linked-item-url'

type WorktreeReviewLink = Partial<{
  linkedPR: number
  linkedGitLabMR: number
  linkedBitbucketPR: number
  linkedAzureDevOpsPR: number
  linkedGiteaPR: number
  linkedItems: WorkspaceAttachment[]
}> &
  WorkspaceAttachmentMutation

type HostedReviewLookupLink = Partial<{
  linkedGitHubPR: number
  linkedGitLabMR: number
  linkedBitbucketPR: number
  linkedAzureDevOpsPR: number
  linkedGiteaPR: number
}>

export type CreatedHostedReviewLink = {
  worktree: WorktreeReviewLink
  lookup: HostedReviewLookupLink
}

export function resolveCreatedHostedReviewLink(
  review: { provider: HostedReviewProvider; number: number; url: string },
  /** The workspace's current attachments, read just before linking. */
  existingItems: readonly WorkspaceAttachment[]
): CreatedHostedReviewLink {
  const { provider, number } = review
  switch (provider) {
    case 'github':
      return {
        worktree: { linkedPR: number, ...githubCreatedReviewItems(review, existingItems) },
        lookup: { linkedGitHubPR: number }
      }
    case 'gitlab':
      return { worktree: { linkedGitLabMR: number }, lookup: { linkedGitLabMR: number } }
    case 'azure-devops':
      return {
        worktree: { linkedAzureDevOpsPR: number },
        lookup: { linkedAzureDevOpsPR: number }
      }
    case 'gitea':
      return { worktree: { linkedGiteaPR: number }, lookup: { linkedGiteaPR: number } }
    case 'bitbucket':
      return { worktree: { linkedBitbucketPR: number }, lookup: { linkedBitbucketPR: number } }
    case 'unsupported':
      return { worktree: {}, lookup: {} }
  }
}

/** Save the PR URL: a number alone resolves against origin, but a fork's PR may live in its parent. */
function githubCreatedReviewItems(
  review: { number: number; url: string },
  existingItems: readonly WorkspaceAttachment[]
): Pick<WorktreeReviewLink, 'linkedItems' | 'linkedItemsBase'> {
  if (!getGitHubItemUrlRepository(review.url, 'pr', review.number)) {
    return {}
  }
  const created: WorkspaceAttachment = {
    provider: 'github',
    type: 'pr',
    number: review.number,
    url: review.url
  }
  const isSameNumberPR = (item: WorkspaceAttachment): boolean =>
    item.provider === 'github' && item.type === 'pr' && item.number === review.number
  // Same number in another repo (fork #42 vs parent #42) would win selection; the created PR replaces it.
  const prior = existingItems.find(
    (item) => isSameNumberPR(item) && (!item.url || item.url === review.url)
  )
  const replacement = prior ? { ...prior, ...created } : created
  const insertAt = existingItems.findIndex(isSameNumberPR)
  const others = existingItems.filter((item) => !isSameNumberPR(item))
  return {
    linkedItems:
      insertAt === -1
        ? [...others, replacement]
        : [...others.slice(0, insertAt), replacement, ...others.slice(insertAt)],
    linkedItemsBase: [...existingItems]
  }
}
