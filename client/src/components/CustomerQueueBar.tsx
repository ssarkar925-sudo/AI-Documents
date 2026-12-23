import React from 'react';
import { Plus, User, X } from 'lucide-react';
import { BaseMode, JobInfo, PresetId, SheetConfig } from '../types';

export interface CustomerSession {
  id: string;
  label: string;
  job: JobInfo | null;
  ttlRemaining: number;
  activeItemId: string | null;
  baseMode: BaseMode;
  preset: PresetId;
  sheet: SheetConfig;
  aiStatusText: string;
  manualModeLocked: boolean;
}

interface CustomerQueueBarProps {
  tabs: CustomerSession[];
  activeTabId: string;
  maxTabs?: number;
  onSelectTab: (tabId: string) => void;
  onNewTab: () => void;
  onCloseTab: (tabId: string) => void;
}

export const CustomerQueueBar: React.FC<CustomerQueueBarProps> = ({
  tabs,
  activeTabId,
  maxTabs = 5,
  onSelectTab,
  onNewTab,
  onCloseTab,
}) => {
  return (
    <nav
      aria-label="Customer Queue Tabs"
      className="h-9 shrink-0 bg-[#F4F2EC] border-b border-[#E5E1D8] px-3 pt-1 flex items-end gap-1.5 overflow-x-auto"
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeTabId;
        const fileCount = tab.job?.items.length ?? 0;

        return (
          <div
            key={tab.id}
            onClick={() => onSelectTab(tab.id)}
            className={`group h-8 px-3 flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer border-x border-t rounded-t-lg transition-all shrink-0 ${
              isActive
                ? 'bg-[#FFFFFF] text-[#18181B] border-[#E5E1D8] border-t-2 border-t-[#18181B] -mb-px pb-px shadow-[0_-1px_4px_rgba(15,23,42,0.04)]'
                : 'bg-[#E5EBF2]/80 text-[#57534E] border-transparent hover:bg-[#FFFFFF]/75 hover:text-[#18181B]'
            }`}
          >
            <User className={`w-3 h-3 ${isActive ? 'text-[#18181B]' : 'text-[#78716C]'}`} />
            <span className="whitespace-nowrap">{tab.label}</span>
            <span
              className={`px-1.5 py-0 rounded-full text-[10px] font-mono ${
                isActive
                  ? 'bg-[#ECFDF5] text-[#065F46]'
                  : 'bg-[#E5E1D8] text-[#57534E]'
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
                className="p-0.5 rounded hover:bg-[#FEE2E2] text-[#78716C] hover:text-[#DC2626] transition-colors"
                title="Wipe & close customer tab"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        );
      })}

      {tabs.length < maxTabs && (
        <button
          type="button"
          onClick={onNewTab}
          className="inline-flex items-center gap-1 px-2 py-1 ml-1 rounded text-[11px] font-semibold text-[#18181B] hover:bg-[#ECFDF5] transition-colors shrink-0 whitespace-nowrap"
          title="Open another walk-in customer tab (up to 5)"
        >
          <Plus className="w-3 h-3" />
          <span>New Customer</span>
        </button>
      )}
    </nav>
  );
};
