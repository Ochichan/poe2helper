/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Cycles hide the load order of the React app and the test helpers.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-orphans',
      severity: 'warn',
      comment: 'Warn only. Entry files (app, tests, scripts, the squad server) are not orphans.',
      from: {
        orphan: true,
        pathNot: [
          '(^|/)\\.[^/]+\\.(js|cjs|mjs|ts|json)$',
          '\\.d\\.m?ts$',
          '^src/main\\.tsx$',
          '^vite\\.config\\.ts$',
          '^tests/.+\\.test\\.tsx?$',
          '^scripts/.+\\.mjs$',
          '^server/index\\.mjs$',
          '^server/index\\.d\\.mts$',
          // Imported only as types. This cruise does not follow type-only edges,
          // so these modules have no visible dependents.
          '^src/types/poe2\\.ts$',
          '^src/types/(pob2|craftDb|craftSelection|pobPrecise|timeless)\\.ts$',
          '^src/ai/a2ui/types\\.ts$',
        ],
      },
      to: {},
    },
    {
      name: 'not-to-unresolvable',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'ui-not-to-node',
      severity: 'error',
      comment: 'src/ is the browser and Tauri webview. Node built-ins stay in tests, scripts, and server.',
      from: { path: '^src/' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'ui-stays-in-src',
      severity: 'error',
      comment: 'UI code does not import the test suite, the Node scripts, or the squad server.',
      from: { path: '^src/' },
      to: { path: '^(tests|scripts|server|src-tauri)/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // Type-only imports of AppStore erase at compile time. Counting them
    // would flag a cycle that does not exist in the running modules.
    enhancedResolveOptions: {
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json'],
    },
  },
};
