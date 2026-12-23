import fs from 'node:fs/promises';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import sharp from 'sharp';
import {
  HttpError,
  type CollageTemplate,
  type JobItem,
  type JobRecord,
  type PaperSize,
  type PresetId,
  type RenderSheetRequestInput,
  type ShopPricing,
  type ShopSettings,
} from './types.js';

export const MM_PER_INCH = 25.4;
export const PRINT_DPI = 300;
export const PT_PER_INCH = 72;

export function mmToPx(mm: number): number {
  return Math.round((mm / MM_PER_INCH) * PRINT_DPI);
}

export function mmToPt(mm: number): number {
  return (mm / MM_PER_INCH) * PT_PER_INCH;
}

export interface PaperSpec {
  id: PaperSize;
  widthMm: number;
  heightMm: number;
  widthPx: number;
  heightPx: number;
  widthPt: number;
  heightPt: number;
}

export const PAPER_SPECS: Record<PaperSize, PaperSpec> = {
  A4: {
    id: 'A4',
    widthMm: 210.0,
    heightMm: 297.0,
    widthPx: 2480,
    heightPx: 3508,
    widthPt: Number(mmToPt(210.0).toFixed(2)),
    heightPt: Number(mmToPt(297.0).toFixed(2)),
  },
  '4x6': {
    id: '4x6',
    widthMm: 101.6,
    heightMm: 152.4,
    widthPx: 1200,
    heightPx: 1800,
    widthPt: 288,
    heightPt: 432,
  },
  '5x7': {
    id: '5x7',
    widthMm: 127.0,
    heightMm: 177.8,
    widthPx: 1500,
    heightPx: 2100,
    widthPt: 360,
    heightPt: 504,
  },
  Letter: {
    id: 'Letter',
    widthMm: 215.9,
    heightMm: 279.4,
    widthPx: 2550,
    heightPx: 3300,
    widthPt: 612,
    heightPt: 792,
  },
};

export const CR80_WIDTH_MM = 85.6;
export const CR80_HEIGHT_MM = 53.98;
export const CR80_WIDTH_PX = mmToPx(CR80_WIDTH_MM); // 1011
export const CR80_HEIGHT_PX = mmToPx(CR80_HEIGHT_MM); // 638

export interface PlacedCell {
  item: JobItem;
  label?: string;
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
  xPx: number;
  yPx: number;
  wPx: number;
  hPx: number;
  xPt: number;
  yPt: number; // top-down mm converted to PDF bottom-up y in draw stage
  wPt: number;
  hPt: number;
  fitMode: 'fit' | 'fill';
  bleedMm: number;
  polaroidCard?: {
    xMm: number;
    yMm: number;
    wMm: number;
    hMm: number;
  };
}

export type RenderSheetOptions = RenderSheetRequestInput & {
  scalePercent?: number;
};

export interface SheetLayoutPlan {
  preset: PresetId;
  paper: PaperSize;
  orientation: 'portrait' | 'landscape';
  sheetWidthMm: number;
  sheetHeightMm: number;
  sheetWidthPx: number;
  sheetHeightPx: number;
  sheetWidthPt: number;
  sheetHeightPt: number;
  marginMm: number;
  bleedMm: number;
  cutMarks: boolean;
  borderless: boolean;
  bgColor?: string;
  offsetXmm: number;
  offsetYmm: number;
  scalePercent: number;
  warnings?: string[];
  cells: PlacedCell[];
}

function hexToRgb255(hex?: string): { r: number; g: number; b: number } {
  const clean = (hex || '#FFFFFF').replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  return { r: 255, g: 255, b: 255 };
}

function isNonWhiteBg(hex?: string): boolean {
  const c = (hex || '#FFFFFF').trim().toUpperCase();
  return c !== '#FFFFFF' && c !== '#FFF';
}

interface CollageSlot {
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
  polaroidCard?: { xMm: number; yMm: number; wMm: number; hMm: number };
}

function computeCollageSlots(
  template: CollageTemplate,
  orientation: 'portrait' | 'landscape',
  innerX: number,
  innerY: number,
  innerW: number,
  innerH: number,
  gapMm: number,
): CollageSlot[] {
  const gridSlots = (cols: number, rows: number, areaX = innerX, areaY = innerY, areaW = innerW, areaH = innerH): CollageSlot[] => {
    const cellW = Math.max(1, (areaW - (cols - 1) * gapMm) / cols);
    const cellH = Math.max(1, (areaH - (rows - 1) * gapMm) / rows);
    const out: CollageSlot[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        out.push({
          xMm: areaX + c * (cellW + gapMm),
          yMm: areaY + r * (cellH + gapMm),
          wMm: cellW,
          hMm: cellH,
        });
      }
    }
    return out;
  };

  switch (template) {
    case '2-up':
      return orientation === 'landscape' ? gridSlots(2, 1) : gridSlots(1, 2);

    case '3-hero': {
      if (orientation === 'landscape') {
        const usableW = Math.max(2, innerW - gapMm);
        const heroW = usableW * 0.58;
        const sideW = usableW - heroW;
        const halfH = Math.max(1, (innerH - gapMm) / 2);
        return [
          { xMm: innerX, yMm: innerY, wMm: heroW, hMm: innerH },
          { xMm: innerX + heroW + gapMm, yMm: innerY, wMm: sideW, hMm: halfH },
          { xMm: innerX + heroW + gapMm, yMm: innerY + halfH + gapMm, wMm: sideW, hMm: halfH },
        ];
      }
      const usableH = Math.max(2, innerH - gapMm);
      const heroH = usableH * 0.58;
      const sideH = usableH - heroH;
      const halfW = Math.max(1, (innerW - gapMm) / 2);
      return [
        { xMm: innerX, yMm: innerY, wMm: innerW, hMm: heroH },
        { xMm: innerX, yMm: innerY + heroH + gapMm, wMm: halfW, hMm: sideH },
        { xMm: innerX + halfW + gapMm, yMm: innerY + heroH + gapMm, wMm: halfW, hMm: sideH },
      ];
    }

    case '6-grid':
      return orientation === 'landscape' ? gridSlots(3, 2) : gridSlots(2, 3);

    case '9-grid':
      return gridSlots(3, 3);

    case 'strip-4': {
      if (orientation === 'landscape') {
        const colW = Math.max(1, (innerW - 3 * gapMm) / 4);
        const stripH = Math.min(innerH, colW * 1.45);
        const stripY = innerY + (innerH - stripH) / 2;
        return gridSlots(4, 1, innerX, stripY, innerW, stripH);
      }
      const rowH = Math.max(1, (innerH - 3 * gapMm) / 4);
      const stripW = Math.min(innerW, rowH * 1.45);
      const stripX = innerX + (innerW - stripW) / 2;
      return gridSlots(1, 4, stripX, innerY, stripW, innerH);
    }

    case 'polaroid-4': {
      const cards = gridSlots(2, 2);
      return cards.map((card) => {
        const pad = Math.min(card.wMm, card.hMm) * 0.065;
        const bottomPad = pad * 3.0;
        const innerPhotoW = Math.max(2, card.wMm - pad * 2);
        const innerPhotoH = Math.max(2, card.hMm - pad - bottomPad);
        return {
          xMm: card.xMm + pad,
          yMm: card.yMm + pad,
          wMm: innerPhotoW,
          hMm: innerPhotoH,
          polaroidCard: {
            xMm: card.xMm,
            yMm: card.yMm,
            wMm: card.wMm,
            hMm: card.hMm,
          },
        };
      });
    }

    case '4-grid':
    default:
      return gridSlots(2, 2);
  }
}

function resolveGridDimensions(copies: number): { cols: number; rows: number } {
  switch (copies) {
    case 1:
      return { cols: 1, rows: 1 };
    case 2:
      return { cols: 1, rows: 2 };
    case 4:
      return { cols: 2, rows: 2 };
    case 6:
      return { cols: 2, rows: 3 };
    case 8:
      return { cols: 2, rows: 4 };
    case 9:
      return { cols: 3, rows: 3 };
    default:
      return { cols: 1, rows: 1 };
  }
}

function makeCell(
  item: JobItem,
  xMm: number,
  yMm: number,
  wMm: number,
  hMm: number,
  fitMode: 'fit' | 'fill',
  bleedMm: number,
  label?: string,
): PlacedCell {
  return {
    item,
    label,
    xMm,
    yMm,
    wMm,
    hMm,
    xPx: mmToPx(xMm),
    yPx: mmToPx(yMm),
    wPx: mmToPx(wMm),
    hPx: mmToPx(hMm),
    xPt: mmToPt(xMm),
    yPt: mmToPt(yMm),
    wPt: mmToPt(wMm),
    hPt: mmToPt(hMm),
    fitMode,
    bleedMm,
  };
}

/**
 * Computes the actual fitted image bounds (in mm) inside a PlacedCell when fitMode === 'fit'.
 * Used so cut marks and dashed outlines tightly hug the actual printed image rather than padded cell whitespace.
 */
export function getFittedContentBoundsMm(cell: PlacedCell): {
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
} {
  if (cell.fitMode === 'fill') {
    return { xMm: cell.xMm, yMm: cell.yMm, wMm: cell.wMm, hMm: cell.hMm };
  }
  const iw = cell.item.processedWidth ?? cell.item.width ?? 1;
  const ih = cell.item.processedHeight ?? cell.item.height ?? 1;
  const scale = Math.min(cell.wMm / Math.max(1, iw), cell.hMm / Math.max(1, ih));
  const wMm = iw * scale;
  const hMm = ih * scale;
  return {
    xMm: cell.xMm + (cell.wMm - wMm) / 2,
    yMm: cell.yMm + (cell.hMm - hMm) / 2,
    wMm,
    hMm,
  };
}

function selectFrontBackItems(items: JobItem[]): { front: JobItem; back?: JobItem } {
  const frontTagged = items.find((i) => i.slot === 'front');
  const backTagged = items.find((i) => i.slot === 'back');

  if (frontTagged || backTagged) {
    const front = frontTagged ?? items.find((i) => i !== backTagged) ?? items[0];
    const back = backTagged ?? items.find((i) => i !== front);
    return { front, back };
  }
  return {
    front: items[0],
    back: items.length > 1 ? items[1] : undefined,
  };
}

