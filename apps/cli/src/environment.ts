import { Context } from "effect"

/** The environment surface the CLI reads. It is a reference so commands stay
 *  pure functions of an injected value and tests never depend on the ambient
 *  `process.env` (only the production default reads it). */
export interface CliEnvironmentValue {
  readonly WORCA_API_URL?: string | undefined
}

export const CliEnvironment = Context.Reference<CliEnvironmentValue>("worca/cli/Environment", {
  defaultValue: () => ({
    WORCA_API_URL: process.env["WORCA_API_URL"],
  }),
})
