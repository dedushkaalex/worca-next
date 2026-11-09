import { Schema } from "effect"

/** HTTP statuses covered by the unified API error envelope. */
export const API_ERROR_STATUS = Object.freeze({
  badRequest: 400,
  forbidden: 403,
  notFound: 404,
  conflict: 409,
  unprocessable: 422,
  internal: 500,
} as const)
export type ApiErrorStatus = (typeof API_ERROR_STATUS)[keyof typeof API_ERROR_STATUS]

/** Stable machine-readable codes for the unified API error envelope. */
export const API_ERROR_CODES = Object.freeze({
  badRequest: "BAD_REQUEST",
  forbidden: "FORBIDDEN",
  notFound: "NOT_FOUND",
  conflict: "CONFLICT",
  unprocessable: "UNPROCESSABLE",
  internal: "INTERNAL",
} as const)
export type ApiErrorCode = (typeof API_ERROR_CODES)[keyof typeof API_ERROR_CODES]

/** The one code→status pairing. A lookup (not a switch) so a new code must
 *  extend this record and handlers cannot silently re-derive a status. */
export const API_ERROR_STATUS_BY_CODE: Readonly<Record<ApiErrorCode, ApiErrorStatus>> =
  Object.freeze({
    [API_ERROR_CODES.badRequest]: API_ERROR_STATUS.badRequest,
    [API_ERROR_CODES.forbidden]: API_ERROR_STATUS.forbidden,
    [API_ERROR_CODES.notFound]: API_ERROR_STATUS.notFound,
    [API_ERROR_CODES.conflict]: API_ERROR_STATUS.conflict,
    [API_ERROR_CODES.unprocessable]: API_ERROR_STATUS.unprocessable,
    [API_ERROR_CODES.internal]: API_ERROR_STATUS.internal,
  })

const API_ERROR_CODE_VALUES = Object.freeze(Object.values(API_ERROR_CODES))

/** The one error body every 400/403/404/409/422/500 response carries
 *  (`{ error, message?, code? }`, per docs/modernization/CONTRACTS.md).
 *
 *  - `error` — a short human sentence for the failure;
 *  - `message` — optional detail (a field name, the offending id, …);
 *  - `code` — the stable machine code, one of {@link API_ERROR_CODES}.
 *
 *  A 500 body carries no internal text: `{ error: "internal error", code: "INTERNAL" }`. */
export const ApiErrorEnvelope = Schema.Struct({
  error: Schema.String,
  message: Schema.optional(Schema.String),
  code: Schema.optional(Schema.Literals(API_ERROR_CODE_VALUES)),
})
export type ApiErrorBody = typeof ApiErrorEnvelope.Type

/** A body produced by {@link apiError}: the code is always present. Typed
 *  endpoint error schemas (404/409/422) require it, so producers are typed
 *  against this narrower alias instead of the wire's optional field. */
export type ApiErrorBodyWithCode = ApiErrorBody & { readonly code: ApiErrorCode }

/** The one envelope value builder — every producer builds its body here. */
export const apiError = (
  code: ApiErrorCode,
  error: string,
  message?: string,
): ApiErrorBodyWithCode => (message === undefined ? { error, code } : { error, code, message })
