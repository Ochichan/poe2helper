# Master at Arms Warband branch verification

This note records the released 1.0 mapping used by the passive-tree editor. It is a positional choice branch, not twelve simultaneously connected notables.

## Pinned sources

- GGG passive export: [`data.json`](https://raw.githubusercontent.com/grindinggear/poe2-skilltree-export/73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18/data.json), commit `73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18`.
- Path of Building 2 launch tree: [`tree.lua`](https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/8522a8184509b53a9813fe296f57e9b6875925e1/src/TreeData/1_0/tree.lua), commit `8522a8184509b53a9813fe296f57e9b6875925e1`.

GGG node `635` (`Lessons in War`) has effect IDs `19007` Redblade, `19993` Mutewind, and `20051` Brinerot. Its four positional children are placeholder IDs `36093`, `2714`, `56149`, and `65349`. The released branch nodes identify their required style through `unlockConstraint.nodes`; each branch node occupies the same `orbit` and `orbitIndex` as one placeholder.

## Exact positional mapping

| Position | Placeholder | Redblade `19007` | Mutewind `19993` | Brinerot `20051` |
| --- | ---: | ---: | ---: | ---: |
| Mastery, orbit 7 index 18 | `36093` | `52449` Forged in Pain | `40578` Myriad Flurry | `2349` Deadly Current |
| Training, orbit 1 index 9 | `2714` | `15479` Heat Mirage | `26959` Avalanche | `5252` Lightning Strikes |
| Fighting, orbit 1 index 3 | `56149` | `29066` From the Ashes | `54987` One with Winter | `9029` The Storm Lord |
| Introduction, orbit 7 index 6 | `65349` | `15234` Molten Offering | `38214` Mountain's Favour | `62321` Tsoatha's Blessing |

The generator derives this table from exact choice-effect IDs plus the positional pair. It never derives a relationship from a node ID substring or from words such as `Mastery`, because neither is a stable official key.

All 225 released nodes carrying `unlockConstraint` were checked against the 47 effect IDs of the 15 choice parents. Only these twelve Warband nodes intersect a choice effect. In particular, the other three-option Master at Arms nodes `30726` and `57008` have no dependent positional branches in these sources.

## Runtime contract

- With no selected style, the four neutral placeholders remain visible and allocatable; no style is silently chosen.
- Selecting a style replaces each allocated placeholder position with that style's exact released node ID. Switching styles remaps the same positions; clearing the style remaps them back to placeholders.
- Rendering, search, pathfinding, validation, and AI context expose only the selected style's four branch nodes. An allocation from a different style is rejected instead of applying its effects.
- Build state and PoB XML retain the parent effect ID. Import remaps any allocated branch position to the selected effect before the build is used or exported again.

Reproduction:

```sh
node scripts/sync-launch-tree-data.mjs --verify
npx vitest run tests/passiveVariantChoices.test.ts tests/launchTreeChoices.test.tsx tests/pob2XmlCodec.test.ts
```
