import type { RunsError } from "./run-error"

/** Viewer state for one artifact's bytes; defined in `lib/` so presentational
 *  components never import `model/`. */
export type ArtifactContentState =
  | { readonly kind: "idle" }
  | { readonly kind: "download"; readonly reason: "binary" | "too-large" }
  | { readonly kind: "loading" }
  | { readonly kind: "load-error"; readonly error: RunsError }
  | {
      readonly kind: "ready"
      readonly text: string
      readonly contentType: string
      readonly sha256: string | undefined
    }
