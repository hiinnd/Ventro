# Phase 11 — Performance, mobile and accessibility

Date: 2026-12-04 (Asia/Amman); baseline captured on 2026-12-03. Baseline commit: `2380b0a`. This phase optimizes the existing application without redesigning it. Production launch is not authorized by local verification.

## Scope and preservation

Reviewed the existing Lighthouse/QA/launch reports; root layout/providers and locale handling; marketing route, client boundaries, motion islands and deferred sections; shared UI exports, fonts, images, public/private request policies, navigation, accessibility tests and production configuration. Historical scores are kept separate from measurements at the current baseline.

No visible layout, color, typography, image, spacing, component markup, CSS animation, route URL or interaction was intentionally changed. The new font files are byte-identical copies of the existing pinned Fontsource binaries, retaining their family names, weights and licenses. Resource hints in the document head and cache headers are delivery changes. No dependency was added, no authentication/authorization check relaxed and no private response cache introduced. Database code/schema/migrations/data were not modified. The pre-existing uncommitted `apps/api/test/event-workflows.integration.ts` change was preserved and is excluded from this phase's change inventory.

## Findings and changes

1. **Broad shared-UI imports in the initial graph.** The original loaded chunk included unused Select, Checkbox and MotionSurface implementations. Public consumers now import the existing implementations through narrow package subpaths. The original package entry/exports remain supported. The global error page also needed a narrow Button import: its initial dependency otherwise retained the full shared entry even when no error was displayed.
2. **Reveal imported an unused animation feature bundle.** Its existing implementation now lives in `marketing/reveal.tsx`. Consumers use this entry directly; the original `motion.tsx` re-exports Reveal and retains HeroAtmosphere. The transform, delay, duration, observation threshold, reduced-motion behavior and cleanup are unchanged.
3. **Unsuccessful route-splitting experiment removed.** An asynchronous server-import branch did not remove contact/search code from the initial home graph with this Turbopack/catch-all arrangement; transfer slightly increased. It was reverted before final acceptance. The existing route implementation/metadata remain unchanged. No bundle benefit is claimed merely because a dynamic import was added.
4. **Late font discovery.** Six existing font binaries are served at content-hashed public URLs, with matching font-face rules and locale-specific anonymous preloads (two EN; AR regular on mobile, all four AR weights above 760px). All actually used weights remain available to CSS. Public fonts receive immutable cache headers. Other Fontsource glyph subsets remain available. An early experiment retained duplicate Arabic font-face definitions and fetched both paths; the old four declarations were removed before final acceptance. Font binaries/families/weights and fully loaded appearance are preserved.
5. **Pointer work before frame scheduling.** Hero tilt now reads bounds only inside the pending animation frame for the latest pointer position. A live MediaQueryList is reused instead of created on every event. Existing transforms, touch exclusion, reduced-motion gate, reset and cancellation remain; no new scroll handler or scroll-jacking was added.
6. **Measurement coverage.** `apps/web/scripts/lighthouse.mjs` now covers EN/AR × mobile/desktop × light/dark, verifies actual theme/direction, retains raw HTML/JSON, supports explicit profile selection/repeated runs and uses Lighthouse's installed browser driver. There is no new browser dependency.

Existing native lazy images, responsive dimensions/quality, local photography, deferred journey/explorer, document language/direction, semantic headings, navigation and all motion remain. Private session, tenant, ticket, verification and personalized APIs retain their existing no-store/live authorization behavior. Public font caching is not a reason to cache private data.

## Measurement method

Fresh production builds before and after, served by an owned `next start` process at `http://127.0.0.1:3033`. Lighthouse 13.6.0 and installed local Chrome, serial runs on the same Windows host. Both use the legacy headless flags `--headless --disable-gpu --no-first-run`, the default simulated mobile profile and the existing explicit desktop profile (1350×940, CPU ×1, 40 ms RTT, 10,240 Kbps). Mobile settings and user agent are retained in each raw report. GPU-disabled local lab results are not physical-device/field Core Web Vitals or CDN measurements.

Server rendering/image optimization is warmed equally; Lighthouse resets browser storage/cache per measured navigation. Theme uses browser media emulation and direction is checked against the locale. All eight primary profiles are recorded, including unfavorable results; experimental runs are not substituted selectively. The baseline helper and tracked runner use the same Lighthouse options/warm-up/media procedure. An after-audit viewport query is not treated as the audited screen size because Lighthouse resets metrics during cleanup; `configSettings.screenEmulation` is the measurement source.

Reproduce from the repository with a production server running, for example in PowerShell:

```powershell
$env:LIGHTHOUSE_URL = 'http://127.0.0.1:3033'
$env:LIGHTHOUSE_OUTPUT_DIR = "$PWD/.local/phase11/final"
pnpm --filter @ventro/web audit:lighthouse
```

`LIGHTHOUSE_PROFILES=en-mobile-light,ar-mobile-light` selects profiles; `LIGHTHOUSE_RUNS=3` retains three complete repetitions rather than picking a best score. Do not compare simultaneous builds/browser suites or change throttling to meet a target.

## Production results

Accepted Phase 11 measurements are retained under `.local/phase11/accepted/`; repeated mobile controls are `repeat-before/` and `repeat-final/`. Other directories are intermediate diagnostics, not selectively substituted acceptance runs. These are ignored local artifacts, not a public deployment. The accepted implementation was committed as `401bb34`; subsequent Phase 12 QA results are recorded separately.

