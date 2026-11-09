import { useParams } from "react-router-dom"
import { RunCancelDialog } from "./RunCancelDialog"
import { RunDetailContent } from "./RunDetailContent"
import { RunDetailHeader } from "../presentational/RunDetailHeader"
import { useRunDetailScreen } from "../model/use-run-detail-screen"

/** `/runs/:id`: one run, its facts and prompt, the actions the frozen matrix
 *  allows, and 3 s polling with visibility pause/backoff. The state, effects and
 *  handlers live in `useRunDetailScreen`; this component is render-only. */
export const RunDetailView = () => {
  const { id = "" } = useParams<{ id: string }>()
  const screen = useRunDetailScreen(id)

  return (
    <article className="flex flex-col gap-6">
      <RunDetailHeader
        run={screen.run}
        h1={screen.h1}
        headingRef={screen.h1Ref}
        isRefreshing={screen.isRefreshing}
        announcement={screen.announcement}
        notice={screen.notice}
        onRefresh={screen.refresh}
      />
      <RunDetailContent
        state={screen.state}
        run={screen.run}
        now={screen.now}
        refreshedAt={screen.refreshedAt}
        isCancelling={screen.isCancelling}
        isRetrying={screen.isRetrying}
        isPausing={screen.isPausing}
        isResuming={screen.isResuming}
        actionError={screen.actionError}
        cancelRef={screen.cancelButtonRef}
        onCancelRequest={screen.requestCancel}
        onRetry={() => {
          void screen.confirmRetry()
        }}
        onPause={() => {
          void screen.requestPause()
        }}
        onResume={() => {
          void screen.requestResume()
        }}
        onRefresh={screen.refresh}
      />
      <RunCancelDialog
        open={screen.dialogOpen}
        isPending={screen.isCancelling}
        onConfirm={() => {
          void screen.confirmCancel()
        }}
        onClose={screen.closeDialog}
      />
    </article>
  )
}
