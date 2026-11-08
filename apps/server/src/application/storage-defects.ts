import type { MappedSqlError } from "@worca-next/db"
import { Effect } from "effect"

/** Log the cause before dying, so a 500 is diagnosable (no silent defects). */
export const storageDefect = (error: MappedSqlError): Effect.Effect<never> =>
  Effect.logError(error).pipe(Effect.flatMap(() => Effect.die(error)))

/** Every storage failure is a server defect (500 at the edge), never a
 *  client-shaped envelope. One combinator so use cases expose domain failures
 *  only and no API adapter has to know the SQL error tags. */
/** Log + die for a non-SQL fault from a repository's wider error channel. */
export const storageFault = (error: unknown): Effect.Effect<never> =>
  Effect.logError(error).pipe(Effect.flatMap(() => Effect.die(error)))

export const storage = <A>(effect: Effect.Effect<A, MappedSqlError>): Effect.Effect<A> =>
  effect.pipe(
    Effect.catchTags({
      CheckViolationError: storageDefect,
      ConnectionFailureError: storageDefect,
      ForeignKeyViolationError: storageDefect,
      NotNullViolationError: storageDefect,
      UnexpectedSqlError: storageDefect,
      UniqueViolationError: storageDefect,
    }),
  )
