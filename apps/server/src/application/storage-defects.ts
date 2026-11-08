import type { MappedSqlError } from "@worca-next/db"
import { Effect } from "effect"

const sqlDefect = (error: MappedSqlError): Effect.Effect<never> =>
  Effect.logError(error).pipe(Effect.flatMap(() => Effect.die(error)))

/** Every storage failure is a server defect (500 at the edge), never a
 *  client-shaped envelope. One combinator so use cases expose domain failures
 *  only and no API adapter has to know the SQL error tags. */
export const storage = <A>(effect: Effect.Effect<A, MappedSqlError>): Effect.Effect<A> =>
  effect.pipe(
    Effect.catchTags({
      CheckViolationError: sqlDefect,
      ConnectionFailureError: sqlDefect,
      ForeignKeyViolationError: sqlDefect,
      NotNullViolationError: sqlDefect,
      UnexpectedSqlError: sqlDefect,
      UniqueViolationError: sqlDefect,
    }),
  )
