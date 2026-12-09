import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AGENT_COMMANDS } from '../src/agent/commands';

// `command()` wraps `run`, so Function#toString on the registry is only the wrapper.
// The source of src/agent/commands.ts is what the wrapper calls.
const SOURCE = readFileSync(new URL('../src/agent/commands.ts', import.meta.url), 'utf8');
const CLIPBOARD_READ = /readClipboard|read_clipboard_text|navigator\.clipboard\.read|\.readText\(/;
const TRADE_FETCH = /fetchTradeApi|fetch_trade_api|fetchOfficialTradeApi/;

describe('ToS agent command registry', () => {
  it('exposes no clipboard-read or trade-fetch command', () => {
    expect(SOURCE).not.toMatch(CLIPBOARD_READ);
    expect(SOURCE).not.toMatch(TRADE_FETCH);
    for (const cmd of AGENT_COMMANDS) {
      expect(cmd.name, cmd.name).not.toMatch(/clipboard\.read|readClipboard|fetchTrade|trade\.fetch/);
    }
  });

  it('clipboard.copy is write-only', () => {
    const cmd = AGENT_COMMANDS.find((entry) => entry.name === 'clipboard.copy');
    expect(cmd).toBeDefined();
    expect(cmd!.summary.toLowerCase()).toContain('never read');
    const start = SOURCE.indexOf("name: 'clipboard.copy'");
    const end = SOURCE.indexOf("name: 'view.set'");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = SOURCE.slice(start, end);
    expect(block).toContain('writeClipboard');
    expect(block).not.toMatch(CLIPBOARD_READ);
    expect(block).not.toMatch(/readText|get_text/);
  });
});
