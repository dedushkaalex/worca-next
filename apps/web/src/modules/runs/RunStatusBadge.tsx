import { Badge, type BadgeVariant } from "@/common/ui/badge"
import type { RunStatus } from "./run"

const STATUS_LABEL: Readonly<Record<RunStatus, string>> = Object.freeze({
  waiting: "Waiting",
  starting: "Starting",
  working: "Working",
  "needs-you": "Needs you",
  paused: "Paused",
  interrupted: "Interrupted",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
})

const STATUS_VARIANT: Readonly<Record<RunStatus, BadgeVariant>> = Object.freeze({
  waiting: "outline",
  starting: "default",
  working: "default",
  "needs-you": "warning",
  paused: "outline",
  interrupted: "warning",
  done: "success",
  failed: "destructive",
  cancelled: "outline",
})

/** Maps the client run status to a human label and a token-based colour.
 *  The mapping lives next to the run UI, not in `common/ui`. */
export const RunStatusBadge = ({ status }: { readonly status: RunStatus }) => (
  <Badge variant={STATUS_VARIANT[status]}>{STATUS_LABEL[status]}</Badge>
)
