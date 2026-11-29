import { useState } from 'react'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import type { GitHubRepositoryIdentity } from '../../../../../../shared/github/repositories/repository-identity'
import type { HostedReviewBaseRepository } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { CreateHostedReviewComposer } from './CreateHostedReviewComposer'
import { resolveSelectedBaseRepository } from './create-pull-request-base-repository'

const TARGETS: HostedReviewBaseRepository[] = [
  {
    repository: { owner: 'stablyai', repo: 'orca' },
    remoteName: 'upstream',
    defaultBranch: 'main',
    isHeadRepository: false
  },
  {
    repository: { owner: 'khanh', repo: 'orca' },
    remoteName: 'origin',
    defaultBranch: 'main',
    isHeadRepository: true
  }
]

function ForkComposer({ branch }: { branch: string }): React.JSX.Element {
  const [chosen, setChosen] = useState<GitHubRepositoryIdentity | null>(null)
  const [base, setBase] = useState('main')
  const [title, setTitle] = useState('Fix base branch picker for forks')
  const [body, setBody] = useState('')
  const [draft, setDraft] = useState(false)
  const selected = resolveSelectedBaseRepository(
    { baseRepositories: TARGETS, defaultBaseRepository: TARGETS[0].repository },
    chosen
  )!
  return (
    <div className="bg-background text-foreground">
      <CreateHostedReviewComposer
        provider="github"
        branch={branch}
        base={base}
        setBase={setBase}
        baseRepositoryPicker={{ options: TARGETS, selected, onSelect: setChosen }}
        repoDefaultBase="main"
        title={title}
        setTitle={setTitle}
        body={body}
        setBody={setBody}
        draft={draft}
        setDraft={setDraft}
        stackedCreationSupported
        stackParentReview={null}
        baseQuery=""
        setBaseQuery={() => {}}
        baseResults={[]}
        setBaseResults={() => {}}
        baseSearchPending={false}
        baseSearchError={null}
        aiGenerationEnabled
        generating={false}
        generateDisabled={false}
        generateError={null}
        createError={null}
        isCreating={false}
        primaryAction={{ disabled: false, title: 'Create PR' }}
        onGenerate={() => {}}
        onCancelGenerate={() => {}}
        onPrimaryAction={() => {}}
      />
    </div>
  )
}

// Fork `main` into upstream `main` is a valid cross-repository review.
export const upstreamTarget = defineFixture({
  width: 320,
  render: () => <ForkComposer branch="main" />
})

export const targetPickerOpen = defineFixture({
  width: 320,
  render: () => <ForkComposer branch="feature/fork-pr" />,
  interact: async () => {
    // Radix opens non-mouse activations on click.
    document.querySelector<HTMLElement>('[aria-label="Target repository"]')?.click()
    const { promise, resolve } = Promise.withResolvers<void>()
    setTimeout(resolve, 200)
    await promise
  }
})
