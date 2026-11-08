import { createRoot } from "react-dom/client"
import { AppProviders } from "./AppProviders"
import "./styles/main.css"

const container = document.querySelector("#root")

if (!container) {
  throw new Error("Root element #root is missing from index.html")
}

createRoot(container).render(<AppProviders />)
