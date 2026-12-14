import { describe, expect, it } from 'vitest';
import {
  createDefaultRecipe,
  estimateEffectiveDpi,
  getPresetConfig,
  PRESET_CATALOG,
} from './presets';

describe('DocPrint Studio Presets & DPI Math', () => {
  it('defines all 1-click presets with shortcuts 1-7', () => {
    const shortcuts = PRESET_CATALOG.filter((p) => p.shortcut).map((p) => p.shortcut);
    expect(shortcuts).toEqual(['1', '2', '3', '4', '5', '6', '7']);

    const aadhaarPan = getPresetConfig('aadhaar-pan-a4');
    expect(aadhaarPan.mode).toBe('id');
    expect(aadhaarPan.sheet.paper).toBe('A4');
    expect(aadhaarPan.sheet.copies).toBe(4);
    expect(aadhaarPan.sheet.cutMarks).toBe(true);

    const passportBg = getPresetConfig('passport-bg-4x6');
    expect(passportBg.mode).toBe('photo');
    expect(passportBg.recipePatch.aiBgReplace).toBe('white');
    expect(passportBg.sheet.paper).toBe('4x6');
    expect(passportBg.sheet.copies).toBe(8);
  });

  it('configures Passport 35x45mm on 4x6 8-up and auto-switches US 2x2in to 5x7 6-up', () => {
    const eu = getPresetConfig('passport-8up-4x6', '35x45mm');
    expect(eu.sheet.paper).toBe('4x6');
    expect(eu.sheet.copies).toBe(8);
    expect(eu.sheet.cutMarks).toBe(true);

    const us = getPresetConfig('passport-8up-4x6', '2x2in');
    expect(us.sheet.paper).toBe('5x7');
    expect(us.sheet.copies).toBe(6);
    expect(us.sheet.cutMarks).toBe(true);
  });

  it('computes resolution readiness badges accurately', () => {
    // 3508 x 2480 px on A4 is ~300 DPI -> OK
    expect(estimateEffectiveDpi(2480, 3508, 'A4', 'doc-clean-a4', '35x45mm').status).toBe('ok');
    // 1400 x 1980 px on A4 is ~169 DPI -> Warn
    expect(estimateEffectiveDpi(1400, 1980, 'A4', 'doc-clean-a4', '35x45mm').status).toBe('warn');
    // 800 x 1100 px on A4 is ~94 DPI -> Low
    expect(estimateEffectiveDpi(800, 1100, 'A4', 'doc-clean-a4', '35x45mm').status).toBe('low');

    // CR80 ID card (85.6 x 53.98mm -> 1011 x 638 px @ 300 DPI)
    expect(estimateEffectiveDpi(1011, 638, 'A4', 'id-fb-a4', '35x45mm').status).toBe('ok');
  });

  it('creates default recipe within valid bounds without overriding server auto-quad', () => {
    const doc = createDefaultRecipe('doc');
    expect(doc.mode).toBe('doc');
    expect(doc.straightenDeg).toBe(0);
    expect(doc.quad).toBeUndefined();
    expect(doc.crop).toBeUndefined();
    expect(doc.autoQuad).toBe(true);
    expect(doc.autoOrient).toBe(true);
    expect(doc.watermark).toBe('none');
    expect(doc.redactions).toEqual([]);
    expect(doc.aadhaarCutoutOnly).toBe(false);
    expect(doc.formalAttire).toBe('none');
    expect(doc.aiEnhance).toBe(true);

    const cfg = getPresetConfig('doc-clean-a4');
    expect(cfg.sheet.pageLayout).toBe('auto');
    expect(cfg.sheet.pack2UpPerSheet).toBe(false);
  });
});
