# Asset provenance

Reviewed November 12, 2026. Photography is illustrative stock imagery. It does not depict VENTRO customers, partners, or VENTRO-operated events, and it is not an endorsement.

| Local asset                            | Photographer and original page                                                                                               | License                                          | Treatment                                                                                                                    |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/public/media/gathering.webp` | [Pablo Heimplatz — people partying with confetti](https://unsplash.com/photos/people-partying-with-confetti-ZODcBkEohk8)     | [Unsplash License](https://unsplash.com/license) | Top 78% crop emphasizes confetti and lighting, removes recognizable foreground faces; resized to 1920px and encoded as WebP. |
| `apps/web/public/media/venue.webp`     | [CHUTTERSNAP — conference room with round tables](https://unsplash.com/photos/conference-room-with-round-tables-Q_KdjKxntH8) | [Unsplash License](https://unsplash.com/license) | Resized to 1920px and encoded as WebP.                                                                                       |

The Unsplash license permits commercial use and modification without mandatory attribution. Selling unmodified images and building a competing image service are excluded. The photo license alone does not grant rights to identifiable people, brands, or works visible in an image. These atmosphere images avoid customer or endorsement claims. Visible footer credits are retained voluntarily.

`scripts/fetch-marketing-assets.mjs` is the reproducible acquisition/processing script. `public/media/manifest.json` records the exact source URLs, photo pages, authors, licensing URL, dimensions, blur placeholders, and SHA-256 hashes. The checked-in WebP files run locally without runtime third-party image requests. `next/image` serves responsive optimized variants. No AI-generated event photography is used.

Plus Jakarta Sans, Inter, and IBM Plex Sans Arabic are bundled locally through their Fontsource packages under the SIL Open Font License 1.1. Their unmodified copyright/license notices are retained in [Plus Jakarta Sans](licenses/plus-jakarta-sans-OFL.txt), [Inter](licenses/inter-OFL.txt), and [IBM Plex Sans Arabic](licenses/ibm-plex-sans-arabic-OFL.txt). The VENTRO abstract V, wordmark outlines, icon geometry, SVG exports, and Open Graph composition are original project assets. Making these files available is not a statement about trademark registration.

## Cinematic gallery additions — 2026-11-23

The gallery adds these locally served illustrative images under the [Unsplash License](https://unsplash.com/license). They do not depict VENTRO clients, events, or endorsements. Photo pages and photographer metadata were checked during acquisition.

| Local asset       | Photographer / original page                                                                 | Treatment                                          |
| ----------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `conference.webp` | [Evangeline Shaw — conference](https://unsplash.com/photos/people-in-conference-nwLTVwb7DbU) | Resized to 1400px, WebP quality 78; 99,572 bytes.  |
| `workshop.webp`   | [Headway — collaborative workshop](https://unsplash.com/photos/5QgIuuBxKwM)                  | Resized to 1400px, WebP quality 78; 57,080 bytes.  |
| `networking.webp` | [Antenna — people gathering](https://unsplash.com/photos/cw-cj_nFa14)                        | Resized to 1400px, WebP quality 78; 111,928 bytes. |

`node scripts/fetch-cinematic-assets.mjs` downloads these images and appends their dimensions, hashes, source URLs, and blur placeholders to the existing media manifest. Existing photographs remain intact. No image download is required at runtime. Gallery categories are illustrative; the images are not evidence of specific universities, training programs, or VENTRO-operated events.

## Font delivery copies — 2026-12-04

`apps/web/public/fonts/` contains six byte-identical WOFF2 copies from the existing Fontsource 5.3.0 packages: Inter Latin variable, Plus Jakarta Sans Latin variable, and IBM Plex Sans Arabic at weights 400/500/600/700. Content-hashed filenames, locale-specific preloads and immutable delivery change loading only. The same family names, glyph files and SIL OFL notices linked above are retained; no font or photography redesign is introduced. Production browser regressions compare the served bytes directly with their installed package sources. See [PHASE11_PERFORMANCE.md](PHASE11_PERFORMANCE.md).
