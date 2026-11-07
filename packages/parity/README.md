# @worca-next/parity

Old-versus-new equivalence evidence. The first harness is the **graph
differential**: it runs the baseline validator (`../../src/shared/graph/validate.mjs`
in the legacy checkout) and our port (`@worca-next/domain`) on the same fixture
corpus and compares error codes.

```sh
pnpm --filter @worca-next/parity graph:differential
```

Writes `docs/modernization/graph-differential.json` and fails (exit 1) on any
disagreement for the implemented codes (V1–V13). Codes the baseline reports
beyond that set are listed as the known parity gap, not as a failure — they are
the rules still to port (V19+).

Known partial until T1.4: the V17 `template.sessions` half (unknown session
settings) is not ported yet; the node/wire halves are covered.

The harness needs the legacy checkout and its node_modules, so it is a local gate
(`pnpm --filter @worca-next/parity graph:differential`), not part of `pnpm verify`/CI.
