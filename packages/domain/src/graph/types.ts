import { LIMITS, type Port } from "@worca-next/contracts"

export interface Issue {
  code: string
  message: string
  nodeId?: string
  wireId?: string
  wireIds?: readonly string[]
  portId?: string
  /** The graph is unfinished here, not wrong (composer shows work to do). */
  incomplete?: boolean
}

/** Ports only when V4 already resolved them — unresolved/unported nodes are V4's issue. */
export const resolvedPorts = (
  portsOf: (nodeId: string) => PortsResolution | undefined,
  nodeId: string,
): PortsResolution | undefined => {
  const ports = portsOf(nodeId)

  return ports !== undefined && ports.ported ? ports : undefined
}

export const findPort = (ports: readonly Port[] | undefined, portId: string): Port | undefined =>
  ports?.find((port) => port.id === portId)

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export type AddIssue = (
  code: string,
  message: string,
  extra?: Omit<Partial<Issue>, "code" | "message">,
) => void

export interface PortsResolution {
  known: boolean
  ported: boolean
  inputs: readonly Port[]
  outputs: readonly Port[]
  meta?: { placeable?: boolean; verdict?: boolean }
}

export type PortsFn = (nodeId: string) => PortsResolution | null | undefined

export interface ValidationLimits {
  maxNodes: number
  maxWires: number
  minArity: number
  maxArity: number
}

export interface ValidationResult {
  ok: boolean
  errors: Issue[]
  warnings: Issue[]
}

export const DEFAULT_LIMITS: ValidationLimits = Object.freeze({
  maxNodes: LIMITS.maxNodes,
  maxWires: LIMITS.maxWires,
  minArity: LIMITS.minArity,
  maxArity: LIMITS.maxArity,
})
