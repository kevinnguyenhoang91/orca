import { useMemo } from 'react'
import {
  updateDurableDraftField,
  useDurableDraftField
} from '../../../../drafts/durable-draft-fields'
import type { MobileHostedReviewBaseRepository } from '../../creation/hosted-review-reply-schema'
import type { MobilePrCreateDraft } from '../../creation/mobile-pr-create-draft'
import {
  decodeMobileBaseRepositories,
  defaultMobileBaseRepository,
  encodeMobileBaseRepositories,
  findMobileBaseRepository,
  mobileBaseRepositoryKey
} from '../../creation/mobile-pr-base-repository'

// The provider and the review targets ride along so a kept draft reopens without asking the host again.
// `baseRepositories` is '' when the host offers no choice; `basePicked` stops a target change from resetting the base.
export type PrCreateFields = {
  title: string
  body: string
  base: string
  basePicked: boolean
  draft: boolean
  provider: string
  baseRepositories: string
  baseRepository: string
}

const CLEARED_FIELDS: PrCreateFields = {
  provider: '',
  title: '',
  body: '',
  base: '',
  basePicked: false,
  draft: false,
  baseRepositories: '',
  baseRepository: ''
}

export function keepCreateField(key: string, patch: Partial<PrCreateFields>): void {
  for (const [name, value] of Object.entries(patch)) {
    updateDurableDraftField(key, name, value === true ? 'yes' : value === false ? '' : value)
  }
}

// The first edit keeps the whole form. The provider is never empty, so it is what marks a kept draft.
export function keepCreateFields(key: string, fields: PrCreateFields | null): void {
  keepCreateField(key, fields ?? CLEARED_FIELDS)
}

export function useKeptCreateFields(key: string | null): PrCreateFields | null {
  const [provider] = useDurableDraftField(key, 'provider')
  const [title] = useDurableDraftField(key, 'title')
  const [body] = useDurableDraftField(key, 'body')
  const [base] = useDurableDraftField(key, 'base')
  const [basePicked] = useDurableDraftField(key, 'basePicked')
  const [draft] = useDurableDraftField(key, 'draft')
  const [baseRepositories] = useDurableDraftField(key, 'baseRepositories')
  const [baseRepository] = useDurableDraftField(key, 'baseRepository')
  return useMemo(
    () =>
      provider
        ? {
            title,
            body,
            base,
            basePicked: basePicked === 'yes',
            draft: draft === 'yes',
            provider,
            baseRepositories,
            baseRepository
          }
        : null,
    [base, basePicked, baseRepositories, baseRepository, body, draft, provider, title]
  )
}

export function seededCreateFields(loaded: MobilePrCreateDraft): PrCreateFields {
  return {
    title: loaded.title,
    body: loaded.body,
    base: loaded.base,
    basePicked: false,
    draft: false,
    provider: loaded.prefill.provider,
    baseRepositories: encodeMobileBaseRepositories(loaded.baseRepositories),
    baseRepository: loaded.baseRepository
      ? mobileBaseRepositoryKey(loaded.baseRepository.repository)
      : ''
  }
}

/** The selectable review targets and the chosen one; both empty when the host offers no choice. */
export function useCreateBaseRepository(fields: PrCreateFields | null): {
  targets: MobileHostedReviewBaseRepository[]
  target: MobileHostedReviewBaseRepository | null
} {
  const kept = fields?.baseRepositories ?? ''
  const targets = useMemo(() => decodeMobileBaseRepositories(kept), [kept])
  const target =
    targets.length > 0 && fields
      ? (findMobileBaseRepository(targets, fields.baseRepository) ??
        defaultMobileBaseRepository(targets, null))
      : null
  return { targets, target }
}

// A new target brings its own default branch unless the user already chose a base.
export function createBaseRepositoryPatch(
  fields: PrCreateFields,
  next: MobileHostedReviewBaseRepository
): Partial<PrCreateFields> {
  return {
    baseRepository: mobileBaseRepositoryKey(next.repository),
    ...(!fields.basePicked && next.defaultBranch ? { base: next.defaultBranch } : {})
  }
}
