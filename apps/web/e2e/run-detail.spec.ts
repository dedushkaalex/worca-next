import { expect, test } from "@playwright/test"
import { IS_REAL_API, resetMock, seedRuns } from "./helpers"

test.beforeEach(async ({ request }) => {
  await resetMock(request)
})

test("opens a run from the list and goes back", async ({ page, request }) => {
  test.skip(IS_REAL_API, "seed control is mock-only")

  const [run] = await seedRuns(request, [{ prompt: "Detail run", status: "working" }])

  await page.goto("/runs")
  await page.getByRole("link", { name: "Open run: Detail run" }).click()

  await expect(page).toHaveURL(new RegExp(`/runs/${run?.id}$`, "u"))
  await expect(page.getByRole("heading", { level: 1, name: "Detail run" })).toBeVisible()
  await expect(page.getByText("Working", { exact: true }).first()).toBeVisible()
  await expect(page.getByRole("heading", { level: 2, name: "Prompt" })).toBeVisible()
  await expect(page.getByText("Run ID")).toBeVisible()

  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Runs" })
    .click()

  await expect(page).toHaveURL(/\/runs$/u)
})

test("renders the not-found state for an unknown id", async ({ page }) => {
  await page.goto("/runs/does-not-exist")

  await expect(page.getByRole("heading", { name: "Run not found." })).toBeVisible()
  await expect(page.getByText("It may have been deleted, or this link is wrong.")).toBeVisible()

  await page.getByRole("link", { name: "Back to runs" }).click()

  await expect(page).toHaveURL(/\/runs$/u)
})

test("cancels a waiting run after confirmation and stops offering cancel", async ({
  page,
  request,
}) => {
  test.skip(IS_REAL_API, "seed control is mock-only")

  const [run] = await seedRuns(request, [{ prompt: "Cancel me", status: "waiting" }])

  await page.goto(`/runs/${run?.id}`)
  await page.getByRole("button", { name: "Cancel run" }).click()

  const dialog = page.getByRole("dialog", { name: "Cancel this run?" })

  await expect(dialog).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)

  await page.getByRole("button", { name: "Cancel run" }).click()
  await dialog.getByRole("button", { name: "Cancel run" }).click()

  await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible()
  await expect(page.getByRole("button", { name: "Cancel run" })).toHaveCount(0)
})

test("retries a failed run by creating a new one", async ({ page, request }) => {
  test.skip(IS_REAL_API, "seed control is mock-only")

  const [failed] = await seedRuns(request, [{ prompt: "Retry me", status: "failed" }])

  await page.goto(`/runs/${failed?.id}`)
  await page.getByRole("button", { name: "Create a new run with the same prompt" }).click()

  await expect(page).toHaveURL(new RegExp(`/runs/(?!${failed?.id})[0-9a-f-]{36}$`, "u"))
  await expect(page.getByText("New run started.")).toBeVisible()
  await expect(page.getByRole("heading", { level: 1, name: "Retry me" })).toBeVisible()
  await expect(page.getByText(/^(Waiting|Working|Done)$/u).first()).toBeVisible()
})

test("observes a live status transition and stops at terminal", async ({ page, request }) => {
  test.skip(IS_REAL_API, "mock-only polling window")

  const [run] = await seedRuns(request, [{ prompt: "Watch me", status: "working" }])

  await page.goto(`/runs/${run?.id}`)
  await expect(page.getByText("Working", { exact: true }).first()).toBeVisible()

  await expect(page.getByText("Done", { exact: true }).first()).toBeVisible({ timeout: 5000 })

  await expect(page.locator('[aria-live="polite"]').first()).toContainText(
    "Run status changed to Done.",
  )
})
