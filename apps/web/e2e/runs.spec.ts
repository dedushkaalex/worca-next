import { expect, test } from "@playwright/test"
import { MOCK_POLL_WINDOW_MS } from "../network"
import { createRun, getRun, getRuns, IS_REAL_API, resetMock, setMockToggles } from "./helpers"

test.beforeEach(async ({ request }) => {
  await resetMock(request)
})

test("redirects to /runs and renders runs from the HTTP API", async ({ page, request }) => {
  await createRun(request, "Fix the flaky test")

  await page.goto("/")

  await expect(page).toHaveURL(/\/runs$/u)
  await expect(page.getByRole("heading", { level: 1, name: "Runs" })).toBeVisible()
  await expect(page.getByText("Fix the flaky test")).toBeVisible()
  await expect(page.getByText("Waiting")).toBeVisible()
  await expect(page.getByRole("main")).toBeVisible()
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible()
})

test("shows the empty state when the API has no runs", async ({ page }) => {
  test.skip(IS_REAL_API, "a real backend is not guaranteed to be empty")

  await page.goto("/runs")

  await expect(page.getByRole("heading", { name: "No runs yet" })).toBeVisible()
})

test("shows the loading state while the API is slow", async ({ page, request }) => {
  test.skip(IS_REAL_API, "needs the mock delay toggle")

  await setMockToggles(request, { runsDelayMs: 1500 })
  await page.goto("/runs")

  await expect(page.getByRole("status")).toContainText("Loading runs")
  await expect(page.getByRole("heading", { name: "No runs yet" })).toBeVisible()
})

test("shows the error state and recovers after retry", async ({ page, request }) => {
  test.skip(IS_REAL_API, "needs the mock error toggle")

  await createRun(request, "Fix the flaky test")
  await setMockToggles(request, { runsErrorCode: "INTERNAL" })

  await page.goto("/runs")

  await expect(page.getByRole("alert")).toContainText("Could not load runs")

  await setMockToggles(request, { runsErrorCode: null })

  const retry = page.getByRole("button", { name: "Try again" })

  await retry.focus()
  await page.keyboard.press("Enter")

  await expect(page.getByText("Fix the flaky test")).toBeVisible()
})

test("skip link is keyboard reachable", async ({ page }) => {
  await page.goto("/runs")
  await page.keyboard.press("Tab")

  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused()
})

test("create → in-progress → done is visible through the runs list", async ({ page, request }) => {
  test.skip(IS_REAL_API, "the real backend has no engine-driven progress yet")

  const run = await createRun(request, "Ship the mock API")

  await page.goto("/runs")
  await expect(page.getByText("Ship the mock API")).toBeVisible()
  await expect(page.getByText("Waiting")).toBeVisible()

  const working = await getRun(request, run.id)
  expect(working.status).toBe("working")

  await page.reload()
  await expect(page.getByText("Working")).toBeVisible()

  await expect
    .poll(async () => (await getRuns(request))[0]?.status, {
      timeout: MOCK_POLL_WINDOW_MS + 2000,
    })
    .toBe("done")

  await page.reload()
  await expect(page.getByText("Done")).toBeVisible()
})

test("renders the not-found page for an unknown URL", async ({ page }) => {
  await page.goto("/does-not-exist")

  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible()
  await page.getByRole("link", { name: "Back to runs" }).click()
  await expect(page).toHaveURL(/\/runs$/u)
})
