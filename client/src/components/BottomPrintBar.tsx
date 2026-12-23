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
  preset,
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
  const copySummary =
    preset === 'id-fb-a4' || preset === 'id-fb-4x6'
      ? 'Front+Back 1:1 CR80'
      : preset === 'aadhaar-pan-a4'
        ? 'Side-by-Side A4'
        : `${sheet.copies} ${sheet.copies === 1 ? 'copy' : 'copies'}`;

  return (
    <footer className="min-h-14 shrink-0 bg-[#FFFFFF]/95 backdrop-blur-sm border-t border-[#E2E8F0] px-3.5 py-2 flex flex-wrap xl:flex-nowrap items-center justify-between gap-2 shadow-[0_-2px_8px_rgba(15,23,42,0.03)]">
      {/* Left: Scale Reminder */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-[11px] font-semibold shrink-0 whitespace-nowrap">
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Scale: 100%</span>
        </div>
        <span className="hidden 2xl:inline text-xs text-[#475569] whitespace-nowrap">
          Keep browser print dialog at Actual Size (disable Fit-to-Page)
        </span>
      </div>

      {/* Center: Printer Profile + Output Summary */}
      <div className="hidden md:flex items-center gap-1.5 shrink-0">
        {profiles.length > 0 && (
          <select
            aria-label="Printer Profile"
            value={activeProfileId ?? ''}
            onChange={(e) => onSelectProfile(e.target.value)}
            className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1 text-[11px] font-semibold text-[#0F172A] focus:outline-none focus:border-[#2563EB] max-w-[145px]"
            title="Select calibrated printer profile"
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}

        <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#0F172A] bg-[#F8FAFC] border border-[#E2E8F0] rounded-md px-2.5 py-1 whitespace-nowrap">
          <span className="font-semibold">{sheet.paper}</span>
          <span className="text-[#CBD5E1]">·</span>
          <span className="font-mono">300 DPI</span>
          <span className="text-[#CBD5E1]">·</span>
          <span>{copySummary}</span>
          {sheet.cutMarks && (
            <>
              <span className="text-[#CBD5E1]">·</span>
              <span className="text-[#475569]">Cut Marks</span>
            </>
          )}
        </div>
      </div>

      {/* Right: Export & Print CTA */}
      <div className="flex flex-wrap xl:flex-nowrap items-center gap-1.5 min-w-0 whitespace-nowrap">
        {itemCount >= 2 && (
          <button
            type="button"
            disabled={!hasItems || exporting !== null}
            onClick={onExportBatchPdf}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-[#F8FAFC] hover:bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
            title="Export multi-page Batch 300 DPI PDF across all files"
          >
            {exporting === 'batch-pdf' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Files className="w-3.5 h-3.5" />
            )}
            <span>Batch PDF</span>
          </button>
        )}
        <button
          type="button"
          disabled={!hasItems || exporting !== null}
          onClick={onExportJpg}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[#0F172A] border border-[#E2E8F0] transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
          title="Download 300 DPI sRGB JPEG"
        >
          {exporting === 'jpeg' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Download className="w-3.5 h-3.5 text-[#475569]" />
          )}
          <span>Export JPG</span>
        </button>

        <button
          type="button"
          disabled={!hasItems || exporting !== null}
          onClick={onExportPdf}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[#0F172A] border border-[#E2E8F0] transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
          title="Download 300 DPI Print-Ready PDF (Ctrl+S)"
        >
          {exporting === 'pdf' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <FileDown className="w-3.5 h-3.5 text-[#475569]" />
          )}
          <span>Export PDF</span>
        </button>

        <button
          type="button"
          disabled={!hasJob || printingReceipt}
          onClick={onPrintReceipt}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#0F172A] border border-[#E2E8F0] transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
          title={`Generate ${receiptWidthMm}mm Thermal Counter Receipt PDF`}
        >
          {printingReceipt ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <ReceiptText className="w-3.5 h-3.5 text-[#475569]" />
          )}
          <span>Receipt</span>
        </button>

        <label
          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#475569] cursor-pointer px-1.5"
          title="Attempt silent Windows print bridge before browser print dialog"
        >
          <input
            type="checkbox"
            checked={silentPrint}
            onChange={(e) => onToggleSilentPrint(e.target.checked)}
            className="rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB]"
          />
          <span>Silent Print</span>
        </label>

        <button
          type="button"
          disabled={!hasItems || printing}
          onClick={onPrintNow}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg bg-gradient-to-r from-[#2563EB] to-[#4F46E5] hover:from-[#1D4ED8] hover:to-[#4338CA] text-white shadow-[0_3px_10px_rgba(37,99,235,0.28)] transition-all disabled:opacity-45 disabled:cursor-not-allowed disabled:shadow-none"
          title="Generate 300 DPI PDF and open print dialog (Ctrl+P)"
        >
          {printing ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Printer className="w-4 h-4" />
          )}
          <span>PRINT NOW</span>
        </button>
      </div>
    </footer>
  );
};
