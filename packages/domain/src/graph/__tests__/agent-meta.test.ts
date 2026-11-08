import { describe, expect, it } from "vitest"
import { Schema } from "effect"
import { AgentMetaSchema } from "@worca-next/contracts"
import { normalizeAgentMeta } from "../agent-meta.ts"

/** A minimal valid sidecar; each test patches the field it exercises. */
const meta = (patch: Record<string, unknown> = {}): Record<string, unknown> => ({
  metaVersion: 2,
  key: "planner",
  runnerType: "producer",
  inputs: [],
  outputs: [{ id: "plan", type: "md" }],
  ...patch,
})

const errorsOf = (patch: Record<string, unknown>): string[] =>
  normalizeAgentMeta(meta(patch)).errors

const full = meta({
  displayName: "Planner",
  description: "Plans the work",
  color: "blue",
  domain: "planning",
  order: 3,
  verdict: { filename: "{base}-verdict.json" },
  sideEffect: "memory",
  progressStage: "plan",
  placeable: false,
  inputs: [
    { id: "task", type: "md", required: true, as: "file" },
    { id: "context", type: "json", required: false, as: "answers" },
    { id: "back", type: "md", loop: true, required: false },
    { id: "fan", type: "json", expands: true },
  ],
  outputs: [
    { id: "plan", type: "md", when: "blocking", store: "run" },
    { id: "state", type: "json", store: "project" },
  ],
})

describe("normalizeAgentMeta", () => {
  it("normalizes a full core v2 sidecar", () => {
    const { meta: result, errors, warnings } = normalizeAgentMeta(full)

    expect(errors).toEqual([])
    expect(warnings).toEqual([])
    expect(result).toMatchObject({
      metaVersion: 2,
      key: "planner",
      displayName: "Planner",
      description: "Plans the work",
      color: "blue",
      domain: "planning",
      order: 3,
      runnerType: "producer",
      verdict: { filename: "{base}-verdict.json" },
      sideEffect: "memory",
      progressStage: "plan",
      placeable: false,
    })
    expect(result?.inputs).toEqual([
      { id: "task", type: "md", required: true, as: "file" },
      { id: "context", type: "json", required: false, as: "answers" },
      { id: "back", type: "md", required: false, loop: true, as: "file" },
      { id: "fan", type: "json", required: true, as: "file", expands: true },
    ])
    expect(result?.outputs).toEqual([
      { id: "plan", type: "md", when: "blocking", store: "run" },
      { id: "state", type: "json", when: "always", store: "project" },
    ])
  })

  it("applies the baseline defaults", () => {
    const { meta: result, errors } = normalizeAgentMeta(meta())

    expect(errors).toEqual([])
    expect(result).toMatchObject({
      displayName: "planner",
      description: "",
      color: "amber",
      domain: "general",
      order: 999,
      runnerType: "producer",
    })
    expect(result?.inputs).toEqual([])
    expect(result?.outputs).toEqual([{ id: "plan", type: "md", when: "always", store: "run" }])
  })

  it("keeps the baseline silent defaults for a bad color/domain", () => {
    const { meta: result, errors } = normalizeAgentMeta(meta({ color: "pink", domain: "Nope!" }))

    expect(errors).toEqual([])
    expect(result).toMatchObject({ color: "amber", domain: "general" })
  })

  it("rejects a non-object meta", () => {
    for (const raw of [null, undefined, "nope", []]) {
      expect(normalizeAgentMeta(raw)).toEqual({
        meta: null,
        errors: ["meta must be an object"],
        warnings: [],
      })
    }
  })

  it("checks the key and metaVersion", () => {
    expect(errorsOf({ key: "" })).toEqual(["key is required"])
    expect(errorsOf({ key: "1bad" })).toEqual(['key "1bad" is not a valid agent key'])
    expect(errorsOf({ metaVersion: 1 })).toEqual(["sidecar requires metaVersion 2"])
  })

  it("checks the runner type and its implied requirements", () => {
    expect(errorsOf({ runnerType: undefined })).toEqual([
      "runnerType must be one of producer, verifier, clarifier",
    ])
    expect(errorsOf({ runnerType: "boss" })).toEqual([
      "runnerType must be one of producer, verifier, clarifier",
    ])
    expect(errorsOf({ runnerType: "verifier" })).toEqual([
      'runnerType "verifier" requires verdict: { filename }',
    ])
    expect(errorsOf({ runnerType: "verifier", verdict: { filename: "v.md" } })).toEqual([])
    expect(errorsOf({ runnerType: "clarifier" })).toEqual([
      'runnerType "clarifier" requires at least one json output port',
    ])
    expect(
      errorsOf({
        runnerType: "clarifier",
        outputs: [{ id: "state", type: "json" }],
      }),
    ).toEqual([])
  })

  it("checks order, verdict, sideEffect and progressStage", () => {
    expect(errorsOf({ order: "nope" })).toEqual(["order must be a number"])
    expect(normalizeAgentMeta(meta({ order: "5" })).meta?.order).toBe(5)
    expect(errorsOf({ verdict: "v.md" })).toEqual(["verdict must be an object with a filename"])
    expect(errorsOf({ sideEffect: "disk" })).toEqual(["sideEffect must be one of code, memory"])
    expect(errorsOf({ progressStage: "ship" })).toEqual([
      "progressStage must be one of plan, build, review",
    ])
    expect(normalizeAgentMeta(meta({ progressStage: "review" })).meta?.progressStage).toBe("review")
  })

  it("only materializes placeable: false", () => {
    expect(normalizeAgentMeta(meta({ placeable: false })).meta?.placeable).toBe(false)
    expect(normalizeAgentMeta(meta({ placeable: true })).meta?.placeable).toBeUndefined()
    expect(normalizeAgentMeta(meta({ placeable: undefined })).meta?.placeable).toBeUndefined()
  })
})

