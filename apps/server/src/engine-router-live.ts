import {
  mockEngineLive,
  OmpEngineLive,
  guardrailsEnvWarning,
  guardrailsModeOf,
  type EngineAdapter,
} from "@worca-next/engines"
import { engineRouterLive } from "@worca-next/execution"
import type { RunsRepository } from "@worca-next/db"
import { Effect, Layer } from "effect"
import { ompConfigForServerRun } from "./omp-run-config.ts"
import { GuardrailModes, guardrailModesLayer } from "./guardrail-registry.ts"

/** Per-run engine dispatch: `runs.engine` pins mock or the real OMP adapter. The
 *  per-run guardrail set comes from the `GuardrailModes` service (provided by the
 *  composition root, not a module singleton). */
/** The mock workflow node must end with the mandatory outcome block, otherwise
 *  every mock workflow run fails with MISSING_OUTCOME. Prompt-only runs ignore it. */
const MOCK_WORKFLOW_OUTCOME = '```json\n{"outcome":"done","summary":"mock run"}\n```'

const MockWorkflowEngineLive = mockEngineLive({ message: MOCK_WORKFLOW_OUTCOME })

export const EngineRouterLive: Layer.Layer<EngineAdapter, never, GuardrailModes | RunsRepository> =
  Layer.unwrap(
    Effect.gen(function* () {
      const guardrails = yield* GuardrailModes

      return engineRouterLive({
        mock: MockWorkflowEngineLive,
        omp: OmpEngineLive,
        ompConfig: (runId) =>
          ompConfigForServerRun(runId, guardrails.lookup(runId), {
            env: process.env,
            baseCwd: process.cwd(),
          }),
      })
    }),
  )

/** The server default guardrail mode from the environment. */
export const envGuardrails = guardrailsModeOf(undefined, process.env["WORCA_OMP_GUARDRAILS"])

/** One startup warning for a typo'd `WORCA_OMP_GUARDRAILS` (it falls back to
 *  `normal`, which must not be silent). */
export const GuardrailsEnvWarning = Layer.effectDiscard(
  Effect.suspend(() => {
    const warning = guardrailsEnvWarning(process.env["WORCA_OMP_GUARDRAILS"])

    return warning === undefined ? Effect.void : Effect.logWarning(warning)
  }),
)

export const GuardrailModesLive = guardrailModesLayer(envGuardrails)
