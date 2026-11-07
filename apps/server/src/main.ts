import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { ServerLive } from "./server.ts"

const port = Number(process.env.PORT ?? 4317)

Layer.launch(ServerLive({ port })).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain)