describe("normalizeAgentMeta port rules", () => {
  it("rejects a non-array and an empty outputs side", () => {
    expect(errorsOf({ inputs: "nope" })).toEqual(["inputs must be an array"])
    expect(errorsOf({ outputs: "nope" })).toEqual(["outputs must be an array"])
    expect(errorsOf({ outputs: [] })).toEqual(["at least one output port is required"])
  })

  it("rejects more than eight ports per side", () => {
    const nine = Array.from({ length: 9 }, (_, index) => ({ id: `p${index}`, type: "md" }))

    expect(errorsOf({ inputs: nine })).toEqual(["inputs: at most 8 ports per side (got 9)"])
  })

  it("rejects non-object and malformed ports", () => {
    expect(errorsOf({ inputs: [null] })).toEqual(["inputs: each port must be an object"])
    expect(errorsOf({ inputs: [{ id: "Bad", type: "md" }] })).toEqual(['inputs: bad port id "Bad"'])
    expect(errorsOf({ inputs: [{ id: "x", type: "any" }] })).toEqual([
      "inputs.x: type must be one of md, json, void",
    ])
    expect(
      errorsOf({
        inputs: [
          { id: "x", type: "md" },
          { id: "x", type: "md" },
        ],
      }),
    ).toEqual(['inputs: duplicate port id "x"'])
  })

  it("rejects the reserved await id on both sides", () => {
    const reserved =
      'inputs: port id "await" is reserved — the engine synthesizes the await gate port on every agent node'

    expect(errorsOf({ inputs: [{ id: "await", type: "md" }] })).toEqual([reserved])
    expect(
      errorsOf({
        outputs: [{ id: "await", type: "md" }],
      }),
    ).toEqual([reserved.replace("inputs:", "outputs:")])
  })

  it("validates the input flags: required, loop, expands and as", () => {
    expect(
      normalizeAgentMeta(
        meta({
          inputs: [
            { id: "a", type: "md" },
            { id: "b", type: "json", loop: true },
            { id: "c", type: "json", expands: true },
          ],
        }),
      ).meta?.inputs,
    ).toEqual([
      { id: "a", type: "md", required: true, as: "file" },
      { id: "b", type: "json", required: false, loop: true, as: "file" },
      { id: "c", type: "json", required: true, as: "file", expands: true },
    ])
    expect(errorsOf({ inputs: [{ id: "x", type: "md", expands: true }] })).toEqual([
      "inputs.x: expands is only legal on json inputs",
    ])
    expect(errorsOf({ inputs: [{ id: "x", type: "md", as: "nope" }] })).toEqual([
      "inputs.x: as must be one of file, answers, fix-review, worktree",
    ])
    expect(errorsOf({ inputs: [{ id: "x", type: "md", as: "answers" }] })).toEqual([
      'inputs.x: as "answers" requires a json port (got md)',
    ])
    expect(errorsOf({ inputs: [{ id: "x", type: "md", as: "worktree" }] })).toEqual([
      'inputs.x: as "worktree" requires a void port (got md)',
    ])
    expect(errorsOf({ inputs: [{ id: "x", type: "void", as: "file" }] })).toEqual([
      'inputs.x: as "file" requires a non-void port (got void)',
    ])
    expect(
      normalizeAgentMeta(
        meta({
          inputs: [
            { id: "w", type: "void", as: "worktree" },
            { id: "f", type: "md", as: "fix-review" },
          ],
        }),
      ).meta?.inputs,
    ).toEqual([
      { id: "w", type: "void", required: true, as: "worktree" },
      { id: "f", type: "md", required: true, as: "fix-review" },
    ])
  })

  it("warns and coerces loop:true with required:true", () => {
    const { meta: result, warnings } = normalizeAgentMeta(
      meta({ inputs: [{ id: "back", type: "md", loop: true, required: true }] }),
    )

    expect(warnings).toEqual([
      "[agent-registry] inputs.back: loop:true forces required:false (a loop receiver is never a barrier)",
    ])
    expect(result?.inputs).toEqual([
      { id: "back", type: "md", required: false, as: "file", loop: true },
    ])
  })

  it("coerces non-boolean flags by truthiness, like the baseline", () => {
    const { meta: result, warnings } = normalizeAgentMeta(
      meta({ inputs: [{ id: "x", type: "md", required: "true", loop: "no" }] }),
    )

    expect(warnings).toHaveLength(1)
    expect(result?.inputs).toEqual([
      { id: "x", type: "md", required: false, as: "file", loop: true },
    ])
  })

  it("validates output when and store", () => {
    expect(errorsOf({ outputs: [{ id: "plan", type: "md", when: "sometimes" }] })).toEqual([
      "outputs.plan: when must be one of always, blocking, clean",
    ])
    expect(errorsOf({ outputs: [{ id: "plan", type: "md", when: "blocking" }] })).toEqual([
      'outputs.plan: when "blocking" requires the agent to declare verdict: { filename }',
    ])
    expect(errorsOf({ outputs: [{ id: "plan", type: "md", store: "disk" }] })).toEqual([
      "outputs.plan: store must be one of run, project",
    ])
    expect(errorsOf({ outputs: [{ id: "plan", type: "void", when: "clean" }] })).toEqual([
      'outputs.plan: when "clean" requires the agent to declare verdict: { filename }',
    ])
    expect(errorsOf({ outputs: [{ id: "done", type: "void", store: "run" }] })).toEqual([
      "outputs.done: void ports carry no filename or store",
    ])
  })
})

