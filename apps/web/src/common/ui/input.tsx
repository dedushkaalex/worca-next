import type { ComponentProps } from "react"
import { cn } from "@/common/libs/cn"

export type InputProps = ComponentProps<"input">

/** Text input primitive. Controlled by its caller; owns no state. */
export const Input = ({ className, type = "text", ...props }: InputProps) => (
  <input
    type={type}
    className={cn(
      "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-xs placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
      className,
    )}
    {...props}
  />
)
