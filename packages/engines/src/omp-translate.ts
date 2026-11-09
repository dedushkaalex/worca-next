import type { EngineEvent } from "@worca-next/contracts"
import { isRecord } from "./omp-frame.ts"

const asRecord = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {})

export interface OmpSessionRefs {
  readonly sessionId?: string | undefined
  readonly sessionFile?: string | undefined
}

export const sessionRefsOf = (frame: Record<string, unknown>): OmpSessionRefs => {
  const data = asRecord(frame["data"])

  return {
    sessionId: typeof data["sessionId"] === "string" ? data["sessionId"] : undefined,
    sessionFile: typeof data["sessionFile"] === "string" ? data["sessionFile"] : undefined,
  }
}

export interface OmpTranslationState {
  readonly phase: "idle" | "starting" | "working"
  readonly step: number
  readonly lastText: string
  readonly done: boolean
  readonly costCap: boolean
}

export const initialState: OmpTranslationState = Object.freeze({
  phase: "idle",
  step: 0,
  lastText: "",
  done: false,
  costCap: false,
})

export interface OmpTranslation {
  readonly state: OmpTranslationState
  readonly events: readonly EngineEvent[]
  readonly session: OmpSessionRefs
}

const idle = (state: OmpTranslationState): OmpTranslation => ({ state, events: [], session: {} })

const textOfBlocks = (message: Record<string, unknown>): string => {
  const blocks = Array.isArray(message["content"]) ? message["content"] : []

  const parts = blocks
    .map((block) => (isRecord(block) && block["type"] === "text" ? block["text"] : undefined))
    .filter((part): part is string => typeof part === "string")

  return parts.join("")
}

const textState = (
  frame: Record<string, unknown>,
  state: OmpTranslationState,
): OmpTranslationState => {
  const event = asRecord(frame["assistantMessageEvent"])

  if (event["type"] === "text_end" && typeof event["content"] === "string") {
    return { ...state, lastText: event["content"] }
  }

  const text = textOfBlocks(asRecord(frame["message"]))

  return text.length === 0 ? state : { ...state, lastText: text }
}

const lifecycleState = (
  frame: Record<string, unknown>,
  state: OmpTranslationState,
): OmpTranslation | undefined => {
  if (frame["type"] === "ready" && state.phase === "idle") {
    return {
      state: { ...state, phase: "starting" },
      events: [{ _tag: "status", status: "starting" }],
      session: {},
    }
  }

  if (frame["type"] === "agent_start" && state.phase !== "working") {
    return {
      state: { ...state, phase: "working" },
      events: [{ _tag: "status", status: "working" }],
      session: {},
    }
  }

  return frame["type"] === "response" && frame["command"] === "get_state"
    ? { state, events: [], session: sessionRefsOf(frame) }
    : undefined
}

const toolState = (
  frame: Record<string, unknown>,
  state: OmpTranslationState,
): OmpTranslation | undefined => {
  if (frame["type"] === "tool_execution_start") {
    const step = state.step + 1
    const message = typeof frame["toolName"] === "string" ? frame["toolName"] : undefined

    return {
      state: { ...state, step },
      events: [{ _tag: "progress", step, ...(message === undefined ? {} : { message }) }],
      session: {},
    }
  }

  return frame["type"] === "tool_execution_end" && frame["isError"] === true
    ? {
        state,
        events: [
          { _tag: "log", level: "warn", message: `tool ${String(frame["toolName"])} failed` },
        ],
        session: {},
      }
    : undefined
}

const costCapOf = (frame: Record<string, unknown>): OmpTranslation | undefined => {
  const error = asRecord(frame["error"])

  return frame["type"] === "prompt_result" &&
    frame["status"] === "error" &&
    error["code"] === "cost_cap"
    ? { state: { ...initialState, costCap: true }, events: [], session: {} }
    : undefined
}

const outcomeOf = (
  frame: Record<string, unknown>,
  state: OmpTranslationState,
): OmpTranslation | undefined => {
  if (frame["type"] !== "prompt_result") {
    return undefined
  }

  const status = frame["status"]

  if (status === "aborted") {
    return {
      state: { ...initialState, done: true },
      events: [{ _tag: "done", outcome: "cancelled" }],
      session: {},
    }
  }

  const error = asRecord(frame["error"])
  const message = typeof error["message"] === "string" ? error["message"] : undefined
  const doneMessage = message ?? (status === "completed" ? state.lastText : undefined)

  return {
    // Any non-cost-cap prompt_result is terminal, including a provider error:
    // `done/failed` already ends the run, so the adapter must end the stream
    // successfully instead of appending a second, failing terminal.
    state: { ...initialState, done: true },
    events: [
      {
        _tag: "done",
        outcome: status === "completed" ? "done" : "failed",
        ...(doneMessage === undefined || doneMessage.length === 0 ? {} : { message: doneMessage }),
      },
    ],
    session: {},
  }
}

const mergeState = (base: OmpTranslationState, next: OmpTranslationState): OmpTranslationState => ({
  ...next,
  lastText: next.lastText.length === 0 ? base.lastText : next.lastText,
  step: next.step === 0 ? base.step : next.step,
  phase: next.phase === "idle" ? base.phase : next.phase,
})

/** Map one logical RPC frame to the engine-neutral event vocabulary. */
export const translateFrame = (
  frame: Record<string, unknown>,
  state: OmpTranslationState,
): OmpTranslation => {
  const lifecycle = lifecycleState(frame, state)

  if (lifecycle !== undefined) {
    return lifecycle
  }

  if (frame["type"] === "message_update" || frame["type"] === "message_end") {
    return idle(textState(frame, state))
  }

  const tool = toolState(frame, state)

  if (tool !== undefined) {
    return tool
  }

  const costCap = costCapOf(frame)

  if (costCap !== undefined) {
    return costCap
  }

  const outcome = outcomeOf(frame, state)

  return outcome === undefined
    ? idle(state)
    : { ...outcome, state: mergeState(state, outcome.state) }
}
