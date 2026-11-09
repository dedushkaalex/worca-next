import { ActivitySection } from "./ActivitySection"
import { TimelineSection } from "./TimelineSection"
import { RunEvidenceSections } from "./RunEvidenceSections"

/** Detail body sections: Activity for every run, Timeline/Artifacts/Changes for
 *  workflow runs only (prompt-only runs hide them instead of dead tabs). */
export const WorkflowDetailSections = ({
  runId,
  active,
  now,
  hasWorkflow,
  runPollPaused,
}: {
  readonly runId: string
  readonly active: boolean
  readonly now: Date
  readonly hasWorkflow: boolean
  readonly runPollPaused: boolean
}) => (
  <>
    <ActivitySection
      runId={runId}
      active={active}
      hasWorkflow={hasWorkflow}
      runPollPaused={runPollPaused}
      now={now}
    />
    {hasWorkflow ? (
      <>
        <TimelineSection runId={runId} active={active} now={now} />
        <RunEvidenceSections runId={runId} active={active} />
      </>
    ) : null}
  </>
)
