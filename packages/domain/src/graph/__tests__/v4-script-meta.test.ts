import { describe, expect, it } from "vitest"
import type { PortsResolution } from "../types.ts"
import { validateGraph } from "../validation.ts"

const template = {
  version: 2,
  nodes: [
    { id: "n_task", kind: "task", x: 0, y: 0 },
    { id: "n_scr", kind: "script", key: "report", x: 10, y: 0 },
    { id: "n_end", kind: "end", x: 20, y: 0 },
  ],
  wires: [
    { id: "w1", from: { node: "n_task", port: "task" }, to: { node: "n_end", port: "result" } },
  ],
}

const basePorts: Record<string, PortsResolution> = {
  n_task: {
    known: true,
    ported: true,
    inputs: [],
    outputs: [{ id: "task", type: "md" }],
  },
  n_end: {
    known: true,
    ported: true,
    inputs: [{ id: "result", type: "md", required: true }],
    outputs: [],
  },
}

const REPORT = { id: "report", type: "json" as const }
const unported = { known: true, ported: false, inputs: [], outputs: [] }
const configMissing = { ...unported, meta: { placeable: true, configPortsMissing: true } }
const configInvalid = { ...unported, meta: { placeable: true, configPortsInvalid: true } }
const pythonMissing = {
  known: true,
  ported: true,
  inputs: [],
  outputs: [REPORT],
  meta: { placeable: true, runtime: "python", runtimeMissing: true },
}
const pythonReady = {
  known: true,
  ported: true,
  inputs: [],
  outputs: [REPORT],
  meta: { placeable: true, runtime: "python", runtimeMissing: false },
}

const v4 = (script: PortsResolution): string[] =>
  validateGraph(template, (id) => (id === "n_scr" ? script : basePorts[id]))
    .errors.filter((issue) => issue.code === "V4")
    .map((issue) => issue.message)

describe("V4 script sidecar branches", () => {
  it("uses the config-ports sentences for an unported script", () => {
    expect(v4(configMissing)).toEqual([
      'script "report" takes its ports per card — add them in the inspector',
    ])
    expect(v4(configInvalid)).toEqual([
      'script "report" has invalid ports in its config — fix them in the inspector',
    ])
    expect(v4(unported)).toEqual([
      'agent "report" has no v2 ports — port its sidecar to metaVersion 2',
    ])
  })

  it("gates a python card whose runtime probe failed", () => {
    // The literal sentence, so a rewording of the helper is caught here.
    expect(v4(pythonMissing)).toEqual([
      'script "report" needs python 3.8 or newer — none found on this machine (set WORCA_PYTHON)',
    ])
    expect(v4(pythonReady)).toEqual([])
  })
})
