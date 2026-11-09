import {
  ApiErrorEnvelope,
  CreateRunInputSchema,
  HealthSchema,
  InstanceIdentitySchema,
  RunDtoSchema,
  RunEventDtoSchema,
  type CreateRunInput,
  type RunEventDto,
  type Health,
  type InstanceIdentity,
  type RunDto,
} from "@worca-next/contracts"
import { Duration, Effect, Schema } from "effect"
import { HttpClient, HttpBody, HttpIncomingMessage } from "effect/http"
import type { HttpClientResponse } from "effect/http"
import { endpointUrl } from "./api-url.ts"
import {
  ContractViolationError,
  ServerResponseError,
  ServerUnreachableError,
  StaleWriteError,
  type CliApiError,
} from "./errors.ts"

/** Bounded request: a hung server must not hang the CLI (typed exit 1). */
export const DEFAULT_REQUEST_TIMEOUT_MILLIS = 5000

const unreachable = (apiUrl: string): ServerUnreachableError =>
  new ServerUnreachableError({
    apiUrl,
    message: `no Worca server at ${apiUrl} (start it first, or set WORCA_API_URL, or pass --api-url)`,
  })

const isOk = (status: number): boolean => status >= 200 && status < 300

interface SendInput {
  readonly client: HttpClient.HttpClient
  readonly method: Method
  readonly url: string
  readonly body: unknown
}

const sendRequest = ({ client, method, url, body }: SendInput) => {
  const options = body === undefined ? {} : { body: HttpBody.jsonUnsafe(body) }

  return method === "GET" ? client.get(url, options) : client.post(url, options)
}

type Method = "GET" | "POST"

interface RequestOptions<S extends Schema.Constraint> {
  readonly method: Method
  readonly path: string
  readonly schema: S
  readonly apiUrl: string
  readonly timeoutMillis: number
  readonly body?: unknown
  readonly query?: Readonly<Record<string, string | number | undefined>> | undefined
}

/** Both `409 CONFLICT` bodies share the code, so the pinned lost compare-and-set
 *  retry message is the stable discriminator (`docs/api/RUNS.md`). */
const STALE_WRITE_MARKER = "changed while the request was applied"

const isStaleWrite = (status: number, message: string | undefined): boolean =>
  status === 409 && message !== undefined && message.includes(STALE_WRITE_MARKER)

const responseMessage = (
  input: { apiUrl: string; path: string },
  response: HttpClientResponse.HttpClientResponse,
  detail?: string,
): string =>
  `server at ${input.apiUrl} returned HTTP ${response.status} for ${input.path}${
    detail === undefined ? "" : `: ${detail}`
  }`

/** A non-2xx response as the CLI's typed failure: the server envelope's message
 *  is preserved when the body decodes (frozen T1.8 envelope), and the retryable
 *  stale write gets its own tag so the cancel handshake never re-parses it. */
const responseError = (
  input: { apiUrl: string; path: string },
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<ServerResponseError | StaleWriteError> =>
  HttpIncomingMessage.schemaBodyJson(ApiErrorEnvelope)(response).pipe(
    Effect.map((envelope) => {
      const message = responseMessage(input, response, envelope.message ?? envelope.error)

      const fields = {
        apiUrl: input.apiUrl,
        path: input.path,
        status: response.status,
        message,
      }

      return isStaleWrite(response.status, envelope.message)
        ? new StaleWriteError(fields)
        : new ServerResponseError(fields)
    }),
    Effect.orElseSucceed(
      () =>
        new ServerResponseError({
          apiUrl: input.apiUrl,
          path: input.path,
          status: response.status,
          message: responseMessage(input, response),
        }),
    ),
  )

/** One request + contract decode. Transport failure/timeout, non-2xx and a shape
 *  mismatch all become typed errors in the documented exit-code classes (1),
 *  never defects. Bodies decode as the contract DTO (frozen §2.4: JSON keys are
 *  the DTO keys). */
const requestJson = <S extends Schema.Constraint>({
  method,
  path,
  schema,
  apiUrl,
  timeoutMillis,
  body,
  query,
}: RequestOptions<S>): Effect.Effect<
  S["Type"],
  CliApiError,
  HttpClient.HttpClient | S["DecodingServices"]
> =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient
    const params = new URLSearchParams()

    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) {
        params.set(key, String(value))
      }
    }

    const suffix = params.size === 0 ? "" : `?${params.toString()}`
    const url = `${endpointUrl(apiUrl, path)}${suffix}`

    const send = Effect.gen(function* () {
      const response = yield* sendRequest({ client, method, url, body }).pipe(
        Effect.mapError(() => unreachable(apiUrl)),
      )

      if (!isOk(response.status)) {
        const failure = yield* responseError({ apiUrl, path }, response)

        return yield* failure
      }

      return yield* HttpIncomingMessage.schemaBodyJson(schema)(response).pipe(
        Effect.mapError(
          (error) =>
            new ContractViolationError({
              apiUrl,
              path,
              message: `unexpected response body from ${url}: ${error.message}`,
            }),
        ),
      )
    })

    return yield* Effect.timeoutOrElse(send, {
      duration: Duration.millis(timeoutMillis),
      orElse: () => Effect.fail(unreachable(apiUrl)),
    })
  })