| Profile          | Before Performance | Accepted Performance | Accessibility | Best Practices | SEO | Accepted CLS |
| ---------------- | ------------------ | -------------------- | ------------- | -------------- | --- | ------------ |
| EN mobile light  | 60                 | 82                   | 97            | 100            | 69  | 0            |
| AR mobile light  | 54                 | 56                   | 97            | 100            | 69  | 0.00257      |
| EN desktop light | 99                 | 99                   | 100           | 100            | 69  | 0            |
| AR desktop light | 89                 | 87                   | 100           | 100            | 69  | 0.02225      |
| EN mobile dark   | 67                 | 57                   | 100           | 100            | 69  | 0            |
| AR mobile dark   | 54                 | 56                   | 100           | 100            | 69  | 0.00257      |
| EN desktop dark  | 99                 | 99                   | 100           | 100            | 69  | 0            |
| AR desktop dark  | 91                 | 87                   | 100           | 100            | 69  | 0.03349      |

Single-run variance is material, including the EN dark regression above. Three controlled light-mobile repetitions per locale produced EN scores [57,58,61] before and [62,65,62] after (median 58 to 62); AR [54,55,57] before and [58,59,63] after (55 to 59). Median EN LCP improved from 4325 to 4029ms and TBT from 1785 to 1156ms; AR LCP from 4701 to 4576ms and TBT from 2229 to 1141ms. These results do not meet the Performance >=90 target. An intermediate font candidate scored better but regressed Arabic LCP and was not accepted.

Baseline mobile performance: EN light 60 / dark 67; AR light 54 / dark 54. Baseline desktop performance: EN light/dark 99; AR light 89 / dark 91. Accessibility is 97 on light mobile and 100 otherwise; Best Practices 100 and SEO 69 in every baseline profile. CLS is already below 0.1 at this baseline; the older historical Arabic 0.199 is not presented as the current before value.

The accepted EN mobile light report transfers 232,613 script bytes versus 275,343 before, a 15.5% reduction. Photography is unchanged. The earlier font-duplication experiment and first formatting-only check failure are not accepted runs; their logs are preserved. No production limit/timeout was changed to pass tests.

## Visual, mobile and accessibility verification

Eight full-page screenshot pairs cover EN/AR, desktop/mobile and both themes. Identical reduced-motion mode is used only for repeatable visual comparison; separate ordinary-motion tests retain the real hero/pinned journey. Accepted comparison evidence is `.local/phase11/visual-accepted/summary.json`: all eight have the same dimensions and recorded geometry, five are exactly pixel-identical, and at most ten pixels differ by more than eight channel values (EN desktop light, maximum delta25). EN/AR desktop dark have small raster differences, maximum channel deltas4/3 respectively. This is measured near-identity, not a claim that every pixel of every pair matches.

The new production browser suite checks real font responses/cache headers/hash integrity against the original Fontsource files, duplicate Arabic font downloads, hydration errors, locale/theme, overflow, layout shifts and absence of unnecessary public-page API calls. Existing public tests cover metadata/links, keyboard and mobile navigation, dialogs, concepts, WCAG checks and reduced motion; existing integration browser tests exercise real account/tenant/ticket/live/notification/admin flows on isolated fixtures.

## Remaining issues and release gates

- **Mobile Performance ≥90:** INCOMPLETE; not achieved. Remaining hydration, critical-image/paint and initial dependency costs must be judged against the preserved design/motion requirement and a representative deployment. Local run-to-run CPU variation is material.
- **SEO ≥95:** blocked by the existing intentional noindex/robots policy and local HTTP canonical configuration. `lib/marketing/config.ts` only enables indexing after an approved HTTPS origin and launch policy. No indexing/legal/deployment setting was changed to manufacture a higher score.
- **Accessibility:** accepted Lighthouse97 for light mobile and100 otherwise; light-mobile poster-label contrast remains an automated finding. Existing colors were preserved. Lighthouse and axe are automated, not certification; actual assistive technology and physical-device testing remain acceptance work.
- **Production capacity/operations:** actual CDN/cache behavior, client-IP attribution (F41/S02), managed dependencies, monitoring, restores, privacy/operator acceptance and external SMTP/staging remain separate gates from earlier phases. No new field/load/provider claim is made.

## Executed checks and exact changed files

`pnpm check` passed (lint, types, 48 API +46 web unit tests and production builds); a final web build after the mobile Arabic preload refinement passed. The new 12-case font/hydration/touch-navigation browser suite passed before that final preload refinement and is rerun against the final implementation in Phase12; do not substitute its earlier run for complete current platform acceptance.

Changed in Phase11: UI package subpath exports and `direction.ts`; marketing/root error and locale-provider narrow imports; `marketing/reveal.tsx`, `motion.tsx`, `hero-stage.tsx` and Reveal consumer imports; root layout, `font-delivery.css`, globals/font preloads, six public font copies and Next font cache headers; Lighthouse runner, `performance-accessibility.spec.ts`, resource-referrer assertions in `security-hardening.spec.ts`, asset licensing and this report. The catch-all page experiment was reverted. No dependencies were added. Phase12 is a separately requested verification task; no production deployment or payment activation occurred.
