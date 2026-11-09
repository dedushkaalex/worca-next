import type { Step } from "./step"
import { stepMeta } from "./step"

/** At most one polite announcement per polled change. */
export const stepChangesAnnouncement = (
  previous: ReadonlyArray<Step>,
  next: ReadonlyArray<Step>,
): string => {
  const before = new Map(previous.map((step) => [step.id, step.state]))
  const changed = next.filter((step) => before.get(step.id) !== step.state)

  if (changed.length === 0) {
    return ""
  }

  return changed
    .map(
      (step) =>
        `${step.nodeId ?? step.nodeExecutionId} is ${stepMeta(step.state).label.toLowerCase()}.`,
    )
    .join(" ")
}
