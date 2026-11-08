import { cn } from "@/common/libs/cn"
import type { StatusTone } from "./status-tone"

export type StatusDotState = "filled" | "hollow" | "symbol"

const TONE_INK: Readonly<Record<StatusTone, string>> = {
  neutral: "bg-status-neutral-ink",
  live: "bg-status-live-ink",
  attention: "bg-status-attention-ink",
  success: "bg-status-success-ink",
  danger: "bg-status-danger-ink",
}

const TONE_BORDER: Readonly<Record<StatusTone, string>> = {
  neutral: "border-status-neutral-ink",
  live: "border-status-live-ink",
  attention: "border-status-attention-ink",
  success: "border-status-success-ink",
  danger: "border-status-danger-ink",
}

const TONE_TEXT: Readonly<Record<StatusTone, string>> = {
  neutral: "text-status-neutral-ink",
  live: "text-status-live-ink",
  attention: "text-status-attention-ink",
  success: "text-status-success-ink",
  danger: "text-status-danger-ink",
}

type DotClassInput = {
  readonly tone: StatusTone
  readonly state: StatusDotState
  readonly pulse: boolean
  readonly className?: string | undefined
}

const dotClasses = ({ tone, state, pulse, className }: DotClassInput): string => {
  if (state === "symbol") {
    return cn("size-3 shrink-0", TONE_TEXT[tone], pulse ? "animate-status-pulse" : "", className)
  }

  return cn(
    "size-2 shrink-0 rounded-full",
    state === "hollow" ? cn("border-2 bg-transparent", TONE_BORDER[tone]) : TONE_INK[tone],
    pulse ? "animate-status-pulse" : "",
    className,
  )
}

export type StatusDotProps = {
  readonly tone: StatusTone
  readonly state?: StatusDotState
  readonly symbol?: "?" | "!" | undefined
  readonly pulse?: boolean
  /** Set only when the status word is not adjacent; otherwise the dot is
   *  decorative and hidden from assistive technology. */
  readonly label?: string
  readonly className?: string
}

const SymbolGlyph = ({
  tone,
  symbol,
  hollow,
}: {
  readonly tone: StatusTone
  readonly symbol: "?" | "!"
  readonly hollow: boolean
}) => (
  <svg aria-hidden="true" viewBox="0 0 12 12" className={cn("size-3", TONE_TEXT[tone])}>
    <circle
      cx="6"
      cy="6"
      r="5"
      fill={hollow ? "none" : "currentColor"}
      stroke="currentColor"
      strokeWidth={hollow ? 2 : 0}
    />
    <text x="6" y="8.2" textAnchor="middle" fontSize="8" fontWeight="600" fill="var(--background)">
      {symbol}
    </text>
  </svg>
)

/** Status mark: 8px dot (filled/hollow) or 12px symbol circle. The word always
 *  carries the meaning next to it; colour is never the only signal. When the
 *  word is absent the caller passes `label`, which is exposed as visually
 *  hidden text inside the mark. */
export const StatusDot = ({
  tone,
  state = "filled",
  symbol,
  pulse = false,
  label,
  className,
}: StatusDotProps) => {
  const isSymbol = state === "symbol"

  const mark =
    isSymbol && symbol !== undefined ? (
      <SymbolGlyph tone={tone} symbol={symbol} hollow={false} />
    ) : (
      <span
        aria-hidden="true"
        className={dotClasses({ tone, state, pulse, className })}
        data-tone={tone}
        data-state={state}
      />
    )

  if (label === undefined) {
    return mark
  }

  return (
    <span className="inline-flex items-center">
      <span className="sr-only">{label}</span>
      {mark}
    </span>
  )
}
