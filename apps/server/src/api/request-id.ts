import { INSTANCE_ID_PATTERN } from "@worca-next/contracts"
import { Context } from "effect"

/** The request-correlation header, accepted and echoed by the server. */
export const REQUEST_ID_HEADER = "x-request-id"

/** Request ids share the instance-id grammar: URL-safe, 8–128 chars. */
export const isValidRequestId = (value: string): boolean => INSTANCE_ID_PATTERN.test(value)

/** Per-request correlation id, provided around the request's effect so handlers,
 *  the error middleware and the access log all see the same value. */
export class RequestId extends Context.Service<RequestId, string>()("worca-next/http/RequestId") {}

/** Where a request id came from, for the 400 branch and for tests. */
export type RequestIdResolution =
  | { readonly kind: "accepted"; readonly id: string }
  | { readonly kind: "minted"; readonly id: string }
  | { readonly kind: "invalid"; readonly id: string }

/** Accept a well-formed incoming id EXACTLY as sent (no trimming — a padded id
 *  is malformed, so provenance stays unambiguous), mint one when the header is
 *  absent, and mint a fresh id (for tracing) while flagging the request when it
 *  is malformed. An explicitly empty header counts as malformed. */
export const resolveRequestId = (
  header: string | undefined,
  mint: () => string = () => crypto.randomUUID(),
): RequestIdResolution => {
  if (header === undefined) {
    return { kind: "minted", id: mint() }
  }

  return isValidRequestId(header)
    ? { kind: "accepted", id: header }
    : { kind: "invalid", id: mint() }
}
