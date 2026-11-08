import { cloneElement, isValidElement, type ReactNode } from "react"
import { cn } from "@/common/libs/cn"

type ControlAccessibilityProps = {
  readonly id?: string
  readonly "aria-required"?: boolean | undefined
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

const describedByFor = (
  descriptionId: string | undefined,
  errorId: string | undefined,
): string | undefined => {
  const ids = [descriptionId, errorId].filter((value) => value !== undefined)

  return ids.length === 0 ? undefined : ids.join(" ")
}

type A11yInput = {
  readonly id: string
  readonly required: boolean
  readonly describedBy: string | undefined
  readonly invalid: boolean
}

const a11yProps = ({
  id,
  required,
  describedBy,
  invalid,
}: A11yInput): ControlAccessibilityProps => ({
  id,
  "aria-required": required ? true : undefined,
  "aria-describedby": describedBy,
  ...(invalid ? { "aria-invalid": true } : {}),
})

/** One labelled control: exactly one error line after the control, help text
 *  after the control (components.md), and wired htmlFor/aria-describedby/
 *  aria-required/aria-invalid on the child control. */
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
  const describedBy = describedByFor(descriptionId, errorId)

  const control = isValidElement<ControlAccessibilityProps>(children)
    ? cloneElement(children, a11yProps({ id, required, describedBy, invalid: error !== undefined }))
    : children

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <label htmlFor={id} className="text-label text-foreground">
        {label}
        {required ? <span className="text-muted-foreground"> (required)</span> : null}
      </label>
      {control}
      {description === undefined ? null : (
        <p id={descriptionId} className="text-caption text-muted-foreground">
          {description}
        </p>
      )}
      {error === undefined ? null : (
        <p id={errorId} className="text-caption text-status-danger-ink">
          {error}
        </p>
      )}
    </div>
  )
}
