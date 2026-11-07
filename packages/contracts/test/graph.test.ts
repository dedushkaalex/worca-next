import { describe, expect, it } from "vitest"
import { Schema } from "effect"
import { GraphTemplateSchema, NODE_ID_RE, PORT_ID_RE, WIRE_ID_RE } from "../src/graph.ts"

const valid = {
  version: 2 as const,
  nodes: [
    { id: "n_task", kind: "task" as const, x: 0, y: 0 },
    { id: "n_end", kind: "end" as const, x: 10, y: 0 },
  ],
  wires: [
    { id: "w1", from: { node: "n_task", port: "task" }, to: { node: "n_end", port: "result" } },
  ],
}

describe("GraphTemplateSchema", () => {
  it("decodes a v2 template", () => {
    const decoded = Schema.decodeSync(GraphTemplateSchema)(valid)
    expect(decoded.nodes).toHaveLength(2)
    expect(decoded.wires[0]?.id).toBe("w1")
  })

  it("rejects a v1 template", () => {
    expect(() => Schema.decodeUnknownSync(GraphTemplateSchema)({ ...valid, version: 1 })).toThrow()
  })

  it("rejects an unknown node kind", () => {
    const bad = { ...valid, nodes: [{ id: "n_x", kind: "loop", x: 0, y: 0 }] }
    expect(() => Schema.decodeUnknownSync(GraphTemplateSchema)(bad)).toThrow()
  })

  it("keeps the baseline id shapes", () => {
    expect(NODE_ID_RE.test("n_task1")).toBe(true)
    expect(NODE_ID_RE.test("task")).toBe(false)
    expect(NODE_ID_RE.test("n_task_1")).toBe(false)
    expect(WIRE_ID_RE.test("w1")).toBe(true)
    expect(WIRE_ID_RE.test("1")).toBe(false)
    expect(PORT_ID_RE.test("planMd")).toBe(true)
    expect(PORT_ID_RE.test("Plan")).toBe(false)
  })
})
