/* eslint-disable max-classes-per-file -- one module owns the CLI's typed failure vocabulary and its exit-code mapping */
import { Data, Runtime, Schema } from "effect"

/** A usage error the CLI raises itself (exit 2): the invocation is wrong, so
 *  nothing was read or created. */
export class UsageError extends Schema.TaggedError<UsageError, { readonly brand: unique symbol }>()(
  "UsageError",
  {
    message: Schema.String,
  },
) {}

/** `--api-url` / `WORCA_API_URL` is not an absolute http(s) URL (exit 2). */
export class InvalidApiUrlError extends Schema.TaggedError<
  InvalidApiUrlError,
  { readonly brand: unique symbol }
>()("InvalidApiUrlError", {
  apiUrl: Schema.String,
  source: Schema.Literals(["flag", "env"]),
  message: Schema.String,
}) {}

/** No Worca server answered at the resolved base URL (exit 1; actionable). */
export class ServerUnreachableError extends Schema.TaggedError<
  ServerUnreachableError,
  { readonly brand: unique symbol }
>()("ServerUnreachableError", {
  apiUrl: Schema.String,
  message: Schema.String,
}) {}

/** The server answered with a non-2xx status (exit 1). */
export class ServerResponseError extends Schema.TaggedError<
  ServerResponseError,
  { readonly brand: unique symbol }
>()("ServerResponseError", {
  apiUrl: Schema.String,
  path: Schema.String,
  status: Schema.Finite,
  message: Schema.String,
}) {}

/** The one `409 CONFLICT` the cancel handshake retries: a lost compare-and-set,
 *  detected by its pinned retry message (`docs/api/RUNS.md`). The other `409`
 *  (illegal transition) stays a `ServerResponseError`. */
export class StaleWriteError extends Schema.TaggedError<
  StaleWriteError,
  { readonly brand: unique symbol }
>()("StaleWriteError", {
  apiUrl: Schema.String,
  path: Schema.String,
  status: Schema.Finite,
  message: Schema.String,
}) {}

/** The server answered but the body did not match the contract schema (exit 1). */
export class ContractViolationError extends Schema.TaggedError<
  ContractViolationError,
  { readonly brand: unique symbol }
>()("ContractViolationError", {
  apiUrl: Schema.String,
  path: Schema.String,
  message: Schema.String,
}) {}

/** Carries the already-classified CLI exit code into the runtime teardown, so
 *  `Runtime.defaultTeardown` reads it from `Runtime.errorExitCode` — no command
 *  (and no wrapper) calls `process.exit`. */
export class ExitCodeError extends Data.TaggedError("ExitCodeError")<{
  readonly code: number
}> {
  override readonly [Runtime.errorExitCode] = this.code
  override readonly [Runtime.errorReported] = false
}

/** The typed failure union every API-talking command raises. */
export type CliApiError =
  | InvalidApiUrlError
  | ServerUnreachableError
  | ServerResponseError
  | StaleWriteError
  | ContractViolationError
