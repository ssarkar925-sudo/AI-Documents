import React from 'react';
import { AlertCircle, ArrowUpDown, Check, CreditCard, FileDown, Loader2, RotateCcw, Sparkles } from 'lucide-react';
import {
  AiBgReplace,
  CollageOptions,
  DocOutputMode,
  FormalAttire,
  PageLayoutMode,
  PaperSize,
  PassportSize,
  PipelineRecipe,
  PresetId,
  SheetConfig,
  WatermarkMode,
} from '../types';
import { COLLAGE_TEMPLATES, PRESET_CATALOG } from '../presets';

export interface PortalPresetOption {
  label: string;
  targetMaxKb: number;
  targetWidthPx?: number;
  targetHeightPx?: number;
  isSignature?: boolean;
}

const PORTAL_PRESETS: PortalPresetOption[] = [
  { label: 'Photo 20 KB', targetMaxKb: 20, targetWidthPx: 240, targetHeightPx: 300 },
  { label: 'Photo 50 KB', targetMaxKb: 50, targetWidthPx: 400, targetHeightPx: 500 },
  { label: 'Doc 100 KB', targetMaxKb: 100 },
  { label: 'Doc 200 KB', targetMaxKb: 200 },
  { label: 'Sign 20 KB', targetMaxKb: 20, targetWidthPx: 300, targetHeightPx: 120, isSignature: true },
];

interface RightInspectorProps {
  preset: PresetId;
  recipe: PipelineRecipe;
  sheet: SheetConfig;
  hasItem: boolean;
  itemCount: number;
  isLowDpi: boolean;
  portalExporting: boolean;
  onSelectPreset: (presetId: PresetId) => void;
  onChangePassportSize: (size: PassportSize) => void;
  onToggleAadhaarCutout: (enabled: boolean) => void;
  onPortalExport: (opts: PortalPresetOption) => void;
  onUpdateRecipe: (patch: Partial<PipelineRecipe>, triggerProcess?: boolean) => void;
  onResetAdjustments: () => void;
  onApplyManualProcess: () => void;
  onUpdateSheet: (patch: Partial<SheetConfig>) => void;
  onSwapFrontBack: () => void;
}

const SLIDERS: Array<{
  key: keyof Pick<
    PipelineRecipe,
    'brightness' | 'contrast' | 'exposure' | 'saturation' | 'warmth' | 'deshadow' | 'sharpen'
  >;
  label: string;
  min: number;
  max: number;
}> = [
  { key: 'brightness', label: 'Brightness', min: -100, max: 100 },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100 },
  { key: 'exposure', label: 'Exposure', min: -100, max: 100 },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
  { key: 'warmth', label: 'Warmth', min: -100, max: 100 },
  { key: 'deshadow', label: 'De-Shadow', min: 0, max: 100 },
  { key: 'sharpen', label: 'Sharpen', min: 0, max: 100 },
];

