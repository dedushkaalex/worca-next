import { describe, expect, it } from "vitest"
import { PARAMS_PORT, type GraphNode, type Port, type ScriptParamDecl } from "@worca-next/contracts"
import { checkScriptConfig } from "../script-config-rules.ts"
import { addIssue, type AddIssue } from "../rules.ts"
import type { ScriptPorts } from "../script-meta.ts"
import type { Issue } from "../types.ts"

const node = (id: string, config?: Readonly<Record<string, unknown>>): GraphNode => ({
  id,
  kind: "script",
  key: "job",
  x: 0,
  y: 0,
  ...(config === undefined ? {} : { config }),
})

const ports = (
  input: {
    readonly inputs?: readonly Port[]
    readonly outputs?: readonly Port[]
    readonly meta?: unknown
    readonly known?: boolean
    readonly ported?: boolean
  } = {},
): ScriptPorts => ({
  known: input.known ?? true,
  ported: input.ported ?? true,
  inputs: input.inputs ?? [],
  outputs: input.outputs ?? [],
  ...(input.meta === undefined ? {} : { meta: input.meta }),
})

const plain = (id: string, type: Port["type"]): Port => ({ id, type })

const REPORT: Port = plain("report", "json")
const DONE: Port = plain("done", "void")

const metaOf = (...params: readonly ScriptParamDecl[]): unknown => ({ params })
const COUNT: ScriptParamDecl = { id: "count", type: "number", required: true }
const OPTIONAL_COUNT: ScriptParamDecl = { id: "count", type: "number", required: false }
const NOTE: ScriptParamDecl = { id: "note", type: "string", required: false, default: "hi" }
const CMD: ScriptParamDecl = { id: "cmd", type: "command", required: true }

const lookup =
  (entries: Readonly<Record<string, ScriptPorts>>) =>
  (id: string): ScriptPorts | undefined =>
    entries[id]

const collect = (run: (add: AddIssue) => void): Issue[] => {
  const issues: Issue[] = []

  run(addIssue(issues))

  return issues
}

const scriptIssues = (input: {
  nodes: readonly GraphNode[]
  entries: Readonly<Record<string, ScriptPorts>>
  wiredKeys?: ReadonlySet<string>
}): Issue[] =>
  collect((add) => {
    checkScriptConfig(
      {
        nodes: input.nodes,
        portsOf: lookup(input.entries),
        wiredInputs: input.wiredKeys ?? new Set<string>(),
      },
      add,
    )
  })

