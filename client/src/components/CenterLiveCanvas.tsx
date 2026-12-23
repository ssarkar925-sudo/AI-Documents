import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crop,
  Eye,
  FlipHorizontal2,
  Grid,
  Loader2,
  Maximize2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ScanFace,
  Scissors,
  ShieldAlert,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  BaseMode,
  CropRect,
  JobItem,
  PassportSize,
  PipelineRecipe,
  Point,
  PresetId,
  SheetConfig,
} from '../types';
import { DEFAULT_QUAD, getPassportAspectRatio, PAPER_DIMENSIONS_MM } from '../presets';

interface CenterLiveCanvasProps {
  item: JobItem | null;
  baseMode: BaseMode;
  preset: PresetId;
  sheet: SheetConfig;
  viewMode: 'edit' | 'sheet';
  splitCompare: boolean;
  holdBefore: boolean;
  showHandles: boolean;
  sheetPreviewUrl: string | null;
  sheetPreviewLoading: boolean;
  sheetPreviewError: string | null;
  aiStatusText: string;
  onChangeViewMode: (view: 'edit' | 'sheet') => void;
  onToggleHandles: () => void;
  onExitSplitCompare: () => void;
  onRefreshSheetPreview: () => void;
  onRunAutoProcess: () => void;
  onApplyGeometry: () => void;
  onSplitItem: (itemId: string) => void;
  onUpdateRecipe: (patch: Partial<PipelineRecipe>, triggerProcess?: boolean) => void;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function getPreviewCssFilter(recipe: PipelineRecipe, isProcessedImage: boolean): string {
  // When showing the already-processed image, apply only mild CSS delta or none;
  // when showing raw proxy before server process completes, give live feedback!
  if (isProcessedImage) {
    return 'none';
  }
  const b = 1 + (recipe.brightness + recipe.exposure * 0.8) / 100;
  const c = 1 + recipe.contrast / 100;
  const s = recipe.docMode === 'grayscale' || recipe.docMode === 'bw-binarized' ? 0 : 1 + recipe.saturation / 100;
  const sepia = recipe.warmth > 0 ? Math.min(0.4, recipe.warmth / 250) : 0;
  return `brightness(${b.toFixed(2)}) contrast(${c.toFixed(2)}) saturate(${Math.max(0, s).toFixed(2)}) sepia(${sepia.toFixed(2)})`;
}

export const CenterLiveCanvas: React.FC<CenterLiveCanvasProps> = ({
  item,
  baseMode,
  preset,
  sheet,
  viewMode,
  splitCompare,
  holdBefore,
  showHandles,
  sheetPreviewUrl,
  sheetPreviewLoading,
  sheetPreviewError,
  aiStatusText,
  onChangeViewMode,
  onToggleHandles,
  onExitSplitCompare,
  onRefreshSheetPreview,
  onRunAutoProcess,
  onApplyGeometry,
  onSplitItem,
  onUpdateRecipe,
}) => {
  const [zoom, setZoom] = useState<number>(1);
  const [splitPos, setSplitPos] = useState<number>(0.5);
  const [maskMode, setMaskMode] = useState<boolean>(false);
  const [showBiometricGuide, setShowBiometricGuide] = useState<boolean>(false);
  const [draftMask, setDraftMask] = useState<CropRect | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const draggingPinRef = useRef<number | null>(null);
  const draggingCropRef = useRef<'move' | 'nw' | 'ne' | 'se' | 'sw' | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; crop: CropRect } | null>(null);
  const draggingSplitRef = useRef<boolean>(false);
  const maskStartRef = useRef<Point | null>(null);
  const draftMaskRef = useRef<CropRect | null>(null);

  const recipe = item?.recipe;
  const quad: [Point, Point, Point, Point] =
    recipe?.quad && recipe.quad.length === 4
      ? recipe.quad
      : item?.detectedQuad && item.detectedQuad.length === 4
        ? item.detectedQuad
        : DEFAULT_QUAD;

  const crop: CropRect = recipe?.crop ?? { x: 0.05, y: 0.05, w: 0.9, h: 0.9 };
  const isQuadMode = (recipe?.mode ?? baseMode) !== 'photo';

