import { createBrowserRouter, Navigate } from "react-router-dom"
import { ROUTES } from "@/common/config/routes"
import { NotFoundPage } from "@/pages/not-found/NotFoundPage"
import { NewRunPage } from "@/pages/runs/NewRunPage"
import { RunDetailPage } from "@/pages/runs/RunDetailPage"
import { RunsPage } from "@/pages/runs/RunsPage"
import { AppErrorPage } from "./AppErrorPage"
import { AppLayout } from "./AppLayout"
import { AppShellErrorPage } from "./AppShellErrorPage"

/** Single route table. Pages stay thin; layout and error handling are app
 *  concerns, so they are declared once here. The nested pathless route keeps
 *  page errors inside the shell: only a broken layout falls back to
 *  `AppShellErrorPage`. */
export const router = createBrowserRouter([
  {
    element: <AppLayout />,
    errorElement: <AppShellErrorPage />,
    children: [
      {
        errorElement: <AppErrorPage />,
        children: [
          { index: true, element: <Navigate to={ROUTES.runs} replace /> },
          { path: ROUTES.runs, element: <RunsPage /> },
          { path: ROUTES.newRun, element: <NewRunPage /> },
          { path: ROUTES.runDetail, element: <RunDetailPage /> },
          { path: "*", element: <NotFoundPage /> },
        ],
      },
    ],
  },
])
