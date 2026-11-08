import { describe, expect, it } from "vitest"
import { Schema } from "effect"
import {
  ASK_BLOCK_LIMITS,
  AgentMetaSchema,
  AskFormsSchema,
  FormDefSchema,
} from "@worca-next/contracts"
import { normalizeAgentMeta } from "../agent-meta.ts"
import { normalizeAskBlock } from "../agent-meta-ask.ts"
import { VALID_FORM as validForm, nestTo } from "./agent-meta-ask-fixture.ts"

const formsOf = (entries: Record<string, unknown>) => ({ forms: entries })
const meta = (patch: Record<string, unknown> = {}) => ({
  metaVersion: 2,
  key: "planner",
  runnerType: "producer",
  inputs: [],
  outputs: [{ id: "plan", type: "md", filename: "{base}-plan.md" }],
  ...patch,
})
const nineForms = Object.fromEntries(
  Array.from({ length: 9 }, (_, index) => [`f${index}`, validForm]),
)
describe("normalizeAskBlock block limits", () => {
  it("returns no forms for an absent or null block", () => {
    expect(normalizeAskBlock()).toEqual({ forms: {}, dropped: [] })
    expect(normalizeAskBlock(null)).toEqual({ forms: {}, dropped: [] })
  })

  it("drops the whole block when it is not { forms: { <id>: <form> } }", () => {
    const reason = '"ask" is { forms: { <id>: <form> } }'

    for (const raw of ["nope", [], {}, { forms: "nope" }, { nope: 1 }]) {
      expect(normalizeAskBlock(raw)).toEqual({ forms: {}, dropped: [{ id: "*", reason }] })
    }
  })

  it("drops a block nested deeper than the contract depth limit", () => {
    const deepBlock = formsOf({ pick: nestTo(ASK_BLOCK_LIMITS.maxJsonDepth + 1) })

    expect(normalizeAskBlock(deepBlock)).toEqual({
      forms: {},
      dropped: [{ id: "*", reason: '"ask" is nested deeper than 256 levels' }],
    })
  })

  it("accepts exactly at the depth and byte boundaries and rejects one past", () => {
    const base = JSON.stringify({ forms: {}, pad: "" }).length
    const atBytes = { forms: {}, pad: "x".repeat(65536 - base) }
    const pastBytes = { forms: {}, pad: "x".repeat(65537 - base) }

    expect(normalizeAskBlock(atBytes).dropped).toEqual([])
    expect(normalizeAskBlock(pastBytes).dropped).toEqual([
      { id: "*", reason: '"ask" is larger than 65536 bytes' },
    ])
    // The `{ forms: { pick: ... } }` wrapper adds three levels above the chain.
    const atDepth = formsOf({ pick: nestTo(ASK_BLOCK_LIMITS.maxJsonDepth - 3) })
    const pastDepth = formsOf({ pick: nestTo(ASK_BLOCK_LIMITS.maxJsonDepth - 2) })

    expect(normalizeAskBlock(atDepth).dropped.some((entry) => entry.id === "*")).toBe(false)
    expect(normalizeAskBlock(pastDepth).dropped).toEqual([
      { id: "*", reason: '"ask" is nested deeper than 256 levels' },
    ])
  })

  it("drops a block larger than the byte limit (non-Latin text counts 2 bytes)", () => {
    const hugeBlock = formsOf({ pick: { title: "Ж".repeat(40000) } })

    expect(normalizeAskBlock(hugeBlock)).toEqual({
      forms: {},
      dropped: [{ id: "*", reason: '"ask" is larger than 65536 bytes' }],
    })
  })

  it("never throws when a block getter throws while measuring limits", () => {
    const throwing = {
      forms: {},
      get boom(): unknown {
        throw new Error("boom")
      },
    }

    expect(normalizeAskBlock(throwing).dropped).toEqual([
      { id: "*", reason: '"ask" is not JSON-serializable' },
    ])
  })

  it("never throws on a block JSON cannot serialize", () => {
    expect(() => normalizeAskBlock({ forms: {}, big: 1n })).not.toThrow()
    expect(normalizeAskBlock({ forms: {}, big: 1n }).dropped).toEqual([
      { id: "*", reason: '"ask" is not JSON-serializable' },
    ])
  })

  it("never throws when the forms getter throws", () => {
    const throwing = {
      get forms(): unknown {
        throw new Error("boom")
      },
    }

    expect(normalizeAskBlock(throwing).dropped).toEqual([
      { id: "*", reason: '"ask" is not JSON-serializable' },
    ])
    expect(() => normalizeAgentMeta(meta({ ask: throwing }))).not.toThrow()
  })

  it("caps SURVIVORS, not examined entries", () => {
    const entries: Record<string, unknown> = { bad0: 42, bad1: 42, bad2: 42 }

    for (let index = 0; index < 9; index += 1) {
      entries[`f${index}`] = validForm
    }

    const result = normalizeAskBlock(formsOf(entries))

    expect(Object.keys(result.forms)).toEqual(["f0", "f1", "f2", "f3", "f4", "f5", "f6", "f7"])
    expect(result.dropped.map((entry) => entry.id)).toEqual(["bad0", "bad1", "bad2", "f8"])
    expect(result.dropped.at(-1)?.reason).toBe("more than 8 forms")
  })

  it("caps the surviving forms and drops the rest with the too-many reason", () => {
    const result = normalizeAskBlock(formsOf(nineForms))

    expect(Object.keys(result.forms)).toHaveLength(8)
    expect(result.dropped).toEqual([{ id: "f8", reason: "more than 8 forms" }])
  })
})

