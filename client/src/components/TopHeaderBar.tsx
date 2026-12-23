import React from 'react';
import {
  BarChart3,
  ClipboardList,
  ClipboardPaste,
  Columns2,
  FolderOpen,
  Printer,
  QrCode,
  Ruler,
  ScanLine,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { BaseMode } from '../types';
import { apiUrl } from '../api';

interface TopHeaderBarProps {
  jobId: string;
  ttlSecondsRemaining: number;
  baseMode: BaseMode;
  splitCompare: boolean;
  autoDetectMode: boolean;
  sheetsPrintedToday: number;
  readyOrderCount: number;
  scanning: boolean;
  onOpenFiles: () => void;
  onPasteClipboard: () => void;
  onOpenQrModal: () => void;
  onScanWia: () => void;
  onToggleAutoDetect: () => void;
  onOpenOrdersModal: () => void;
  onOpenShopDashboard: () => void;
  onChangeMode: (mode: BaseMode) => void;
  onToggleSplitCompare: () => void;
  onEndAndWipe: () => void;
  wiping: boolean;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const TopHeaderBar: React.FC<TopHeaderBarProps> = ({
  jobId,
  ttlSecondsRemaining,
  baseMode,
  splitCompare,
  autoDetectMode,
  sheetsPrintedToday,
  readyOrderCount,
  scanning,
  onOpenFiles,
  onPasteClipboard,
  onOpenQrModal,
  onScanWia,
  onToggleAutoDetect,
  onOpenOrdersModal,
  onOpenShopDashboard,
  onChangeMode,
  onToggleSplitCompare,
  onEndAndWipe,
  wiping,
}) => {
  const isLowTtl = ttlSecondsRemaining <= 300;

  return (
    <header className="min-h-14 shrink-0 bg-[#FFFFFF]/95 backdrop-blur-sm border-b border-[#E2E8F0] px-3 py-1.5 flex flex-wrap xl:flex-nowrap items-center justify-between gap-2 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
      {/* Left: Brand + Job ID + TTL */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#4F46E5] text-white flex items-center justify-center shadow-[0_2px_8px_rgba(37,99,235,0.3)]">
            <Printer className="w-4 h-4" />
          </div>
          <div className="leading-tight">
            <div className="text-[13px] font-extrabold text-[#0B1220] tracking-tight whitespace-nowrap">
              DocPrint Studio
            </div>
            <div className="text-[10px] font-semibold text-[#64748B] hidden 2xl:block">
              Cloud AI Print Lab
            </div>
          </div>
        </div>

        <div className="h-5 w-px bg-[#E2E8F0] hidden xl:block" />

        <div className="flex items-center gap-1.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2.5 py-1 whitespace-nowrap">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              isLowTtl ? 'bg-[#F59E0B] animate-pulse' : 'bg-[#10B981]'
            }`}
          />
          <span className="text-[11px] font-semibold text-[#0F172A] font-mono">
            #{jobId ? jobId.slice(0, 8) : '----'}
          </span>
          <span className="text-[#CBD5E1]">·</span>
          <span
            className={`text-[11px] font-medium font-mono ${
              isLowTtl ? 'text-[#B45309]' : 'text-[#475569]'
            }`}
            title="Auto-purge Cloud TTL countdown"
          >
            TTL {formatCountdown(ttlSecondsRemaining)}
          </span>
        </div>
      </div>

      {/* Center-Left: Intake Buttons */}
      <div className="flex items-center gap-1 shrink-0 whitespace-nowrap">
        <button
          type="button"
          onClick={onOpenFiles}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#0F172A] border border-[#E2E8F0] transition-colors"
          title="Open files (Ctrl+O)"
        >
          <FolderOpen className="w-3.5 h-3.5 text-[#2563EB]" />
          <span>+ Open</span>
        </button>

        <button
          type="button"
          onClick={onPasteClipboard}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#0F172A] border border-[#E2E8F0] transition-colors"
          title="Paste from clipboard (Ctrl+V)"
        >
          <ClipboardPaste className="w-3.5 h-3.5 text-[#475569]" />
          <span>Paste</span>
        </button>

        <button
          type="button"
          onClick={onOpenQrModal}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] border border-[#BFDBFE] transition-colors"
          title="Customer Phone QR Upload (Q)"
        >
          <QrCode className="w-3.5 h-3.5" />
          <span className="hidden 2xl:inline">QR Upload</span>
          <span className="2xl:hidden">QR</span>
        </button>

        <button
          type="button"
          disabled={scanning}
          onClick={onScanWia}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#0F172A] border border-[#E2E8F0] transition-colors disabled:opacity-50"
          title="Scan from Windows WIA Scanner (Ctrl+Shift+S)"
        >
          <ScanLine className="w-3.5 h-3.5 text-[#475569]" />
          <span>{scanning ? 'Scanning...' : 'Scan'}</span>
        </button>
      </div>

      {/* Center-Right: Auto-Detect + Base Mode Selector */}
      <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
        <button
          type="button"
          onClick={onToggleAutoDetect}
          className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border transition-colors ${
            autoDetectMode
              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]'
              : 'bg-[#FFFFFF] border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC]'
          }`}
          title="Auto-classify Doc/ID/Photo & auto-orient upright on intake"
        >
          <Sparkles className="w-3 h-3" />
          <span>Auto-Detect</span>
        </button>
        <div
          className="inline-flex rounded-md bg-[#F1F5F9] p-0.5 border border-[#E2E8F0]"
          role="group"
          aria-label="Base Mode"
        >
          {(['doc', 'photo', 'id'] as BaseMode[]).map((mode) => {
            const active = baseMode === mode;
            const label = mode === 'doc' ? 'Doc' : mode === 'photo' ? 'Photo' : 'ID';
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onChangeMode(mode)}
                className={`px-2 py-1 text-xs font-semibold rounded transition-colors ${
                  active
                    ? 'bg-[#FFFFFF] text-[#2563EB] shadow-sm border border-[#E2E8F0]'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onToggleSplitCompare}
          className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border transition-colors ${
            splitCompare
              ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
              : 'bg-[#FFFFFF] border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC]'
          }`}
          title="Toggle Before/After split view (or hold Space)"
        >
          <Columns2 className="w-3.5 h-3.5" />
          <span className="hidden 2xl:inline">Before/After</span>
          <span className="2xl:hidden">Compare</span>
        </button>

        <a
          href={apiUrl('/api/calibration-sheet.pdf?paper=A4')}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[#475569] border border-[#E2E8F0] transition-colors"
          title="Download 1:1 100mm & CR80 Calibration Test Sheet (A4)"
        >
          <Ruler className="w-3.5 h-3.5" />
          <span className="hidden 2xl:inline">1:1 Test Sheet</span>
          <span className="2xl:hidden">1:1 Sheet</span>
        </a>
      </div>

      {/* Right: Orders Queue + Shop Stats + End & Wipe */}
      <div className="flex items-center gap-1 shrink-0 whitespace-nowrap">
        <button
          type="button"
          onClick={onOpenOrdersModal}
          className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border transition-colors ${
            readyOrderCount > 0
              ? 'bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] border-[#BFDBFE]'
              : 'bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#0F172A] border-[#E2E8F0]'
          }`}
          title="Incoming Customer Orders Queue"
        >
          <ClipboardList className="w-3.5 h-3.5 text-[#2563EB]" />
          <span>Orders</span>
          <span
            className={`inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full font-mono text-[10px] font-bold ${
              readyOrderCount > 0
                ? 'bg-[#2563EB] text-white'
                : 'bg-[#E2E8F0] text-[#475569]'
            }`}
          >
            {readyOrderCount}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenShopDashboard}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#0F172A] border border-[#E2E8F0] transition-colors"
          title="Shop Counter Dashboard & Printer Profiles"
        >
          <BarChart3 className="w-3.5 h-3.5 text-[#2563EB]" />
          <span className="hidden 2xl:inline">Shop</span>
          <span className="font-mono text-[11px] font-semibold text-[#2563EB]">
            {sheetsPrintedToday}
          </span>
        </button>

        <button
          type="button"
          disabled={wiping}
          onClick={onEndAndWipe}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] transition-colors disabled:opacity-50"
          title="End session & purge all cloud files immediately (Ctrl+Shift+W)"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>{wiping ? 'Wiping...' : 'End & Wipe'}</span>
        </button>
      </div>
    </header>
  );
};
