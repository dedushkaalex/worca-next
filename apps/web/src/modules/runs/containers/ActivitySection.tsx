import { getWebEnv } from "@/common/config/env"
import { Button } from "@/common/ui/button"
import { ErrorState } from "@/common/ui/error-state"
import { StepRow } from "../presentational/StepRow"
import { useRunSteps } from "../model/use-run-steps"

export type ActivitySectionProps = {
  readonly runId: string
  readonly active: boolean
  readonly now: Date
}

/** `/runs/:id` Activity: ordered steps from the steps endpoint, polled on the
 *  same 3 s detail cadence, with explicit loading/empty/error states. */
export const ActivitySection = ({ runId, active, now }: ActivitySectionProps) => {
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
        {state.kind === "loading" ? (
          <p className="text-meta text-muted-foreground">Loading steps…</p>
        ) : null}
        {state.kind === "load-error" ? (
          <ErrorState
            role="alert"
            title="Could not load steps."
            description={state.error.message}
            note="Nothing changed."
            code={state.error.code}
            details={state.error.detail}
            onRetry={refresh}
          />
        ) : null}
        {state.kind === "ready" && state.steps.length === 0 ? (
          <p className="text-meta text-muted-foreground">No steps — this run has no workflow.</p>
        ) : null}
        {state.kind === "ready" && state.steps.length > 0 ? (
          <>
            {state.sync === "paused" ? (
              <output className="flex items-center gap-3 text-meta text-muted-foreground">
                <span>Updates paused — retrying…</span>
                <Button variant="ghost" size="sm" onClick={refresh}>
                  Retry now
                </Button>
              </output>
            ) : null}
            <ol className="flex flex-col" aria-label="Run steps">
              {state.steps.map((step) => (
                <StepRow key={step.id} step={step} now={now} />
              ))}
            </ol>
          </>
        ) : null}
      </div>
    </section>
  )
}
