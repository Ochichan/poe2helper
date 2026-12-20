Legacy `<PathOfBuilding>` XML exports for the default build and the 11 presets in `src/data/buildPresets.ts`, paired with their expected `calculatePob2Build` reports in `baseline-reports.json`.
`tests/pob2XmlCodecLegacy.test.ts` imports these files with `parsePob2Xml` and requires the same calculated report so older save files keep their numbers.
