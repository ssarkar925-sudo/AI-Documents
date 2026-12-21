import {
  BaseMode,
  CollageTemplate,
  DpiStatus,
  PaperSize,
  PassportSize,
  PipelineRecipe,
  Point,
  PresetId,
  SheetConfig,
  ShopPricing,
} from './types';

export interface PresetDefinition {
  id: PresetId;
  label: string;
  shortLabel: string;
  shortcut?: '1' | '2' | '3' | '4' | '5' | '6' | '7';
  description: string;
  baseMode: BaseMode;
}

export const PRESET_CATALOG: PresetDefinition[] = [
  {
    id: 'doc-clean-a4',
    label: 'Doc Clean A4',
    shortLabel: 'Doc Clean A4',
    shortcut: '1',
    description: 'AI deskew, de-shadow & clean grayscale/B&W on A4',
    baseMode: 'doc',
  },
  {
    id: 'doc-color-a4',
    label: 'Doc Clean A4 (Color)',
    shortLabel: 'Doc Color A4',
    shortcut: '2',
    description: 'White paper balance preserving colored stamps & ink',
    baseMode: 'doc',
  },
  {
    id: 'id-fb-a4',
    label: 'ID Card Front+Back A4',
    shortLabel: 'ID F+B A4',
    shortcut: '3',
    description: '1:1 CR80 (85.6×53.98mm) Front + Back on A4 w/ cut marks',
    baseMode: 'id',
  },
  {
    id: 'id-fb-4x6',
    label: 'ID Card Front+Back 4x6',
    shortLabel: 'ID F+B 4x6',
    description: '1:1 CR80 Front + Back compact layout on 4×6"',
    baseMode: 'id',
  },
  {
    id: 'passport-8up-4x6',
    label: 'Passport 8-up on 4x6',
    shortLabel: 'Passport 8-up',
    shortcut: '4',
    description: '35×45mm 8-up on 4×6" (or US 2×2in 6-up on 5×7")',
    baseMode: 'photo',
  },
  {
    id: 'photo-4x6',
    label: 'Photo Enhance 4x6',
    shortLabel: 'Photo 4x6',
    shortcut: '5',
    description: 'AI exposure, color retouch & sharpen on 4×6"',
    baseMode: 'photo',
  },
  {
    id: 'aadhaar-pan-a4',
    label: 'Aadhaar + PAN A4',
    shortLabel: 'Aadhaar + PAN',
    shortcut: '6',
    description: 'Side-by-side Aadhaar & PAN cards (up to 4) on 1 A4 page',
    baseMode: 'id',
  },
  {
    id: 'passport-bg-4x6',
    label: 'Passport + Bg 8x',
    shortLabel: 'Passport + Bg',
    shortcut: '7',
    description: 'AI white studio background + 8-up 35×45mm on 4×6"',
    baseMode: 'photo',
  },
  {
    id: 'collage',
    label: 'Photo Collage Sheet',
    shortLabel: 'Collage',
    description: '2/3/4/6/9-up grids, photo strip & Polaroid sheet layouts',
    baseMode: 'photo',
  },
  {
    id: 'custom',
    label: 'Custom Crop & Print',
    shortLabel: 'Custom',
    description: 'Manual crop, N-up grid, margins & paper size',
    baseMode: 'photo',
  },
];

export interface CollageTemplateMeta {
  id: CollageTemplate;
  label: string;
  cellCount: number;
  desc: string;
}

export const COLLAGE_TEMPLATES: CollageTemplateMeta[] = [
  { id: '2-up', label: '2-Up', cellCount: 2, desc: 'Two balanced photos' },
  { id: '3-hero', label: '3-Hero', cellCount: 3, desc: '1 large hero + 2 side' },
  { id: '4-grid', label: '4-Grid', cellCount: 4, desc: 'Classic 2×2 photo grid' },
  { id: '6-grid', label: '6-Grid', cellCount: 6, desc: '2×3 compact memory grid' },
  { id: '9-grid', label: '9-Grid', cellCount: 9, desc: '3×3 square collage' },
  { id: 'strip-4', label: 'Strip 4', cellCount: 4, desc: '4-frame photobooth strip' },
  { id: 'polaroid-4', label: 'Polaroid', cellCount: 4, desc: '4 framed instant prints' },
];

export const DEFAULT_QUAD: [Point, Point, Point, Point] = [
  { x: 0.04, y: 0.04 },
  { x: 0.96, y: 0.04 },
  { x: 0.96, y: 0.96 },
  { x: 0.04, y: 0.96 },
];

