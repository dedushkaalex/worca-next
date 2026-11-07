import { DateTime, Schema } from "effect"
import { Run, RunId } from "./run.ts"

/** Create a queued run. Pure: id and clock are injected, so tests are stable. */
export const newRun = (
  prompt: string,
  options: { readonly id?: RunId; readonly now?: DateTime.Utc } = {},
): Run => {
  const id = options.id ?? Schema.decodeSync(RunId)(crypto.randomUUID())
  const createdAt = options.now ?? DateTime.nowUnsafe()

  return new Run({ id, prompt, status: "queued", createdAt })
}
