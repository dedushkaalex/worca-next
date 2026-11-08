import { describe, expect, it } from "@effect/vitest"
import { engineSelectionFor } from "../selection.ts"

describe("engine selection (D5)", () => {
  it("honours the mock flag with the deterministic mock", () => {
    expect(engineSelectionFor(true)).toBe("mock")
  })

  it("refuses a real engine until T5.2 instead of silently mocking or ignoring", () => {
    const withoutFlag: { readonly mock?: boolean } = {}

    expect(engineSelectionFor(false)).toBe("unsupported")
    expect(engineSelectionFor(withoutFlag.mock)).toBe("unsupported")
  })
})