function getCollageSlotCapacity(template: CollageTemplate): number {
  switch (template) {
    case '2-up':
      return 2;
    case '3-hero':
      return 3;
    case '6-grid':
      return 6;
    case '9-grid':
      return 9;
    case 'strip-4':
    case 'polaroid-4':
    case '4-grid':
    default:
      return 4;
  }
}

function applyPlanOffsets(
  plan: SheetLayoutPlan,
  offsetXmm = 0,
  offsetYmm = 0,
  scalePercent = 100,
): SheetLayoutPlan {
  const clampedScale = Math.max(90, Math.min(110, Number.isFinite(scalePercent) ? scalePercent : 100));
  if (offsetXmm === 0 && offsetYmm === 0 && clampedScale === 100) {
    return { ...plan, scalePercent: 100 };
  }
  const s = clampedScale / 100;
  const cx = plan.sheetWidthMm / 2;
  const cy = plan.sheetHeightMm / 2;
  const warnings = [...(plan.warnings ?? [])];
  let clipped = false;

  const cells = plan.cells.map((c) => {
    const nx = cx + (c.xMm - cx) * s + offsetXmm;
    const ny = cy + (c.yMm - cy) * s + offsetYmm;
    const nw = c.wMm * s;
    const nh = c.hMm * s;
    if (nx < -0.05 || ny < -0.05 || nx + nw > plan.sheetWidthMm + 0.05 || ny + nh > plan.sheetHeightMm + 0.05) {
      clipped = true;
    }
    return {
      ...c,
      xMm: nx,
      yMm: ny,
      wMm: nw,
      hMm: nh,
      xPx: mmToPx(nx),
      yPx: mmToPx(ny),
      wPx: mmToPx(nw),
      hPx: mmToPx(nh),
      xPt: mmToPt(nx),
      yPt: mmToPt(ny),
      wPt: mmToPt(nw),
      hPt: mmToPt(nh),
      ...(c.polaroidCard
        ? {
            polaroidCard: {
              xMm: cx + (c.polaroidCard.xMm - cx) * s + offsetXmm,
              yMm: cy + (c.polaroidCard.yMm - cy) * s + offsetYmm,
              wMm: c.polaroidCard.wMm * s,
              hMm: c.polaroidCard.hMm * s,
            },
          }
        : {}),
    };
  });

  if (clipped) {
    warnings.push(`Scale (${clampedScale}%) or offset extends content outside sheet edges.`);
  }

  return {
    ...plan,
    offsetXmm,
    offsetYmm,
    scalePercent: clampedScale,
    ...(warnings.length > 0 ? { warnings } : {}),
    cells,
  };
}

function buildTwoUpLandscapePlan(
  preset: PresetId,
  req: RenderSheetOptions,
  pairItems: JobItem[],
): SheetLayoutPlan {
  const paper: PaperSize = req.paper ?? 'A4';
  const spec = PAPER_SPECS[paper];
  const borderless = req.borderless ?? false;
  const marginMm = borderless ? 0 : (req.marginMm ?? 5);
  const gapMm = 8;
  const fitMode = req.fitMode ?? 'fit';

  const sheetW = spec.heightMm;
  const sheetH = spec.widthMm;
  const usableW = (sheetW - 2 * marginMm - gapMm) / 2;
  const usableH = sheetH - 2 * marginMm;

  const cells: PlacedCell[] = [
    makeCell(pairItems[0], marginMm, marginMm, usableW, usableH, fitMode, 0, 'Page 1'),
  ];
  if (pairItems[1]) {
    cells.push(
      makeCell(
        pairItems[1],
        marginMm + usableW + gapMm,
        marginMm,
        usableW,
        usableH,
        fitMode,
        0,
        'Page 2',
      ),
    );
  }

  return {
    preset,
    paper,
    orientation: 'landscape',
    sheetWidthMm: sheetW,
    sheetHeightMm: sheetH,
    sheetWidthPx: spec.heightPx,
    sheetHeightPx: spec.widthPx,
    sheetWidthPt: spec.heightPt,
    sheetHeightPt: spec.widthPt,
    marginMm,
    bleedMm: 0,
    cutMarks: req.cutMarks ?? true,
    borderless,
    ...(req.collage?.bgColor ? { bgColor: req.collage.bgColor } : {}),
    offsetXmm: 0,
    offsetYmm: 0,
    scalePercent: 100,
    cells,
  };
}

export function computeSheetLayout(
  req: RenderSheetOptions,
  selectedItems: JobItem[],
): SheetLayoutPlan {
  const plan = computeBaseSheetLayout(req, selectedItems);
  return applyPlanOffsets(plan, req.offsetXmm ?? 0, req.offsetYmm ?? 0, req.scalePercent ?? 100);
}

