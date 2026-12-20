# PoE 2 1.0.0.1 verified weapon-rate model

This runtime exposes a deliberately bounded `verified_primary_weapon_physical_rate`. It is not whole-character DPS.

## Pinned sources

- ExileData `poe2-1.0.0.1.zip`: `ef5198bd8d498a252b43c4a930b9817a95fe3944f6f10a3582e3805e94855bec`
- Independent local GGPK `export-pob` records:
  - `Skills/act_str.min.json`: `d6bcfcd176e7f2aecb7eeef2c7eea19bf3a00dea7f1d62a18d811e754d726ac3`
  - `Skills/act_dex.min.json`: `4b637c51ce54d648acbc131f2e77ed96541d72f9dc317e4beb9b0c048ecba559`
  - `Skills/act_int.min.json`: `deba7e3dc1cdd34e9f1168b6f7c2aac369fe0516f2a6f7804fea5a022eb0741a`
  - `Skills/sup_str.min.json`: `38b6e89346f683cca07dc4e760067d6fbaf99b794f5e633de911305d2f74e7d8`

The generator compares all 40 primary-stat-set coefficients, the attack-speed field, and the source-backed rate profile for 26 skills across both source families. The profile includes `RequiresBothHands`, minimum use time, and distance-dependent added attack time. It also compares Brutality I's two constants. Generation fails on a hash or value mismatch.

Lightning Arrow receives an additional stat-set guard: the independently exported GGPK record must identify the `Projectile` set as Bow-only with 80% physical-to-lightning conversion, while the separate `Beam` set must total 100% conversion. Public PoB2 v0.25.0 (`9a094f8`) is not used as 1.0 corroboration because its older data still records a -10% Lightning Arrow speed modifier; both pinned 1.0.0.1 sources record zero.

## Formula and reference oracle

For a compatible main-hand weapon (and, for bows, an optional compatible quiver):

```text
physical average = (displayed physical minimum + displayed physical maximum) / 2
primary weapon-origin hit = physical average × level coefficient
retained physical hit = primary weapon-origin hit × (1 - pinned conversion)
converted hit = primary weapon-origin hit - retained physical hit
uncapped primary actions/s = displayed weapon APS × (1 + attack-speed field / 100)
primary actions/s = min(uncapped primary actions/s, 1000 / minimum use time in ms), when a minimum exists
each scoped rate = its hit component × primary actions/s
```

A source profile with distance-dependent added attack time has no single exact action rate until travel distance is supplied. It falls back to the verified hit coefficient and raw weapon physical DPS rather than publishing a guessed skill rate.

Cyclone level 1 with a `100–200` physical weapon at `1.0` APS:

```text
150 × 0.18 = 27 physical hit
1.0 × (1 + 2.30) = 3.3 actions/s
27 × 3.3 = 89.1 primary physical DPS
```

At level 40, the same input produces `223.5` physical hit and `737.55` primary physical DPS from the pinned `149%` coefficient.

Cyclone has the `RequiresBothHands` skill type. Its one-handed sword restriction is usable by the game only with another weapon, but dual-wield hit ordering is outside this bounded model. The verified configuration is therefore a two-handed sword with an empty offhand. A normal level-20 Bastard Sword (`12–22`, `1.25` APS) produces:

```text
17 × 0.56 = 9.52 physical hit
1.25 × (1 + 2.30) = 4.125 actions/s
9.52 × 4.125 = 39.27 primary physical DPS
```

A Gothic Sword is one-handed, so Cyclone with either an empty offhand or a shield fails closed instead of returning a rate.

Lightning Arrow's level-20 `Projectile` set with a `100–200` physical bow at `1.2` APS:

```text
150 × 2.50 = 375 projectile hit before conversion
375 × (1 - 0.80) = 75 retained physical projectile hit
375 × 1.2 = 450 primary weapon-origin DPS
75 × 1.2 = 90 retained physical DPS
300 × 1.2 = 360 converted lightning DPS
```

