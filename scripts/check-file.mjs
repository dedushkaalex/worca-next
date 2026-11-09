#!/usr/bin/env node
// Format + lint only the files just edited (the closest equivalent of an
// editor's format-on-save / post-edit hook).
import { spawnSync } from "node:child_process"

const files = process.argv
  .slice(2)
  .filter((f) => /\.(ts|tsx|js|mjs|cjs|json|css|md|ya?ml)$/u.test(f))

if (files.length === 0) {
  console.error("usage: node scripts/check-file.mjs <file...>")
  process.exit(2)
}

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: false })

  if (r.error) {
    throw r.error
  }

  return r.status ?? 0
}

const fmt = run("pnpm", ["exec", "oxfmt", "--write", ...files])

if (fmt !== 0) {
  process.exit(fmt)
}

const lint = run("pnpm", ["exec", "effect-tsgo", "oxlint", ...files])
process.exit(lint)
