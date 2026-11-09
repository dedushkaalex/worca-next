/// <reference types="vite/client" />

/** Build-time environment visible to the web bundle. Only `VITE_`-prefixed
 *  variables are inlined by Vite; everything else stays server-side. */
interface ImportMetaEnv {
  /** Base URL of the Worca HTTP API, e.g. `/api` or `http://localhost:3000/api`. */
  readonly VITE_API_BASE_URL?: string
  /** E2E/dev override for the list poll interval (ms); default 5000. */
  readonly VITE_RUNS_POLL_INTERVAL_MS?: string
  /** E2E/dev override for the detail poll interval (ms); default 3000. */
  readonly VITE_RUN_DETAIL_POLL_INTERVAL_MS?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
