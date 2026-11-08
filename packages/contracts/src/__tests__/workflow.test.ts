import { describe, expect, it } from "vitest"
import { Schema } from "effect"
import { GraphTemplateSchema, WorkflowTemplateSchema, type WorkflowTemplate } from "../graph.ts"
import { encodeWorkflowTemplate, normalizeWorkflowTemplate } from "../workflow.ts"

/** Representative saved template: a task, one agent in a session, an end, and
 *  unknown node/wire/session keys the writer must preserve. */
const template = {
  version: 2 as const,
  name: "release pipeline",
  nodes: [
    {
      id: "n_task",
      kind: "task" as const,
      x: 0,
      y: 0,
      config: { planStoreSeed: true, futureTunable: { nested: [1, "x", null] } },
    },
    {
      id: "n_agent",
      kind: "agent" as const,
      key: "planner",
      x: 100,
      y: 0,
      config: { session: "s_aaaaaaaa", model: "m", futureFlag: true },
    },
    { id: "n_end", kind: "end" as const, x: 200, y: 0 },
  ],
  wires: [
    {
      id: "w1",
      from: { node: "n_task", port: "task" },
      to: { node: "n_agent", port: "task" },
      config: { futureWireKey: "kept" },
    },
    { id: "w2", from: { node: "n_agent", port: "plan" }, to: { node: "n_end", port: "result" } },
  ],
  sessions: {
    s_bbbbbbbb: { label: "Second", unknownSetting: { keep: 1 } },
    s_aaaaaaaa: { mode: "shared" as const, label: "First" },
  },
}

describe("normalizeWorkflowTemplate", () => {
  it("keeps unknown config and session-setting keys", () => {
    const normalized = normalizeWorkflowTemplate(template)

    expect(normalized.nodes[0]?.config).toEqual({
      planStoreSeed: true,
      futureTunable: { nested: [1, "x", null] },
    })
    expect(normalized.nodes[1]?.config).toEqual({
      session: "s_aaaaaaaa",
      model: "m",
      futureFlag: true,
    })
    expect(normalized.sessions?.s_bbbbbbbb).toEqual({
      label: "Second",
      unknownSetting: { keep: 1 },
    })
  })

  it("sorts the sparse session map regardless of insertion order", () => {
    const permuted = {
      ...template,
      sessions: {
        s_aaaaaaaa: { mode: "shared" as const, label: "First" },
        s_bbbbbbbb: { label: "Second", unknownSetting: { keep: 1 } },
      },
    }

    const first = normalizeWorkflowTemplate(template)
    const second = normalizeWorkflowTemplate(permuted)

    expect(JSON.stringify(first)).toBe(JSON.stringify(second))
    expect(Object.keys(first.sessions ?? {})).toEqual(["s_aaaaaaaa", "s_bbbbbbbb"])
  })

  it("preserves node and wire order (the graph identity)", () => {
    const normalized = normalizeWorkflowTemplate(template)

    expect(normalized.nodes.map((node) => node.id)).toEqual(["n_task", "n_agent", "n_end"])
    expect(normalized.wires.map((wire) => wire.id)).toEqual(["w1", "w2"])
  })

  it("drops undefined properties and stays JSON-safe", () => {
    const withUndefined = {
      ...template,
      name: undefined,
      nodes: [
        { ...template.nodes[0], key: undefined, config: undefined },
        { ...template.nodes[1] },
        { ...template.nodes[2] },
      ],
      wires: [{ ...template.wires[0], config: undefined }, template.wires[1]],
      sessions: { s_aaaaaaaa: { label: "First", hostModel: undefined } },
    }

    const normalized = normalizeWorkflowTemplate(withUndefined)
    const encoded = encodeWorkflowTemplate(normalized)

    expect(normalized.name).toBeUndefined()
    expect(Object.hasOwn(normalized.nodes[0] ?? {}, "key")).toBe(false)
    expect(Object.hasOwn(normalized.nodes[0] ?? {}, "config")).toBe(false)
    expect(Object.hasOwn(normalized.wires[0] ?? {}, "config")).toBe(false)
    expect(Object.hasOwn(normalized.sessions?.s_aaaaaaaa ?? {}, "hostModel")).toBe(false)
    expect(JSON.stringify(encoded)).toContain('"nodes"')
  })

  it("is idempotent", () => {
    const once = normalizeWorkflowTemplate(template)
    const twice = normalizeWorkflowTemplate(once)

    expect(twice).toEqual(once)
    expect(JSON.stringify(twice)).toBe(JSON.stringify(once))
  })

  it("returns a typed workflow template", () => {
    const normalized: WorkflowTemplate = normalizeWorkflowTemplate(template)

    expect(normalized.version).toBe(2)
  })
})

describe("encodeWorkflowTemplate", () => {
  it("round-trips decode → encode → decode", () => {
    const decoded = Schema.decodeSync(GraphTemplateSchema)(template)
    const encoded = encodeWorkflowTemplate(decoded)
    const decodedAgain = Schema.decodeUnknownSync(GraphTemplateSchema)(encoded)

    expect(decodedAgain).toEqual(decoded)
    expect(JSON.stringify(encoded)).toContain('"futureWireKey":"kept"')
    expect(JSON.stringify(encoded)).toContain('"unknownSetting":{"keep":1}')
  })

  it("canonicalizes object key order", () => {
    const decoded = Schema.decodeSync(GraphTemplateSchema)(template)
    const text = JSON.stringify(encodeWorkflowTemplate(decoded))

    expect(text.startsWith('{"name":')).toBe(true)
    expect(text.indexOf('"name"')).toBeLessThan(text.indexOf('"nodes"'))
    expect(text.indexOf('"nodes"')).toBeLessThan(text.indexOf('"sessions"'))
    expect(text.indexOf('"sessions"')).toBeLessThan(text.indexOf('"version"'))
    expect(text.indexOf('"version"')).toBeLessThan(text.indexOf('"wires"'))
    expect(text).toContain('{"node":"n_task","port":"task"}')
  })
})

describe("workflow contract rejection", () => {
  it("aliases the workflow schema to the graph template schema", () => {
    expect(WorkflowTemplateSchema).toBe(GraphTemplateSchema)
  })

  it("rejects a non-v2 version", () => {
    expect(() => normalizeWorkflowTemplate({ ...template, version: 1 })).toThrow()
  })

  it("rejects malformed nodes and wires", () => {
    const cases = [
      { ...template, nodes: "nope" },
      { ...template, nodes: [{ id: "n_task", kind: "task", x: 0 }] },
      { ...template, nodes: [{ id: "n_task", kind: "loop", x: 0, y: 0 }] },
      { ...template, wires: [{ id: "w1", from: { node: "n_task", port: "task" } }] },
    ]

    for (const bad of cases) {
      expect(() => normalizeWorkflowTemplate(bad)).toThrow()
    }
  })

  it("rejects a non-object sessions map and non-object entries", () => {
    const cases = [
      { ...template, sessions: [] },
      { ...template, sessions: "nope" },
      { ...template, sessions: { s_aaaaaaaa: 42 } },
    ]

    for (const bad of cases) {
      expect(() => normalizeWorkflowTemplate(bad)).toThrow()
    }
  })
})
