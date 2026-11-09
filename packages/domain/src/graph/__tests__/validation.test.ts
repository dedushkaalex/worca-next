import { describe, expect, it } from "vitest"
import type { GraphTemplate, Port } from "@worca-next/contracts"
import { validateGraph, type PortsFn } from "../validation.ts"

const md = (id: string, required = false): Port => ({ id, type: "md", required })

const task = { id: "n_task", kind: "task" as const, x: 0, y: 0 }
const end = { id: "n_end", kind: "end" as const, x: 10, y: 0 }

const validTemplate: GraphTemplate = {
  version: 2,
  nodes: [task, end],
  wires: [
    { id: "w1", from: { node: "n_task", port: "task" }, to: { node: "n_end", port: "result" } },
  ],
}

const ports: PortsFn = (id) => {
  if (id === "n_task") {
    return { known: true, ported: true, inputs: [], outputs: [{ id: "task", type: "md" }] }
  }
  if (id === "n_end") {
    return { known: true, ported: true, inputs: [md("result", true)], outputs: [] }
  }
  return null
}

const codes = (template: unknown, fn: PortsFn = ports) =>
  validateGraph(template, fn).errors.map((e) => e.code)

describe("validateGraph", () => {
  it("accepts a valid template", () => {
    const result = validateGraph(validTemplate, ports)
    expect(result.ok).toBe(true)
    expect(result.errors).toEqual([])
  })

  it("V1 rejects a non-object and a bad version", () => {
    expect(codes(null)).toContain("V1")
    expect(codes({ ...validTemplate, version: 1 })).toContain("V1")
  })

  it("V2 rejects a duplicate node id", () => {
    expect(codes({ ...validTemplate, nodes: [task, { ...task, y: 1 }] })).toContain("V2")
  })

  it("V3 rejects an unknown kind and a missing key", () => {
    expect(codes({ ...validTemplate, nodes: [{ id: "n_x", kind: "loop", x: 0, y: 0 }] })).toContain(
      "V3",
    )

    const keyed = { ...validTemplate, nodes: [{ id: "n_a", kind: "agent", x: 0, y: 0 }] }
    expect(codes(keyed)).toContain("V3")
  })

  it("V4 reports an unknown agent key", () => {
    const tpl = {
      ...validTemplate,
      nodes: [{ id: "n_a", kind: "agent", key: "nope", x: 0, y: 0 }],
    }

    const fn: PortsFn = () => ({ known: false, ported: false, inputs: [], outputs: [] })
    expect(codes(tpl, fn)).toContain("V4")
  })

  it("V5 rejects wires to unknown endpoints", () => {
    const tpl = {
      ...validTemplate,
      wires: [
        {
          id: "w1",
          from: { node: "n_missing", port: "task" },
          to: { node: "n_end", port: "result" },
        },
      ],
    }

    expect(codes(tpl)).toContain("V5")
  })

  it("V6 rejects a duplicate wire", () => {
    const tpl = { ...validTemplate, wires: [validTemplate.wires[0], validTemplate.wires[0]] }
    expect(codes(tpl)).toContain("V6")
  })

  it("V7 rejects two wires into one input", () => {
    const tpl = {
      ...validTemplate,
      nodes: [task, end, { id: "n_t2", kind: "task" as const, x: 0, y: 10 }],
      wires: [
        { id: "w1", from: { node: "n_task", port: "task" }, to: { node: "n_end", port: "result" } },
        { id: "w2", from: { node: "n_t2", port: "task" }, to: { node: "n_end", port: "result" } },
      ],
    }

    expect(codes(tpl)).toContain("V7")
  })

  it("V8 rejects a port type mismatch", () => {
    const fn: PortsFn = (id) => {
      if (id === "n_task") {
        return { known: true, ported: true, inputs: [], outputs: [{ id: "task", type: "json" }] }
      }
      return { known: true, ported: true, inputs: [md("result", true)], outputs: [] }
    }

    expect(codes(validTemplate, fn)).toContain("V8")
  })

  it("V9 reports an unwired required input as incomplete", () => {
    const fn: PortsFn = (id) => {
      if (id === "n_task") {
        return { known: true, ported: true, inputs: [], outputs: [{ id: "task", type: "md" }] }
      }
      if (id === "n_agent") {
        return { known: true, ported: true, inputs: [md("plan", true)], outputs: [] }
      }
      return { known: true, ported: true, inputs: [], outputs: [] }
    }

    const tpl = {
      ...validTemplate,
      nodes: [task, { id: "n_agent", kind: "agent" as const, key: "planner", x: 0, y: 10 }],
      wires: [],
    }

    const result = validateGraph(tpl, fn)
    const issue = result.errors.find((e) => e.code === "V9")
    expect(issue?.incomplete).toBe(true)
    expect(issue?.portId).toBe("plan")
  })
})

describe("validateGraph issue sinks", () => {
  const agent = { id: "n_agent", kind: "agent" as const, key: "a", x: 20, y: 0 }
  const withExpands =
    (type: "md" | "json"): PortsFn =>
    (id) => {
      if (id === "n_agent") {
        return {
          known: true,
          ported: true,
          inputs: [{ id: "in", type, expands: true }],
          outputs: [],
        }
      }
      return ports(id)
    }
  const template = {
    version: 2,
    nodes: [task, end, agent],
    wires: [
      { id: "w1", from: { node: "n_task", port: "task" }, to: { node: "n_end", port: "result" } },
    ],
  }

  it("routes V14 to errors and V15 to warnings", () => {
    const result = validateGraph(template, withExpands("md"))

    expect(result.errors.map((issue) => issue.code)).toContain("V14")
    expect(result.warnings.map((issue) => issue.code)).toContain("V15")
    expect(result.ok).toBe(false)
  })

  it("keeps a json expands input as a warning-only graph", () => {
    const result = validateGraph(template, withExpands("json"))

    expect(result.errors).toEqual([])
    expect(result.warnings.map((issue) => issue.code)).toContain("V15")
    expect(result.ok).toBe(true)
  })

  it("treats an unported node as unreachable, not as an entry", () => {
    const result = validateGraph(template, (id) => (id === "n_agent" ? null : ports(id)))

    expect(result.warnings.map((issue) => issue.code)).toContain("V15")
  })
})

