import { isRouteErrorResponse, useNavigate, useRouteError } from "react-router-dom"
import { ROUTES } from "@/common/config/routes"
import { Button } from "@/common/ui/button"
import { ErrorState } from "@/common/ui/error-state"

const describeError = (error: unknown): string => {
  if (isRouteErrorResponse(error)) {
    return `${error.status} ${error.statusText}`
  }

  return error instanceof Error ? error.message : "Unexpected application error"
}

/** Error content for failures raised below the layout. React Router renders it
 *  through the nested pathless route's `errorElement`, so the app shell
 *  (header, navigation, skip link) stays in place. */
export const AppErrorPage = () => {
  const error = useRouteError()
  const navigate = useNavigate()

  return (
    <ErrorState
      headingLevel="h1"
      title="Something went wrong"
      description={describeError(error)}
      action={
        <Button
          onClick={() => {
            void navigate(ROUTES.runs)
          }}
        >
          Back to runs
        </Button>
      }
    />
  )
}
