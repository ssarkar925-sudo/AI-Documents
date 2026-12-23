import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, ImagePlus } from 'lucide-react';
import { COLLAGE_PAPER_MM, getCollageGridLayout } from '../collageLayout';
import type { CollageTemplate } from '../types';

export type CollagePreviewTemplate = CollageTemplate;

export interface CollagePreviewItem {
  itemId: string;
  url: string;
  label?: string;
}

export interface CollagePreviewGridProps {
  items: CollagePreviewItem[];
  template: CollagePreviewTemplate;
  orientation: 'portrait' | 'landscape';
  gapMm: number;
  bgColor: '#FFFFFF' | '#FDF8F0' | '#F1F5F9';
  fitMode: 'fit' | 'fill';
  paper?: 'A4' | '4x6' | '5x7' | 'Letter';
  onSwap?: (indexA: number, indexB: number) => void;
  compact?: boolean;
}

export const CollagePreviewGrid: React.FC<CollagePreviewGridProps> = ({
  items,
  template,
  orientation,
  gapMm,
  bgColor,
  fitMode,
  paper = '4x6',
  onSwap,
  compact = false,
}) => {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  useEffect(() => {
    if (selectedIndex !== null && selectedIndex >= items.length) {
      setSelectedIndex(null);
    }
  }, [items.length, selectedIndex]);

  const dims = COLLAGE_PAPER_MM[paper] ?? COLLAGE_PAPER_MM['4x6'];
  const sheetW = orientation === 'landscape' ? dims.h : dims.w;
  const sheetH = orientation === 'landscape' ? dims.w : dims.h;
  const layout = getCollageGridLayout(template, orientation);

  // Convert mm gap to a visually accurate pixel preview scaled to sheet size
  const gapPx = Math.max(0, Math.round((gapMm / Math.min(sheetW, sheetH)) * (compact ? 220 : 280)));
  const outerPadPx = Math.max(6, Math.round(gapPx + (layout.isPolaroid ? 8 : 6)));

  const handleCellTap = (index: number) => {
    if (!onSwap) return;
    if (index >= items.length) return;
    if (selectedIndex === null) {
      setSelectedIndex(index);
      return;
    }
    if (selectedIndex === index) {
      setSelectedIndex(null);
      return;
    }
    onSwap(selectedIndex, index);
    setSelectedIndex(null);
  };

  const canSwap = Boolean(onSwap && items.length >= 2);

  return (
    <div className="space-y-2">
      {canSwap && (
        <div
          className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium flex items-center justify-between gap-2 ${
            selectedIndex !== null
              ? 'bg-[#ECFDF5] border-[#059669] text-[#065F46]'
              : 'bg-[#FAF9F6] border-[#E5E1D8] text-[#57534E]'
          }`}
        >
          <span className="flex items-center gap-1.5">
            <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
            {selectedIndex !== null
              ? `Photo #${selectedIndex + 1} selected — tap another photo to swap`
              : 'Tap any two photos below to swap their positions'}
          </span>
          {selectedIndex !== null && (
            <button
              type="button"
              onClick={() => setSelectedIndex(null)}
              className="text-[10px] font-bold underline shrink-0"
            >
              Cancel
            </button>
          )}
        </div>
      )}

      <div className="flex items-center justify-center p-2 bg-[#E5E1D8]/70 rounded-xl border border-[#D6D1C7]">
        <div
          className={`relative w-full ${compact ? 'max-w-[240px]' : 'max-w-[300px]'} rounded-md shadow-md border border-[#D6D1C7] overflow-hidden transition-colors`}
          style={{
            aspectRatio: `${sheetW} / ${sheetH}`,
            backgroundColor: bgColor,
            padding: `${outerPadPx}px`,
          }}
        >
          <div
            className="w-full h-full grid"
            style={{
              gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${layout.rows}, minmax(0, 1fr))`,
              gap: `${gapPx}px`,
            }}
          >
            {layout.cells.map((cell) => {
              const item = items[cell.index];
              const isSelected = selectedIndex === cell.index;
              const isFilled = Boolean(item);
              const interactive = Boolean(canSwap && isFilled);

              if (cell.isPolaroid) {
                return (
                  <button
                    key={cell.index}
                    type="button"
                    disabled={!interactive}
                    onClick={() => handleCellTap(cell.index)}
                    style={{
                      gridColumn: cell.gridColumn,
                      gridRow: cell.gridRow,
                    }}
                    className={`relative w-full h-full bg-[#FFFFFF] border rounded-[3px] p-1.5 pb-4 flex flex-col shadow-sm transition-all text-left overflow-hidden ${
                      isSelected
                        ? 'border-[#18181B] ring-2 ring-[#18181B] scale-[0.98]'
                        : interactive
                          ? 'border-[#D6D1C7] hover:border-[#18181B] cursor-pointer'
                          : 'border-[#E5E1D8] cursor-default'
                    }`}
                  >
                    <div className="relative flex-1 w-full bg-[#F4F2EC] overflow-hidden rounded-[2px] flex items-center justify-center">
                      {item ? (
                        <img
                          src={item.url}
                          alt={item.label || `Slot ${cell.index + 1}`}
                          draggable={false}
                          className={`w-full h-full ${fitMode === 'fit' ? 'object-contain' : 'object-cover'}`}
                        />
                      ) : (
                        <ImagePlus className="w-4 h-4 text-[#78716C]" />
                      )}
                      {isFilled && (
                        <span className="absolute top-1 left-1 w-4 h-4 rounded-full bg-[#18181B]/70 text-white text-[9px] font-bold flex items-center justify-center">
                          {cell.index + 1}
                        </span>
                      )}
                    </div>
                  </button>
                );
              }

              return (
                <button
                  key={cell.index}
                  type="button"
                  disabled={!interactive}
                  onClick={() => handleCellTap(cell.index)}
                  style={{
                    gridColumn: cell.gridColumn,
                    gridRow: cell.gridRow,
                  }}
                  className={`relative w-full h-full rounded-[3px] overflow-hidden flex items-center justify-center transition-all ${
                    isFilled ? 'bg-[#E5E1D8]/50' : 'bg-[#FAF9F6] border border-dashed border-[#D6D1C7]'
                  } ${
                    isSelected
                      ? 'ring-2 ring-[#18181B] ring-offset-1 scale-[0.98]'
                      : interactive
                        ? 'hover:ring-2 hover:ring-[#059669] cursor-pointer'
                        : 'cursor-default'
                  }`}
                >
                  {item ? (
                    <>
                      <img
                        src={item.url}
                        alt={item.label || `Slot ${cell.index + 1}`}
                        draggable={false}
                        className={`w-full h-full ${fitMode === 'fit' ? 'object-contain' : 'object-cover'}`}
                      />
                      <span className="absolute top-1 left-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#18181B]/70 text-white text-[9px] font-bold flex items-center justify-center">
                        {cell.index + 1}
                      </span>
                      {isSelected && (
                        <span className="absolute inset-0 bg-[#18181B]/20 border-2 border-[#18181B] rounded-[3px] pointer-events-none" />
                      )}
                    </>
                  ) : (
                    <div className="flex flex-col items-center gap-0.5 text-[#78716C]">
                      <ImagePlus className="w-4 h-4" />
                      <span className="text-[9px] font-semibold">{cell.index + 1}</span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {items.length > layout.cells.length && (
        <p className="text-[11px] text-[#B45309] font-medium text-center">
          This template holds {layout.cells.length} photos — first {layout.cells.length} shown.
        </p>
      )}
    </div>
  );
};
