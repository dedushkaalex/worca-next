import type { RestRequestConfig } from "mock-config-server"
import { artifactById, artifactContentOf, listArtifacts, listEvents } from "./store"
import { notFoundBody, wireArtifacts, wireError, wireEvents } from "./fixtures"

const idOf = (params: Record<string, string | undefined>): string => params["id"] ?? ""

const numberParam = (value: unknown): number | undefined => {
  const parsed = Number(value)

  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined
}

export const RUN_EVENTS: RestRequestConfig = {
  method: "get",
  path: "/runs/:id/events",
  routes: [
    {
      data: (request) => {
        const after = numberParam(request.query["after"])
        const limit = numberParam(request.query["limit"])

        return listEvents(idOf(request.params), after, limit ?? 50) ?? null
      },
      interceptors: {
        response: (data, { request, setStatusCode }) => {
          if (data !== null) {
            return wireEvents(data)
          }

          setStatusCode(404)

          return wireError(notFoundBody(idOf(request.params)))
        },
      },
    },
  ],
}

export const RUN_ARTIFACTS: RestRequestConfig = {
  method: "get",
  path: "/runs/:id/artifacts",
  routes: [
    {
      data: (request) => listArtifacts(idOf(request.params)) ?? null,
      interceptors: {
        response: (data, { request, setStatusCode }) => {
          if (data !== null) {
            return wireArtifacts(data)
          }

          setStatusCode(404)

          return wireError(notFoundBody(idOf(request.params)))
        },
      },
    },
  ],
}

type ContentPayload = {
  readonly artifact: NonNullable<ReturnType<typeof artifactById>>
  readonly text: string
}

export const RUN_ARTIFACT_CONTENT: RestRequestConfig = {
  method: "get",
  path: "/runs/:id/artifacts/:artifactId/content",
  routes: [
    {
      data: (request): ContentPayload | null => {
        const runId = idOf(request.params)
        const artifact = artifactById(runId, request.params["artifactId"] ?? "")
        const text = artifactContentOf(runId, artifact?.id ?? "")

        return artifact === undefined || text === undefined ? null : { artifact, text }
      },
      interceptors: {
        response: (data, { request, setHeader, setStatusCode }) => {
          if (data === null) {
            setStatusCode(404)

            return wireError(notFoundBody(idOf(request.params)))
          }

          setHeader("content-type", data.artifact.mediaType ?? "application/octet-stream")

          setHeader(
            "content-disposition",
            `inline; filename="${data.artifact.kind}-${data.artifact.id}.txt"`,
          )

          setHeader("x-worca-sha256", data.artifact.sha256)
          setHeader("x-worca-mock-encoded", "1")

          return data.text
        },
      },
    },
  ],
}

export const RUN_EVIDENCE_ROUTES: ReadonlyArray<RestRequestConfig> = [
  RUN_EVENTS,
  RUN_ARTIFACTS,
  RUN_ARTIFACT_CONTENT,
]
