import { Button } from "@/common/ui/button"

export type RunActionErrorProps = {
  readonly title: string
  readonly message: string
  readonly actionLabel: string
  readonly isPending: boolean
  readonly onAction: () => void
}

/** Inline action failure: title + envelope message + "Nothing changed." + retry. */
export const RunActionError = ({
  title,
  message,
  actionLabel,
  isPending,
  onAction,
}: RunActionErrorProps) => (
  <div
    role="alert"
    className="flex flex-col items-start gap-2 rounded-sm border border-status-danger-line bg-status-danger-bg px-3 py-2"
  >
    <p className="text-body-strong text-status-danger-ink">{title}</p>
    <p className="text-meta text-muted-foreground">{message}</p>
    <p className="text-meta text-muted-foreground">Nothing changed.</p>
    <Button variant="secondary" size="sm" onClick={onAction} loading={isPending}>
      {actionLabel}
    </Button>
  </div>
)
