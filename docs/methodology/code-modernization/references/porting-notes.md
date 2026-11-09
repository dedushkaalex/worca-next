# Porting notes — origin, deltas, licenses

## Origin

Adapted from
`anthropics/claude-plugins-official` → `plugins/code-modernization`
(Apache-2.0). The upstream README, commands and Python proof scripts are the
authority for the methodology; this port reproduces their contracts in the
DeepSeek Harness with different runtime glue.

## What was dropped (Claude Code only)

- `hooks/` — session-start, tool-failure and command telemetry.
- Telemetry at all (`telemetry-state.json`, usage counts). Nothing is sent.
- The live progress pane (needs Claude Code function hooks, `CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1`).
- `workflows/*.js` (Claude Code Workflow tool) — replaced by `workflow` tool /
  Agent Teams fan-out.
- Slash-command namespacing (`/code-modernization:*`) — replaced by natural
  language steps and this skill.
- `permissions.deny` (`Edit(/legacy/**)`) — replaced by sandbox + discipline.
- Plugin marketplace install — this skill is filesystem-discovered from
  `.dsh/skills/`, `.agents/skills/`, `~/.dsh/skills/` or the agents home.

## What was kept

- The eight steps, the six human gates, the artifact names and their contracts.
- The proof discipline: script-computed verdict, clean re-run, canary, ≥10
  fresh inputs, P0 rule coverage, legacy-untouched check.
- Safety rules: untrusted legacy content, credential masking, no production
  runs, stop your servers.

## Using the upstream Python scripts

The scripts need `python3` ≥3.8. Options:

1. Vendor them: `modernization/_tools/` (keep the Apache-2.0 `LICENSE` and a
   `PROVENANCE.md` naming the source commit).
2. Run from a local checkout of the upstream plugin.
3. Reimplement the parsers if the environment lacks Python — then the verdict
   script is yours to own, and it must be deterministic and file-based.

Note: the scripts were tested on Python 3.8–3.13-era toolchains; verify on
newer interpreters before relying on them.

## Changes specific to this repository

- The upstream layout assumes `legacy/<system>` is a separate path. When the
  system **is** the repository root (our case), a self-referential symlink would
  break recursive tooling. Use the root in place, record it in `INTENT.md`, and
  never write to it.

## Licensing

- Ported text: Apache-2.0, attribution above.
- This repository (worca-cc) is MIT; a rewritten product must keep the MIT
  notice and attribution for the original work.
