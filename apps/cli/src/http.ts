import {
  HealthSchema,
  InstanceIdentitySchema,
  type Health,
  type InstanceIdentity,
} from "@worca-next/contracts"
import { Effect, type Schema } from "effect"
import { HttpClient, HttpIncomingMessage } from "effect/http"
import {
  ContractViolationError,
  ServerResponseError,
  ServerUnreachableError,
  type CliApiError,
} from "./errors.ts"

const unreachable = (apiUrl: string): ServerUnreachableError =>
  new ServerUnreachableError({
    apiUrl,
    message: `no Worca server at ${apiUrl} (start it first, or set WORCA_API_URL, or pass --api-url)`,
  })

const isOk = (status: number): boolean => status >= 200 && status < 300

/** One GET + contract decode. Transport failure, non-2xx and a shape mismatch all
 *  become typed errors in the documented exit-code classes (1), never defects. */
const getJson = <S extends Schema.Constraint>(
  path: string,
  schema: S,
  apiUrl: string,
): Effect.Effect<S["Type"], CliApiError, HttpClient.HttpClient | S["DecodingServices"]> =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient

    const response = yield* client
      .get(`${apiUrl}${path}`)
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
            message: `unexpected response body from ${apiUrl}${path}: ${error.message}`,
          }),
      ),
    )
  })

/** `GET /api/health` — the DTO is `HealthSchema`; `--json` prints it unchanged. */
export const fetchHealth = (
  apiUrl: string,
): Effect.Effect<Health, CliApiError, HttpClient.HttpClient> =>
  getJson("/api/health", HealthSchema, apiUrl)

/** `GET /api/identity` — same contract rule (`InstanceIdentitySchema` unchanged). */
export const fetchIdentity = (
  apiUrl: string,
): Effect.Effect<InstanceIdentity, CliApiError, HttpClient.HttpClient> =>
  getJson("/api/identity", InstanceIdentitySchema, apiUrl)
