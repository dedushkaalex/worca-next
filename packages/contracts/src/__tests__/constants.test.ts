import { describe, expect, it } from "vitest"
import {
  DEFAULT_MAX_CYCLES,
  KEYED_KINDS,
  LIMITS,
  MAX_PORTS_PER_SIDE,
  NODE_ID_RE,
  NODE_KINDS,
  PORT_ID_RE,
  PORT_TYPES,
  WIRE_ID_RE,
} from "../graph.ts"

describe("graph constants are the single source", () => {
  it("lists every v2 node kind once", () => {
    expect([...NODE_KINDS]).toEqual(["agent", "script", "task", "end", "and", "or", "combine"])
    expect([...KEYED_KINDS]).toEqual(["agent", "script"])
    expect([...PORT_TYPES]).toEqual(["md", "json", "void", "any"])
  })

  it("keeps the baseline limits", () => {
    expect(LIMITS.maxNodes).toBe(80)
    expect(LIMITS.maxWires).toBe(200)
    expect(LIMITS.maxPortsPerSide).toBe(MAX_PORTS_PER_SIDE)
    expect(LIMITS.maxCycles).toBe(20)
    expect(DEFAULT_MAX_CYCLES).toBe(3)
  })

  it("is frozen, so a consumer cannot mutate the shared vocabulary", () => {
    expect(Object.isFrozen(NODE_KINDS)).toBe(true)
    expect(Object.isFrozen(KEYED_KINDS)).toBe(true)
    expect(Object.isFrozen(PORT_TYPES)).toBe(true)
    expect(Object.isFrozen(LIMITS)).toBe(true)
  })

  it("keeps the baseline id shapes", () => {
    expect(NODE_ID_RE.test("n_task1")).toBe(true)
    expect(NODE_ID_RE.test("n_task_1")).toBe(false)
    expect(WIRE_ID_RE.test("w1")).toBe(true)
    expect(WIRE_ID_RE.test("w_1")).toBe(true)
    expect(WIRE_ID_RE.test("1")).toBe(false)
    expect(PORT_ID_RE.test("planMd")).toBe(true)
    expect(PORT_ID_RE.test("Plan")).toBe(false)
  })
})