function computeBaseSheetLayout(
  req: RenderSheetOptions,
  selectedItems: JobItem[],
): SheetLayoutPlan {
  if (selectedItems.length === 0) {
    throw new HttpError(400, 'No items available for sheet imposition');
  }

  const preset = req.preset ?? 'doc-clean-a4';
  const pageLayout = req.pageLayout ?? 'auto';

  if (req.pack2UpPerSheet && selectedItems.length >= 2) {
    return buildTwoUpLandscapePlan(preset, req, selectedItems.slice(0, 2));
  }

  // 1. ID Card Front+Back on A4 or 4x6
  if (preset === 'id-fb-a4' || preset === 'id-fb-4x6') {
    const paper: PaperSize = req.paper ?? (preset === 'id-fb-4x6' ? '4x6' : 'A4');
    const spec = PAPER_SPECS[paper];
    const marginMm = req.marginMm ?? (paper === '4x6' ? 4 : 5);
    const { front, back: rawBack } = selectFrontBackItems(selectedItems);
    const back = pageLayout === 'single-side' ? undefined : rawBack;

    const warnings: string[] = [];
    if (pageLayout === 'side-by-side' && back) {
      const sideBySideGapMm = 8;
      const sideBySideTotalW = CR80_WIDTH_MM * 2 + sideBySideGapMm;
      if (paper !== '4x6' && spec.widthMm >= sideBySideTotalW + marginMm * 2) {
        const startX = Math.max(marginMm, (spec.widthMm - sideBySideTotalW) / 2);
        const yMm = (spec.heightMm - CR80_HEIGHT_MM) / 2;
        return {
          preset,
          paper,
          orientation: 'portrait',
          sheetWidthMm: spec.widthMm,
          sheetHeightMm: spec.heightMm,
          sheetWidthPx: spec.widthPx,
          sheetHeightPx: spec.heightPx,
          sheetWidthPt: spec.widthPt,
          sheetHeightPt: spec.heightPt,
          marginMm,
          bleedMm: 0,
          cutMarks: req.cutMarks ?? true,
          borderless: false,
          offsetXmm: 0,
          offsetYmm: 0,
          scalePercent: 100,
          cells: [
            makeCell(front, startX, yMm, CR80_WIDTH_MM, CR80_HEIGHT_MM, req.fitMode ?? 'fit', 0, 'Front'),
            makeCell(
              back,
              startX + CR80_WIDTH_MM + sideBySideGapMm,
              yMm,
              CR80_WIDTH_MM,
              CR80_HEIGHT_MM,
              req.fitMode ?? 'fit',
              0,
              'Back',
            ),
          ],
        };
      }
      warnings.push(
        `${paper} is too narrow for 1:1 side-by-side CR80 cards; using stacked portrait at exact 85.60×53.98 mm.`,
      );
    }

    const gapMm = paper === '4x6' ? 8 : 10;
    const cardCount = back ? 2 : 1;
    const totalH = cardCount * CR80_HEIGHT_MM + (cardCount - 1) * gapMm;
    const xMm = (spec.widthMm - CR80_WIDTH_MM) / 2;
    const startY = Math.max(marginMm, (spec.heightMm - totalH) / 2);

    const cells: PlacedCell[] = [
      makeCell(front, xMm, startY, CR80_WIDTH_MM, CR80_HEIGHT_MM, req.fitMode ?? 'fit', 0, 'Front'),
    ];
    if (back) {
      cells.push(
        makeCell(
          back,
          xMm,
          startY + CR80_HEIGHT_MM + gapMm,
          CR80_WIDTH_MM,
          CR80_HEIGHT_MM,
          req.fitMode ?? 'fit',
          0,
          'Back',
        ),
      );
    }

    return {
      preset,
      paper,
      orientation: 'portrait',
      sheetWidthMm: spec.widthMm,
      sheetHeightMm: spec.heightMm,
      sheetWidthPx: spec.widthPx,
      sheetHeightPx: spec.heightPx,
      sheetWidthPt: spec.widthPt,
      sheetHeightPt: spec.heightPt,
      marginMm,
      bleedMm: 0,
      cutMarks: req.cutMarks ?? true,
      borderless: false,
      offsetXmm: 0,
      offsetYmm: 0,
      scalePercent: 100,
      ...(warnings.length > 0 ? { warnings } : {}),
      cells,
    };
  }

  // 1b. Aadhaar + PAN Side-by-Side (or Up & Down) on A4
  if (preset === 'aadhaar-pan-a4') {
    const paper: PaperSize = req.paper ?? 'A4';
    const spec = PAPER_SPECS[paper];
    const marginMm = req.marginMm ?? 5;
    const colGapMm = 8;
    const rowGapMm = 8;
    const fitMode = req.fitMode ?? 'fit';
    const items = pageLayout === 'single-side' ? selectedItems.slice(0, 1) : selectedItems.slice(0, 4);

    const maxColW = (spec.widthMm - 2 * marginMm - colGapMm) / 2;
    const colW = Math.min(CR80_WIDTH_MM, maxColW);
    const leftX = spec.widthMm / 2 - colGapMm / 2 - colW;
    const rightX = spec.widthMm / 2 + colGapMm / 2;

    const getCellHeightMm = (item: JobItem, maxH: number) => {
      const iw = item.processedWidth ?? item.width ?? 856;
      const ih = item.processedHeight ?? item.height ?? 540;
      const naturalH = colW * (ih / Math.max(1, iw));
      return Math.max(1, Math.min(maxH, naturalH));
    };

    const cells: PlacedCell[] = [];
    if (items.length === 1) {
      const hMm = getCellHeightMm(items[0], spec.heightMm - 2 * marginMm);
      const xMm = (spec.widthMm - colW) / 2;
      const yMm = (spec.heightMm - hMm) / 2;
      cells.push(makeCell(items[0], xMm, yMm, colW, hMm, fitMode, 0, 'Card 1'));
    } else if (pageLayout === 'up-down') {
      const maxPerItemH =
        (spec.heightMm - 2 * marginMm - (items.length - 1) * rowGapMm) / items.length;
      const heights = items.map((it) => getCellHeightMm(it, maxPerItemH));
      const totalH =
        heights.reduce((acc, v) => acc + v, 0) + (items.length - 1) * rowGapMm;
      const xMm = (spec.widthMm - colW) / 2;
      let curY = Math.max(marginMm, (spec.heightMm - totalH) / 2);
      for (let i = 0; i < items.length; i++) {
        cells.push(makeCell(items[i], xMm, curY, colW, heights[i], fitMode, 0, `Card ${i + 1}`));
        curY += heights[i] + rowGapMm;
      }
    } else if (items.length === 2) {
      const maxH = spec.heightMm - 2 * marginMm;
      const h0 = getCellHeightMm(items[0], maxH);
      const h1 = getCellHeightMm(items[1], maxH);
      const startY = Math.max(marginMm, (spec.heightMm - Math.max(h0, h1)) / 2);
      cells.push(
        makeCell(items[0], leftX, startY, colW, h0, fitMode, 0, 'Left'),
        makeCell(items[1], rightX, startY, colW, h1, fitMode, 0, 'Right'),
      );
    } else {
      const maxRowH = (spec.heightMm - 2 * marginMm - rowGapMm) / 2;
      const h0 = getCellHeightMm(items[0], maxRowH);
      const h1 = getCellHeightMm(items[1], maxRowH);
      const h2 = getCellHeightMm(items[2], maxRowH);
      const h3 = items[3] ? getCellHeightMm(items[3], maxRowH) : 0;

      const row0H = Math.max(h0, h2);
      const row1H = Math.max(h1, h3);
      const totalH = row0H + rowGapMm + row1H;
      const startY = Math.max(marginMm, (spec.heightMm - totalH) / 2);
      const row2Y = startY + row0H + rowGapMm;

      // Row 1 (Fronts) share exact top Y = startY; Row 2 (Backs) share exact top Y = row2Y
      cells.push(
        makeCell(items[0], leftX, startY, colW, h0, fitMode, 0, 'Doc 1 Front'),
        makeCell(items[1], leftX, row2Y, colW, h1, fitMode, 0, 'Doc 1 Back'),
        makeCell(items[2], rightX, startY, colW, h2, fitMode, 0, 'Doc 2 Front'),
      );
      if (items[3]) {
        cells.push(makeCell(items[3], rightX, row2Y, colW, h3, fitMode, 0, 'Doc 2 Back'));
      }
    }

    return {
      preset,
      paper,
      orientation: 'portrait',
      sheetWidthMm: spec.widthMm,
      sheetHeightMm: spec.heightMm,
      sheetWidthPx: spec.widthPx,
      sheetHeightPx: spec.heightPx,
      sheetWidthPt: spec.widthPt,
      sheetHeightPt: spec.heightPt,
      marginMm,
      bleedMm: 0,
      cutMarks: req.cutMarks ?? true,
      borderless: false,
      offsetXmm: 0,
      offsetYmm: 0,
      scalePercent: 100,
      cells,
    };
  }

  // 2. Passport 8-up on 4x6 (35x45mm) or US 2x2in (auto-switch to 5x7 6-up or A4/Letter 8-up)
  if (preset === 'passport-8up-4x6' || preset === 'passport-bg-4x6') {
    const isUs2x2 = req.passportSize === '2x2in';
    const cellW = isUs2x2 ? 50.8 : 35.0;
    const cellH = isUs2x2 ? 50.8 : 45.0;
    const gutterMm = 1.5;

    let paper: PaperSize = req.paper ?? '4x6';
    if (isUs2x2 && paper === '4x6') {
      paper = '5x7';
    }

    const spec = PAPER_SPECS[paper];
    // Use landscape orientation for multi-up passport packing
    const sheetW = spec.heightMm;
    const sheetH = spec.widthMm;
    const sheetPxW = spec.heightPx;
    const sheetPxH = spec.widthPx;
    const sheetPtW = spec.heightPt;
    const sheetPtH = spec.widthPt;

    const cols = isUs2x2 && paper === '5x7' ? 3 : 4;
    const rows = 2;
    const gridW = cols * cellW + (cols - 1) * gutterMm;
    const gridH = rows * cellH + (rows - 1) * gutterMm;

    const startX = (sheetW - gridW) / 2;
    const startY = (sheetH - gridH) / 2;
    const primaryItem = selectedItems[0];

    const cells: PlacedCell[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = startX + c * (cellW + gutterMm);
        const cy = startY + r * (cellH + gutterMm);
        cells.push(makeCell(primaryItem, cx, cy, cellW, cellH, 'fill', 0));
      }
    }

    return {
      preset,
      paper,
      orientation: 'landscape',
      sheetWidthMm: sheetW,
      sheetHeightMm: sheetH,
      sheetWidthPx: sheetPxW,
      sheetHeightPx: sheetPxH,
      sheetWidthPt: sheetPtW,
      sheetHeightPt: sheetPtH,
      marginMm: Number(Math.min(startX, startY).toFixed(2)),
      bleedMm: 0,
      cutMarks: req.cutMarks ?? true,
      borderless: false,
      offsetXmm: 0,
      offsetYmm: 0,
      scalePercent: 100,
      cells,
    };
  }

  // 3. Photo 4x6 (auto-oriented to match photo's natural aspect)
  if (preset === 'photo-4x6') {
    const paper: PaperSize = req.paper ?? '4x6';
    const spec = PAPER_SPECS[paper];
    const borderless = req.borderless ?? false;
    const marginMm = borderless ? 0 : (req.marginMm ?? 3);
    const bleedMm = borderless ? (req.bleedMm ?? 2) : 0;
    const fitMode = req.fitMode ?? 'fit';
    const primaryItem = selectedItems[0];

    const imgW = primaryItem.processedWidth ?? primaryItem.width;
    const imgH = primaryItem.processedHeight ?? primaryItem.height;
    const isLandscape = imgW > imgH;
    const sheetW = isLandscape ? spec.heightMm : spec.widthMm;
    const sheetH = isLandscape ? spec.widthMm : spec.heightMm;
    const sheetPxW = isLandscape ? spec.heightPx : spec.widthPx;
    const sheetPxH = isLandscape ? spec.widthPx : spec.heightPx;
    const sheetPtW = isLandscape ? spec.heightPt : spec.widthPt;
    const sheetPtH = isLandscape ? spec.widthPt : spec.heightPt;

    const wMm = sheetW - 2 * marginMm;
    const hMm = sheetH - 2 * marginMm;

    return {
      preset,
      paper,
      orientation: isLandscape ? 'landscape' : 'portrait',
      sheetWidthMm: sheetW,
      sheetHeightMm: sheetH,
      sheetWidthPx: sheetPxW,
      sheetHeightPx: sheetPxH,
      sheetWidthPt: sheetPtW,
      sheetHeightPt: sheetPtH,
      marginMm,
      bleedMm,
      cutMarks: req.cutMarks ?? false,
      borderless,
      offsetXmm: 0,
      offsetYmm: 0,
      scalePercent: 100,
      cells: [makeCell(primaryItem, marginMm, marginMm, wMm, hMm, fitMode, bleedMm)],
    };
  }

  // 3b. Photo Collage & Polaroid / Strip Templates (all 7 templates at exact 300 DPI)
  if (preset === 'collage') {
    const paper: PaperSize = req.paper ?? '4x6';
    const spec = PAPER_SPECS[paper];
    const collageOpts = req.collage;
    const template: CollageTemplate = collageOpts?.template ?? '4-grid';
    const orientation: 'portrait' | 'landscape' = collageOpts?.orientation ?? 'portrait';
    const borderless = req.borderless ?? false;
    const marginMm = borderless ? 0 : (req.marginMm ?? (paper === '4x6' || paper === '5x7' ? 4 : 5));
    const gapMm = Math.max(0, Math.min(10, collageOpts?.gapMm ?? 3));
    const bgColor = collageOpts?.bgColor ?? '#FFFFFF';
    const fitMode = collageOpts?.fitMode ?? req.fitMode ?? 'fill';

    const isLandscape = orientation === 'landscape';
    const sheetW = isLandscape ? spec.heightMm : spec.widthMm;
    const sheetH = isLandscape ? spec.widthMm : spec.heightMm;
    const sheetPxW = isLandscape ? spec.heightPx : spec.widthPx;
    const sheetPxH = isLandscape ? spec.widthPx : spec.heightPx;
    const sheetPtW = isLandscape ? spec.heightPt : spec.widthPt;
    const sheetPtH = isLandscape ? spec.widthPt : spec.heightPt;

    const innerW = Math.max(10, sheetW - 2 * marginMm);
    const innerH = Math.max(10, sheetH - 2 * marginMm);
    const slots = computeCollageSlots(template, orientation, marginMm, marginMm, innerW, innerH, gapMm);

    // Fill sequentially 0..items.length-1 so users see their exact collage; trailing slots remain empty cleanly.
    const count = Math.min(slots.length, selectedItems.length);
    const cells: PlacedCell[] = [];
    for (let i = 0; i < count; i++) {
      const slot = slots[i];
      const cell = makeCell(selectedItems[i], slot.xMm, slot.yMm, slot.wMm, slot.hMm, fitMode, 0);
      if (slot.polaroidCard) {
        cell.polaroidCard = slot.polaroidCard;
      }
      cells.push(cell);
    }

    return {
      preset: 'collage',
      paper,
      orientation,
      sheetWidthMm: sheetW,
      sheetHeightMm: sheetH,
      sheetWidthPx: sheetPxW,
      sheetHeightPx: sheetPxH,
      sheetWidthPt: sheetPtW,
      sheetHeightPt: sheetPtH,
      marginMm,
      bleedMm: 0,
      cutMarks: req.cutMarks ?? false,
      borderless,
      bgColor,
      offsetXmm: 0,
      offsetYmm: 0,
      scalePercent: 100,
      cells,
    };
  }

  // 4. Doc Clean A4 / Doc Color A4 (Auto Single-Side vs Up & Down vs Side-by-Side)
  if (preset === 'doc-clean-a4' || preset === 'doc-color-a4') {
    const paper: PaperSize = req.paper ?? 'A4';
    const spec = PAPER_SPECS[paper];
    const borderless = req.borderless ?? false;
    const marginMm = borderless ? 0 : (req.marginMm ?? 5);
    const fitMode = req.fitMode ?? 'fit';
    const { front, back } = selectFrontBackItems(selectedItems);

    if (pageLayout === 'side-by-side') {
      const gapMm = 8;
      const side2 = back ?? front;
      const sheetW = spec.heightMm;
      const sheetH = spec.widthMm;
      const usableW = (sheetW - 2 * marginMm - gapMm) / 2;
      const usableH = sheetH - 2 * marginMm;

      return {
        preset,
        paper,
        orientation: 'landscape',
        sheetWidthMm: sheetW,
        sheetHeightMm: sheetH,
        sheetWidthPx: spec.heightPx,
        sheetHeightPx: spec.widthPx,
        sheetWidthPt: spec.heightPt,
        sheetHeightPt: spec.widthPt,
        marginMm,
        bleedMm: 0,
        cutMarks: req.cutMarks ?? true,
        borderless,
        offsetXmm: 0,
        offsetYmm: 0,
        scalePercent: 100,
        cells: [
          makeCell(front, marginMm, marginMm, usableW, usableH, 'fit', 0, 'Left'),
          makeCell(side2, marginMm + usableW + gapMm, marginMm, usableW, usableH, 'fit', 0, 'Right'),
        ],
      };
    }

    const useUpDown =
      pageLayout === 'up-down' ||
      pageLayout === 'both-sides' ||
      (pageLayout !== 'single-side' && selectedItems.length >= 2);

    if (useUpDown) {
      const gapMm = 8;
      const side2 = back ?? front;
      const usableW = spec.widthMm - 2 * marginMm;
      const usableH = (spec.heightMm - 2 * marginMm - gapMm) / 2;

      return {
        preset,
        paper,
        orientation: 'portrait',
        sheetWidthMm: spec.widthMm,
        sheetHeightMm: spec.heightMm,
        sheetWidthPx: spec.widthPx,
        sheetHeightPx: spec.heightPx,
        sheetWidthPt: spec.widthPt,
        sheetHeightPt: spec.heightPt,
        marginMm,
        bleedMm: 0,
        cutMarks: req.cutMarks ?? true,
        borderless,
        offsetXmm: 0,
        offsetYmm: 0,
        scalePercent: 100,
        cells: [
          makeCell(front, marginMm, marginMm, usableW, usableH, 'fit', 0, 'Front'),
          makeCell(
            side2,
            marginMm,
            marginMm + usableH + gapMm,
            usableW,
            usableH,
            'fit',
            0,
            'Back',
          ),
        ],
      };
    }

    const wMm = spec.widthMm - 2 * marginMm;
    const hMm = spec.heightMm - 2 * marginMm;

    return {
      preset,
      paper,
      orientation: 'portrait',
      sheetWidthMm: spec.widthMm,
      sheetHeightMm: spec.heightMm,
      sheetWidthPx: spec.widthPx,
      sheetHeightPx: spec.heightPx,
      sheetWidthPt: spec.widthPt,
      sheetHeightPt: spec.heightPt,
      marginMm,
      bleedMm: 0,
      cutMarks: req.cutMarks ?? false,
      borderless,
      offsetXmm: 0,
      offsetYmm: 0,
      scalePercent: 100,
      cells: [makeCell(front, marginMm, marginMm, wMm, hMm, fitMode, 0)],
    };
  }

  // 5. Custom N-up Grid
  const paper: PaperSize = req.paper ?? 'A4';
  const spec = PAPER_SPECS[paper];
  const copies = req.copies ?? 1;
  const borderless = req.borderless ?? false;
  const marginMm = borderless ? 0 : (req.marginMm ?? 5);
  const bleedMm =
    copies > 1 ? 0 : borderless ? (req.bleedMm ?? 2) : (req.bleedMm ?? 0);
  const fitMode = req.fitMode ?? 'fit';
  const cutMarks = req.cutMarks ?? copies > 1;
  const { cols, rows } = resolveGridDimensions(copies);
  const gutterMm = copies > 1 ? 2 : 0;

  const usableW = spec.widthMm - 2 * marginMm - (cols - 1) * gutterMm;
  const usableH = spec.heightMm - 2 * marginMm - (rows - 1) * gutterMm;
  const defaultCellW = usableW / cols;
  const defaultCellH = usableH / rows;

  const cellW = req.targetWidthMm ? Math.min(defaultCellW, req.targetWidthMm) : defaultCellW;
  const cellH = req.targetHeightMm ? Math.min(defaultCellH, req.targetHeightMm) : defaultCellH;
  const totalGridW = cols * cellW + (cols - 1) * gutterMm;
  const totalGridH = rows * cellH + (rows - 1) * gutterMm;
  const startX = (spec.widthMm - totalGridW) / 2;
  const startY = (spec.heightMm - totalGridH) / 2;

  const cells: PlacedCell[] = [];
  for (let i = 0; i < copies; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const item = selectedItems[i % selectedItems.length];
    const cx = startX + c * (cellW + gutterMm);
    const cy = startY + r * (cellH + gutterMm);
    cells.push(makeCell(item, cx, cy, cellW, cellH, fitMode, bleedMm));
  }

  return {
    preset: 'custom',
    paper,
    orientation: 'portrait',
    sheetWidthMm: spec.widthMm,
    sheetHeightMm: spec.heightMm,
    sheetWidthPx: spec.widthPx,
    sheetHeightPx: spec.heightPx,
    sheetWidthPt: spec.widthPt,
    sheetHeightPt: spec.heightPt,
    marginMm,
    bleedMm,
    cutMarks,
    borderless,
    offsetXmm: 0,
    offsetYmm: 0,
    scalePercent: 100,
    cells,
  };
}

