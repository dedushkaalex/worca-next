# Proof rules — how equivalence is judged

Verdicts: **PROVEN**, **PARTLY PROVEN** (with what is missing), **NOT PROVEN**.
One verdict per module. Only a script assigns it; the agent never does.

Reference implementation: upstream `scripts/proof_pack.py`,
`scripts/compare.py`, `scripts/trace_rules.py`, `scripts/baseline_diff.py`
(Apache-2.0). Vendor them or run them from a checkout.

## Required evidence

1. **Tests re-run from clean.** Delete build output and runner caches, run the
   full suite, keep the runner's per-test XML (JUnit/TRX) or the raw log.
   Counts typed in by hand do not count.
2. **Canary.** Copy the module to a scratch folder, break one meaningful line,
   run the covering tests, keep that result. A canary only counts if its failure
   is compared against the clean run's.
3. **Old and new on the same inputs.** Where the legacy can run, run both and
   compare outputs byte for byte. Mask only legitimately varying fields
   (timestamps, generated ids), and list every mask with its reason. Floats may
   use a declared tolerance.
4. **Fresh inputs.** At least 10 inputs nobody used during development
   (boundaries, empty, huge, unusual order; malformed records only when
   `INTENT.md` says "quirks included"). Each must produce a non-empty output
   that differs from every development output.
5. **Every P0 rule is backed by a test that ran and passed.** A rule named only
   by a skipped/pending test is "named, not run"; a rule named only in notes is
   "claimed". Neither counts.
6. **Legacy untouched.** Compare file times against `PREFLIGHT.md`; do not run
   version control inside the legacy tree.
7. **Test files kept (uplift).** Removed files, or more than a quarter of a test
   file changed, is a gap for a person to review.

## What the verdict cannot prove

- Weak or tautological assertions (only file change is detectable).
- Behavior on inputs nobody tried.
- Performance, concurrency, resource limits.
- That a person approved a difference — only that it was recorded.
- Anything about a legacy that could not run here: trace-based proof caps at
  PARTLY PROVEN.

## Hard rules

- Never hand-edit code, tests, outputs or result files to improve a verdict.
- Never tick, approve or sign anything a person owns.
- Never carry a verdict over from an earlier run: recompute from current files.
- If you believe a rule is wrong, say so and leave the artifact unchanged.
- A machine-caused failure is still a failure; record it with a note.
