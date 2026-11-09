import { expect, test } from "@playwright/test"
import { createRun, getRun, IS_REAL_API, resetMock, seedRuns, setMockToggles } from "./helpers"

test.beforeEach(async ({ request }) => {
  await resetMock(request)
})

test("redirects to /runs and renders runs from the HTTP API", async ({ page, request }) => {
  await seedRuns(request, [{ prompt: "Fix the flaky test", status: "working" }])

  await page.goto("/")

  await expect(page).toHaveURL(/\/runs$/u)
  await expect(page.getByRole("heading", { level: 1, name: "Runs" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Open run: Fix the flaky test" })).toBeVisible()
  await expect(page.getByText("Working", { exact: true })).toBeVisible()
  await expect(page.getByRole("main")).toBeVisible()
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible()
})

test("shows the first-run empty state with New run and Refresh", async ({ page }) => {
  test.skip(IS_REAL_API, "a real backend is not guaranteed to be empty")

  await page.goto("/runs")

  await expect(page.getByRole("heading", { name: "No runs yet." })).toBeVisible()

  await expect(page.getByRole("link", { name: "New run" }).first()).toHaveAttribute(
    "href",
    "/runs/new",
  )

  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeVisible()
})

test("shows the quiet loading line while the API is slow", async ({ page, request }) => {
  test.skip(IS_REAL_API, "needs the mock delay toggle")

  await setMockToggles(request, { runsDelayMs: 1500 })
  await page.goto("/runs")

  await expect(page.getByText("Loading runs…")).toBeVisible()
  await expect(page.getByRole("heading", { name: "No runs yet." })).toBeVisible()
})

test("shows the load error with details and retries from the keyboard", async ({
  page,
  request,
}) => {
  test.skip(IS_REAL_API, "needs the mock error toggle")

  await seedRuns(request, [{ prompt: "Fix the flaky test", status: "done" }])
  await setMockToggles(request, { runsErrorCode: "INTERNAL" })

  await page.goto("/runs")

  await expect(page.getByRole("alert")).toContainText("Could not load runs.")
  await page.getByText("Details").click()
  await expect(page.getByText("INTERNAL", { exact: true })).toBeVisible()

  await setMockToggles(request, { runsErrorCode: null })

  await page.getByRole("button", { name: "Try again" }).focus()
  await page.keyboard.press("Enter")

  await expect(page.getByRole("link", { name: "Open run: Fix the flaky test" })).toBeVisible()
})

test("skip link is keyboard reachable", async ({ page }) => {
  await page.goto("/runs")
  await page.keyboard.press("Tab")

  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused()
})

test("create → in-progress → done is visible through list polling", async ({ page, request }) => {
  test.skip(IS_REAL_API, "the real backend has no engine-driven progress yet")

  await setMockToggles(request, { pollWindowMs: 300 })

  const run = await createRun(request, "Ship the mock API")

  await page.goto("/runs")
  await expect(page.getByRole("link", { name: "Open run: Ship the mock API" })).toBeVisible()
  await expect(page.getByText("Waiting", { exact: true })).toBeVisible()

  const working = await getRun(request, run.id)
  expect(working.status).toBe("working")

  // A manual refresh shows the in-progress word deterministically; the 500 ms
  // background poll then observes the terminal status without a reload.
  await page.getByRole("button", { name: "Refresh runs" }).click()
  await expect(page.getByText("Working", { exact: true })).toBeVisible({ timeout: 5000 })

  await page.waitForTimeout(400)

  const done = await getRun(request, run.id)
  expect(done.status).toBe("done")

  await expect(page.getByText("Done", { exact: true })).toBeVisible({ timeout: 5000 })
})

test("renders the not-found page for an unknown URL", async ({ page }) => {
  await page.goto("/does-not-exist")

  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible()
  await page.getByRole("link", { name: "Back to runs" }).click()
  await expect(page).toHaveURL(/\/runs$/u)
})
