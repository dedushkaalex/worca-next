/** Library entry: importing the package must not start the runtime (the bin is
 *  `bin/worca.mjs` → `src/main.ts`). Tests and future callers use these. */
export { rootCommand } from "./command.ts"
export { EXIT_CODES, PRODUCED_EXIT_CODES } from "./exit-codes.ts"
export { runCli } from "./run.ts"
