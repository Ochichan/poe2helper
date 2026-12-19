import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const pkgVersion = (() => {
  try {
    const raw = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: unknown };
    return typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim() : '1.0.10';
  } catch {
    return '1.0.10';
  }
})();

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkgVersion),
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: false,
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  esbuild: {
    legalComments: 'eof',
  },
  build: {
    target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari15',
    minify: !process.env.TAURI_ENV_DEBUG ? 'esbuild' : false,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
          if (/node_modules\/lucide-react\//.test(id)) return 'vendor-icons';
          if (
            /node_modules\/(react-markdown|remark-|rehype-|micromark|mdast-|unist-|hast-|vfile|unified|property-information|comma-separated-tokens|space-separated-tokens|decode-named-character-reference|character-entities|markdown-table|zwitch|bail|trough|devlop|is-plain-obj|ccount|escape-string-regexp|longest-streak|trim-lines|stringify-entities|html-url-attributes)/.test(
              id,
            )
          ) {
            return 'vendor-markdown';
          }
          // Pure leaf data datasets: zero circularity and each stays well under 500 kB.
          if (/\/src\/data\/poe2ReleaseCatalog\.json$/.test(id)) return 'data-release-catalog';
          if (/\/src\/data\/(officialLaunchBaseTypes|guideSupports10|recommendedSupports)\.json$/.test(id)) {
            return 'data-launch-guides';
          }
          if (/\/src\/data\/(poe2AnointSource|pob2CodecGemIds10)\.json$/.test(id)) return 'data-anoint-gems';
          if (/\/src\/data\/(bloodforgedSuffixes|poe2AtlasSource|exchangeItems10|launchTreeClassOverrides|regexCatalog10|bossCombatCatalog10|curatedBenchmarks10)\.json$/.test(id)) {
            return 'data-world-tables';
          }
          if (/\/src\/data\/(pobLabelsKo|cheatsheetData|campaignZoneGuide|campaignData|conquestData|reforgeData|squadData|tradeData)\.ts$/.test(id)) {
            return 'data-static-ko';
          }
          // The item catalog imports parsing code and must stay with the engine.
          if (id.endsWith('/src/data/poe2ItemCatalog.ts')) return 'engine-core';
          if (/\/src\/(engine|ai)\//.test(id) && !/Worker\.ts$/.test(id)) {
            return 'engine-core';
          }
          return undefined;
        },
      },
    },
  },
});
