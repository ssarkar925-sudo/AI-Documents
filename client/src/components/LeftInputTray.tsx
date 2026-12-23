import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  FileImage,
  Loader2,
  Plus,
  QrCode,
  Scissors,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import { BaseMode, DpiStatus, JobItem, PaperSize, PassportSize, PresetId, SampleType, SlotType } from '../types';
import { estimateEffectiveDpi } from '../presets';

interface LeftInputTrayProps {
  items: JobItem[];
  activeItemId: string | null;
  baseMode: BaseMode;
  preset: PresetId;
  paper: PaperSize;
  passportSize: PassportSize;
  onSelectItem: (itemId: string) => void;
  onAssignSlot: (itemId: string, slot: SlotType | undefined) => void;
  onSplitItem: (itemId: string) => void;
  onRemoveItem: (itemId: string) => void;
  onDropFiles: (files: File[]) => void;
  onOpenFiles: () => void;
  onOpenQrModal: () => void;
  onLoadSample?: (sampleType: SampleType) => void;
  loadingSample?: boolean;
}

function DpiBadge({ dpi, status }: { dpi: number; status: DpiStatus }) {
  if (status === 'ok') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0]">
        <CheckCircle2 className="w-2.5 h-2.5" />
        OK {dpi > 0 ? `· ${dpi} DPI` : ''}
      </span>
    );
  }
  if (status === 'warn') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]">
        <AlertTriangle className="w-2.5 h-2.5" />
        Warn {dpi > 0 ? `· ${dpi} DPI` : ''}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]">
      <AlertTriangle className="w-2.5 h-2.5" />
      Low {dpi > 0 ? `· ${dpi} DPI` : ''}
    </span>
  );
}

