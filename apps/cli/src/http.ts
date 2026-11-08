import {
  HealthSchema,
  InstanceIdentitySchema,
  type Health,
  type InstanceIdentity,
} from "@worca-next/contracts"
import { Duration, Effect, type Schema } from "effect"
import { HttpClient, HttpIncomingMessage } from "effect/http"
import { endpointUrl } from "./api-url.ts"
import {
  ContractViolationError,
  ServerResponseError,
  ServerUnreachableError,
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

interface GetJsonOptions<S extends Schema.Constraint> {
  readonly path: string
  readonly schema: S
  readonly apiUrl: string
  readonly timeoutMillis: number
}

/** One GET + contract decode. Transport failure/timeout, non-2xx and a shape
 *  mismatch all become typed errors in the documented exit-code classes (1),
 *  never defects. The response is decoded as the contract DTO (frozen rule §2.4:
 *  the JSON keys are the DTO keys), so unknown fields are ignored rather than
 *  forwarded. */
const getJson = <S extends Schema.Constraint>({
  path,
  schema,
  apiUrl,
  timeoutMillis,
}: GetJsonOptions<S>): Effect.Effect<
  S["Type"],
  CliApiError,
  HttpClient.HttpClient | S["DecodingServices"]
> =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient

    const attempt = Effect.gen(function* () {
      const response = yield* client
        .get(endpointUrl(apiUrl, path))
        .pipe(Effect.mapError(() => unreachable(apiUrl)))

      if (!isOk(response.status)) {
        return yield* new ServerResponseError({
          apiUrl,
          path,
          status: response.status,
          message: `server at ${apiUrl} returned HTTP ${response.status} for ${path}`,
        })
      }

      return yield* HttpIncomingMessage.schemaBodyJson(schema)(response).pipe(
        Effect.mapError(
          (error) =>
            new ContractViolationError({
              apiUrl,
              path,
              message: `unexpected response body from ${endpointUrl(apiUrl, path)}: ${error.message}`,
            }),
        ),
      )
    })

    return yield* Effect.timeoutOrElse(attempt, {
      duration: Duration.millis(timeoutMillis),
      orElse: () => Effect.fail(unreachable(apiUrl)),
    })
  })

/** `GET /api/health` — the DTO is `HealthSchema`; `--json` prints it unchanged. */
export const fetchHealth = (
  apiUrl: string,
  timeoutMillis: number,
): Effect.Effect<Health, CliApiError, HttpClient.HttpClient> =>
  getJson({ path: "/api/health", schema: HealthSchema, apiUrl, timeoutMillis })

/** `GET /api/identity` — same contract rule (`InstanceIdentitySchema` unchanged). */
export const fetchIdentity = (
  apiUrl: string,
  timeoutMillis: number,
): Effect.Effect<InstanceIdentity, CliApiError, HttpClient.HttpClient> =>
  getJson({ path: "/api/identity", schema: InstanceIdentitySchema, apiUrl, timeoutMillis })
