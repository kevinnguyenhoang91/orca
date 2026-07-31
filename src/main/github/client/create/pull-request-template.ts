import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ghExecFileAsync, ghRepoExecOptions, githubRepoContext } from '../../gh-utils'
import {
  getHostedReviewLocalGitOptions,
  type HostedReviewExecutionOptions
} from '../../../source-control/hosted-review-git-options'
import { githubHostExecOptions, type GitHubApiRepository } from '../../github-api-repository'
export async function findOpenPRByHeadBase(args: {
  repoPath: string
  repo: GitHubApiRepository
  head: string
  base: string
  connectionId?: string | null
  options?: HostedReviewExecutionOptions
}): Promise<{ number: number; url: string } | null> {
  const localGitOptions = getHostedReviewLocalGitOptions(args.options)
  const context = githubRepoContext(args.repoPath, args.connectionId, localGitOptions)
  const forkHead = args.head.includes(':')
  const command = forkHead
    ? [
        'api',
        `repos/${args.repo.owner}/${args.repo.repo}/pulls?head=${encodeURIComponent(args.head)}&base=${encodeURIComponent(args.base)}&state=open&per_page=2`
      ]
    : [
        'pr',
        'list',
        '--repo',
        `${args.repo.owner}/${args.repo.repo}`,
        '--head',
        args.head,
        '--base',
        args.base,
        '--state',
        'open',
        '--limit',
        '2',
        '--json',
        'number,url'
      ]
  const { stdout } = await ghExecFileAsync(command, {
    ...ghRepoExecOptions(context),
    ...(args.connectionId ? {} : localGitOptions),
    ...githubHostExecOptions(args.repo)
  })
  const list: unknown = JSON.parse(stdout)
  if (!Array.isArray(list) || list.length !== 1) {
    return null
  }
  const pr: unknown = list[0]
  if (!pr || typeof pr !== 'object' || !('number' in pr)) {
    return null
  }
  const url = forkHead ? 'html_url' in pr && pr.html_url : 'url' in pr && pr.url
  return typeof pr.number === 'number' && pr.number > 0 && typeof url === 'string'
    ? { number: pr.number, url }
    : null
}

export async function readPullRequestTemplate(
  repoPath: string,
  connectionId?: string | null
): Promise<string> {
  const relativeCandidates = [
    '.github/pull_request_template.md',
    '.github/PULL_REQUEST_TEMPLATE.md',
    'pull_request_template.md',
    'PULL_REQUEST_TEMPLATE.md',
    'docs/pull_request_template.md',
    'docs/PULL_REQUEST_TEMPLATE.md'
  ]
  if (connectionId) {
    return ''
  }
  for (const relativeCandidate of relativeCandidates) {
    try {
      return await readFile(join(repoPath, relativeCandidate), 'utf8')
    } catch {
      // Try the next conventional PR template path.
    }
  }
  return ''
}
