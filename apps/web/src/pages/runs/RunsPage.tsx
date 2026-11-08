import { APP_TAGLINE } from "@/common/config/app"
import { RunsView } from "@/modules/runs"

/** Route page for `/runs`. Thin by design: it frames the module's view with
 *  the page heading and leaves all data work to `@/modules/runs`. */
export const RunsPage = () => (
  <section className="flex flex-col gap-6">
    <header className="flex flex-col gap-1">
      <h1 className="text-2xl font-semibold tracking-tight">Runs</h1>
      <p className="text-sm text-muted-foreground">{APP_TAGLINE}</p>
    </header>
    <RunsView />
  </section>
)
