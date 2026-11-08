import { Button } from "@/common/ui/button"
import { EmptyState } from "@/common/ui/empty-state"
import { ErrorState } from "@/common/ui/error-state"
import { Spinner } from "@/common/ui/spinner"
import { useRuns } from "./use-runs"
import { RunCard } from "./RunCard"

/** Renders the four runs states: loading, error, empty and data. */
export const RunsView = () => {
  const { state, reload } = useRuns()

  if (state.kind === "loading") {
    return <Spinner label="Loading runs" />
  }

  if (state.kind === "error") {
    return (
      <ErrorState
        title="Could not load runs"
        description={state.message}
        action={<Button onClick={reload}>Try again</Button>}
      />
    )
  }

  if (state.runs.length === 0) {
    return (
      <EmptyState
        title="No runs yet"
        description="Runs started from the CLI or the API show up here."
      />
    )
  }

  return (
    <ul aria-label="Runs" className="flex flex-col gap-3">
      {state.runs.map((run) => (
        <li key={run.id}>
          <RunCard run={run} />
        </li>
      ))}
    </ul>
  )
}
