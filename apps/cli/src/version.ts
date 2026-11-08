import { readFileSync } from "node:fs"
import { Effect, Schema } from "effect"

/** The binary name and the package version. The manifest is read lazily (a
 *  module-load throw would crash with a stack trace, §1.3) and surfaced as a
 *  typed failure the CLI prints as a one-line diagnostic. */
export const CLI_NAME = "worca"

const PackageManifestSchema = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
})

export class VersionReadError extends Schema.TaggedError<
  VersionReadError,
  { readonly brand: unique symbol }
>()("VersionReadError", {
  message: Schema.String,
}) {}

let cachedVersion: string | undefined

const readVersion = (): string => {
  const manifestText = readFileSync(new URL("../package.json", import.meta.url), "utf8")

  return Schema.decodeUnknownSync(PackageManifestSchema)(JSON.parse(manifestText)).version
}

/** Lazy, typed version lookup (cached after the first successful read). */
export const cliVersion: Effect.Effect<string, VersionReadError> = Effect.suspend(() => {
  if (cachedVersion !== undefined) {
    return Effect.succeed(cachedVersion)
  }

  return Effect.try({
    try: readVersion,
    catch: (cause) =>
      new VersionReadError({ message: `cannot read the CLI version: ${String(cause)}` }),
  }).pipe(
    Effect.tap((version) =>
      Effect.sync(() => {
        cachedVersion = version
      }),
    ),
  )
})
