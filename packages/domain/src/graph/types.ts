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
