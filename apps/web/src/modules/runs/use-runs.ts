import { useEvent } from "@siberiacancode/reactuse"
import { useEffect, useState } from "react"
import { fetchRuns } from "@/modules/http"
import type { Run } from "./run"
import { toRun } from "./to-run"

export type RunsState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly runs: ReadonlyArray<Run> }

const toMessage = (cause: unknown): string =>
  cause instanceof Error ? cause.message : "Unexpected error while loading runs"

/**
 * Server state for the runs list. The hook is the only place that talks to
 * the HTTP module and the anti-corruption adapter; components below it
 * receive client `Run` values and callbacks as props.
 *
 * `reload` switches back to `loading` in the event handler, never inside the
 * effect, so an effect run does not trigger a synchronous state update.
 */
export const useRuns = (): { readonly state: RunsState; readonly reload: () => void } => {
  const [state, setState] = useState<RunsState>({ kind: "loading" })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    const load = async (): Promise<void> => {
      try {
        const dtos = await fetchRuns({ signal: controller.signal })

        if (!controller.signal.aborted) {
          setState({ kind: "ready", runs: dtos.map((dto) => toRun(dto)) })
        }
      } catch (cause: unknown) {
        if (!controller.signal.aborted) {
          setState({ kind: "error", message: toMessage(cause) })
        }
      }
    }

    void load()

    return () => {
      controller.abort()
    }
  }, [attempt])

  const reload = useEvent((): void => {
    setState({ kind: "loading" })
    setAttempt((current) => current + 1)
  })

  return { state, reload }
}
