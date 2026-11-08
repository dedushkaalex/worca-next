import { readFileSync } from "node:fs"
import { Schema } from "effect"

/** The binary name and the package version (read from this package's manifest,
 *  so `worca --version` never drifts from what pnpm published/installed). */
export const CLI_NAME = "worca"

const PackageManifestSchema = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
})

const manifestPath = new URL("../package.json", import.meta.url)
const manifestText = readFileSync(manifestPath, "utf8")

export const CLI_VERSION: string = Schema.decodeUnknownSync(PackageManifestSchema)(
  JSON.parse(manifestText),
).version
