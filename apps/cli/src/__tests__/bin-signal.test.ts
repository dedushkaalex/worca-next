import { spawn, type ChildProcess } from "node:child_process"
import { createServer } from "node:net"
import { fileURLToPath } from "node:url"
import { assert, it } from "@effect/vitest"
import { Deferred, Effect, type Scope } from "effect"

const BIN = fileURLToPath(new URL("../../bin/worca.mjs", import.meta.url))

interface ExitResult {
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
}

interface SilentServer {
  readonly port: number
  /** Resolves once the CLI child has connected, i.e. it is past startup. */
  readonly connected: Deferred.Deferred<void>
  readonly close: () => void
}

/** A TCP server that accepts the connection and never answers: the CLI waits on
 *  its bounded request until the wrapper forwards SIGTERM. The connection event is
 *  the readiness handshake for the signal test (no fixed-delay sleep). */
const openSilentServer: Effect.Effect<SilentServer, never, Scope.Scope> = Effect.acquireRelease(
  Effect.gen(function* () {
    const connected = Deferred.makeUnsafe<void>()
    const server = createServer(() => {
      Deferred.doneUnsafe(connected, Effect.void)
    })

    yield* Effect.callback<void>((resume) => {
      server.listen(0, "127.0.0.1", () => {
        resume(Effect.void)
      })

      return Effect.sync(() => {
        server.close()
      })
    })

    const address = server.address()

    if (address === null || typeof address === "string") {
      return yield* Effect.die("no ephemeral port")
    }

    return {
      port: address.port,
      connected,
      close: () => {
        server.close()
      },
    }
  }),
  (server) =>
    Effect.sync(() => {
      server.close()
      Deferred.doneUnsafe(server.connected, Effect.void)
    }),
)

/** Resolve with the child exit after forwarding SIGTERM to the wrapper. */
const terminateChild = (child: ChildProcess): Effect.Effect<ExitResult> =>
  Effect.callback((resume) => {
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
      resume(Effect.succeed({ code, signal }))
    }

    child.on("exit", onExit)
    child.kill("SIGTERM")

    return Effect.sync(() => {
      child.off("exit", onExit)
    })
  })

it.live("the bin wrapper forwards SIGTERM so the child exits 143", () =>
  Effect.gen(function* () {
    const { port, connected } = yield* openSilentServer
    const child = spawn(
      process.execPath,
      [BIN, "health", "--api-url", `http://127.0.0.1:${port}`],
      {
        stdio: "ignore",
      },
    )

    yield* Deferred.await(connected)

    const exited = yield* terminateChild(child)

    assert.strictEqual(exited.code, 143)
    assert.isNull(exited.signal)
  }).pipe(Effect.timeout("10 seconds")),
)
