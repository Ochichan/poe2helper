# Trade2 stat dictionary update — 2026-12-11

## Live verification

Both official endpoints returned HTTP 200 on 2026-12-11 at 20:42–20:43 KST, with `Last-Modified` values of 20:35 KST:

- [Global English stats](https://www.pathofexile.com/api/trade2/data/stats): 10 groups, 8,225 grouped rows, response SHA-256 `fdda81a5af5824030f9e126bc347df4c64db7871b9ded95d9e12b6b87693fb10`.
- [Kakao Korean stats](https://poe.kakaogames.com/api/trade2/data/stats): 10 groups, 8,225 grouped rows, response SHA-256 `86cbdb645b68b31dc13990063e6786b0c1b2e1ee545d84b87b857d3b996b2f7a`.
- Joining only stable IDs whose group and wording are unambiguous produces 8,065 current canonical pairs. Grouped response rows are not canonical IDs: repeated identical IDs collapse to one pair, while IDs with conflicting variants are excluded.

The two reviewed additive cache deltas contained seven pairs up to canonical count 8,064, followed by one pair at 8,065. Both deltas reported zero removals and zero edits. A fresh HTTP response still contains all eight exact ID/text pairs.

## Integrated additive pairs

| Canonical ID | Group | Korean | English |
|---|---|---|---|
| `explicit.stat_175767143` | explicit | 4초마다 재생으로 인한 초당 생명력 회복 #당 생명력 4 회복 | Every 4 seconds, Recover 4 Life for every # Life Recovery per second from Regeneration |
| `explicit.stat_1993713050` | explicit | 처치한 적의 2미터 내에 있는 적들에게 과잉살상 피해의 #%를 줌 | Deal #% of Overkill damage to enemies within 2 metres of the enemy killed |
| `explicit.stat_2830644599` | explicit | 마무리 타격 한계치 #% 증가 | #% increased Culling Strike Threshold |
| `explicit.stat_2940260479` | explicit | 직접 사용하는 강타 스킬이 추가 여진 유발 | Slam Skills you use yourself cause an additional Aftershock |
| `explicit.stat_3102607795` | explicit | 에너지 보호막 최대치의 #%를 기절 한계치에 추가 | Add #% of maximum Energy Shield to your Stun Threshold |
| `explicit.stat_3231324164` | explicit | 반경 내 소형 패시브 스킬이 에너지 보호막 최대치의 #%를 기절 한계치에 추가도 부여 | Small Passive Skills in Radius also grant Add #% of maximum Energy Shield to your Stun Threshold |
| `rune.stat_183811881` | rune | 기절 및 상태 이상 한계치 # | # to Stun and Ailment Threshold |
| `explicit.stat_4029077262` | explicit | 최초 일격 시 대상 동결 | Freezes targets with Opening Blows |

The repository dictionary was updated additively from 8,157 to 8,165 pairs. No pre-existing row was removed or rewritten. This intentionally preserves the repository's historic superset rather than replacing it with the smaller current 8,065-pair canonical response.

## Runtime behavior

The normal build trade tab now loads the versioned bilingual dictionary and searches by Korean text, English text, full/partial stat ID, or concrete numeric values/ranges substituted for `#`. Results display the canonical ID and group separately and provide exact-ID Kakao and global trade links. For example, `마무리 타격 한계치 25% 증가` resolves to `explicit.stat_2830644599`, and `4029077262` resolves to `최초 일격 시 대상 동결` / `Freezes targets with Opening Blows`.
