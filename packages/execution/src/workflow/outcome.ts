/** The node outcome block: agents must finish with one fenced JSON object
 *  `{ "outcome": "<label>", "summary": "..." }`; outgoing edges may filter on
 *  `outcome` (wire config) and `when` conditions decide fired output ports. */
export interface NodeOutcome {
  readonly outcome: string
  readonly summary: string
}

export interface OutcomeParse {
  readonly outcome?: NodeOutcome
  /** Why the outcome block is unusable (missing/invalid); undefined when valid. */
  readonly problem?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const fromValue = (value: unknown): OutcomeParse => {
  if (!isRecord(value)) {
    return {}
  }

  const outcome = value["outcome"]
  const summary = value["summary"]

  if (typeof outcome !== "string" || outcome.length === 0) {
    return { problem: "shell outcome block has no non-empty 'outcome' string" }
  }

  return { outcome: { outcome, summary: typeof summary === "string" ? summary : "" } }
}

const FENCED = /```(?:json)?\s*\n([\s\S]*?)\n```/gu

/** Parse the LAST fenced JSON block of the final assistant text; a direct JSON
 *  object is accepted too. Missing block → `problem` (M2.0 requires an outcome). */
export const parseOutcome = (message: string | undefined): OutcomeParse => {
  if (message === undefined || message.trim().length === 0) {
    return { problem: "engine finished without an outcome block" }
  }

  const blocks = [...message.matchAll(FENCED)]
  const last = blocks.at(-1)?.[1]

  if (last !== undefined) {
    return EffectParsed(last)
  }

  return EffectParsed(message)
}

const EffectParsed = (text: string): OutcomeParse => {
  try {
    return fromValue(JSON.parse(text) as unknown)
  } catch {
    return { problem: "outcome block is not valid JSON" }
  }
}