The scoped headline is the primary projectile's `450` weapon-origin rate, with the `90` retained physical and `360` converted lightning split exposed separately. It does not include chaining Beam hits, added elemental damage, a target count, or whole-character modifiers. A paired quiver is validated as an offhand class but its own damage fields are not added to this weapon-only rate.

Brutality I is not treated as the old “more physical damage” support. Current 1.0.0.1 data says:

- gain 25% of all damage as extra physical damage;
- deal 50% less elemental damage.

For the verified physical-only stream, Brutality I multiplies the primary physical rate by `1.25`. Mixed physical/elemental weapon operation order is not claimed; that input is explicitly unavailable. Disabled Brutality links do not apply.

## Supported scope

The 26 independently matched primary profiles are Armour Breaker, Blood Hunt, Cull The Weak, Cyclone, Disengage, Earthquake, Engage, Flicker Strike, Glacial Cascade, Haemorrhage, Hand of Chayula, Ice Strike, Killing Palm, Leap Slam, Lightning Arrow (Projectile only), Lunar Assault, Primal Strikes, Rake, Shattering Spite, Siphoning Strike, Skewer, Storm Wave, Thunderous Leap, Wave of Frost, Wind Blast, and Wing Blast. Leap Slam exposes a verified hit coefficient but no scalar rate: its source adds up to `0.5` seconds of attack time based on travel distance and the runtime has no distance input. Thunderous Leap's source minimum use time of `0.7` seconds caps its primary action rate at `1.4286` actions per second.

The rate uses the actual active weapon set, including an unlocked Master at Arms set III. Hidden set III data falls back to set I and is never presented as active. The calculation output records the exact class, ascendancy, active weapon set, and passive choice overrides used to produce the report.

## Explicit exclusions

The measured rate does not apply passive, ascendancy, selected-style, or item-modifier semantics beyond the weapon's displayed physical damage and APS. It also excludes secondary hits, aftershocks, secondary projectiles or beams, ailments, conversion effects beyond the pinned innate retained-physical calculation, criticals, enemy mitigation, dual-wield ordering, resource sustain, and other skill-specific mechanics. All full-character DPS, defense, resistance, resource, EHP, and maximum-hit values remain unavailable in 1.0 mode.

Unsupported enabled supports, an incompatible weapon type, a skill-specific hand requirement, an illegal bow/offhand pairing, dual wielding, missing distance for a distance-timed action, absent physical weapon values, and mixed-element Brutality inputs fail closed. Legacy 0.5 numbers are never substituted.

## Reproduction

```sh
node scripts/sync-pob2-runtime-1-0.mjs \
  --archive /tmp/poe2helper-release-checks/latest-data/poe2-1.0.0.1.zip \
  --pob-data /tmp/poe2helper-release-checks/local-pob-data \
  --verify
npx vitest run tests/pob2Runtime10.test.ts
node scripts/check-pob2-sync-ready.mjs
```


## Release item classes and conversion

The release item-class table resolves both `Aegis Quarterstaff` and `비호 육척봉` to Warstaff. Mystery names and caster staves cannot satisfy a martial quarterstaff restriction. Source-backed fixed innate conversion reduces the remaining physical portion, including the 80% conversion on Ice Strike. Brutality I with intrinsic conversion has no published physical rate in this model. The level coefficient uses the selected gem level. Unverified character modifiers cannot override it.

The current raw matrix covers 508 released weapon records, 26 modeled skills, all 40 gem levels and two link configurations: 1,056,640 checks, of which 72,880 calculate and 983,760 reject. Bow rows use a released quiver; non-bow rows use an empty offhand. It independently checks the total weapon-origin rate, retained physical rate, converted rate, source rate-profile fields, minimum-use-time cap, and inapplicable-combination rejection. Leap Slam rows all reject because the matrix intentionally supplies no travel distance. Earlier date-stamped readiness/probe JSON files retain the preceding 25-skill census and are historical, not the current coverage result. [Counts by weapon class](weapon-matrix.json) · [Executable test](../../../tests/pob2ReleaseWeaponMatrix.test.ts)
