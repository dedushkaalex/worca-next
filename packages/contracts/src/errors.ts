import { Schema } from "effect"

/** HTTP statuses covered by the unified API error envelope. */
export const API_ERROR_STATUS = Object.freeze({
  badRequest: 400,
  forbidden: 403,
  notFound: 404,
  conflict: 409,
} as const)

/** Stable machine-readable codes for the unified API error envelope. */
export const API_ERROR_CODES = Object.freeze({
  badRequest: "BAD_REQUEST",
  forbidden: "FORBIDDEN",
  notFound: "NOT_FOUND",
  conflict: "CONFLICT",
} as const)

/** The one error body every 400/403/404/409 response carries
 *  (`{ error, message?, code? }`, per docs/modernization/CONTRACTS.md). */
export const ApiErrorEnvelope = Schema.Struct({
  error: Schema.String,
  message: Schema.optional(Schema.String),
  code: Schema.optional(Schema.String),
})
export type ApiErrorBody = typeof ApiErrorEnvelope.Type
