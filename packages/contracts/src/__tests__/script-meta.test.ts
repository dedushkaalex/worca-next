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
