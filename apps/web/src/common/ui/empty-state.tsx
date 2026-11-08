import type { ReactNode } from "react"
import { cn } from "@/common/libs/cn"

export type EmptyStateProps = {
  readonly title: string
  readonly description?: string
  readonly action?: ReactNode
  readonly className?: string
}

/** Neutral "nothing here yet" panel. The caller owns copy and any action. */
export const EmptyState = ({ title, description, action, className }: EmptyStateProps) => (
  <div
    className={cn(
      "flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-6 py-10 text-center",
      className,
    )}
  >
    <h2 className="text-base font-semibold text-foreground">{title}</h2>
    {description === undefined ? null : (
      <p className="text-sm text-muted-foreground">{description}</p>
    )}
    {action}
  </div>
)
