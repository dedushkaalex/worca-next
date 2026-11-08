import { cn } from "@/common/libs/cn"

export type SpinnerProps = {
  readonly className?: string
  readonly label?: string
}

/** Busy indicator with an accessible name. `<output>` carries the `status`
 *  role, so no ARIA attribute is needed; the visual ring is decorative. */
export const Spinner = ({ className, label = "Loading" }: SpinnerProps) => (
  <output className={cn("inline-flex items-center gap-2 text-sm text-muted-foreground", className)}>
    <span
      aria-hidden="true"
      className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
    <span>{label}</span>
  </output>
)
