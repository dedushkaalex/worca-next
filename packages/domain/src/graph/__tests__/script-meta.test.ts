import { describe, expect, it } from "vitest"
import { normalizeScriptMeta, type NormalizedScriptMetaResult } from "../script-meta.ts"

const base = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  metaVersion: 2,
  key: "report",
  runtime: "node",
  file: "run.mjs",
  inputs: [],
  outputs: [],
  ...overrides,
})

const errorsOf = (raw: unknown): string[] => normalizeScriptMeta(raw).errors
const metaOf = (raw: unknown): NormalizedScriptMetaResult => normalizeScriptMeta(raw)

describe("normalizeScriptMeta: valid sidecars", () => {
  it("materializes every default", () => {
    const { meta, errors, warnings } = metaOf(base())

    expect(errors).toEqual([])
    expect(warnings).toEqual([])
    expect(meta).toEqual({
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
    })
  })

  it("keeps a declared script card and its port summary", () => {
    const raw = base({
      displayName: "Report",
      description: "writes a report",
      color: "teal",
      icon: "doc",
      domain: "docs",
      order: 3,
      timeoutMs: 5000,
      createdBy: "ui",
      updatedBy: "cli",
      verdict: { filename: "verdict.json" },
      outputs: [{ id: "report", type: "md", filename: "report.md" }],
    })
    const { meta, errors } = metaOf(raw)

    expect(errors).toEqual([])
    expect(meta).toMatchObject({
      displayName: "Report",
      description: "writes a report",
      color: "teal",
      icon: "doc",
      domain: "docs",
      order: 3,
      timeoutMs: 5000,
      portSummary: "Produces report.",
      verdict: { filename: "verdict.json" },
      createdBy: "ui",
      updatedBy: "cli",
    })
    expect(meta?.outputs?.[0]).toEqual({
      id: "report",
      type: "md",
      when: "always",
      filename: "report.md",
      store: "run",
      artifactKind: "report",
    })
  })

  it("supports a ports-config sidecar with defaultPorts", () => {
    const { meta, errors } = metaOf(
      base({
        ports: "config",
        inputs: undefined,
        outputs: undefined,
        defaultPorts: { inputs: [], outputs: [] },
      }),
    )

    expect(errors).toEqual([])
    expect(meta?.ports).toBe("config")
    expect(meta?.defaultPorts).toEqual({ inputs: [], outputs: [] })
    expect(meta?.portSummary).toBe("")
  })

  it("supports a shell sidecar with exit codes", () => {
    const { meta, errors } = metaOf(
      base({
        runtime: "shell",
        file: undefined,
        command: "echo hi",
        exitCodes: { clean: [0], blocking: [1] },
      }),
    )

    expect(errors).toEqual([])
    expect(meta?.command).toBe("echo hi")
    expect(meta?.exitCodes).toEqual({ clean: [0], blocking: [1] })
  })

  it("reads enum and code param declarations with defaults", () => {
    const raw = base({
      params: [
        { id: "flavor", type: "enum", required: true, options: ["a", "b"], default: "a" },
        { id: "snippet", type: "code", language: "python" },
        { id: "count", type: "number", default: 2 },
      ],
    })
    const { meta, errors } = metaOf(raw)

    expect(errors).toEqual([])
    expect(meta?.params).toEqual([
      { id: "flavor", type: "enum", required: true, options: ["a", "b"], default: "a" },
      { id: "snippet", type: "code", required: false, language: "python" },
      { id: "count", type: "number", required: false, default: 2 },
    ])
  })

  it("warns when loop:true forces required:false on an input", () => {
    const { warnings, errors } = metaOf(
      base({ inputs: [{ id: "seed", type: "md", loop: true, required: true }] }),
    )

    expect(errors).toEqual([])
    expect(warnings).toEqual([
      "[agent-registry] inputs.seed: loop:true forces required:false (a loop receiver is never a barrier)",
    ])
    expect(
      normalizeScriptMeta(base({ inputs: [{ id: "seed", type: "md", loop: true }] })).meta
        ?.inputs?.[0]?.required,
    ).toBe(false)
  })
})

