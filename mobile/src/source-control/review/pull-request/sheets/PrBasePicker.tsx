import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { Search } from 'lucide-react-native'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { searchMobilePrBaseRefs } from '../../creation/mobile-pr-create-draft'
import type { MobileHostedReviewBaseRepository } from '../../creation/hosted-review-reply-schema'
import { mobileBaseRepositoryLabel } from '../../creation/mobile-pr-base-repository'
import { SheetHeader } from '../../../../components/nav-bar/SheetHeader'
import { ListGroup, ListRow } from '../../../../components/list/ListGroup'
import { composerInputStylesSheet } from '../../../../components/composer-input/composer-input-styles'
import { TextField } from '../../../../components/composer-input/TextField'
import type { MobilePrTab } from '../use-mobile-pr-tab'
import { prSheetStylesSheet } from '../pr-tab-styles'
import { useThemedStyles } from '../../../../theme/themed-styles'

// The Create PR sheet's base picker: desktop's ref search, as branch names of the chosen target's remote.
export function PrBasePicker({
  tab,
  current,
  target,
  onPick,
  onBack
}: {
  tab: MobilePrTab
  current: string
  /** The chosen review target; absent when the host offers no choice. */
  target?: MobileHostedReviewBaseRepository | null
  onPick: (base: string) => void
  onBack: () => void
}) {
  const composerInputStyles = useThemedStyles(composerInputStylesSheet)
  const sheetStyles = useThemedStyles(prSheetStylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const { client, worktreeId } = tab
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<string[] | null>(null)
  const [failed, setFailed] = useState(false)
  // No local remote tracks this target, so its branches can't be searched; the user types one.
  const untracked = target != null && target.remoteName === null
  const remoteName = target?.remoteName ?? null

  useEffect(() => {
    const trimmed = query.trim()
    if (!client || !trimmed || untracked) {
      setResults(null)
      return
    }
    let stale = false
    // Same debounce as desktop's base search.
    const timer = setTimeout(() => {
      void searchMobilePrBaseRefs(client, worktreeId, trimmed, remoteName)
        .then((refs) => {
          if (!stale) {
            setResults(refs)
            setFailed(false)
          }
        })
        .catch(() => {
          if (!stale) {
            setResults([])
            setFailed(true)
          }
        })
    }, 200)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [client, query, remoteName, untracked, worktreeId])

  const options = untracked
    ? [...new Set([query.trim(), current, target.defaultBranch ?? ''].filter(Boolean))]
    : (results ?? [current])
  return (
    <View>
      <SheetHeader
        title={t('pullRequest.createSheet.base', 'Base')}
        leading={{ label: t('common.back', 'Back'), onPress: onBack }}
      />
      <View style={sheetStyles.body}>
        <TextField
          leading={<Search size={16} color={colors.textMuted} />}
          style={composerInputStyles.filledField}
          value={query}
          onChangeText={setQuery}
          placeholder={
            untracked
              ? t('pullRequest.createSheet.branchName', 'Branch name')
              : t('pullRequest.createSheet.searchBranches', 'Search branches')
          }
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
        />
        {untracked ? (
          <Text style={sheetStyles.note}>
            {t(
              'pullRequest.createSheet.untrackedRepository',
              'No remote tracks {{repository}}, so type the branch name.',
              { repository: mobileBaseRepositoryLabel(target.repository) }
            )}
          </Text>
        ) : null}
        {failed ? (
          <Text style={sheetStyles.error}>
            {t('pullRequest.createSheet.branchSearchFailed', 'Branch search failed.')}
          </Text>
        ) : options.length === 0 ? (
          <Text style={sheetStyles.note}>
            {t('pullRequest.createSheet.noBranches', 'No matching branches')}
          </Text>
        ) : (
          <ListGroup>
            {options.map((ref) => (
              <ListRow
                key={ref}
                title={ref}
                selected={ref === current}
                onPress={() => onPick(ref)}
              />
            ))}
          </ListGroup>
        )}
      </View>
    </View>
  )
}
