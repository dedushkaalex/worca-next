/** Canonical route paths. The router in `src/app` and every link read from
 *  here, so a URL change is one edit. */
export const ROUTES = Object.freeze({
  runs: "/runs",
})

export type RoutePath = (typeof ROUTES)[keyof typeof ROUTES]