export const RightInspector: React.FC<RightInspectorProps> = ({
  preset,
  recipe,
  sheet,
  hasItem,
  itemCount,
  isLowDpi,
  portalExporting,
  onSelectPreset,
  onChangePassportSize,
  onToggleAadhaarCutout,
  onPortalExport,
  onUpdateRecipe,
  onResetAdjustments,
  onApplyManualProcess,
  onUpdateSheet,
  onSwapFrontBack,
}) => {
  return (
    <aside className="w-72 xl:w-80 shrink-0 bg-[#F4F6FA] border-l border-[#DCE3EC] h-full overflow-y-auto flex flex-col gap-2 p-2">
      {/* Section 1: 1-Click Presets */}
      <section className="p-3 bg-[#FFFFFF] rounded-xl border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-[11px] font-bold uppercase tracking-wider text-[#0B1220]">
            1-Click Presets
          </h2>
          <span className="text-[10px] font-mono text-[#64748B]">Keys 1–7</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {PRESET_CATALOG.map((p) => {
            const active = preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectPreset(p.id)}
                title={p.description}
                className={`text-left px-2.5 py-2 rounded-lg border transition-all flex items-center justify-between gap-1 ${
                  active
                    ? 'bg-gradient-to-r from-[#2563EB] to-[#4F46E5] text-white border-transparent shadow-[0_2px_8px_rgba(37,99,235,0.28)]'
                    : 'bg-[#F8FAFC] hover:bg-[#EFF6FF]/70 hover:border-[#BFDBFE] text-[#0B1220] border-[#E2E8F0]'
                }`}
              >
                <span className="text-xs font-semibold truncate">{p.shortLabel}</span>
                {p.shortcut && (
                  <kbd
                    className={`px-1 py-0.5 rounded text-[10px] font-mono shrink-0 ${
                      active
                        ? 'bg-[#1D4ED8] text-white'
                        : 'bg-[#FFFFFF] text-[#475569] border border-[#E2E8F0]'
                    }`}
                  >
                    {p.shortcut}
                  </kbd>
                )}
              </button>
            );
          })}
        </div>

        {/* Passport Size Toggle (35x45mm vs US 2x2in) */}
        {(preset === 'passport-8up-4x6' || preset === 'passport-bg-4x6') && (
          <div className="mt-2.5 p-2 rounded-md bg-[#F8FAFC] border border-[#E2E8F0]">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-semibold text-[#0F172A]">
                Passport Size Standard
              </span>
              <span className="text-[10px] text-[#475569]">
                {sheet.passportSize === '2x2in' ? 'Auto 5×7" 6-up' : '4×6" 8-up'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1">
              {(['35x45mm', '2x2in'] as PassportSize[]).map((sz) => {
                const active = sheet.passportSize === sz;
                return (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => onChangePassportSize(sz)}
                    className={`py-1 px-2 rounded text-[11px] font-semibold border transition-colors ${
                      active
                        ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                        : 'bg-[#FFFFFF] border-[#E2E8F0] text-[#475569] hover:bg-[#F1F5F9]'
                    }`}
                  >
                    {sz === '35x45mm' ? '35×45 mm (8-up)' : 'US 2×2 in (6-up)'}
                  </button>
                );
              })}
            </div>
            {sheet.passportSize === '2x2in' && (
              <div className="mt-1.5 flex items-center gap-1 text-[10px] text-[#475569]">
                <span>Need 8-up? Switch Paper to</span>
                <button
                  type="button"
                  onClick={() => onUpdateSheet({ paper: 'A4', copies: 8 })}
                  className="text-[#2563EB] font-semibold hover:underline"
                >
                  A4
                </button>
                <span>or</span>
                <button
                  type="button"
                  onClick={() => onUpdateSheet({ paper: 'Letter', copies: 8 })}
                  className="text-[#2563EB] font-semibold hover:underline"
                >
                  Letter
                </button>
              </div>
            )}

            {/* 1-Click Passport Background Quick Pills */}
            <div className="mt-2 pt-2 border-t border-[#E2E8F0]">
              <span className="block text-[10px] font-semibold text-[#475569] mb-1">
                Background Color
              </span>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'white', label: 'White' },
                    { id: 'passport-blue', label: 'Blue' },
                    { id: 'light-gray', label: 'Gray' },
                    { id: 'none', label: 'Original' },
                  ] as Array<{ id: AiBgReplace; label: string }>
                ).map((bg) => {
                  const active = (recipe.aiBgReplace ?? 'none') === bg.id;
                  return (
                    <button
                      key={bg.id}
                      type="button"
                      onClick={() => onUpdateRecipe({ aiBgReplace: bg.id }, true)}
                      className={`py-1 rounded text-[10px] font-semibold border transition-colors ${
                        active
                          ? 'bg-[#2563EB] text-white border-[#2563EB]'
                          : 'bg-[#FFFFFF] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9]'
                      }`}
                    >
                      {bg.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 1-Click Formal Attire Quick Pills */}
            <div className="mt-2 pt-2 border-t border-[#E2E8F0]">
              <span className="block text-[10px] font-semibold text-[#475569] mb-1">
                Formal Attire
              </span>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'none', label: 'Original' },
                    { id: 'suit-tie', label: 'Suit & Tie' },
                    { id: 'blazer-shirt', label: 'Blazer' },
                    { id: 'white-collar', label: 'Collar' },
                  ] as Array<{ id: FormalAttire; label: string }>
                ).map((att) => {
                  const active = (recipe.formalAttire ?? 'none') === att.id;
                  return (
                    <button
                      key={att.id}
                      type="button"
                      onClick={() => onUpdateRecipe({ formalAttire: att.id }, true)}
                      className={`py-1 px-0.5 rounded text-[10px] font-semibold border transition-colors ${
                        active
                          ? 'bg-[#2563EB] text-white border-[#2563EB]'
                          : 'bg-[#FFFFFF] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9]'
                      }`}
                    >
                      {att.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Collage Layout Controls */}
        {preset === 'collage' && (() => {
          const collage: CollageOptions = sheet.collage ?? {
            template: '4-grid',
            orientation: 'portrait',
            gapMm: 3,
            bgColor: '#FFFFFF',
            fitMode: 'fill',
          };
          const updateCollage = (patch: Partial<CollageOptions>) =>
            onUpdateSheet({ collage: { ...collage, ...patch } });
          return (
            <div className="mt-2.5 p-2.5 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#0F172A]">
                  Collage Template
                </span>
                <span className="text-[10px] font-mono text-[#475569]">
                  {COLLAGE_TEMPLATES.find((t) => t.id === collage.template)?.cellCount ?? 4} photos
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {COLLAGE_TEMPLATES.map((tpl) => {
                  const active = collage.template === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      title={tpl.desc}
                      onClick={() => updateCollage({ template: tpl.id })}
                      className={`py-1 px-1 rounded text-[10px] font-semibold border transition-colors ${
                        active
                          ? 'bg-[#2563EB] text-white border-[#2563EB]'
                          : 'bg-[#FFFFFF] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9]'
                      }`}
                    >
                      {tpl.label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[#E2E8F0]">
                <div>
                  <span className="block text-[10px] font-semibold text-[#475569] mb-1">
                    Orientation
                  </span>
                  <div className="grid grid-cols-2 gap-0.5 bg-[#FFFFFF] p-0.5 rounded border border-[#E2E8F0]">
                    {(['portrait', 'landscape'] as const).map((ori) => (
                      <button
                        key={ori}
                        type="button"
                        onClick={() => updateCollage({ orientation: ori })}
                        className={`py-1 rounded text-[10px] font-semibold capitalize transition-colors ${
                          collage.orientation === ori
                            ? 'bg-[#2563EB] text-white'
                            : 'text-[#475569] hover:bg-[#F1F5F9]'
                        }`}
                      >
                        {ori === 'portrait' ? 'Portrait' : 'Land.'}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="block text-[10px] font-semibold text-[#475569] mb-1">
                    Photo Fit
                  </span>
                  <div className="grid grid-cols-2 gap-0.5 bg-[#FFFFFF] p-0.5 rounded border border-[#E2E8F0]">
                    {(['fit', 'fill'] as const).map((fm) => (
                      <button
                        key={fm}
                        type="button"
                        onClick={() => updateCollage({ fitMode: fm })}
                        className={`py-1 rounded text-[10px] font-semibold capitalize transition-colors ${
                          collage.fitMode === fm
                            ? 'bg-[#2563EB] text-white'
                            : 'text-[#475569] hover:bg-[#F1F5F9]'
                        }`}
                      >
                        {fm}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[10px] mb-1">
                  <span className="font-semibold text-[#475569]">Gap</span>
                  <span className="font-mono text-[#0F172A]">{collage.gapMm} mm</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={8}
                  step={0.5}
                  value={collage.gapMm}
                  onChange={(e) => updateCollage({ gapMm: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>

              <div>
                <span className="block text-[10px] font-semibold text-[#475569] mb-1">
                  Background
                </span>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { value: '#FFFFFF', label: 'White' },
                      { value: '#FDF8F0', label: 'Cream' },
                      { value: '#F1F5F9', label: 'Light Gray' },
                    ] as Array<{ value: CollageOptions['bgColor']; label: string }>
                  ).map((bg) => {
                    const active = collage.bgColor === bg.value;
                    return (
                      <button
                        key={bg.value}
                        type="button"
                        onClick={() => updateCollage({ bgColor: bg.value })}
                        className={`inline-flex items-center justify-center gap-1 py-1 px-1 rounded text-[10px] font-semibold border transition-colors ${
                          active
                            ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                            : 'bg-[#FFFFFF] border-[#E2E8F0] text-[#475569] hover:bg-[#F1F5F9]'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-[#CBD5E1] shrink-0"
                          style={{ backgroundColor: bg.value }}
                        />
                        <span className="truncate">{bg.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })()}

        {/* Aadhaar Card Only (CR80) Toggle for ID workflows */}
        {(recipe.mode === 'id' ||
          preset === 'aadhaar-pan-a4' ||
          preset === 'id-fb-a4' ||
          preset === 'id-fb-4x6') && (
          <label className="mt-2.5 p-2 rounded-md bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-between gap-2 cursor-pointer">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#1D4ED8]">
              <CreditCard className="w-3.5 h-3.5 shrink-0" />
              <span>Aadhaar Card Only (CR80)</span>
            </span>
            <input
              type="checkbox"
              checked={Boolean(recipe.aadhaarCutoutOnly)}
              onChange={(e) => onToggleAadhaarCutout(e.target.checked)}
              className="rounded border-[#93C5FD] text-[#2563EB] focus:ring-[#2563EB]"
            />
          </label>
        )}
      </section>

      {/* Section 2: Quick Adjust & Cloud AI */}
      <section className="p-3 space-y-3 bg-[#FFFFFF] rounded-xl border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F172A]">
            Quick Adjust & Cloud AI
          </h2>
          <button
            type="button"
            onClick={onResetAdjustments}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#475569] hover:text-[#0F172A]"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        </div>

        {/* Sliders */}
        <div className="space-y-2 bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-2.5">
          {SLIDERS.map(({ key, label, min, max }) => {
            const val = recipe[key];
            return (
              <div key={key} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-[#0F172A]">{label}</span>
                  <span className="font-mono text-[#475569] w-9 text-right">
                    {val > 0 && min < 0 ? `+${val}` : val}
                  </span>
                </div>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={1}
                  value={val}
                  onChange={(e) => onUpdateRecipe({ [key]: Number(e.target.value) }, false)}
                  onPointerUp={() => hasItem && onApplyManualProcess()}
                  onKeyUp={(e) => {
                    if (
                      hasItem &&
                      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(
                        e.key
                      )
                    ) {
                      onApplyManualProcess();
                    }
                  }}
                  className="studio-slider w-full"
                />
              </div>
            );
          })}
        </div>

        {/* Output Mode */}
        <div>
          <label className="block text-[11px] font-semibold text-[#0F172A] mb-1">
            Output Color Mode
          </label>
          <div className="grid grid-cols-3 gap-1 bg-[#FFFFFF] p-1 rounded-md border border-[#E2E8F0]">
            {(
              [
                { id: 'color-preserve', label: 'Color' },
                { id: 'grayscale', label: 'Grayscale' },
                { id: 'bw-binarized', label: 'B&W' },
              ] as Array<{ id: DocOutputMode; label: string }>
            ).map((opt) => {
              const active = recipe.docMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateRecipe({ docMode: opt.id }, true)}
                  className={`py-1 px-1.5 rounded text-[11px] font-semibold transition-colors ${
                    active
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[#475569] hover:bg-[#F1F5F9]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Cloud AI Toggles */}
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-2.5 space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#0F172A]">
            <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>Cloud AI Controls</span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => onUpdateRecipe({ aiEnhance: !recipe.aiEnhance }, true)}
              className={`px-2 py-1.5 rounded border text-[11px] font-semibold flex items-center justify-between ${
                recipe.aiEnhance
                  ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                  : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
              }`}
            >
              <span>AI Enhance</span>
              {recipe.aiEnhance && <Check className="w-3 h-3" />}
            </button>

            <button
              type="button"
              onClick={() => onUpdateRecipe({ aiUpscale: !recipe.aiUpscale }, true)}
              className={`px-2 py-1.5 rounded border text-[11px] font-semibold flex items-center justify-between ${
                recipe.aiUpscale
                  ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                  : isLowDpi
                    ? 'bg-[#FFFBEB] border-[#F59E0B] text-[#B45309]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
              }`}
            >
              <span>AI Upscale</span>
              {recipe.aiUpscale && <Check className="w-3 h-3" />}
            </button>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#475569] mb-1">
              AI Background Replace
            </label>
            <div className="grid grid-cols-4 gap-1">
              {(
                [
                  { id: 'none', label: 'None' },
                  { id: 'white', label: 'White' },
                  { id: 'light-gray', label: 'Gray' },
                  { id: 'passport-blue', label: 'Blue' },
                ] as Array<{ id: AiBgReplace; label: string }>
              ).map((bg) => {
                const active = (recipe.aiBgReplace ?? 'none') === bg.id;
                return (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() => onUpdateRecipe({ aiBgReplace: bg.id }, true)}
                    className={`py-1 rounded text-[10px] font-semibold border transition-colors ${
                      active
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9]'
                    }`}
                  >
                    {bg.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#475569] mb-1">
              Watermark Stamp
            </label>
            <div className="grid grid-cols-4 gap-1">
              {(
                [
                  { id: 'none', label: 'None' },
                  { id: 'copy-only', label: 'Copy' },
                  { id: 'self-attested', label: 'Attest' },
                  { id: 'draft', label: 'Draft' },
                ] as Array<{ id: WatermarkMode; label: string }>
              ).map((wm) => {
                const active = (recipe.watermark ?? 'none') === wm.id;
                return (
                  <button
                    key={wm.id}
                    type="button"
                    onClick={() => onUpdateRecipe({ watermark: wm.id }, true)}
                    className={`py-1 rounded text-[10px] font-semibold border transition-colors ${
                      active
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9]'
                    }`}
                  >
                    {wm.label}
                  </button>
                );
              })}
            </div>
          </div>

          {(preset === 'passport-8up-4x6' || preset === 'passport-bg-4x6') &&
            (recipe.aiUpscale || (recipe.aiBgReplace && recipe.aiBgReplace !== 'none')) && (
              <div className="flex items-start gap-1.5 p-1.5 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[10px] text-[#92400E]">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Biometric notice: verify hair edges & unaltered facial features for official passport submissions.
                </span>
              </div>
            )}

          <button
            type="button"
            disabled={!hasItem}
            onClick={onApplyManualProcess}
            className="w-full py-1.5 rounded-md bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] border border-[#BFDBFE] text-xs font-semibold disabled:opacity-45"
          >
            Apply to Cloud AI
          </button>
        </div>
      </section>

      {/* Section 3: Sheet Layout Controls */}
      <section className="p-3 space-y-2.5 bg-[#FFFFFF] rounded-xl border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F172A]">
          Sheet Layout (300 DPI)
        </h2>

        {/* Page Alignment (Auto / Single / Side-by-Side / Up & Down) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-medium text-[#475569]">
              Page Alignment
            </label>
            {itemCount >= 2 && (
              <button
                type="button"
                onClick={onSwapFrontBack}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#E2E8F0] hover:border-[#BFDBFE] text-[10px] font-semibold text-[#1D4ED8] transition-colors"
                title="Swap Front and Back slots"
              >
                <ArrowUpDown className="w-3 h-3" />
                <span>Swap Front ↔ Back</span>
              </button>
            )}
          </div>
          <div className="grid grid-cols-4 gap-1 bg-[#F8FAFC] p-0.5 rounded-md border border-[#E2E8F0]">
            {(
              [
                { id: 'auto', label: 'Auto' },
                { id: 'single-side', label: 'Single' },
                { id: 'side-by-side', label: 'Side-by-Side' },
                { id: 'up-down', label: 'Up & Down' },
              ] as Array<{ id: PageLayoutMode; label: string }>
            ).map((opt) => {
              const active =
                sheet.pageLayout === opt.id ||
                (opt.id === 'up-down' && sheet.pageLayout === 'both-sides');
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateSheet({ pageLayout: opt.id })}
                  className={`py-1 px-1 rounded text-[10px] font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#FFFFFF] text-[#2563EB] shadow-sm border border-[#E2E8F0]'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] font-medium text-[#475569] mb-1">
              Paper Size
            </label>
            <select
              value={sheet.paper}
              onChange={(e) => onUpdateSheet({ paper: e.target.value as PaperSize })}
              className="w-full rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1.5 text-xs font-semibold text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
            >
              <option value="A4">A4 (210×297mm)</option>
              <option value="4x6">4×6 in</option>
              <option value="5x7">5×7 in</option>
              <option value="Letter">Letter (8.5×11")</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#475569] mb-1">
              Copies (N-up)
            </label>
            <select
              value={sheet.copies}
              onChange={(e) =>
                onUpdateSheet({ copies: Number(e.target.value) as SheetConfig['copies'] })
              }
              className="w-full rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1.5 text-xs font-semibold text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
            >
              {[1, 2, 4, 6, 8, 9].map((n) => (
                <option key={n} value={n}>
                  {n}-up
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-[#475569] font-medium">Margin</span>
              <span className="font-mono text-[#0F172A]">{sheet.marginMm} mm</span>
            </div>
            <input
              type="range"
              min={0}
              max={15}
              step={1}
              value={sheet.marginMm}
              onChange={(e) => onUpdateSheet({ marginMm: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-[#475569] font-medium">Bleed</span>
              <span className="font-mono text-[#0F172A]">{sheet.bleedMm} mm</span>
            </div>
            <input
              type="range"
              min={0}
              max={3}
              step={0.5}
              value={sheet.bleedMm}
              onChange={(e) => onUpdateSheet({ bleedMm: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <label className="inline-flex items-center gap-1.5 text-xs text-[#0F172A] cursor-pointer">
            <input
              type="checkbox"
              checked={sheet.cutMarks}
              onChange={(e) => onUpdateSheet({ cutMarks: e.target.checked })}
              className="rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB]"
            />
            <span>Cut Marks</span>
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs text-[#0F172A] cursor-pointer">
            <input
              type="checkbox"
              checked={sheet.borderless}
              onChange={(e) => onUpdateSheet({ borderless: e.target.checked })}
              className="rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB]"
            />
            <span>Borderless</span>
          </label>

          {itemCount >= 2 && (
            <label className="inline-flex items-center gap-1.5 text-xs text-[#0F172A] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(sheet.pack2UpPerSheet)}
                onChange={(e) => onUpdateSheet({ pack2UpPerSheet: e.target.checked })}
                className="rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB]"
              />
              <span>2 Pages / Sheet</span>
            </label>
          )}

          <div className="ml-auto inline-flex rounded border border-[#E2E8F0] bg-[#F8FAFC] p-0.5">
            {(['fit', 'fill'] as const).map((fm) => (
              <button
                key={fm}
                type="button"
                onClick={() => onUpdateSheet({ fitMode: fm })}
                className={`px-2 py-0.5 text-[11px] font-semibold rounded capitalize ${
                  sheet.fitMode === fm
                    ? 'bg-[#FFFFFF] text-[#2563EB] shadow-sm'
                    : 'text-[#475569]'
                }`}
              >
                {fm}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Section 4: Portal Ready (KB) Optimizer */}
      <section className="p-3 space-y-2 bg-[#FFFFFF] rounded-xl border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F172A]">
            Portal Ready (KB)
          </h2>
          {portalExporting && (
            <Loader2 className="w-3.5 h-3.5 text-[#2563EB] animate-spin" />
          )}
        </div>
        <p className="text-[10px] text-[#475569]">
          1-click compressed JPEG for govt/exam forms
        </p>
        <div className="flex flex-wrap gap-1.5">
          {PORTAL_PRESETS.map((opt) => (
            <button
              key={opt.label}
              type="button"
              disabled={!hasItem || portalExporting}
              onClick={() => onPortalExport(opt)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] text-[11px] font-semibold text-[#0F172A] hover:text-[#1D4ED8] transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <FileDown className="w-3 h-3 text-[#2563EB]" />
              <span>{opt.label}</span>
            </button>
          ))}
        </div>
      </section>
    </aside>
  );
};
