# UI screenshots (mock API)

Generated from `apps/web` against the contract-backed mock API
(`apps/web/mock-server.config.ts`) with seeded runs. They are reference
material for design reviews, not golden tests.

Regenerate:

```sh
pnpm -C apps/web exec mcs --config mock-server.config.ts   # mock API
VITE_API_BASE_URL=http://127.0.0.1:5176/api pnpm dev:web    # Vite
# seed runs: POST http://127.0.0.1:5176/api/__mock/runs {"runs":[...]}
# screenshot /runs with Playwright at 1440x1000
```

Current set: `runs-list.png` (all urgency sections), `runs-filtered.png`
(status=done filter), `runs-empty.png` (empty state).