  // Determine target aspect ratio for Photo crop box (width / height in normalized image space)
  const getLockedAspect = useCallback((): number | null => {
    if (!item || !item.width || !item.height) return null;
    const imgRatio = item.width / item.height;
    const rotated = recipe && (recipe.rotate90 === 90 || recipe.rotate90 === 270);
    const effectiveRatio = rotated ? 1 / imgRatio : imgRatio;
    let targetPhysicalRatio: number | null = null;
    if (preset === 'passport-8up-4x6' || preset === 'passport-bg-4x6') {
      targetPhysicalRatio = getPassportAspectRatio(sheet.passportSize as PassportSize);
    } else if (preset === 'photo-4x6') {
      targetPhysicalRatio = effectiveRatio >= 1 ? 6 / 4 : 4 / 6;
    }
    if (!targetPhysicalRatio) return null;
    const adjustedTarget = rotated ? 1 / targetPhysicalRatio : targetPhysicalRatio;
    // Normalized crop box w/h ratio = adjustedTarget / imgRatio
    return adjustedTarget / imgRatio;
  }, [item, preset, recipe, sheet.passportSize]);

  const toNormalized = useCallback((clientX: number, clientY: number): Point => {
    const el = stageRef.current;
    if (!el) return { x: 0.5, y: 0.5 };
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0.5, y: 0.5 };
    return {
      x: clamp01((clientX - rect.left) / rect.width),
      y: clamp01((clientY - rect.top) / rect.height),
    };
  }, []);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (maskStartRef.current) {
        const pt = toNormalized(e.clientX, e.clientY);
        const start = maskStartRef.current;
        const x = Math.min(start.x, pt.x);
        const y = Math.min(start.y, pt.y);
        const w = Math.abs(pt.x - start.x);
        const h = Math.abs(pt.y - start.y);
        const nextDraft = { x, y, w, h };
        draftMaskRef.current = nextDraft;
        setDraftMask(nextDraft);
        return;
      }

      if (draggingSplitRef.current) {
        const pt = toNormalized(e.clientX, e.clientY);
        setSplitPos(Math.max(0.05, Math.min(0.95, pt.x)));
        return;
      }

      if (draggingPinRef.current !== null && recipe) {
        const idx = draggingPinRef.current;
        const pt = toNormalized(e.clientX, e.clientY);
        const nextQuad = quad.map((p, i) => (i === idx ? pt : p)) as [
          Point,
          Point,
          Point,
          Point,
        ];
        onUpdateRecipe({ quad: nextQuad, autoQuad: false }, false);
        return;
      }

      if (draggingCropRef.current && dragStartRef.current && recipe) {
        const pt = toNormalized(e.clientX, e.clientY);
        const dx = pt.x - dragStartRef.current.x;
        const dy = pt.y - dragStartRef.current.y;
        const orig = dragStartRef.current.crop;
        const lockedNormRatio = getLockedAspect();
        let next = { ...orig };

        if (draggingCropRef.current === 'move') {
          next.x = Math.max(0, Math.min(1 - orig.w, orig.x + dx));
          next.y = Math.max(0, Math.min(1 - orig.h, orig.y + dy));
        } else {
          const corner = draggingCropRef.current;
          if (corner === 'se') {
            next.w = Math.max(0.12, Math.min(1 - orig.x, orig.w + dx));
            next.h = lockedNormRatio
              ? Math.max(0.12, Math.min(1 - orig.y, next.w / lockedNormRatio))
              : Math.max(0.12, Math.min(1 - orig.y, orig.h + dy));
            if (lockedNormRatio) {
              next.w = Math.min(next.w, next.h * lockedNormRatio);
            }
          } else if (corner === 'nw') {
            const maxX = orig.x + orig.w - 0.12;
            const maxY = orig.y + orig.h - 0.12;
            next.x = Math.max(0, Math.min(maxX, orig.x + dx));
            next.w = orig.x + orig.w - next.x;
            if (lockedNormRatio) {
              next.h = next.w / lockedNormRatio;
              next.y = orig.y + orig.h - next.h;
              if (next.y < 0) {
                next.y = 0;
                next.h = orig.y + orig.h;
                next.w = next.h * lockedNormRatio;
                next.x = orig.x + orig.w - next.w;
              }
            } else {
              next.y = Math.max(0, Math.min(maxY, orig.y + dy));
              next.h = orig.y + orig.h - next.y;
            }
          } else if (corner === 'ne') {
            next.w = Math.max(0.12, Math.min(1 - orig.x, orig.w + dx));
            if (lockedNormRatio) {
              next.h = next.w / lockedNormRatio;
              next.y = orig.y + orig.h - next.h;
              if (next.y < 0) {
                next.y = 0;
                next.h = orig.y + orig.h;
                next.w = next.h * lockedNormRatio;
              }
            } else {
              const maxY = orig.y + orig.h - 0.12;
              next.y = Math.max(0, Math.min(maxY, orig.y + dy));
              next.h = orig.y + orig.h - next.y;
            }
          } else if (corner === 'sw') {
            const maxX = orig.x + orig.w - 0.12;
            next.x = Math.max(0, Math.min(maxX, orig.x + dx));
            next.w = orig.x + orig.w - next.x;
            if (lockedNormRatio) {
              next.h = Math.min(1 - orig.y, next.w / lockedNormRatio);
              next.w = next.h * lockedNormRatio;
              next.x = orig.x + orig.w - next.w;
            } else {
              next.h = Math.max(0.12, Math.min(1 - orig.y, orig.h + dy));
            }
          }
        }
        onUpdateRecipe({ crop: next, autoQuad: false }, false);
      }
    };

    const handlePointerUp = () => {
      if (maskStartRef.current) {
        const finalized = draftMaskRef.current;
        maskStartRef.current = null;
        draftMaskRef.current = null;
        setDraftMask(null);
        if (finalized && finalized.w > 0.015 && finalized.h > 0.015 && recipe) {
          const nextMasks = [...(recipe.redactions ?? []), finalized];
          onUpdateRecipe({ redactions: nextMasks }, true);
        }
        return;
      }

      const wasDraggingGeometry =
        draggingPinRef.current !== null || draggingCropRef.current !== null;
      draggingPinRef.current = null;
      draggingCropRef.current = null;
      dragStartRef.current = null;
      draggingSplitRef.current = false;
      if (wasDraggingGeometry) {
        onApplyGeometry();
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [getLockedAspect, onApplyGeometry, onUpdateRecipe, quad, recipe, toNormalized]);

  useEffect(() => {
    setMaskMode(false);
    maskStartRef.current = null;
    draftMaskRef.current = null;
    setDraftMask(null);
  }, [item?.itemId]);

  const rawSrc = item?.proxyUrl || '';
  const processedSrc = item?.processedProxyUrl || '';
  const hasProcessed = Boolean(processedSrc);

  // If handles are displayed in quad/crop edit mode, show original unrotated proxy under handles so normalized coords align 1:1
  const showingOriginalForHandles = showHandles && viewMode === 'edit' && !splitCompare;
  const activeDisplaySrc = holdBefore
    ? rawSrc
    : showingOriginalForHandles
      ? rawSrc
      : processedSrc || rawSrc;

  const isShowingRaw = holdBefore || showingOriginalForHandles || !hasProcessed;

  // Server already bakes rotate90, straightenDeg, and flipH into processedProxyUrl.
  // Also keep rawSrc unrotated during Manual Crop (C) or Hold Before so normalized [0..1] handles align 1:1.
  const applyClientTransform = !isShowingRaw ? false : !holdBefore && !showingOriginalForHandles;
  const rotateAngle = recipe ? recipe.rotate90 + recipe.straightenDeg : 0;
  const transformStyle =
    applyClientTransform && recipe
      ? `scale(${zoom}) rotate(${rotateAngle}deg) ${recipe.flipH ? 'scaleX(-1)' : ''}`
      : `scale(${zoom})`;

  const paperInfo = PAPER_DIMENSIONS_MM[sheet.paper];

  return (
    <main className="flex-1 min-w-0 min-h-0 studio-canvas-bg flex flex-col h-full overflow-hidden">
      {/* Canvas Top Sub-Toolbar */}
      <div className="min-h-11 shrink-0 bg-[#FFFFFF]/95 backdrop-blur-sm border-b border-[#E5E1D8] px-3 py-1.5 flex flex-wrap xl:flex-nowrap items-center justify-between gap-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        {/* Edit View / Sheet Print Preview Tabs */}
        <div className="flex items-center gap-1 bg-[#F4F2EC] p-0.5 rounded-lg border border-[#E5E1D8] shrink-0">
          <button
            type="button"
            onClick={() => onChangeViewMode('edit')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-all ${
              viewMode === 'edit'
                ? 'bg-[#FFFFFF] text-[#18181B] shadow-[0_1px_3px_rgba(15,23,42,0.08)] border border-[#E5E1D8]'
                : 'text-[#57534E] hover:text-[#18181B]'
            }`}
          >
            <Crop className="w-3.5 h-3.5 text-[#18181B]" />
            <span>Edit View</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode('sheet')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded transition-colors ${
              viewMode === 'sheet'
                ? 'bg-[#FFFFFF] text-[#18181B] shadow-sm border border-[#E5E1D8]'
                : 'text-[#57534E] hover:text-[#18181B]'
            }`}
            title="300 DPI Sheet Print Preview (P)"
          >
            <Grid className="w-3.5 h-3.5 text-[#18181B]" />
            <span>Sheet Print Preview (P)</span>
          </button>
        </div>

        {/* Cloud AI Status Pill */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#FAF9F6] border border-[#E5E1D8] text-[#18181B]">
            {item?.cloudState === 'processing' ? (
              <Loader2 className="w-3 h-3 text-[#18181B] animate-spin" />
            ) : (
              <Sparkles className="w-3 h-3 text-[#18181B]" />
            )}
            <span>{aiStatusText}</span>
          </div>

          {item && viewMode === 'edit' && (
            <button
              type="button"
              onClick={onRunAutoProcess}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#065F46] border border-[#A7F3D0]"
              title="Re-run Cloud AI Auto-Process (A)"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Re-run AI (A)</span>
            </button>
          )}
        </div>

        {/* Geometry & Zoom Controls */}
        {viewMode === 'edit' ? (
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <button
              type="button"
              disabled={!item}
              onClick={() => {
                setMaskMode(false);
                onToggleHandles();
              }}
              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors ${
                showHandles
                  ? 'bg-[#ECFDF5] border-[#18181B] text-[#065F46]'
                  : 'bg-[#FFFFFF] border-[#E5E1D8] text-[#57534E] hover:bg-[#FAF9F6]'
              }`}
              title="Toggle manual 4-corner / crop handles (C)"
            >
              <Crop className="w-3 h-3" />
              <span>Manual Crop (C)</span>
            </button>

            <button
              type="button"
              disabled={!item}
              onClick={() => {
                if (showHandles) onToggleHandles();
                if (!maskMode && splitCompare) onExitSplitCompare();
                setMaskMode((v) => !v);
              }}
              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors ${
                maskMode
                  ? 'bg-[#18181B] border-[#18181B] text-white'
                  : 'bg-[#FFFFFF] border-[#E5E1D8] text-[#57534E] hover:bg-[#FAF9F6]'
              } disabled:opacity-40`}
              title="Draw solid black privacy redaction boxes over sensitive digits"
            >
              <ShieldAlert className="w-3 h-3" />
              <span>Privacy Mask</span>
            </button>

            {(recipe?.redactions?.length ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => onUpdateRecipe({ redactions: [] }, true)}
                className="px-2 py-1 text-[11px] font-semibold rounded border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2]"
                title="Remove all privacy redaction masks"
              >
                Clear Masks ({recipe?.redactions?.length})
              </button>
            )}

            <button
              type="button"
              disabled={!item}
              onClick={() => item && onSplitItem(item.itemId)}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-[#E5E1D8] bg-[#FFFFFF] hover:bg-[#FAF9F6] text-[#57534E] disabled:opacity-40"
              title="Split 2-in-1 photo into Front + Back sides"
            >
              <Scissors className="w-3 h-3" />
              <span>Split 2-in-1</span>
            </button>

            {((recipe?.mode ?? baseMode) === 'photo' ||
              preset === 'passport-8up-4x6' ||
              preset === 'passport-bg-4x6') && (
              <button
                type="button"
                disabled={!item}
                onClick={() => setShowBiometricGuide((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors ${
                  showBiometricGuide
                    ? 'bg-[#ECFDF5] border-[#18181B] text-[#065F46]'
                    : 'bg-[#FFFFFF] border-[#E5E1D8] text-[#57534E] hover:bg-[#FAF9F6]'
                } disabled:opacity-40`}
                title="Toggle biometric passport crown (10%), eye-line (40%), and chin (70%) guides"
              >
                <ScanFace className="w-3 h-3" />
                <span>Eye/Head Guide</span>
              </button>
            )}

            <div className="h-4 w-px bg-[#E5E1D8]" />

            <button
              type="button"
              disabled={!item}
              onClick={() =>
                recipe &&
                onUpdateRecipe({
                  rotate90: (((recipe.rotate90 + 270) % 360) as 0 | 90 | 180 | 270),
                })
              }
              className="p-1.5 rounded border border-[#E5E1D8] bg-[#FFFFFF] hover:bg-[#FAF9F6] text-[#18181B] disabled:opacity-40"
              title="Rotate 90° Counter-Clockwise (Shift+R)"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!item}
              onClick={() =>
                recipe &&
                onUpdateRecipe({
                  rotate90: (((recipe.rotate90 + 90) % 360) as 0 | 90 | 180 | 270),
                })
              }
              className="p-1.5 rounded border border-[#E5E1D8] bg-[#FFFFFF] hover:bg-[#FAF9F6] text-[#18181B] disabled:opacity-40"
              title="Rotate 90° Clockwise (R)"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!item}
              onClick={() => recipe && onUpdateRecipe({ flipH: !recipe.flipH })}
              className={`p-1.5 rounded border ${
                recipe?.flipH
                  ? 'bg-[#ECFDF5] border-[#18181B] text-[#065F46]'
                  : 'bg-[#FFFFFF] border-[#E5E1D8] text-[#18181B]'
              } disabled:opacity-40`}
              title="Flip Horizontal"
            >
              <FlipHorizontal2 className="w-3.5 h-3.5" />
            </button>

            <div className="h-4 w-px bg-[#E5E1D8]" />

            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
              className="p-1.5 rounded border border-[#E5E1D8] bg-[#FFFFFF] hover:bg-[#FAF9F6] text-[#18181B]"
              title="Zoom Out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] font-mono font-medium text-[#57534E] w-10 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
              className="p-1.5 rounded border border-[#E5E1D8] bg-[#FFFFFF] hover:bg-[#FAF9F6] text-[#18181B]"
              title="Zoom In"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="px-2 py-1 text-[11px] font-medium rounded border border-[#E5E1D8] bg-[#FFFFFF] hover:bg-[#FAF9F6] text-[#57534E]"
              title="Reset Zoom"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-medium text-[#57534E]">
              {paperInfo.label} · 300 DPI
            </span>
            <button
              type="button"
              onClick={onRefreshSheetPreview}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-[#E5E1D8] bg-[#FFFFFF] hover:bg-[#FAF9F6] text-[#18181B]"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Refresh Preview</span>
            </button>
          </div>
        )}
      </div>

      {/* Main Desk Backdrop + Paper Canvas */}
      <div className="flex-1 min-h-0 min-w-0 overflow-auto p-4 lg:p-6 flex flex-col items-center justify-center relative">
        {viewMode === 'sheet' ? (
          /* SHEET PRINT PREVIEW */
          <div className="flex flex-col items-center justify-center w-full h-full">
            {sheetPreviewLoading ? (
              <div className="bg-[#FFFFFF] border border-[#E5E1D8] rounded-lg p-10 shadow-sm flex flex-col items-center gap-3">
                <Loader2 className="w-8 h-8 text-[#18181B] animate-spin" />
                <p className="text-sm font-semibold text-[#18181B]">
                  Rendering 300 DPI Print Sheet...
                </p>
                <p className="text-xs text-[#57534E]">
                  Applying margins, N-up grid, and vector cut marks
                </p>
              </div>
            ) : sheetPreviewError ? (
              <div className="bg-[#FFFFFF] border border-[#FECACA] rounded-lg p-8 shadow-sm text-center max-w-md">
                <p className="text-sm font-semibold text-[#DC2626]">
                  Could not render sheet preview
                </p>
                <p className="text-xs text-[#57534E] mt-1">{sheetPreviewError}</p>
                <button
                  type="button"
                  onClick={onRefreshSheetPreview}
                  className="mt-4 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#18181B] text-white"
                >
                  Retry Render
                </button>
              </div>
            ) : sheetPreviewUrl ? (
              <div className="bg-[#FFFFFF] border border-[#D6D1C7] shadow-md rounded-sm p-2 max-h-full max-w-full flex items-center justify-center">
                <img
                  src={sheetPreviewUrl}
                  alt="300 DPI Sheet Print Preview"
                  className="max-h-[calc(100vh-14rem)] max-w-full object-contain bg-[#FFFFFF]"
                />
              </div>
            ) : (
              <div className="bg-[#FFFFFF] border border-[#E5E1D8] rounded-lg p-10 shadow-sm text-center">
                <p className="text-sm font-semibold text-[#18181B]">
                  Upload at least one file to preview the 300 DPI print sheet
                </p>
              </div>
            )}
          </div>
        ) : !item ? (
          /* EMPTY CANVAS STATE */
          <div className="bg-[#FFFFFF] border border-[#E5E1D8] rounded-xl shadow-sm p-10 max-w-lg text-center">
            <div className="w-12 h-12 rounded-full bg-[#ECFDF5] text-[#18181B] flex items-center justify-center mx-auto mb-3">
              <Sparkles className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-[#18181B]">
              Ready for Customer File Intake
            </h3>
            <p className="text-xs text-[#57534E] mt-1.5 leading-relaxed">
              Drop a document, ID card (Front + Back), or portrait photo into the Input Tray,
              paste from WhatsApp Web with <kbd className="px-1.5 py-0.5 bg-[#F4F2EC] border border-[#E5E1D8] rounded font-mono">Ctrl+V</kbd>, or click <strong>QR Upload</strong> for walk-in phone transfer.
            </p>
          </div>
        ) : (
          /* EDIT VIEW: PAPER-WHITE STAGE */
          <div className="relative flex flex-col items-center justify-center w-full max-w-full max-h-full min-h-0">
            {/* Momentary Before Indicator */}
            {holdBefore && (
              <div className="mb-2 px-3 py-1 rounded-full bg-[#18181B] text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm shrink-0">
                <Eye className="w-3.5 h-3.5" />
                <span>BEFORE (Original Unprocessed)</span>
              </div>
            )}

            <div
              className="bg-[#FFFFFF] border border-[#E5E1D8] shadow-md p-4 rounded-sm overflow-auto max-w-full flex items-center justify-center"
              style={{ maxHeight: 'calc(100vh - 15.5rem)' }}
            >
              <div
                ref={stageRef}
                onPointerDown={(e) => {
                  if (!maskMode) return;
                  e.preventDefault();
                  const pt = toNormalized(e.clientX, e.clientY);
                  maskStartRef.current = pt;
                  const initDraft = { x: pt.x, y: pt.y, w: 0, h: 0 };
                  draftMaskRef.current = initDraft;
                  setDraftMask(initDraft);
                }}
                className={`relative inline-block select-none ${
                  maskMode ? 'cursor-crosshair' : ''
                }`}
                style={{
                  transform: transformStyle,
                  transformOrigin: 'center center',
                  transition: 'transform 120ms ease-out',
                }}
              >
                {/* Primary Image */}
                <img
                  src={activeDisplaySrc}
                  alt={item.filename}
                  draggable={false}
                  style={{
                    filter: recipe ? getPreviewCssFilter(recipe, !isShowingRaw) : 'none',
                  }}
                  className="max-h-[calc(100vh-18.5rem)] max-w-full w-auto h-auto object-contain block bg-[#FFFFFF]"
                />

                {/* Biometric Passport Eye/Head Guide Overlay */}
                {showBiometricGuide &&
                  !holdBefore &&
                  ((recipe?.mode ?? baseMode) === 'photo' ||
                    preset === 'passport-8up-4x6' ||
                    preset === 'passport-bg-4x6') && (
                    <div
                      className="absolute pointer-events-none z-20"
                      style={
                        showHandles && !isQuadMode
                          ? {
                              left: `${crop.x * 100}%`,
                              top: `${crop.y * 100}%`,
                              width: `${crop.w * 100}%`,
                              height: `${crop.h * 100}%`,
                            }
                          : { inset: 0 }
                      }
                    >
                      <div
                        className="absolute left-0 right-0 border-t border-dashed border-[#18181B]"
                        style={{ top: '10%' }}
                      >
                        <span className="ml-1.5 px-1 bg-[#FFFFFF]/90 text-[9px] font-bold text-[#065F46] rounded">
                          Crown 10%
                        </span>
                      </div>
                      <div
                        className="absolute left-0 right-0 border-t-2 border-dashed border-[#10B981]"
                        style={{ top: '40%' }}
                      >
                        <span className="ml-1.5 px-1 bg-[#FFFFFF]/90 text-[9px] font-bold text-[#047857] rounded">
                          Eye Line 40%
                        </span>
                      </div>
                      <div
                        className="absolute left-0 right-0 border-t border-dashed border-[#18181B]"
                        style={{ top: '70%' }}
                      >
                        <span className="ml-1.5 px-1 bg-[#FFFFFF]/90 text-[9px] font-bold text-[#065F46] rounded">
                          Chin 70%
                        </span>
                      </div>
                      <div
                        className="absolute left-1/2 -translate-x-1/2 rounded-full border border-dashed border-[#18181B]/60"
                        style={{ top: '10%', width: '54%', height: '60%' }}
                      />
                    </div>
                  )}

                {/* Split Before/After Curtain */}
                {splitCompare && !holdBefore && hasProcessed && (
                  <>
                    <div
                      className="absolute inset-0 overflow-hidden pointer-events-none"
                      style={{
                        clipPath: `inset(0 ${(1 - splitPos) * 100}% 0 0)`,
                      }}
                    >
                      <img
                        src={rawSrc}
                        alt="Before"
                        draggable={false}
                        className="w-full h-full object-contain block"
                      />
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-[#FFFFFF]/90 border border-[#E5E1D8] text-[10px] font-bold text-[#18181B]">
                        BEFORE
                      </span>
                    </div>
                    <span className="absolute top-2 right-2 px-2 py-0.5 rounded bg-[#18181B]/90 text-[10px] font-bold text-white pointer-events-none">
                      AFTER
                    </span>
                    {/* Draggable Divider Line */}
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        draggingSplitRef.current = true;
                      }}
                      style={{ left: `${splitPos * 100}%` }}
                      className="absolute top-0 bottom-0 w-0.5 bg-[#18181B] cursor-ew-resize z-20"
                    >
                      <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-[#18181B] text-white border-2 border-white shadow flex items-center justify-center text-[10px] font-bold">
                        ↔
                      </div>
                    </div>
                  </>
                )}

                {/* Committed Privacy Redaction Overlays (live before/during Cloud AI apply) */}
                {!holdBefore &&
                  (recipe?.redactions ?? []).map((box, idx) => (
                    <div
                      key={`redaction-${idx}`}
                      data-testid="privacy-redaction-overlay"
                      style={{
                        left: `${box.x * 100}%`,
                        top: `${box.y * 100}%`,
                        width: `${box.w * 100}%`,
                        height: `${box.h * 100}%`,
                      }}
                      className="absolute bg-[#18181B]/85 border border-[#18181B] pointer-events-none z-30"
                    />
                  ))}

                {/* Privacy Redaction Draft Overlay */}
                {draftMask && (
                  <div
                    data-testid="privacy-redaction-draft"
                    style={{
                      left: `${draftMask.x * 100}%`,
                      top: `${draftMask.y * 100}%`,
                      width: `${draftMask.w * 100}%`,
                      height: `${draftMask.h * 100}%`,
                    }}
                    className="absolute bg-[#18181B]/85 border-2 border-dashed border-[#18181B] pointer-events-none z-30"
                  />
                )}

                {/* 4-Corner Perspective Pins (Doc / ID mode) */}
                {showHandles && !splitCompare && !holdBefore && isQuadMode && (
                  <svg
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className="absolute inset-0 w-full h-full pointer-events-none z-10"
                  >
                    <polygon
                      points={quad.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
                      fill="rgba(37, 99, 235, 0.08)"
                      stroke="#18181B"
                      strokeWidth="0.6"
                      strokeDasharray="1.8 1.2"
                    />
                  </svg>
                )}

                {showHandles &&
                  !splitCompare &&
                  !holdBefore &&
                  isQuadMode &&
                  quad.map((pt, idx) => (
                    <button
                      key={idx}
                      type="button"
                      aria-label={`Corner pin ${idx + 1}`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        draggingPinRef.current = idx;
                      }}
                      style={{
                        left: `${pt.x * 100}%`,
                        top: `${pt.y * 100}%`,
                      }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-[#FFFFFF] border-2 border-[#18181B] shadow cursor-grab active:cursor-grabbing z-20 hover:scale-110 transition-transform"
                    />
                  ))}

                {/* Aspect-Locked Crop Box (Photo mode) */}
                {showHandles && !splitCompare && !holdBefore && !isQuadMode && (
                  <div
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      const pt = toNormalized(e.clientX, e.clientY);
                      draggingCropRef.current = 'move';
                      dragStartRef.current = { x: pt.x, y: pt.y, crop: { ...crop } };
                    }}
                    style={{
                      left: `${crop.x * 100}%`,
                      top: `${crop.y * 100}%`,
                      width: `${crop.w * 100}%`,
                      height: `${crop.h * 100}%`,
                    }}
                    className="absolute border-2 border-[#18181B] bg-[#18181B]/5 cursor-move z-20"
                  >
                    {/* Passport Head/Eye Guide Overlay */}
                    {(preset === 'passport-8up-4x6' || preset === 'passport-bg-4x6') && (
                      <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
                        <div className="w-[56%] h-[68%] rounded-full border border-dashed border-[#18181B]/70" />
                        <div className="absolute top-[42%] left-2 right-2 border-t border-dashed border-[#18181B]/60" />
                      </div>
                    )}

                    {/* 4 Corner Resize Handles */}
                    {(['nw', 'ne', 'se', 'sw'] as const).map((corner) => {
                      const posClass =
                        corner === 'nw'
                          ? '-top-1.5 -left-1.5 cursor-nwse-resize'
                          : corner === 'ne'
                            ? '-top-1.5 -right-1.5 cursor-nesw-resize'
                            : corner === 'se'
                              ? '-bottom-1.5 -right-1.5 cursor-nwse-resize'
                              : '-bottom-1.5 -left-1.5 cursor-nesw-resize';
                      return (
                        <div
                          key={corner}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            const pt = toNormalized(e.clientX, e.clientY);
                            draggingCropRef.current = corner;
                            dragStartRef.current = { x: pt.x, y: pt.y, crop: { ...crop } };
                          }}
                          className={`absolute w-3.5 h-3.5 rounded-sm bg-[#FFFFFF] border-2 border-[#18181B] shadow ${posClass}`}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Micro-Straighten ±15° Bar under Canvas */}
            {recipe && (
              <div className="mt-3 bg-[#FFFFFF] border border-[#E5E1D8] rounded-lg px-3 py-1.5 shadow-sm flex items-center gap-3">
                <span className="text-[11px] font-semibold text-[#57534E]">
                  Straighten (±15°)
                </span>
                <input
                  type="range"
                  min={-15}
                  max={15}
                  step={0.5}
                  value={recipe.straightenDeg}
                  onChange={(e) =>
                    onUpdateRecipe({ straightenDeg: Number(e.target.value) }, false)
                  }
                  onPointerUp={() => onApplyGeometry()}
                  onKeyUp={(e) => {
                    if (
                      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(
                        e.key
                      )
                    ) {
                      onApplyGeometry();
                    }
                  }}
                  className="studio-slider w-40"
                />
                <span className="text-[11px] font-mono font-semibold text-[#18181B] w-11 text-right">
                  {recipe.straightenDeg > 0 ? `+${recipe.straightenDeg}°` : `${recipe.straightenDeg}°`}
                </span>
                {recipe.straightenDeg !== 0 && (
                  <button
                    type="button"
                    onClick={() => onUpdateRecipe({ straightenDeg: 0 }, true)}
                    className="text-[11px] font-medium text-[#18181B] hover:underline"
                  >
                    Reset
                  </button>
                )}
                <span className="hidden md:inline text-[11px] text-[#78716C] border-l border-[#E5E1D8] pl-3">
                  Hold <kbd className="px-1 py-0.5 bg-[#F4F2EC] border border-[#E5E1D8] rounded font-mono text-[10px]">Space</kbd> for Before
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
};
