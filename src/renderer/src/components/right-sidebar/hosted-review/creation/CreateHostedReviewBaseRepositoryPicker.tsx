import { useId } from 'react'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { githubRepoIdentityKey } from '../../../../../../shared/github/repositories/repository-identity-key'
import type { CreatePullRequestBaseRepositoryPicker } from './create-pull-request-base-repository'

type CreateHostedReviewBaseRepositoryPickerProps = {
  picker: CreatePullRequestBaseRepositoryPicker
  fieldsLocked: boolean
}

/** Choose which repository receives the review, e.g. a fork's upstream parent. */
export function CreateHostedReviewBaseRepositoryPicker({
  picker,
  fieldsLocked
}: CreateHostedReviewBaseRepositoryPickerProps): React.JSX.Element {
  const t = useTranslate()
  const fieldId = useId()
  const { options, selected, onSelect } = picker

  return (
    <div className="flex min-w-0 items-center gap-2">
      <Label htmlFor={fieldId} variant="caption" className="shrink-0 whitespace-nowrap">
        {t('auto.components.right.sidebar.CreateHostedReviewBaseRepositoryPicker.into', 'Into')}
      </Label>
      <Select
        value={githubRepoIdentityKey(selected.repository)}
        disabled={fieldsLocked}
        onValueChange={(key) => {
          const option = options.find(
            (candidate) => githubRepoIdentityKey(candidate.repository) === key
          )
          if (option) {
            onSelect(option.repository)
          }
        }}
      >
        <SelectTrigger
          id={fieldId}
          size="sm"
          density="compact"
          className="w-full min-w-0"
          aria-label={t(
            'auto.components.right.sidebar.CreateHostedReviewBaseRepositoryPicker.targetRepository',
            'Target repository'
          )}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" align="start">
          {options.map((option) => (
            <SelectItem
              key={githubRepoIdentityKey(option.repository)}
              value={githubRepoIdentityKey(option.repository)}
            >
              <span className="truncate">
                {option.repository.owner}/{option.repository.repo}
              </span>
              {option.isHeadRepository ? (
                <span className="shrink-0 text-muted-foreground">
                  {t(
                    'auto.components.right.sidebar.CreateHostedReviewBaseRepositoryPicker.fork',
                    'fork'
                  )}
                </span>
              ) : null}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
