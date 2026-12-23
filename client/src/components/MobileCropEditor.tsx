import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  FlipHorizontal2,
  Loader2,
  RotateCcw,
  RotateCw,
  Shield,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AiBgReplace,
  BaseMode,
  CropRect,
  DocOutputMode,
  JobItem,
  PipelineRecipe,
  WatermarkMode,
} from '../types';

export interface MobileCropEditorProps {
  item: JobItem;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onApply: (recipePatch: Partial<PipelineRecipe>) => Promise<void> | void;
}

type HandleType = 'nw' | 'ne' | 'sw' | 'se' | 'move';

interface FilterPreset {
  id: string;
  label: string;
  mode: BaseMode;
  patch: Partial<PipelineRecipe>;
  previewFilter: string;
}

const FILTER_PRESETS: Record<BaseMode, FilterPreset[]> = {
  doc: [
    {
      id: 'doc-original',
      label: 'Original',
      mode: 'doc',
      patch: {
        mode: 'doc',
        docMode: 'color-preserve',
        aiEnhance: false,
        aiBgReplace: 'none',
        deshadow: 0,
        sharpen: 0,
        contrast: 0,
        brightness: 0,
      },
      previewFilter: 'none',
    },
    {
      id: 'doc-color-clean',
      label: 'Color Clean',
      mode: 'doc',
      patch: {
        mode: 'doc',
        docMode: 'color-preserve',
        aiEnhance: true,
        aiBgReplace: 'none',
        deshadow: 75,
        sharpen: 35,
        contrast: 18,
        brightness: 6,
      },
      previewFilter: 'contrast(1.14) brightness(1.06) saturate(1.05)',
    },
    {
      id: 'doc-bw-sharp',
      label: 'B&W Sharp',
      mode: 'doc',
      patch: {
        mode: 'doc',
        docMode: 'bw-binarized',
        aiEnhance: true,
        aiBgReplace: 'none',
        deshadow: 85,
        sharpen: 45,
        contrast: 30,
        brightness: 8,
      },
      previewFilter: 'grayscale(1) contrast(1.45) brightness(1.08)',
    },
  ],
  id: [
    {
      id: 'id-auto-clean',
      label: 'ID Auto-Clean',
      mode: 'id',
      patch: {
        mode: 'id',
        docMode: 'color-preserve',
        aiEnhance: true,
        aiBgReplace: 'none',
        deshadow: 45,
        sharpen: 30,
        contrast: 12,
        brightness: 4,
      },
      previewFilter: 'contrast(1.12) brightness(1.04)',
    },
    {
      id: 'id-color',
      label: 'Color',
      mode: 'id',
      patch: {
        mode: 'id',
        docMode: 'color-preserve',
        aiEnhance: false,
        aiBgReplace: 'none',
        deshadow: 15,
        sharpen: 20,
        contrast: 4,
        brightness: 0,
      },
      previewFilter: 'saturate(1.08)',
    },
    {
      id: 'id-bw',
      label: 'B&W',
      mode: 'id',
      patch: {
        mode: 'id',
        docMode: 'grayscale',
        aiEnhance: true,
        aiBgReplace: 'none',
        deshadow: 55,
        sharpen: 35,
        contrast: 22,
        brightness: 4,
      },
      previewFilter: 'grayscale(1) contrast(1.2)',
    },
  ],
  photo: [
    {
      id: 'photo-enhance',
      label: 'Enhance',
      mode: 'photo',
      patch: {
        mode: 'photo',
        docMode: 'color-preserve',
        aiEnhance: true,
        aiBgReplace: 'none',
        deshadow: 0,
        sharpen: 20,
        saturation: 10,
        contrast: 8,
        exposure: 5,
      },
      previewFilter: 'contrast(1.06) saturate(1.14) brightness(1.04)',
    },
    {
      id: 'photo-white-bg',
      label: 'White BG',
      mode: 'photo',
      patch: {
        mode: 'photo',
        docMode: 'color-preserve',
        aiEnhance: true,
        aiBgReplace: 'white',
        deshadow: 0,
        sharpen: 25,
        contrast: 6,
        exposure: 6,
      },
      previewFilter: 'contrast(1.05) brightness(1.06)',
    },
    {
      id: 'photo-blue-bg',
      label: 'Blue BG',
      mode: 'photo',
      patch: {
        mode: 'photo',
        docMode: 'color-preserve',
        aiEnhance: true,
        aiBgReplace: 'passport-blue',
        deshadow: 0,
        sharpen: 25,
        contrast: 6,
        exposure: 4,
      },
      previewFilter: 'contrast(1.05) saturate(1.08)',
    },
  ],
};

