import { StrictMode } from "react"
import { RouterProvider } from "react-router-dom"
import { router } from "./router"

/**
 * Composition root for app-wide providers. Today it mounts the router; future
 * providers (theme, auth, feature flags) wrap the router here so components
 * below never know about them.
 */
export const AppProviders = () => (
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>
)