const SESSION_SID = "s_aaaaaaa1"

const sessionAgentNode = (id: string): GraphTemplate["nodes"][number] => ({
  id,
  kind: "agent",
  key: id.slice(2),
  x: 20,
  y: 0,
  config: { session: SESSION_SID },
})

const sessionPorts: PortsFn = (id) => {
  if (id === "n_task") {
    return { known: true, ported: true, inputs: [], outputs: [{ id: "task", type: "md" }] }
  }

  if (id === "n_end") {
    return { known: true, ported: true, inputs: [md("result", true)], outputs: [] }
  }

  return {
    known: true,
    ported: true,
    inputs: [md("in", true)],
    outputs: [{ id: "out", type: "md" }],
  }
}

/** A task→agent chain of `size` session members, wired to the End card. */
const sessionChainTemplate = (size: number): GraphTemplate => {
  const ids = Array.from({ length: size }, (_, index) => `n_a${index}`)
  const chainWires = ids.map((id, index) =>
    index === 0
      ? { id: "w_s0", from: { node: "n_task", port: "task" }, to: { node: id, port: "in" } }
      : {
          id: `w_s${index}`,
          from: { node: ids[index - 1] ?? id, port: "out" },
          to: { node: id, port: "in" },
        },
  )
  const last = ids.at(-1) ?? "n_a0"

  return {
    version: 2,
    nodes: [
      { id: "n_task", kind: "task", x: 0, y: 0 },
      { id: "n_end", kind: "end", x: 10, y: 0 },
      ...ids.map((id) => sessionAgentNode(id)),
    ],
    wires: [
      ...chainWires,
      { id: "w_end", from: { node: last, port: "out" }, to: { node: "n_end", port: "result" } },
    ],
  }
}

/** Members a and b, plus an outside agent c in a loop with b: V28. */
const crossingLoopTemplate = (): GraphTemplate => ({
  version: 2,
  nodes: [
    { id: "n_task", kind: "task", x: 0, y: 0 },
    { id: "n_end", kind: "end", x: 10, y: 0 },
    sessionAgentNode("n_a"),
    sessionAgentNode("n_b"),
    { id: "n_c", kind: "agent", key: "c", x: 30, y: 0 },
  ],
  wires: [
    { id: "w1", from: { node: "n_task", port: "task" }, to: { node: "n_a", port: "in" } },
    { id: "w2", from: { node: "n_a", port: "out" }, to: { node: "n_b", port: "in" } },
    { id: "w3", from: { node: "n_b", port: "out" }, to: { node: "n_c", port: "in" } },
    { id: "w4", from: { node: "n_c", port: "out" }, to: { node: "n_b", port: "back" } },
    { id: "w5", from: { node: "n_b", port: "out" }, to: { node: "n_end", port: "result" } },
  ],
})

const crossingLoopPorts: PortsFn = (id) => {
  if (id === "n_a") {
    return {
      known: true,
      ported: true,
      inputs: [md("in", true)],
      outputs: [{ id: "out", type: "md" }],
    }
  }

  if (id === "n_b") {
    return {
      known: true,
      ported: true,
      inputs: [md("in", true), { id: "back", type: "md", loop: true }],
      outputs: [{ id: "out", type: "md", when: "blocking" }],
      meta: { verdict: true },
    }
  }

  if (id === "n_c") {
    return {
      known: true,
      ported: true,
      inputs: [{ id: "in", type: "md", loop: true }],
      outputs: [{ id: "out", type: "md", when: "blocking" }],
      meta: { verdict: true },
    }
  }

  return sessionPorts(id)
}

const roleReview = {
  target: "plan",
  sink: "refiner",
  roles: [{ key: "alpha", label: "Alpha" }],
}

const fanOutTemplate = (config: Readonly<Record<string, unknown>>): GraphTemplate => {
  const base = sessionChainTemplate(2)
  const withConfig = (node: GraphTemplate["nodes"][number]): GraphTemplate["nodes"][number] =>
    node.id === "n_a0" ? { ...node, config: { ...node.config, ...config } } : node

  return { ...base, nodes: base.nodes.map(withConfig) }
}

describe("session rule sinks", () => {
  it("routes a lone V26 variant to warnings", () => {
    const result = validateGraph(sessionChainTemplate(1), sessionPorts)

    expect(result.warnings.map((issue) => issue.code)).toContain("V26")
    expect(result.errors.map((issue) => issue.code)).not.toContain("V26")
  })

  it("routes an oversized V26 variant to errors", () => {
    const result = validateGraph(sessionChainTemplate(5), sessionPorts)

    expect(result.errors.map((issue) => issue.code)).toContain("V26")
    expect(result.warnings.map((issue) => issue.code)).not.toContain("V26")
  })

  it("routes V28 to warnings", () => {
    const result = validateGraph(crossingLoopTemplate(), crossingLoopPorts)

    expect(result.errors).toEqual([])
    expect(result.warnings.map((issue) => issue.code)).toContain("V28")
  })

  it("routes V29 to warnings", () => {
    const result = validateGraph(fanOutTemplate({ roleReview }), sessionPorts)

    expect(result.errors).toEqual([])
    expect(result.warnings.map((issue) => issue.code)).toContain("V29")
  })
})
