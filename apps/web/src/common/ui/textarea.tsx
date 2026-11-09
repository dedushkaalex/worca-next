import type { ComponentProps } from "react"
import { cn } from "@/common/libs/cn"

export type TextareaProps = ComponentProps<"textarea"> & {
  readonly invalid?: boolean
}

/** Multi-line field: grows with its `rows` and scrolls past them; it never
 *  auto-grows beyond the design's 8-row ceiling. Controlled by its caller. */
export const Textarea = ({ className, rows = 6, invalid = false, ...props }: TextareaProps) => (
  <textarea
    rows={Math.max(3, rows)}
    aria-invalid={invalid ? true : undefined}
    className={cn(
      "control min-h-24 w-full resize-y rounded-sm border border-input bg-field px-2.5 py-2 text-body text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
      invalid ? "border-destructive" : "",
      className,
    )}
    {...props}
  />
)
