import fs from 'node:fs/promises';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import sharp from 'sharp';
import {
  HttpError,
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
}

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
  offsetXmm: number;
  offsetYmm: number;
  cells: PlacedCell[];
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

function applyPlanOffsets(
  plan: SheetLayoutPlan,
  offsetXmm = 0,
  offsetYmm = 0,
): SheetLayoutPlan {
  if (offsetXmm === 0 && offsetYmm === 0) {
    return plan;
  }
  return {
    ...plan,
    offsetXmm,
    offsetYmm,
    cells: plan.cells.map((c) => {
      const nx = c.xMm + offsetXmm;
      const ny = c.yMm + offsetYmm;
      return {
        ...c,
        xMm: nx,
        yMm: ny,
        xPx: mmToPx(nx),
        yPx: mmToPx(ny),
        xPt: mmToPt(nx),
        yPt: mmToPt(ny),
      };
    }),
  };
}

function buildTwoUpLandscapePlan(
  preset: PresetId,
  req: RenderSheetRequestInput,
  pairItems: JobItem[],
): SheetLayoutPlan {
  const paper: PaperSize = req.paper === 'Letter' ? 'Letter' : 'A4';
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
    offsetXmm: 0,
    offsetYmm: 0,
    cells,
  };
}

export function computeSheetLayout(
  req: RenderSheetRequestInput,
  selectedItems: JobItem[],
): SheetLayoutPlan {
  const plan = computeBaseSheetLayout(req, selectedItems);
  return applyPlanOffsets(plan, req.offsetXmm ?? 0, req.offsetYmm ?? 0);
}

