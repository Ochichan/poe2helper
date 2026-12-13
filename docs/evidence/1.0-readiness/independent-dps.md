# Independent PoE 2 1.0 DPS calculators

Live checks used fresh isolated browser profiles and a synthetic target only. No account was used, no character was loaded, and no build was uploaded. Observed 2026-12-11 21:17–21:23 KST (12:17–12:23 UTC).

## Exalted.gg

Sources: [live calculator](https://exalted.gg/poe2/) · [developer announcement](https://www.reddit.com/r/pathofexile2builds/comments/1yhxlxo/i_spent_a_year_parttime_and_7_months_fulltime/)

- This is an independent calculator implementation rather than a wrapper around PoB2. The live root response had `Last-Modified: Fri, 11 Dec 2026 04:40:51 GMT`; the site exposed no calculator commit or explicit game-data patch identifier in its UI.
- The developer announcement said the new tree, Shadow, Duelist, and new weapons would be added after their release. That makes the site's `1.0 Saves` label insufficient evidence that every 1.0 calculation input is already supported.
- In the live Gemcutting panel, searching for `Cyclone` returned `No matches`. The passive-tree editor exposed weapon sets I and II only; no set III selector was present. A Master at Arms selection was not exposed in the tested flow.
- Because Cyclone and the required Master at Arms/third-set context were unavailable, the controlled weapon case could not be entered and no DPS number was produced. This is an observed coverage gap, not a claim that the site's existing calculations are wrong.

Decision: promising independent implementation, but not currently usable as an independent numerical oracle for the released Master at Arms Cyclone case.

## myPoe2Forge

Sources: [public engine status](https://api.mypoe2forge.com/client-compute) · [1.0 starter list](https://mypoe2forge.com/starter) · [Cyclone starter detail](https://mypoe2forge.com/starter/knight_cyclone) · [reported PoB2 commit](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/commit/97b8e1d340ec2a498ac15818885033a1c6370236)

- The live public engine-status response reported engine version `0.23.1`, PoB2 commit `97b8e1d340ec2a498ac15818885033a1c6370236`, and game patch `0.5.5.10`.
- The site does have a Duelist Knight Cyclone launch guide, but labels it `Not measured · confirmed after 1.0`. Its detail page says `Based on 0.5.5`, uses `0.5.5` tree examples, and says the 1.0 tree still needs to be redrawn.
- At the observation time, the live starter list explicitly said Master at Arms was left out. Consequently it supplied neither a Master at Arms context nor a third weapon-set calculation.
- The calculator accepts PoB2 code or XML and calculates on its server. No synthetic code was submitted because the status endpoint already established that the active engine is `0.5.5.10`, not a 1.0 engine, and the requested test prohibited uploads.

Decision: not an independent engine and not a 1.0 numerical oracle at this time. It is useful as a transparent launch-guide source, but its current Cyclone page deliberately provides no DPS result to compare.

## Result for the controlled comparison

Neither service exposed a compatible released-1.0 Master at Arms Cyclone calculation, so there is no like-for-like number to compare with the verified primary weapon physical rate. Treating either service's older or unmeasured output as independent 1.0 confirmation would overstate the evidence.

## PoBR, Maxroll and a weapon calculation

PoBR's public Rust/WASM release v0.0.60 ships game data 0.5.5.10. The public release omits Master at Arms and the player Cyclone gem. Its development compiler accepts 1.0 data. The proposed 1.0.0.1 production data lock was still awaiting validation in PR 447 at 21:22 KST. [Released WASM and CLI](https://github.com/ackness/pobr/releases/tag/v0.0.60) · [Compiler update](https://github.com/ackness/pobr/pull/446) · [Candidate data lock](https://github.com/ackness/pobr/pull/447)

PoBR's data supplier published the independent extraction on December 11 at 20:48 KST. The SHA-256 of `repoe-facts-1.0.0.1.zip` is `b0c68e7b01216fa328fae5050e31f5b75b6c9dc442bc94f969310e7d77536c1b`. All 8,440 coefficient and attack-speed comparisons (211 effects, levels 1–40) matched the app's table. This exercises two extraction implementations reading the same game, without claiming that their combat engines produce the same DPS. [Published facts and checksums](https://github.com/ackness/repoe/releases/tag/facts/1.0.0.1-1) · [Executable comparison](../../../scripts/check-pobr-release-facts.py)

Maxroll's public 1.0 Preview editor offered Duelist, Master at Arms and three weapon sets. In the tested UI it could record equipment and passives but exposed no comparable full-character DPS for the selected build. [Maxroll planner](https://maxroll.gg/poe2/planner)

An actual paste of a normal Gothic Sword into the GamersCalc weapon calculator produced 63.8 physical DPS for displayed physical damage 35–53 at 1.45 attacks per second. The independent arithmetic is `(35 + 53) / 2 × 1.45 = 63.8`. The input contains no skill, passive, enemy or support effects. [Tested calculator](https://gamerscalc.com/poe2/weapon-dps/) · [Published formula](https://gamerscalc.com/poe2/weapon-dps/formula/)

## Published PoB2 v0.25.0 on December 11

The community project published the portable Windows ZIP at 21:29 KST. Its SHA-256 is `53a1c864a462170c34c732f84781f5bdb0a98be0a346f02beab4cceeca3f4fe8`. We loaded its shipped Lua skill tables and compared each level's `baseMultiplier × 100` and `attackSpeedMultiplier` against the companion's 1.0.0.1 data. Both fields must match at the same effect ID and level. [Official release assets](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/releases/tag/v0.25.0)

| Result across the app's 25 physical-rate models | Skills | Level comparisons |
| --- | --- | ---: |
| Both fields agree at levels 1–40 | Blood Hunt, Cull The Weak, Disengage, Flicker Strike, Ice Strike, Killing Palm, Leap Slam, Lunar Assault, Primal Strikes, Rake, Shattering Spite, Siphoning Strike, Storm Wave, Thunderous Leap, Wing Blast | 600 |
| At least one field differs at every level | Armour Breaker, Earthquake, Glacial Cascade, Hand of Chayula, Wave of Frost, Wind Blast | 240 |
| Player effect absent from the released calculator | Cyclone, Engage, Haemorrhage, Skewer | 160 |

At level 20, Armour Breaker has a 181% coefficient in both sources. PoB2 applies −20% attack speed and the client supplies 0%. Wind Blast has 265% in PoB2 and 296% in the client, with the same −25% attack speed. The shipped client values also matched the independent PoBR extraction above. The game client and public calculator can thus be compared separately for damage, speed and skill availability.

Among all 211 published app attack-effect curves at levels 1–40, 3,565 rows matched on both fields, 877 differed and 3,998 lacked a corresponding PoB2 level row. This scan included the official active, support, minion, spectre and other skill definitions. With a Duelist / Master at Arms build allocating Manifold Master (node 50042), the released calculator set `AdditionalWeaponSet` to true. Its runtime reported no player Cyclone gem or skill definition, so the third set is verifiable while Cyclone damage cannot be calculated by this release.

### Running the released calculator

On macOS, LuaJIT executed the calculator modules and game data from the checksum-verified portable ZIP. The headless adapter loaded build XML and read the official Calcs outputs. The character was a Monk with a normal Wrapped Quarterstaff (7–12 physical, 1.40 attacks per second), zero quality, one Siphoning Strike gem and no supports. We chose Unbuffed and used PoB custom modifiers to isolate hit damage. The engine reported 100% chance to hit and 0% crit in each run. Open the [level-31 PoB build](pob025-siphoning-strike.xml) and change the gem level to reproduce the series.

| Gem level | App base physical hit | PoB physical hit after rounding | App base physical DPS | PoB Unbuffed DPS |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 7.125 | 7 | 9.975 | 9.8 |
| 10 | 13.68 | 13.5 | 19.152 | 18.9 |
| 20 | 22.23 | 22 | 31.122 | 30.8 |
| 31 | 38 | 38 | 53.2 | 53.2 |
| 40 | 58.995 | 59 | 82.593 | 82.6 |

At level 31 the released calculator and the app both returned **53.2 DPS**. At level 20 the unrounded range was 16.38–28.08. PoB used the whole-number endpoints 16–28 before averaging, yielding 22 × 1.4 = 30.8. The app retained the fractional endpoints, yielding 22.23 × 1.4 = 31.122. The rounding accounts for the observed difference in all four fractional cases above. On a second build, level-20 Leap Slam with a normal Wooden Club, PoB's attack-rate breakdown started at 1.45 and ended at 0.74646 attacks per second. The app's base weapon rate excludes skill-specific attack time. These outputs should be compared at their corresponding stages.

### Independent Rust runtime replay

Using the published facts and compatibility seed from PoBR PR 447, the unmodified strict pack stopped at `RaiseHuskPlayer has no reviewed compatibility decision`. A non-strict pack produced 57 snapshot and nine common files. A level-90 Duelist with a Gothic Sword and level-20 Cyclone encoded successfully, but the CLI stopped during data loading because the passive-jewel catalogue declared tree `0_5` where game version `1.0.0.1` requires `1_0`. No character calculation ran. [Compiler commit](https://github.com/ackness/pobr/commit/af6826e7d00dea0c8d7ea3da7cc3e4a28686747c) · [Candidate data lock](https://github.com/ackness/pobr/pull/447)

### PoBR v0.1.0 standalone replay

Observed December 12 at 02:28 KST. The published Rust/WASM package uses schema 26 and client data 1.0.0.1. All 82 game-data file hashes in the package matched the deployed manifest. Its source commit was `aa115b185b1f7c3206a790ade2e9e2acde6216fb`. Its data lock names RePoE as the game-facts source. The engine implements its own calculation. [Published package and checksums](https://github.com/ackness/pobr/releases/tag/v0.1.0) · [Deployed data manifest](https://pobr.win/data/manifest.json) · [Pinned data sources](https://github.com/ackness/pobr/blob/aa115b185b1f7c3206a790ade2e9e2acde6216fb/pipeline/data.lock.json)

Both calculators received normal weapons with zero quality, no passives and a primary hit with no support gems in the first two rows. In PoBR we used level-90 characters with effective mode disabled, enemy tier set to none, 100% chance to hit and zero critical chance. Ledger used the same base damage and exact attack time from the GGG weapon tables. Rows with Brutality I used the canonical `SupportBrutalityPlayer` at level 1.

| Input | Ledger | PoBR v0.1.0 |
| --- | --- | --- |
| Level-20 Cyclone, Bastard Sword, no support | 9.52 physical hit, 4.125 actions/s, 39.27 DPS | 9.52, 4.125, 39.27 |
| Level-31 Siphoning Strike, Wrapped Quarterstaff, no support | 38 physical hit, 53.2213 DPS with the 714 ms base | 38, 53.22129 DPS |
| Level-20 Cyclone, Gothic Sword alone | Skill rate unavailable under the two-hand or dual-wield requirement | 117.84348 DPS with the invalid loadout |
| Level-20 Cyclone, Bastard Sword and Brutality I | 49.0875 physical DPS | 39.27 DPS, unchanged by the support |

For both valid weapons, all 40 gem levels without support gems matched to the four-decimal precision of Ledger's primary-hit output when comparing at the same attack rate. A copied Wrapped Quarterstaff displays 1.40 APS. Giving Ledger that displayed rate produces 53.2 DPS at level 31. PoBR uses 1,000 / 714 = 1.400560224 APS. Its separate Pure Brutality control increased Cyclone to 51.051 DPS, and its exported build retained the enabled Brutality I gem. The latter's extra physical damage was absent from the result at all 80 tested levels. GGG's 1.0 data gives Brutality I 25% extra physical damage on this isolated physical weapon stream. These comparisons cover the primary hit. Full character DPS, EHP, dual-wield timing and the 1.0.0.2 engine remain outside this verification. [Cyclone weapon requirements](https://poe2db.tw/us/Cyclone) · [Brutality I change](https://poe2db.tw/us/Brutality_I)

The automated PoBR replay extends the original two controls to 27 skill–weapon pairs across 22 skills and 10 normal bases. At each of gem levels 1–40 it checks the average weapon-origin hit, remaining physical hit and total converted hit against PoBR's damage breakdown. All 1,080 rows match within 0.00005001. Of these, 1,000 also match PoBR's action rate and primary weapon-origin hit DPS at the same tolerance. The weapon inputs use exact attack times and physical ranges from the pinned ExileData 1.0.0.2 base table (SHA-256 `e3472c921881e9b78f6ecaf7475fbb79d654afc1adc4480afb788247a90ab637`). The reference engine uses its packaged 1.0.0.1 data. [Base table](https://data.exiledata.dev/poe2/1.0.0.2/base_items.min.json) · [Replay test and fixture inputs](../../../tests/pobrStandaloneRelease.test.ts)

Disengage and Flicker Strike matched hit damage but differed in action rate and hit DPS at every tested level during corpus selection. The replay checks their hit damage only. Leap Slam requires travel distance. Hand of Chayula, Thunderous Leap and Wave of Frost are outside the selected corpus. The fixtures exclude supports, dual wielding, secondary hits, repeat sequences, ailments, enemy mitigation and full-character DPS/EHP. Converted-hit comparisons sum all nonphysical damage from the pure-physical weapon input.

Node 24+ and installed project dependencies are required. The first command downloads the published archive. The replay itself uses local files and is skipped by default. The test verifies SHA-256 pins for the JavaScript bindings, WASM and compressed data before loading the engine, and checks result data provenance on every row.

```sh
curl -fL https://github.com/ackness/pobr/releases/download/v0.1.0/pobr-wasm-v0.1.0-web.tar.gz -o pobr-wasm-v0.1.0-web.tar.gz
echo 'd7dec8c23ae95547857f633cd462cf90ff7f36232827d66ee0098c204417753a  pobr-wasm-v0.1.0-web.tar.gz' | shasum -a 256 -c -
tar -xzf pobr-wasm-v0.1.0-web.tar.gz
# To also check all ten weapon inputs, download the pinned base table linked above.
WL_BASE_ITEM_REFERENCE=/path/to/base_items.min.json POBR_STANDALONE_DIR="$PWD/pobr-wasm-v0.1.0-web" npx vitest run tests/pobrStandaloneRelease.test.ts
npm run typecheck
```

### Flicker Strike repeat speed in PoB2 dev

The 1.0.0 patch notes give additional Flicker Strike hits 185% more attack speed. In the 1.0.0.2 client, `GrantedEffectStatSets` row 41 for `FlickerStrikePlayer` pairs `flicker_strike_additional_flickers_from_power_charges` with 2 and `flicker_strike_repeat_attack_speed_+%_final` with 185. The ExileData export agrees. [GGG patch notes](https://pathofexile2.com/community/post/683) · [Korean patch notes](https://poe2.kakaogames.com/community/post/1278) · [ExileData 1.0.0.2 skills](https://data.exiledata.dev/poe2/1.0.0.2/skills.min.json)

In the PoB2 headless host, equip a normal Sinister Quarterstaff at 0 quality, socket level 20 Flicker Strike at 0 quality, and toggle Power Charges from 0 to 2 with the same enemy and equipment. Commit `591a6aab` returned 0.65 and 1.5925 strikes/s. Its helper uses a repeat-speed factor of 3.85 and its regression test expects that factor. With four additional hits, the observed rate ratio was 2.45. Substituting the client factor of 2.85 into the same timing formula gives `5 / (1 + 4 / 2.85) = 2.080292`. This comparison measures the timing of the five-hit sequence. [PoB2 calculation](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/591a6aab85ae331a808db0cce5ae8a8228100579/src/Data/Skills/act_int.lua#L9214) · [Upstream fixture](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/591a6aab85ae331a808db0cce5ae8a8228100579/spec/System/TestSkills_spec.lua#L1259)

In PoBR v0.1.0 (data 1.0.0.1), a level-90 Monk with the same skill, gem level and weapon returned an `ActionRate` of 2.503251/s at 0, 1, 2 and 3 Power Charges. With `mode_effective` enabled, adding `20% increased Attack Speed per Power Charge` raised the rate to 3.504551/s at two charges. This control confirms the charge input reached the calculator. The unmodified Flicker Strike result supplied no charge-dependent rate for this fixture. [PoBR standalone release](https://github.com/ackness/pobr/releases/tag/v0.1.0)

## Brazier Trap displayed weapon damage

ExileData 1.0.0.2 gives `FourTrap5` a base range of 22–37 and the implicit `TrapImplicitFireDamageAndSpread1`, which assigns 35% of base damage to fire. Both PoE2DB language pages display 14.3–24.05 physical and 7.7–12.95 fire at 1.65 attacks per second. PoB2 dev `591a6aab` floors each damage endpoint during export and stores 14–24 physical and 7–12 fire. The sources establish how each represents the weapon. In-game rounding remains unverified. [ExileData manifest](https://data.exiledata.dev/poe2/1.0.0.2/manifest.json) · [English item](https://poe2db.tw/us/Brazier_Trap) · [Korean item](https://poe2db.tw/kr/Brazier_Trap) · [PoB2 exporter](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/591a6aab85ae331a808db0cce5ae8a8228100579/src/Export/Scripts/bases.lua#L292)

For the decimal display, mean physical damage per hit is 19.175 and mean fire damage is 10.325. At the displayed attack rate the weapon contributes 31.63875 physical DPS and 17.03625 fire DPS. Ledger's whole-number item preview shows 32 physical, 17 elemental, and 49 total weapon DPS. The build panel's four-decimal weapon result is 31.6388 physical DPS.

## Solved Exile catalog and PTR controls

On 2026-12-11 at 21:09 UTC, the public catalog identified PoB source `7d150589c2ed798d3336d962ebf758e2ddb50d2a` and engine manifest `c7feaad5e0ce260c`. All 14 served catalog files matched their declared SHA-256. The active catalog contains 571 rows including Cyclone, Siphoning Strike and Blade Vortex. Blade Vortex also appeared in the gem picker on both Live and PTR. The separate PTR pointer stayed at revision 26, data `574644876f10`, browser calculator `97b6447e79de`. [Catalog provenance](https://app.solvedexile.com/poe2-data/client-data/provenance.json) · [PTR pointer](https://e4-poe2-ptr-pointer.solvedexile.com/)

The planner routed a 1.0-tree build imported from Live to PTR. For the following primary attacks we read **Calcs → Unbuffed → Skill DPS**, with no allocated passives, normal quality-zero weapons, guaranteed hits and zero crit. The sidebar exposes a separate DPS field. [PTR planner](https://app.solvedexile.com/poe2/ptr)

| Input | Calcs result |
|---|---|
| Siphoning Strike 31, Wrapped Quarterstaff, 7–12 physical, 1.40 APS | Average hit 38, DPS 53.2. A second import with tree 0.5 on Live gave the same result. |
| Siphoning Strike 20, same weapon | DPS 30.8 without supports and 38.5 with Brutality I, a 25% gain. |
| Cyclone 20, single normal Shortsword, empty off hand | DPS 30.69. The client's skill type requires both hands, so this loadout should be ineligible. |
| Cyclone 20, Bastard Sword selected | The creator displayed 12–22 at 1.25 APS. Equipping it produced Iron Greatsword, 13–23 at 1.35 APS. The resulting 62.37 DPS belongs to that substituted weapon. |

The earlier Lightning Arrow smoke case reproduced on PTR with a level-1 Shadow, level-20 gem, and a quality-20 Crude Bow displaying 7–11 at 1.20 APS. The sidebar showed skill DPS 2, 20% hit chance, 40 mana cost and 48 EHP. The import results establish the listed fixtures only. The Cyclone weapon substitution and solo-sword result leave full 1.0.0.2 calculations unverified.

### Solved Exile Live after the 1.0 PTR closed

At 22:18:39 UTC on December 11 the PTR pointer reported `graduated` for tree `1_0`. The PTR URL opened Live. Its engine manifest identified PoB commit `7d150589c` and manifest `c7feaad5e0ce260c`. We imported level-90, unallocated builds with normal weapons, guaranteed hits and zero crit, then read **Calcs → Unbuffed → Skill DPS**. [PTR pointer](https://e4-poe2-ptr-pointer.solvedexile.com/) · [Live planner](https://app.solvedexile.com/poe2) · [Engine manifest](https://app.solvedexile.com/data/poe2/engine-manifest.json?v=cc40dcb6ee53)

| Skill and equipped weapon | Live primary attack | Control |
|---|---|---|
| Cyclone 20, Bastard Sword, 12–22 physical at 1.25 APS | 39.19 DPS with or without Brutality I | The unrounded primary hit is 9.52 at 4.125 attacks/s, or 39.27 DPS. Live's displayed 7–12 hit gives a mean of 9.5 and rounds to 39.19 DPS at the same rate. |
| Cyclone 20, Gothic Sword, empty off hand | 120 DPS | The gem requires dual-wielded swords or a two-handed sword. [Cyclone requirements](https://poe2db.tw/us/Cyclone) |
| Siphoning Strike 31, Wrapped Quarterstaff, 7–12 physical at displayed 1.40 APS | 38 average hit, 53.2 DPS | The archive's 714 ms attack time gives 53.2213 DPS. |
| Siphoning Strike 20, same staff | 30.8 DPS both alone and with Brutality I. Mana cost rose from 47 to 56. | With the same inputs the earlier PTR returned 38.5 DPS with Brutality I. |

The ExileData `1.0.0.2.3` data and passive-tree archives matched all 1,110 manifest entries. Compared with `1.0.0.2`, 5,500 normalized base rows changed only their source and version metadata. Four stat-description files added 22 trade references across 19 existing translation rules. The skill, weapon, mod and rune data used for these attacks were byte-identical. In PoB2 dev `dcfa74d`, 7,880 of the 8,440 primary attack level rows matched the client coefficients and speed modifiers. The remaining 560 rows had no matching level entry. Its native runtime still returned 0 DPS for the valid two-handed Cyclone build. These measurements cover primary attacks only. [ExileData manifest](https://data.exiledata.dev/poe2/1.0.0.2.3/manifest.json) · [PoB2 dev revision](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/commit/dcfa74d121b8c4763270b2524bf000428176a774)