async function prepareCellRaster(
  cell: PlacedCell,
  bgColor = '#FFFFFF',
  outputFormat: 'png' | 'jpeg' = 'png',
): Promise<Buffer> {
  const srcPath = cell.item.processedPath ?? cell.item.originalPath;
  const srcBuf = await fs.readFile(srcPath);
  const bleedPx = mmToPx(cell.bleedMm);
  const targetW = Math.max(1, cell.wPx + bleedPx * 2);
  const targetH = Math.max(1, cell.hPx + bleedPx * 2);
  const flattenBg = cell.polaroidCard ? '#FFFFFF' : bgColor;

  const pipeline = sharp(srcBuf)
    .rotate()
    .toColorspace('srgb')
    .flatten({ background: flattenBg })
    .resize(targetW, targetH, {
      fit: cell.fitMode === 'fill' ? 'cover' : 'contain',
      background: flattenBg,
    });

  if (outputFormat === 'jpeg') {
    return pipeline.jpeg({ quality: 92 }).toBuffer();
  }
  return pipeline.png().toBuffer();
}

export function buildCutMarksSvg(plan: SheetLayoutPlan): string {
  const tickPx = mmToPx(3);
  const offsetPx = mmToPx(0.8);
  const lines: string[] = [];

  for (const c of plan.cells) {
    const fitted = c.polaroidCard ?? getFittedContentBoundsMm(c);
    const x1 = mmToPx(fitted.xMm);
    const y1 = mmToPx(fitted.yMm);
    const fwPx = mmToPx(fitted.wMm);
    const fhPx = mmToPx(fitted.hMm);
    const x2 = x1 + fwPx;
    const y2 = y1 + fhPx;

    // Subtle cell guide border in preview + crisp corner cut ticks tightly around actual fitted image
    lines.push(
      `<rect x="${x1}" y="${y1}" width="${fwPx}" height="${fhPx}" fill="none" stroke="#94a3b8" stroke-width="1" stroke-dasharray="6,6" />`,
    );

    // Top-left
    lines.push(
      `<line x1="${x1 - offsetPx - tickPx}" y1="${y1}" x2="${x1 - offsetPx}" y2="${y1}" stroke="#475569" stroke-width="2" />`,
      `<line x1="${x1}" y1="${y1 - offsetPx - tickPx}" x2="${x1}" y2="${y1 - offsetPx}" stroke="#475569" stroke-width="2" />`,
    );
    // Top-right
    lines.push(
      `<line x1="${x2 + offsetPx}" y1="${y1}" x2="${x2 + offsetPx + tickPx}" y2="${y1}" stroke="#475569" stroke-width="2" />`,
      `<line x1="${x2}" y1="${y1 - offsetPx - tickPx}" x2="${x2}" y2="${y1 - offsetPx}" stroke="#475569" stroke-width="2" />`,
    );
    // Bottom-left
    lines.push(
      `<line x1="${x1 - offsetPx - tickPx}" y1="${y2}" x2="${x1 - offsetPx}" y2="${y2}" stroke="#475569" stroke-width="2" />`,
      `<line x1="${x1}" y1="${y2 + offsetPx}" x2="${x1}" y2="${y2 + offsetPx + tickPx}" stroke="#475569" stroke-width="2" />`,
    );
    // Bottom-right
    lines.push(
      `<line x1="${x2 + offsetPx}" y1="${y2}" x2="${x2 + offsetPx + tickPx}" y2="${y2}" stroke="#475569" stroke-width="2" />`,
      `<line x1="${x2}" y1="${y2 + offsetPx}" x2="${x2}" y2="${y2 + offsetPx + tickPx}" stroke="#475569" stroke-width="2" />`,
    );
  }

  // Safe margin border indicator for preview-png
  if (plan.marginMm > 0) {
    const mPx = mmToPx(plan.marginMm);
    lines.push(
      `<rect x="${mPx}" y="${mPx}" width="${plan.sheetWidthPx - 2 * mPx}" height="${
        plan.sheetHeightPx - 2 * mPx
      }" fill="none" stroke="#cbd5e1" stroke-width="2" stroke-dasharray="10,10" />`,
    );
  }

  // Center fold/cut line for 2-up same-page doc layout
  if (
    (plan.preset === 'doc-clean-a4' || plan.preset === 'doc-color-a4') &&
    plan.cells.length === 2
  ) {
    const mPx = mmToPx(plan.marginMm);
    if (plan.orientation === 'landscape') {
      const midX = Math.round(plan.sheetWidthPx / 2 + mmToPx(plan.offsetXmm));
      lines.push(
        `<line x1="${midX}" y1="${mPx}" x2="${midX}" y2="${plan.sheetHeightPx - mPx}" stroke="#94a3b8" stroke-width="2" stroke-dasharray="14,10" />`,
      );
    } else {
      const midY = Math.round(plan.sheetHeightPx / 2 + mmToPx(plan.offsetYmm));
      lines.push(
        `<line x1="${mPx}" y1="${midY}" x2="${plan.sheetWidthPx - mPx}" y2="${midY}" stroke="#94a3b8" stroke-width="2" stroke-dasharray="14,10" />`,
      );
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${plan.sheetWidthPx}" height="${plan.sheetHeightPx}">${lines.join(
    '',
  )}</svg>`;
}

async function appendPlanPageToPdf(
  pdfDoc: PDFDocument,
  plan: SheetLayoutPlan,
  getCellBuffer: (cell: PlacedCell, format: 'png' | 'jpeg') => Promise<Buffer>,
  embeddedCache: Map<string, Awaited<ReturnType<typeof pdfDoc.embedPng>>>,
  dropCacheAfterEmbed?: (key: string) => void,
): Promise<void> {
  const page = pdfDoc.addPage([plan.sheetWidthPt, plan.sheetHeightPt]);

  if (isNonWhiteBg(plan.bgColor)) {
    const bg = hexToRgb255(plan.bgColor);
    page.drawRectangle({
      x: 0,
      y: 0,
      width: plan.sheetWidthPt,
      height: plan.sheetHeightPt,
      color: rgb(bg.r / 255, bg.g / 255, bg.b / 255),
    });
  }

  for (const cell of plan.cells) {
    if (cell.polaroidCard) {
      const pc = cell.polaroidCard;
      const pcX = mmToPt(pc.xMm);
      const pcW = mmToPt(pc.wMm);
      const pcH = mmToPt(pc.hMm);
      const pcY = plan.sheetHeightPt - mmToPt(pc.yMm) - pcH;
      page.drawRectangle({
        x: pcX,
        y: pcY,
        width: pcW,
        height: pcH,
        color: rgb(1, 1, 1),
        borderColor: rgb(0.8, 0.84, 0.89),
        borderWidth: 0.6,
      });
    }

    const bgKey = cell.polaroidCard ? '#FFFFFF' : (plan.bgColor ?? '#FFFFFF');
    const key = `${cell.item.itemId}:${cell.wPx}x${cell.hPx}:${cell.fitMode}:${cell.bleedMm}:${bgKey}:jpeg`;
    let embedded = embeddedCache.get(key);
    if (!embedded) {
      const imgBuf = await getCellBuffer(cell, 'jpeg');
      const isJpeg = imgBuf.length >= 2 && imgBuf[0] === 0xff && imgBuf[1] === 0xd8;
      embedded = isJpeg ? await pdfDoc.embedJpg(imgBuf) : await pdfDoc.embedPng(imgBuf);
      embeddedCache.set(key, embedded);
      dropCacheAfterEmbed?.(key);
    }

    const bleedPt = mmToPt(cell.bleedMm);
    const pdfY = plan.sheetHeightPt - cell.yPt - cell.hPt - bleedPt;
    page.drawImage(embedded, {
      x: cell.xPt - bleedPt,
      y: pdfY,
      width: cell.wPt + bleedPt * 2,
      height: cell.hPt + bleedPt * 2,
    });
  }

  // 0.25 pt vector corner cut marks in PDF
  if (plan.cutMarks) {
    const tick = mmToPt(3.5);
    const gap = mmToPt(0.8);
    const markColor = rgb(0.35, 0.38, 0.44);
    const thickness = 0.25;

    for (const cell of plan.cells) {
      const fitted = cell.polaroidCard ?? getFittedContentBoundsMm(cell);
      const x1 = mmToPt(fitted.xMm);
      const x2 = mmToPt(fitted.xMm + fitted.wMm);
      const yTop = plan.sheetHeightPt - mmToPt(fitted.yMm);
      const yBot = yTop - mmToPt(fitted.hMm);

      const drawSeg = (sx: number, sy: number, ex: number, ey: number) => {
        page.drawLine({
          start: { x: sx, y: sy },
          end: { x: ex, y: ey },
          thickness,
          color: markColor,
        });
      };

      // Top-left
      drawSeg(x1 - gap - tick, yTop, x1 - gap, yTop);
      drawSeg(x1, yTop + gap, x1, yTop + gap + tick);
      // Top-right
      drawSeg(x2 + gap, yTop, x2 + gap + tick, yTop);
      drawSeg(x2, yTop + gap, x2, yTop + gap + tick);
      // Bottom-left
      drawSeg(x1 - gap - tick, yBot, x1 - gap, yBot);
      drawSeg(x1, yBot - gap, x1, yBot - gap - tick);
      // Bottom-right
      drawSeg(x2 + gap, yBot, x2 + gap + tick, yBot);
      drawSeg(x2, yBot - gap, x2, yBot - gap - tick);
    }

    // Subtle center fold/cut line for 2-up same-page doc layout
    if (plan.orientation === 'portrait' && plan.cells.length === 2 &&
        (plan.preset === 'doc-clean-a4' || plan.preset === 'doc-color-a4')) {
      const marginPt = mmToPt(plan.marginMm);
      const midY = plan.sheetHeightPt / 2 - mmToPt(plan.offsetYmm);
      page.drawLine({
        start: { x: marginPt, y: midY },
        end: { x: plan.sheetWidthPt - marginPt, y: midY },
        thickness: 0.25,
        dashArray: [4, 4],
        color: markColor,
      });
    } else if (
      plan.orientation === 'landscape' &&
      plan.cells.length === 2 &&
      plan.preset !== 'collage'
    ) {
      const marginPt = mmToPt(plan.marginMm);
      const midX = plan.sheetWidthPt / 2 + mmToPt(plan.offsetXmm);
      page.drawLine({
        start: { x: midX, y: marginPt },
        end: { x: midX, y: plan.sheetHeightPt - marginPt },
        thickness: 0.25,
        dashArray: [4, 4],
        color: markColor,
      });
    }
  }
}

export async function renderSheetOutput(
  job: JobRecord,
  req: RenderSheetOptions,
): Promise<{
  buffer: Buffer;
  contentType: string;
  filename: string;
  plan: SheetLayoutPlan;
  pageCount: number;
}> {
  const selectedItems =
    req.itemIds && req.itemIds.length > 0
      ? req.itemIds
          .map((id) => job.items.find((i) => i.itemId === id))
          .filter((i): i is JobItem => Boolean(i))
      : job.items;

  if (selectedItems.length === 0) {
    throw new HttpError(400, 'No items in job to impose onto print sheet');
  }

  const plan = computeSheetLayout(req, selectedItems);

  // Deduplicate cell raster generation by (itemId + dimensions + fitMode + bleed + bg + format)
  const rasterCache = new Map<string, Buffer>();
  const getCellBuffer = async (cell: PlacedCell, outputFormat: 'png' | 'jpeg' = 'png') => {
    const bgKey = cell.polaroidCard ? '#FFFFFF' : (plan.bgColor ?? '#FFFFFF');
    const key = `${cell.item.itemId}:${cell.wPx}x${cell.hPx}:${cell.fitMode}:${cell.bleedMm}:${bgKey}:${outputFormat}`;
    const existing = rasterCache.get(key);
    if (existing) return existing;
    const buf = await prepareCellRaster(cell, bgKey, outputFormat);
    rasterCache.set(key, buf);
    return buf;
  };
  const dropCachedRaster = (key: string) => {
    rasterCache.delete(key);
  };

  if (req.format === 'batch-pdf') {
    const pdfDoc = await PDFDocument.create();
    const embeddedCache = new Map<string, Awaited<ReturnType<typeof pdfDoc.embedPng>>>();
    const offsetX = req.offsetXmm ?? 0;
    const offsetY = req.offsetYmm ?? 0;
    const scalePercent = req.scalePercent ?? 100;
    const preset = req.preset ?? 'doc-clean-a4';
    const pagePlans: SheetLayoutPlan[] = [];

    if (req.pack2UpPerSheet) {
      for (let i = 0; i < selectedItems.length; i += 2) {
        const pair = selectedItems.slice(i, i + 2);
        const pagePlan = applyPlanOffsets(
          buildTwoUpLandscapePlan(preset, req, pair),
          offsetX,
          offsetY,
          scalePercent,
        );
        pagePlans.push(pagePlan);
        await appendPlanPageToPdf(pdfDoc, pagePlan, getCellBuffer, embeddedCache, dropCachedRaster);
        rasterCache.clear();
      }
    } else if (preset === 'collage') {
      const slotCapacity = getCollageSlotCapacity(req.collage?.template ?? '4-grid');
      for (let i = 0; i < selectedItems.length; i += slotCapacity) {
        const chunk = selectedItems.slice(i, i + slotCapacity);
        const pagePlan = computeSheetLayout(req, chunk);
        pagePlans.push(pagePlan);
        await appendPlanPageToPdf(pdfDoc, pagePlan, getCellBuffer, embeddedCache, dropCachedRaster);
        rasterCache.clear();
      }
    } else {
      for (const item of selectedItems) {
        const pagePlan = computeSheetLayout(req, [item]);
        pagePlans.push(pagePlan);
        await appendPlanPageToPdf(pdfDoc, pagePlan, getCellBuffer, embeddedCache, dropCachedRaster);
        rasterCache.clear();
      }
    }

    const pdfBytes = await pdfDoc.save();
    return {
      buffer: Buffer.from(pdfBytes),
      contentType: 'application/pdf',
      filename: `docprint_batch_${plan.paper}_${pagePlans.length}pages.pdf`,
      plan: pagePlans[0] ?? plan,
      pageCount: pagePlans.length,
    };
  }

  if (req.format === 'pdf') {
    const pdfDoc = await PDFDocument.create();
    const embeddedCache = new Map<string, Awaited<ReturnType<typeof pdfDoc.embedPng>>>();
    await appendPlanPageToPdf(pdfDoc, plan, getCellBuffer, embeddedCache, dropCachedRaster);
    rasterCache.clear();

    const pdfBytes = await pdfDoc.save();
    return {
      buffer: Buffer.from(pdfBytes),
      contentType: 'application/pdf',
      filename: `docprint_${plan.preset}_${plan.paper}.pdf`,
      plan,
      pageCount: 1,
    };
  }

  // Raster path for 'jpeg' (exact 300 DPI JFIF) or 'preview-png'
  const composites: sharp.OverlayOptions[] = [];

  // Draw crisp Polaroid card frames beneath photo cutouts
  const polaroidRects = plan.cells
    .filter((c) => Boolean(c.polaroidCard))
    .map((c) => {
      const pc = c.polaroidCard!;
      return `<rect x="${mmToPx(pc.xMm)}" y="${mmToPx(pc.yMm)}" width="${mmToPx(pc.wMm)}" height="${mmToPx(pc.hMm)}" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="2" />`;
    });
  if (polaroidRects.length > 0) {
    const framesSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${plan.sheetWidthPx}" height="${plan.sheetHeightPx}">${polaroidRects.join('')}</svg>`;
    composites.push({ input: Buffer.from(framesSvg), left: 0, top: 0 });
  }

  for (const cell of plan.cells) {
    const buf = await getCellBuffer(cell);
    const bleedPx = mmToPx(cell.bleedMm);
    const left = Math.max(0, cell.xPx - bleedPx);
    const top = Math.max(0, cell.yPx - bleedPx);

    // Clip cell buffer if bleed or calibration offset extends beyond canvas bounds
    let finalBuf = buf;
    const rawLeft = cell.xPx - bleedPx;
    const rawTop = cell.yPx - bleedPx;
    const cellFullW = cell.wPx + bleedPx * 2;
    const cellFullH = cell.hPx + bleedPx * 2;
    if (
      rawLeft < 0 ||
      rawTop < 0 ||
      rawLeft + cellFullW > plan.sheetWidthPx ||
      rawTop + cellFullH > plan.sheetHeightPx
    ) {
      const extractLeft = Math.max(0, -rawLeft);
      const extractTop = Math.max(0, -rawTop);
      const maxW = Math.min(cellFullW - extractLeft, plan.sheetWidthPx - left);
      const maxH = Math.min(cellFullH - extractTop, plan.sheetHeightPx - top);
      if (maxW <= 0 || maxH <= 0) continue;
      finalBuf = await sharp(buf)
        .extract({ left: extractLeft, top: extractTop, width: maxW, height: maxH })
        .png()
        .toBuffer();
    }

    composites.push({ input: finalBuf, left, top });
  }

  if (req.format === 'preview-png') {
    const svg = buildCutMarksSvg(plan);
    composites.push({ input: Buffer.from(svg), left: 0, top: 0 });
  } else if (plan.cutMarks) {
    // For JPEG print export, omit dashed safe-margin rectangle and keep clean corner ticks only
    const tickPx = mmToPx(3.5);
    const offsetPx = mmToPx(0.8);
    const ticks: string[] = [];
    for (const c of plan.cells) {
      const fitted = c.polaroidCard ?? getFittedContentBoundsMm(c);
      const x1 = mmToPx(fitted.xMm);
      const y1 = mmToPx(fitted.yMm);
      const x2 = mmToPx(fitted.xMm + fitted.wMm);
      const y2 = mmToPx(fitted.yMm + fitted.hMm);
      ticks.push(
        `<line x1="${x1 - offsetPx - tickPx}" y1="${y1}" x2="${x1 - offsetPx}" y2="${y1}" stroke="#64748b" stroke-width="1" />`,
        `<line x1="${x1}" y1="${y1 - offsetPx - tickPx}" x2="${x1}" y2="${y1 - offsetPx}" stroke="#64748b" stroke-width="1" />`,
        `<line x1="${x2 + offsetPx}" y1="${y1}" x2="${x2 + offsetPx + tickPx}" y2="${y1}" stroke="#64748b" stroke-width="1" />`,
        `<line x1="${x2}" y1="${y1 - offsetPx - tickPx}" x2="${x2}" y2="${y1 - offsetPx}" stroke="#64748b" stroke-width="1" />`,
        `<line x1="${x1 - offsetPx - tickPx}" y1="${y2}" x2="${x1 - offsetPx}" y2="${y2}" stroke="#64748b" stroke-width="1" />`,
        `<line x1="${x1}" y1="${y2 + offsetPx}" x2="${x1}" y2="${y2 + offsetPx + tickPx}" stroke="#64748b" stroke-width="1" />`,
        `<line x1="${x2 + offsetPx}" y1="${y2}" x2="${x2 + offsetPx + tickPx}" y2="${y2}" stroke="#64748b" stroke-width="1" />`,
        `<line x1="${x2}" y1="${y2 + offsetPx}" x2="${x2}" y2="${y2 + offsetPx + tickPx}" stroke="#64748b" stroke-width="1" />`,
      );
    }
    const jpegTicksSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${plan.sheetWidthPx}" height="${plan.sheetHeightPx}">${ticks.join(
      '',
    )}</svg>`;
    composites.push({ input: Buffer.from(jpegTicksSvg), left: 0, top: 0 });
  }

  const bgRgb = hexToRgb255(plan.bgColor);
  const canvas = sharp({
    create: {
      width: plan.sheetWidthPx,
      height: plan.sheetHeightPx,
      channels: 3,
      background: bgRgb,
    },
  }).composite(composites);

  if (req.format === 'preview-png') {
    const compositedBuf = await canvas.png().toBuffer();
    const pngBuffer = await sharp(compositedBuf)
      .resize({ width: 1500, height: 1500, fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer();
    return {
      buffer: pngBuffer,
      contentType: 'image/png',
      filename: `preview_${plan.preset}_${plan.paper}.png`,
      plan,
      pageCount: 1,
    };
  }

  const jpegBuffer = await canvas
    .jpeg({ quality: 95 })
    .withMetadata({ density: PRINT_DPI })
    .toBuffer();

  return {
    buffer: jpegBuffer,
    contentType: 'image/jpeg',
    filename: `docprint_${plan.preset}_${plan.paper}_300dpi.jpg`,
    plan,
    pageCount: 1,
  };
}

/**
 * Generates an exact 1:1 Printer Calibration Test Sheet PDF (A4 or Letter)
 * with a 100mm millimeter ruler, CR80 85.60x53.98mm box, and passport boxes.
 */
export async function generateCalibrationSheetPdf(paper: 'A4' | 'Letter' = 'A4'): Promise<Buffer> {
  const spec = PAPER_SPECS[paper];
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([spec.widthPt, spec.heightPt]);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const ink = rgb(0.06, 0.09, 0.16);
  const muted = rgb(0.28, 0.33, 0.41);
  const blue = rgb(0.15, 0.39, 0.92);

  // 5 mm safe margin box
  const m5 = mmToPt(5);
  page.drawRectangle({
    x: m5,
    y: m5,
    width: spec.widthPt - 2 * m5,
    height: spec.heightPt - 2 * m5,
    borderColor: rgb(0.75, 0.8, 0.86),
    borderWidth: 0.5,
  });

  // Title
  page.drawText(`DocPrint Studio — 1:1 Scale Calibration Sheet (${paper})`, {
    x: mmToPt(18),
    y: spec.heightPt - mmToPt(22),
    size: 16,
    font: boldFont,
    color: ink,
  });
  page.drawText('Print at 100% / Actual Size (disable "Fit to Printable Area"). Measure boxes with a physical ruler.', {
    x: mmToPt(18),
    y: spec.heightPt - mmToPt(29),
    size: 9.5,
    font,
    color: muted,
  });

  // 100 mm horizontal ruler
  const rulerX = mmToPt(20);
  const rulerY = spec.heightPt - mmToPt(55);
  const rulerLenPt = mmToPt(100);
  page.drawLine({
    start: { x: rulerX, y: rulerY },
    end: { x: rulerX + rulerLenPt, y: rulerY },
    thickness: 0.75,
    color: ink,
  });
  for (let mm = 0; mm <= 100; mm++) {
    const x = rulerX + mmToPt(mm);
    const tickH = mm % 10 === 0 ? mmToPt(5) : mm % 5 === 0 ? mmToPt(3.2) : mmToPt(1.8);
    page.drawLine({
      start: { x, y: rulerY },
      end: { x, y: rulerY + tickH },
      thickness: mm % 10 === 0 ? 0.6 : 0.3,
      color: ink,
    });
    if (mm % 10 === 0) {
      page.drawText(`${mm}`, {
        x: x - 3,
        y: rulerY + tickH + 3,
        size: 7,
        font,
        color: muted,
      });
    }
  }
  page.drawText('100.0 mm Reference Ruler', {
    x: rulerX,
    y: rulerY - 12,
    size: 9,
    font: boldFont,
    color: blue,
  });

  // CR80 Test Box (85.60 x 53.98 mm)
  const cr80X = mmToPt(20);
  const cr80W = mmToPt(CR80_WIDTH_MM);
  const cr80H = mmToPt(CR80_HEIGHT_MM);
  const cr80Y = spec.heightPt - mmToPt(78) - cr80H;
  page.drawRectangle({
    x: cr80X,
    y: cr80Y,
    width: cr80W,
    height: cr80H,
    borderColor: blue,
    borderWidth: 0.75,
  });
  page.drawText('CR80 ID-1 Exact Box: 85.60 x 53.98 mm', {
    x: cr80X + 8,
    y: cr80Y + cr80H / 2 + 2,
    size: 10,
    font: boldFont,
    color: ink,
  });
  page.drawText('(3.370 x 2.125 in)', {
    x: cr80X + 8,
    y: cr80Y + cr80H / 2 - 12,
    size: 8.5,
    font,
    color: muted,
  });

  // Passport 35 x 45 mm box
  const p35X = mmToPt(20);
  const p35W = mmToPt(35);
  const p35H = mmToPt(45);
  const p35Y = cr80Y - mmToPt(18) - p35H;
  page.drawRectangle({
    x: p35X,
    y: p35Y,
    width: p35W,
    height: p35H,
    borderColor: ink,
    borderWidth: 0.5,
  });
  page.drawText('35 x 45 mm', {
    x: p35X + 6,
    y: p35Y + p35H / 2,
    size: 9,
    font: boldFont,
    color: ink,
  });

  // US 2 x 2 in (50.8 x 50.8 mm) box
  const p2X = mmToPt(70);
  const p2W = mmToPt(50.8);
  const p2H = mmToPt(50.8);
  const p2Y = cr80Y - mmToPt(18) - p2H;
  page.drawRectangle({
    x: p2X,
    y: p2Y,
    width: p2W,
    height: p2H,
    borderColor: ink,
    borderWidth: 0.5,
  });
  page.drawText('2 x 2 in (50.8 x 50.8 mm)', {
    x: p2X + 8,
    y: p2Y + p2H / 2,
    size: 9,
    font: boldFont,
    color: ink,
  });

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

const RECEIPT_PRESET_DETAILS = (
  preset: PresetId,
  pricing: ShopPricing,
): { label: string; unitPrice: number } => {
  switch (preset) {
    case 'doc-clean-a4':
      return { label: 'Document Clean A4', unitPrice: pricing.docClean };
    case 'doc-color-a4':
      return { label: 'Document Color A4', unitPrice: pricing.docColor };
    case 'id-fb-a4':
      return { label: 'ID Card F+B (A4)', unitPrice: pricing.idCard };
    case 'id-fb-4x6':
      return { label: 'ID Card F+B (4x6)', unitPrice: pricing.idCard };
    case 'aadhaar-pan-a4':
      return { label: 'Aadhaar + PAN (A4)', unitPrice: pricing.aadhaarPan };
    case 'passport-8up-4x6':
      return { label: 'Passport 8-Up (4x6)', unitPrice: pricing.passport8up };
    case 'passport-bg-4x6':
      return { label: 'Passport Studio (4x6)', unitPrice: pricing.passport8up };
    case 'photo-4x6':
      return { label: 'Photo 4x6 Print', unitPrice: pricing.photo4x6 };
    case 'collage':
      return { label: 'Photo Collage Sheet', unitPrice: pricing.collage };
    case 'custom':
    default:
      return { label: 'Custom Print Sheet', unitPrice: pricing.docColor };
  }
};

function mapCurrencyToIso4217(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (/^[A-Za-z]{3}$/.test(trimmed)) return trimmed.toUpperCase();
  const upper = trimmed.toUpperCase();
  if (trimmed === '₹' || upper === 'RS' || upper === 'RS.' || upper === 'INR') return 'INR';
  if (trimmed === '$' || upper === 'US$' || upper === 'USD') return 'USD';
  if (trimmed === '€' || upper === 'EUR') return 'EUR';
  if (trimmed === '£' || upper === 'GBP') return 'GBP';
  if (trimmed === '¥' || upper === 'JPY') return 'JPY';
  if (upper === 'AED' || upper === 'DH' || upper === 'DHS') return 'AED';
  if (upper === 'SAR') return 'SAR';
  if (upper === 'SGD' || upper === 'S$') return 'SGD';
  if (upper === 'AUD' || upper === 'A$') return 'AUD';
  if (upper === 'CAD' || upper === 'C$') return 'CAD';
  if (trimmed === '৳' || upper === 'BDT') return 'BDT';
  if (upper === 'NPR' || upper === 'NRS') return 'NPR';
  if (upper === 'PKR') return 'PKR';
  if (upper === 'LKR') return 'LKR';
  return 'INR';
}

function wrapReceiptText(
  text: string,
  f: Awaited<ReturnType<PDFDocument['embedFont']>>,
  size: number,
  maxWidth: number,
  maxLines = 3,
): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (f.widthOfTextAtSize(trimmed, size) <= maxWidth) return [trimmed];

  const lines: string[] = [];
  const words = trimmed.split(/\s+/);
  let current = '';

  const pushWrappedToken = (token: string) => {
    let remaining = token;
    while (remaining.length > 0) {
      if (lines.length >= maxLines - 1) {
        let truncated = remaining;
        while (truncated.length > 1 && f.widthOfTextAtSize(`${truncated}...`, size) > maxWidth) {
          truncated = truncated.slice(0, -1);
        }
        lines.push(`${truncated}...`);
        return false;
      }
      let take = remaining.length;
      while (take > 1 && f.widthOfTextAtSize(remaining.slice(0, take), size) > maxWidth) {
        take--;
      }
      lines.push(remaining.slice(0, take));
      remaining = remaining.slice(take);
    }
    return true;
  };

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (f.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = '';
      if (lines.length >= maxLines) {
        let last = lines[maxLines - 1];
        while (last.length > 1 && f.widthOfTextAtSize(`${last}...`, size) > maxWidth) {
          last = last.slice(0, -1);
        }
        lines[maxLines - 1] = `${last}...`;
        return lines;
      }
    }
    if (f.widthOfTextAtSize(word, size) <= maxWidth) {
      current = word;
    } else {
      const ok = pushWrappedToken(word);
      if (!ok) return lines;
    }
  }
  if (current) {
    if (lines.length >= maxLines) {
      let last = lines[maxLines - 1];
      while (last.length > 1 && f.widthOfTextAtSize(`${last}...`, size) > maxWidth) {
        last = last.slice(0, -1);
      }
      lines[maxLines - 1] = `${last}...`;
    } else {
      lines.push(current);
    }
  }
  return lines;
}

/**
 * Generates an exact 58mm or 80mm thermal shop receipt PDF (pure ASCII / WinAnsi safe).
 */
export async function generateThermalReceiptPdf(opts: {
  jobId: string;
  widthMm: 58 | 80;
  preset: PresetId;
  copies: number;
  pricing: ShopPricing;
  settings?: Partial<ShopSettings>;
}): Promise<Buffer> {
  const widthMm = opts.widthMm === 58 ? 58 : 80;
  const upiId = (opts.settings?.upiId || '').trim();
  const widthPt = mmToPt(widthMm);
  const marginX = mmToPt(widthMm === 58 ? 4 : 5);
  const usableW = widthPt - marginX * 2;

  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const titleSize = widthMm === 58 ? 11 : 12.5;
  const bodySize = widthMm === 58 ? 7.5 : 8.5;
  const subtitleSize = bodySize - 1;
  const upiSize = Math.max(6, bodySize - 1.5);

  const shopName = sanitizePdfText(opts.settings?.shopName || 'DocPrint Studio', 'DocPrint Studio');
  const subtitle = sanitizePdfText(
    opts.settings?.receiptSubtitle || 'PRINT & DOCUMENT COUNTER',
    'PRINT & DOCUMENT COUNTER',
  );
  const footer = sanitizePdfText(
    opts.settings?.receiptFooter || 'Customer files auto-wiped',
    'Customer files auto-wiped',
  );

  const shopNameLines = wrapReceiptText(shopName, bold, titleSize, usableW, 3);
  const subtitleLines = wrapReceiptText(subtitle, font, subtitleSize, usableW, 2);
  const upiLines = upiId ? wrapReceiptText(upiId, font, upiSize, usableW, 2) : [];
  const footerLines = wrapReceiptText(footer, font, bodySize, usableW, 3);
  const extraLines =
    Math.max(0, shopNameLines.length - 1) +
    Math.max(0, subtitleLines.length - 1) +
    Math.max(0, upiLines.length - 1) +
    Math.max(0, footerLines.length - 1);

  const baseHeightMm = upiId ? 148 : 110;
  const heightMm = baseHeightMm + extraLines * 5;
  const heightPt = mmToPt(heightMm);
  const page = pdfDoc.addPage([widthPt, heightPt]);

  const ink = rgb(0.08, 0.1, 0.14);
  const muted = rgb(0.38, 0.43, 0.5);

  const rawCurrency = (opts.pricing.currency || 'Rs.').trim();
  const currency = /[^\x20-\x7E]/.test(rawCurrency) ? 'Rs.' : rawCurrency;
  const currencyCode = mapCurrencyToIso4217(rawCurrency);

  const { label, unitPrice } = RECEIPT_PRESET_DETAILS(opts.preset, opts.pricing);
  const copies = Math.max(1, Math.min(50, Math.round(opts.copies)));
  const total = unitPrice * copies;

  let curY = heightPt - mmToPt(8);

  const drawCentered = (text: string, size: number, f = bold, color = ink, maxLines = 3) => {
    const lines = wrapReceiptText(text, f, size, usableW, maxLines);
    for (const line of lines) {
      const tw = f.widthOfTextAtSize(line, size);
      page.drawText(line, {
        x: Math.max(marginX, (widthPt - tw) / 2),
        y: curY,
        size,
        font: f,
        color,
      });
      curY -= size + 5;
    }
  };

  const drawRow = (left: string, right: string, size = 8.5, f = font, color = ink) => {
    const rw = right ? f.widthOfTextAtSize(right, size) : 0;
    const maxLeftW = Math.max(24, usableW - (right ? rw + 8 : 0));
    let safeLeft = left;
    if (f.widthOfTextAtSize(safeLeft, size) > maxLeftW) {
      while (safeLeft.length > 3 && f.widthOfTextAtSize(`${safeLeft}...`, size) > maxLeftW) {
        safeLeft = safeLeft.slice(0, -1);
      }
      safeLeft = `${safeLeft}...`;
    }
    page.drawText(safeLeft, { x: marginX, y: curY, size, font: f, color });
    if (right) {
      page.drawText(right, {
        x: Math.max(marginX, widthPt - marginX - rw),
        y: curY,
        size,
        font: f,
        color,
      });
    }
    curY -= size + 6;
  };

  const drawRule = () => {
    curY -= 2;
    page.drawLine({
      start: { x: marginX, y: curY },
      end: { x: widthPt - marginX, y: curY },
      thickness: 0.6,
      dashArray: [2, 2],
      color: muted,
    });
    curY -= 10;
  };

  drawCentered(shopName, titleSize, bold, ink, 3);
  drawCentered(subtitle, subtitleSize, font, muted, 2);
  drawRule();

  const now = new Date();
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(
    now.getHours(),
  )}:${pad2(now.getMinutes())}`;
  drawRow('Date:', stamp, bodySize, font, muted);
  drawRow('Token:', `#${opts.jobId.slice(0, 14)}`, bodySize, bold, ink);
  drawRule();

  drawRow('Service', 'Amount', bodySize, bold, muted);
  drawRow(label, `${currency} ${total.toFixed(2)}`, bodySize, bold, ink);
  drawRow(`Qty ${copies} x ${currency} ${unitPrice.toFixed(2)}`, '', bodySize - 0.5, font, muted);

  curY -= 4;
  page.drawLine({
    start: { x: marginX, y: curY + 4 },
    end: { x: marginX + usableW, y: curY + 4 },
    thickness: 0.9,
    color: ink,
  });
  curY -= 8;

  drawRow('TOTAL', `${currency} ${total.toFixed(2)}`, bodySize + 2, bold, ink);
  drawRule();

  if (upiId) {
    const qs = new URLSearchParams({
      pa: upiId,
      pn: shopName,
      cu: currencyCode,
      tn: `Job ${opts.jobId.slice(0, 8)}`,
      am: total.toFixed(2),
    });
    const upiPng = await QRCode.toBuffer(`upi://pay?${qs.toString()}`, {
      type: 'png',
      margin: 1,
      width: 240,
    });
    const qrImg = await pdfDoc.embedPng(upiPng);
    const qrSize = mmToPt(widthMm === 58 ? 24 : 28);
    page.drawImage(qrImg, {
      x: (widthPt - qrSize) / 2,
      y: curY - qrSize + 4,
      width: qrSize,
      height: qrSize,
    });
    curY -= qrSize + 6;
    drawCentered('Scan to Pay via UPI', bodySize - 0.5, bold, ink, 1);
    drawCentered(upiId, upiSize, font, muted, 2);
  }

  drawCentered(footer, bodySize, font, muted, 3);
  drawCentered('Thank you for visiting!', bodySize - 0.5, font, muted, 2);

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

