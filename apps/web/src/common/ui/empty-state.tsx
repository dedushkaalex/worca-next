import { createElement, type ReactNode } from "react"
import { cn } from "@/common/libs/cn"

export type EmptyStateProps = {
  readonly title: string
  readonly description?: string
  readonly action?: ReactNode
  readonly secondaryAction?: ReactNode
  readonly headingLevel?: 2 | 3
  readonly className?: string
}

/** Empty surface: one sentence of what is missing, one of what will happen,
 *  at most one primary action and one quiet secondary action. */
export const EmptyState = ({
  title,
  description,
  action,
  secondaryAction,
  headingLevel = 2,
  className,
}: EmptyStateProps) => (
  <div className={cn("flex flex-col items-center gap-2 py-16 text-center", className)}>
    {createElement(
      headingLevel === 3 ? "h3" : "h2",
      { className: "text-hero text-foreground" },
      title,
    )}
    {description === undefined ? null : (
      <p className="max-w-md text-body text-muted-foreground">{description}</p>
    )}
    {action === undefined && secondaryAction === undefined ? null : (
      <div className="mt-2 flex items-center gap-2">
        {action}
        {secondaryAction}
      </div>
    )}
  </div>
)
