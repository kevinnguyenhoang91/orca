import { resolveGitHubApiRepositoryCandidates } from '../repositories/github-api-repository'
import type { PRWatchWorkspace } from './pr-watch-types'

/** GitHub repositories a chat's checkout owns: its remotes, plus the persisted fork parent when no remote names it. */
export async function prWatchWorkspaceRepositories(workspace: PRWatchWorkspace) {
  const { candidates } = await resolveGitHubApiRepositoryCandidates(
    workspace.repoPath,
    workspace.connectionId,
    { wslDistro: workspace.wslDistro },
    workspace.persistedForkParent
  )
  return candidates
}
