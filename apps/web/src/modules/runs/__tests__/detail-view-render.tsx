import { render } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { RunDetailView } from "../containers/RunDetailView"

/** Mounts the detail route the way the router does, so navigation between runs
 *  and back to the list can be asserted. */
export const renderDetail = (entry = "/runs/run-one") =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/runs/:id" element={<RunDetailView />} />
        <Route path="/runs" element={<p>Runs list</p>} />
      </Routes>
    </MemoryRouter>,
  )
