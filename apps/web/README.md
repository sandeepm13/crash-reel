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

## Design rules

- Tokens live in `src/app/globals.css` (CSS variables, exposed to Tailwind). Dark only.
- Animate `transform` and `opacity` only. `prefers-reduced-motion` turns off scroll animation, rotation and the replay loop (a static final frame shows instead).
- The 3D black box (`components/landing/black-box-3d.tsx`) loads only on screens 1024px and wider without reduced motion, after first interaction or 6 s. Everything else sees the SVG `static-box.tsx`.
- Grain is baked into `public/grain.png` (`node apps/web/scripts/make-grain.mjs` regenerates it). A full-screen overlay or SVG filter made headless Lighthouse 20 to 30 points slower, so do not reintroduce one.

## Measured (production build, Lighthouse 13, a slow dev laptop)

Accessibility 100, LCP 0.2 s desktop and 0.8 s mobile, CLS 0. Performance is 67 to 99 on desktop and 75 to 80 on mobile; scores swing a lot between runs on this machine, so re-check on faster hardware or CI.
