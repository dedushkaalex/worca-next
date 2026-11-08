import type { ReactNode } from "react"
import { cn } from "@/common/libs/cn"

export type ErrorStateProps = {
  readonly title: string
  readonly description?: string
  readonly action?: ReactNode
  readonly className?: string
}

/** Error panel announced to assistive technology. The caller supplies the
 *  recovery action, so a retry or a navigation stays in the owning layer. */
export const ErrorState = ({ title, description, action, className }: ErrorStateProps) => (
  <div
    role="alert"
    className={cn(
      "flex flex-col items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-5",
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
