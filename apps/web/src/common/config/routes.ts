/** Canonical route paths. The router in `src/app` and every link read from
 *  here, so a URL change is one edit. */
export const ROUTES = {
  runs: "/runs",
  runDetail: "/runs/:id",
  run: (id: string) => `/runs/${encodeURIComponent(id)}`,
  newRun: "/runs/new",
} as const
