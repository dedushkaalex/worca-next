import { LIMITS, type Port } from "@worca-next/contracts"

export interface Issue {
  code: string
  message: string
  nodeId?: string
  wireId?: string
  portId?: string
  /** The graph is unfinished here, not wrong (composer shows work to do). */
  incomplete?: boolean
}

export interface PortsResolution {
  known: boolean
  ported: boolean
  inputs: readonly Port[]
  outputs: readonly Port[]
  meta?: { placeable?: boolean }
}

export type PortsFn = (nodeId: string) => PortsResolution | null | undefined

export interface ValidationLimits {
  maxNodes: number
  maxWires: number
}

export interface ValidationResult {
  ok: boolean
  errors: Issue[]
  warnings: Issue[]
}

export const DEFAULT_LIMITS: ValidationLimits = Object.freeze({
  maxNodes: LIMITS.maxNodes,
  maxWires: LIMITS.maxWires,
})
