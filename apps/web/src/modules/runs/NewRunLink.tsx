import { Link } from "react-router-dom"
import { buttonVariants } from "@/common/ui/button-variants"

/** The single `New run` CTA; the destination route is T6.3a's. */
export const NewRunLink = () => (
  <Link to="/runs/new" className={buttonVariants({ variant: "primary" })}>
    New run
  </Link>
)
