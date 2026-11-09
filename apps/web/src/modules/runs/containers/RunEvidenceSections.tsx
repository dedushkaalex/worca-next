import { useState } from "react"
import { getWebEnv } from "@/common/config/env"
import { artifactContentUrl } from "@/modules/http"
import { Button } from "@/common/ui/button"
import { ErrorState } from "@/common/ui/error-state"
import type { Artifact } from "../lib/artifact"
import {
  artifactPreviewLabel,
  formatBytes,
  groupArtifacts,
  isDiffArtifact,
  shortSha,
} from "../lib/artifact"
import { ArtifactContentPanel } from "../presentational/ArtifactContentPanel"
import { DiffPre } from "../presentational/DiffPre"
import { useArtifactContent } from "../model/use-artifact-content"
import type { ArtifactContentState } from "../lib/artifact-content"
import { useRunArtifacts } from "../model/use-run-artifacts"
import type { RunArtifactsState } from "../model/use-run-artifacts"

type ArtifactListProps = {
  readonly artifacts: ReadonlyArray<Artifact>
  readonly selectedId: string | undefined
  readonly onSelect: (id: string) => void
}

const ArtifactList = ({ artifacts, selectedId, onSelect }: ArtifactListProps) => (
  <div className="flex flex-col gap-3">
    {groupArtifacts(artifacts).map((group) => (
      <div key={group.nodeExecutionId ?? "run-level"} className="flex flex-col gap-1">
        <h3 className="text-body-strong text-foreground">{group.nodeExecutionId ?? "Run-level"}</h3>
        <ul className="flex flex-col">
          {group.artifacts.map((artifact) => (
            <li key={artifact.id}>
              <button
                type="button"
                aria-pressed={artifact.id === selectedId}
                onClick={() => {
                  onSelect(artifact.id)
                }}
                className="flex w-full flex-wrap items-center justify-between gap-2 rounded-sm border-b border-border px-1 py-2 text-left last:border-b-0 aria-pressed:bg-surface aria-pressed:text-foreground"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="text-body-strong text-foreground">
                    {artifact.kind} · attempt {artifact.attempt}
                  </span>
                  <span className="text-caption text-muted-foreground">
                    {artifact.mediaType ?? "unknown type"} · {formatBytes(artifact.byteSize)} ·{" "}
                    {shortSha(artifact.sha256)}
                  </span>
                </span>
                <span className="text-meta text-muted-foreground">
                  {artifactPreviewLabel(artifact)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    ))}
  </div>
)

type ArtifactsBodyProps = {
  readonly state: RunArtifactsState
  readonly refresh: () => void
  readonly selectedId: string | undefined
  readonly onSelect: (id: string) => void
  readonly runId: string
  readonly content: { readonly state: ArtifactContentState; readonly retry: () => void }
}

const ArtifactsBody = ({
  state,
  refresh,
  selectedId,
  onSelect,
  runId,
  content,
}: ArtifactsBodyProps) => {
  if (state.kind === "loading") {
    return <p className="text-meta text-muted-foreground">Loading artifacts…</p>
  }

  if (state.kind === "load-error") {
    return (
      <ErrorState
        role="alert"
        title="Could not load artifacts."
        description={state.error.message}
        note="Nothing changed."
        code={state.error.code}
        details={state.error.detail}
        onRetry={refresh}
      />
    )
  }

  const selected =
    state.artifacts.find((artifact) => artifact.id === selectedId) ?? state.artifacts[0]

  if (selected === undefined) {
    return <p className="text-meta text-muted-foreground">No artifacts yet.</p>
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <ArtifactList artifacts={state.artifacts} selectedId={selected.id} onSelect={onSelect} />
      <div className="flex flex-col gap-2">
        <h3 className="text-body-strong text-foreground">
          {selected.kind} · {shortSha(selected.sha256)}
        </h3>
        <ArtifactContentPanel
          artifact={selected}
          state={content.state}
          downloadUrl={artifactContentUrl(runId, selected.id)}
          onRetry={content.retry}
        />
      </div>
    </div>
  )
}

const ChangesBlock = ({
  artifact,
  runId,
  providedContent,
}: {
  readonly artifact: Artifact | undefined
  readonly runId: string
  readonly providedContent:
    | { readonly state: ArtifactContentState; readonly retry: () => void }
    | undefined
}) => {
  const own = useArtifactContent(runId, providedContent === undefined ? artifact : undefined)
  const content = providedContent ?? own

  if (artifact === undefined) {
    return null
  }

  return (
    <section aria-labelledby="run-changes-heading" className="flex flex-col gap-3">
      <h2 id="run-changes-heading" className="text-heading text-foreground">
        Changes
      </h2>
      {content.state.kind === "loading" ? (
        <p className="text-meta text-muted-foreground">Loading diff…</p>
      ) : null}
      {content.state.kind === "load-error" ? (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-body-strong text-status-danger-ink">Could not load the diff.</p>
          <p className="text-meta text-muted-foreground">{content.state.error.message}</p>
          <Button variant="secondary" size="sm" onClick={content.retry}>
            Try again
          </Button>
        </div>
      ) : null}
      {content.state.kind === "download" ? (
        <div className="flex flex-col gap-2">
          <p className="text-meta text-muted-foreground">
            The diff is too large to render inline — download it instead.
          </p>
          <a
            href={artifactContentUrl(runId, artifact.id)}
            download
            className="inline-flex min-h-9 items-center justify-center rounded-sm border border-border px-3 text-body-strong text-foreground"
          >
            Download diff
          </a>
        </div>
      ) : null}
      {content.state.kind === "ready" ? <DiffPre text={content.state.text} /> : null}
    </section>
  )
}

/** Artifacts list + safe content viewer and the Changes/diff section (only when
 *  a `diff` artifact exists). One artifacts poll feeds both sections. */
export const RunEvidenceSections = ({
  runId,
  active,
}: {
  readonly runId: string
  readonly active: boolean
}) => {
  const interval = getWebEnv().runDetailPollIntervalMs

  const { state, refresh } = useRunArtifacts(
    runId,
    interval === undefined ? { active } : { active, intervalMs: interval },
  )

  const [selectedId, setSelectedId] = useState<string | undefined>()
  const artifacts = state.kind === "ready" ? state.artifacts : []
  const selected = artifacts.find((artifact) => artifact.id === selectedId) ?? artifacts[0]
  const content = useArtifactContent(runId, selected)
  const diff = artifacts.find((artifact) => isDiffArtifact(artifact))

  return (
    <>
      <section aria-labelledby="run-artifacts-heading" className="flex flex-col gap-3">
        <h2 id="run-artifacts-heading" className="text-heading text-foreground">
          Artifacts
        </h2>
        <div aria-busy={state.kind === "loading"} className="min-h-16">
          <ArtifactsBody
            state={state}
            refresh={refresh}
            selectedId={selectedId}
            onSelect={(id) => {
              setSelectedId(id)
            }}
            runId={runId}
            content={content}
          />
        </div>
      </section>
      <ChangesBlock
        artifact={diff}
        runId={runId}
        providedContent={diff !== undefined && diff.id === selected?.id ? content : undefined}
      />
    </>
  )
}