function sanitizePdfText(text: string, fallback = ''): string {
  // Keep ASCII printable chars; convert em/en-dashes and strip unsupported Unicode (e.g. emojis/rupee)
  const cleaned = text
    .replace(/\u2014/g, ' - ')
    .replace(/\u2013/g, '-')
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
  return cleaned || fallback;
}

/**
 * Generates a crisp A5 (148 x 210 mm) Counter Standee Poster PDF with an embedded QR code
 * directing customers to `<orderUrl>` for private self-service print submission.
 */
export async function generateStandeePosterPdf(opts: {
  shopName: string;
  receiptSubtitle?: string;
  receiptFooter?: string;
  orderUrl: string;
  ttlMinutes: number;
}): Promise<Buffer> {
  const widthMm = 148;
  const heightMm = 210;
  const widthPt = mmToPt(widthMm);
  const heightPt = mmToPt(heightMm);

  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([widthPt, heightPt]);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const navy = rgb(0.06, 0.09, 0.16);
  const accent = rgb(0.15, 0.39, 0.92);
  const accentSoft = rgb(0.93, 0.96, 1.0);
  const ink = rgb(0.08, 0.1, 0.14);
  const muted = rgb(0.36, 0.42, 0.5);
  const border = rgb(0.82, 0.86, 0.91);
  const white = rgb(1, 1, 1);
  const emeraldBg = rgb(0.92, 0.99, 0.95);
  const emeraldBorder = rgb(0.65, 0.9, 0.76);
  const emeraldText = rgb(0.04, 0.42, 0.25);

  const shopName = sanitizePdfText(opts.shopName, 'DocPrint Studio');
  const subtitle = sanitizePdfText(opts.receiptSubtitle || 'PRINT & DOCUMENT COUNTER', 'PRINT & DOCUMENT COUNTER');
  const footer = sanitizePdfText(opts.receiptFooter || 'Customer files auto-wiped', 'Customer files auto-wiped');
  const safeOrderUrl = sanitizePdfText(opts.orderUrl, 'https://docprint.local/order');
  const ttlMinutes = Math.max(1, Math.round(opts.ttlMinutes || 30));

  const drawCenteredText = (
    text: string,
    y: number,
    size: number,
    f = bold,
    color = ink,
    maxWidth = widthPt - mmToPt(20),
  ) => {
    let display = text;
    while (display.length > 4 && f.widthOfTextAtSize(display, size) > maxWidth) {
      display = display.slice(0, -1);
    }
    if (display !== text) {
      display = `${display.slice(0, -3)}...`;
    }
    const tw = f.widthOfTextAtSize(display, size);
    page.drawText(display, {
      x: (widthPt - tw) / 2,
      y,
      size,
      font: f,
      color,
    });
  };

  // Full crisp white canvas with subtle outer frame
  page.drawRectangle({ x: 0, y: 0, width: widthPt, height: heightPt, color: white });
  const framePad = mmToPt(6);
  page.drawRectangle({
    x: framePad,
    y: framePad,
    width: widthPt - framePad * 2,
    height: heightPt - framePad * 2,
    borderColor: border,
    borderWidth: 1,
  });

  // Top dark header band
  const headerH = mmToPt(34);
  page.drawRectangle({
    x: framePad,
    y: heightPt - framePad - headerH,
    width: widthPt - framePad * 2,
    height: headerH,
    color: navy,
  });
  page.drawRectangle({
    x: framePad,
    y: heightPt - framePad - headerH - mmToPt(1.5),
    width: widthPt - framePad * 2,
    height: mmToPt(1.5),
    color: accent,
  });

  drawCenteredText(shopName, heightPt - framePad - mmToPt(16), 20, bold, white, widthPt - mmToPt(24));
  drawCenteredText(subtitle.toUpperCase(), heightPt - framePad - mmToPt(25), 8.5, font, rgb(0.78, 0.84, 0.94));

  // Headline
  const headlineY = heightPt - mmToPt(51);
  drawCenteredText('Scan to Print \u2014 Private & Direct', headlineY, 15.5, bold, navy);
  drawCenteredText(
    'Send documents, ID cards & photo collages straight from your phone',
    headlineY - 14,
    8.5,
    font,
    muted,
  );

  // Embedded high-res QR code PNG inside framed card
  const qrPngBuf = await QRCode.toBuffer(opts.orderUrl, {
    type: 'png',
    width: 900,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
  });
  const qrImage = await pdfDoc.embedPng(qrPngBuf);

  const cardSize = mmToPt(74);
  const cardX = (widthPt - cardSize) / 2;
  const cardY = heightPt - mmToPt(133);
  page.drawRectangle({
    x: cardX,
    y: cardY,
    width: cardSize,
    height: cardSize,
    color: white,
    borderColor: accent,
    borderWidth: 1.5,
  });

  const qrPad = mmToPt(4.5);
  const qrSize = cardSize - qrPad * 2;
  page.drawImage(qrImage, {
    x: cardX + qrPad,
    y: cardY + qrPad,
    width: qrSize,
    height: qrSize,
  });

  // URL pill caption beneath QR
  drawCenteredText(safeOrderUrl, cardY - 13, 8, bold, accent, widthPt - mmToPt(26));

  // 3-step horizontal strip
  const stepBoxY = mmToPt(29);
  const stepBoxH = mmToPt(32);
  const sideMargin = mmToPt(12);
  const gapPt = mmToPt(3.5);
  const totalStepW = widthPt - sideMargin * 2 - gapPt * 2;
  const stepW = totalStepW / 3;

  const steps = [
    { num: '1', title: '1. Scan QR', desc: 'Open camera on phone.\nNo app install needed.' },
    { num: '2', title: '2. Crop, Clean & Collage', desc: 'Arrange IDs, docs\nor multi-photo grids.' },
    { num: '3', title: '3. Show Token # & Collect', desc: 'Pay at counter &\npick up crisp prints.' },
  ];

  for (let i = 0; i < steps.length; i++) {
    const sx = sideMargin + i * (stepW + gapPt);
    page.drawRectangle({
      x: sx,
      y: stepBoxY,
      width: stepW,
      height: stepBoxH,
      color: accentSoft,
      borderColor: border,
      borderWidth: 0.75,
    });

    // Step number badge
    const badgeR = 8.5;
    const badgeCx = sx + stepW / 2;
    const badgeCy = stepBoxY + stepBoxH - 13;
    page.drawCircle({ x: badgeCx, y: badgeCy, size: badgeR, color: accent });
    const nw = bold.widthOfTextAtSize(steps[i].num, 9);
    page.drawText(steps[i].num, {
      x: badgeCx - nw / 2,
      y: badgeCy - 3.2,
      size: 9,
      font: bold,
      color: white,
    });

    const titleSize = i === 0 ? 8.2 : 6.9;
    const tw = bold.widthOfTextAtSize(steps[i].title, titleSize);
    page.drawText(steps[i].title, {
      x: sx + (stepW - tw) / 2,
      y: stepBoxY + stepBoxH - 31,
      size: titleSize,
      font: bold,
      color: navy,
    });

    const descLines = steps[i].desc.split('\n');
    let ly = stepBoxY + stepBoxH - 43;
    for (const line of descLines) {
      const lw = font.widthOfTextAtSize(line, 6.7);
      page.drawText(line, {
        x: sx + (stepW - lw) / 2,
        y: ly,
        size: 6.7,
        font,
        color: muted,
      });
      ly -= 9.5;
    }
  }

  // Auto-wipe privacy footer badge
  const pillW = widthPt - sideMargin * 2;
  const pillH = mmToPt(12);
  const pillY = mmToPt(11.5);
  page.drawRectangle({
    x: sideMargin,
    y: pillY,
    width: pillW,
    height: pillH,
    color: emeraldBg,
    borderColor: emeraldBorder,
    borderWidth: 0.75,
  });
  drawCenteredText(
    `PRIVACY: Auto-wiped in ${ttlMinutes} min  |  ${footer}`,
    pillY + mmToPt(4.2),
    7.8,
    bold,
    emeraldText,
    pillW - mmToPt(8),
  );

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}
