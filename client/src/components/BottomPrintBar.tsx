import React from 'react';
import { Download, FileDown, Files, Loader2, Printer, ReceiptText, ShieldCheck } from 'lucide-react';
import { PresetId, PrinterProfile, SheetConfig } from '../types';

interface BottomPrintBarProps {
  sheet: SheetConfig;
  preset: PresetId;
  hasItems: boolean;
  hasJob: boolean;
  itemCount: number;
  profiles: PrinterProfile[];
  activeProfileId: string | null;
  silentPrint: boolean;
  printing: boolean;
  printingReceipt: boolean;
  receiptWidthMm: 58 | 80;
  exporting: 'pdf' | 'jpeg' | 'batch-pdf' | null;
  onToggleSilentPrint: (enabled: boolean) => void;
  onSelectProfile: (profileId: string) => void;
  onExportJpg: () => void;
  onExportPdf: () => void;
  onExportBatchPdf: () => void;
  onPrintReceipt: () => void;
  onPrintNow: () => void;
}

export const BottomPrintBar: React.FC<BottomPrintBarProps> = ({
  sheet,
  hasItems,
  hasJob,
  itemCount,
  profiles,
  activeProfileId,
  silentPrint,
  printing,
  printingReceipt,
  receiptWidthMm,
  exporting,
  onToggleSilentPrint,
  onSelectProfile,
  onExportJpg,
  onExportPdf,
  onExportBatchPdf,
  onPrintReceipt,
  onPrintNow,
}) => {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3.5 z-20 flex justify-center px-3">
      <footer className="pointer-events-auto max-w-full overflow-x-auto bg-[#FFFFFF]/95 backdrop-blur-md border border-[#E5E1D8] rounded-2xl shadow-[0_12px_32px_rgba(24,24,27,0.12),0_2px_6px_rgba(24,24,27,0.06)] px-2.5 py-2 flex items-center gap-1.5 whitespace-nowrap">
        {/* 100% Scale Badge */}
        <div
          className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] text-[10px] font-bold"
          title="Keep print dialog at Actual Size (100%)"
        >
          <ShieldCheck className="w-3 h-3" />
          <span>100%</span>
        </div>

        {/* Printer Profile */}
        {profiles.length > 0 && (
          <select
            aria-label="Printer Profile"
            value={activeProfileId ?? ''}
            onChange={(e) => onSelectProfile(e.target.value)}
            className="hidden md:block rounded-xl border border-[#E5E1D8] bg-[#FAF9F6] px-2 py-1.5 text-[11px] font-semibold text-[#18181B] focus:outline-none focus:border-[#18181B] max-w-[140px]"
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}

        <div className="hidden md:block text-[11px] font-mono font-semibold text-[#57534E] px-1.5">
          {sheet.paper} · {sheet.copies}×
        </div>

        <div className="hidden sm:block h-5 w-px bg-[#E5E1D8] mx-0.5" />

        {itemCount >= 2 && (
          <button
            type="button"
            disabled={!hasItems || exporting !== null}
            onClick={onExportBatchPdf}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-xl bg-[#FAF9F6] hover:bg-[#F4F2EC] text-[#18181B] border border-[#E5E1D8] transition-colors disabled:opacity-45"
          >
            {exporting === 'batch-pdf' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Files className="w-3.5 h-3.5 text-[#57534E]" />
            )}
            <span>Batch</span>
          </button>
        )}

        <button
          type="button"
          disabled={!hasItems || exporting !== null}
          onClick={onExportJpg}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-xl bg-[#FAF9F6] hover:bg-[#F4F2EC] text-[#18181B] border border-[#E5E1D8] transition-colors disabled:opacity-45"
          title="Download 300 DPI JPEG"
        >
          {exporting === 'jpeg' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Download className="w-3.5 h-3.5 text-[#57534E]" />
          )}
          <span>JPG</span>
        </button>

        <button
          type="button"
          disabled={!hasItems || exporting !== null}
          onClick={onExportPdf}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-xl bg-[#FAF9F6] hover:bg-[#F4F2EC] text-[#18181B] border border-[#E5E1D8] transition-colors disabled:opacity-45"
          title="Download 300 DPI PDF (Ctrl+S)"
        >
          {exporting === 'pdf' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <FileDown className="w-3.5 h-3.5 text-[#57534E]" />
          )}
          <span>PDF</span>
        </button>

        <button
          type="button"
          disabled={!hasJob || printingReceipt}
          onClick={onPrintReceipt}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-xl bg-[#FAF9F6] hover:bg-[#F4F2EC] text-[#18181B] border border-[#E5E1D8] transition-colors disabled:opacity-45"
          title={`${receiptWidthMm}mm Thermal Receipt`}
        >
          {printingReceipt ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <ReceiptText className="w-3.5 h-3.5 text-[#57534E]" />
          )}
          <span>Receipt</span>
        </button>

        <label
          className="hidden xl:inline-flex items-center gap-1 text-[11px] font-medium text-[#78716C] cursor-pointer px-1.5"
          title="Attempt silent Windows print bridge"
        >
          <input
            type="checkbox"
            checked={silentPrint}
            onChange={(e) => onToggleSilentPrint(e.target.checked)}
            className="rounded border-[#D6D1C7] accent-[#18181B]"
          />
          <span>Silent</span>
        </label>

        <button
          type="button"
          disabled={!hasItems || printing}
          onClick={onPrintNow}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl bg-[#18181B] hover:bg-[#059669] text-white shadow-sm transition-colors disabled:opacity-45 disabled:hover:bg-[#18181B]"
          title="Render 300 DPI PDF & print (Ctrl+P)"
        >
          {printing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Printer className="w-3.5 h-3.5" />
          )}
          <span>Print Now</span>
        </button>
      </footer>
    </div>
  );
};
