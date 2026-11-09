import {
  API_ERROR_CODES,
  API_ERROR_STATUS_BY_CODE,
  ApiErrorEnvelope,
  HealthSchema,
  InstanceIdentitySchema,
  RUN_STATUSES,
  RunDtoSchema,
} from "@worca-next/contracts"
import type { RunDto } from "@worca-next/contracts"
import { DateTime, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  MOCK_HEALTH,
  MOCK_IDENTITY,
  badRequestBody,
  buildRunDto,
  conflictBody,
  internalBody,
  notFoundBody,
  toggleErrorBody,
  toggleErrorStatus,
  wireError,
  wireHealth,
  wireIdentity,
  wireRun,
  wireRuns,
} from "../fixtures"

const decodeRun = Schema.decodeUnknownSync(Schema.toCodecJson(RunDtoSchema))
const decodeRuns = Schema.decodeUnknownSync(Schema.toCodecJson(Schema.Array(RunDtoSchema)))
const decodeHealth = Schema.decodeUnknownSync(Schema.toCodecJson(HealthSchema))
const decodeIdentity = Schema.decodeUnknownSync(Schema.toCodecJson(InstanceIdentitySchema))
const decodeError = Schema.decodeUnknownSync(Schema.toCodecJson(ApiErrorEnvelope))

const runFixture = (status: RunDto["status"] = "waiting"): RunDto =>
  buildRunDto({
    prompt: "Fix the flaky test",
    status,
    createdAt: DateTime.makeUnsafe("2026-11-08T10:00:00.000Z"),
  })

/** Contract guardrail: every payload the mock API can send must decode with the
 *  same schemas the web client uses. A contract change therefore fails here
 *  before it can silently drift into the e2e fixtures. */
describe("mock API payloads satisfy @worca-next/contracts", () => {
  it("decodes the health probe", () => {
    expect(decodeHealth(wireHealth())).toStrictEqual(MOCK_HEALTH)
  })

  it("decodes the identity probe", () => {
    const identity = decodeIdentity(wireIdentity())

    expect(identity.service).toBe(MOCK_IDENTITY.service)
    expect(identity.version).toBe(MOCK_IDENTITY.version)
    expect(identity.instanceId).toBe(MOCK_IDENTITY.instanceId)
  })

  it("decodes a single run payload", () => {
    const dto = runFixture("working")
    const decoded = decodeRun(wireRun(dto))

    expect(decoded.id).toBe(dto.id)
    expect(decoded.prompt).toBe("Fix the flaky test")
    expect(decoded.status).toBe("working")
    expect(DateTime.formatIso(decoded.createdAt)).toBe("2026-11-08T10:00:00.000Z")
  })

  it("decodes a finished run payload with its lifecycle bookends", () => {
    const startedAt = DateTime.makeUnsafe("2026-11-08T10:00:05.000Z")
    const finishedAt = DateTime.makeUnsafe("2026-11-08T10:00:10.000Z")
    const dto = buildRunDto({ prompt: "Done run", status: "done", startedAt, finishedAt })

    const decoded = decodeRun(wireRun(dto))

    const started = decoded.startedAt
    const finished = decoded.finishedAt

    expect(started === undefined ? undefined : DateTime.formatIso(started)).toBe(
      "2026-11-08T10:00:05.000Z",
    )
    expect(finished === undefined ? undefined : DateTime.formatIso(finished)).toBe(
      "2026-11-08T10:00:10.000Z",
    )
  })

  it("decodes the runs list payload", () => {
    const decoded = decodeRuns(wireRuns([runFixture("waiting"), runFixture("done")]))

    expect(decoded.map((run) => run.status)).toStrictEqual(["waiting", "done"])
  })

  it("decodes every error envelope the mock can return", () => {
    const bodies = [
      notFoundBody("3f0a6a52-6b0e-4d38-9f4f-1e7f3f2c9a10"),
      conflictBody(),
      badRequestBody("payload did not decode"),
      internalBody(),
    ]

    for (const body of bodies) {
      const decoded = decodeError(wireError(body))

      expect(decoded.error).toBe(body.error)
      expect(decoded.code).toBe(body.code)
    }

    const codes = bodies.map((body) => body.code)

    expect(codes).toStrictEqual([
      API_ERROR_CODES.notFound,
      API_ERROR_CODES.conflict,
      API_ERROR_CODES.badRequest,
      API_ERROR_CODES.internal,
    ])
  })

  it("pairs every toggle error code with the contract status", () => {
    for (const code of Object.values(API_ERROR_CODES)) {
      const decoded = decodeError(wireError(toggleErrorBody(code)))

      expect(decoded.code).toBe(code)
      expect(toggleErrorStatus(code)).toBe(API_ERROR_STATUS_BY_CODE[code])
    }
  })

  it("keeps every contract run status expressible in the fixture", () => {
    for (const status of RUN_STATUSES) {
      const decoded = decodeRun(wireRun(runFixture(status)))

      expect(decoded.status).toBe(status)
    }
  })
})

describe("step contract surface", () => {
  it("decodes the seeded workflow steps through StepDtoSchema", async () => {
    const { listSteps, resetStore, seedRuns } = await import("../store")
    const { wireSteps } = await import("../fixtures")
    const { StepDtoSchema } = await import("@worca-next/contracts")
    const { Schema: EffectSchema } = await import("effect")
    const decode = EffectSchema.decodeUnknownSync(
      EffectSchema.Array(EffectSchema.toCodecJson(StepDtoSchema)),
    )

    resetStore()
    const [run] = seedRuns([{ prompt: "Workflow", status: "working", workflow: true }])
    const steps = listSteps(run?.id ?? "")

    expect(steps?.length).toBe(3)
    expect(decode(wireSteps(steps ?? [])).map((step) => step.nodeId)).toStrictEqual([
      "plan",
      "implement",
      "review",
    ])
  })
})

describe("events and artifacts contract surface", () => {
  it("decodes seeded events and artifacts through the shared schemas", async () => {
    const { listArtifacts, listEvents, resetStore, seedRuns } = await import("../store")
    const { wireArtifacts, wireEvents } = await import("../fixtures")
    const { ArtifactDtoSchema, RunEventDtoSchema } = await import("@worca-next/contracts")
    const { Schema: EffectSchema } = await import("effect")
    const decodeEvents = EffectSchema.decodeUnknownSync(
      EffectSchema.Array(EffectSchema.toCodecJson(RunEventDtoSchema)),
    )
    const decodeArtifacts = EffectSchema.decodeUnknownSync(
      EffectSchema.Array(EffectSchema.toCodecJson(ArtifactDtoSchema)),
    )

    resetStore()
    const [run] = seedRuns([{ prompt: "Evidence", status: "starting", workflow: true }])
    const events = listEvents(run?.id ?? "")
    const artifacts = listArtifacts(run?.id ?? "")

    expect(decodeEvents(wireEvents(events ?? [])).map((event) => event.type)).toStrictEqual([
      "created",
      "started",
      "step",
    ])
    expect(
      decodeArtifacts(wireArtifacts(artifacts ?? [])).map((artifact) => artifact.kind),
    ).toStrictEqual(["output", "verdict", "log", "diff", "session", "output"])
  })
})
