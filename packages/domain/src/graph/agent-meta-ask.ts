import { Schema } from "effect"
import {
  ASK_BLOCK_LIMITS,
  FORM_ID_RE,
  FORM_SURFACES,
  FORM_TITLE_MAX,
  FormDefSchema,
  type FormDef,
} from "@worca-next/contracts"
import { isObject } from "./types.ts"

/** One form gate-1 refused: the id (`*` for a broken block) and the baseline
 *  one-line reason interpolated into `BAD_ASK_FORM: <agent>/<form>: <reason>`. */
export interface DroppedAskForm {
  readonly id: string
  readonly reason: string
}

export interface NormalizeAskBlockResult {
  readonly forms: Readonly<Record<string, FormDef>>
  readonly dropped: readonly DroppedAskForm[]
}

interface FormIssue {
  readonly path: string
  readonly message: string
}

const isFormDef = Schema.is(FormDefSchema)

const emptyResult = (): NormalizeAskBlockResult => ({ forms: {}, dropped: [] })

const blockDrop = (reason: string): NormalizeAskBlockResult => ({
  forms: {},
  dropped: [{ id: "*", reason }],
})

const shapeIssues = (def: Record<string, unknown>): FormIssue[] => {
  const issues: FormIssue[] = []
  const version = def.version

  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    issues.push({ path: "version", message: '"version" is a positive integer' })
  }

  const title = def.title

  if (typeof title !== "string" || title.trim() === "" || title.length > FORM_TITLE_MAX) {
    issues.push({ path: "title", message: `"title" is 1–${FORM_TITLE_MAX} characters` })
  }

  if (def.surface !== undefined && !FORM_SURFACES.some((surface) => surface === def.surface)) {
    issues.push({ path: "surface", message: '"surface" is "any" or "web"' })
  }

  return issues
}

const schemaIssues = (def: Record<string, unknown>): FormIssue[] => {
  const issues: FormIssue[] = []

  for (const side of ["data", "answer"]) {
    const schema = def[side]

    if (!isObject(schema) || schema.type !== "object") {
      issues.push({ path: side, message: `"${side}" is an object schema` })
    }
  }

  if (!Array.isArray(def.layout) || def.layout.length === 0) {
    issues.push({ path: "layout", message: '"layout" is a non-empty list' })
  }

  return issues
}

/** The shape-level part of baseline gate 1, in the baseline's error order.
 *  Widget-catalog pairing, the data-schema dialect and auto-answer feasibility
 *  are the executable checks the port-editor tickets still own. */
const formIssues = (def: unknown, id: string): FormIssue[] => {
  const issues: FormIssue[] = []

  if (!FORM_ID_RE.test(id)) {
    issues.push({ path: "", message: `form id "${id}" must match /${FORM_ID_RE.source}/` })
  }

  if (!isObject(def)) {
    issues.push({ path: "", message: "a form is an object" })

    return issues
  }

  issues.push(...shapeIssues(def), ...schemaIssues(def))

  if (issues.length === 0 && !isObject(def.example)) {
    issues.push({ path: "example", message: 'a form ships an "example" of its data' })
  }

  return issues
}

/** Baseline `reasonOf`: the first three issues, one line, no trailing period. */
const reasonOf = (issues: readonly FormIssue[]): string =>
  issues
    .slice(0, 3)
    .map((issue) =>
      (issue.path === "" ? issue.message : `${issue.path}: ${issue.message}`)
        .replaceAll(/\s+/gu, " ")
        .replace(/\.$/u, ""),
    )
    .join("; ")

/** Is `value` nested deeper than `max`? A work list, never recursion: this is
 *  what guards the stack (the byte limit alone does not bound depth). */
const nestsDeeperThan = (value: unknown, max: number): boolean => {
  const todo: Array<[unknown, number]> = [[value, 1]]

  while (todo.length > 0) {
    const entry = todo.pop()

    if (entry === undefined) {
      break
    }

    const [current, depth] = entry

    if (current === null || typeof current !== "object") {
      continue
    }

    if (depth > max) {
      return true
    }

    for (const child of Object.values(current)) {
      todo.push([child, depth + 1])
    }
  }

  return false
}

const blockLimitIssue = (raw: Record<string, unknown>): string | undefined => {
  // A hostile/odd object (throwing getter, BigInt) must cost the agent its
  // forms, never the whole sidecar: both the depth walk and the byte measure
  // read the block, so both live inside the guard.
  try {
    if (nestsDeeperThan(raw, ASK_BLOCK_LIMITS.maxJsonDepth)) {
      return `"ask" is nested deeper than ${ASK_BLOCK_LIMITS.maxJsonDepth} levels`
    }

    const bytes = new TextEncoder().encode(JSON.stringify(raw)).length

    return bytes > ASK_BLOCK_LIMITS.askBlockBytes
      ? `"ask" is larger than ${ASK_BLOCK_LIMITS.askBlockBytes} bytes`
      : undefined
  } catch {
    return '"ask" is not JSON-serializable'
  }
}

const validatedForm = (
  id: string,
  def: unknown,
): { readonly form?: FormDef; readonly dropped?: DroppedAskForm } => {
  const issues = formIssues(def, id)

  if (issues.length > 0) {
    return { dropped: { id, reason: reasonOf(issues) } }
  }

  // The lite gate above is the baseline reason source; this schema guard is the
  // type-safe way to keep the RAW definition (no decode, so no key rewriting).
  return isFormDef(def) ? { form: def } : { dropped: { id, reason: "not a valid form definition" } }
}

const readForms = (table: Record<string, unknown>): NormalizeAskBlockResult => {
  const forms: Record<string, FormDef> = {}
  const dropped: DroppedAskForm[] = []

  for (const [id, def] of Object.entries(table)) {
    if (Object.keys(forms).length >= ASK_BLOCK_LIMITS.formsPerAgent) {
      dropped.push({ id, reason: `more than ${ASK_BLOCK_LIMITS.formsPerAgent} forms` })

      continue
    }

    const result = validatedForm(id, def)

    if (result.form !== undefined) {
      forms[id] = result.form
    }

    if (result.dropped !== undefined) {
      dropped.push(result.dropped)
    }
  }

  return { forms, dropped }
}

/** The sidecar `ask` block → the forms gate 1 accepted plus the ones it did not,
 *  in declaration order. Never throws: a broken block costs the agent its forms,
 *  never the agent. Block limits are checked in the baseline order (shape, depth,
 *  bytes) before per-form validation. The per-form gate here is the SHAPE part
 *  of baseline gate 1; the layout walk, schema dialect and auto-answer checks are
 *  declared out of scope for this ticket (see the parity probe's divergence
 *  table) and accepted forms are kept RAW. */
export const normalizeAskBlock = (raw?: unknown): NormalizeAskBlockResult => {
  // Every read of the caller's object — including `raw.forms` — lives inside
  // the guard: a hostile getter costs the agent its forms, never the sidecar.
  try {
    if (raw === undefined || raw === null) {
      return emptyResult()
    }

    if (!isObject(raw) || !isObject(raw.forms)) {
      return blockDrop('"ask" is { forms: { <id>: <form> } }')
    }

    const blockIssue = blockLimitIssue(raw)

    return blockIssue === undefined ? readForms(raw.forms) : blockDrop(blockIssue)
  } catch {
    return blockDrop('"ask" is not JSON-serializable')
  }
}
