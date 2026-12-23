import type { CollageTemplate, PaperSize } from './types';

export interface CollageCellSlot {
  index: number;
  gridColumn?: string;
  gridRow?: string;
  isPolaroid?: boolean;
}

export interface CollageGridLayout {
  cols: number;
  rows: number;
  cells: CollageCellSlot[];
  isPolaroid?: boolean;
}

export const COLLAGE_PAPER_MM: Record<PaperSize, { w: number; h: number }> = {
  A4: { w: 210, h: 297 },
  '4x6': { w: 101.6, h: 152.4 },
  '5x7': { w: 127, h: 177.8 },
  Letter: { w: 215.9, h: 279.4 },
};

export function getCollageGridLayout(
  template: CollageTemplate,
  orientation: 'portrait' | 'landscape'
): CollageGridLayout {
  const isLand = orientation === 'landscape';
  switch (template) {
    case '2-up':
      return isLand
        ? { cols: 2, rows: 1, cells: [{ index: 0 }, { index: 1 }] }
        : { cols: 1, rows: 2, cells: [{ index: 0 }, { index: 1 }] };

    case '3-hero':
      return isLand
        ? {
            cols: 3,
            rows: 2,
            cells: [
              { index: 0, gridColumn: '1 / 3', gridRow: '1 / 3' },
              { index: 1, gridColumn: '3 / 4', gridRow: '1 / 2' },
              { index: 2, gridColumn: '3 / 4', gridRow: '2 / 3' },
            ],
          }
        : {
            cols: 2,
            rows: 3,
            cells: [
              { index: 0, gridColumn: '1 / 3', gridRow: '1 / 3' },
              { index: 1, gridColumn: '1 / 2', gridRow: '3 / 4' },
              { index: 2, gridColumn: '2 / 3', gridRow: '3 / 4' },
            ],
          };

    case '4-grid':
      return {
        cols: 2,
        rows: 2,
        cells: Array.from({ length: 4 }, (_, index) => ({ index })),
      };

    case '6-grid':
      return {
        cols: isLand ? 3 : 2,
        rows: isLand ? 2 : 3,
        cells: Array.from({ length: 6 }, (_, index) => ({ index })),
      };

    case '9-grid':
      return {
        cols: 3,
        rows: 3,
        cells: Array.from({ length: 9 }, (_, index) => ({ index })),
      };

    case 'strip-4':
      return isLand
        ? {
            cols: 4,
            rows: 1,
            cells: Array.from({ length: 4 }, (_, index) => ({ index })),
          }
        : {
            cols: 1,
            rows: 4,
            cells: Array.from({ length: 4 }, (_, index) => ({ index })),
          };

    case 'polaroid-4':
    default:
      return {
        cols: 2,
        rows: 2,
        isPolaroid: true,
        cells: Array.from({ length: 4 }, (_, index) => ({ index, isPolaroid: true })),
      };
  }
}
