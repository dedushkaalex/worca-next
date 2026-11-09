import { Button } from "@/common/ui/button"
import { RefreshIcon } from "./RefreshIcon"
import { NewRunLink } from "./NewRunLink"

/** Head actions shared by every detail state: manual refresh + the one primary
 *  `New run` (destination T6.3). */
export const RunDetailHeadActions = ({
  onRefresh,
  isRefreshing,
}: {
  readonly onRefresh: () => void
  readonly isRefreshing: boolean
}) => (
  <div className="flex items-center gap-2">
    <Button
      variant="ghost"
      size="icon"
      aria-label="Refresh run"
      title="Refresh run"
      loading={isRefreshing}
      onClick={onRefresh}
    >
      {isRefreshing ? null : <RefreshIcon />}
    </Button>
    <NewRunLink />
  </div>
)
