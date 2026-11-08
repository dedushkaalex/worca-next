import { CreateRunInputSchema } from "@worca-next/contracts"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { parseTogglesInput } from "../toggles"

const decodeCreateInput = Schema.decodeUnknownSync(Schema.toCodecJson(CreateRunInputSchema))

describe("create-run contract surface", () => {
  it("accepts the mock flag the form sends", () => {
    expect(decodeCreateInput({ prompt: "Do it", mock: true })).toStrictEqual({
      prompt: "Do it",
      mock: true,
    })
  })

  it("parses the create error toggle", () => {
    expect(parseTogglesInput({ createErrorCode: "INTERNAL" })).toStrictEqual({
      createErrorCode: "INTERNAL",
    })
    expect(parseTogglesInput({ createErrorCode: null })).toStrictEqual({ createErrorCode: null })
  })
})
