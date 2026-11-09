import { expect, test } from "@playwright/test"
import { IS_REAL_API, resetMock, seedRuns } from "./helpers"

test.beforeEach(async ({ request }) => {
  await resetMock(request)
})

test("workflow run shows timeline events, artifacts and the diff", async ({ page, request }) => {
  test.skip(IS_REAL_API, "mock-only evidence seed")

  const [run] = await seedRuns(request, [
    { prompt: "Evidence run", status: "starting", workflow: true },
  ])

  await page.goto(`/runs/${run?.id}`)

  await expect(page.getByRole("heading", { level: 2, name: "Timeline" })).toBeVisible()
  await expect(page.getByRole("log", { name: "Run events" })).toBeVisible()
  await expect(page.getByRole("log", { name: "Run events" })).toContainText("created")
  await expect(page.getByRole("log", { name: "Run events" })).toContainText("step")

  await expect(page.getByRole("log", { name: "Run events" })).toContainText("MOCK_PROGRESS", {
    timeout: 8000,
  })

  await expect(page.getByRole("heading", { level: 2, name: "Artifacts" })).toBeVisible()
  await page.getByRole("button", { name: /verdict · attempt 1/u }).click()
  await expect(page.getByLabel("verdict JSON")).toContainText('"verdict": "pass"')

  await expect(page.getByRole("heading", { level: 2, name: "Changes" })).toBeVisible()
  await expect(page.getByLabel("Diff")).toContainText("+new line")
})

test("prompt-only run hides timeline, artifacts and changes", async ({ page, request }) => {
  test.skip(IS_REAL_API, "mock-only seed")

  const [run] = await seedRuns(request, [{ prompt: "Prompt only", status: "starting" }])

  await page.goto(`/runs/${run?.id}`)

  await expect(page.getByRole("heading", { level: 2, name: "Activity" })).toBeVisible()
  await expect(page.getByRole("heading", { level: 2, name: "Timeline" })).toHaveCount(0)
  await expect(page.getByRole("heading", { level: 2, name: "Artifacts" })).toHaveCount(0)
  await expect(page.getByRole("heading", { level: 2, name: "Changes" })).toHaveCount(0)
})
