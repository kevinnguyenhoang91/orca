import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { hostedReviewSshConnectionId } from '../../../source-control/hosted-review-execution-host'
import type {
  CreateHostedReviewInput,
  CreateHostedReviewResult
} from '../../../../shared/source-control/hosted-review/hosted-review-contracts'
import {
  normalizeHostedReviewBaseRef,
  normalizeHostedReviewHeadRef
} from '../../../../shared/source-control/hosted-review/hosted-review-refs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ghExecFileAsync } from '../../../git/command-runner/hosted-cli/gh-exec-file'
import { acquire, release } from '../../execution/github-operation-slots'
import {
  ghRepoExecOptions,
  githubRepoContext,
  withGitHubRepoExecution
} from '../../repositories/github-repository-identity'
import {
  getHostedReviewLocalGitOptions,
  type HostedReviewExecutionOptions
} from '../../../source-control/hosted-review-git-options'
import { getOriginGitHubApiRepository } from '../../repositories/github-api-repository-remote-probe'
import { githubHostExecOptions } from '../../repositories/github-repository-host'
import { classifyCreatePRError, parseCreatePRPayload } from './create-pr-error-classification'
import type { GitHubRepositoryIdentity } from '../../../../shared/github/repositories/repository-identity'
import { githubRepoIdentityKey } from '../../../../shared/github/repositories/repository-identity-key'
import {
  findHostedReviewTargetRepository,
  resolveHostedReviewTargetRepositories
} from '../../../source-control/hosted-review-base-repositories'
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
      error: 'Creating reviews for this provider is not supported yet.',
      reason: 'provider_not_supported'
    }
  }

  // `gh` runs on this client whatever the host; only the git reads under it are routed.
  const connectionId = hostedReviewSshConnectionId(executionHostId)

  return withGitHubRepoExecution(
    repoPath,
    connectionId,
    getHostedReviewLocalGitOptions(options),
    async () => {
      // The unqualified head branch belongs to origin; retain its resolved host.
      const ownerRepo = await getOriginGitHubApiRepository(
        repoPath,
        connectionId,
        getHostedReviewLocalGitOptions(options)
      )
      if (!ownerRepo) {
        return {
          ok: false,
          code: 'unsupported_provider',
          error: 'Creating pull requests requires a GitHub remote.',
          reason: 'unsupported_provider'
        }
      }
      // A fork-parent target needs the origin owner on --head; otherwise arguments stay origin-only.
      const target = input.baseRepository
        ? await allowedTargetRepository(repoPath, input.baseRepository, executionHostId, options)
        : ownerRepo
      if (!target) {
        return {
          ok: false,
          code: 'validation',
          error:
            'Create PR failed: the selected base repository is neither this repository nor its fork parent.'
        }
      }
      const crossRepository = githubRepoIdentityKey(target) !== githubRepoIdentityKey(ownerRepo)
      // The runner qualifies --repo using options.host.
      const repoArg = `${target.owner}/${target.repo}`

      const base = normalizeHostedReviewBaseRef(input.base)
      const head = input.head ? normalizeHostedReviewHeadRef(input.head) || undefined : undefined
      const title = input.title.trim()
      if (!base || !title || (crossRepository && !head)) {
        return {
          ok: false,
          code: 'validation',
          error: crossRepository
            ? 'Create PR failed: base branch, head branch and title are required.'
            : 'Create PR failed: base branch and title are required.'
        }
      }
      if (!crossRepository && head && head.toLowerCase() === base.toLowerCase()) {
        return {
          ok: false,
          code: 'validation',
          error: 'Create PR failed: choose a different base branch before creating a pull request.',
          reason: 'same_base_branch'
        }
      }
      const existingLookup = head
        ? {
            repoPath,
            repo: target,
            head,
            base,
            connectionId,
            options,
            ...(crossRepository ? { headOwner: ownerRepo.owner } : {})
          }
        : null

      const tempDir = await mkdtemp(join(tmpdir(), 'orca-pr-body-'))
      await acquire()
      const bodyPath = join(tempDir, 'body.md')
      try {
        const body =
          input.useTemplate && !input.body?.trim()
            ? await readPullRequestTemplate(repoPath, connectionId)
            : (input.body ?? '')
        await writeFile(bodyPath, body, 'utf8')
        const createArgs = [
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
          createArgs.push('--head', crossRepository ? `${ownerRepo.owner}:${head}` : head)
        }
        if (input.draft) {
          createArgs.push('--draft')
        }
        try {
          const localGitOptions = getHostedReviewLocalGitOptions(options)
          const context = githubRepoContext(repoPath, connectionId, localGitOptions)
          const { stdout } = await ghExecFileAsync(createArgs, {
            ...ghRepoExecOptions(context),
            ...githubHostExecOptions(target),
            timeout: 60_000,
            idempotent: false
          })
          const created = parseCreatePRPayload(stdout)
          if (created) {
            return { ok: true, ...created }
          }
          const found = existingLookup
            ? await findOpenPRByHeadBase(existingLookup).catch(() => null)
            : null
          if (found) {
            return { ok: true, ...found }
          }
          return {
            ok: false,
            code: 'unknown_completion',
            error: 'PR creation may have completed. Refreshing branch review state...',
            reason: 'creation_unconfirmed'
          }
        } catch (error) {
          const classified = classifyCreatePRError(error)
          if (
            !classified.ok &&
            (classified.code === 'already_exists' || classified.code === 'unknown_completion') &&
            existingLookup
          ) {
            const existing = await findOpenPRByHeadBase(existingLookup).catch(() => null)
            if (existing) {
              return {
                ok: false,
                code: 'already_exists',
                error: 'A pull request already exists for this branch.',
                reason: 'existing_review',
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
  )
}

/** Never open a review in a client-named repository unless it is origin or its fork parent. */
async function allowedTargetRepository(
  repoPath: string,
  requested: GitHubRepositoryIdentity,
  executionHostId: ExecutionHostId,
  options: HostedReviewExecutionOptions
): Promise<GitHubRepositoryIdentity | null> {
  const targets = await resolveHostedReviewTargetRepositories(
    repoPath,
    executionHostId,
    options
  ).catch(() => null)
  return targets
    ? findHostedReviewTargetRepository(
        repoPath,
        requested,
        targets,
        executionHostId,
        options
      ).catch(() => null)
    : null
}
