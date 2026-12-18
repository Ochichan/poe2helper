import { describe, expect, it } from 'vitest';
import { createAppStartupPob2State } from '../src/data/pob2Defaults';
import { buildForSharing, previewConversion } from '../src/engine/buildTransfer';
import { decodePob2BuildCode, encodePob2BuildCode } from '../src/engine/pob2Engine';
import { exportPob2Xml } from '../src/engine/pob2XmlCodec';

describe('content leaving the vault', () => {
  it('excludes private notes from both share formats unless opted in, keeping the local copy intact', () => {
    const state = { ...createAppStartupPob2State(), notes: 'personal-only-note' };
    const clean = buildForSharing(state);
    expect(decodePob2BuildCode(encodePob2BuildCode(clean))?.notes).toBeUndefined();
    expect(exportPob2Xml(clean)).not.toContain(state.notes);
    const full = buildForSharing(state, true);
    expect(decodePob2BuildCode(encodePob2BuildCode(full))?.notes).toEqual('personal-only-note');
    expect(exportPob2Xml(full)).toContain('personal-only-note');
  });
  it('does not silently send a build through an unready tree', () => {
    for (const format of ['pob', 'game'] as const)
      expect(() => previewConversion(format, createAppStartupPob2State(), null)).toThrow(/같은 버전/);
  });
});
