import { AppErrorPage } from "./AppErrorPage"

/** Fallback for a failure in the layout itself: the layout is gone, so the
 *  shell error page supplies its own `main` landmark. */
export const AppShellErrorPage = () => (
  <main id="main" className="mx-auto w-full max-w-5xl px-4 py-16">
    <AppErrorPage />
  </main>
)
