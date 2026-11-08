import type { VariantProps } from "class-variance-authority"
import type { ComponentProps } from "react"
import { cn } from "@/common/libs/cn"
import { buttonVariants } from "./button-variants"
import { Spinner } from "./spinner"

export type ButtonProps = ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    readonly loading?: boolean
  }

/** The single button primitive. `type` defaults to `button`; `loading` blocks
 *  activation (pointer and Enter) without removing focus, and shows the one
 *  busy signal allowed inside a control. */
export const Button = ({
  className,
  variant,
  size,
  loading = false,
  type = "button",
  disabled = false,
  onClick,
  ...props
}: ButtonProps) => (
  <button
    type={type}
    aria-busy={loading ? true : undefined}
    aria-disabled={loading ? true : undefined}
    className={cn(
      buttonVariants({ variant, size }),
      loading ? "pointer-events-none opacity-90" : "",
      className,
    )}
    onClick={(event) => {
      if (loading) {
        event.preventDefault()

        return
      }

      onClick?.(event)
    }}
    {...props}
    disabled={disabled}
  >
    {loading ? <Spinner size="sm" decorative /> : null}
    {props.children}
  </button>
)
