import { expect, test } from "@playwright/test"
import { IS_REAL_API, resetMock, setMockToggles } from "./helpers"
import { E2E_API_BASE_URL } from "../network"

test.beforeEach(async ({ request }) => {
  await resetMock(request)
})

test("list → new run → mock create → detail progress", async ({ page }) => {
  test.skip(IS_REAL_API, "mock engine only")

  await page.goto("/runs")
  await page.getByRole("link", { name: "New run" }).first().click()

  await expect(page).toHaveURL(/\/runs\/new$/u)
  await expect(page.getByRole("heading", { level: 1, name: "New run" })).toBeVisible()
  await expect(page.getByLabel(/What should the run do/u)).toBeVisible()
  await expect(page.getByRole("radio", { name: "Mock engine" })).toBeChecked()
  await expect(page.getByRole("radio", { name: "Real engine" })).toBeEnabled()

  await page.getByLabel(/What should the run do/u).fill("Make a mock run")
  await page.getByRole("button", { name: "Start run" }).click()

  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/u)
  await expect(page.getByRole("heading", { level: 1, name: "Make a mock run" })).toBeVisible()
  await expect(page.getByText("Working", { exact: true }).first()).toBeVisible({ timeout: 5000 })
  await expect(page.getByText("Done", { exact: true }).first()).toBeVisible({ timeout: 10_000 })
})

test("refuses an empty submit inline without navigating", async ({ page }) => {
  await page.goto("/runs/new")

  await page.locator("form").evaluate((form) => {
    if (form instanceof HTMLFormElement) {
      form.requestSubmit()
    }
  })

  await expect(page.getByText("Enter a task.")).toBeVisible()
  await expect(page.getByLabel(/What should the run do/u)).toHaveAttribute("aria-invalid", "true")
  await expect(page).toHaveURL(/\/runs\/new$/u)
})

test("renders a create API error, preserves the prompt and retries", async ({ page, request }) => {
  test.skip(IS_REAL_API, "mock-only error toggle")

  await setMockToggles(request, { createErrorCode: "INTERNAL" })
  await page.goto("/runs/new")

  await page.getByLabel(/What should the run do/u).fill("Save my prompt")
  await page.getByRole("button", { name: "Start run" }).click()

  await expect(page.getByRole("alert")).toContainText("Could not start the run.")
  await expect(page.getByRole("alert")).toContainText("Nothing changed.")
  await expect(page.getByLabel(/What should the run do/u)).toHaveValue("Save my prompt")

  await setMockToggles(request, { createErrorCode: null })
  await page.getByRole("button", { name: "Try again" }).click()

  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/u)
})

test("the mock API accepts a real-engine create after T5.2b (frozen D5 update)", async ({
  request,
}) => {
  test.skip(IS_REAL_API, "mock API contract check")

  const explicit = await request.post(`${E2E_API_BASE_URL}/runs`, {
    data: { prompt: "Real engine run", mock: false },
  })

  expect(explicit.status()).toBe(201)
  const created: unknown = await explicit.json()

  expect(created).toMatchObject({ status: "waiting", prompt: "Real engine run" })

  const omitted = await request.post(`${E2E_API_BASE_URL}/runs`, { data: { prompt: "No flag" } })

  expect(omitted.status()).toBe(201)
})

test("renders a 422 through the real client with the prompt preserved", async ({
  page,
  request,
}) => {
  test.skip(IS_REAL_API, "mock-only error toggle")

  await setMockToggles(request, { createErrorCode: "UNPROCESSABLE" })
  await page.goto("/runs/new")

  await page.getByLabel(/What should the run do/u).fill("Engine check")
  await page.getByRole("button", { name: "Start run" }).click()

  await expect(page.getByRole("alert")).toContainText("Could not start the run.")
  await expect(page.getByLabel(/What should the run do/u)).toHaveValue("Engine check")
})
