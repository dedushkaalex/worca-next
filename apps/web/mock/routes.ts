import {
  CreateRunInputSchema,
  RUN_STATUSES,
  type CreateRunInput,
  type RunDto,
  type RunStatus,
} from "@worca-next/contracts"
import { Schema } from "effect"
import type { RestRequestConfig } from "mock-config-server"
import {
  badRequestBody,
  cancelConflictBody,
  conflictBody,
  notFoundBody,
  toggleErrorBody,
  toggleErrorStatus,
  wireError,
  wireHealth,
  wireIdentity,
  wireRun,
  unprocessableBody,
  wireRuns,
} from "./fixtures"
import { parseTogglesInput } from "./toggles"
import {
  cancelRun,
  createRun,
  getToggles,
  listRuns,
  pollRun,
  resetStore,
  seedRuns,
  setToggles,
} from "./store"

const decodeCreateRunInput = Schema.decodeUnknownSync(Schema.toCodecJson(CreateRunInputSchema))

const INVALID_CREATE_MESSAGE = "payload did not decode"
const invalidCreatePayload = () => wireError(badRequestBody(INVALID_CREATE_MESSAGE))

/** Requests are the only untrusted input on this route; the store itself is total. */
const decodeCreateInput = (body: unknown): CreateRunInput | null => {
  try {
    return decodeCreateRunInput(body)
  } catch {
    return null
  }
}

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
          const errorCode = getToggles().runsErrorCode

          if (errorCode === null) {
            return data
          }

          setStatusCode(toggleErrorStatus(errorCode))

          return wireError(toggleErrorBody(errorCode))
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

/** Cancel route (frozen D2): 200 + authoritative RunDto, 404 unknown,
 *  409 for an illegal transition. The client never gets a silent 204. */
type CancelResultLike = {
  readonly ok: boolean
  readonly run?: RunDto
  readonly reason?: "missing" | "conflict"
  readonly status?: string
}

const isCancelResult = (value: unknown): value is CancelResultLike =>
  typeof value === "object" && value !== null && "ok" in value

const isRunStatus = (value: string): value is RunStatus =>
  RUN_STATUSES.some((status) => status === value)

const CANCEL_RUN: RestRequestConfig = {
  method: "post",
  path: "/runs/:id/cancel",
  routes: [
    {
      data: (request) => cancelRun(runIdOf(request.params)),
      interceptors: {
        response: (data, { request, setStatusCode }) => {
          if (!isCancelResult(data)) {
            setStatusCode(500)

            return wireError(badRequestBody("mock cancel failure"))
          }

          if (data.ok && data.run !== undefined) {
            return wireRun(data.run)
          }

          if (data.reason === "missing") {
            setStatusCode(404)

            return wireError(notFoundBody(runIdOf(request.params)))
          }

          setStatusCode(409)

          return wireError(
            cancelConflictBody(
              runIdOf(request.params),
              data.status !== undefined && isRunStatus(data.status) ? data.status : "done",
            ),
          )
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
      entities: { body: { mock: { checkMode: "notExists" } } },
      settings: { status: 422 },
      data: () => wireError(unprocessableBody("the mock engine is required until T5.2")),
    },
    {
      entities: { body: { prompt: "conflict" } },
      settings: { status: 409 },
      data: () => wireError(conflictBody()),
    },
    {
      entities: { body: { mock: false } },
      settings: { status: 422 },
      data: () => wireError(unprocessableBody("real engines arrive with T5.2")),
    },
    {
      entities: { body: { prompt: { checkMode: "notExists" } } },
      settings: { status: 400 },
      data: () => invalidCreatePayload(),
    },
    {
      settings: { status: 201 },
      data: (request) => {
        const input = decodeCreateInput(request.body)

        return input === null ? null : wireRun(createRun(input.prompt))
      },
      interceptors: {
        response: (data, { setStatusCode }) => {
          if (data === null) {
            setStatusCode(400)

            return invalidCreatePayload()
          }

          const errorCode = getToggles().createErrorCode

          if (errorCode === null) {
            return data
          }

          setStatusCode(toggleErrorStatus(errorCode))

          return wireError(toggleErrorBody(errorCode))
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

const SeedRunSchema = Schema.Struct({
  prompt: Schema.NonEmptyString,
  status: Schema.Literals(RUN_STATUSES),
  createdAt: Schema.optional(Schema.String),
  startedAt: Schema.optional(Schema.String),
  finishedAt: Schema.optional(Schema.String),
})

const SeedBodySchema = Schema.Struct({ runs: Schema.Array(SeedRunSchema) })
const decodeSeedBody = Schema.decodeUnknownSync(Schema.toCodecJson(SeedBodySchema))

const SEED_RUNS: RestRequestConfig = {
  method: "post",
  path: "/__mock/runs",
  routes: [
    {
      data: (request) => {
        try {
          return wireRuns(seedRuns(decodeSeedBody(request.body).runs))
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

          return wireError(badRequestBody("seed payload did not decode"))
        },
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
          const next = parseTogglesInput(request.body)

          // An empty/misspelled body, or a delay that cannot be applied, must
          // not look like an applied toggle.
          if (Object.keys(next).length === 0) {
            return null
          }

          return next.runsDelayMs !== undefined && next.runsDelayMs < 0 ? null : setToggles(next)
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

          return wireError(badRequestBody("toggle payload did not decode"))
        },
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
  CANCEL_RUN,
  SEED_RUNS,
  RESET,
  TOGGLES,
]