describe("normalizeAskBlock per-form gate", () => {
  it("keeps a shape-valid form verbatim (raw key order, no decode rewrite)", () => {
    const nonCanonical = {
      example: { name: "x" },
      layout: [{ label: "Name", field: "name", widget: "text" }],
      answer: { properties: { name: { default: "x", type: "string" } }, type: "object" },
      data: { properties: { name: { type: "string" } }, type: "object" },
      title: "Pick a name",
      version: 1,
    }

    const kept = normalizeAskBlock(formsOf({ pick: nonCanonical })).forms

    expect(kept).toEqual({ pick: nonCanonical })
    expect(JSON.stringify(kept.pick)).toBe(JSON.stringify(nonCanonical))
  })

  it("keeps the valid forms in declaration order and drops the rest", () => {
    const result = normalizeAskBlock(formsOf({ bad: 42, pick: validForm }))

    expect(Object.keys(result.forms)).toEqual(["pick"])
    expect(result.dropped).toEqual([{ id: "bad", reason: "a form is an object" }])
  })

  it("reports the baseline shape reasons in baseline order (first three)", () => {
    expect(
      normalizeAskBlock(
        formsOf({
          bad: { version: 0, title: "", surface: "cli", data: "no", answer: 1, layout: [] },
        }),
      ).dropped,
    ).toEqual([
      {
        id: "bad",
        reason:
          'version: "version" is a positive integer; title: "title" is 1–120 characters; surface: "surface" is "any" or "web"',
      },
    ])
  })

  it("reports the remaining shape reasons individually", () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ ...validForm, version: 1.5 }, 'version: "version" is a positive integer'],
      [{ ...validForm, data: "no" }, 'data: "data" is an object schema'],
      [{ ...validForm, answer: [] }, 'answer: "answer" is an object schema'],
      [{ ...validForm, layout: [] }, 'layout: "layout" is a non-empty list'],
      [{ ...validForm, example: "no" }, 'example: a form ships an "example" of its data'],
      [
        Object.fromEntries(Object.entries(validForm).filter(([key]) => key !== "example")),
        'example: a form ships an "example" of its data',
      ],
    ]

    for (const [form, reason] of cases) {
      expect(normalizeAskBlock(formsOf({ bad: form })).dropped).toEqual([{ id: "bad", reason }])
    }
  })

  it("rejects a form id outside the kebab-case grammar", () => {
    expect(normalizeAskBlock(formsOf({ BAD: validForm })).dropped).toEqual([
      { id: "BAD", reason: 'form id "BAD" must match /^[a-z][a-z0-9-]{0,47}$/' },
    ])
  })

  it("keeps a shape-valid form the baseline layout walk would reject (known divergence)", () => {
    const layoutBroken = { ...validForm, layout: [{ widget: "nope" }] }

    expect(normalizeAskBlock(formsOf({ pick: layoutBroken })).forms).toEqual({ pick: layoutBroken })
  })

  it("keeps a huge integer version the way the baseline raw gate does", () => {
    const hugeVersion = { ...validForm, version: 1e21 }

    expect(normalizeAskBlock(formsOf({ pick: hugeVersion })).forms).toEqual({ pick: hugeVersion })
  })

  it("defends against a lite/schema disagreement (defensive path)", () => {
    const validLayout = [{ widget: "text", field: "name", label: "Name" }]
    // A getter that is valid for the first N reads and broken after: some N
    // makes the lite gate pass and the schema guard reject, which must drop the
    // form generically instead of throwing or keeping a malformed def.
    const reasons = Array.from({ length: 12 }, (_, threshold) => {
      let layoutReads = 0
      const tricky = Object.defineProperty({ ...validForm }, "layout", {
        enumerable: true,
        get() {
          layoutReads += 1

          return layoutReads <= threshold ? validLayout : "not-a-list"
        },
      })

      return normalizeAskBlock(formsOf({ tricky })).dropped.at(0)?.reason
    })

    expect(reasons).toContain("not a valid form definition")
  })
})

