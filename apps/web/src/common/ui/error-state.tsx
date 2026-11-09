import { useEffect, useRef, type ReactNode } from "react"
import { cn } from "@/common/libs/cn"
import { Button } from "./button"

export type ErrorStateProps = {
  /** What failed, in words (`Could not load runs.`). */
  readonly title: string
  readonly description?: string
  /** One short sentence after the reason, e.g. `Nothing changed.` */
  readonly note?: string
  /** Envelope `code`, shown only inside the Details disclosure. */
  readonly code?: string | undefined
  /** Envelope `message`, shown only inside the Details disclosure. */
  readonly details?: string | undefined
  readonly onRetry?: () => void
  readonly action?: ReactNode
  readonly role?: "alert" | "status"
  readonly focusOnMount?: boolean
  readonly className?: string
}

const ErrorActions = ({
  onRetry,
  action,
}: {
  readonly onRetry?: (() => void) | undefined
  readonly action?: ReactNode | undefined
}) => {
  if (onRetry === undefined && action === undefined) {
    return null
  }

  return (
    <div className="mt-1 flex items-center gap-2">
      {onRetry === undefined ? null : (
        <Button variant="primary" onClick={onRetry}>
          Try again
        </Button>
      )}
      {action}
    </div>
  )
}

type ErrorDetailsProps = {
  readonly code?: string | undefined
  readonly details?: string | undefined
}

const ErrorDetails = ({ code, details }: ErrorDetailsProps) => {
  if (code === undefined && details === undefined) {
    return null
  }

  return (
    <details className="w-full text-meta text-muted-foreground">
      <summary className="cursor-pointer text-label-sm">Details</summary>
      <p className="mt-1 break-words">
        {code === undefined ? null : <span className="mr-2 font-mono">{code}</span>}
        {details}
      </p>
    </details>
  )
}

/** Error surface: what failed + one sentence to act on + retry. Raw codes and
 *  messages stay behind a Details disclosure; stacks never render. A
 *  non-blocking `status` variant uses the semantic `<output>` element. */
export const ErrorState = ({
  title,
  description,
  note,
  code,
  details,
  onRetry,
  action,
  role = "alert",
  focusOnMount = false,
  className,
}: ErrorStateProps) => {
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (focusOnMount) {
      headingRef.current?.focus()
    }
  }, [focusOnMount])

  const content = (
    <>
      <h2
        ref={headingRef}
        tabIndex={focusOnMount ? -1 : undefined}
        className="text-body-strong text-foreground"
      >
        {title}
      </h2>
      {description === undefined ? null : (
        <p className="text-body text-muted-foreground">{description}</p>
      )}
      {note === undefined ? null : <p className="text-body text-muted-foreground">{note}</p>}
      <ErrorActions onRetry={onRetry} action={action} />
      <ErrorDetails code={code} details={details} />
    </>
  )

  if (role === "status") {
    return (
      <output className={cn("flex max-w-prose flex-col items-start gap-2", className)}>
        {content}
      </output>
    )
  }

  return (
    <div role="alert" className={cn("flex max-w-prose flex-col items-start gap-2", className)}>
      {content}
    </div>
  )
}
