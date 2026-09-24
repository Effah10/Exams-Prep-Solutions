# Student portal navigation performance (local)

Measured against Next.js **16.3.5**. Production served with `next start -p 3001`. Development timings from the same machine’s `next dev` server logs.

## Confirmed causes (with evidence)

1. **Full-screen branded splash on soft nav**  
   Student segment `loading.tsx` / settings Suspense used `LoadingState` / `BrandLoadingFallback` with default `fullScreen` → CSS `fixed inset-0 z-[100]`, painting over the still-mounted sidebar/topbar. Dashboard had no segment loader, so returns to Dashboard felt faster.  
   Evidence: prior `subjects/loading.tsx` + `loading-state.tsx` (`fullScreen ? "fixed inset-0 z-[100]"`).

2. **Layout blocked on avatar signed URLs**  
   Student layout awaited Storage signing on every navigation.  
   Evidence: layout now loads path only and serves `<img src="/api/student/avatar">`; signing happens in `GET /api/student/avatar`.

3. **Repeated auth/profile work in one request**  
   Layout + page each called `requireStudent` / avatar path without request dedupe.  
   Evidence: `cache()` on `requireUser` / `requireStudent`, `loadCachedStudentAvatarPath`, catalogue/counts, onboarding.

4. **Settings tabs triggered RSC**  
   `router.push(?tab=)` for every tab.  
   Evidence: tabs now use local state + `history.pushState` with `popstate` + unsaved confirm.

5. **Subject detail waterfall**  
   Catalogue → topics → topic counts ran sequentially; published list + counts not parallel/deduped.  
   Evidence: `Promise.all` for published+counts and for topics+topicCounts; `cache(loadStudentSubjectsCatalogue)`.

6. **Dev compile cost (real, but not the only cause)**  
   Pre-fix `next dev` log on this machine: `GET /student/dashboard 200 in 7.1s`, `GET /student/subjects 200 in 7.8s` (next.js compile + proxy + application). Production removes compile delay; the splash and waterfalls still applied in both modes.

## Changes made

| Area | Change |
| --- | --- |
| Loading boundaries | `(student)/student/loading.tsx`, `subjects/loading.tsx`, `settings/loading.tsx` → `StudentContentLoading` in-main skeletons |
| Avatar | Signed URL deferred to `/api/student/avatar`; layout/settings share cached path lookup |
| Auth/data | React `cache()` dedupe; parallel shell + detail fetches |
| Settings tabs | Client tab switch + `pushState` (deep links / Back / unsaved kept) |
| Bundle | `AvatarCropDialog` dynamic-imported when a photo file is chosen |
| Sharp | Remains server-only via `storage.ts` (`server-only`); not imported from client settings |

## Timings (same conditions)

| Journey | Mode | Observation |
| --- | --- | --- |
| Unauthenticated `/student/*` | prod `:3001` | `307` → login in **~4ms** server time (curl) — auth gate intact |
| `/login` HTML | prod `:3001` | **~55ms** TTFB (curl) |
| Dashboard / Subjects first document | **dev** (pre-fix log) | **7.1s / 7.8s** wall (compile + proxy + app) |
| Soft nav splash | before | Full-viewport BrandSpinner overlay |
| Soft nav feedback | after | In-content skeleton only; shell CSS remains mounted |
| Settings tabs | after | No server round-trip; UI switches on click |

## Seamless soft navigation (follow-up)

The in-content skeletons were real Next.js `loading.tsx` boundaries — **not** a timer. They appeared as soon as a click started an RSC fetch.

To make Dashboard ↔ Subjects ↔ Settings feel continuous:

- Removed student segment `loading.tsx` files so the **previous page stays on screen** until the next page is ready (no content wipe).
- Set `prefetch` on primary sidebar / settings links so dynamic routes prefetch **full** RSC data in production (Next default skips full prefetch when there is no `loading.js`).
- Settings `Suspense` fallback is `null` (only needed for `useSearchParams`).
- Tiny gold pending dot on the clicked nav item via `useLinkStatus` — does not replace main content.

Slow networks can still delay the swap; that remaining wait is auth/DB/RTT, not a forced loader.

Illustrative frames (not a substitute for signed-in Soft nav timing):

- Before: `docs/screenshots/student-nav-loading-before.png` (+ HTML twin) — full-viewport splash covering the shell.
- After: `docs/screenshots/student-nav-loading-after.png` (+ HTML twin) — sidebar/topbar stable; skeleton in the main column.

Re-check signed-in journeys on `next start -p 3001` after logging in; confirm no `fixed inset-0` BrandSpinner during Dashboard ↔ Subjects ↔ Settings.

## Photo editor (NEXT — not redesigned here)


Observed / known issues to address next:

- Mobile crop controls compete with the canvas; dense layout.
- Zoom/pan affordances easy to miss; limited keyboard-first crop flow.
- Crop dialog now loads on file pick only (bundle deferred); visual redesign still required.

## Verification run

- `npm test` — 130 pass, 2 skipped  
- `npm run lint` — clean  
- `npx tsc --noEmit` — clean  
- `npm run i18n:check` — OK  
- `npm run build` — Next.js 16.3.5 production build OK (`/api/student/avatar` listed)
