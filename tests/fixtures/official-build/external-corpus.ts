export type ExternalBuildCorpusEntry = {
  id: string;
  kind: 'published-build' | 'synthetic-example';
  origin: string;
  url: string;
  sha256: string;
  contentVersion: '0.5' | '1.0' | 'unspecified';
  expected: {
    author: string;
    ascendancy: string;
    passives: number;
    skills: number;
    inventorySlots: number;
  };
};

export const EXTERNAL_BUILD_CORPUS: ExternalBuildCorpusEntry[] = [
  {
    id: 'ggg-titan-poe2builder', kind: 'published-build', origin: 'GGG example mirrored by Srlimao/Poe2Builder',
    url: 'https://raw.githubusercontent.com/Srlimao/Poe2Builder/9c318cd3072cfa6e81e0fc301d466970b2ebeca2/examples/builder_planner_example.build',
    sha256: '1ccb5e83cdf5b4a878cefa49893a107137c8bcb11b7512caccdf775c7cc3b440', contentVersion: 'unspecified',
    expected: { author: 'Grinding Gear Games', ascendancy: 'Warrior1', passives: 34, skills: 4, inventorySlots: 9 },
  },
  {
    id: 'animeprincess-coc-character', kind: 'published-build', origin: 'poe2-build-forge character export',
    url: 'https://raw.githubusercontent.com/chesler410/poe2-build-forge/959f1f632ca705c52a40ada22d410221c7d787b3/fixtures/character/ENDGAME%20COC%20COMET%20-%20Annotated%20v2%20(Ches).build',
    sha256: '1dee5b968393ae1108c3e45b956e1ccd36b235133e485bb795aaf3ca26ed6190', contentVersion: '0.5',
    expected: { author: 'animeprincess', ascendancy: 'Sorceress1', passives: 189, skills: 10, inventorySlots: 14 },
  },
  {
    id: 'animeprincess-coc-basic', kind: 'published-build', origin: 'Mobalytics export published by poe2-build-forge',
    url: 'https://raw.githubusercontent.com/chesler410/poe2-build-forge/959f1f632ca705c52a40ada22d410221c7d787b3/fixtures/mobalytics/Basic%20Setup%20-%20%5B0.5%5D%20COC%20COMET%20-%20Stormwea.build',
    sha256: '5cc031d98667786f1ea2ee17c1e6ac7727ee4357f6c2f20fd9bdf84b3cca7f73', contentVersion: '0.5',
    expected: { author: 'animeprincess', ascendancy: 'Sorceress1', passives: 182, skills: 10, inventorySlots: 15 },
  },
  {
    id: 'animeprincess-coc-double', kind: 'published-build', origin: 'Mobalytics export published by poe2-build-forge',
    url: 'https://raw.githubusercontent.com/chesler410/poe2-build-forge/959f1f632ca705c52a40ada22d410221c7d787b3/fixtures/mobalytics/Double%20COC%20-%20%5B0.5%5D%20COC%20COMET%20-%20Stormweav.build',
    sha256: '9daede6e44496e8369f3e7237e65794315bbc5c4445406dce5f23165bba96bbc', contentVersion: '0.5',
    expected: { author: 'animeprincess', ascendancy: 'Sorceress1', passives: 190, skills: 11, inventorySlots: 14 },
  },
  {
    id: 'animeprincess-coc-extreme', kind: 'published-build', origin: 'Mobalytics export published by poe2-build-forge',
    url: 'https://raw.githubusercontent.com/chesler410/poe2-build-forge/959f1f632ca705c52a40ada22d410221c7d787b3/fixtures/mobalytics/Endgame%20Extreme%20Budget%20-%20%5B0.5%5D%20COC%20COMET.build',
    sha256: 'f8e1826dcf29192dde91a3bf28db80b588183c18d6f56897449cf737ed30b508', contentVersion: '0.5',
    expected: { author: 'animeprincess', ascendancy: 'Sorceress1', passives: 189, skills: 10, inventorySlots: 13 },
  },
  {
    id: 'animeprincess-coc-mageblood', kind: 'published-build', origin: 'Mobalytics export published by poe2-build-forge',
    url: 'https://raw.githubusercontent.com/chesler410/poe2-build-forge/959f1f632ca705c52a40ada22d410221c7d787b3/fixtures/mobalytics/Endgame%20Mageblood%20-%20%5B0.5%5D%20COC%20COMET%20-%20St.build',
    sha256: 'e79f7ac4700fa43dc4499ca022348c2c2fd92a24f5650df698487ba495b6d957', contentVersion: '0.5',
    expected: { author: 'animeprincess', ascendancy: 'Sorceress1', passives: 187, skills: 11, inventorySlots: 13 },
  },
  {
    id: 'animeprincess-coc-endgame', kind: 'published-build', origin: 'Mobalytics export published by poe2-build-forge',
    url: 'https://raw.githubusercontent.com/chesler410/poe2-build-forge/959f1f632ca705c52a40ada22d410221c7d787b3/fixtures/mobalytics/Endgame%20Setup%20-%20%5B0.5%5D%20COC%20COMET%20-%20Stormw.build',
    sha256: '487fc7fc5ead3ffd112bd043980e4b0f90903e7889166b3ccc093a5c187c0587', contentVersion: '0.5',
    expected: { author: 'animeprincess', ascendancy: 'Sorceress1', passives: 189, skills: 10, inventorySlots: 13 },
  },
  {
    id: 'fubgun-ice-shot-campaign', kind: 'published-build', origin: 'Fubgun build published by poe2-tools/poe2-build-planner',
    url: 'https://raw.githubusercontent.com/poe2-tools/poe2-build-planner/a173f7b0d398951693fee83ee5ee40f327d4a749/Builds/Fubgun%20Ice%20Shot%20-%20Campaign.build',
    sha256: '247e632c1123e054c1e7e35f83a3a39e6282b1bf111c7fe3f2ec828523692fb8', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Ranger1', passives: 383, skills: 32, inventorySlots: 11 },
  },
  {
    id: 'ggg-titan-poe2-tools', kind: 'published-build', origin: 'GGG example mirrored by poe2-tools/poe2-build-planner',
    url: 'https://raw.githubusercontent.com/poe2-tools/poe2-build-planner/a173f7b0d398951693fee83ee5ee40f327d4a749/Builds/sample.build',
    sha256: '5189b9e20484c41ca142d53a81d878af987dbd70edb9cafa1c29c8adbc964c86', contentVersion: 'unspecified',
    expected: { author: 'Grinding Gear Games', ascendancy: 'Warrior1', passives: 34, skills: 4, inventorySlots: 9 },
  },
  {
    id: 'neodafosta-monk-act-1', kind: 'published-build', origin: 'Mobalytics creator export published by myrahz/GemRecommender',
    url: 'https://raw.githubusercontent.com/myrahz/GemRecommender/6fcd88af59c336d2cf8bb8cf0a881b5601170e7c/Builds/Act%201%20(Level%201-13)%20-%20%5B0.5.5%5D%20Optimised%20C.build',
    sha256: '932b509d96ab889ff453073dbde68c13cb04d2587e818d6a9d381c0b6174bad0', contentVersion: '0.5',
    expected: { author: 'NeoDaFosta', ascendancy: 'Monk1', passives: 23, skills: 5, inventorySlots: 9 },
  },
  {
    id: 'neodafosta-monk-act-2', kind: 'published-build', origin: 'Mobalytics creator export published by myrahz/GemRecommender',
    url: 'https://raw.githubusercontent.com/myrahz/GemRecommender/6fcd88af59c336d2cf8bb8cf0a881b5601170e7c/Builds/Act%202%20(Level%2014-31)%20-%20%5B0.5.5%5D%20Optimised.build',
    sha256: '7bbf4db201a9c413730b227fb29950dc0650ada29ed41a29172705efdafd169d', contentVersion: '0.5',
    expected: { author: 'NeoDaFosta', ascendancy: 'Monk1', passives: 54, skills: 8, inventorySlots: 11 },
  },
  {
    id: 'neodafosta-monk-act-3', kind: 'published-build', origin: 'Mobalytics creator export published by myrahz/GemRecommender',
    url: 'https://raw.githubusercontent.com/myrahz/GemRecommender/6fcd88af59c336d2cf8bb8cf0a881b5601170e7c/Builds/Act%203%20(Level%2032-41)%20-%20%5B0.5.5%5D%20Optimised.build',
    sha256: '06fd7cf98b2c84cd7db8f4bd171ad53950743331e2f8c050dc68f83786b0a5f8', contentVersion: '0.5',
    expected: { author: 'NeoDaFosta', ascendancy: 'Monk1', passives: 71, skills: 9, inventorySlots: 11 },
  },
  {
    id: 'neodafosta-monk-act-4', kind: 'published-build', origin: 'Mobalytics creator export published by myrahz/GemRecommender',
    url: 'https://raw.githubusercontent.com/myrahz/GemRecommender/6fcd88af59c336d2cf8bb8cf0a881b5601170e7c/Builds/Act%204%20(Level%2041-52)%20-%20%5B0.5.5%5D%20Optimised.build',
    sha256: '88474c9ab396004f5e46fcc41d38cfb62ca31942b4af761f859dd81b6181086f', contentVersion: '0.5',
    expected: { author: 'NeoDaFosta', ascendancy: 'Monk1', passives: 84, skills: 9, inventorySlots: 11 },
  },
  {
    id: 'fubgun-flameblast-1-14', kind: 'published-build', origin: 'Mobalytics creator export published by myrahz/GemRecommender',
    url: 'https://raw.githubusercontent.com/myrahz/GemRecommender/6fcd88af59c336d2cf8bb8cf0a881b5601170e7c/Builds/lvl%201-14%20-%200.5.5%20Fubgun%20Flameblast%20Oil%20G.build',
    sha256: '6dd123f803d4ef6f41785b4806efbf982296c5d89a0c9ac7860f48f0311fa0fd', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Mercenary3', passives: 24, skills: 7, inventorySlots: 9 },
  },
  {
    id: 'fubgun-flameblast-15-32', kind: 'published-build', origin: 'Mobalytics creator export published by myrahz/GemRecommender',
    url: 'https://raw.githubusercontent.com/myrahz/GemRecommender/6fcd88af59c336d2cf8bb8cf0a881b5601170e7c/Builds/lvl%2015-32%20-%200.5.5%20Fubgun%20Flameblast%20Oil.build',
    sha256: 'b8a1ed44fdde5faa92ba0a1b17428dea8f9fbb09e8b0a14e4f4870e7d00b7885', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Mercenary3', passives: 56, skills: 7, inventorySlots: 9 },
  },
  {
    id: 'fubgun-flameblast-33-51', kind: 'published-build', origin: 'Mobalytics creator export published by myrahz/GemRecommender',
    url: 'https://raw.githubusercontent.com/myrahz/GemRecommender/6fcd88af59c336d2cf8bb8cf0a881b5601170e7c/Builds/lvl%2033-51%20-%200.5.5%20Fubgun%20Flameblast%20Oil.build',
    sha256: 'df4801480831223b3fa3871895d169cb6ee89b1a941cd3da849b12fd05a68bfb', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Mercenary3', passives: 77, skills: 6, inventorySlots: 9 },
  },
  {
    id: 'fubgun-flameblast-52-swap', kind: 'published-build', origin: 'Mobalytics creator export published by myrahz/GemRecommender',
    url: 'https://raw.githubusercontent.com/myrahz/GemRecommender/6fcd88af59c336d2cf8bb8cf0a881b5601170e7c/Builds/lvl%2052%20Swap%20-%200.5.5%20Fubgun%20Flameblast%20Oi.build',
    sha256: '42743e97bbf98c999be66c1937a1bdff97015b55d39fe52312eb7b77b2bff2e5', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Mercenary3', passives: 123, skills: 6, inventorySlots: 15 },
  },
  {
    id: 'fubgun-flameblast-53-68', kind: 'published-build', origin: 'Mobalytics creator export published by myrahz/GemRecommender',
    url: 'https://raw.githubusercontent.com/myrahz/GemRecommender/6fcd88af59c336d2cf8bb8cf0a881b5601170e7c/Builds/lvl%2053-68%20-%200.5.5%20Fubgun%20Flameblast%20Oil.build',
    sha256: 'a50eb7728cb6cc70fc23b4191cb51fddb659ba6335fb815a01a0891bc2d5ba78', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Mercenary3', passives: 159, skills: 6, inventorySlots: 15 },
  },
  {
    id: 'fubgun-flameblast-85', kind: 'published-build', origin: 'Mobalytics creator export published by myrahz/GemRecommender',
    url: 'https://raw.githubusercontent.com/myrahz/GemRecommender/6fcd88af59c336d2cf8bb8cf0a881b5601170e7c/Builds/lvl%2085%20-%200.5.5%20Fubgun%20Flameblast%20Oil%20Gre.build',
    sha256: '03b6645c93eacb41693f5159049f997fc352a6d29e0fc872926b632fad6b67de', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Mercenary3', passives: 180, skills: 7, inventorySlots: 15 },
  },
  {
    id: 'fubgun-flameblast-endgame', kind: 'published-build', origin: 'Mobalytics creator export published by myrahz/GemRecommender',
    url: 'https://raw.githubusercontent.com/myrahz/GemRecommender/6fcd88af59c336d2cf8bb8cf0a881b5601170e7c/Builds/Endgame%20-%200.5.5%20Fubgun%20Flameblast%20Oil%20Gr.build',
    sha256: '66e31f6fa0b4c6640be2e146893969bcb962e85e4f36ef6778f6f54c8a1b3f2f', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Mercenary3', passives: 192, skills: 7, inventorySlots: 15 },
  },
  {
    id: 'fubgun-ice-shot-early', kind: 'published-build', origin: 'Mobalytics creator export published by rpeters1430/poe2-Item-Coach',
    url: 'https://raw.githubusercontent.com/rpeters1430/poe2-Item-Coach/a866c155705fb8a8cb0442168586bb7491da4b35/src/sample-builds/fubgun-ice-shot-deadeye/Early%20-%200.5%20Fubgun%20Ice%20Shot%20Deadeye.build',
    sha256: '7960fca4b4167af7448e1bd38945995aca31f57edc485b6390ae9f5f07bfbea2', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Ranger1', passives: 133, skills: 10, inventorySlots: 15 },
  },
  {
    id: 'fubgun-ice-shot-noncrit-midgame', kind: 'published-build', origin: 'Mobalytics creator export published by rpeters1430/poe2-Item-Coach',
    url: 'https://raw.githubusercontent.com/rpeters1430/poe2-Item-Coach/a866c155705fb8a8cb0442168586bb7491da4b35/src/sample-builds/fubgun-ice-shot-deadeye/non-crit%20Midgame%20-%200.5%20Fubgun%20Ice%20Shot%20D.build',
    sha256: '61b6b89a6ae12878c717cfe9eea52b1576e7c7c004383d04c1f8ed6995335b40', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Ranger1', passives: 148, skills: 10, inventorySlots: 15 },
  },
  {
    id: 'fubgun-ice-shot-noncrit-hybrid', kind: 'published-build', origin: 'Mobalytics creator export published by rpeters1430/poe2-Item-Coach',
    url: 'https://raw.githubusercontent.com/rpeters1430/poe2-Item-Coach/a866c155705fb8a8cb0442168586bb7491da4b35/src/sample-builds/fubgun-ice-shot-deadeye/non-crit%20Hybrid%20swap%20-%200.5%20Fubgun%20Ice%20Sh.build',
    sha256: 'da5590179ba7327eede82038d3e40da4226dad67d27d03140007f5dedf6d0b07', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Ranger1', passives: 156, skills: 10, inventorySlots: 15 },
  },
  {
    id: 'fubgun-ice-shot-crit-hybrid', kind: 'published-build', origin: 'Mobalytics creator export published by rpeters1430/poe2-Item-Coach',
    url: 'https://raw.githubusercontent.com/rpeters1430/poe2-Item-Coach/a866c155705fb8a8cb0442168586bb7491da4b35/src/sample-builds/fubgun-ice-shot-deadeye/Crit%20Hybrid%20-%200.5%20Fubgun%20Ice%20Shot%20Deadey.build',
    sha256: '856ddd0ef955812521658b2d9c308b746de29453e193052739cd87af054a97fa', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Ranger1', passives: 171, skills: 10, inventorySlots: 15 },
  },
  {
    id: 'fubgun-ice-shot-uber-endgame', kind: 'published-build', origin: 'Mobalytics creator export published by rpeters1430/poe2-Item-Coach',
    url: 'https://raw.githubusercontent.com/rpeters1430/poe2-Item-Coach/a866c155705fb8a8cb0442168586bb7491da4b35/src/sample-builds/fubgun-ice-shot-deadeye/Uber%20Endgame%20-%200.5%20Fubgun%20Ice%20Shot%20Deade.build',
    sha256: 'ca9ddcf15be1ab41306b795be942b75a7f034086e7e95a800b9d14da368952db', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Ranger1', passives: 176, skills: 10, inventorySlots: 15 },
  },
  {
    id: 'fubgun-ice-shot-live-gear', kind: 'published-build', origin: 'Mobalytics creator export published by rpeters1430/poe2-Item-Coach',
    url: 'https://raw.githubusercontent.com/rpeters1430/poe2-Item-Coach/a866c155705fb8a8cb0442168586bb7491da4b35/src/sample-builds/fubgun-ice-shot-deadeye/Live%20Gear%20-%200.5%20Fubgun%20Ice%20Shot%20Deadeye.build',
    sha256: '3789e91fa27eacc912e8f001994d7b3c2dc962787b2eeee73780ed05f5bb6e39', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Ranger1', passives: 185, skills: 10, inventorySlots: 16 },
  },
  {
    id: 'fubgun-ice-shot-level-1-14', kind: 'published-build', origin: 'Mobalytics creator export published by rpeters1430/poe2-Item-Coach',
    url: 'https://raw.githubusercontent.com/rpeters1430/poe2-Item-Coach/a866c155705fb8a8cb0442168586bb7491da4b35/src/sample-builds/ice-shot-deadeye/lvl%201-14%20-%200.5%20Ice%20Shot%20Deadeye%20Leveling.build',
    sha256: 'f82b064918b2bc40aeb8a5176fc87f301249b368199eb346460910425efab509', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Ranger1', passives: 23, skills: 7, inventorySlots: 14 },
  },
  {
    id: 'fubgun-ice-shot-level-15-23', kind: 'published-build', origin: 'Mobalytics creator export published by rpeters1430/poe2-Item-Coach',
    url: 'https://raw.githubusercontent.com/rpeters1430/poe2-Item-Coach/a866c155705fb8a8cb0442168586bb7491da4b35/src/sample-builds/ice-shot-deadeye/lvl%2015-23%20-%200.5%20Ice%20Shot%20Deadeye%20Levelin.build',
    sha256: '3ed6bb9cff7627bb6c4161bd1d31816b6711d744520e77dbce1f168d8293c980', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Ranger1', passives: 36, skills: 7, inventorySlots: 13 },
  },
  {
    id: 'fubgun-ice-shot-level-24-30', kind: 'published-build', origin: 'Mobalytics creator export published by rpeters1430/poe2-Item-Coach',
    url: 'https://raw.githubusercontent.com/rpeters1430/poe2-Item-Coach/a866c155705fb8a8cb0442168586bb7491da4b35/src/sample-builds/ice-shot-deadeye/lvl%2024-30%20-%200.5%20Ice%20Shot%20Deadeye%20Levelin.build',
    sha256: '0ba49713bf2869f3ad704ef0cfdfb8e0b610208e0da6a1fb90b63cbecefd02cc', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Ranger1', passives: 43, skills: 8, inventorySlots: 12 },
  },
  {
    id: 'fubgun-ice-shot-level-31-41', kind: 'published-build', origin: 'Mobalytics creator export published by rpeters1430/poe2-Item-Coach',
    url: 'https://raw.githubusercontent.com/rpeters1430/poe2-Item-Coach/a866c155705fb8a8cb0442168586bb7491da4b35/src/sample-builds/ice-shot-deadeye/lvl%2031-41%20-%200.5%20Ice%20Shot%20Deadeye%20Levelin.build',
    sha256: 'aa17c8321349675333a559f8c3a58d092b99bf7c5ee3dd2d68c0dad95fa00115', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Ranger1', passives: 69, skills: 8, inventorySlots: 12 },
  },
  {
    id: 'fubgun-ice-shot-level-42-59', kind: 'published-build', origin: 'Mobalytics creator export published by rpeters1430/poe2-Item-Coach',
    url: 'https://raw.githubusercontent.com/rpeters1430/poe2-Item-Coach/a866c155705fb8a8cb0442168586bb7491da4b35/src/sample-builds/ice-shot-deadeye/lvl%2042-59%20-%200.5%20Ice%20Shot%20Deadeye%20Levelin.build',
    sha256: '8110a1a842a65f0e003da097a44693c69dbe98de7c291516583c164521cc0521', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Ranger1', passives: 98, skills: 9, inventorySlots: 12 },
  },
  {
    id: 'fubgun-ice-shot-level-60-plus', kind: 'published-build', origin: 'Mobalytics creator export published by rpeters1430/poe2-Item-Coach',
    url: 'https://raw.githubusercontent.com/rpeters1430/poe2-Item-Coach/a866c155705fb8a8cb0442168586bb7491da4b35/src/sample-builds/ice-shot-deadeye/lvl%2060+%20-%200.5%20Ice%20Shot%20Deadeye%20Leveling.build',
    sha256: '72b0f724e2eb1120a105ff78db01c287f77a737d4001936088ea52a5d5eac977', contentVersion: '0.5',
    expected: { author: 'Fubgun', ascendancy: 'Ranger1', passives: 119, skills: 9, inventorySlots: 12 },
  },
  {
    id: 'aer0-ice-shot-amazon', kind: 'published-build', origin: 'creator export fixture published by trieu1910/POE2',
    url: 'https://raw.githubusercontent.com/trieu1910/POE2/d1c5e12ee0aaf6a2594898d900417ab0b8b7a2e1/src/lib/build-regex/__fixtures__/ice-shot.build',
    sha256: 'ba59f2526fb92af80828004ce372ebe8494474fa7005dbed1b47918e711f3a34', contentVersion: '0.5',
    expected: { author: 'aer0', ascendancy: 'Huntress1', passives: 171, skills: 46, inventorySlots: 30 },
  },
  {
    id: 'ferox-shield-wall-warbringer', kind: 'published-build', origin: 'creator export published by DurivetMatthias/exile-sdk',
    url: 'https://raw.githubusercontent.com/DurivetMatthias/exile-sdk/2bb1914b442b18620fa00be2355cdcc593317a56/planner-2/shield-wall.build',
    sha256: 'a69e484ad1cb88c4f4c3b6450cef6608e229be98c3130d2efcc8c4abf00effee', contentVersion: '0.5',
    expected: { author: 'Ferox', ascendancy: 'Warrior2', passives: 0, skills: 9, inventorySlots: 0 },
  },
  {
    id: 'guythatdies-djinn-1-19', kind: 'published-build', origin: '1.0-prepared Mobalytics creator export published by UtkarshBehre/Poe2Builds',
    url: 'https://raw.githubusercontent.com/UtkarshBehre/Poe2Builds/91f9a519ba89bf46c3916a8e3574ce320574a20d/Builld%20Ideas/Sand%20Djinn/1%20to%2019%20Djinn.build',
    sha256: 'f91b19e7630ae33de3084b4c8d7bf3aa555c10522c4248800a72c81ecf14d204', contentVersion: '1.0',
    expected: { author: 'GuyThatDies', ascendancy: 'Sorceress3', passives: 28, skills: 16, inventorySlots: 12 },
  },
  {
    id: 'guythatdies-djinn-19-swap', kind: 'published-build', origin: '1.0-prepared Mobalytics creator export published by UtkarshBehre/Poe2Builds',
    url: 'https://raw.githubusercontent.com/UtkarshBehre/Poe2Builds/91f9a519ba89bf46c3916a8e3574ce320574a20d/Builld%20Ideas/Sand%20Djinn/19%20Djinn%20swap.build',
    sha256: 'c5cae3a3bddacdf4862938251de8e5a795210930122283d0cfc7ea0813cae620', contentVersion: '1.0',
    expected: { author: 'GuyThatDies', ascendancy: 'Sorceress3', passives: 31, skills: 5, inventorySlots: 13 },
  },
  {
    id: 'guythatdies-djinn-20-58', kind: 'published-build', origin: '1.0-prepared Mobalytics creator export published by UtkarshBehre/Poe2Builds',
    url: 'https://raw.githubusercontent.com/UtkarshBehre/Poe2Builds/91f9a519ba89bf46c3916a8e3574ce320574a20d/Builld%20Ideas/Sand%20Djinn/20-58%20Djinn.build',
    sha256: '20613c42b7fb0bd5f5618c5bcd5d9b6a55d8f451d9228ff18c891c086afb84f7', contentVersion: '1.0',
    expected: { author: 'GuyThatDies', ascendancy: 'Sorceress3', passives: 92, skills: 14, inventorySlots: 15 },
  },
  {
    id: 'guythatdies-djinn-58-100', kind: 'published-build', origin: '1.0-prepared Mobalytics creator export published by UtkarshBehre/Poe2Builds',
    url: 'https://raw.githubusercontent.com/UtkarshBehre/Poe2Builds/91f9a519ba89bf46c3916a8e3574ce320574a20d/Builld%20Ideas/Sand%20Djinn/58-100%20Djinn.build',
    sha256: '5d64238f5c45fedc17140015bbb556c59f02238d3aeaedb7c9af844ceb5a8f02', contentVersion: '1.0',
    expected: { author: 'GuyThatDies', ascendancy: 'Sorceress3', passives: 92, skills: 15, inventorySlots: 15 },
  },
  {
    id: 'synthetic-entangle-oracle', kind: 'synthetic-example', origin: 'poe2-claude example',
    url: 'https://raw.githubusercontent.com/unmasSk/poe2-claude/31b15ab5ec2d642fc95455875fbff75763da97cb/examples/entangle-oracle.build',
    sha256: '96ece00155d897acb8a60c9a0b7db2ac8c69d9a35445273e4fd9c4002aa110db', contentVersion: 'unspecified',
    expected: { author: 'poe2-claude', ascendancy: 'Druid1', passives: 0, skills: 3, inventorySlots: 9 },
  },
  {
    id: 'synthetic-spirit-walker', kind: 'synthetic-example', origin: 'poe2-claude example',
    url: 'https://raw.githubusercontent.com/unmasSk/poe2-claude/31b15ab5ec2d642fc95455875fbff75763da97cb/examples/example-spirit-walker.build',
    sha256: '2ec5cecebcb6324a00a22c3635a827c9c3c1f954817796e4fdba57d1a9b57651', contentVersion: 'unspecified',
    expected: { author: 'poe2-claude', ascendancy: 'Huntress3', passives: 5, skills: 1, inventorySlots: 10 },
  },
  {
    id: 'synthetic-titan-copy', kind: 'synthetic-example', origin: 'GGG example copied by poe2-claude',
    url: 'https://raw.githubusercontent.com/unmasSk/poe2-claude/31b15ab5ec2d642fc95455875fbff75763da97cb/examples/example-titan-warrior.build',
    sha256: 'ed60118971e3e0728a529fef5e18687b10baffd7f3ce503a44e58e4d5fc4c158', contentVersion: 'unspecified',
    expected: { author: 'Grinding Gear Games', ascendancy: 'Warrior1', passives: 34, skills: 4, inventorySlots: 9 },
  },
  {
    id: 'synthetic-fireball-infernalist', kind: 'synthetic-example', origin: 'PoE2-Build-Planner-Claude-Tool example',
    url: 'https://raw.githubusercontent.com/cornndawwg/PoE2-Build-Planner-Claude-Tool/f158aad6465ae4ba87b82a82e281771ea8944ee4/examples/Example%20-%20Fireball%20Infernalist.build',
    sha256: '82d50deb1d3d7975fdcdc3a247ba4a9f8664ce15d51e9e98f8b3868868379831', contentVersion: 'unspecified',
    expected: { author: 'PoE2 Build Planner (Claude tool)', ascendancy: 'Witch1', passives: 49, skills: 1, inventorySlots: 3 },
  },
];
