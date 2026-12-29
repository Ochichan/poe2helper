import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AGENT_COMMANDS } from '../src/agent/commands';
import { AI_TOOL_DEFS } from '../src/ai/toolRegistry';

// `command()` wraps `run`, so Function#toString on the registry is only the wrapper.
// The source of src/agent/commands.ts is what the wrapper calls.
const SOURCE = readFileSync(new URL('../src/agent/commands.ts', import.meta.url), 'utf8');
const AI_TOOLS_SOURCE = ['toolRegistry', 'toolDefinitions', 'buildAuthoringTools', 'craftToolDefs', 'timelessTool']
  .map((name) => readFileSync(new URL(`../src/ai/${name}.ts`, import.meta.url), 'utf8'))
  .join('\n');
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

  it('keeps guide downloads out of agent and AI code', () => {
    for (const directory of ['agent', 'ai']) {
      const root = new URL('../src/' + directory + '/', import.meta.url);
      for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
        if (/\.tsx?$/.test(file)) {
          expect(readFileSync(new URL(file, root), 'utf8'), file).not.toMatch(/fetchGuidePage|fetch_guide_page/);
        }
      }
    }
  });

  it('confines .filter downloads to the editor and a create-new Downloads target', () => {
    const root = new URL('../src/', import.meta.url);
    const users = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(file =>
      /\.tsx?$/.test(file) && /downloadFilterFile|write_filter_download/.test(readFileSync(new URL(file, root), 'utf8')),
    );
    expect(users.sort()).toEqual(['components/OfficialLaunchFilterPanel.tsx', 'services/nativeBridge.ts']);
    const shell = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
    const handler = shell.slice(shell.indexOf('fn write_filter_download(')).split('\n}')[0];
    expect(handler).toContain('.download_dir()');
    expect(handler).not.toContain('build_planner');
    const target = readFileSync(new URL('../src-tauri/src/filter_downloads.rs', import.meta.url), 'utf8');
    expect(target).toContain('.create_new(true)');
    expect(target).not.toContain('.truncate(true)');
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

  it('AI / MCP tool registry exposes no clipboard-read or trade-fetch tool', () => {
    expect(AI_TOOLS_SOURCE).not.toMatch(CLIPBOARD_READ);
    expect(AI_TOOLS_SOURCE).not.toMatch(TRADE_FETCH);
    for (const tool of AI_TOOL_DEFS) {
      expect(tool.name, tool.name).not.toMatch(/clipboard|trade_fetch|fetch_trade/);
    }
  });

  it('nativeBridge.ts keeps exactly one manual clipboard read site inside readClipboard()', () => {
    const bridge = readFileSync(new URL('../src/services/nativeBridge.ts', import.meta.url), 'utf8');
    const readTextCalls = bridge.match(/\.readText\s*\(/g) ?? [];
    const readCalls = bridge.match(/clipboard\??\.read\s*\(/g) ?? [];
    const tauriReadCalls = bridge.match(/read_clipboard_text/g) ?? [];
    expect(readTextCalls).toHaveLength(1);
    expect(readCalls).toHaveLength(0);
    expect(tauriReadCalls).toHaveLength(1);

    const start = bridge.indexOf('export async function readClipboard(');
    const end = bridge.indexOf('export async function writeClipboard(');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const fnBody = bridge.slice(start, end);
    expect(fnBody.match(/\.readText\s*\(/g) ?? []).toHaveLength(1);
    expect(fnBody.match(/read_clipboard_text/g) ?? []).toHaveLength(1);
  });
});

describe('game folder and update confirmation boundaries', () => {
  it('confines new native commands to the UI bridge and keeps them away from agent and AI commands', () => {
    const commands = ['choose_build_planner_dir', 'open_build_planner_dir', 'build_planner_dir_exists', 'confirm_windows_update_started'];
    const root = new URL('../src/', import.meta.url);
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(file) || file.replaceAll('\\', '/') === 'services/nativeBridge.ts') continue;
      const source = readFileSync(new URL(file.replaceAll('\\', '/'), root), 'utf8');
      for (const command of commands) expect(source, file).not.toContain(command);
    }
    const planner = readFileSync(new URL('../src-tauri/src/planner.rs', import.meta.url), 'utf8');
    expect(planner).not.toMatch(/clipboard|mouse_event|SendInput|GetAsyncKeyState|ReadProcessMemory|screenshot/i);
  });

  it('keeps craft overlay and global shortcuts strictly focus/visibility-only with zero clipboard, trade, or input APIs', () => {
    const overlayCommands = [
      'craft_overlay_get_state',
      'craft_overlay_toggle',
      'craft_overlay_set_open',
      'craft_overlay_update_config',
      'craft_overlay_reset_bounds',
      'craft_overlay_focus_main',
    ];
    const root = new URL('../src/', import.meta.url);
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(file) || file.replaceAll('\\', '/') === 'services/nativeBridge.ts') continue;
      const source = readFileSync(new URL(file.replaceAll('\\', '/'), root), 'utf8');
      for (const command of overlayCommands) expect(source, file).not.toContain(command);
    }

    const overlayRs = readFileSync(new URL('../src-tauri/src/overlay.rs', import.meta.url), 'utf8');
    expect(overlayRs).not.toMatch(
      /arboard|get_text|read_clipboard|fetch_trade_api|reqwest|SendInput|mouse_event|keybd_event|CGEventPost|CGWindowListCreateImage|BitBlt|ReadProcessMemory|OpenProcess|SetWindowsHookEx|SCStream/i,
    );
    expect(overlayRs).toContain('global_shortcuts_enabled: false');
  });
});
