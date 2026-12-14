# apps/web

Landing page and (from Prompt 10) the dashboard. Next.js 16 App Router, Tailwind 4, Motion, uPlot, React Three Fiber.

## Run

```
npm run dev -w @blackbox/web          # http://localhost:3000
npm run build -w @blackbox/web && npm run start -w @blackbox/web   # production check
```

`/design` is the style guide (dev only; a production build answers 404).

## Settings

- `NEXT_PUBLIC_APP_NAME` display name (default Blackbox).
- `NEXT_PUBLIC_GITHUB_URL` optional; shows a "View the source" button when set.
- `NEXT_PUBLIC_API_URL` where the browser connects Socket.IO (default `http://localhost:4000`).
- `API_ORIGIN` where Next forwards `/api/*` (default `http://localhost:4000`). One origin means the session cookie is first-party.

## The signed-in app

Routes: `/login`, `/signup`, `/app` (overview), `/app/servers`, `/app/servers/new` (onboarding), `/app/servers/[id]` (Overview, Services, Logs, Incidents, Settings tabs), `/app/incidents`, `/app/settings`. `src/proxy.ts` sends visitors without a session cookie to `/login`; the api is the real authority.

Data: `src/lib/api/` (typed client that checks every answer against the shared Zod schema, plus TanStack Query hooks) and `src/lib/live.ts` (one shared Socket.IO connection, `useLiveServer(id)` merges events into the query cache). Shortcuts: `g o`, `g s`, `g i`, `g ,` to jump, `/` to focus log search.

## Incident report and replay

`/app/incidents/[id]` shows the plain-English report on the left and the replay on the right (stacked on phones). The replay keeps its playhead in refs and moves it with `requestAnimationFrame`: charts, scrubber and clock are updated through `style.transform`, and React re-renders only when the whole second changes (processes and log panels). The area after the playhead is dimmed to "reveal" the data, and the crash is a red line plus a short red flash (skipped with reduced motion). Hovering an evidence line marks that moment in the charts and logs; clicking it jumps there. `?t=` (ISO time, epoch seconds or milliseconds) sets the start. Keys: Space play or pause, arrows move 5 s, Shift plus arrows 1 minute, Home and End. Pure helpers are in `src/lib/replay-math.ts` with unit tests.

Tests: `npm run e2e -w @blackbox/web` runs Playwright against `next dev` on port 3100 with the api mocked in the browser (uses Edge; set `PW_CHANNEL=chrome` elsewhere).

## Design rules

- Tokens live in `src/app/globals.css` (CSS variables, exposed to Tailwind). Dark only.
- Animate `transform` and `opacity` only. `prefers-reduced-motion` turns off scroll animation, rotation and the replay loop (a static final frame shows instead).
- The 3D black box (`components/landing/black-box-3d.tsx`) loads only on screens 1024px and wider without reduced motion, after first interaction or 6 s. Everything else sees the SVG `static-box.tsx`.
- Grain is baked into `public/grain.png` (`node apps/web/scripts/make-grain.mjs` regenerates it). A full-screen overlay or SVG filter made headless Lighthouse 20 to 30 points slower, so do not reintroduce one.

## Measured (production build, Lighthouse 13, a slow dev laptop)

Accessibility 100, LCP 0.2 s desktop and 0.8 s mobile, CLS 0. Performance is 67 to 99 on desktop and 75 to 80 on mobile; scores swing a lot between runs on this machine, so re-check on faster hardware or CI.
