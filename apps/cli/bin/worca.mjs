#!/usr/bin/env node
/* eslint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access, typescript/no-unsafe-return, typescript/strict-boolean-expressions, typescript/no-unsafe-argument -- plain Node launcher; repo TypeScript types do not apply to this .mjs */
// Dev/source-run wrapper: the CLI is TypeScript executed with Node's type
// stripping (no bundle artifact yet). An installed `worca` bin goes through here
// so importing the package's library entry never starts the runtime. Signals are
// forwarded to the child, which owns the exit codes (SIGTERM → 143, SIGINT → 130).
import { spawn } from "node:child_process"
import { constants } from "node:os"
import { fileURLToPath } from "node:url"

const entry = fileURLToPath(new URL("../src/main.ts", import.meta.url))

const child = spawn(
  process.execPath,
  ["--experimental-strip-types", entry, ...process.argv.slice(2)],
  { stdio: "inherit" },
)

const forward = (signal) => () => {
  child.kill(signal)
}

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, forward(signal))
}

child.on("error", () => process.exit(1))

child.on("exit", (code, signal) => {
  if (signal !== null) {
    process.exit(128 + (constants.signals[signal] ?? 0))
  }

  process.exit(code ?? 1)
})
