import type { ComponentProps } from "react"
import { cn } from "@/common/libs/cn"

export type InputProps = ComponentProps<"input"> & {
  readonly invalid?: boolean
}

/** Text input primitive. Controlled by its caller; owns no state. */
export const Input = ({ className, type = "text", invalid = false, ...props }: InputProps) => (
  <input
    type={type}
    aria-invalid={invalid ? true : undefined}
    className={cn(
      "control h-8 w-full rounded-sm border border-input bg-field px-2.5 text-body text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
      invalid ? "border-destructive" : "",
      className,
    )}
    {...props}
  />
)
