import { cloneElement, isValidElement, type ReactNode } from "react"
import { cn } from "@/common/libs/cn"

type ControlAccessibilityProps = {
  readonly id?: string
  readonly "aria-describedby"?: string | undefined
  readonly "aria-invalid"?: boolean | undefined
}

export type FieldProps = {
  readonly id: string
  readonly label: string
  readonly description?: ReactNode | undefined
  readonly error?: string | undefined
  readonly required?: boolean
  readonly className?: string | undefined
  readonly children: ReactNode
}

/** One labelled control: visible label (`(required)` marker), help text and a
 *  single error line after the control. Wires htmlFor/aria-describedby/
 *  aria-invalid onto the child control. */
export const Field = ({
  id,
  label,
  description,
  error,
  required = false,
  className,
  children,
}: FieldProps) => {
  const descriptionId = description === undefined ? undefined : `${id}-description`
  const errorId = error === undefined ? undefined : `${id}-error`
  const describedBy = [descriptionId, errorId].filter((value) => value !== undefined).join(" ")

  const control = isValidElement<ControlAccessibilityProps>(children)
    ? cloneElement(children, {
        id,
        "aria-describedby": describedBy === "" ? undefined : describedBy,
        ...(error === undefined ? {} : { "aria-invalid": true }),
      })
    : children

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <label htmlFor={id} className="text-label text-foreground">
        {label}
        {required ? <span className="text-muted-foreground"> (required)</span> : null}
      </label>
      {description === undefined ? null : (
        <p id={descriptionId} className="text-caption text-muted-foreground">
          {description}
        </p>
      )}
      {control}
      {error === undefined ? null : (
        <p id={errorId} className="text-caption text-status-danger-ink">
          {error}
        </p>
      )}
    </div>
  )
}
