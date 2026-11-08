/* eslint-disable max-classes-per-file -- one module owns the request-scoped correlation services */
import { OPAQUE_ID_PATTERN } from "@worca-next/contracts"
import { Context, Schema } from "effect"

/** The request-correlation header, accepted and echoed by the server. */
export const REQUEST_ID_HEADER = "x-request-id"

/** A request id is an opaque id like the instance id (same neutral grammar),
 *  branded so it cannot be passed where another string is expected. */
export const RequestIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(OPAQUE_ID_PATTERN)),
  Schema.brand("RequestId"),
)
export type RequestIdValue = typeof RequestIdSchema.Type

/** Request ids use the shared opaque-id grammar: URL-safe, 8–128 chars. */
export const isValidRequestId = (value: string): boolean => OPAQUE_ID_PATTERN.test(value)

const requestIdOf = (value: string): RequestIdValue => Schema.decodeSync(RequestIdSchema)(value)

/** Per-request correlation id, provided around the request's effect so handlers,
 *  the error middleware and the access log all see the same value. */
export class RequestId extends Context.Service<RequestId, RequestIdValue>()(
  "worca-next/http/RequestId",
) {}

/** When the request entered the observability middleware (epoch millis), so
 *  every log event can carry the same duration without re-plumbing it. */
export class RequestStartedAt extends Context.Service<RequestStartedAt, number>()(
  "worca-next/http/RequestStartedAt",
) {}

/** Where a request id came from, for the 400 branch and for tests. */
export type RequestIdResolution =
  | { readonly kind: "accepted"; readonly id: RequestIdValue }
  | { readonly kind: "minted"; readonly id: RequestIdValue }
  | { readonly kind: "invalid"; readonly id: RequestIdValue }

/** Accept a well-formed incoming id EXACTLY as sent (no trimming — a padded id
 *  is malformed, so provenance stays unambiguous), mint one when the header is
 *  absent, and mint a fresh id (for tracing) while flagging the request when it
 *  is malformed. An explicitly empty header counts as malformed. */
export const resolveRequestId = (
  header: string | undefined,
  mint: () => string = () => crypto.randomUUID(),
): RequestIdResolution => {
  if (header === undefined) {
    return { kind: "minted", id: requestIdOf(mint()) }
  }

  return isValidRequestId(header)
    ? { kind: "accepted", id: requestIdOf(header) }
    : { kind: "invalid", id: requestIdOf(mint()) }
}
