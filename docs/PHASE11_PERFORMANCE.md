# Phase 11 — Performance, mobile and accessibility

Date: 2026-12-04 (Asia/Amman); baseline captured on 2026-12-03. Baseline commit: `2380b0a`. This phase optimizes the existing application without redesigning it. Production launch is not authorized by local verification.

## Scope and preservation

Reviewed the existing Lighthouse/QA/launch reports; root layout/providers and locale handling; marketing route, client boundaries, motion islands and deferred sections; shared UI exports, fonts, images, public/private request policies, navigation, accessibility tests and production configuration. Historical scores are kept separate from measurements at the current baseline.

No visible layout, color, typography, image, spacing, component markup, CSS animation, route URL or interaction was intentionally changed. The new font files are byte-identical copies of the existing pinned Fontsource binaries, retaining their family names, weights and licenses. Resource hints in the document head and cache headers are delivery changes. No dependency was added, no authentication/authorization check relaxed and no private response cache introduced. Database code/schema/migrations/data were not modified. The pre-existing uncommitted `apps/api/test/event-workflows.integration.ts` change was preserved and is excluded from this phase's change inventory.

## Findings and changes

1. **Broad shared-UI imports in the initial graph.** The original loaded chunk included unused Select, Checkbox and MotionSurface implementations. Public consumers now import the existing implementations through narrow package subpaths. The original package entry/exports remain supported. The global error page also needed a narrow Button import: its initial dependency otherwise retained the full shared entry even when no error was displayed.
2. **Reveal imported an unused animation feature bundle.** Its existing implementation now lives in `marketing/reveal.tsx`. Consumers use this entry directly; the original `motion.tsx` re-exports Reveal and retains HeroAtmosphere. The transform, delay, duration, observation threshold, reduced-motion behavior and cleanup are unchanged.
3. **Unsuccessful route-splitting experiment removed.** An asynchronous server-import branch did not remove contact/search code from the initial home graph with this Turbopack/catch-all arrangement; transfer slightly increased. It was reverted before final acceptance. The existing route implementation/metadata remain unchanged. No bundle benefit is claimed merely because a dynamic import was added.
4. **Late font discovery.** Six existing font binaries are served at content-hashed public URLs, with matching font-face rules and locale-specific anonymous preloads (two EN, four AR). Public fonts receive immutable cache headers. Other Fontsource glyph subsets remain available. An early experiment retained duplicate Arabic font-face definitions and fetched both paths; the old four declarations were removed before final acceptance. Font binaries/families/weights and fully loaded appearance are preserved.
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

Final measurement and regression results are pending. The baseline eight-profile data is retained under `.local/phase11/before/`; intermediate diagnostics are under `experiment/` and `after/`, and final acceptance will use `final/`. They are intentionally ignored local artifacts, not repository source or a public deployment.

Baseline mobile performance: EN light 60 / dark 67; AR light 54 / dark 54. Baseline desktop performance: EN light/dark 99; AR light 89 / dark 91. Accessibility is 97 on light mobile and 100 otherwise; Best Practices 100 and SEO 69 in every baseline profile. CLS is already below 0.1 at this baseline; the older historical Arabic 0.199 is not presented as the current before value.

The first corrected full experiment reduced script transfer from 275,343 to 232,592 bytes (15.5%) before the final server-import and pointer changes. This is an intermediate observation, not the final result. The earlier font-duplication experiment and the first formatting-only check failure are not accepted runs; their logs are preserved. No production limit/timeout was changed to pass tests.

## Visual, mobile and accessibility verification

Eight full-page screenshot pairs cover EN/AR, desktop/mobile and both themes. Identical reduced-motion mode is used only for repeatable visual comparison; separate ordinary-motion tests retain the real hero/pinned journey. The comparison checks dimensions and pixels (channel delta greater than eight), while the saved geometry records the hero, header, story, gallery, explorer and footer. Visual results will be recorded after completion.

The new production browser suite checks real font responses/cache headers/hash integrity against the original Fontsource files, duplicate Arabic font downloads, hydration errors, locale/theme, overflow, layout shifts and absence of unnecessary public-page API calls. Existing public tests cover metadata/links, keyboard and mobile navigation, dialogs, concepts, WCAG checks and reduced motion; existing integration browser tests exercise real account/tenant/ticket/live/notification/admin flows on isolated fixtures.

## Remaining issues and release gates

- **Mobile Performance ≥90:** pending final measured result; no 90+ mobile claim is made. Remaining hydration, critical-image/paint and initial dependency costs must be judged against the preserved design/motion requirement and a representative deployment. Local run-to-run CPU variation is material.
- **SEO ≥95:** blocked by the existing intentional noindex/robots policy and local HTTP canonical configuration. `lib/marketing/config.ts` only enables indexing after an approved HTTPS origin and launch policy. No indexing/legal/deployment setting was changed to manufacture a higher score.
- **Accessibility:** Lighthouse is automated, not certification. Final score/WCAG results and any residual findings will be recorded; actual assistive technology and physical-device testing remain deployment acceptance work.
- **Production capacity/operations:** actual CDN/cache behavior, client-IP attribution (F41/S02), managed dependencies, monitoring, restores, privacy/operator acceptance and external SMTP/staging remain separate gates from earlier phases. No new field/load/provider claim is made.

## Executed checks and exact changed files

Final command results and inventory will be populated after acceptance. No subsequent phase, payment activation, production deployment or publication is part of this task.
