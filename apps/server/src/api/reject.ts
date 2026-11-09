import type { ApiErrorBodyWithCode } from "@worca-next/contracts"
import { Effect } from "effect"
import type { HttpServerRequest } from "effect/http"
import { logApiFailure, statusOfErrorCode } from "./errors.ts"

/** The one failure response helper: logs exactly one `http.error`, then fails
 *  with the status-annotated envelope body. Shared by every API group so the
 *  T3.1 logging contract has a single implementation. */
export const reject = (
  body: ApiErrorBodyWithCode,
): Effect.Effect<never, ApiErrorBodyWithCode, HttpServerRequest.HttpServerRequest> =>
  logApiFailure({ status: statusOfErrorCode(body.code), body }).pipe(
    Effect.flatMap(() => Effect.fail(body)),
  )
