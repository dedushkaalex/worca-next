/** The shape-valid ask form shared by the normalizer tests and the committed
 *  parity probe — one source, so a contract change is never applied twice. */
export const VALID_FORM = {
  version: 1,
  title: "Pick a name",
  data: { type: "object", properties: { name: { type: "string" } } },
  answer: { type: "object", properties: { name: { type: "string", default: "x" } } },
  layout: [{ widget: "text", field: "name", label: "Name" }],
  example: { name: "x" },
}

/** A chain of `{ nest: ... }` objects `depth` levels deep (deepest object depth
 *  `depth + 1`); shared by the unit tests and the parity probe so the depth
 *  boundary is exercised from one definition. */
export const nestTo = (depth: number): Record<string, unknown> => {
  let nested: Record<string, unknown> = { x: 1 }

  for (let level = 0; level < depth; level += 1) {
    nested = { nest: nested }
  }

  return nested
}
