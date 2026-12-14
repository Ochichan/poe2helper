# Roadmap 08–12 equipment/trade evidence

Measured 2026-12-14 KST from `0b10f95` on Apple arm64 / Darwin 27.3.0,
Node `v26.13.1`, npm `11.20.0`. No game input, screen capture, OCR,
background clipboard read, or background external lookup is used by these flows.
Clipboard reads and Trade2 requests remain explicit button/paste actions.

## Implemented scope

| Roadmap | Evidence in this change |
|---|---|
| 08 | A shared precise eligibility decision returns `satisfied`, `violated`, or `unknown`; labels existing/worsened/recovered/new violations; checks level, Str/Dex/Int, individual elemental floors, optional chaos floor, and post-reservation `SpiritUnreserved`. Total spirit is never substituted. Live candidates with unknown/failed fit cannot be added as recommendations. Existing bow/quiver/two-hand/ring/weapon-set validation remains in listing search and verification. |
| 09 | The cart keeps the existing exact partial knapsack and deterministic capped full search, aborts stale requests, and now runs selected cart candidates through frozen PoB2 verification when available. The Korean result identifies approximate versus PoB2-precise output, evaluated scope, exclusions, cost and budget. Existing 1,000-seed exhaustive and 1,200-seed partial-cart oracle tests cover ordering/budget invariance. |
| 10 | Appraisal remains user-requested: direct paste or one-shot clipboard button, then one live-search action. Input is retained across request errors/rate limits. Results combine price evidence, build delta, save-to-cart and official-trade actions without background clipboard access. |
| 11 | Price evidence deduplicates listing IDs, can exclude mixed league and stale rows, counts unpriced rows, flags extreme asks, reports sample/instant-buy/age/quartiles, and marks confidence `usable`, `caution`, or `withheld`. A separate explicit action repeats the same base/tier search with one selected option removed and reports the option-on/off median difference only when both samples are sufficient. Live-ranker conditions can be saved locally and reopened with league, price cap, Ex/Div currency, slot, goal, realm and instant-buy control intact. Sparse or mostly unpriced samples are not presented as confident value evidence. League is pinned by the caller because the fetch payload omits it. |
| 12 (equipment) | AI equipment combinations use the same precise verifier, require authoritative post-reservation spirit, preserve evaluated/excluded/verified counts, and only create a preview proposal after verification. The proposal engine handles application, cancellation and undo. Read-only calls leave the build unchanged. |

## Functional checks

Command:

```text
npx vitest run tests/roadmapGear.test.ts tests/listingVerification.test.ts tests/tradeAppraisalWorkbench.test.tsx
```

Final changed-path result: **3 files, 35 tests passed**, 3.22 s. The preceding
broader gear/trade run passed **7 files / 51 tests** before the final 20-case
boundary table was added. Coverage includes:

- total spirit 120 / reserved value missing remains unknown;
- post-reservation spirit `-10` is a new violation;
- a 67% single-slot resistance result fails while a 77% complementary combination passes;
- existing, worsened and recovered attribute deficits are distinct;
- 20 separate 1.0 level/attribute/resistance/chaos/spirit boundary cases;
- duplicate, mixed-league, unpriced, sparse and extreme price samples;
- option-on/off paired median evidence and sample-insufficient withholding;
- local search-condition round trip preserving price cap, currency and league;
- 1,000 deterministic exhaustive listing rankings and 1,200 exact partial-cart oracle trials;
- Korean appraisal/live-ranker/cart server rendering.

An additional proposal-integration run including `tests/aiCoach.test.ts` passed
**6 files / 46 tests** after connecting precise listing results to
`createVerifiedProposal` with the exact measured operations and PoB commit.

## Reproducible benchmark

Command (benchmark source is committed and generates deterministic 10/50-listing
inputs):

```text
npx vitest bench --run tests/partialShopCart.bench.ts
```

Vitest 4.1.12 results, 4.516 s total:

| Scenario | Listings | mean ms | p75 ms | p99 ms | samples |
|---|---:|---:|---:|---:|---:|
| small | 10 | 0.7130 | 0.1226 | 16.2025 | 724 |
| tight | 50 | 1.8875 | 0.4282 | 35.0237 | 265 |
| mixed | 50 | 5.0506 | 4.2262 | 54.2111 | 99 |
| loose | 50 | 6.7501 | 7.2630 | 77.3507 | 76 |
| proportional | 50 | 20.0556 | 26.8217 | 110.39 | 25 |
| ties | 50 | 3.7708 | 1.3523 | 42.0985 | 134 |
| single slot | 50 | 2.4825 | 0.5296 | 53.8275 | 202 |

This run occurred in a concurrently active checkout and has high scheduler noise
(RME 37–54%). Treat it as reproducible smoke/performance evidence, not a stable
regression threshold. The exact-oracle tests are the correctness gate.

## Real PoB2 small-set comparison

`scripts/roadmap-gear-pob-30.mjs` starts exactly one pinned PoB2 VM, loads the
redistributable synthetic fixture once, and batches 90 `itemSwapPower` calls.
It compares three candidates in each of 30 sets: attack, survival and balanced
each contribute 10 sets. No network or game process is used.

```text
POB2_TIMEOUT_MS=300000 node scripts/roadmap-gear-pob-30.mjs
```

Measured result: **30/30 first-place matches and 30/30 winners beat keep-current**,
maximum and median loss **0%**, 92 host calls in **29,349.7 ms**. Baseline DPS was 2354.66 and EHP was
4809.561702316. Summary evidence is committed at
`docs/evidence/roadmap/gear-pob-30.json`; the runner prints every candidate's
measured DPS%, EHP%, heuristic and exact score for independent replay.

## Gate status and caveats

- See the [integrated verification log](README.md) for the final typecheck, build and test results.
- `tests/listingPobIntegration.test.ts` now uses a genuinely attribute-valid
  synthetic helmet and a 120-second host allowance. It passed **1/1** in 43.62 s;
  the independently pinned DPS/EHP/resistance values were unchanged.
- The precise verifier audits at most six shortlisted combinations per run. A
  capped fast search remains explicitly labelled partial; it is not claimed as
  a global optimum. Real-corpus 30/30 PoB2 comparison cannot be claimed from the
  synthetic repository fixtures and remains an external-corpus follow-up.
- Trade2 asks are listings, not completed sales. The UI reports them as price
  evidence and never as a cause or realized transaction price.
