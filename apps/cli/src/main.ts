#!/usr/bin/env node
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { rootCommand } from "./command.ts"
import { ExitCodeError } from "./errors.ts"
import { EXIT_CODES } from "./exit-codes.ts"
import { runCli } from "./run.ts"

const NodeLayer = Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer)

const program = runCli(rootCommand, process.argv.slice(2)).pipe(
  Effect.flatMap((code) =>
    code === EXIT_CODES.success ? Effect.void : Effect.fail(new ExitCodeError({ code })),
  ),
  // eslint-disable-next-line effecttsgo/strict-effect-provide -- application entry point: this is the one place layers are composed
  Effect.provide(NodeLayer),
)

NodeRuntime.runMain(program)
