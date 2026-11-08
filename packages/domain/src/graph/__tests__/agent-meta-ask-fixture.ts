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
