import React, { useRef, useState } from 'react';
import { ArrowLeftRight, GripVertical, ImagePlus, Plus, Scissors, Trash2 } from 'lucide-react';
import { COLLAGE_PAPER_MM, getCollageGridLayout } from '../collageLayout';
import { COLLAGE_TEMPLATES } from '../presets';
import { CollageOptions, JobItem, PaperSize } from '../types';

interface CollageStudioCanvasProps {
  items: JobItem[];
  paper: PaperSize;
  collage: CollageOptions;
  cutMarks: boolean;
  estimatedPrice: string;
  onUpdateCollage: (patch: Partial<CollageOptions>) => void;
  onChangePaper: (paper: PaperSize) => void;
  onToggleCutMarks: () => void;
  onSwapItems: (indexA: number, indexB: number) => void;
  onRemoveItem: (itemId: string) => void;
  onAddFiles: () => void;
  onPrintCollage: () => void;
}

const BG_OPTIONS: Array<{ value: CollageOptions['bgColor']; label: string }> = [
  { value: '#FFFFFF', label: 'White' },
  { value: '#FDF8F0', label: 'Cream' },
  { value: '#F1F5F9', label: 'Stone' },
];

export const CollageStudioCanvas: React.FC<CollageStudioCanvasProps> = ({
  items,
  paper,
  collage,
  cutMarks,
  estimatedPrice,
  onUpdateCollage,
  onChangePaper,
  onToggleCutMarks,
  onSwapItems,
  onRemoveItem,
  onAddFiles,
  onPrintCollage,
}) => {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const pointerDragRef = useRef<{ sourceIdx: number; startX: number; startY: number; moved: boolean } | null>(null);

  const dims = COLLAGE_PAPER_MM[paper] ?? COLLAGE_PAPER_MM['4x6'];
  const isLandscape = collage.orientation === 'landscape';
  const sheetW = isLandscape ? dims.h : dims.w;
  const sheetH = isLandscape ? dims.w : dims.h;
  const aspectRatio = `${sheetW} / ${sheetH}`;
  const layout = getCollageGridLayout(collage.template, collage.orientation);
  const gapPx = Math.max(0, Math.round(collage.gapMm * 2.5));

  const handleCellClick = (idx: number) => {
    const item = items[idx];
    if (!item) {
      onAddFiles();
      return;
    }
    if (selectedIdx === null) {
      setSelectedIdx(idx);
      return;
    }
    if (selectedIdx === idx) {
      setSelectedIdx(null);
      return;
    }
    onSwapItems(selectedIdx, idx);
    setSelectedIdx(null);
  };

  const handleCellPointerDown = (idx: number, e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' || !items[idx]) return;
    pointerDragRef.current = {
      sourceIdx: idx,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    };
  };

  const handleCellPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const active = pointerDragRef.current;
    if (!active) return;
    if (Math.hypot(e.clientX - active.startX, e.clientY - active.startY) > 10) {
      active.moved = true;
      setDragIdx(active.sourceIdx);
      const targetEl = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-collage-slot]');
      const slotAttr = targetEl?.getAttribute('data-collage-slot');
      setHoverIdx(slotAttr !== null && slotAttr !== undefined ? Number(slotAttr) : null);
    }
  };

  const handleCellPointerUp = () => {
    const active = pointerDragRef.current;
    if (!active) return;
    pointerDragRef.current = null;
    if (active.moved && hoverIdx !== null && hoverIdx !== active.sourceIdx) {
      onSwapItems(active.sourceIdx, hoverIdx);
      setSelectedIdx(null);
    }
    setDragIdx(null);
    setHoverIdx(null);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden studio-canvas-bg">
      {/* Studio Control Ribbon */}
      <div className="shrink-0 bg-[#FAF9F6] border-b border-[#E5E1D8] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        {/* Template Selector */}
        <div className="flex flex-wrap items-center gap-1">
          {COLLAGE_TEMPLATES.map((tpl) => {
            const active = collage.template === tpl.id;
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => onUpdateCollage({ template: tpl.id })}
                title={tpl.desc}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all ${
                  active
                    ? 'bg-[#18181B] text-white border-[#18181B]'
                    : 'bg-[#FFFFFF] text-[#57534E] border-[#E5E1D8] hover:border-[#18181B] hover:text-[#18181B]'
                }`}
              >
                {tpl.label}
              </button>
            );
          })}
        </div>

        {/* Sheet & Visual Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Collage paper size"
            value={paper}
            onChange={(e) => onChangePaper(e.target.value as PaperSize)}
            className="rounded-lg border border-[#E5E1D8] bg-[#FFFFFF] px-2 py-1 text-[11px] font-semibold text-[#18181B] focus:outline-none focus:border-[#18181B]"
          >
            <option value="4x6">4×6 in</option>
            <option value="5x7">5×7 in</option>
            <option value="A4">A4</option>
            <option value="Letter">Letter</option>
          </select>

          <div className="inline-flex rounded-lg border border-[#E5E1D8] bg-[#FFFFFF] p-0.5 text-[11px] font-semibold">
            {(['portrait', 'landscape'] as const).map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => onUpdateCollage({ orientation: o })}
                className={`px-2 py-0.5 rounded-md capitalize transition-colors ${
                  collage.orientation === o ? 'bg-[#18181B] text-white' : 'text-[#57534E]'
                }`}
              >
                {o === 'portrait' ? 'Portrait' : 'Land.'}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-[#E5E1D8] bg-[#FFFFFF] text-[11px] font-medium text-[#57534E]">
            <span>Gap</span>
            <input
              type="range"
              aria-label="Collage gap in millimeters"
              min={0}
              max={10}
              step={1}
              value={collage.gapMm}
              onChange={(e) => onUpdateCollage({ gapMm: Number(e.target.value) })}
              className="w-16 studio-slider"
            />
            <span className="font-mono font-semibold text-[#18181B] w-7">{collage.gapMm}mm</span>
          </div>

          <div className="inline-flex items-center gap-1 px-1.5 py-1 rounded-lg border border-[#E5E1D8] bg-[#FFFFFF]">
            {BG_OPTIONS.map((bg) => (
              <button
                key={bg.value}
                type="button"
                title={bg.label}
                aria-label={`Background ${bg.label}`}
                onClick={() => onUpdateCollage({ bgColor: bg.value })}
                style={{ backgroundColor: bg.value }}
                className={`w-4 h-4 rounded-full border transition-transform ${
                  collage.bgColor === bg.value
                    ? 'border-[#18181B] scale-110 ring-1 ring-[#18181B]/30'
                    : 'border-[#D6D1C7]'
                }`}
              />
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-[#E5E1D8] bg-[#FFFFFF] p-0.5 text-[11px] font-semibold">
            {(['fill', 'fit'] as const).map((fm) => (
              <button
                key={fm}
                type="button"
                onClick={() => onUpdateCollage({ fitMode: fm })}
                className={`px-2 py-0.5 rounded-md capitalize ${
                  collage.fitMode === fm ? 'bg-[#18181B] text-white' : 'text-[#57534E]'
                }`}
              >
                {fm}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleCutMarks}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
              cutMarks
                ? 'bg-[#18181B] text-white border-[#18181B]'
                : 'bg-[#FFFFFF] text-[#57534E] border-[#E5E1D8] hover:border-[#18181B]'
            }`}
          >
            <Scissors className="w-3 h-3" />
            <span>Marks</span>
          </button>
        </div>
      </div>

      {/* Main Live Sheet Stage */}
      <div className="flex-1 min-h-0 overflow-auto p-6 pb-24 flex flex-col items-center justify-center gap-3">
        <div className="flex items-center gap-3 text-xs text-[#57534E]">
          <span className="inline-flex items-center gap-1 font-medium">
            <ArrowLeftRight className="w-3.5 h-3.5 text-[#059669]" />
            Drag &amp; drop or tap any two photos to swap
          </span>
          <span className="text-[#D6D1C7]">•</span>
          <span className="font-mono font-semibold text-[#18181B]">
            {paper} · {collage.orientation === 'landscape' ? 'Landscape' : 'Portrait'} · {layout.cells.length} slots · {estimatedPrice}
          </span>
        </div>

        <div
          style={{
            aspectRatio,
            backgroundColor: collage.bgColor,
            padding: `${Math.max(10, gapPx + 8)}px`,
            gap: `${gapPx}px`,
            gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${layout.rows}, minmax(0, 1fr))`,
          }}
          className="relative grid max-h-[calc(100vh-270px)] w-auto min-w-[280px] sm:min-w-[360px] rounded-sm shadow-[0_18px_45px_rgba(24,24,27,0.14)] border border-[#E5E1D8] transition-all"
        >
          {layout.cells.map((slot) => {
            const idx = slot.index;
            const item = items[idx];
            const isSelected = selectedIdx === idx;
            const isDropTarget = hoverIdx === idx && dragIdx !== null && dragIdx !== idx;
            const src = item ? item.processedProxyUrl || item.proxyUrl : '';

            return (
              <div
                key={`cell-${idx}`}
                role="button"
                tabIndex={0}
                data-collage-slot={idx}
                aria-label={item ? `Collage slot ${idx + 1}: ${item.filename}` : `Add photo to slot ${idx + 1}`}
                draggable={Boolean(item)}
                onDragStart={() => setDragIdx(idx)}
                onDragOver={(e) => {
                  e.preventDefault();
                  setHoverIdx(idx);
                }}
                onDragLeave={() => setHoverIdx((h) => (h === idx ? null : h))}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIdx !== null && dragIdx !== idx) {
                    onSwapItems(dragIdx, idx);
                  }
                  setDragIdx(null);
                  setHoverIdx(null);
                }}
                onDragEnd={() => {
                  setDragIdx(null);
                  setHoverIdx(null);
                }}
                onPointerDown={(e) => handleCellPointerDown(idx, e)}
                onPointerMove={handleCellPointerMove}
                onPointerUp={handleCellPointerUp}
                onPointerCancel={handleCellPointerUp}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleCellClick(idx);
                  }
                }}
                onClick={() => handleCellClick(idx)}
                style={{
                  gridColumn: slot.gridColumn,
                  gridRow: slot.gridRow,
                }}
                className={`group relative overflow-hidden cursor-pointer touch-manipulation transition-all ${
                  slot.isPolaroid ? 'bg-[#FFFFFF] p-2 pb-7 shadow-[0_2px_8px_rgba(24,24,27,0.08)] border border-[#E5E1D8]' : 'rounded-[3px]'
                } ${
                  isSelected
                    ? 'ring-2 ring-[#059669] ring-offset-1'
                    : isDropTarget
                      ? 'ring-2 ring-[#18181B] ring-offset-1 scale-[0.985]'
                      : ''
                } ${!item ? 'bg-[#F4F2EC] border border-dashed border-[#D6D1C7] hover:border-[#18181B]' : ''}`}
              >
                {item ? (
                  <>
                    <img
                      src={src}
                      alt={item.filename}
                      className={`w-full h-full select-none pointer-events-none ${
                        collage.fitMode === 'fill' ? 'object-cover' : 'object-contain bg-[#FAF9F6]'
                      }`}
                    />
                    <div className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-[#18181B]/75 text-white text-[10px] font-mono font-bold inline-flex items-center gap-0.5 opacity-90 group-hover:opacity-100">
                      <GripVertical className="w-2.5 h-2.5" />
                      {idx + 1}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveItem(item.itemId);
                      }}
                      aria-label={`Remove ${item.filename}`}
                      className="absolute top-1.5 right-1.5 p-1 rounded-md bg-[#FFFFFF]/90 hover:bg-[#FEF2F2] text-[#57534E] hover:text-[#B91C1C] opacity-0 group-hover:opacity-100 transition-opacity shadow-sm"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                    {slot.isPolaroid && (
                      <div className="absolute bottom-1.5 inset-x-2 text-center text-[9px] font-medium text-[#78716C] truncate">
                        {item.filename.replace(/\.[^.]+$/, '')}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-[#78716C] group-hover:text-[#18181B] transition-colors">
                    <ImagePlus className="w-5 h-5" />
                    <span className="text-[10px] font-semibold">Add #{idx + 1}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={onAddFiles}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FFFFFF] border border-[#E5E1D8] hover:border-[#18181B] text-xs font-semibold text-[#18181B]"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Photos</span>
          </button>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={onPrintCollage}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#059669] hover:bg-[#047857] text-white text-xs font-bold shadow-sm disabled:opacity-45"
          >
            <span>Render &amp; Print Collage</span>
          </button>
        </div>
      </div>
    </div>
  );
};