const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };
const MIN_CROP = 0.08;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function isFullCrop(c: CropRect): boolean {
  return c.x <= 0.005 && c.y <= 0.005 && c.w >= 0.99 && c.h >= 0.99;
}

function detectInitialFilterId(recipe: PipelineRecipe): string {
  const mode: BaseMode = recipe.mode || 'doc';
  if (mode === 'photo') {
    if (recipe.aiBgReplace === 'white') return 'photo-white-bg';
    if (recipe.aiBgReplace === 'passport-blue') return 'photo-blue-bg';
    return 'photo-enhance';
  }
  if (mode === 'id') {
    if (recipe.docMode === 'grayscale' || recipe.docMode === 'bw-binarized') return 'id-bw';
    return recipe.aiEnhance === false ? 'id-color' : 'id-auto-clean';
  }
  if (recipe.docMode === 'bw-binarized') return 'doc-bw-sharp';
  if (recipe.aiEnhance === false && (recipe.deshadow ?? 0) === 0) return 'doc-original';
  return 'doc-color-clean';
}

export const MobileCropEditor: React.FC<MobileCropEditorProps> = ({
  item,
  busy = false,
  error = null,
  onCancel,
  onApply,
}) => {
  const baseRecipe = item.recipe;
  const initialMode: BaseMode = baseRecipe.mode || item.detectedType || 'doc';
  const [activeMode, setActiveMode] = useState<BaseMode>(initialMode);
  const [selectedFilterId, setSelectedFilterId] = useState<string>(() =>
    detectInitialFilterId(baseRecipe)
  );
  const [rotate90, setRotate90] = useState<0 | 90 | 180 | 270>(baseRecipe.rotate90 ?? 0);
  const [flipH, setFlipH] = useState<boolean>(Boolean(baseRecipe.flipH));
  const [copyOnly, setCopyOnly] = useState<boolean>(baseRecipe.watermark === 'copy-only');
  const [crop, setCrop] = useState<CropRect>(() => {
    if (baseRecipe.crop && baseRecipe.crop.w > 0.05 && baseRecipe.crop.h > 0.05) {
      return { ...baseRecipe.crop };
    }
    return { ...FULL_CROP };
  });

  const frameRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    handle: HandleType;
    startX: number;
    startY: number;
    startCrop: CropRect;
    rectW: number;
    rectH: number;
  } | null>(null);

  const imageUrl = item.processedProxyUrl || item.proxyUrl;
  const hasProcessed = Boolean(item.processedProxyUrl);

  const activeFilter = useMemo(() => {
    const list = FILTER_PRESETS[activeMode];
    return list.find((p) => p.id === selectedFilterId) ?? list[0];
  }, [activeMode, selectedFilterId]);

  const initialFilterId = useMemo(() => detectInitialFilterId(baseRecipe), [baseRecipe]);

  // Delta visual transform so processedProxyUrl doesn't double-rotate or double-flip
  const deltaRot = ((rotate90 - (hasProcessed ? baseRecipe.rotate90 ?? 0 : 0)) + 360) % 360;
  const deltaFlipH = hasProcessed ? flipH !== Boolean(baseRecipe.flipH) : flipH;
  const isFilterChanged = selectedFilterId !== initialFilterId;

  const cropModified = !isFullCrop(crop);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onCancel]);

  const handlePointerDown = (handle: HandleType, e: React.PointerEvent<HTMLElement>) => {
    if (busy || deltaRot !== 0) return;
    const frame = frameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    dragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...crop },
      rectW: rect.width,
      rectH: rect.height,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    e.preventDefault();

    const dx = (e.clientX - drag.startX) / drag.rectW;
    const dy = (e.clientY - drag.startY) / drag.rectH;
    const s = drag.startCrop;
    const right = s.x + s.w;
    const bottom = s.y + s.h;

    if (drag.handle === 'move') {
      const nextX = clamp(s.x + dx, 0, 1 - s.w);
      const nextY = clamp(s.y + dy, 0, 1 - s.h);
      setCrop({ x: nextX, y: nextY, w: s.w, h: s.h });
      return;
    }

    let x1 = s.x;
    let y1 = s.y;
    let x2 = right;
    let y2 = bottom;

    if (drag.handle === 'nw' || drag.handle === 'sw') {
      x1 = clamp(s.x + dx, 0, x2 - MIN_CROP);
    }
    if (drag.handle === 'ne' || drag.handle === 'se') {
      x2 = clamp(right + dx, x1 + MIN_CROP, 1);
    }
    if (drag.handle === 'nw' || drag.handle === 'ne') {
      y1 = clamp(s.y + dy, 0, y2 - MIN_CROP);
    }
    if (drag.handle === 'sw' || drag.handle === 'se') {
      y2 = clamp(bottom + dy, y1 + MIN_CROP, 1);
    }

    setCrop({
      x: x1,
      y: y1,
      w: x2 - x1,
      h: y2 - y1,
    });
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const handleRotate = () => {
    setRotate90((prev) => ((prev + 90) % 360) as 0 | 90 | 180 | 270);
    // Reset crop when orientation changes so axes stay aligned
    setCrop({ ...FULL_CROP });
  };

  const handleModeSwitch = (mode: BaseMode) => {
    setActiveMode(mode);
    const first = FILTER_PRESETS[mode][mode === 'doc' ? 1 : 0];
    setSelectedFilterId(first.id);
  };

  const handleApply = async () => {
    const patch: Partial<PipelineRecipe> = {
      ...activeFilter.patch,
      mode: activeMode,
      rotate90,
      flipH,
      docMode: (activeFilter.patch.docMode ?? baseRecipe.docMode ?? 'color-preserve') as DocOutputMode,
      aiBgReplace: (activeFilter.patch.aiBgReplace ?? 'none') as AiBgReplace,
      watermark: (copyOnly ? 'copy-only' : 'none') as WatermarkMode,
      crop: isFullCrop(crop)
        ? undefined
        : {
            x: Number(crop.x.toFixed(4)),
            y: Number(crop.y.toFixed(4)),
            w: Number(crop.w.toFixed(4)),
            h: Number(crop.h.toFixed(4)),
          },
    };
    await onApply(patch);
  };

  const bgHintColor =
    activeFilter.patch.aiBgReplace === 'white'
      ? 'bg-[#FFFFFF]'
      : activeFilter.patch.aiBgReplace === 'passport-blue'
        ? 'bg-[#DCEBFA]'
        : 'bg-[#E5E1D8]';

  return (
    <div
      className="fixed inset-0 z-50 bg-[#18181B]/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${item.filename}`}
    >
      <div className="w-full max-w-lg max-h-[96vh] bg-[#FFFFFF] border border-[#E5E1D8] rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col overflow-hidden">
        {/* Top bar */}
        <div className="px-4 py-3 border-b border-[#E5E1D8] bg-[#FAF9F6] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-[#18181B] truncate">Edit Photo / Document</h2>
            <p className="text-[11px] text-[#57534E] truncate">{item.filename}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="w-8 h-8 rounded-lg border border-[#E5E1D8] bg-[#FFFFFF] text-[#57534E] hover:text-[#18181B] flex items-center justify-center shrink-0 disabled:opacity-50"
            aria-label="Close editor"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3.5">
          {/* Interactive Crop Frame */}
          <div className={`relative rounded-xl border border-[#D6D1C7] ${bgHintColor} p-3 flex items-center justify-center min-h-[220px] max-h-[44vh] overflow-hidden`}>
            <div
              ref={frameRef}
              className="relative inline-block max-w-full max-h-[40vh] select-none touch-none overflow-hidden rounded-md shadow-sm"
              style={{
                transform:
                  deltaRot !== 0 || deltaFlipH
                    ? `rotate(${deltaRot}deg) scaleX(${deltaFlipH ? -1 : 1})`
                    : undefined,
                transition: 'transform 160ms ease',
              }}
            >
              <img
                src={imageUrl}
                alt={item.filename}
                draggable={false}
                className="block max-w-full max-h-[40vh] w-auto h-auto object-contain pointer-events-none"
                style={{
                  filter: isFilterChanged ? activeFilter.previewFilter : undefined,
                }}
              />

              {/* Crop overlay only active at current unrotated preview orientation */}
              {deltaRot === 0 && (
                <div
                  className="absolute border-2 border-[#18181B] cursor-move touch-none"
                  style={{
                    left: `${crop.x * 100}%`,
                    top: `${crop.y * 100}%`,
                    width: `${crop.w * 100}%`,
                    height: `${crop.h * 100}%`,
                    boxShadow: cropModified ? '0 0 0 9999px rgba(15, 23, 42, 0.48)' : 'none',
                  }}
                  onPointerDown={(e) => handlePointerDown('move', e)}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                >
                  {/* Subtle rule-of-thirds grid */}
                  <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3 opacity-35">
                    <div className="border-r border-b border-white/80" />
                    <div className="border-r border-b border-white/80" />
                    <div className="border-b border-white/80" />
                    <div className="border-r border-b border-white/80" />
                    <div className="border-r border-b border-white/80" />
                    <div className="border-b border-white/80" />
                    <div className="border-r border-white/80" />
                    <div className="border-r border-white/80" />
                    <div />
                  </div>

                  {/* 4 Corner Drag Handles */}
                  {(
                    [
                      { id: 'nw', pos: '-top-3.5 -left-3.5', cursor: 'cursor-nwse-resize', bar: 'top-2.5 left-2.5 border-t-4 border-l-4 rounded-tl' },
                      { id: 'ne', pos: '-top-3.5 -right-3.5', cursor: 'cursor-nesw-resize', bar: 'top-2.5 right-2.5 border-t-4 border-r-4 rounded-tr' },
                      { id: 'sw', pos: '-bottom-3.5 -left-3.5', cursor: 'cursor-nesw-resize', bar: 'bottom-2.5 left-2.5 border-b-4 border-l-4 rounded-bl' },
                      { id: 'se', pos: '-bottom-3.5 -right-3.5', cursor: 'cursor-nwse-resize', bar: 'bottom-2.5 right-2.5 border-b-4 border-r-4 rounded-br' },
                    ] as const
                  ).map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      aria-label={`Resize crop ${h.id}`}
                      onPointerDown={(e) => handlePointerDown(h.id, e)}
                      onPointerMove={handlePointerMove}
                      onPointerUp={handlePointerUp}
                      onPointerCancel={handlePointerUp}
                      className={`absolute ${h.pos} w-9 h-9 touch-none ${h.cursor} flex items-center justify-center z-10`}
                    >
                      <span className={`absolute w-4 h-4 border-[#FFFFFF] shadow-sm ${h.bar}`} />
                      <span className="w-2.5 h-2.5 rounded-full bg-[#18181B] border border-white shadow" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {deltaRot !== 0 && (
              <div className="absolute bottom-2 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-full bg-[#18181B]/85 text-white text-[11px] font-medium whitespace-nowrap">
                Rotated +{deltaRot}° · Apply rotation first, then re-open to crop
              </div>
            )}
            {deltaRot === 0 && (
              <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-[#FFFFFF]/90 border border-[#D6D1C7] text-[10px] font-semibold text-[#44403C]">
                Drag corners to crop
              </div>
            )}
          </div>

          {/* Geometry Actions */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleRotate}
              className="py-2.5 px-2 rounded-xl border border-[#E5E1D8] bg-[#FAF9F6] hover:bg-[#F4F2EC] text-[#18181B] text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <RotateCw className="w-4 h-4 text-[#18181B]" />
              <span>Rotate 90°</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setFlipH((prev) => !prev)}
              className={`py-2.5 px-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                flipH
                  ? 'border-[#18181B] bg-[#ECFDF5] text-[#065F46]'
                  : 'border-[#E5E1D8] bg-[#FAF9F6] hover:bg-[#F4F2EC] text-[#18181B]'
              }`}
            >
              <FlipHorizontal2 className="w-4 h-4" />
              <span>Flip H</span>
            </button>
            <button
              type="button"
              disabled={busy || !cropModified}
              onClick={() => setCrop({ ...FULL_CROP })}
              className="py-2.5 px-2 rounded-xl border border-[#E5E1D8] bg-[#FAF9F6] hover:bg-[#F4F2EC] text-[#18181B] text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <RotateCcw className="w-4 h-4 text-[#57534E]" />
              <span>Reset Crop</span>
            </button>
          </div>

          {/* Filter / AI Clean Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#18181B]">
                <Sparkles className="w-3.5 h-3.5 text-[#18181B]" />
                <span>Filter / AI Clean</span>
              </div>
              <div className="flex rounded-lg border border-[#E5E1D8] bg-[#FAF9F6] p-0.5">
                {(
                  [
                    { id: 'doc', label: 'Doc' },
                    { id: 'id', label: 'ID' },
                    { id: 'photo', label: 'Photo' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    disabled={busy}
                    onClick={() => handleModeSwitch(m.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                      activeMode === m.id
                        ? 'bg-[#FFFFFF] text-[#065F46] shadow-xs border border-[#D1FAE5]'
                        : 'text-[#57534E]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {FILTER_PRESETS[activeMode].map((preset) => {
                const selected = activeFilter.id === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={busy}
                    onClick={() => setSelectedFilterId(preset.id)}
                    className={`py-2.5 px-2 rounded-xl border text-xs font-semibold transition-colors ${
                      selected
                        ? 'border-[#18181B] bg-[#ECFDF5] text-[#065F46] shadow-xs'
                        : 'border-[#E5E1D8] bg-[#FFFFFF] text-[#44403C] hover:bg-[#FAF9F6]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Copy Only Watermark */}
          <button
            type="button"
            disabled={busy}
            onClick={() => setCopyOnly((prev) => !prev)}
            className={`w-full px-3 py-2.5 rounded-xl border flex items-center justify-between text-left transition-colors ${
              copyOnly
                ? 'border-[#18181B] bg-[#ECFDF5]'
                : 'border-[#E5E1D8] bg-[#FAF9F6]'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Shield className={`w-4 h-4 shrink-0 ${copyOnly ? 'text-[#18181B]' : 'text-[#78716C]'}`} />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#18181B]">“Copy Only” Watermark</div>
                <div className="text-[10px] text-[#57534E]">
                  Adds a light diagonal watermark for ID safety
                </div>
              </div>
            </div>
            <span
              className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                copyOnly
                  ? 'bg-[#18181B] border-[#18181B] text-white'
                  : 'bg-[#FFFFFF] border-[#D6D1C7]'
              }`}
            >
              {copyOnly && <Check className="w-3.5 h-3.5" />}
            </span>
          </button>

          {error && (
            <div className="p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#B91C1C]">
              {error}
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="px-4 py-3 border-t border-[#E5E1D8] bg-[#FAF9F6] flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="flex-1 py-3 px-4 rounded-xl border border-[#E5E1D8] bg-[#FFFFFF] hover:bg-[#F4F2EC] text-[#18181B] text-sm font-semibold disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleApply}
            disabled={busy}
            className="flex-[1.5] py-3 px-4 rounded-xl bg-[#18181B] hover:bg-[#27272A] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            <span>{busy ? 'Applying...' : 'Apply Edit'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
