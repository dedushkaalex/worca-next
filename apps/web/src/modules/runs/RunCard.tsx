import { formatDateTime } from "@/common/libs/format-date"
import { Card, CardContent, CardHeader, CardTitle } from "@/common/ui/card"
import type { Run } from "./run"
import { RunStatusBadge } from "./RunStatusBadge"

/** One run in the list. Presentational: receives the client model and owns no
 *  state, no fetching and no routing decisions. */
export const RunCard = ({ run }: { readonly run: Run }) => (
  <Card>
    <CardHeader>
      <div className="flex items-start justify-between gap-3">
        <CardTitle className="line-clamp-2">{run.title}</CardTitle>
        <RunStatusBadge status={run.status} />
      </div>
      <p className="text-xs text-muted-foreground">
        Created <time dateTime={run.createdAt.toISOString()}>{formatDateTime(run.createdAt)}</time>
      </p>
    </CardHeader>
    <CardContent>
      <p className="text-xs text-muted-foreground">Run id: {run.id}</p>
    </CardContent>
  </Card>
)
