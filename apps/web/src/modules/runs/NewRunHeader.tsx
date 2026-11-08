import { Link } from "react-router-dom"
import { ROUTES } from "@/common/config/routes"

/** Breadcrumb + page title for `/runs/new`. */
export const NewRunHeader = () => (
  <>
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
    <div className="flex flex-col gap-1">
      <h1 className="text-page text-foreground">New run</h1>
      <p className="text-body text-muted-foreground">
        Describe the task. The mock engine runs it end-to-end until real engines arrive.
      </p>
    </div>
  </>
)
