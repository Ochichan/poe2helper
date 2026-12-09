XML written by the `exportPob2Xml` of the `main` checkout before the PoB2 schema export (root element `PathOfBuilding`), for the default build and the 11 presets in `src/data/buildPresets.ts`.
`baseline-reports.json` holds the `calculatePob2Build` report that the same `main` checkout computed after importing each file with its own `parsePob2Xml`.
`tests/pob2XmlCodecLegacy.test.ts` imports the files with the current `parsePob2Xml` and requires the same report, so a saved old-format XML keeps its numbers.
