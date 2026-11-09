import { createHash } from "node:crypto"
import { mkdir, readFile, stat, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"

/** Run-store root: `WORCA_RUN_STORE` when set, else `<workdir>/.worca/runs`.
 *  The store is the M2.0 stand-in for the T5.5e storage service; artifacts rows
 *  point at these absolute files. */
export const runStoreRoot = (workdir: string): string =>
  process.env["WORCA_RUN_STORE"] ?? join(workdir, ".worca", "runs")

export const runDir = (root: string, runId: string): string => join(root, runId)

export const nodeDir = (root: string, runId: string, nodeExecutionId: string): string =>
  join(runDir(root, runId), "nodes", nodeExecutionId)

/** Output path allocated before the session (spec §7): `<portId>.<md|json|txt>`;
 *  `void` ports get no file. */
export const outputPath = (
  directory: string,
  portId: string,
  type: "md" | "json" | "void" | "any",
): string | undefined => {
  if (type === "void") {
    return undefined
  }

  const extension = type === "json" ? "json" : type === "md" ? "md" : "txt"

  return join(directory, `${portId}.${extension}`)
}

export const ensureDirectory = async (directory: string): Promise<void> => {
  await mkdir(directory, { recursive: true })
}

export const writeTextFile = async (file: string, content: string): Promise<void> => {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content, "utf8")
}

export interface StoredFile {
  readonly absolutePath: string
  readonly byteSize: number
  readonly sha256: string
}

export const readStoredFile = async (file: string): Promise<StoredFile | undefined> => {
  try {
    const [buffer, info] = await Promise.all([readFile(file), stat(file)])

    return {
      absolutePath: file,
      byteSize: info.size,
      sha256: createHash("sha256").update(buffer).digest("hex"),
    }
  } catch {
    return undefined
  }
}

export const fileExists = async (file: string): Promise<boolean> => {
  try {
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

export const digestOf = async (file: string): Promise<string | undefined> => {
  try {
    const buffer = await readFile(file)

    return createHash("sha256").update(buffer).digest("hex")
  } catch {
    return undefined
  }
}

export const readJsonFile = async (file: string): Promise<unknown> => {
  try {
    return JSON.parse(await readFile(file, "utf8")) as unknown
  } catch {
    return undefined
  }
}
