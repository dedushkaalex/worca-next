import { expect, test, type APIRequestContext, type Page } from "@playwright/test"
import { IS_REAL_API, resetMock, seedRuns, setMockToggles } from "./helpers"
import { E2E_API_BASE_URL } from "../network"

test.beforeEach(async ({ request }) => {
  await resetMock(request)
})

const openWorkflowRun = async (page: Page, request: APIRequestContext): Promise<void> => {
  const [run] = await seedRuns(request, [
    { prompt: "Workflow run", status: "starting", workflow: true },
  ])

  await page.goto(`/runs/${run?.id}`)
}

const expectWorkflowSteps = async (page: Page): Promise<void> => {
  await expect(page.getByRole("heading", { level: 2, name: "Activity" })).toBeVisible()

  const rows = page.getByRole("list", { name: "Run steps" }).locator("li")

  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText("plan")
  await expect(rows.nth(1)).toContainText("implement")
  await expect(rows.nth(2)).toContainText("review")

  await expect(rows.nth(0)).toContainText("Running")
}

const pauseAndResume = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: "Pause" }).click()
  await expect(page.getByText("Paused", { exact: true }).first()).toBeVisible()
  await expect(page.getByRole("button", { name: "Resume" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Pause" })).toHaveCount(0)

  await page.getByRole("button", { name: "Resume" }).click()
  await expect(page.getByText(/^(Waiting|Working)$/u).first()).toBeVisible({ timeout: 5000 })
  await expect(page.getByText("Done", { exact: true }).first()).toBeVisible({ timeout: 12_000 })
}

test("workflow run shows ordered Activity steps and pause/resume controls", async ({
  page,
  request,
}) => {
  test.skip(IS_REAL_API, "mock-only step progression")

  await openWorkflowRun(page, request)
  await expectWorkflowSteps(page)

  await expect(page.getByRole("list", { name: "Run steps" }).locator("li").nth(0)).toContainText(
    "Done",
    { timeout: 8000 },
  )

  await pauseAndResume(page)
})

test("prompt-only run shows the workflow-less Activity empty state", async ({ page, request }) => {
  test.skip(IS_REAL_API, "mock-only seed")

  const [run] = await seedRuns(request, [{ prompt: "Prompt only", status: "starting" }])

  await page.goto(`/runs/${run?.id}`)

  await expect(page.getByRole("heading", { level: 2, name: "Activity" })).toBeVisible()
  await expect(page.getByText("No steps — this run has no workflow.")).toBeVisible()
  await expect(page.getByRole("list", { name: "Run steps" })).toHaveCount(0)
})

test("a 409 from pause keeps the run and shows the neutral notice", async ({ page, request }) => {
  test.skip(IS_REAL_API, "mock-only control toggle")

  const [run] = await seedRuns(request, [
    { prompt: "Conflict run", status: "starting", workflow: true },
  ])

  await setMockToggles(request, { controlErrorCode: "CONFLICT" })
  await page.goto(`/runs/${run?.id}`)

  await page.getByRole("button", { name: "Pause" }).click()

  await expect(page.getByText("This run already changed — refreshed.")).toBeVisible()
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible()

  await setMockToggles(request, { controlErrorCode: null })
  await page.getByRole("button", { name: "Pause" }).click()

  await expect(page.getByText("Paused", { exact: true }).first()).toBeVisible()
})

test("the mock rejects an illegal pause transition with 409", async ({ request }) => {
  test.skip(IS_REAL_API, "mock API contract check")

  const [run] = await seedRuns(request, [{ prompt: "Paused run", status: "paused" }])
  const response = await request.post(`${E2E_API_BASE_URL}/runs/${run?.id}/pause`)

  expect(response.status()).toBe(409)
  await expect(response.json()).resolves.toMatchObject({ code: "CONFLICT" })
})
