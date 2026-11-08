import { CliOutput } from "effect/cli"
import { Console, Effect } from "effect"

const formatter = CliOutput.defaultFormatter({ colors: false })

/** stdout carries data (help documents, version), stderr carries diagnostics.
 *  A parse/validation failure prints a concise error + hint to stderr instead of
 *  the full help document on stdout (frozen CLI contract §2.1). */
export const CliPresenter: CliOutput.Presenter = {
  present: (event) =>
    Effect.gen(function* () {
      if (event["_tag"] === "Help") {
        return yield* Console.log(formatter.formatHelpDoc(event.helpDoc))
      }

      if (event["_tag"] === "Version") {
        return yield* Console.log(formatter.formatVersion(event.name, event.version))
      }

      const detail = formatter.formatErrors(event.errors).trim()

      return yield* Console.error(`worca: ${detail}\nsee: worca help`)
    }),
}
