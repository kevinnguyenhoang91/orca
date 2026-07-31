import type { ExecutionHostId } from '../../../../shared/execution-host'
import { hostedReviewSshConnectionId } from '../../../source-control/hosted-review-execution-host'
import type {
  CreateHostedReviewInput,
  CreateHostedReviewResult
} from '../../../../shared/hosted-review'
import {
  normalizeHostedReviewBaseRef,
  normalizeHostedReviewHeadRef
} from '../../../../shared/hosted-review-refs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  ghExecFileAsync,
  acquire,
  release,
  ghRepoExecOptions,
  githubRepoContext
} from '../../gh-utils'
import {
  getHostedReviewLocalGitOptions,
  type HostedReviewExecutionOptions
} from '../../../source-control/hosted-review-git-options'
import { getCurrentBranch } from '../../../source-control/hosted-review-creation-git-state'
import { getOriginGitHubApiRepository, githubHostExecOptions } from '../../github-api-repository'
import { sameOwnerRepo } from '../github-exec-scope'
import {
  githubPullRequestTargetHasBase,
  resolveGitHubPullRequestTarget
} from './github-pull-request-target'
import { classifyCreatePRError, parseCreatePRPayload } from './create-pr-error-classification'
import { findOpenPRByHeadBase, readPullRequestTemplate } from './pull-request-template'
export async function createGitHubPullRequest(
  repoPath: string,
  input: CreateHostedReviewInput,
  executionHostId: ExecutionHostId,
  options: HostedReviewExecutionOptions = {}
): Promise<CreateHostedReviewResult> {
  if (input.provider !== 'github') {
    return {
      ok: false,
      code: 'unsupported_provider',
      error: 'Creating reviews for this provider is not supported yet.'
    }
  }

  // `gh` runs on this client whatever the host; only the git reads under it are routed.
  const connectionId = hostedReviewSshConnectionId(executionHostId)

  // Why: the origin owns the unqualified head branch; the upstream, when present, owns the PR target (#7331, #8843).
  const headRepo = await getOriginGitHubApiRepository(
    repoPath,
    connectionId,
    getHostedReviewLocalGitOptions(options)
  )
  if (!headRepo) {
    return {
      ok: false,
      code: 'unsupported_provider',
      error: 'Creating pull requests requires a GitHub remote.'
    }
  }
  const base = normalizeHostedReviewBaseRef(input.base)
  const headRef = normalizeHostedReviewHeadRef(
    input.head?.trim() || (await getCurrentBranch(repoPath, executionHostId, options))
  )
  const title = input.title.trim()
  if (!base || !title || !headRef || headRef === 'HEAD') {
    return {
      ok: false,
      code: 'validation',
      error: 'Create PR failed: base branch and title are required.'
    }
  }
  if (headRef && headRef.toLowerCase() === base.toLowerCase()) {
    return {
      ok: false,
      code: 'validation',
      error: 'Create PR failed: choose a different base branch before creating a pull request.'
    }
  }

  const targetRepo = await resolveGitHubPullRequestTarget(repoPath, headRepo, connectionId, options)
  const crossRepository = !sameOwnerRepo(targetRepo, headRepo)
  const head = headRef && crossRepository ? `${headRepo.owner}:${headRef}` : headRef
  // The runner host-qualifies --repo from options.host for GHES (#8312).
  const repoArg = `${targetRepo.owner}/${targetRepo.repo}`

  if (
    crossRepository &&
    !(await githubPullRequestTargetHasBase(repoPath, targetRepo, base, connectionId, options))
  ) {
    return {
      ok: false,
      code: 'validation',
      error: `Create PR failed: base branch "${base}" does not exist in ${repoArg}.`
    }
  }

  const tempDir = await mkdtemp(join(tmpdir(), 'orca-pr-body-'))
  await acquire()
  const bodyPath = join(tempDir, 'body.md')
  try {
    const body =
      input.useTemplate && !input.body?.trim()
        ? await readPullRequestTemplate(repoPath, connectionId)
        : (input.body ?? '')
    await writeFile(bodyPath, body, 'utf8')
    let createArgs = [
      'pr',
      'create',
      '--repo',
      repoArg,
      '--base',
      base,
      '--title',
      title,
      '--body-file',
      bodyPath
    ]
    if (head) {
      createArgs.push('--head', head)
    }
    if (input.draft) {
      createArgs.push('--draft')
    }
    if (crossRepository && head) {
      const payloadPath = join(tempDir, 'create.json')
      await writeFile(
        payloadPath,
        JSON.stringify({
          title,
          body,
          head,
          base,
          draft: Boolean(input.draft),
          ...(headRepo.owner.toLowerCase() === targetRepo.owner.toLowerCase()
            ? { head_repo: headRepo.repo }
            : {})
        }),
        'utf8'
      )
      createArgs = [
        'api',
        '-X',
        'POST',
        `repos/${targetRepo.owner}/${targetRepo.repo}/pulls`,
        '--input',
        payloadPath
      ]
    }
    try {
      const localGitOptions = getHostedReviewLocalGitOptions(options)
      const context = githubRepoContext(repoPath, connectionId, localGitOptions)
      const { stdout } = await ghExecFileAsync(createArgs, {
        ...ghRepoExecOptions(context),
        ...(connectionId ? {} : localGitOptions),
        ...githubHostExecOptions(targetRepo),
        timeout: 60_000,
        idempotent: false
      })
      const created = parseCreatePRPayload(stdout)
      if (created) {
        return { ok: true, ...created }
      }
      const found = head
        ? await findOpenPRByHeadBase({
            repoPath,
            repo: targetRepo,
            head,
            base,
            connectionId,
            options
          }).catch(() => null)
        : null
      if (found) {
        return { ok: true, ...found }
      }
      return {
        ok: false,
        code: 'unknown_completion',
        error: 'PR creation may have completed. Refreshing branch review state...'
      }
    } catch (error) {
      const classified = classifyCreatePRError(error)
      if (
        !classified.ok &&
        (classified.code === 'already_exists' || classified.code === 'unknown_completion') &&
        head
      ) {
        const existing = await findOpenPRByHeadBase({
          repoPath,
          repo: targetRepo,
          head,
          base,
          connectionId,
          options
        }).catch(() => null)
        if (existing) {
          return {
            ok: false,
            code: 'already_exists',
            error: 'A pull request already exists for this branch.',
            existingReview: existing
          }
        }
      }
      return classified
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
    release()
  }
}
