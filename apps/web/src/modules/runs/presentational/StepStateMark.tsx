import { StatusDot } from "@/common/ui/status-dot"
import type { StepState } from "../lib/step"
import { stepMeta } from "../lib/step"

/** Step state: mark + word, never colour alone. */
export const StepStateMark = ({ state }: { readonly state: StepState }) => {
  const meta = stepMeta(state)

  return (
    <span className="inline-flex items-center gap-2">
      <StatusDot tone={meta.tone} state={meta.dot} symbol={meta.symbol} pulse={meta.pulse} />
      <span className="text-body">{meta.label}</span>
    </span>
  )
}
