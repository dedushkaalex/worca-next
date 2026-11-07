import { describe, expect, it } from "vitest"
import { Schema } from "effect"
import { API_ERROR_CODES, API_ERROR_STATUS, ApiErrorEnvelope } from "../errors.ts"

const decode = Schema.decodeUnknownSync(ApiErrorEnvelope)
const encode = Schema.encodeSync(ApiErrorEnvelope)

describe("ApiErrorEnvelope", () => {
  it("decodes the minimal body", () => {
    expect(decode({ error: "not found" })).toEqual({ error: "not found" })
  })

  it("decodes the full body", () => {
    expect(
      decode({ error: "run not found", message: "run 'r1' does not exist", code: "NOT_FOUND" }),
    ).toEqual({
      error: "run not found",
      message: "run 'r1' does not exist",
      code: "NOT_FOUND",
    })
  })

  it("rejects a missing or non-string error text", () => {
    expect(() => decode({})).toThrow()
    expect(() => decode({ error: 42 })).toThrow()
  })

  it("rejects non-string message and code", () => {
    expect(() => decode({ error: "x", message: 42 })).toThrow()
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

describe("API error vocabulary", () => {
  it("covers the four documented statuses", () => {
    expect(API_ERROR_STATUS).toEqual({
      badRequest: 400,
      forbidden: 403,
      notFound: 404,
      conflict: 409,
    })
  })

  it("pairs every status with a stable code", () => {
    expect(API_ERROR_CODES).toEqual({
      badRequest: "BAD_REQUEST",
      forbidden: "FORBIDDEN",
      notFound: "NOT_FOUND",
      conflict: "CONFLICT",
    })
  })
})
