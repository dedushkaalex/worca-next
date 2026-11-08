import { describe, expect, it } from "vitest"
import { Schema } from "effect"
import { API_ERROR_CODES, API_ERROR_STATUS, ApiErrorEnvelope, apiError } from "../errors.ts"

const decode = Schema.decodeUnknownSync(ApiErrorEnvelope)
const encode = Schema.encodeSync(ApiErrorEnvelope)

describe("ApiErrorEnvelope", () => {
  it("decodes the minimal and the full body", () => {
    expect(decode({ error: "not found" })).toEqual({ error: "not found" })
    expect(
      decode({ error: "not found", message: "run 'r1' not found", code: "NOT_FOUND" }),
    ).toEqual({ error: "not found", message: "run 'r1' not found", code: "NOT_FOUND" })
  })

  it("rejects a missing or non-string error text", () => {
    expect(() => decode({})).toThrow()
    expect(() => decode({ error: 42 })).toThrow()
  })

  it("rejects a non-string message", () => {
    expect(() => decode({ error: "x", message: 42 })).toThrow()
  })

  it("restricts code to the API_ERROR_CODES vocabulary", () => {
    expect(() => decode({ error: "x", code: "NOPE" })).toThrow()
    expect(() => decode({ error: "x", code: 404 })).toThrow()
  })

  it("encodes to the wire body and omits absent optional fields", () => {
    expect(encode({ error: "not found" })).toEqual({ error: "not found" })
    expect(encode({ error: "not found", code: "NOT_FOUND" })).toEqual({
      error: "not found",
      code: "NOT_FOUND",
    })
  })
})

describe("apiError", () => {
  it("builds the one envelope value with and without a detail", () => {
    expect(apiError(API_ERROR_CODES.notFound, "not found")).toEqual({
      error: "not found",
      code: "NOT_FOUND",
    })
    expect(apiError(API_ERROR_CODES.internal, "internal error")).toEqual({
      error: "internal error",
      code: "INTERNAL",
    })
    expect(
      apiError(API_ERROR_CODES.badRequest, "invalid request", "payload did not decode"),
    ).toEqual({
      error: "invalid request",
      message: "payload did not decode",
      code: "BAD_REQUEST",
    })
  })
})

describe("API error vocabulary", () => {
  it("covers the four documented statuses plus unexpected failures", () => {
    expect(API_ERROR_STATUS).toEqual({
      badRequest: 400,
      forbidden: 403,
      notFound: 404,
      conflict: 409,
      unprocessable: 422,
      internal: 500,
    })
  })

  it("pairs every status with a stable code", () => {
    expect(API_ERROR_CODES).toEqual({
      badRequest: "BAD_REQUEST",
      forbidden: "FORBIDDEN",
      notFound: "NOT_FOUND",
      conflict: "CONFLICT",
      unprocessable: "UNPROCESSABLE",
      internal: "INTERNAL",
    })
  })
})
