import { Effect, Option } from "effect"
import { InvalidApiUrlError } from "./errors.ts"

/** D-CLI-2 (frozen): `--api-url`, then `WORCA_API_URL`, then the server's default
 *  `PORT`/legacy UI port. M1 never auto-starts a server. */
export const DEFAULT_API_URL = "http://127.0.0.1:4317"

/** The environment surface the CLI reads (injected as a `CliEnvironment`
 *  reference, so tests never depend on the ambient `process.env`). */
export interface CliEnvironmentValue {
  readonly WORCA_API_URL?: string | undefined
  /** Internal knobs for bounded requests and the run watch; tests shorten them. */
  readonly requestTimeoutMillis?: number | undefined
  readonly runPollIntervalMillis?: number | undefined
  readonly runTimeoutMillis?: number | undefined
  readonly runCancelWaitMillis?: number | undefined
}

const TRIM_SLASHES = /\/+$/u

/** Redact credentials/query/fragment from any value we might echo in a message:
 *  a usage error must never leak a secret typed into `--api-url`. */
const redacted = (value: string): string => {
  try {
    const url = new URL(value)

    return `${url.origin}${url.pathname.replace(TRIM_SLASHES, "")}`
  } catch {
    return "<invalid URL>"
  }
}

const normalized = (value: string): string | undefined => {
  try {
    const url = new URL(value)

    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return undefined
    }

    if (url.username !== "" || url.password !== "") {
      return undefined
    }

    // The API base is an origin + optional path prefix; query/fragment are not
    // part of it and `${base}${path}` must stay a valid URL join.
    if (url.search !== "" || url.hash !== "") {
      return undefined
    }

    return `${url.origin}${url.pathname.replace(TRIM_SLASHES, "")}`
  } catch {
    return undefined
  }
}

const invalid = (value: string, source: "flag" | "env"): InvalidApiUrlError => {
  const option = source === "flag" ? "--api-url" : "WORCA_API_URL"

  return new InvalidApiUrlError({
    apiUrl: redacted(value),
    source,
    message: `${option} must be an absolute http(s) URL without credentials, query or fragment, got ${JSON.stringify(redacted(value))}`,
  })
}

/** Resolve and validate the base URL. An invalid explicit value is a usage error
 *  (exit 2) BEFORE any request is attempted; the default is always valid. */
export const resolveApiUrl = (
  flag: Option.Option<string>,
  env: CliEnvironmentValue,
): Effect.Effect<string, InvalidApiUrlError> => {
  const explicit = Option.match(flag, {
    onNone: () =>
      env.WORCA_API_URL === undefined || env.WORCA_API_URL === "" ? undefined : env.WORCA_API_URL,
    onSome: (value) => value,
  })

  if (explicit === undefined) {
    return Effect.succeed(DEFAULT_API_URL)
  }

  const apiUrl = normalized(explicit)

  return apiUrl === undefined
    ? Effect.fail(invalid(explicit, Option.isSome(flag) ? "flag" : "env"))
    : Effect.succeed(apiUrl)
}

/** `http://host` + `/api/health` — the base never has a trailing slash after
 *  normalization, so this is a plain join with no double/single slash surprises. */
export const endpointUrl = (apiUrl: string, path: string): string => `${apiUrl}${path}`
