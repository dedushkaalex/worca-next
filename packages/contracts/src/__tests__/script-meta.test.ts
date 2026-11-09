import { describe, expect, it } from "vitest"
import { Option, Schema } from "effect"
import { ScriptMetaSchema } from "../script-meta.ts"

/** A complete normalized script meta (the shape `normalizeScriptMeta` derives). */
const normalized = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  metaVersion: 2,
  key: "report",
  displayName: "report",
  description: "",
  color: "amber",
  icon: "",
  domain: "general",
  order: 999,
  runtime: "node",
  file: "run.mjs",
  command: null,
  timeoutMs: 600000,
  params: [],
  portSummary: "",
  inputs: [],
  outputs: [],
  ...overrides,
})

const decodeType = Schema.decodeUnknownSync(ScriptMetaSchema)
const decodeOption = Schema.decodeUnknownOption(ScriptMetaSchema)

const decode = (overrides: Record<string, unknown> = {}): unknown =>
  decodeType(normalized(overrides))

const decodeFailure = (overrides: Record<string, unknown>): string => {
  try {
    decode(overrides)

    return ""
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

describe("ScriptMetaSchema (normalized sidecar contract)", () => {
  it("decodes the normalized meta and keeps unknown keys", () => {
    const decoded = decode({ futureField: { keep: true } })

    expect(decoded).toMatchObject({ key: "report", runtime: "node" })
    expect(decoded).toHaveProperty("futureField", { keep: true })
  })

  it("accepts a partial per-platform map and the config-ports variant", () => {
    const perPlatform = decode({ file: { default: "run.mjs", win32: "run.cmd" } })
    expect(perPlatform).toMatchObject({ file: { default: "run.mjs", win32: "run.cmd" } })

    const forwardCompatible = decode({
      file: { default: "run.mjs", plan9: "run.pl" },
    })
    expect(forwardCompatible).toMatchObject({ file: { plan9: "run.pl" } })

    const config = decode({ ports: "config", defaultPorts: { inputs: [], outputs: [] } })
    expect(config).toMatchObject({ ports: "config", defaultPorts: { inputs: [], outputs: [] } })
  })

  it("accepts a param id that ports reserve (`await` is port-only)", () => {
    const decoded = decode({ params: [{ id: "await", type: "string" }] })

    expect(decoded).toMatchObject({ params: [{ id: "await", type: "string" }] })
  })

  it("keeps unknown keys inside nested ports, params and exit codes", () => {
    const decoded = decode({
      params: [{ id: "count", type: "number", futureParam: true }],
      exitCodes: { clean: [0], blocking: [1], futureCodes: true },
      outputs: [{ id: "report", type: "md", filename: "r.md", futurePort: true }],
    })

    expect(decoded).toMatchObject({
      params: [{ id: "count", futureParam: true }],
      exitCodes: { clean: [0], futureCodes: true },
      outputs: [{ id: "report", futurePort: true }],
    })
  })

  it("enforces the port/param limits, uniqueness and reserved ids", () => {
    const duplicateInputs = decodeOption(
      normalized({
        inputs: [
          { id: "a", type: "md" },
          { id: "a", type: "md" },
        ],
      }),
    )
    expect(Option.isNone(duplicateInputs)).toBe(true)

    const tooManyInputs = Array.from({ length: 9 }, (_, index) => ({
      id: `p${index}`,
      type: "md",
    }))
    const manyInputs = decodeOption(normalized({ inputs: tooManyInputs }))
    expect(Option.isNone(manyInputs)).toBe(true)

    const tooManyParams = Array.from({ length: 17 }, (_, index) => ({
      id: `p${index}`,
      type: "string",
    }))
    const manyParams = decodeOption(normalized({ params: tooManyParams }))
    expect(Option.isNone(manyParams)).toBe(true)

    const duplicateParams = decodeOption(
      normalized({
        params: [
          { id: "a", type: "string" },
          { id: "a", type: "string" },
        ],
      }),
    )
    expect(Option.isNone(duplicateParams)).toBe(true)

    const reservedOutput = decodeOption(
      normalized({ outputs: [{ id: "await", type: "md", filename: "a.md" }] }),
    )
    expect(Option.isNone(reservedOutput)).toBe(true)

    const voidStore = decodeOption(
      normalized({ outputs: [{ id: "v", type: "void", store: "run" }] }),
    )
    expect(Option.isNone(voidStore)).toBe(true)

    const shortTimeout = decodeOption(normalized({ timeoutMs: 0 }))
    expect(Option.isNone(shortTimeout)).toBe(true)

    const longTimeout = decodeOption(normalized({ timeoutMs: 90000000 }))
    expect(Option.isNone(longTimeout)).toBe(true)

    const badExtraKind = decodeOption(
      normalized({
        outputs: [
          { id: "o", type: "md", filename: "o.md", extraFiles: [{ kind: "Bad", glob: "d/*" }] },
        ],
      }),
    )
    expect(Option.isNone(badExtraKind)).toBe(true)

    const badExtraGlob = decodeOption(
      normalized({
        outputs: [
          {
            id: "o",
            type: "md",
            filename: "o.md",
            extraFiles: [{ kind: "image", glob: "d/../x" }],
          },
        ],
      }),
    )
    expect(Option.isNone(badExtraGlob)).toBe(true)

    const tooManyExtraFiles = Array.from({ length: 9 }, (_, index) => ({
      kind: "image",
      glob: `d/${index}*.png`,
    }))
    const manyExtraFiles = decodeOption(
      normalized({
        outputs: [{ id: "o", type: "md", filename: "o.md", extraFiles: tooManyExtraFiles }],
      }),
    )
    expect(Option.isNone(manyExtraFiles)).toBe(true)
  })

  it("rejects values the normalizer would never materialize", () => {
    const runtime = decodeOption(normalized({ runtime: "ruby" }))
    expect(Option.isNone(runtime)).toBe(true)
    // Loose on Effect's formatting, strict on the field path being reported.
    expect(decodeFailure({ runtime: "ruby" })).toMatch(/runtime/u)

    const color = decodeOption(normalized({ color: "cyan" }))
    expect(Option.isNone(color)).toBe(true)

    const exitCodes = decodeOption(normalized({ exitCodes: { clean: [-1], blocking: [1] } }))
    expect(Option.isNone(exitCodes)).toBe(true)

    const voidFilename = decodeOption(
      normalized({ outputs: [{ id: "v", type: "void", filename: "v.md" }] }),
    )
    expect(Option.isNone(voidFilename)).toBe(true)

    const voidExtraFiles = decodeOption(
      normalized({
        outputs: [{ id: "v", type: "void", extraFiles: [{ kind: "x", glob: "d/*" }] }],
      }),
    )
    expect(Option.isNone(voidExtraFiles)).toBe(true)
  })
})
