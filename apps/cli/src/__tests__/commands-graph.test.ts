import { readFileSync } from "node:fs"
import { assert, layer } from "@effect/vitest"
import { GraphTemplateSchema } from "@worca-next/contracts"
import { validateGraph } from "@worca-next/domain"
import { Effect, Option, Schema } from "effect"
import { EXIT_CODES } from "../exit-codes.ts"
import { portsFromMetadata } from "../graph-validate.ts"
import { parsedJson, runCase, TestEnv } from "./test-harness.ts"

const fixture = (name: string): string =>
  readFileSync(new URL(`../../fixtures/graph/${name}`, import.meta.url), "utf8")

const ValidationSummary = Schema.Struct({
  ok: Schema.Boolean,
  errors: Schema.Array(Schema.Struct({ code: Schema.String })),
})

const codesOf = (body: { readonly errors: ReadonlyArray<{ readonly code: string }> }) =>
  body.errors.map((issue) => issue.code)

layer(TestEnv)("worca graph validate", (suite) => {
  suite.effect("valid fixture prints ok and exits 0", () =>
    Effect.gen(function* () {
      const result = yield* runCase(
        ["graph", "validate", "/f/valid.json"],
        {},
        {
          files: { "/f/valid.json": fixture("valid.json") },
        },
      )

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.strictEqual(result.stdout, "/f/valid.json: ok")
      assert.deepStrictEqual(result.requests, [])
    }),
  )

  suite.effect("--json deep-equals validateGraph for the same fixture (no network)", () =>
    Effect.gen(function* () {
      const text = fixture("v12.json")
      const template = yield* Schema.decodeUnknownEffect(GraphTemplateSchema)(JSON.parse(text))
      const portsFn = yield* portsFromMetadata({ allowUnplaceable: false }, template.nodes)
      const expected = validateGraph(template, portsFn, { allowUnplaceable: false })
      const result = yield* runCase(
        ["graph", "validate", "/f/v12.json", "--json"],
        {},
        { files: { "/f/v12.json": text } },
      )

      assert.deepStrictEqual(parsedJson(result.stdout), expected)
      assert.deepStrictEqual(result.requests, [])
    }),
  )

  suite.effect("V5 fixture exits 1 and --json returns the validator result", () =>
    Effect.gen(function* () {
      const human = yield* runCase(
        ["graph", "validate", "/f/v5.json"],
        {},
        {
          files: { "/f/v5.json": fixture("v5.json") },
        },
      )
      const json = yield* runCase(
        ["graph", "validate", "/f/v5.json", "--json"],
        {},
        {
          files: { "/f/v5.json": fixture("v5.json") },
        },
      )

      assert.strictEqual(human.code, EXIT_CODES.failure)
      assert.include(human.stdout, "errors")
      assert.include(human.stdout, "V5")

      const decoded = Schema.decodeUnknownOption(ValidationSummary)(parsedJson(json.stdout))

      assert.isTrue(Option.isSome(decoded))

      if (Option.isNone(decoded)) {
        return
      }

      assert.isFalse(decoded.value.ok)
      assert.include(codesOf(decoded.value), "V5")
    }),
  )

  suite.effect("V12 fixture reports the flow-card arity error", () =>
    Effect.gen(function* () {
      const result = yield* runCase(
        ["graph", "validate", "/f/v12.json", "--json"],
        {},
        {
          files: { "/f/v12.json": fixture("v12.json") },
        },
      )

      assert.strictEqual(result.code, EXIT_CODES.failure)
      assert.include(result.stdout, "V12")
    }),
  )

  suite.effect("malformed JSON exits 2 and names the file", () =>
    Effect.gen(function* () {
      const result = yield* runCase(
        ["graph", "validate", "/f/bad.json"],
        {},
        {
          files: { "/f/bad.json": fixture("malformed.json.txt") },
        },
      )

      assert.strictEqual(result.code, EXIT_CODES.usage)
      assert.include(result.stderr, "is not valid JSON")
      assert.strictEqual(result.stdout, "")
    }),
  )

  suite.effect("stdin input works via --file-style '-'", () =>
    Effect.gen(function* () {
      const result = yield* runCase(
        ["graph", "validate", "-"],
        {},
        {
          stdin: fixture("valid.json"),
        },
      )

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.strictEqual(result.stdout, "-: ok")
    }),
  )

  suite.effect("a keyed node without --agents reports the unresolved-ports V4 issue", () =>
    Effect.gen(function* () {
      const graph = {
        version: 2,
        nodes: [
          { id: "n_task", kind: "task", x: 0, y: 0 },
          { id: "n_agent", kind: "agent", key: "missing", x: 10, y: 0 },
          { id: "n_end", kind: "end", x: 20, y: 0 },
        ],
        wires: [
          {
            id: "w1",
            from: { node: "n_task", port: "task" },
            to: { node: "n_agent", port: "in1" },
          },
        ],
      }
      const result = yield* runCase(
        ["graph", "validate", "/f/keyed.json", "--json"],
        {},
        {
          files: { "/f/keyed.json": JSON.stringify(graph) },
        },
      )

      assert.strictEqual(result.code, EXIT_CODES.failure)
      assert.include(result.stdout, "V4")
    }),
  )

  suite.effect("missing argument and unknown flag exit 2", () =>
    Effect.gen(function* () {
      const missing = yield* runCase(["graph", "validate"])
      const unknown = yield* runCase(["graph", "validate", "/f/x.json", "--nope"], {})

      assert.strictEqual(missing.code, EXIT_CODES.usage)
      assert.strictEqual(unknown.code, EXIT_CODES.usage)
    }),
  )
})
