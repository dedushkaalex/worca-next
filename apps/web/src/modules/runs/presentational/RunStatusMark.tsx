import { StatusDot } from "@/common/ui/status-dot"
import type { RunStatus } from "../lib/run"
import { statusMeta } from "../lib/status"

export type RunStatusMarkProps = {
  readonly status: RunStatus
  /** `heading` is the 15px detail status line; `row` is the compact list row. */
  readonly size?: "row" | "heading"
}

/** Status column/line: dot/symbol + the word, never colour alone. The word,
 *  dot and tone fade (200ms `change`, design flows.md) when a poll swaps them. */
export const RunStatusMark = ({ status, size = "row" }: RunStatusMarkProps) => {
  const meta = statusMeta(status)

  return (
    <span className="inline-flex items-center gap-2 transition-colors duration-200 motion-reduce:transition-none">
      <StatusDot tone={meta.tone} state={meta.dot} symbol={meta.symbol} pulse={meta.pulse} />
      <span className={size === "heading" ? "text-heading" : "text-body"}>{meta.label}</span>
    </span>
  )
}
