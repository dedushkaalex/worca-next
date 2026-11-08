import { Link } from "react-router-dom"
import { APP_NAME } from "@/common/config/app"
import { ROUTES } from "@/common/config/routes"

/** Fallback page for unknown URLs. */
export const NotFoundPage = () => (
  <section className="flex flex-col items-start gap-3">
    <h1 className="text-2xl font-semibold tracking-tight">Page not found</h1>
    <p className="text-sm text-muted-foreground">
      The address you opened does not match any {APP_NAME} route.
    </p>
    <Link
      to={ROUTES.runs}
      className="text-sm font-medium text-primary underline-offset-4 hover:underline"
    >
      Back to runs
    </Link>
  </section>
)
