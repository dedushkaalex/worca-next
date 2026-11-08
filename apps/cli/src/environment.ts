import { Context } from "effect"
import type { CliEnvironmentValue } from "./api-url.ts"

/** The CLI's injected environment. Production defaults to `process.env` only
 *  here; commands and tests take the value from this reference. */
export const CliEnvironment = Context.Reference<CliEnvironmentValue>("worca/cli/Environment", {
  defaultValue: () => ({
    WORCA_API_URL: process.env["WORCA_API_URL"],
  }),
})
