import { useEvent } from "@siberiacancode/reactuse"
import { useEffect, useRef, useState } from "react"
import { fetchArtifactContent } from "@/modules/http"
import type { Artifact } from "../lib/artifact"
import type { ArtifactContentState } from "../lib/artifact-content"
import { ARTIFACT_TEXT_LIMIT, canViewArtifact } from "../lib/artifact"
import { toRunsError } from "../lib/run-error"

export type { ArtifactContentState } from "../lib/artifact-content"

const initialState = (artifact: Artifact | undefined): ArtifactContentState => {
  if (artifact === undefined) {
    return { kind: "idle" }
  }

  if (!canViewArtifact(artifact)) {
    return {
      kind: "download",
      reason: artifact.byteSize > ARTIFACT_TEXT_LIMIT ? "too-large" : "binary",
    }
  }

  return { kind: "loading" }
}

/** Lazily loads one artifact's text bytes; binary/oversize artifacts stay a
 *  download-only decision. States are keyed by artifact id + retry attempt so a
 *  selection change never needs a synchronous state reset. */
export const useArtifactContent = (
  runId: string,
  artifact: Artifact | undefined,
): { readonly state: ArtifactContentState; readonly retry: () => void } => {
  const [attempt, setAttempt] = useState(0)
  const [states, setStates] = useState<Record<string, ArtifactContentState>>({})
  const mountedRef = useRef(true)
  const artifactId = artifact?.id
  const viewable = artifact === undefined ? false : canViewArtifact(artifact)
  const key = artifactId === undefined ? "" : `${artifactId}:${attempt}`

  const state =
    artifact === undefined ? { kind: "idle" as const } : (states[key] ?? initialState(artifact))

  useEffect(() => {
    mountedRef.current = true

    if (!viewable || artifactId === undefined) {
      return () => {}
    }

    const request = new AbortController()

    void (async () => {
      try {
        const content = await fetchArtifactContent(runId, artifactId, { signal: request.signal })

        if (mountedRef.current && !request.signal.aborted) {
          setStates((current) => ({
            ...current,
            [key]: {
              kind: "ready",
              text: content.text,
              contentType: content.contentType,
              sha256: content.sha256,
            },
          }))
        }
      } catch (cause) {
        if (mountedRef.current && !request.signal.aborted) {
          setStates((current) => ({
            ...current,
            [key]: { kind: "load-error", error: toRunsError(cause) },
          }))
        }
      }
    })()

    return () => {
      mountedRef.current = false
      request.abort()
    }
  }, [artifactId, attempt, key, runId, viewable])

  const retry = useEvent((): void => {
    setAttempt((value) => value + 1)
  })

  return { state, retry }
}
