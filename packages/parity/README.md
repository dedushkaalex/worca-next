# @worca-next/parity

Old-versus-new equivalence evidence. The **graph differential** runs the
baseline validator (`../../src/shared/graph/validate.mjs` in the legacy
checkout) and our port (`@worca-next/domain`) over the same fixture corpus and
compares the two sinks (`errors`/`warnings`).

By default a row is compared as a deduplicated **code set** over the implemented
codes (V1–V31). A row may additionally carry an optional `expected` block that
freezes the exact issues — code, message and the `nodeId`/`wireId`/`portId`/
`wireIds`/`incomplete`/`sessionId` payloads — and is then compared in
**message mode** (only for that row; the rest keep the code-set contract). The
row contract and its self-test are documented in
`docs/modernization/PARITY_HARNESS.md` §7.1.

```sh
# full differential (needs the legacy checkout at `../`)
pnpm --filter @worca-next/parity graph:differential

# comparator contract self-test (no legacy checkout needed)
pnpm --filter @worca-next/parity graph:differential --self-test
```

The differential writes `docs/modernization/graph-differential.json` and fails
(exit 1) on any disagreement for the implemented codes / message-checked rows.
It needs the legacy checkout and its `node_modules`, so it is a **local gate**,
not part of `pnpm verify`/CI.