/** `GET /api/health` — the DTO is `HealthSchema`; `--json` prints it unchanged. */
export const fetchHealth = (
  apiUrl: string,
  timeoutMillis: number,
): Effect.Effect<Health, CliApiError, HttpClient.HttpClient> =>
  requestJson({ method: "GET", path: "/api/health", schema: HealthSchema, apiUrl, timeoutMillis })

/** `GET /api/identity` — same contract rule (`InstanceIdentitySchema` unchanged). */
export const fetchIdentity = (
  apiUrl: string,
  timeoutMillis: number,
): Effect.Effect<InstanceIdentity, CliApiError, HttpClient.HttpClient> =>
  requestJson({
    method: "GET",
    path: "/api/identity",
    schema: InstanceIdentitySchema,
    apiUrl,
    timeoutMillis,
  })

/** `GET /api/runs` — the full newest-first list (M1 has no query parameters). */
export const fetchRunsList = (
  apiUrl: string,
  timeoutMillis: number,
): Effect.Effect<ReadonlyArray<RunDto>, CliApiError, HttpClient.HttpClient> =>
  requestJson({
    method: "GET",
    path: "/api/runs",
    schema: Schema.Array(RunDtoSchema),
    apiUrl,
    timeoutMillis,
  })

/** `GET /api/runs/:id`. */
export const fetchRun = (
  apiUrl: string,
  timeoutMillis: number,
  id: string,
): Effect.Effect<RunDto, CliApiError, HttpClient.HttpClient> =>
  requestJson({
    method: "GET",
    path: `/api/runs/${encodeURIComponent(id)}`,
    schema: RunDtoSchema,
    apiUrl,
    timeoutMillis,
  })

/** `POST /api/runs` — 201 `RunDto`. The body is the contract input unchanged. */
export const createRunApi = (
  apiUrl: string,
  timeoutMillis: number,
  input: CreateRunInput,
): Effect.Effect<RunDto, CliApiError, HttpClient.HttpClient> =>
  requestJson({
    method: "POST",
    path: "/api/runs",
    schema: RunDtoSchema,
    apiUrl,
    timeoutMillis,
    body: Schema.encodeSync(CreateRunInputSchema)(input),
  })

/** `POST /api/runs/:id/cancel` — 200 `RunDto`; 404/409 keep the envelope. */
export const cancelRunApi = (
  apiUrl: string,
  timeoutMillis: number,
  id: string,
): Effect.Effect<RunDto, CliApiError, HttpClient.HttpClient> =>
  requestJson({
    method: "POST",
    path: `/api/runs/${encodeURIComponent(id)}/cancel`,
    schema: RunDtoSchema,
    apiUrl,
    timeoutMillis,
  })

/** `POST /api/runs/:id/{pause,resume}` — 200 `RunDto`; 404/409 keep the envelope. */
const postRunControl =
  (
    action: "pause" | "resume",
  ): ((
    apiUrl: string,
    timeoutMillis: number,
    id: string,
  ) => Effect.Effect<RunDto, CliApiError, HttpClient.HttpClient>) =>
  (apiUrl, timeoutMillis, id) =>
    requestJson({
      method: "POST",
      path: `/api/runs/${encodeURIComponent(id)}/${action}`,
      schema: RunDtoSchema,
      apiUrl,
      timeoutMillis,
    })

export const pauseRunApi = postRunControl("pause")
export const resumeRunApi = postRunControl("resume")

/** `GET /api/runs/:id/events` — persisted projection events, ascending. */
export const fetchRunEvents = (
  apiUrl: string,
  timeoutMillis: number,
  request: {
    readonly id: string
    readonly after?: number | undefined
    readonly limit?: number | undefined
  },
): Effect.Effect<ReadonlyArray<RunEventDto>, CliApiError, HttpClient.HttpClient> =>
  requestJson({
    method: "GET",
    path: `/api/runs/${encodeURIComponent(request.id)}/events`,
    schema: Schema.Array(RunEventDtoSchema),
    apiUrl,
    timeoutMillis,
    query: { after: request.after, limit: request.limit },
  })
