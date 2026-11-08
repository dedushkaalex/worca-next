import { NavLink, Outlet } from "react-router-dom"
import { APP_NAME } from "@/common/config/app"
import { ROUTES } from "@/common/config/routes"
import { cn } from "@/common/libs/cn"

const NAV_ITEMS = [{ label: "Runs", to: ROUTES.runs }] as const

const navLinkClass = ({ isActive }: { readonly isActive: boolean }): string =>
  cn(
    "text-sm transition-colors hover:text-foreground",
    isActive ? "font-medium text-foreground" : "text-muted-foreground",
  )

/** App shell: skip link, header with primary navigation, main landmark. The
 *  header is the only global chrome; pages own their content. */
export const AppLayout = () => (
  <div className="flex min-h-dvh flex-col bg-background text-foreground">
    <a
      href="#main"
      className="sr-only rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground focus:not-sr-only focus:absolute focus:top-2 focus:left-2"
    >
      Skip to content
    </a>
    <header className="border-b border-border">
      <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-8 px-4">
        <span className="text-base font-semibold tracking-tight">{APP_NAME}</span>
        <nav aria-label="Main">
          <ul className="flex items-center gap-5">
            {NAV_ITEMS.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} className={navLinkClass}>
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
    <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
      <Outlet />
    </main>
  </div>
)