export const LeftInputTray: React.FC<LeftInputTrayProps> = ({
  items,
  activeItemId,
  baseMode,
  preset,
  paper,
  passportSize,
  onSelectItem,
  onAssignSlot,
  onSplitItem,
  onRemoveItem,
  onDropFiles,
  onOpenFiles,
  onOpenQrModal,
  onLoadSample,
  loadingSample = false,
}) => {
  const [dragOver, setDragOver] = useState(false);

  const showIdSlots =
    baseMode === 'id' ||
    baseMode === 'doc' ||
    preset === 'id-fb-a4' ||
    preset === 'id-fb-4x6' ||
    preset === 'doc-clean-a4' ||
    preset === 'doc-color-a4';

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length > 0) {
      onDropFiles(files);
    }
  };

  return (
    <aside
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`w-60 xl:w-64 shrink-0 bg-[#F8FAFC] border-r border-[#DCE3EC] flex flex-col h-full transition-colors ${
        dragOver ? 'bg-[#EFF6FF] ring-2 ring-inset ring-[#2563EB]' : ''
      }`}
    >
      {/* Tray Header */}
      <div className="px-3 py-2.5 border-b border-[#E2E8F0] bg-[#FFFFFF] flex items-center justify-between">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F172A]">
            Input Tray
          </h2>
          <p className="text-[11px] text-[#475569]">
            {items.length} {items.length === 1 ? 'file' : 'files'} in job
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenFiles}
            className="p-1.5 rounded-md bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E2E8F0] text-[#0F172A]"
            title="Add files (Ctrl+O)"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onOpenQrModal}
            className="p-1.5 rounded-md bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] text-[#2563EB]"
            title="Phone QR Upload (Q)"
          >
            <QrCode className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* File List or Empty Dropzone */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {items.length === 0 ? (
          <div className="space-y-2.5">
            <div
              onClick={onOpenFiles}
              className="h-52 rounded-xl border-2 border-dashed border-[#CBD5E1] hover:border-[#2563EB] bg-[#FFFFFF] hover:bg-[#F8FBFF] p-4 flex flex-col items-center justify-center text-center cursor-pointer transition-all shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
            >
              <div className="w-11 h-11 rounded-2xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center mb-2.5">
                <UploadCloud className="w-5 h-5" />
              </div>
              <p className="text-xs font-bold text-[#0B1220]">
                Drop customer files here
              </p>
              <p className="text-[11px] text-[#475569] mt-1 leading-relaxed">
                Click to browse, press <kbd className="px-1 py-0.5 bg-[#F1F5F9] border border-[#E2E8F0] rounded text-[10px]">Ctrl+V</kbd> to paste, or press <kbd className="px-1 py-0.5 bg-[#F1F5F9] border border-[#E2E8F0] rounded text-[10px]">Q</kbd> for Phone QR.
              </p>
            </div>

            {onLoadSample && (
              <div className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] p-2.5 space-y-1.5">
                <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#475569]">
                  <Sparkles className="w-3 h-3 text-[#2563EB]" />
                  <span>Try 1-Click Sample</span>
                </div>
                <div className="grid grid-cols-1 gap-1">
                  <button
                    type="button"
                    disabled={loadingSample}
                    onClick={() => onLoadSample('document')}
                    className="w-full text-left px-2 py-1.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] text-[11px] font-medium text-[#0F172A] disabled:opacity-50"
                  >
                    Sample Document (A4)
                  </button>
                  <button
                    type="button"
                    disabled={loadingSample}
                    onClick={() => onLoadSample('id-pair')}
                    className="w-full text-left px-2 py-1.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] text-[11px] font-medium text-[#0F172A] disabled:opacity-50"
                  >
                    Sample ID Card (Front + Back)
                  </button>
                  <button
                    type="button"
                    disabled={loadingSample}
                    onClick={() => onLoadSample('passport')}
                    className="w-full text-left px-2 py-1.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] text-[11px] font-medium text-[#0F172A] disabled:opacity-50"
                  >
                    Sample Passport Photo
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          items.map((item, idx) => {
            const isSelected = item.itemId === activeItemId;
            const est = estimateEffectiveDpi(
              item.width,
              item.height,
              paper,
              preset,
              passportSize
            );
            const effectiveDpi = item.effectiveDpi ?? est.effectiveDpi;
            const dpiStatus = item.dpiStatus ?? est.status;
            const thumbSrc = item.processedProxyUrl || item.proxyUrl;

            return (
              <div
                key={item.itemId}
                onClick={() => onSelectItem(item.itemId)}
                className={`group rounded-xl border p-2 cursor-pointer transition-all bg-[#FFFFFF] ${
                  isSelected
                    ? 'border-[#2563EB] ring-1 ring-[#2563EB]/30 shadow-[0_3px_10px_rgba(37,99,235,0.12)]'
                    : 'border-[#E2E8F0] hover:border-[#CBD5E1] hover:shadow-[0_2px_6px_rgba(15,23,42,0.05)]'
                }`}
              >
                <div className="flex items-start gap-2">
                  {/* Thumbnail */}
                  <div className="w-12 h-14 rounded bg-[#F1F5F9] border border-[#E2E8F0] shrink-0 overflow-hidden flex items-center justify-center">
                    {thumbSrc ? (
                      <img
                        src={thumbSrc}
                        alt={item.filename}
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <FileImage className="w-5 h-5 text-[#94A3B8]" />
                    )}
                  </div>

                  {/* Details */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-1">
                      <span
                        className="text-xs font-semibold text-[#0F172A] truncate"
                        title={item.filename}
                      >
                        {idx + 1}. {item.filename}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveItem(item.itemId);
                        }}
                        className="opacity-60 hover:opacity-100 text-[#475569] hover:text-[#DC2626] p-0.5"
                        title="Remove from job view"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="text-[10px] text-[#475569] mt-0.5 font-mono">
                      {item.width > 0 && item.height > 0
                        ? `${item.width} × ${item.height} px`
                        : 'Measuring...'}
                    </div>

                    {/* Cloud Status & DPI Badges */}
                    <div className="flex flex-wrap items-center gap-1 mt-1.5">
                      {item.cloudState === 'processing' || item.cloudState === 'uploading' ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]">
                          <Loader2 className="w-2.5 h-2.5 animate-spin" />
                          {item.cloudState === 'uploading' ? 'Uploading' : 'Cloud AI...'}
                        </span>
                      ) : item.cloudState === 'error' ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA]">
                          Error
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-[#F8FAFC] text-[#475569] border border-[#E2E8F0]">
                          <Cloud className="w-2.5 h-2.5 text-[#2563EB]" />
                          Ready
                        </span>
                      )}

                      <DpiBadge dpi={effectiveDpi} status={dpiStatus} />

                      {item.detectedType && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]">
                          {item.detectedType}
                        </span>
                      )}
                    </div>

                    <div
                      className="mt-1.5 flex items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => onSplitItem(item.itemId)}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-[#F8FAFC] hover:bg-[#EFF6FF] text-[#475569] hover:text-[#1D4ED8] border border-[#E2E8F0] hover:border-[#BFDBFE] transition-colors"
                        title="Split 2-in-1 photo into Front + Back sides"
                      >
                        <Scissors className="w-2.5 h-2.5" />
                        <span>Split 2-in-1</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Front / Back ID Slot Assignment */}
                {showIdSlots && (
                  <div
                    className="mt-2 pt-1.5 border-t border-[#F1F5F9] flex items-center justify-between gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="text-[10px] font-medium text-[#475569]">
                      {baseMode === 'doc' ? 'Page Side:' : 'ID Slot:'}
                    </span>
                    <div className="flex items-center gap-1">
                      {(['front', 'back'] as SlotType[]).map((slotOption) => {
                        const active = item.slot === slotOption;
                        return (
                          <button
                            key={slotOption}
                            type="button"
                            onClick={() =>
                              onAssignSlot(item.itemId, active ? undefined : slotOption)
                            }
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold capitalize transition-colors border ${
                              active
                                ? 'bg-[#2563EB] text-white border-[#2563EB]'
                                : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9]'
                            }`}
                          >
                            {slotOption}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Tray Footer: Live QR Indicator */}
      <div className="px-3 py-2 border-t border-[#E2E8F0] bg-[#FFFFFF] flex items-center justify-between text-[11px] text-[#475569]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[#10B981]" />
          Live QR sync active
        </span>
        <span className="font-mono text-[10px] text-[#64748B]">SSE</span>
      </div>
    </aside>
  );
};
