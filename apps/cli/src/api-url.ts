import { Effect, Option } from "effect"
import { InvalidApiUrlError } from "./errors.ts"

/** D-CLI-2 (frozen): `--api-url`, then `WORCA_API_URL`, then the server's default
 *  `PORT`/legacy UI port. M1 never auto-starts a server. */
export const DEFAULT_API_URL = "http://127.0.0.1:4317"

interface Environment {
  readonly WORCA_API_URL?: string | undefined
}

const isAbsoluteHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value)

    return url.protocol === "http:" || url.protocol === "https:"
  } catch {
    return false
  }
}

const withoutTrailingSlash = (value: string): string =>
  value.endsWith("/") ? value.slice(0, -1) : value

const invalid = (apiUrl: string, source: "flag" | "env"): InvalidApiUrlError =>
  new InvalidApiUrlError({
    apiUrl,
    source,
    message:
      source === "flag"
        ? `--api-url must be an absolute http(s) URL, got ${JSON.stringify(apiUrl)}`
        : `WORCA_API_URL must be an absolute http(s) URL, got ${JSON.stringify(apiUrl)}`,
  })

/** Resolve and validate the base URL. An invalid explicit value is a usage error
 *  (exit 2) BEFORE any request is attempted; the default is always valid. */
export const resolveApiUrl = (
  flag: Option.Option<string>,
  env: Environment = process.env,
): Effect.Effect<string, InvalidApiUrlError> => {
  const explicit = Option.match(flag, {
    onNone: () =>
      env.WORCA_API_URL === undefined || env.WORCA_API_URL === "" ? undefined : env.WORCA_API_URL,
    onSome: (value) => value,
  })

  if (explicit === undefined) {
    return Effect.succeed(DEFAULT_API_URL)
  }

  if (!isAbsoluteHttpUrl(explicit)) {
    return Effect.fail(invalid(explicit, Option.isSome(flag) ? "flag" : "env"))
  }

  return Effect.succeed(withoutTrailingSlash(explicit))
}