describe("normalizeAgentMeta ask integration", () => {
  it("carries the surviving forms, warns about drops and returns them structured", () => {
    const result = normalizeAgentMeta(meta({ ask: { forms: { pick: validForm, bad: 42 } } }))

    expect(result.errors).toEqual([])
    expect(result.meta?.ask).toEqual({ forms: { pick: validForm } })
    expect(result.warnings).toEqual([
      "[agent-registry] BAD_ASK_FORM: planner/bad: a form is an object",
    ])
    expect(result.droppedForms).toEqual([{ id: "bad", reason: "a form is an object" }])
  })

  it("preserves unknown ask-block keys alongside a surviving form", () => {
    const result = normalizeAgentMeta(
      meta({ ask: { forms: { pick: validForm }, futureFlag: true } }),
    )

    expect(result.meta?.ask).toEqual({ futureFlag: true, forms: { pick: validForm } })

    const encoded = Schema.encodeUnknownSync(AgentMetaSchema)(result.meta)

    expect(Schema.decodeSync(AgentMetaSchema)(encoded)).toEqual(result.meta)
  })

  it("preserves a __proto__ ask-block key as data (no prototype pollution)", () => {
    const ownProto: Record<string, unknown> = Object.fromEntries([["__proto__", { kept: true }]])
    const { meta: result } = normalizeAgentMeta(
      meta({ ask: { ...ownProto, forms: { pick: validForm } } }),
    )
    const asked = result?.ask

    expect(Object.hasOwn(asked ?? {}, "__proto__")).toBe(true)
    expect(Object.getPrototypeOf(asked ?? {})).toBe(Object.prototype)
    expect(asked?.["__proto__"]).toEqual({ kept: true })
  })

  it("omits ask when every form is dropped and drops the extras with it", () => {
    const { meta: result, warnings } = normalizeAgentMeta(
      meta({ ask: { forms: { bad: 42 }, futureFlag: true } }),
    )

    expect(Object.hasOwn(result ?? {}, "ask")).toBe(false)
    expect(warnings).toHaveLength(1)
  })

  it("drops extras on a depth- or byte-rejected block (limits win)", () => {
    const deep = normalizeAgentMeta(
      meta({ ask: { forms: { pick: nestTo(300) }, futureFlag: true } }),
    )
    const bytes = normalizeAgentMeta(
      meta({ ask: { forms: { pick: { title: "Ж".repeat(40000) } }, futureFlag: true } }),
    )

    expect(Object.hasOwn(deep.meta ?? {}, "ask")).toBe(false)
    expect(Object.hasOwn(bytes.meta ?? {}, "ask")).toBe(false)
    expect(deep.droppedForms).toEqual([
      { id: "*", reason: '"ask" is nested deeper than 256 levels' },
    ])
  })

  it("reports a broken ask block once with the wildcard id", () => {
    const { meta: result, warnings } = normalizeAgentMeta(meta({ ask: "nope" }))

    expect(Object.hasOwn(result ?? {}, "ask")).toBe(false)
    expect(warnings).toEqual([
      '[agent-registry] BAD_ASK_FORM: planner/*: "ask" is { forms: { <id>: <form> } }',
    ])
  })

  it("keeps ask warnings alongside core meta errors", () => {
    const result = normalizeAgentMeta(meta({ key: "BAD KEY", ask: { forms: { bad: 42 } } }))

    expect(result.errors).toContain('key "BAD KEY" is not a valid agent key')
    expect(result.warnings).toEqual([
      "[agent-registry] BAD_ASK_FORM: BAD KEY/bad: a form is an object",
    ])
    expect(result.droppedForms).toEqual([{ id: "bad", reason: "a form is an object" }])
  })

  it("omits ask for an empty forms block", () => {
    const { meta: result } = normalizeAgentMeta(meta({ ask: { forms: {} } }))

    expect(Object.hasOwn(result ?? {}, "ask")).toBe(false)
  })

  it("warns with the <unkeyed> prefix for an unkeyed agent", () => {
    const { warnings } = normalizeAgentMeta({
      ...meta(),
      key: "",
      ask: { forms: { bad: 42 } },
    })

    expect(warnings).toEqual(["[agent-registry] BAD_ASK_FORM: <unkeyed>/bad: a form is an object"])
  })
})

