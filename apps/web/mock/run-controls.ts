import type { RunDto } from "@worca-next/contracts"
import type { RestRequestConfig } from "mock-config-server"
import {
  badRequestBody,
  cannotControlBody,
  notFoundBody,
  toggleErrorBody,
  toggleErrorStatus,
  wireError,
  wireRun,
  wireSteps,
} from "./fixtures"
import { getToggles, listSteps, pauseRun, resumeRun } from "./store"

const runIdOf = (params: Record<string, string | undefined>): string => params["id"] ?? ""

const RUN_STEPS: RestRequestConfig = {
  method: "get",
  path: "/runs/:id/steps",
  routes: [
    {
      data: (request) => {
        const steps = listSteps(runIdOf(request.params))

        return steps === undefined ? null : wireSteps(steps)
      },
      interceptors: {
        response: (data, { request, setStatusCode }) => {
          if (data !== null) {
            return data
          }

          setStatusCode(404)

          return wireError(notFoundBody(runIdOf(request.params)))
        },
      },
    },
  ],
}

type ControlResultLike = {
  readonly ok: boolean
  readonly run?: RunDto
  readonly reason?: "missing" | "conflict"
  readonly status?: string
}

const isControlResult = (value: unknown): value is ControlResultLike =>
  typeof value === "object" && value !== null && "ok" in value

const controlRoute = (action: "pause" | "resume"): RestRequestConfig => ({
  method: "post",
  path: `/runs/:id/${action}`,
  routes: [
    {
      data: (request) => {
        // A forced control error must not mutate the run before the envelope.
        if (getToggles().controlErrorCode !== null) {
          return { ok: false, reason: "conflict", status: "working" }
        }

        return action === "pause"
          ? pauseRun(runIdOf(request.params))
          : resumeRun(runIdOf(request.params))
      },
      interceptors: {
        response: (data, { request, setStatusCode }) => {
          const id = runIdOf(request.params)
          const errorCode = getToggles().controlErrorCode

          if (errorCode !== null) {
            setStatusCode(toggleErrorStatus(errorCode))

            return wireError(toggleErrorBody(errorCode))
          }

          if (!isControlResult(data)) {
            setStatusCode(500)

            return wireError(badRequestBody(`mock ${action} failure`))
          }

          if (data.ok && data.run !== undefined) {
            return wireRun(data.run)
          }

          if (data.reason === "missing") {
            setStatusCode(404)

            return wireError(notFoundBody(id))
          }

          setStatusCode(409)

          return wireError(cannotControlBody(action, id, data.status ?? "unknown"))
        },
      },
    },
  ],
})

const PAUSE_RUN = controlRoute("pause")
const RESUME_RUN = controlRoute("resume")

export const RUN_CONTROL_ROUTES: ReadonlyArray<RestRequestConfig> = [
  RUN_STEPS,
  PAUSE_RUN,
  RESUME_RUN,
]
