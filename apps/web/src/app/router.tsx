import { createBrowserRouter, Navigate } from "react-router-dom"
import { ROUTES } from "@/common/config/routes"
import { NotFoundPage } from "@/pages/not-found/NotFoundPage"
import { RunsPage } from "@/pages/runs/RunsPage"
import { AppErrorPage } from "./AppErrorPage"
import { AppLayout } from "./AppLayout"

/** Single route table. Pages stay thin; layout and error handling are app
 *  concerns, so they are declared once here. */
export const router = createBrowserRouter([
  {
    element: <AppLayout />,
    errorElement: <AppErrorPage />,
    children: [
      { index: true, element: <Navigate to={ROUTES.runs} replace /> },
      { path: "runs", element: <RunsPage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
])
