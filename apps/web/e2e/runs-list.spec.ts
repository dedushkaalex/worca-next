import { expect, test } from "@playwright/test"
import { IS_REAL_API, resetMock, seedRuns } from "./helpers"
import type { SeedRunInput } from "./helpers"

const allStatusRuns: ReadonlyArray<SeedRunInput> = [
  { prompt: "Waiting run", status: "waiting" },
  { prompt: "Starting run", status: "starting" },
  { prompt: "Working run", status: "working" },
  { prompt: "Needs an answer", status: "needs-you" },
  { prompt: "Paused run", status: "paused" },
  { prompt: "Stopped run", status: "interrupted" },
  { prompt: "Done run", status: "done" },
  { prompt: "Failed run", status: "failed" },
  { prompt: "Cancelled run", status: "cancelled" },
]

const doneRuns: ReadonlyArray<SeedRunInput> = [
  {
    prompt: "First finished",
    status: "done",
    startedAt: "2026-11-08T10:00:00.000Z",
    finishedAt: "2026-11-08T10:01:00.000Z",
  },
  {
    prompt: "Second finished",
    status: "done",
    startedAt: "2026-11-08T11:00:00.000Z",
    finishedAt: "2026-11-08T11:01:00.000Z",
  },
]

test.beforeEach(async ({ request }) => {
  await resetMock(request)
})

test("groups runs into the four urgency sections with all nine status words", async ({
  page,
  request,
}) => {
  test.skip(IS_REAL_API, "seed control is mock-only")

  await seedRuns(request, allStatusRuns)

  await page.goto("/runs")

  await expect(page.getByRole("heading", { level: 1, name: "Runs" })).toBeVisible()
  await expect(page.getByRole("heading", { name: /Needs you/u })).toBeVisible()
  await expect(page.getByRole("heading", { name: /Running/u })).toBeVisible()
  await expect(page.getByRole("heading", { name: /Waiting/u })).toBeVisible()
  await expect(page.getByRole("heading", { name: /Recent/u })).toBeVisible()

  await expect(page.getByText("Stopped", { exact: true })).toBeVisible()
  await expect(page.getByText("Interrupted")).toHaveCount(0)
  await expect(page.getByText("Needs you", { exact: true }).first()).toBeVisible()

  await expect(page.getByRole("columnheader", { name: "Status" })).toHaveCount(4)
  await expect(page.getByRole("columnheader", { name: "Run", exact: true })).toHaveCount(4)
  await expect(page.getByRole("link", { name: /^Open run:/u })).toHaveCount(9)
})

test("filters by status through the URL and clears the filter", async ({ page, request }) => {
  test.skip(IS_REAL_API, "seed control is mock-only")

  await seedRuns(request, [
    { prompt: "Login redirect", status: "working" },
    { prompt: "Flaky test", status: "failed" },
  ])

  await page.goto("/runs")

  await page.getByLabel("Filter runs by status").selectOption("failed")

  await expect(page).toHaveURL(/status=failed/u)
  await expect(page.getByRole("link", { name: "Open run: Flaky test" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Open run: Login redirect" })).toHaveCount(0)

  await page.getByRole("button", { name: "Clear filters" }).first().click()

  await expect(page).toHaveURL(/\/runs$/u)
  await expect(page.getByRole("link", { name: "Open run: Login redirect" })).toBeVisible()
})

test("searches prompts with a debounce and shows the filtered empty state", async ({
  page,
  request,
}) => {
  await seedRuns(request, [
    { prompt: "Login redirect", status: "working" },
    { prompt: "Flaky test", status: "failed" },
  ])

  await page.goto("/runs")

  await page.getByLabel("Search runs by prompt").fill("nope")

  await expect(page.getByRole("heading", { name: "No runs match these filters." })).toBeVisible()
  await expect(page).toHaveURL(/q=nope/u)

  await page.getByRole("button", { name: "Clear filters" }).first().click()

  await expect(page.getByRole("link", { name: "Open run: Login redirect" })).toBeVisible()
})

test("sorts a section from a column header and exposes aria-sort", async ({ page, request }) => {
  test.skip(IS_REAL_API, "seed control is mock-only")

  await seedRuns(request, doneRuns)

  await page.goto("/runs")

  await page.getByRole("button", { name: /Sort by Started, newest first/u }).click()

  await expect(page.getByRole("columnheader", { name: /Started/u }).first()).toHaveAttribute(
    "aria-sort",
    "descending",
  )

  await expect(page.getByRole("link", { name: /^Open run:/u }).first()).toHaveAccessibleName(
    "Open run: Second finished",
  )

  await page.getByRole("button", { name: /Sort by Started, oldest first/u }).click()

  await expect(page.getByRole("link", { name: /^Open run:/u }).first()).toHaveAccessibleName(
    "Open run: First finished",
  )
})

test("caps a section at 25 rows and expands the rest in place", async ({ page, request }) => {
  test.skip(IS_REAL_API, "seed control is mock-only")

  const manyRuns: ReadonlyArray<SeedRunInput> = Array.from({ length: 30 }, (_, index) => ({
    prompt: `Done ${index}`,
    status: "done",
    startedAt: `2026-11-08T10:${String(index).padStart(2, "0")}:00.000Z`,
    finishedAt: `2026-11-08T10:${String(index).padStart(2, "0")}:30.000Z`,
  }))

  await seedRuns(request, manyRuns)

  await page.goto("/runs")

  await expect(page.getByRole("link", { name: /^Open run:/u })).toHaveCount(25)

  await page.getByRole("button", { name: "Show 25 more" }).click()

  await expect(page.getByRole("link", { name: /^Open run:/u })).toHaveCount(30)
})
