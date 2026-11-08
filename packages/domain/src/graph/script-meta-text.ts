/** The two text normalizations the script sidecar readers share: `trimmed`
 *  (baseline `trim()` on any value, "" for non-strings) and `nonEmpty` (trimmed
 *  or "", so an absent/blank value stays absent). One home so the port, value
 *  and fact readers cannot drift. */

export const trimmed = (value: unknown): string => (typeof value === "string" ? value.trim() : "")

export const nonEmpty = (value: unknown): string =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : ""
