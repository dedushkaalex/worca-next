import { getWebEnv } from "@/common/config/env"
import { Button } from "@/common/ui/button"
import { ErrorState } from "@/common/ui/error-state"
import { EventRow } from "../presentational/EventRow"
import { useRunEvents } from "../model/use-run-events"

export type TimelineSectionProps = {
  readonly runId: string
  readonly active: boolean
  readonly now: Date
}

/** Persisted-event timeline: cursor-append polling, capped at 200 rendered
 *  events, with a polite log region for appended rows. */
const TimelineBody = ({
  state,
  refresh,
  now,
}: {
  readonly state: ReturnType<typeof useRunEvents>["state"]
  readonly refresh: () => void
  readonly now: Date
}) => {
  if (state.kind === "loading") {
    return <p className="text-meta text-muted-foreground">Loading events…</p>
  }

  if (state.kind === "load-error") {
    return (
      <ErrorState
        role="alert"
        title="Could not load events."
        description={state.error.message}
        note="Nothing changed."
        code={state.error.code}
        details={state.error.detail}
        onRetry={refresh}
      />
    )
  }

  if (state.events.length === 0) {
    return <p className="text-meta text-muted-foreground">No events yet.</p>
  }

  return (
    <>
      {state.sync === "paused" ? (
        <output className="flex items-center gap-3 text-meta text-muted-foreground">
          <span>Updates paused — retrying…</span>
          <Button variant="ghost" size="sm" onClick={refresh}>
            Retry now
          </Button>
        </output>
      ) : null}
      {state.hasOlder ? (
        <p className="text-caption text-muted-foreground">
          Older events omitted — showing the latest {state.events.length} events.
        </p>
      ) : null}
      <ol role="log" aria-label="Run events" className="flex flex-col">
        {state.events.map((event) => (
          <EventRow key={event.id} event={event} now={now} />
        ))}
      </ol>
    </>
  )
}

export const TimelineSection = ({ runId, active, now }: TimelineSectionProps) => {
  const interval = getWebEnv().runDetailPollIntervalMs

  const { state, refresh } = useRunEvents(
    runId,
    interval === undefined ? { active } : { active, intervalMs: interval },
  )

  return (
    <section aria-labelledby="run-timeline-heading" className="flex flex-col gap-3">
      <h2 id="run-timeline-heading" className="text-heading text-foreground">
        Timeline
      </h2>
      <p aria-live="polite" className="sr-only">
        {state.kind === "ready" ? state.announcement : ""}
      </p>
      <div aria-busy={state.kind === "loading"} className="min-h-16">
        <TimelineBody state={state} refresh={refresh} now={now} />
      </div>
    </section>
  )
}
