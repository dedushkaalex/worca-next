import { CreateRunInputSchema } from "@worca-next/contracts"
import { Schema } from "effect"
import type { RestRequestConfig } from "mock-config-server"
import {
  badRequestBody,
  conflictBody,
  internalBody,
  notFoundBody,
  parseTogglesInput,
  wireError,
  wireHealth,
  wireIdentity,
  wireRun,
  wireRuns,
} from "./fixtures"
import { createRun, getToggles, listRuns, pollRun, resetStore, setToggles } from "./store"

const decodeCreateRunInput = Schema.decodeUnknownSync(Schema.toCodecJson(CreateRunInputSchema))

const runIdOf = (params: Record<string, string | undefined>): string => params["id"] ?? ""

const HEALTH: RestRequestConfig = {
  method: "get",
  path: "/health",
  routes: [{ data: () => wireHealth() }],
}

const IDENTITY: RestRequestConfig = {
  method: "get",
  path: "/identity",
  routes: [{ data: () => wireIdentity() }],
}

/** List route with the two mock-only toggles: an artificial delay (loading
 *  state) and a forced HTTP error (error state). Both reset between tests. */
const LIST_RUNS: RestRequestConfig = {
  method: "get",
  path: "/runs",
  routes: [
    {
      interceptors: {
        request: async ({ setDelay }) => {
          const delayMs = getToggles().runsDelayMs

          if (delayMs > 0) {
            await setDelay(delayMs)
          }
        },
        response: (data, { setStatusCode }) => {
          const errorStatus = getToggles().runsErrorStatus

          if (errorStatus === null) {
            return data
          }

          setStatusCode(errorStatus)

          return wireError(internalBody())
        },
      },
      data: () => wireRuns(listRuns()),
    },
  ],
}

/** Detail route: each poll advances the stored run through the 3 s window
 *  (`waiting → working → done`), so the list reflects the transition too. */
const RUN_BY_ID: RestRequestConfig = {
  method: "get",
  path: "/runs/:id",
  routes: [
    {
      data: (request) => {
        const run = pollRun(runIdOf(request.params))

        return run === undefined ? null : wireRun(run)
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

const CREATE_RUN: RestRequestConfig = {
  method: "post",
  path: "/runs",
  routes: [
    {
      entities: { body: { prompt: "conflict" } },
      settings: { status: 409 },
      data: () => wireError(conflictBody()),
    },
    {
      entities: { body: { prompt: { checkMode: "notExists" } } },
      settings: { status: 400 },
      data: () => wireError(badRequestBody("payload did not decode")),
    },
    {
      data: (request) => {
        try {
          const input = decodeCreateRunInput(request.body)

          return wireRun(createRun(input.prompt))
        } catch {
          return null
        }
      },
      interceptors: {
        response: (data, { setStatusCode }) => {
          if (data !== null) {
            return data
          }

          setStatusCode(400)

          return wireError(badRequestBody("payload did not decode"))
        },
      },
    },
  ],
}

const RESET: RestRequestConfig = {
  method: "post",
  path: "/__mock/reset",
  routes: [
    {
      data: () => {
        resetStore()

        return { reset: true }
      },
    },
  ],
}

const TOGGLES: RestRequestConfig = {
  method: "post",
  path: "/__mock/toggles",
  routes: [
    {
      data: (request) => {
        try {
          return setToggles(parseTogglesInput(request.body))
        } catch {
          return getToggles()
        }
      },
    },
  ],
}

export const MOCK_REST_CONFIGS: ReadonlyArray<RestRequestConfig> = [
  HEALTH,
  IDENTITY,
  LIST_RUNS,
  RUN_BY_ID,
  CREATE_RUN,
  RESET,
  TOGGLES,
]
