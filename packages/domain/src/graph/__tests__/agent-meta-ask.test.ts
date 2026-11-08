import { describe, expect, it } from "vitest"
import { Schema } from "effect"
import { AgentMetaSchema, AskFormsSchema, FormDefSchema } from "@worca-next/contracts"
import { normalizeAgentMeta } from "../agent-meta.ts"
import { normalizeAskBlock } from "../agent-meta-ask.ts"

import { VALID_FORM as validForm } from "./agent-meta-ask-fixture.ts"

const formsOf = (entries: Record<string, unknown>) => ({ forms: entries })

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
    let nested: Record<string, unknown> = { x: 1 }

    for (let depth = 0; depth < 300; depth += 1) {
      nested = { nest: nested }
    }

    expect(normalizeAskBlock(formsOf({ pick: nested }))).toEqual({
      forms: {},
      dropped: [{ id: "*", reason: '"ask" is nested deeper than 256 levels' }],
    })
  })

  it("drops a block larger than the byte limit (non-Latin text counts 2 bytes)", () => {
    const oversized = formsOf({ pick: { title: "Ж".repeat(40000) } })

    expect(normalizeAskBlock(oversized)).toEqual({
      forms: {},
      dropped: [{ id: "*", reason: '"ask" is larger than 65536 bytes' }],
    })
  })

  it("caps SURVIVORS, not examined entries (invalid forms before the cap)", () => {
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

    expect(Object.keys(result.forms)).toEqual(["f0", "f1", "f2", "f3", "f4", "f5", "f6", "f7"])
    expect(result.dropped).toEqual([{ id: "f8", reason: "more than 8 forms" }])
  })
})

describe("normalizeAskBlock per-form gate", () => {
  it("keeps a shape-valid form verbatim", () => {
    expect(normalizeAskBlock(formsOf({ pick: validForm }))).toEqual({
      forms: { pick: validForm },
      dropped: [],
    })
  })

  it("keeps the valid forms in declaration order and drops the rest", () => {
    const result = normalizeAskBlock(formsOf({ bad: 42, pick: validForm }))

    expect(Object.keys(result.forms)).toEqual(["pick"])
    expect(result.dropped).toEqual([{ id: "bad", reason: "a form is an object" }])
  })

  it("reports the baseline shape reasons in baseline order (first three)", () => {
    const result = normalizeAskBlock(
      formsOf({
        bad: { version: 0, title: "", surface: "cli", data: "no", answer: 1, layout: [] },
      }),
    )

    expect(result.dropped).toEqual([
      {
        id: "bad",
        reason:
          'version: "version" is a positive integer; title: "title" is 1–120 characters; surface: "surface" is "any" or "web"',
      },
    ])
  })

  it("reports the remaining shape reasons individually", () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ ...validForm, data: "no" }, 'data: "data" is an object schema'],
      [{ ...validForm, answer: [] }, 'answer: "answer" is an object schema'],
      [{ ...validForm, layout: [] }, 'layout: "layout" is a non-empty list'],
      [{ ...validForm, example: "no" }, 'example: a form ships an "example" of its data'],
    ]

    for (const [form, reason] of cases) {
      expect(normalizeAskBlock(formsOf({ bad: form })).dropped).toEqual([{ id: "bad", reason }])
    }
  })

  it("rejects a form id outside the kebab-case grammar", () => {
    expect(normalizeAskBlock(formsOf({ BAD: validForm })).dropped).toEqual([
      {
        id: "BAD",
        reason: 'form id "BAD" must match /^[a-z][a-z0-9-]{0,47}$/',
      },
    ])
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
    expect(() => decode({ ...validForm, title: "" })).toThrow()
    expect(() => decode({ ...validForm, surface: "cli" })).toThrow()
    expect(() => decode({ ...validForm, data: "no" })).toThrow()
    expect(() => decode({ ...validForm, answer: [] })).toThrow()
    expect(() => decode({ ...validForm, example: "no" })).toThrow()
    expect(() => decode({ ...validForm, layout: [] })).toThrow()
  })
})

