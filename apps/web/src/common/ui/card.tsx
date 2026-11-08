import type { ComponentProps } from "react"
import { cn } from "@/common/libs/cn"

export type CardProps = ComponentProps<"div">

/** Surface container; the card shares the page fill and is separated by a
 *  border, never a second background. */
export const Card = ({ className, ...props }: CardProps) => (
  <div
    className={cn("rounded-md border border-border bg-card text-card-foreground", className)}
    {...props}
  />
)

export type CardHeaderProps = ComponentProps<"div">

export const CardHeader = ({ className, ...props }: CardHeaderProps) => (
  <div className={cn("flex flex-col gap-1 p-6", className)} {...props} />
)

export type CardTitleProps = ComponentProps<"h2"> & { readonly as?: "h2" | "h3" }

export const CardTitle = ({ className, as = "h2", children, ...props }: CardTitleProps) =>
  as === "h3" ? (
    <h3 className={cn("text-heading text-card-foreground", className)} {...props}>
      {children}
    </h3>
  ) : (
    <h2 className={cn("text-heading text-card-foreground", className)} {...props}>
      {children}
    </h2>
  )

export type CardDescriptionProps = ComponentProps<"p">

export const CardDescription = ({ className, ...props }: CardDescriptionProps) => (
  <p className={cn("text-meta text-muted-foreground", className)} {...props} />
)

export type CardContentProps = ComponentProps<"div">

export const CardContent = ({ className, ...props }: CardContentProps) => (
  <div className={cn("p-6 pt-0", className)} {...props} />
)

export type CardFooterProps = ComponentProps<"div">

export const CardFooter = ({ className, ...props }: CardFooterProps) => (
  <div className={cn("flex items-center justify-end gap-2 p-6 pt-0", className)} {...props} />
)