describe("normalizeAgentMeta unknown keys and the contract", () => {
  it("warns about and preserves unknown keys", () => {
    const { meta: result, warnings } = normalizeAgentMeta(
      meta({ futureKey: { nested: true }, anotherUnknown: 7 }),
    )

    expect(warnings).toEqual([
      'unknown meta key "futureKey" — preserved and ignored',
      'unknown meta key "anotherUnknown" — preserved and ignored',
    ])
    expect(result).toMatchObject({ futureKey: { nested: true }, anotherUnknown: 7 })
  })

  it("does not warn about known but deferred baseline keys", () => {
    const { warnings } = normalizeAgentMeta(
      meta({
        ask: { forms: {} },
        asksQuestions: true,
        questionsLocked: false,
        workspaceStrategy: "explore",
        mockRole: "writer",
        humanEffort: { hours: 1 },
      }),
    )

    expect(warnings).toEqual([])
  })

  it("round-trips a normalized meta through the contract schema", () => {
    const { meta: result } = normalizeAgentMeta(full)
    const again = Schema.decodeUnknownSync(AgentMetaSchema)(result)

    expect(again).toEqual(result)
  })

  it("keeps preserved unknown keys through schema encode", () => {
    const { meta: result } = normalizeAgentMeta(meta({ futureKey: true }))
    const encoded = Schema.encodeUnknownSync(AgentMetaSchema)(result)

    expect(encoded).toMatchObject({ futureKey: true })
  })

  it("rejects a normalized meta that violates the contract", () => {
    const base = normalizeAgentMeta(meta()).meta
    const decode = Schema.decodeUnknownSync(AgentMetaSchema)

    expect(() => decode({ ...base, inputs: [{ id: "x", type: "any" }] })).toThrow()
    expect(() => decode({ ...base, inputs: [{ id: "await", type: "md" }] })).toThrow()
  })
})
