import { createElement, type ReactNode } from "react"
import { cn } from "@/common/libs/cn"

export type EmptyStateProps = {
  readonly title: string
  readonly description?: string
  readonly action?: ReactNode
  readonly className?: string
  /** `h1` when the empty state replaces page content; `h2` inside an existing page. */
  readonly headingLevel?: "h1" | "h2"
}

/** Neutral "nothing here yet" panel. The caller owns copy and any action. */
export const EmptyState = ({
  title,
  description,
  action,
  className,
  headingLevel = "h2",
}: EmptyStateProps) => (
  <div
    className={cn(
      "flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-6 py-10 text-center",
      className,
    )}
  >
    {createElement(headingLevel, { className: "text-base font-semibold text-foreground" }, title)}
    {description === undefined ? null : (
      <p className="text-sm text-muted-foreground">{description}</p>
    )}
    {action}
  </div>
)
