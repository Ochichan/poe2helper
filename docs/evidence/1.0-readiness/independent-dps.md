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
