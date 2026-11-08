// V31 checklist-provider fixtures: `secondOpinion` is also validated for specs
// that name a provider instead of declaring roles. Kept out of the session
// corpus so each fixture module stays inside the 300-line scripts cap.
// Rows may carry the optional T1.13 `expected` block; absent keeps the legacy
// code-set comparison — see PARITY_HARNESS.md §7.1.
import { fx, withAgent } from "./graph-differential-fixtures.mjs"

const roleReviewProviderFixtures = [
  fx(
    "V31 provider checklist coerced from an array",
    withAgent({
      roleReview: {
        target: "plan",
        sink: "refiner",
        checklist: ["perspectives"],
        secondOpinion: "nobody",
      },
    }),
  ),
  fx(
    "V31 provider secondOpinion",
    withAgent({
      roleReview: {
        target: "plan",
        sink: "refiner",
        checklist: "perspectives",
        secondOpinion: "nobody",
      },
    }),
  ),
  fx(
    "clean provider secondOpinion",
    withAgent({
      roleReview: {
        target: "plan",
        sink: "refiner",
        checklist: "perspectives",
        secondOpinion: "qa",
      },
    }),
  ),
]

export { roleReviewProviderFixtures }
