import { Button } from "@/common/ui/button"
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
      {isRefreshing ? null : (
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          className="size-4"
        >
          <path d="M13 8a5 5 0 1 1-1.5-3.6" strokeLinecap="round" />
          <path d="M13 2.5V5h-2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </Button>
    <NewRunLink />
  </div>
)
