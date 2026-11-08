import { expect, test } from "@playwright/test"

const RUN_ID = "3f0a6a52-6b0e-4d38-9f4f-1e7f3f2c9a10"

const runFixture = {
  id: RUN_ID,
  prompt: "Fix the flaky test",
  status: "working",
  createdAt: "2026-11-08T10:00:00.000Z",
  updatedAt: "2026-11-08T10:05:00.000Z",
}

test("redirects to /runs and renders mocked runs", async ({ page }) => {
  await page.route("**/api/runs", (route) => route.fulfill({ json: [runFixture] }))

  await page.goto("/")

  await expect(page).toHaveURL(/\/runs$/u)
  await expect(page.getByRole("heading", { level: 1, name: "Runs" })).toBeVisible()
  await expect(page.getByText("Fix the flaky test")).toBeVisible()
  await expect(page.getByText("Working")).toBeVisible()
  await expect(page.getByRole("main")).toBeVisible()
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible()
})

test("skip link is keyboard reachable and retry works from the keyboard", async ({ page }) => {
  let serveError = true

  await page.route("**/api/runs", (route) =>
    serveError
      ? route.fulfill({ status: 500, json: { error: "boom" } })
      : route.fulfill({ json: [runFixture] }),
  )

  await page.goto("/runs")
  await page.keyboard.press("Tab")
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused()

  await expect(page.getByRole("alert")).toContainText("Could not load runs")

  serveError = false
  await page.getByRole("button", { name: "Try again" }).focus()
  await page.keyboard.press("Enter")
  await expect(page.getByText("Fix the flaky test")).toBeVisible()
})

test("shows the empty state when the API has no runs", async ({ page }) => {
  await page.route("**/api/runs", (route) => route.fulfill({ json: [] }))

  await page.goto("/runs")

  await expect(page.getByRole("heading", { name: "No runs yet" })).toBeVisible()
})

test("shows the error state and recovers after retry", async ({ page }) => {
  let serveError = true

  await page.route("**/api/runs", (route) =>
    serveError
      ? route.fulfill({ status: 500, json: { error: "boom" } })
      : route.fulfill({ json: [runFixture] }),
  )

  await page.goto("/runs")

  await expect(page.getByRole("alert")).toContainText("Could not load runs")

  serveError = false
  await page.getByRole("button", { name: "Try again" }).click()
  await expect(page.getByText("Fix the flaky test")).toBeVisible()
})

test("renders the not-found page for an unknown URL", async ({ page }) => {
  await page.goto("/does-not-exist")

  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible()
  await page.getByRole("link", { name: "Back to runs" }).click()
  await expect(page).toHaveURL(/\/runs$/u)
})
