import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { installSigtermHandler, SIGTERM_EXIT_CODE } from "../signals.ts"

it.effect("installs a SIGTERM handler that exits 143 (the frozen SIGTERM code)", () =>
  Effect.sync(() => {
    const listeners: Array<() => void> = []
    const exits: Array<number> = []

    installSigtermHandler(
      {
        on: (event, listener) => {
          assert.strictEqual(event, "SIGTERM")
          listeners.push(listener)
        },
      },
      (code) => {
        exits.push(code)
      },
    )

    assert.strictEqual(SIGTERM_EXIT_CODE, 143)
    assert.strictEqual(listeners.length, 1)
    listeners[0]?.()
    assert.deepStrictEqual(exits, [143])
  }),
)
