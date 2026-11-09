import { describe, expect, it } from "@effect/vitest"
import { engineSelectionFor } from "../selection.ts"

describe("engine selection (D5)", () => {
  it("honours the mock flag with the deterministic mock", () => {
    expect(engineSelectionFor(true)).toBe("mock")
  })

  it("selects the real OMP adapter for every non-mock run", () => {
    const withoutFlag: { readonly mock?: boolean } = {}

    expect(engineSelectionFor(false)).toBe("omp")
    expect(engineSelectionFor(withoutFlag.mock)).toBe("omp")
  })
})
