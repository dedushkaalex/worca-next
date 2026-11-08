import { Flag, GlobalFlag } from "effect/cli"

/** Global `--json`: structured (one JSON document) output instead of human text.
 *  Declared as a global setting so it is accepted anywhere in the command tree. */
export const JsonFlag = GlobalFlag.Setting("json")({
  flag: Flag.Boolean("json").pipe(
    Flag.withDefault(false),
    Flag.withDescription("print exactly one JSON document on stdout"),
  ),
})

/** Global `--api-url`: D-CLI-2 resolution (`--api-url` > `WORCA_API_URL` >
 *  `http://127.0.0.1:4317`). Optional; the resolver owns validation. */
export const ApiUrlFlag = GlobalFlag.Setting("api-url")({
  flag: Flag.optional(Flag.String("api-url")).pipe(
    Flag.withDescription("Worca server base URL (overrides WORCA_API_URL)"),
  ),
})
