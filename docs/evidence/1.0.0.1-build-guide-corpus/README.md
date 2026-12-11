# External `.build` corpus evidence — 2026-12-11

This evidence validates the production `.build` importer, serializer, and built editor UI against public files without copying third-party payloads into this repository.

## Corpus inventory

- 42 URL-pinned external artifacts in [`external-corpus.ts`](../../../tests/fixtures/official-build/external-corpus.ts).
- 38 published creator or official `.build` files, all with distinct byte SHA-256 values.
- 37 distinct normalized JSON values. The only semantic duplicate is the GGG Titan example mirrored by two public tools.
- 4 synthetic external examples, explicitly tagged `synthetic-example` and excluded from the published-file count and default UI smoke.
- 7 named authors: Ferox, Fubgun, Grinding Gear Games, GuyThatDies, NeoDaFosta, aer0, and animeprincess.
- 8 ascendancy IDs across 6 base classes: `Huntress1`, `Mercenary3`, `Monk1`, `Ranger1`, `Sorceress1`, `Sorceress3`, `Warrior1`, and `Warrior2`.
- Content-version labels: 32 files from 0.5/0.5.5, 4 public 1.0-prepared Sorceress3 files, and 2 version-unspecified GGG examples.
- Aggregate stress volume across the 38 published files: 4,391 passive entries, 392 skill groups, and 491 inventory-slot entries.
- 8 public origin repositories. Every row records the immutable original raw URL, byte SHA-256, origin, content version, author, ascendancy, and collection counts.

The four 1.0-prepared files are the GuyThatDies Sand Djinn progression published from `UtkarshBehre/Poe2Builds`; their notes explicitly carry 1.0 support names and behavior. They are real creator-attributed exports, not the local generated fixtures.

## What is not counted as a published external `.build`

- PoB2 XML is a different format. The repository's `tests/fixtures/pob2-codec/**/*.xml` files are not part of this corpus.
- The 11 files under `docs/build-guides-1.0/` are local generated guides with empty official collections; they are not counted as externally published files.
- The four URL-pinned Claude/example payloads remain useful parser-shape probes but are tagged synthetic and excluded from the default real-app run.
- No downloaded payload is checked in or republished. Tests fetch only the immutable public original URLs and verify their hashes in memory.

## Reproduction

Production parser and serializer, including all published and synthetic shape probes:

```sh
EXTERNAL_GUIDE_CORPUS=1 npx vitest run tests/externalBuildCorpus.test.ts
```

Result: 42/42 imports accepted; serialized JSON values equal their sources.

Built editor UI, published files only:

```sh
npm run build
PLAYWRIGHT_MODULE=/absolute/path/to/playwright \
CHROMIUM_PATH=/absolute/path/to/chrome \
node scripts/external-guide-corpus-smoke.mjs
```

Result: 38/38 file-picker imports and browser downloads preserve the source JSON value. The smoke also snapshots and verifies `pob2State`, saved builds, AI settings, client language, regex slots, and Build Planner directory settings. Batches of eight use fresh browser contexts to avoid Chromium's multiple-automatic-download limit.

Launch-gem pasted-guide regression:

```sh
npx vitest run tests/guideImportEngine.test.ts tests/officialLaunchGemGuide.test.tsx tests/guideExport.test.ts
```

Result: 43/43 tests pass, including Korean/English launch names, exact GGG metadata IDs, and refusing to guess between same-name official gems.

## Defect found and fixed

The pasted-guide matcher used the launch catalog's legacy `name` field, which intentionally contains the exact GGG metadata path. Consequently, real English and Korean 1.0 client names were not recognized. Replacing it with the separately verified `nameEn`/`nameKo` fields fixed bilingual matching.

The matcher now keeps exact metadata IDs in a separate authoritative index. If two official gems share a display name, such as the two `Rending Dash` records, a display-name-only paste stays unresolved instead of silently selecting the first ID. An explicit metadata path still imports exactly. The pre-existing active/support collision behavior remains available only when the author explicitly labels the support.

## Gate note

`npm run build` completed and produced the tested `dist`, but Vite emitted its pre-existing chunk-size warning for the 2.58 MB main chunk. Under the bounded Fable contract, that warning is reported as a gate failure even though the command exited zero; this change does not alter bundle splitting.