describe("checkScriptConfig (V22) params", () => {
  it("reports a non-object params and unknown param ids", () => {
    const issues = scriptIssues({
      nodes: [
        node("n_obj", { params: 5 }),
        node("n_known", { params: { nope: true } }),
        node("n_empty", { params: { nope: true } }),
      ],
      entries: {
        n_obj: ports({ meta: metaOf(OPTIONAL_COUNT) }),
        n_known: ports({ meta: metaOf(OPTIONAL_COUNT) }),
        n_empty: ports({}),
      },
    })

    expect(issues).toEqual([
      {
        code: "V22",
        message: "script node 'n_obj' config.params must be an object",
        nodeId: "n_obj",
      },
      {
        code: "V22",
        message: `script node 'n_known' sets unknown param 'nope' — script "job" declares count`,
        nodeId: "n_known",
      },
      {
        code: "V22",
        message: `script node 'n_empty' sets unknown param 'nope' — script "job" declares no params`,
        nodeId: "n_empty",
      },
    ])
  })

  it("reports every value that does not fit its declared type", () => {
    const issues = scriptIssues({
      nodes: [
        node("n_s", {
          params: { note: 1, count: "2", flag: 0, flavor: "c", odd: 1 },
        }),
      ],
      entries: {
        n_s: ports({
          meta: metaOf(
            { id: "note", type: "string", required: false },
            { id: "count", type: "number", required: false },
            { id: "flag", type: "boolean", required: false },
            { id: "flavor", type: "enum", required: false, options: ["a", "b"] },
            { id: "odd", type: "weird", required: false },
          ),
        }),
      },
    })

    expect(issues.map((issue) => issue.message)).toEqual([
      `script node 'n_s' param 'note': must be a string (got 1)`,
      `script node 'n_s' param 'count': must be a finite number (got "2")`,
      `script node 'n_s' param 'flag': must be true or false (got 0)`,
      `script node 'n_s' param 'flavor': must be one of a, b (got "c")`,
      `script node 'n_s' param 'odd': has an unknown param type "weird"`,
    ])
  })

  it("is clean for absent params and for values that fit their types", () => {
    const issues = scriptIssues({
      nodes: [
        node("n_plain"),
        node("n_vals", { params: { note: "x", count: 2, flag: true, flavor: "a" } }),
      ],
      entries: {
        n_plain: ports({ outputs: [REPORT] }),
        n_vals: ports({
          meta: metaOf(
            { id: "note", type: "string", required: false },
            { id: "count", type: "number", required: false },
            { id: "flag", type: "boolean", required: false },
            { id: "flavor", type: "enum", required: false, options: ["a", "b"] },
          ),
        }),
      },
    })

    expect(issues).toEqual([])
  })

  it("does not report a required enum param that declares a default", () => {
    const meta = metaOf({ id: "mode", type: "enum", required: true, options: ["a"], default: "a" })
    const issues = scriptIssues({ nodes: [node("n_s")], entries: { n_s: ports({ meta }) } })

    expect(issues).toEqual([])
  })

  it("reports missing required params as incomplete, honoring defaults and wires", () => {
    const issues = scriptIssues({
      nodes: [
        node("n_bare"),
        node("n_default", { params: { count: 1 } }),
        node("n_wired", { paramsPort: true }),
      ],
      entries: {
        n_bare: ports({ meta: metaOf(COUNT) }),
        n_default: ports({ meta: metaOf(COUNT, NOTE) }),
        n_wired: ports({ inputs: [PARAMS_PORT], meta: metaOf(COUNT, CMD) }),
      },
      wiredKeys: new Set(["n_wired.params"]),
    })

    expect(issues).toEqual([
      {
        code: "V22",
        message: "script node 'n_bare' is missing required param 'count'",
        nodeId: "n_bare",
        incomplete: true,
      },
      {
        code: "V22",
        message: "script node 'n_wired' is missing required param 'cmd'",
        nodeId: "n_wired",
        incomplete: true,
      },
    ])
  })
})

