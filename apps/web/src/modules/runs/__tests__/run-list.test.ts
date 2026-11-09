import { describe, expect, it } from "vitest"
import { makeRun, makeRuns } from "./test-runs"
import {
  RUN_SECTION_CAP,
  buildRunSections,
  countRunsByStatus,
  filterRuns,
  parseRunSort,
  parseRunStatus,
  runSortToParam,
  showMoreLabel,
} from "../lib/run-list"

const runs = [
  makeRun({
    id: "a",
    title: "Fix the flaky test",
    status: "working",
    updatedAt: new Date("2026-11-08T10:05:00Z"),
  }),
  makeRun({
    id: "b",
    title: "Login redirect",
    status: "needs-you",
    updatedAt: new Date("2026-11-08T10:02:00Z"),
  }),
  makeRun({
    id: "c",
    title: "Fix the flaky test again",
    status: "done",
    updatedAt: new Date("2026-11-08T10:09:00Z"),
  }),
  makeRun({ id: "d", title: "Draft", status: "interrupted" }),
]

describe("filterRuns", () => {
  it("filters by stored status", () => {
    expect(filterRuns(runs, { status: "done", query: "" }).map((run) => run.id)).toStrictEqual([
      "c",
    ])
  })

  it("matches prompt and id case-insensitively and trims the query", () => {
    expect(
      filterRuns(runs, { status: null, query: "  FLAKY " }).map((run) => run.id),
    ).toStrictEqual(["a", "c"])
    expect(filterRuns(runs, { status: null, query: "D" }).map((run) => run.id)).toStrictEqual([
      "b",
      "d",
    ])
  })

  it("combines status and search", () => {
    expect(filterRuns(runs, { status: "done", query: "flaky" }).map((run) => run.id)).toStrictEqual(
      ["c"],
    )
    expect(filterRuns(runs, { status: "done", query: "login" })).toStrictEqual([])
  })
})

describe("countRunsByStatus", () => {
  it("counts each status within the current search", () => {
    const counts = countRunsByStatus(runs, "flaky")

    expect(counts.get("working")).toBe(1)
    expect(counts.get("done")).toBe(1)
    expect(counts.get("needs-you")).toBe(0)
  })
})

describe("url params", () => {
  it("parses and serialises sort values", () => {
    expect(parseRunSort("updated-desc")).toStrictEqual({ key: "updated", direction: "desc" })
    expect(parseRunSort("duration-asc")).toStrictEqual({ key: "duration", direction: "asc" })
    expect(parseRunSort("nope")).toBeNull()
    expect(parseRunSort(null)).toBeNull()
    expect(runSortToParam({ key: "started", direction: "asc" })).toBe("started-asc")
  })

  it("ignores invalid statuses", () => {
    expect(parseRunStatus("failed")).toBe("failed")
    expect(parseRunStatus("stopped")).toBeNull()
    expect(parseRunStatus(null)).toBeNull()
  })
})

describe("buildRunSections", () => {
  it("draws fixed sections, omits empty ones and uses each default sort", () => {
    const sections = buildRunSections({ runs, filter: { status: null, query: "" }, sort: null })

    expect(sections.map((section) => section.key)).toStrictEqual(["needs-you", "running", "recent"])
    expect(sections[0]?.runs.map((run) => run.id)).toStrictEqual(["b"])
    expect(sections[2]?.runs.map((run) => run.id)).toStrictEqual(["c", "d"])
  })

  it("sorts waiting by createdAt oldest first by default", () => {
    const waiting = [
      makeRun({
        id: "newer",
        status: "waiting",
        createdAt: new Date("2026-11-08T11:00:00Z"),
        updatedAt: new Date("2026-11-08T09:00:00Z"),
      }),
      makeRun({
        id: "older",
        status: "waiting",
        createdAt: new Date("2026-11-08T09:00:00Z"),
        updatedAt: new Date("2026-11-08T12:00:00Z"),
      }),
    ]
    const sections = buildRunSections({
      runs: waiting,
      filter: { status: null, query: "" },
      sort: null,
    })

    expect(sections[0]?.runs.map((run) => run.id)).toStrictEqual(["older", "newer"])
  })

  it("sorts needs-you oldest first and running newest first by default", () => {
    const needsYou = [
      makeRun({ id: "old", status: "needs-you", updatedAt: new Date("2026-11-08T09:00:00Z") }),
      makeRun({ id: "new", status: "needs-you", updatedAt: new Date("2026-11-08T11:00:00Z") }),
    ]
    const sections = buildRunSections({
      runs: needsYou,
      filter: { status: null, query: "" },
      sort: null,
    })

    expect(sections[0]?.runs.map((run) => run.id)).toStrictEqual(["old", "new"])
  })

  it("applies one comparator inside every section, missing values last both ways", () => {
    const rows = [
      makeRun({ id: "with-time", status: "done", startedAt: new Date("2026-11-08T10:00:00Z") }),
      makeRun({ id: "without-time", status: "done" }),
      makeRun({ id: "also-time", status: "done", startedAt: new Date("2026-11-08T11:00:00Z") }),
    ]

    const ascending = buildRunSections({
      runs: rows,
      filter: { status: null, query: "" },
      sort: { key: "started", direction: "asc" },
    })
    const descending = buildRunSections({
      runs: rows,
      filter: { status: null, query: "" },
      sort: { key: "started", direction: "desc" },
    })

    expect(ascending[0]?.runs.map((run) => run.id)).toStrictEqual([
      "with-time",
      "also-time",
      "without-time",
    ])
    expect(descending[0]?.runs.map((run) => run.id)).toStrictEqual([
      "also-time",
      "with-time",
      "without-time",
    ])
  })

  it("breaks ties by id ascending in both directions", () => {
    const first = new Date("2026-11-08T10:00:00Z")
    const rows = [
      makeRun({ id: "z", status: "done", updatedAt: first }),
      makeRun({ id: "a", status: "done", updatedAt: first }),
    ]
    const sortAsc = buildRunSections({
      runs: rows,
      filter: { status: null, query: "" },
      sort: { key: "updated", direction: "asc" },
    })
    const sortDesc = buildRunSections({
      runs: rows,
      filter: { status: null, query: "" },
      sort: { key: "updated", direction: "desc" },
    })

    expect(sortAsc[0]?.runs.map((run) => run.id)).toStrictEqual(["a", "z"])
    expect(sortDesc[0]?.runs.map((run) => run.id)).toStrictEqual(["a", "z"])
  })

  it("caps a section at 25 rows and expands in place", () => {
    const many = makeRuns(30, "done")
    const capped = buildRunSections({ runs: many, filter: { status: null, query: "" }, sort: null })
    const expanded = buildRunSections({
      runs: many,
      filter: { status: null, query: "" },
      sort: null,
      expandedSections: new Set(["recent"]),
    })

    expect(capped[0]?.runs).toHaveLength(RUN_SECTION_CAP)
    expect(capped[0]?.hiddenCount).toBe(5)
    expect(capped[0]?.expanded).toBe(false)
    expect(expanded[0]?.runs).toHaveLength(30)
    expect(expanded[0]?.hiddenCount).toBe(0)
  })

  it("labels the cap row with the design copy", () => {
    expect(showMoreLabel()).toBe("Show 25 more")
  })
})