export function createDefaultRecipe(mode: BaseMode = 'doc'): PipelineRecipe {
  return {
    mode,
    quad: undefined,
    crop: undefined,
    rotate90: 0,
    straightenDeg: 0,
    flipH: false,
    brightness: 0,
    contrast: 0,
    exposure: 0,
    saturation: 0,
    warmth: 0,
    sharpen: mode === 'doc' ? 30 : 15,
    deshadow: mode === 'doc' ? 55 : 0,
    docMode: mode === 'doc' ? 'grayscale' : 'color-preserve',
    aiEnhance: true,
    aiUpscale: false,
    aiBgReplace: 'none',
    autoQuad: mode !== 'photo',
    autoOrient: true,
    watermark: 'none',
    redactions: [],
    aadhaarCutoutOnly: false,
    formalAttire: 'none',
  };
}

export function getPresetConfig(
  presetId: PresetId,
  passportSize: PassportSize = '35x45mm'
): {
  mode: BaseMode;
  recipePatch: Partial<PipelineRecipe>;
  sheet: SheetConfig;
} {
  switch (presetId) {
    case 'doc-clean-a4':
      return {
        mode: 'doc',
        recipePatch: {
          mode: 'doc',
          docMode: 'grayscale',
          deshadow: 75,
          sharpen: 35,
          contrast: 18,
          brightness: 5,
          aiEnhance: true,
          autoQuad: true,
          autoOrient: true,
          aiBgReplace: 'none',
        },
        sheet: {
          paper: 'A4',
          copies: 1,
          passportSize,
          pageLayout: 'auto',
          pack2UpPerSheet: false,
          marginMm: 5,
          bleedMm: 0,
          cutMarks: false,
          borderless: false,
          fitMode: 'fit',
        },
      };

    case 'doc-color-a4':
      return {
        mode: 'doc',
        recipePatch: {
          mode: 'doc',
          docMode: 'color-preserve',
          deshadow: 75,
          sharpen: 35,
          contrast: 18,
          brightness: 5,
          aiEnhance: true,
          autoQuad: true,
          autoOrient: true,
          aiBgReplace: 'none',
        },
        sheet: {
          paper: 'A4',
          copies: 1,
          passportSize,
          pageLayout: 'auto',
          pack2UpPerSheet: false,
          marginMm: 5,
          bleedMm: 0,
          cutMarks: false,
          borderless: false,
          fitMode: 'fit',
        },
      };

    case 'id-fb-a4':
      return {
        mode: 'id',
        recipePatch: {
          mode: 'id',
          docMode: 'color-preserve',
          deshadow: 35,
          sharpen: 30,
          contrast: 8,
          aiEnhance: true,
          aiBgReplace: 'none',
        },
        sheet: {
          paper: 'A4',
          copies: 2,
          passportSize,
          pageLayout: 'auto',
          pack2UpPerSheet: false,
          marginMm: 5,
          bleedMm: 0,
          cutMarks: true,
          borderless: false,
          fitMode: 'fit',
        },
      };

    case 'id-fb-4x6':
      return {
        mode: 'id',
        recipePatch: {
          mode: 'id',
          docMode: 'color-preserve',
          deshadow: 35,
          sharpen: 30,
          contrast: 8,
          aiEnhance: true,
          aiBgReplace: 'none',
        },
        sheet: {
          paper: '4x6',
          copies: 2,
          passportSize,
          pageLayout: 'auto',
          marginMm: 4,
          bleedMm: 0,
          cutMarks: true,
          borderless: false,
          fitMode: 'fit',
        },
      };

    case 'passport-bg-4x6':
    case 'passport-8up-4x6': {
      const isUS = passportSize === '2x2in';
      return {
        mode: 'photo',
        recipePatch: {
          mode: 'photo',
          docMode: 'color-preserve',
          deshadow: 0,
          sharpen: 25,
          exposure: 5,
          contrast: 5,
          aiEnhance: true,
          autoOrient: true,
          aiBgReplace: 'white',
        },
        sheet: {
          paper: isUS ? '5x7' : '4x6',
          copies: isUS ? 6 : 8,
          passportSize,
          pageLayout: 'auto',
          marginMm: isUS ? 10 : 4,
          bleedMm: 0,
          cutMarks: true,
          borderless: false,
          fitMode: 'fill',
        },
      };
    }

    case 'aadhaar-pan-a4':
      return {
        mode: 'id',
        recipePatch: {
          mode: 'id',
          docMode: 'color-preserve',
          deshadow: 45,
          contrast: 12,
          sharpen: 30,
          aiEnhance: true,
          autoQuad: true,
          autoOrient: true,
          aiBgReplace: 'none',
        },
        sheet: {
          paper: 'A4',
          copies: 4,
          passportSize,
          pageLayout: 'auto',
          pack2UpPerSheet: false,
          marginMm: 5,
          bleedMm: 0,
          cutMarks: true,
          borderless: false,
          fitMode: 'fit',
        },
      };

    case 'photo-4x6':
      return {
        mode: 'photo',
        recipePatch: {
          mode: 'photo',
          docMode: 'color-preserve',
          deshadow: 0,
          sharpen: 20,
          saturation: 10,
          contrast: 8,
          exposure: 5,
          aiEnhance: true,
          aiBgReplace: 'none',
        },
        sheet: {
          paper: '4x6',
          copies: 1,
          passportSize,
          pageLayout: 'auto',
          marginMm: 3,
          bleedMm: 2,
          cutMarks: false,
          borderless: true,
          fitMode: 'fit',
        },
      };

    case 'collage':
      return {
        mode: 'photo',
        recipePatch: {
          mode: 'photo',
          docMode: 'color-preserve',
          deshadow: 0,
          sharpen: 18,
          saturation: 8,
          contrast: 6,
          exposure: 4,
          aiEnhance: true,
          aiBgReplace: 'none',
        },
        sheet: {
          paper: '4x6',
          copies: 1,
          passportSize,
          pageLayout: 'auto',
          marginMm: 4,
          bleedMm: 0,
          cutMarks: false,
          borderless: false,
          fitMode: 'fill',
          collage: {
            template: '4-grid',
            orientation: 'portrait',
            gapMm: 3,
            bgColor: '#FFFFFF',
            fitMode: 'fill',
          },
        },
      };

    case 'custom':
    default:
      return {
        mode: 'photo',
        recipePatch: {},
        sheet: {
          paper: 'A4',
          copies: 1,
          passportSize,
          pageLayout: 'auto',
          pack2UpPerSheet: false,
          marginMm: 5,
          bleedMm: 0,
          cutMarks: true,
          borderless: false,
          fitMode: 'fit',
        },
      };
  }
}

