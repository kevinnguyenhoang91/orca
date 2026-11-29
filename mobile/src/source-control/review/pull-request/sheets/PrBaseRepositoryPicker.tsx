import { View } from 'react-native'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import type { MobileHostedReviewBaseRepository } from '../../creation/hosted-review-reply-schema'
import {
  mobileBaseRepositoryKey,
  mobileBaseRepositoryLabel
} from '../../creation/mobile-pr-base-repository'
import { SheetHeader } from '../../../../components/nav-bar/SheetHeader'
import { ListGroup, ListRow } from '../../../../components/list/ListGroup'
import { prSheetStylesSheet } from '../pr-tab-styles'
import { useThemedStyles } from '../../../../theme/themed-styles'

// The Create PR sheet's review target picker: the fork's upstream or the fork itself.
export function PrBaseRepositoryPicker({
  targets,
  current,
  onPick,
  onBack
}: {
  targets: readonly MobileHostedReviewBaseRepository[]
  current: MobileHostedReviewBaseRepository | null
  onPick: (target: MobileHostedReviewBaseRepository) => void
  onBack: () => void
}) {
  const sheetStyles = useThemedStyles(prSheetStylesSheet)
  const t = useMobileTranslation()
  const currentKey = current ? mobileBaseRepositoryKey(current.repository) : null
  return (
    <View>
      <SheetHeader
        title={t('pullRequest.createSheet.repository', 'Repository')}
        leading={{ label: t('common.back', 'Back'), onPress: onBack }}
      />
      <View style={sheetStyles.body}>
        <ListGroup>
          {targets.map((target) => {
            const key = mobileBaseRepositoryKey(target.repository)
            return (
              <ListRow
                key={key}
                title={mobileBaseRepositoryLabel(target.repository)}
                {...(target.isHeadRepository
                  ? { subtitle: t('pullRequest.createSheet.forkRepository', 'Your fork') }
                  : {})}
                selected={key === currentKey}
                onPress={() => onPick(target)}
              />
            )
          })}
        </ListGroup>
      </View>
    </View>
  )
}
