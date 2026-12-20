# Economy, crafting, and game-data evidence (roadmap 05, 13–18)

Measured 2026-12-14 KST from `0b10f95` on Apple arm64 / macOS 27.3,
Node `v26.13.1`, npm `11.20.0`, Vitest `4.1.12`. All new reads are
user-initiated or public read-only HTTP requests. No clipboard watcher, screen/OCR,
process-memory access, game input, macro, or background game interaction was added.

## Implemented behavior

| Roadmap | Reproducible result |
|---|---|
| 05 · source labels | Craft odds retain the data/model badge (`mods_by_base` pool versus PoB2 level-decay estimate); the selected league, quote provider, current versus GGG hourly quote, UTC time, missing quote list, user weight override, seed, trials, hits, and stopping condition remain adjacent to results. Unknown price is `null`; an explicitly entered zero-value stash item remains a known zero. |
| 13 · local price history | Live provider snapshots and GGG completed-hour digests persist in `localStorage` on both web and the Tauri webview. Identity is provider + league + canonical item ID + quote currency + UTC observation. Re-fetching the same observation is idempotent. The UI browses 24h/7d/30d/all, shows first/recent observations, volume, provider, and whether a quote may be used for craft cost. Current asking/aggregate prices remain labelled as non-settlement prices. |
| 14 · manual reconciliation | A tab snapshot accepts `name | quantity | unit Ex`, preserves unknown quantity/price separately from zero, rejects an identical snapshot fingerprint, and shows valued versus unpriced lines. Trade requests have caller-supplied deduplication IDs and states requested/completed/cancelled. Only user-confirmed completed trades enter realized profit; requests and cancellations do not. A bounded manual comparator ranks direct, reciprocal, and up-to-four-hop exchange routes while rejecting currency-revisit cycles and unknown rates. Data stays on the device and seller message text is not stored. |
| 15 · craft uncertainty | Seeded simulations accept 1,000–100,000 trials and report a 95% Wilson interval, invalid trials, operation-cap stops, price omissions, and the published weight-model limitation. The deterministic validator uses `max(4 standard errors, 0.1 percentage point)`. |
| 16 · reverse craft / buy | Pasted item text reverse-matches only an unambiguous eligible mod shape, returns minimum iLv, and lists ambiguous/unmatched lines instead of substituting them. The four existing strategies continue to compare expected/P50/P90 cost against same-league live listings. Their results now seed a visible, editable route graph (maximum 40 edges/100 steps) that reports missing-price, unreachable, cycle-safe and step-cap outcomes, accounts for failure-item recovery, and shows exact budget overrun. Plans persist locally with target IDs, data version, steps, trials, weights, and seed; a version mismatch refuses reload. |
| 17 · unified search | The lazy-loaded DB searches stable IDs and Korean/English names across bases, affixes/tiers, uniques, gems, socketables, campaign/endgame areas, and endgame bosses. Campaign entries expose only sourced route/boss-risk/resistance notes. Endgame boss records explicitly say attack/damage fields are absent rather than inventing values. Gem and area/boss results link to the relevant build or campaign view. |
| 18 · patch impact | Opening the patch section lazily loads the pinned 0.5 and 1.0 catalogs and separates added, removed, effect/name changed, official rename, and translation-only rows. Official rename relations are used; a removed ID is never fuzzy-replaced. Search and current-build gem/equipment filters are available. A failed comparison leaves the already loaded craft DB active and reports the failure. |

Price history and the manual stash ledger intentionally do not use the squad server. Desktop and
web each keep their own history; this avoids silently sharing personal market/stash data.

## Automated evidence

Command:

```sh
npx vitest run tests/economyRoadmap.test.ts tests/craftSimEngine.test.ts \
  tests/craftProgram.test.ts tests/craftProbability.test.ts \
  tests/gggExchange.test.ts tests/tradeLedger.test.ts
```

Result: **6 files passed; 53 tests passed, 1 skipped; 6.76 s**. The focused roadmap
suite covers:

- UTC offset normalization and an inclusive 24-hour boundary;
- provider/league isolation, duplicate observation rejection, GGG volume, reciprocal rates;
- missing quantity/price versus real zero, duplicate tab/request prevention, and pending versus realized profit;
- ten independent fixed-seed experiments of 100,000 trials each, all within the documented tolerance;
- twenty known recipe graphs, cycles, a missing-price edge, and a step cap;
- unambiguous pasted-mod reverse matching and an ambiguous line that remains unresolved;
- translation-only, numeric/content change, addition, and deletion classification.

The same command was rerun after the final engine changes: **53 passed, 1 skipped**. The integrated verification log in [README.md](README.md) includes later additions.

After wiring the two acceptance UIs, the focused delta command was:

```sh
npx vitest run tests/economyRoadmap.test.ts
```

Result: **13/13 passed in 1.74 s**. The added cases exercise direct versus multi-hop
exchange ranking, automatic reciprocal rates, no currency revisits, unknown-route handling,
the UI graph parser, recovery-adjusted expected cost, a reachable cycle, a missing-price edge,
and a 5 Ex budget overrun.

`npm run typecheck` completed successfully after the concurrent integrations settled (exit 0,
no diagnostics).

## Honest limits

- GGG hourly history is available only for completed hours the user requests; permitted historical
  data is not backfilled from an undocumented source. Other providers accumulate from the first
  successful local live observation.
- Provider aggregate prices and Trade2 listings are asking/aggregate observations, not proof of a
  completed transaction. Only the manual completed state is treated as realized value.
- The 1.0 server's true affix weights remain unpublished. The UI and results therefore continue to
  identify the PoB2 level-decay model as a strategy-comparison estimate, not a verified server rate.
- Current checked-in sources do not contain a complete monster attack/damage table. Stable area and
  boss search is implemented, and absent combat fields are explicitly reported. No damage number is
  synthesized.
- Patch comparison is between the two pinned local datasets. Artifact hashes are displayed by the
  source data and verified by the repository sync/verify workflow; this UI does not download or trust
  a replacement dataset at runtime.
