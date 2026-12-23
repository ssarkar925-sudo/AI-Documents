import React from 'react';
import {
  BarChart3,
  Plus,
  QrCode,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { CustomerSession } from '../types';

interface TopHeaderBarProps {
  jobId: string;
  ttlSecondsRemaining: number;
  sheetsPrintedToday: number;
  tabs: CustomerSession[];
  activeTabId: string;
  maxTabs?: number;
  onSelectTab: (tabId: string) => void;
  onNewTab: () => void;
  onCloseTab: (tabId: string) => void;
  onOpenQrModal: () => void;
  onOpenShopDashboard: () => void;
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
  sheetsPrintedToday,
  tabs,
  activeTabId,
  maxTabs = 5,
  onSelectTab,
  onNewTab,
  onCloseTab,
  onOpenQrModal,
  onOpenShopDashboard,
  onEndAndWipe,
  wiping,
}) => {
  const isLowTtl = ttlSecondsRemaining <= 300;

  return (
    <header className="h-14 shrink-0 bg-[#FAF9F6] border-b border-[#E5E1D8] px-3.5 flex items-center justify-between gap-3">
      {/* Left: Editorial Wordmark + Customer Tabs */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-lg bg-[#18181B] text-[#FAF9F6] flex items-center justify-center font-editorial text-sm font-bold shadow-sm">
            D
          </div>
          <span className="font-editorial text-[17px] font-bold tracking-tight text-[#18181B] whitespace-nowrap">
            DocPrint
          </span>
        </div>

        <div className="h-5 w-px bg-[#E5E1D8] shrink-0 hidden sm:block" />

        {/* Unified Customer Session Pills */}
        <nav
          aria-label="Customer Sessions"
          className="flex items-center gap-1 overflow-x-auto min-w-0"
        >
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            const fileCount = tab.job?.items.length ?? 0;
            return (
              <div
                key={tab.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectTab(tab.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectTab(tab.id);
                  }
                }}
                className={`group flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer border transition-all shrink-0 ${
                  isActive
                    ? 'bg-[#FFFFFF] text-[#18181B] border-[#18181B]/20 shadow-[0_1px_3px_rgba(24,24,27,0.06)]'
                    : 'bg-transparent text-[#57534E] border-transparent hover:bg-[#EFECE5] hover:text-[#18181B]'
                }`}
              >
                <User className="w-3 h-3 shrink-0" />
                <span className="whitespace-nowrap">{tab.label}</span>
                <span
                  className={`px-1.5 rounded-full font-mono text-[10px] ${
                    isActive ? 'bg-[#18181B] text-white' : 'bg-[#E5E1D8] text-[#57534E]'
                  }`}
                >
                  {fileCount}
                </span>
                {tabs.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Wipe and close ${tab.label}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseTab(tab.id);
                    }}
                    className="p-0.5 rounded-full text-[#78716C] hover:text-[#B91C1C] hover:bg-[#FEF2F2]"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
            );
          })}

          {tabs.length < maxTabs && (
            <button
              type="button"
              onClick={onNewTab}
              title="Open new walk-in customer tab"
              className="inline-flex items-center justify-center w-6 h-6 rounded-full border border-dashed border-[#D6D1C7] hover:border-[#18181B] text-[#57534E] hover:text-[#18181B] shrink-0 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}
        </nav>
      </div>

      {/* Right: Job TTL + QR + Shop + End & Wipe */}
      <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
        <div
          className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-mono ${
            isLowTtl
              ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
              : 'bg-[#FFFFFF] border-[#E5E1D8] text-[#57534E]'
          }`}
          title="Active job ID and auto-wipe timer"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              isLowTtl ? 'bg-[#D97706] animate-pulse' : 'bg-[#059669]'
            }`}
          />
          <span className="font-semibold text-[#18181B]">
            #{jobId ? jobId.slice(0, 6) : '----'}
          </span>
          <span className="text-[#D6D1C7]">·</span>
          <span>{formatCountdown(ttlSecondsRemaining)}</span>
        </div>

        <button
          type="button"
          onClick={onOpenQrModal}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#ECFDF5] hover:bg-[#D1FAE5] border border-[#A7F3D0] text-[#065F46] text-xs font-semibold transition-colors"
          title="Standee QR & Phone Upload (Q)"
        >
          <QrCode className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">QR Standee</span>
        </button>

        <button
          type="button"
          onClick={onOpenShopDashboard}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#FFFFFF] hover:bg-[#F4F2EC] border border-[#E5E1D8] text-[#18181B] text-xs font-semibold transition-colors"
          title="Shop Dashboard, Branding, UPI & Counter PIN"
        >
          <BarChart3 className="w-3.5 h-3.5 text-[#57534E]" />
          <span className="hidden sm:inline">Shop</span>
          <span className="font-mono text-[11px] font-bold text-[#059669]">
            {sheetsPrintedToday}
          </span>
        </button>

        <button
          type="button"
          disabled={wiping}
          onClick={onEndAndWipe}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] text-[#B91C1C] text-xs font-semibold transition-colors disabled:opacity-50"
          title="End session & purge all files immediately (Ctrl+Shift+W)"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{wiping ? 'Wiping...' : 'Wipe'}</span>
        </button>
      </div>
    </header>
  );
};
