#!/usr/bin/env node
/* eslint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access -- plain Node launcher; repo TypeScript types do not apply to this .mjs */
// Dev/source-run wrapper: the CLI is TypeScript executed with Node's type
// stripping (no bundle artifact yet). An installed `worca` bin goes through here
// so importing the package's library entry never starts the runtime.
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const entry = fileURLToPath(new URL("../src/main.ts", import.meta.url))

const result = spawnSync(
  process.execPath,
  ["--experimental-strip-types", entry, ...process.argv.slice(2)],
  { stdio: "inherit" },
)

process.exit(result.status ?? 1)