describe("ask block contract", () => {
  it("round-trips a form through FormDefSchema and keeps unknown keys", () => {
    const withExtras = {
      ...validForm,
      futureTopLevel: { kept: true },
      data: { ...validForm.data, futureSchemaKey: 1 },
      answer: { ...validForm.answer, anotherSchemaKey: "x" },
    }
    const decoded = Schema.decodeUnknownSync(FormDefSchema)(withExtras)
    const encoded = Schema.encodeSync(FormDefSchema)(decoded)

    expect(decoded).toEqual(withExtras)
    expect(Schema.decodeSync(FormDefSchema)(encoded)).toEqual(withExtras)
    expect(Schema.decodeUnknownSync(AskFormsSchema)(formsOf({ pick: withExtras }))).toEqual(
      formsOf({ pick: withExtras }),
    )
  })

  it("rejects the forms the shape gate refuses", () => {
    const decode = Schema.decodeUnknownSync(FormDefSchema)

    expect(() => decode({ ...validForm, version: 0 })).toThrow()
    expect(() => decode({ ...validForm, version: 1.5 })).toThrow()
    expect(decode({ ...validForm, version: 1e21 })).toMatchObject({ version: 1e21 })
    expect(() => decode({ ...validForm, title: "" })).toThrow()
    expect(() => decode({ ...validForm, surface: "cli" })).toThrow()
    expect(() => decode({ ...validForm, data: "no" })).toThrow()
    expect(() => decode({ ...validForm, answer: [] })).toThrow()
    expect(() => decode({ ...validForm, example: "no" })).toThrow()
    expect(() => decode({ ...validForm, layout: [] })).toThrow()
  })
})