export const PAPER_DIMENSIONS_MM: Record<PaperSize, { w: number; h: number; label: string }> = {
  A4: { w: 210, h: 297, label: 'A4 (210×297mm)' },
  '4x6': { w: 101.6, h: 152.4, label: '4×6" (101.6×152.4mm)' },
  '5x7': { w: 127, h: 177.8, label: '5×7" (127×177.8mm)' },
  Letter: { w: 215.9, h: 279.4, label: 'Letter (8.5×11")' },
};

export function estimateEffectiveDpi(
  widthPx: number,
  heightPx: number,
  paper: PaperSize,
  preset: PresetId,
  passportSize: PassportSize
): { effectiveDpi: number; status: DpiStatus } {
  if (!widthPx || !heightPx) {
    return { effectiveDpi: 0, status: 'low' };
  }

  let targetWIn = 8.27;
  let targetHIn = 11.69;

  if (preset === 'id-fb-a4' || preset === 'id-fb-4x6' || preset === 'aadhaar-pan-a4') {
    // CR80 85.6 x 53.98 mm
    targetWIn = 85.6 / 25.4;
    targetHIn = 53.98 / 25.4;
  } else if (preset === 'passport-8up-4x6' || preset === 'passport-bg-4x6') {
    if (passportSize === '2x2in') {
      targetWIn = 2;
      targetHIn = 2;
    } else {
      targetWIn = 35 / 25.4;
      targetHIn = 45 / 25.4;
    }
  } else {
    const dim = PAPER_DIMENSIONS_MM[paper];
    targetWIn = dim.w / 25.4;
    targetHIn = dim.h / 25.4;
  }

  // Match longer side to longer side for orientation-agnostic DPI estimation
  const imgLong = Math.max(widthPx, heightPx);
  const imgShort = Math.min(widthPx, heightPx);
  const tgtLong = Math.max(targetWIn, targetHIn);
  const tgtShort = Math.min(targetWIn, targetHIn);

  const dpi = Math.round(Math.min(imgLong / tgtLong, imgShort / tgtShort));
  const status: DpiStatus = dpi >= 250 ? 'ok' : dpi >= 150 ? 'warn' : 'low';
  return { effectiveDpi: dpi, status };
}

export function getPassportAspectRatio(passportSize: PassportSize): number {
  return passportSize === '2x2in' ? 1 : 35 / 45;
}

export function estimateOrderPrice(
  pricing: ShopPricing,
  preset: PresetId,
  itemCount: number,
  copies: number
): number {
  const safeItems = Math.max(1, itemCount || 1);
  const safeCopies = Math.max(1, copies || 1);
  switch (preset) {
    case 'doc-clean-a4':
      return Math.round(pricing.docClean * safeItems * safeCopies);
    case 'doc-color-a4':
      return Math.round(pricing.docColor * safeItems * safeCopies);
    case 'id-fb-a4':
    case 'id-fb-4x6':
      return Math.round(pricing.idCard * Math.max(1, Math.ceil(safeItems / 2)));
    case 'aadhaar-pan-a4':
      return Math.round(pricing.aadhaarPan * Math.max(1, Math.ceil(safeItems / 4)));
    case 'passport-8up-4x6':
    case 'passport-bg-4x6':
      return Math.round(pricing.passport8up);
    case 'photo-4x6':
      return Math.round(pricing.photo4x6 * safeCopies);
    case 'collage':
      return Math.round((pricing.collage ?? 40) * safeCopies);
    case 'custom':
    default:
      return Math.round(pricing.docColor * safeItems * safeCopies);
  }
}
