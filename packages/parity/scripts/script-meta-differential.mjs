// Script sidecar differential (T1.7): baseline `script-meta.mjs` vs our port.
// Run from the repository root: node packages/parity/scripts/script-meta-differential.mjs
// The baseline lives in the sibling worca-cc checkout (`../`), like the graph
// differential. Compares, for every corpus sidecar:
//   - the errors array, in order and verbatim;
//   - the warnings array (baseline `warn` sink vs ours);
//   - the normalized meta projection (best-effort meta compared structurally on every case).
import { pathToFileURL } from "node:url"
import { resolve } from "node:path"
import { corpus } from "./script-meta-differential-fixtures.mjs"

const here = import.meta.dirname
const repoRoot = resolve(here, "../../..")
const legacyRoot = resolve(repoRoot, "..")
const load = (root, rel) => import(pathToFileURL(resolve(root, rel)).href)

const baseline = await load(legacyRoot, "src/shared/graph/script-meta.mjs")
const ours = await load(repoRoot, "packages/domain/src/graph/script-meta.ts")

const normalize = (raw) => {
  const warnings = []
  const baselineResult = baseline.normalizeScriptMeta(raw, {
    warn: (message) => warnings.push(message),
  })

  return { errors: baselineResult.errors, warnings, meta: baselineResult.meta }
}

/** Ordered list comparison: arrays keep their order on both sides (baseline
 *  error/message order is significant). */
const sameList = (left, right) => {
  if (left.length !== right.length) {
    return false
  }

  for (let index = 0; index < left.length; index += 1) {
    if (!same(left[index], right[index])) {
      return false
    }
  }

  return true
}

const sameObject = (left, right) => {
  const leftKeys = Object.keys(left)

  if (leftKeys.length !== Object.keys(right).length) {
    return false
  }

  for (const key of leftKeys) {
    if (!Object.hasOwn(right, key) || !same(left[key], right[key])) {
      return false
    }
  }

  return true
}

/** Structural equality: object keys compare as a SET (order-insensitive, and an
 *  own key holding `undefined` is distinct from an absent key, so a silently
 *  dropped optional field fails); arrays compare in order — error lists must
 *  match the baseline order. */
const same = (left, right) => {
  if (left === right) {
    return true
  }

  if (left === null || right === null) {
    return false
  }

  if (typeof left !== "object" || typeof right !== "object") {
    return false
  }

  if (Array.isArray(left) !== Array.isArray(right)) {
    return false
  }

  if (Array.isArray(left) && Array.isArray(right)) {
    return sameList(left, right)
  }

  return sameObject(left, right)
}

let failed = 0

for (const [name, raw] of corpus) {
  const expected = normalize(structuredClone(raw))
  const actual = ours.normalizeScriptMeta(structuredClone(raw))
  const errorsOk = same(expected.errors, actual.errors)
  const warningsOk = same(expected.warnings, actual.warnings)
  const metaOk = same(expected.meta, actual.meta)

  if (!errorsOk || !warningsOk || !metaOk) {
    failed += 1
    console.log(`FAIL ${name}`)
    if (!errorsOk) {
      console.log(
        `  errors baseline=${JSON.stringify(expected.errors)} ours=${JSON.stringify(actual.errors)}`,
      )
    }

    if (!warningsOk) {
      console.log(
        `  warnings baseline=${JSON.stringify(expected.warnings)} ours=${JSON.stringify(actual.warnings)}`,
      )
    }

    if (!metaOk) {
      console.log(
        `  meta baseline=${JSON.stringify(expected.meta)} ours=${JSON.stringify(actual.meta)}`,
      )
    }
  }
}

console.log(
  `script-meta differential: ${corpus.length - failed}/${corpus.length} corpus sidecars match (errors + warnings + meta)`,
)
process.exit(failed === 0 ? 0 : 1)
