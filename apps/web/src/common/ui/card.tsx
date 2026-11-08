import type { ComponentProps } from "react"
import { cn } from "@/common/libs/cn"

export type CardProps = ComponentProps<"div">

/** Surface container; padding and radius come from the shared tokens. */
export const Card = ({ className, ...props }: CardProps) => (
  <div
    className={cn("rounded-lg border border-border bg-card text-card-foreground", className)}
    {...props}
  />
)

export type CardHeaderProps = ComponentProps<"div">

export const CardHeader = ({ className, ...props }: CardHeaderProps) => (
  <div className={cn("flex flex-col gap-1 p-4", className)} {...props} />
)

export type CardTitleProps = ComponentProps<"h2">

export const CardTitle = ({ className, children, ...props }: CardTitleProps) => (
  <h2 className={cn("text-base font-semibold text-card-foreground", className)} {...props}>
    {children}
  </h2>
)

export type CardContentProps = ComponentProps<"div">

export const CardContent = ({ className, ...props }: CardContentProps) => (
  <div className={cn("p-4 pt-0", className)} {...props} />
)