describe("normalizeAgentMeta ask integration", () => {
  const meta = (patch: Record<string, unknown> = {}) => ({
    metaVersion: 2,
    key: "planner",
    runnerType: "producer",
    inputs: [],
    outputs: [{ id: "plan", type: "md", filename: "{base}-plan.md" }],
    ...patch,
  })

  it("carries the surviving forms and warns about dropped ones", () => {
    const {
      meta: result,
      warnings,
      errors,
    } = normalizeAgentMeta(meta({ ask: { forms: { pick: validForm, bad: 42 } } }))

    expect(errors).toEqual([])
    expect(result?.ask).toEqual({ forms: { pick: validForm } })
    expect(warnings).toEqual(["[agent-registry] BAD_ASK_FORM: planner/bad: a form is an object"])
  })

  it("preserves unknown keys of the ask block itself", () => {
    const { meta: result, warnings } = normalizeAgentMeta(
      meta({ ask: { forms: { pick: validForm }, futureFlag: true } }),
    )

    expect(warnings).toEqual([])
    expect(result?.ask).toEqual({ futureFlag: true, forms: { pick: validForm } })

    const encoded = Schema.encodeUnknownSync(AgentMetaSchema)(result)

    expect(Schema.decodeSync(AgentMetaSchema)(encoded)).toEqual(result)
  })

  it("omits ask when every form is dropped and the block has no extras", () => {
    const { meta: result, warnings } = normalizeAgentMeta(meta({ ask: { forms: { bad: 42 } } }))

    expect(Object.hasOwn(result ?? {}, "ask")).toBe(false)
    expect(warnings).toHaveLength(1)
  })

  it("drops the block wholesale (extras included) when forms is missing", () => {
    const { meta: result, warnings } = normalizeAgentMeta(meta({ ask: { futureFlag: true } }))

    expect(Object.hasOwn(result ?? {}, "ask")).toBe(false)
    expect(warnings).toEqual([
      '[agent-registry] BAD_ASK_FORM: planner/*: "ask" is { forms: { <id>: <form> } }',
    ])
  })

  it("never throws on a block JSON cannot serialize", () => {
    const big = { forms: {}, big: 1n }

    expect(() => normalizeAskBlock(big)).not.toThrow()
    expect(normalizeAskBlock(big).dropped).toEqual([
      { id: "*", reason: '"ask" is not JSON-serializable' },
    ])
  })

  it("preserves a __proto__ ask-block key as data (no prototype pollution)", () => {
    const ownProto: Record<string, unknown> = Object.fromEntries([["__proto__", { kept: true }]])
    const { meta: result } = normalizeAgentMeta(meta({ ask: { ...ownProto, forms: {} } }))
    const asked = result?.ask

    expect(Object.hasOwn(asked ?? {}, "__proto__")).toBe(true)
    expect(Object.getPrototypeOf(asked ?? {})).toBe(Object.prototype)
    expect(asked?.["__proto__"]).toEqual({ kept: true })
  })

  it("keeps ask-block extras when every form is dropped", () => {
    const { meta: result, warnings } = normalizeAgentMeta(
      meta({ ask: { forms: { bad: 42 }, futureFlag: true } }),
    )

    expect(result?.ask).toEqual({ futureFlag: true, forms: {} })
    expect(warnings).toHaveLength(1)
  })

  it("reports a broken ask block once with the wildcard id", () => {
    const { meta: result, warnings } = normalizeAgentMeta(meta({ ask: "nope" }))

    expect(Object.hasOwn(result ?? {}, "ask")).toBe(false)
    expect(warnings).toEqual([
      '[agent-registry] BAD_ASK_FORM: planner/*: "ask" is { forms: { <id>: <form> } }',
    ])
  })
})
