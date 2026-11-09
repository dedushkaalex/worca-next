import { getWebEnv } from "@/common/config/env"
import { Button } from "@/common/ui/button"
import { ErrorState } from "@/common/ui/error-state"
import { StepRow } from "../presentational/StepRow"
import { useRunSteps } from "../model/use-run-steps"

export type ActivitySectionProps = {
  readonly runId: string
  readonly active: boolean
  readonly hasWorkflow: boolean
  readonly runPollPaused?: boolean | undefined
  readonly now: Date
}

/** `/runs/:id` Activity: ordered steps from the steps endpoint, polled on the
 *  same 3 s detail cadence, with explicit loading/empty/error states. */
const ActivityPaused = ({ refresh }: { readonly refresh: () => void }) => (
  <output className="flex items-center gap-3 text-meta text-muted-foreground">
    <span>Updates paused — retrying…</span>
    <Button variant="ghost" size="sm" onClick={refresh}>
      Retry now
    </Button>
  </output>
)

const ActivityEmpty = ({
  hasWorkflow,
  paused,
}: {
  readonly hasWorkflow: boolean
  readonly paused: boolean
}) =>
  paused ? null : (
    <p className="text-meta text-muted-foreground">
      {hasWorkflow
        ? "Steps will appear when the run starts."
        : "No steps — this run has no workflow."}
    </p>
  )

const ActivityBody = ({
  state,
  refresh,
  hasWorkflow,
  runPollPaused,
  now,
}: {
  readonly state: ReturnType<typeof useRunSteps>["state"]
  readonly refresh: () => void
  readonly hasWorkflow: boolean
  readonly runPollPaused?: boolean | undefined
  readonly now: Date
}) => {
  if (state.kind === "loading") {
    return <p className="text-meta text-muted-foreground">Loading steps…</p>
  }

  if (state.kind === "load-error") {
    return (
      <ErrorState
        role="alert"
        title="Could not load steps."
        description={state.error.message}
        note="Nothing changed."
        code={state.error.code}
        details={state.error.detail}
        onRetry={refresh}
      />
    )
  }

  const paused = state.sync === "paused"
  const showNotice = paused && runPollPaused !== true

  return (
    <>
      {showNotice ? <ActivityPaused refresh={refresh} /> : null}
      {state.steps.length === 0 ? (
        <ActivityEmpty hasWorkflow={hasWorkflow} paused={paused} />
      ) : null}
      {state.steps.length > 0 ? (
        <ol className="flex flex-col" aria-label="Run steps">
          {state.steps.map((step) => (
            <StepRow key={step.id} step={step} now={now} />
          ))}
        </ol>
      ) : null}
    </>
  )
}

const ActivitySectionForRun = ({
  runId,
  active,
  hasWorkflow,
  runPollPaused,
  now,
}: ActivitySectionProps) => {
  const detailInterval = getWebEnv().runDetailPollIntervalMs

  const { state, refresh, announcement } = useRunSteps(
    runId,
    detailInterval === undefined ? { active } : { active, intervalMs: detailInterval },
  )

  return (
    <section aria-labelledby="run-activity-heading" className="flex flex-col gap-3">
      <h2 id="run-activity-heading" className="text-heading text-foreground">
        Activity
      </h2>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <div aria-busy={state.kind === "loading"} className="min-h-16">
        <ActivityBody
          state={state}
          refresh={refresh}
          hasWorkflow={hasWorkflow}
          runPollPaused={runPollPaused}
          now={now}
        />
      </div>
    </section>
  )
}

/** Keyed by run id: navigating between runs remounts the steps controller so no
 *  previous run's steps can survive the change. */
export const ActivitySection = (props: ActivitySectionProps) => (
  <ActivitySectionForRun key={props.runId} {...props} />
)
