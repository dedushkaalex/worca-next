import { StatusDot } from "@/common/ui/status-dot"
import type { RunStatus } from "./run"
import { statusMeta } from "./status"

/** Status column: dot/symbol + the word, never colour alone. */
export const RunStatusMark = ({ status }: { readonly status: RunStatus }) => {
  const meta = statusMeta(status)

  return (
    <span className="inline-flex items-center gap-2">
      <StatusDot tone={meta.tone} state={meta.dot} symbol={meta.symbol} pulse={meta.pulse} />
      <span className="text-body">{meta.label}</span>
    </span>
  )
}
