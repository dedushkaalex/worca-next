import { cva, type VariantProps } from "class-variance-authority"
import type { ComponentProps } from "react"
import { cn } from "@/common/libs/cn"
import { StatusDot } from "./status-dot"

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-xs px-1.5 text-caption-strong whitespace-nowrap",
  {
    variants: {
      tone: {
        neutral: "bg-status-neutral-bg text-status-neutral-ink",
        live: "bg-status-live-bg text-status-live-ink",
        attention: "bg-status-attention-bg text-status-attention-ink",
        success: "bg-status-success-bg text-status-success-ink",
        danger: "bg-status-danger-bg text-status-danger-ink",
      },
      size: {
        sm: "h-4.5",
        md: "h-5",
      },
      outline: {
        true: "border bg-transparent",
        false: "",
      },
    },
    compoundVariants: [
      { outline: true, tone: "neutral", class: "border-status-neutral-line" },
      { outline: true, tone: "live", class: "border-status-live-line" },
      { outline: true, tone: "attention", class: "border-status-attention-line" },
      { outline: true, tone: "success", class: "border-status-success-line" },
      { outline: true, tone: "danger", class: "border-status-danger-line" },
    ],
    defaultVariants: { tone: "neutral", size: "sm", outline: false },
  },
)

export type BadgeProps = ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & {
    readonly dot?: boolean
    readonly count?: boolean
  }

/** Tinted status chip. Colour never carries meaning alone: the label is always
 *  rendered next to the optional dot. */
export const Badge = ({
  className,
  tone,
  size,
  outline,
  dot = false,
  count = false,
  children,
  ...props
}: BadgeProps) => (
  <span className={cn(badgeVariants({ tone, size, outline }), className)} {...props}>
    {dot ? <StatusDot tone={tone ?? "neutral"} className="size-1.5" /> : null}
    <span className={count ? "tabular-nums" : undefined}>{children}</span>
  </span>
)
