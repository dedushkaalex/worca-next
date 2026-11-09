import { GraphTemplateSchema, encodeWorkflowTemplate } from "@worca-next/contracts"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { CheckViolationError, mapSqlError, RowNotFoundError, type MappedSqlError } from "./rows.ts"
import { InvalidWorkflowInputError, WorkflowsRepository } from "./workflows-repository.ts"
import type { WorkflowDraft } from "./workflows-row.ts"

const invalid = (kind: "graph" | "name" | "times", message: string): InvalidWorkflowInputError =>
  new InvalidWorkflowInputError({ kind, message })

const mapTimesCheck = (error: MappedSqlError): MappedSqlError | InvalidWorkflowInputError =>
  error instanceof CheckViolationError && error.constraint === "workflows_times_ordered"
    ? invalid("times", `workflow updated_at is before the stored created_at: ${error.message}`)
    : error

/** Prepare the canonical write values the same way `WorkflowsRepository` does:
 *  a validated name, a `GraphTemplate`-decoded graph and its canonical JSON. */
const prepareWrite = (
  draft: WorkflowDraft,
): Effect.Effect<
  { readonly name: string; readonly canonical: unknown },
  InvalidWorkflowInputError
> =>
  Effect.gen(function* () {
    const name = yield* Schema.decodeEffect(Schema.NonEmptyString)(draft.name).pipe(
      Effect.mapError((error) =>
        invalid("name", `workflow name must be non-empty: ${error.message}`),
      ),
    )

    const typed = yield* Schema.decodeUnknownEffect(GraphTemplateSchema)(draft.graph).pipe(
      Effect.mapError((error) =>
        invalid("graph", `workflow graph is not a GraphTemplate: ${error.message}`),
      ),
    )

    const canonical = yield* Effect.try({
      try: () => encodeWorkflowTemplate(typed),
      catch: (cause) => invalid("graph", `workflow graph is not JSON-encodable: ${String(cause)}`),
    })

    return { name, canonical }
  })

/** Optimistic concurrency is its own write path (T3.4's CAS by `updated_at`):
 *  the T2.3 repository stays unchanged, and callers that need compare-and-set
 *  depend on this service instead. */
export class WorkflowsCasRepository extends Context.Service<
  WorkflowsCasRepository,
  {
    /** `false` means another writer changed the row since `expectedUpdatedAt`. */
    readonly updateIfUnchanged: (
      draft: WorkflowDraft,
      expectedUpdatedAt: DateTime.Utc,
    ) => Effect.Effect<boolean, MappedSqlError | InvalidWorkflowInputError | RowNotFoundError>
  }
>()("worca-next/db/WorkflowsCasRepository") {
  static readonly layer = Layer.effect(
    WorkflowsCasRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      const updateIfUnchanged = Effect.fn("WorkflowsCasRepository.updateIfUnchanged")(
        (draft: WorkflowDraft, expectedUpdatedAt: DateTime.Utc) =>
          Effect.gen(function* () {
            const prepared = yield* prepareWrite(draft)

            const rows = yield* sql`
            UPDATE workflows
            SET name = ${prepared.name},
                graph = ${JSON.stringify(prepared.canonical)}::jsonb,
                updated_at = ${DateTime.formatIso(draft.updatedAt)}
            WHERE id = ${draft.id} AND updated_at = ${DateTime.formatIso(expectedUpdatedAt)}
            RETURNING id
          `.pipe(Effect.mapError(mapSqlError), Effect.mapError(mapTimesCheck))

            return rows.length > 0
          }),
      )

      return WorkflowsCasRepository.of({ updateIfUnchanged })
    }),
  )

  /** Memory implementation on top of `WorkflowsRepository.layerMemory`: load,
   *  compare the stored `updated_at`, then reuse the repository's own validated
   *  update so both implementations accept exactly the same drafts. */
  static readonly layerMemory = Layer.effect(
    WorkflowsCasRepository,
    Effect.gen(function* () {
      const repository = yield* WorkflowsRepository

      const updateIfUnchanged = Effect.fn("WorkflowsCasRepository.updateIfUnchanged")(
        (draft: WorkflowDraft, expectedUpdatedAt: DateTime.Utc) =>
          Effect.gen(function* () {
            const found = yield* repository.findById(draft.id)

            if (Option.isNone(found)) {
              return yield* new RowNotFoundError({ table: "workflows" })
            }

            if (
              DateTime.toEpochMillis(found.value.updatedAt) !==
              DateTime.toEpochMillis(expectedUpdatedAt)
            ) {
              return false
            }

            yield* repository.update(draft)

            return true
          }),
      )

      return WorkflowsCasRepository.of({ updateIfUnchanged })
    }),
  )
}
