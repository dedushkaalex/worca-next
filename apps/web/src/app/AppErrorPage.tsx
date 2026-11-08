import { isRouteErrorResponse, useRouteError } from "react-router-dom"
import { ROUTES } from "@/common/config/routes"
import { Button } from "@/common/ui/button"
import { ErrorState } from "@/common/ui/error-state"

const describeError = (error: unknown): string => {
  if (isRouteErrorResponse(error)) {
    return `${error.status} ${error.statusText}`
  }

  return error instanceof Error ? error.message : "Unexpected application error"
}

/** Router-level error boundary. It is a plain component because React Router
 *  renders it as a route `errorElement`, so no class component is needed. */
export const AppErrorPage = () => {
  const error = useRouteError()

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-16">
      <ErrorState
        title="Something went wrong"
        description={describeError(error)}
        action={
          <Button
            onClick={() => {
              window.location.assign(ROUTES.runs)
            }}
          >
            Back to runs
          </Button>
        }
      />
    </main>
  )
}
