import { Link } from "react-router-dom"
import { ROUTES } from "@/common/config/routes"

/** Breadcrumb + page title for `/runs/new`. */
export const NewRunHeader = () => (
  <header className="flex flex-col gap-3">
    <nav
      aria-label="Breadcrumb"
      className="flex items-center gap-2 text-meta text-muted-foreground"
    >
      <Link
        to={ROUTES.runs}
        className="rounded-xs hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        Runs
      </Link>
      <span aria-hidden="true">/</span>
      <span aria-current="page">New run</span>
    </nav>
    <h1 className="text-page text-foreground">New run</h1>
  </header>
)
