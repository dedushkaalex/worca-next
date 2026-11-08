import { HealthSchema, InstanceIdentitySchema } from "@worca-next/contracts"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

export class SystemApi extends HttpApiGroup.make("system", { topLevel: true }).add(
  HttpApiEndpoint.get("health", "/api/health", { success: HealthSchema }),
  HttpApiEndpoint.get("identity", "/api/identity", { success: InstanceIdentitySchema }),
) {}