describe("checkScriptConfig (V22) paramsPort, ports, mock, timeout", () => {
  it("reports paramsPort that is not a boolean or has no engine port to use", () => {
    const issues = scriptIssues({
      nodes: [
        node("n_bad", { paramsPort: "yes" }),
        node("n_collision", { paramsPort: true }),
        node("n_none", { paramsPort: true }),
      ],
      entries: {
        n_bad: ports({ meta: metaOf(OPTIONAL_COUNT) }),
        n_collision: ports({ inputs: [plain("params", "json")], meta: metaOf(OPTIONAL_COUNT) }),
        n_none: ports({ meta: metaOf({ id: "cmd", type: "command", required: false }) }),
      },
    })

    expect(issues.map((issue) => issue.message)).toEqual([
      `script node 'n_bad' config.paramsPort must be true or false`,
      `script node 'n_collision' enables paramsPort but script "job" already declares an input named 'params'`,
      `script node 'n_none' enables paramsPort but script "job" declares no param a wire can set`,
    ])
  })

  it("accepts paramsPort when the resolved ports carry the engine params input", () => {
    const issues = scriptIssues({
      nodes: [node("n_s", { paramsPort: true })],
      entries: { n_s: ports({ inputs: [PARAMS_PORT], meta: metaOf(NOTE) }) },
    })

    expect(issues).toEqual([])
  })

  it("reports config.ports only on a sidecar-declared script", () => {
    const issues = scriptIssues({
      nodes: [node("n_bad", { ports: { inputs: [], outputs: [] } }), node("n_ok", { ports: {} })],
      entries: {
        n_bad: ports({ meta: metaOf(OPTIONAL_COUNT) }),
        n_ok: ports({ meta: { params: [], ports: "config" } }),
      },
    })

    expect(issues).toEqual([
      {
        code: "V22",
        message: `script node 'n_bad' carries config.ports but script "job" declares its ports in its sidecar`,
        nodeId: "n_bad",
      },
    ])
  })

  it("reports mock shape errors against the declared outputs", () => {
    const issues = scriptIssues({
      nodes: [
        node("n_plain", { mock: "nope" }),
        node("n_bad", {
          mock: {
            summary: 1,
            verdict: { issues: "x" },
            outputs: { missing: { text: "" }, done: {}, report: "x" },
          },
        }),
      ],
      entries: {
        n_plain: ports({ outputs: [REPORT] }),
        n_bad: ports({ outputs: [REPORT, DONE] }),
      },
    })

    expect(issues.map((issue) => issue.message)).toEqual([
      "script node 'n_plain' config.mock: mock must be an object { summary?, verdict?, outputs? }",
      "script node 'n_bad' config.mock: mock.summary must be a string",
      "script node 'n_bad' config.mock: mock.verdict must be { issues: [...] }",
      "script node 'n_bad' config.mock: mock.outputs.missing: not a declared output port",
      "script node 'n_bad' config.mock: mock.outputs.done: void ports carry no text",
      "script node 'n_bad' config.mock: mock.outputs.report: must be { text: string }",
    ])
  })

  it("accepts a clean mock", () => {
    const issues = scriptIssues({
      nodes: [
        node("n_s", {
          mock: { summary: "ok", verdict: { issues: [] }, outputs: { report: { text: "x" } } },
        }),
      ],
      entries: { n_s: ports({ outputs: [REPORT] }) },
    })

    expect(issues).toEqual([])
  })

  it("reports timeoutMs outside [1 s, 24 h]", () => {
    const issues = scriptIssues({
      nodes: [
        node("n_low", { timeoutMs: 500 }),
        node("n_fraction", { timeoutMs: 1.5 }),
        node("n_high", { timeoutMs: 90000000 }),
        node("n_ok", { timeoutMs: 60000 }),
      ],
      entries: {
        n_low: ports({}),
        n_fraction: ports({}),
        n_high: ports({}),
        n_ok: ports({}),
      },
    })

    expect(issues.map((issue) => issue.message)).toEqual([
      "script node 'n_low' timeoutMs must be an integer >= 1000 ms (got 500)",
      "script node 'n_fraction' timeoutMs must be an integer >= 1000 ms (got 1.5)",
      "script node 'n_high' timeoutMs must be at most 86400000 ms (24 h) (got 90000000)",
    ])
  })

  it("skips non-script, keyless and unresolved-key nodes", () => {
    const issues = scriptIssues({
      nodes: [
        { id: "n_agent", kind: "agent", key: "a", x: 0, y: 0 },
        { id: "n_keyless", kind: "script", x: 0, y: 0 },
        { id: "n_empty", kind: "script", key: "", x: 0, y: 0 },
        node("n_unresolved", { params: { nope: 1 } }),
        node("n_unknown", { params: { nope: 1 } }),
      ],
      entries: { n_unknown: ports({ known: false }) },
    })

    expect(issues).toEqual([])
  })

  it("still validates config for an unported sidecar (V4 owns only the key)", () => {
    const issues = scriptIssues({
      nodes: [node("n_unported", { params: { nope: 1 } })],
      entries: { n_unported: ports({ known: true, ported: false, meta: metaOf(COUNT) }) },
    })

    expect(issues.map((issue) => issue.message)).toEqual([
      `script node 'n_unported' sets unknown param 'nope' — script "job" declares count`,
      `script node 'n_unported' is missing required param 'count'`,
    ])
  })
})