describe("normalizeScriptMeta: errors (baseline-verbatim)", () => {
  it("rejects a non-object and a bad identity", () => {
    expect(errorsOf(null)).toEqual(["meta must be an object"])
    expect(errorsOf({})).toEqual([
      "key is required",
      "sidecar requires metaVersion 2",
      "runtime must be one of node, shell, python",
      "inputs must be an array",
      "outputs must be an array",
    ])
    expect(errorsOf(base({ key: "bad key" }))).toEqual(['key "bad key" is not a valid script key'])
    expect(errorsOf(base({ order: "nope" }))).toEqual(["order must be a number"])
    expect(errorsOf(base({ createdBy: 5 }))).toEqual([
      "createdBy must be a string of at most 80 characters",
    ])
    expect(errorsOf(base({ metaVersion: 1 }))).toEqual(["sidecar requires metaVersion 2"])
  })

  it("checks the runtime program rules and platform maps", () => {
    expect(errorsOf(base({ runtime: "ruby" }))).toEqual([
      "runtime must be one of node, shell, python",
    ])
    expect(errorsOf(base({ file: undefined }))).toEqual([
      'runtime "node" requires file: the program to run',
    ])
    expect(errorsOf(base({ file: "dir/run.mjs" }))).toEqual([
      "file must be a plain basename",
      'runtime "node" requires file: the program to run',
    ])
    expect(errorsOf(base({ file: { default: "run.mjs", plan9: "x" } }))).toEqual([
      'file: unknown platform "plan9" — expected default, win32, darwin or linux',
      'runtime "node" requires file: the program to run',
    ])
    expect(errorsOf(base({ file: { win32: "run.mjs" } }))).toEqual([
      "file: a per-platform map needs a default entry",
      'runtime "node" requires file: the program to run',
    ])
    expect(errorsOf(base({ command: "echo hi" }))).toEqual([
      "command is only legal on the shell runtime",
    ])
    expect(errorsOf(base({ runtime: "shell", file: undefined }))).toEqual([
      'runtime "shell" needs a command, a file, or a command-typed param',
    ])
  })

  it("checks params declarations", () => {
    expect(errorsOf(base({ params: {} }))).toEqual(["params must be an array"])
    expect(errorsOf(base({ params: ["x"] }))).toEqual(["params: each param must be an object"])
    expect(errorsOf(base({ params: [{ id: "Bad", type: "string" }] }))).toEqual([
      'params: bad param id "Bad"',
    ])
    expect(
      errorsOf(
        base({
          params: [
            { id: "a", type: "string" },
            { id: "a", type: "string" },
          ],
        }),
      ),
    ).toEqual(['params: duplicate param id "a"'])
    expect(errorsOf(base({ params: [{ id: "a", type: "wat" }] }))).toEqual([
      "params.a: type must be one of string, number, boolean, enum, command, code",
    ])
    expect(errorsOf(base({ params: [{ id: "a", type: "enum", options: [] }] }))).toEqual([
      "params.a: enum params need a non-empty options list of strings",
    ])
    expect(errorsOf(base({ params: [{ id: "a", type: "code" }] }))).toEqual([
      'params.a: code params need language "js" or "python"',
    ])
    expect(errorsOf(base({ params: [{ id: "a", type: "number", default: "x" }] }))).toEqual([
      'params.a: default must be a finite number (got "x")',
    ])
  })

  it("checks timeoutMs bounds and exit codes", () => {
    expect(errorsOf(base({ timeoutMs: 500 }))).toEqual(["timeoutMs must be an integer >= 1000"])
    expect(errorsOf(base({ timeoutMs: 90000000 }))).toEqual([
      "timeoutMs must be at most 86400000 (24 h)",
    ])
    expect(errorsOf(base({ exitCodes: { clean: [0] } }))).toEqual([
      "exitCodes.blocking must be a list of integers 0..255",
    ])
    expect(
      errorsOf(base({ exitCodes: { clean: [0, 1], blocking: [1] }, runtime: "shell" })),
    ).toEqual(["exitCodes: 1 listed as both clean and blocking"])
    expect(errorsOf(base({ exitCodes: { clean: [0], blocking: [1] } }))).toEqual([
      "exitCodes is only legal on the shell runtime",
    ])
  })

  it("checks ports, verdict and mock", () => {
    expect(errorsOf(base({ ports: "sidecar" }))).toEqual([
      'ports must be the literal "config" (or absent, with inputs/outputs declared)',
    ])
    expect(errorsOf(base({ verdict: { filename: "dir/v.json" } }))).toEqual([
      'verdict filename "dir/v.json" must be a plain basename',
    ])
    expect(errorsOf(base({ inputs: [{ id: "await", type: "md" }] }))).toEqual([
      'inputs: port id "await" is reserved — the engine synthesizes the await gate port on every agent node',
    ])
    expect(
      errorsOf(
        base({
          outputs: [{ id: "v", type: "void", extraFiles: [{ kind: "image", glob: "img/*.png" }] }],
        }),
      ),
    ).toEqual(["outputs.v: void ports carry no extraFiles"])
    expect(errorsOf(base({ inputs: [["x"]] }))).toEqual(['inputs: bad port id ""'])
    expect(
      errorsOf(
        base({
          inputs: [
            { id: "a", type: "md" },
            { id: "a", type: "md" },
          ],
        }),
      ),
    ).toEqual(['inputs: duplicate port id "a"'])
    expect(errorsOf(base({ outputs: [{ id: "v", type: "void", filename: "v.md" }] }))).toEqual([
      "outputs.v: void ports carry no filename or store",
    ])
    expect(
      errorsOf(base({ outputs: [{ id: "o", type: "md", filename: "o.md", when: "blocking" }] })),
    ).toEqual(['outputs.o: when "blocking" requires the script to declare verdict: { filename }'])
    expect(
      errorsOf(base({ outputs: [{ id: "o", type: "md", filename: "o.md", store: "elsewhere" }] })),
    ).toEqual(["outputs.o: store must be one of run, project"])
    expect(errorsOf(base({ outputs: [{ id: "o", type: "md" }] }))).toEqual([
      "outputs.o: md outputs require a filename template",
    ])
    expect(
      errorsOf(
        base({
          verdict: { filename: "v.json" },
          outputs: [{ id: "o", type: "md", filename: "o.md", when: "blocking" }],
        }),
      ),
    ).toEqual([])
    expect(
      errorsOf(base({ outputs: [{ id: "o", type: "md", filename: "o.md", when: "later" }] })),
    ).toEqual(["outputs.o: when must be one of always, blocking, clean"])
    expect(
      errorsOf(
        base({
          outputs: [
            { id: "a", type: "md", filename: "x.md" },
            { id: "b", type: "json", filename: "x.md" },
          ],
        }),
      ),
    ).toEqual(['outputs: filename template "x.md" is shared by ports of different types'])
    expect(
      errorsOf(
        base({
          outputs: [{ id: "o", type: "md", filename: "o.md" }],
          mock: { outputs: { missing: { text: "x" } } },
        }),
      ),
    ).toEqual(["mock.outputs.missing: not a declared output port"])
  })

  it("checks config ports mutual exclusion and defaultPorts errors", () => {
    expect(
      errorsOf(base({ ports: "config", inputs: [], defaultPorts: { inputs: [], outputs: [] } })),
    ).toEqual(['ports: "config" and inputs/outputs are mutually exclusive'])
    expect(errorsOf(base({ ports: "config", inputs: undefined, outputs: undefined }))).toEqual([
      "defaultPorts: ports config must be an object { inputs: [...], outputs: [...] }",
    ])
  })
})