function computeBaseSheetLayout(
  req: RenderSheetRequestInput,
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

    if (pageLayout === 'side-by-side' && back) {
      if (paper === '4x6') {
        const gapMm = 6;
        const sheetW = spec.heightMm;
        const sheetH = spec.widthMm;
        const cardW = (sheetW - 2 * marginMm - gapMm) / 2;
        const cardH = cardW * (CR80_HEIGHT_MM / CR80_WIDTH_MM);
        const startX = marginMm;
        const yMm = (sheetH - cardH) / 2;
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
          borderless: false,
          offsetXmm: 0,
          offsetYmm: 0,
          cells: [
            makeCell(front, startX, yMm, cardW, cardH, req.fitMode ?? 'fit', 0, 'Front'),
            makeCell(back, startX + cardW + gapMm, yMm, cardW, cardH, req.fitMode ?? 'fit', 0, 'Back'),
          ],
        };
      }

      const gapMm = 8;
      const totalW = CR80_WIDTH_MM * 2 + gapMm;
      const startX = Math.max(marginMm, (spec.widthMm - totalW) / 2);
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
        cells: [
          makeCell(front, startX, yMm, CR80_WIDTH_MM, CR80_HEIGHT_MM, req.fitMode ?? 'fit', 0, 'Front'),
          makeCell(
            back,
            startX + CR80_WIDTH_MM + gapMm,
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
    const colW = Math.min(95, maxColW);
    const leftX = spec.widthMm / 2 - colGapMm / 2 - colW;
    const rightX = spec.widthMm / 2 + colGapMm / 2;

    const getCellHeightMm = (item: JobItem, maxH: number) => {
      const iw = item.processedWidth ?? item.width ?? 856;
      const ih = item.processedHeight ?? item.height ?? 540;
      const naturalH = colW * (ih / Math.max(1, iw));
      return Math.max(45, Math.min(maxH, naturalH));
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
      cells: [makeCell(primaryItem, marginMm, marginMm, wMm, hMm, fitMode, bleedMm)],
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
    cells,
  };
}

async function prepareCellRaster(cell: PlacedCell): Promise<Buffer> {
  const srcPath = cell.item.processedPath ?? cell.item.originalPath;
  const srcBuf = await fs.readFile(srcPath);
  const bleedPx = mmToPx(cell.bleedMm);
  const targetW = cell.wPx + bleedPx * 2;
  const targetH = cell.hPx + bleedPx * 2;

  const resized = await sharp(srcBuf)
    .rotate()
    .toColorspace('srgb')
    .flatten({ background: '#ffffff' })
    .resize(targetW, targetH, {
      fit: cell.fitMode === 'fill' ? 'cover' : 'contain',
      background: '#ffffff',
    })
    .png()
    .toBuffer();

  return resized;
}

export function buildCutMarksSvg(plan: SheetLayoutPlan): string {
  const tickPx = mmToPx(3);
  const offsetPx = mmToPx(0.8);
  const lines: string[] = [];

  for (const c of plan.cells) {
    const fitted = getFittedContentBoundsMm(c);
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
  getCellBuffer: (cell: PlacedCell) => Promise<Buffer>,
  embeddedCache: Map<string, Awaited<ReturnType<typeof pdfDoc.embedPng>>>,
): Promise<void> {
  const page = pdfDoc.addPage([plan.sheetWidthPt, plan.sheetHeightPt]);

  for (const cell of plan.cells) {
    const key = `${cell.item.itemId}:${cell.wPx}x${cell.hPx}:${cell.fitMode}:${cell.bleedMm}`;
    let embedded = embeddedCache.get(key);
    if (!embedded) {
      const pngBuf = await getCellBuffer(cell);
      embedded = await pdfDoc.embedPng(pngBuf);
      embeddedCache.set(key, embedded);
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
      const fitted = getFittedContentBoundsMm(cell);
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
      const midY = plan.sheetHeightPt / 2 + mmToPt(plan.offsetYmm);
      page.drawLine({
        start: { x: marginPt, y: midY },
        end: { x: plan.sheetWidthPt - marginPt, y: midY },
        thickness: 0.25,
        dashArray: [4, 4],
        color: markColor,
      });
    } else if (plan.orientation === 'landscape' && plan.cells.length === 2) {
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
  req: RenderSheetRequestInput,
): Promise<{
  buffer: Buffer;
  contentType: string;
  filename: string;
  plan: SheetLayoutPlan;
  pageCount: number;
}> {
  const selectedItems =
    req.itemIds && req.itemIds.length > 0
      ? job.items.filter((i) => req.itemIds!.includes(i.itemId))
      : job.items;

  if (selectedItems.length === 0) {
    throw new HttpError(400, 'No items in job to impose onto print sheet');
  }

  const plan = computeSheetLayout(req, selectedItems);

  // Deduplicate cell raster generation by (itemId + dimensions + fitMode + bleed)
  const rasterCache = new Map<string, Buffer>();
  const getCellBuffer = async (cell: PlacedCell) => {
    const key = `${cell.item.itemId}:${cell.wPx}x${cell.hPx}:${cell.fitMode}:${cell.bleedMm}`;
    const existing = rasterCache.get(key);
    if (existing) return existing;
    const buf = await prepareCellRaster(cell);
    rasterCache.set(key, buf);
    return buf;
  };

  if (req.format === 'batch-pdf') {
    const pdfDoc = await PDFDocument.create();
    const embeddedCache = new Map<string, Awaited<ReturnType<typeof pdfDoc.embedPng>>>();
    const offsetX = req.offsetXmm ?? 0;
    const offsetY = req.offsetYmm ?? 0;
    const pagePlans: SheetLayoutPlan[] = [];

    if (req.pack2UpPerSheet) {
      for (let i = 0; i < selectedItems.length; i += 2) {
        const pair = selectedItems.slice(i, i + 2);
        const pagePlan = applyPlanOffsets(
          buildTwoUpLandscapePlan(req.preset ?? 'doc-clean-a4', req, pair),
          offsetX,
          offsetY,
        );
        pagePlans.push(pagePlan);
        await appendPlanPageToPdf(pdfDoc, pagePlan, getCellBuffer, embeddedCache);
      }
    } else {
      for (const item of selectedItems) {
        const pagePlan = computeSheetLayout(req, [item]);
        pagePlans.push(pagePlan);
        await appendPlanPageToPdf(pdfDoc, pagePlan, getCellBuffer, embeddedCache);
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
    await appendPlanPageToPdf(pdfDoc, plan, getCellBuffer, embeddedCache);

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

  if (req.format === 'preview-png' || plan.cutMarks) {
    if (req.format === 'preview-png' || plan.cutMarks) {
      // Draw cut marks on preview-png; on jpeg draw subtle marks only if cutMarks is true
      const svg = buildCutMarksSvg(plan);
      if (req.format === 'preview-png') {
        composites.push({ input: Buffer.from(svg), left: 0, top: 0 });
      } else if (plan.cutMarks) {
        // For JPEG print export, omit dashed safe-margin rectangle and keep clean corner ticks only
        const tickPx = mmToPx(3.5);
        const offsetPx = mmToPx(0.8);
        const ticks: string[] = [];
        for (const c of plan.cells) {
          const fitted = getFittedContentBoundsMm(c);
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
    }
  }

  const canvas = sharp({
    create: {
      width: plan.sheetWidthPx,
      height: plan.sheetHeightPx,
      channels: 3,
      background: { r: 255, g: 255, b: 255 },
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
    case 'custom':
    default:
      return { label: 'Custom Print Sheet', unitPrice: pricing.docColor };
  }
};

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
  const heightMm = 110;
  const widthPt = mmToPt(widthMm);
  const heightPt = mmToPt(heightMm);
  const marginX = mmToPt(widthMm === 58 ? 4 : 5);
  const usableW = widthPt - marginX * 2;

  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([widthPt, heightPt]);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const ink = rgb(0.08, 0.1, 0.14);
  const muted = rgb(0.38, 0.43, 0.5);

  const rawCurrency = (opts.pricing.currency || 'Rs.').trim();
  const currency = /[^\x20-\x7E]/.test(rawCurrency) ? 'Rs.' : rawCurrency;

  const { label, unitPrice } = RECEIPT_PRESET_DETAILS(opts.preset, opts.pricing);
  const copies = Math.max(1, Math.min(20, Math.round(opts.copies)));
  const total = unitPrice * copies;

  let curY = heightPt - mmToPt(8);

  const drawCentered = (text: string, size: number, f = bold, color = ink) => {
    const tw = f.widthOfTextAtSize(text, size);
    page.drawText(text, {
      x: Math.max(marginX, (widthPt - tw) / 2),
      y: curY,
      size,
      font: f,
      color,
    });
    curY -= size + 5;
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

  const titleSize = widthMm === 58 ? 11 : 12.5;
  const bodySize = widthMm === 58 ? 7.5 : 8.5;

  const shopName = (opts.settings?.shopName || 'DocPrint Studio').replace(/[^\x20-\x7E]/g, '').trim() || 'DocPrint Studio';
  const subtitle = (opts.settings?.receiptSubtitle || 'PRINT & DOCUMENT COUNTER').replace(/[^\x20-\x7E]/g, '').trim() || 'PRINT & DOCUMENT COUNTER';
  const footer = (opts.settings?.receiptFooter || 'Customer files auto-wiped').replace(/[^\x20-\x7E]/g, '').trim() || 'Customer files auto-wiped';

  drawCentered(shopName, titleSize, bold, ink);
  drawCentered(subtitle, bodySize - 1, font, muted);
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

  drawCentered(footer, bodySize, font, muted);
  drawCentered('Thank you for visiting!', bodySize - 0.5, font, muted);

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}
