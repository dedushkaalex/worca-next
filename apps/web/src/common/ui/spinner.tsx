import { cn } from "@/common/libs/cn"

export type SpinnerProps = {
  readonly className?: string
  readonly size?: "sm" | "md"
  /** Hidden from AT when the surrounding control already exposes busy state. */
  readonly decorative?: boolean
  readonly label?: string
}

const RING_SIZES = { sm: "size-3.5", md: "size-4" } as const

/** Busy indicator for an action in flight only (never for table/content
 *  loading). A standalone spinner announces itself; inside a control it is
 *  decorative and the control owns `aria-busy`. */
export const Spinner = ({
  className,
  size = "sm",
  decorative = false,
  label = "Loading",
}: SpinnerProps) => {
  const ring = (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block animate-spin rounded-full border-2 border-current border-t-transparent",
        RING_SIZES[size],
      )}
    />
  )

  if (decorative) {
    return (
      <span aria-hidden="true" className={className}>
        {ring}
      </span>
    )
  }

  return (
    <output
      aria-live="polite"
      className={cn("inline-flex items-center gap-2 text-meta text-muted-foreground", className)}
    >
      {ring}
      <span className="sr-only">{label}</span>
    </output>
  )
}
