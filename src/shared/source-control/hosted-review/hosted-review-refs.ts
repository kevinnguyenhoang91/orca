import type { BaseRefSearchResult } from '../../repository/repo-types'

export function normalizeHostedReviewHeadRef(ref: string): string {
  return ref
    .trim()
    .replace(/^refs\/heads\//, '')
    .replace(/^refs\/remotes\/[^/]+\//, '')
}

export function normalizeHostedReviewBaseRef(ref: string): string {
  const normalized = normalizeHostedReviewHeadRef(ref)
  return normalized.replace(/^(origin|upstream)\//, '')
}

/** Exclude only a remote's direct symbolic HEAD, preserving branches like feature/HEAD. */
export function isRemoteHeadRef(ref: string, remotes: readonly string[] = []): boolean {
  // Every true result ends in `/HEAD`, so ordinary refs can skip the remote copy+sort.
  if (!ref.endsWith('/HEAD')) {
    return false
  }
  const shortRef = ref.startsWith('refs/remotes/') ? ref.slice('refs/remotes/'.length) : ref
  const remote = [...remotes]
    .sort((left, right) => right.length - left.length)
    .find((candidate) => shortRef.startsWith(`${candidate}/`))
  if (remote) {
    return shortRef.slice(remote.length + 1) === 'HEAD'
  }
  // Unconfigured stale remotes are unambiguous only as <remote>/HEAD.
  return shortRef.split('/').length === 2 && shortRef.endsWith('/HEAD')
}

export function normalizeCreateReviewBaseSearchResults(
  results: readonly BaseRefSearchResult[],
  /** Keep only branches under this remote; null keeps every remote, remote prefix stripped. */
  remoteName: string | null = null
): string[] {
  const seen = new Set<string>()
  const branches: string[] = []
  for (const result of results) {
    const branch =
      remoteName === null
        ? anyRemoteBranchName(result)
        : remoteBranchName(result.refName.trim(), remoteName)
    if (!branch || seen.has(branch)) {
      continue
    }
    seen.add(branch)
    branches.push(branch)
  }
  return branches
}

function anyRemoteBranchName(result: BaseRefSearchResult): string {
  // APIs need branch names; detailed search resolves remote-qualified refs, including slash-containing remote names.
  return result.refName.startsWith('refs/') && result.localBranchName
    ? result.localBranchName.trim()
    : normalizeHostedReviewBaseRef((result.localBranchName || result.refName).trim())
}

function remoteBranchName(refName: string, remoteName: string): string | null {
  const shortRef = refName.startsWith('refs/remotes/')
    ? refName.slice('refs/remotes/'.length)
    : refName.startsWith('refs/')
      ? null
      : refName
  const prefix = `${remoteName}/`
  if (!shortRef?.startsWith(prefix)) {
    return null
  }
  const branch = shortRef.slice(prefix.length)
  return branch && branch !== 'HEAD' ? branch : null
}
