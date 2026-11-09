import { Button } from "@/common/ui/button"
import type { Artifact } from "../lib/artifact"
import { formatBytes, isDiffArtifact, isJsonArtifact } from "../lib/artifact"
import type { ArtifactContentState } from "../lib/artifact-content"
import { DiffPre } from "./DiffPre"

const prettyJson = (text: string): string => {
  try {
    return JSON.stringify(JSON.parse(text) as unknown, null, 2)
  } catch {
    return text
  }
}

const Pre = ({ text, label }: { readonly text: string; readonly label: string }) => (
  <pre
    aria-label={label}
    className="max-h-96 overflow-auto whitespace-pre-wrap rounded-sm border border-border bg-surface p-3 text-caption"
  >
    {text}
  </pre>
)

const DownloadArtifact = ({
  artifact,
  url,
  reason,
}: {
  readonly artifact: Artifact
  readonly url: string
  readonly reason: "binary" | "too-large"
}) => (
  <div className="flex flex-col gap-2">
    <p className="text-meta text-muted-foreground">
      {reason === "too-large"
        ? "This artifact is larger than 2 MiB — download it instead of viewing."
        : "This artifact is binary — download it to inspect."}
    </p>
    <a
      href={url}
      download
      className="inline-flex min-h-9 items-center justify-center rounded-sm border border-border px-3 text-body-strong text-foreground"
    >
      Download {artifact.kind} ({formatBytes(artifact.byteSize)})
    </a>
  </div>
)

export type ArtifactContentPanelProps = {
  readonly artifact: Artifact
  readonly state: ArtifactContentState
  readonly downloadUrl: string
  readonly onRetry: () => void
}

/** One selected artifact's safe content: text/JSON/diff in `<pre>`, binaries
 *  only as a download (no `dangerouslySetInnerHTML` anywhere). */
export const ArtifactContentPanel = ({
  artifact,
  state,
  downloadUrl,
  onRetry,
}: ArtifactContentPanelProps) => {
  if (state.kind === "download") {
    return <DownloadArtifact artifact={artifact} url={downloadUrl} reason={state.reason} />
  }

  if (state.kind === "idle") {
    return null
  }

  if (state.kind === "loading") {
    return <p className="text-meta text-muted-foreground">Loading content…</p>
  }

  if (state.kind === "load-error") {
    return (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="text-body-strong text-status-danger-ink">Could not load this artifact.</p>
        <p className="text-meta text-muted-foreground">{state.error.message}</p>
        <p className="text-meta text-muted-foreground">Nothing changed.</p>
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </div>
    )
  }

  if (isDiffArtifact(artifact)) {
    return <DiffPre text={state.text} />
  }

  if (isJsonArtifact(artifact)) {
    return <Pre text={prettyJson(state.text)} label={`${artifact.kind} JSON`} />
  }

  return <Pre text={state.text} label={`${artifact.kind} content`} />
}
