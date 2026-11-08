import { spawn, type ChildProcess } from "node:child_process"
import { createServer } from "node:net"
import { fileURLToPath } from "node:url"
import { assert, it } from "@effect/vitest"
import { Effect } from "effect"

const BIN = fileURLToPath(new URL("../../bin/worca.mjs", import.meta.url))

interface ExitResult {
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
}

interface SilentServer {
  readonly port: number
}

/** A TCP server that accepts the connection and never answers: the CLI waits on
 *  its bounded request until the wrapper forwards SIGTERM. */
const openSilentServer: Effect.Effect<SilentServer> = Effect.callback((resume) => {
  const server = createServer(() => {
    // Accept and ignore the connection: the CLI waits until its timeout.
  })

  server.listen(0, "127.0.0.1", () => {
    const address = server.address()

    if (address === null || typeof address === "string") {
      resume(Effect.die("no ephemeral port"))
      return
    }

    const port = address.port

    resume(Effect.succeed({ port }))
  })

  return Effect.sync(() => {
    server.close()
  })
})

/** Resolve with the child exit after sending SIGTERM on a fixed delay: the
 *  child spawns quickly and the assertion only needs the signal to arrive after
 *  the wrapper has installed its forwarding listeners. */
const terminateChild = (child: ChildProcess, delayMs: number): Effect.Effect<ExitResult> =>
  Effect.callback((resume) => {
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
      resume(Effect.succeed({ code, signal }))
    }

    child.on("exit", onExit)

    const timer = setTimeout(() => {
      child.kill("SIGTERM")
    }, delayMs)

    return Effect.sync(() => {
      clearTimeout(timer)
      child.off("exit", onExit)
    })
  })

it.live("the bin wrapper forwards SIGTERM so the child exits 143", () =>
  Effect.gen(function* () {
    const { port } = yield* openSilentServer
    const child = spawn(
      process.execPath,
      [BIN, "health", "--api-url", `http://127.0.0.1:${port}`],
      {
        stdio: "ignore",
      },
    )

    const exited = yield* terminateChild(child, 300)

    assert.strictEqual(exited.code, 143)
    assert.isNull(exited.signal)
  }).pipe(Effect.timeout("10 seconds")),
)
