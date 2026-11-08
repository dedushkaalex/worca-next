#!/usr/bin/env node
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { CliConfig, CliOutput, GlobalFlag } from "effect/cli"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { rootCommand } from "./command.ts"
import { ExitCodeError } from "./errors.ts"
import { EXIT_CODES } from "./exit-codes.ts"
import { CliPresenter } from "./presenter.ts"
import { runCli } from "./run.ts"
import { cliTeardown, installSigtermHandler } from "./signals.ts"

installSigtermHandler(process, (code) => process.exit(code))

/** Only `--help` stays a built-in global; `--wizard`/`--completions`/
 *  `--log-level` are not part of the CLI contract yet, so they are disabled.
 *  `--version` is handled by `runCli` so it respects `--json` consistently. */
const CliLayer = Layer.mergeAll(
  CliConfig.layer({ builtIns: [GlobalFlag.Help] }),
  CliOutput.layerPresenter(CliPresenter),
)

const NodeLayer = Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer)

const program = runCli(rootCommand, process.argv.slice(2)).pipe(
  Effect.flatMap((code) =>
    code === EXIT_CODES.success ? Effect.void : Effect.fail(new ExitCodeError({ code })),
  ),
  // eslint-disable-next-line effecttsgo/strict-effect-provide -- application entry point: this is the one place layers are composed
  Effect.provide(Layer.mergeAll(NodeLayer, CliLayer)),
)

NodeRuntime.runMain(program, { teardown: cliTeardown })
