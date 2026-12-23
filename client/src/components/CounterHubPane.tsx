import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  FileImage,
  FolderOpen,
  Inbox,
  Loader2,
  Printer,
  QrCode,
  RefreshCw,
  ScanLine,
  Scissors,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  BaseMode,
  DpiStatus,
  JobItem,
  PaperSize,
  PassportSize,
  PresetId,
  PrintOrder,
  SampleType,
  SlotType,
} from '../types';
import { estimateEffectiveDpi, PRESET_CATALOG } from '../presets';

export type HubTab = 'queue' | 'files';

interface CounterHubPaneProps {
  activeTab: HubTab;
  onChangeTab: (tab: HubTab) => void;
  // Queue props
  orders: PrintOrder[];
  ordersLoading: boolean;
  currency: string;
  onRefreshOrders: () => void;
  onOpenOrder: (order: PrintOrder) => void;
  onMarkOrderPrinted: (order: PrintOrder) => void;
  onWipeOrder: (order: PrintOrder) => void;
  // Files props
  items: JobItem[];
  activeItemId: string | null;
  baseMode: BaseMode;
  preset: PresetId;
  paper: PaperSize;
  passportSize: PassportSize;
  scanning: boolean;
  loadingSample: boolean;
  onSelectItem: (itemId: string) => void;
  onAssignSlot: (itemId: string, slot: SlotType | undefined) => void;
  onSplitItem: (itemId: string) => void;
  onRemoveItem: (itemId: string) => void;
  onDropFiles: (files: File[]) => void;
  onOpenFiles: () => void;
  onPasteClipboard: () => void;
  onScanWia: () => void;
  onOpenQrModal: () => void;
  onLoadSample: (sampleType: SampleType) => void;
}

function relativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  return `${Math.floor(diffMin / 60)}h ago`;
}

function DpiPill({ dpi, status }: { dpi: number; status: DpiStatus }) {
  if (status === 'ok') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]">
        <CheckCircle2 className="w-2.5 h-2.5" />
        {dpi > 0 ? `${dpi} DPI` : 'OK'}
      </span>
    );
  }
  if (status === 'warn') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A]">
        <AlertTriangle className="w-2.5 h-2.5" />
        {dpi > 0 ? `${dpi} DPI` : 'Warn'}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA]">
      <AlertTriangle className="w-2.5 h-2.5" />
      {dpi > 0 ? `${dpi} DPI` : 'Low'}
    </span>
  );
}

export const CounterHubPane: React.FC<CounterHubPaneProps> = ({
  activeTab,
  onChangeTab,
  orders,
  ordersLoading,
  currency,
  onRefreshOrders,
  onOpenOrder,
  onMarkOrderPrinted,
  onWipeOrder,
  items,
  activeItemId,
  baseMode,
  preset,
  paper,
  passportSize,
  scanning,
  loadingSample,
  onSelectItem,
  onAssignSlot,
  onSplitItem,
  onRemoveItem,
  onDropFiles,
  onOpenFiles,
  onPasteClipboard,
  onScanWia,
  onOpenQrModal,
  onLoadSample,
}) => {
  const [dragOver, setDragOver] = useState(false);
  const [orderFilter, setOrderFilter] = useState<'ready' | 'all'>('ready');

  const readyCount = orders.filter((o) => o.status === 'ready').length;
  const visibleOrders = orderFilter === 'ready' ? orders.filter((o) => o.status === 'ready') : orders;

  const showIdSlots =
    baseMode === 'id' ||
    baseMode === 'doc' ||
    preset === 'id-fb-a4' ||
    preset === 'id-fb-4x6' ||
    preset === 'doc-clean-a4' ||
    preset === 'doc-color-a4';

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length > 0) {
      onDropFiles(files);
      onChangeTab('files');
    }
  };

  return (
    <aside
      aria-label="Counter Hub"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setDragOver(false);
      }}
      onDrop={handleDrop}
      className={`w-[300px] xl:w-[330px] shrink-0 bg-[#FAF9F6] border-r border-[#E5E1D8] flex flex-col h-full transition-colors ${
        dragOver ? 'bg-[#ECFDF5]/60 ring-2 ring-inset ring-[#059669]' : ''
      }`}
    >
      {/* Dual-View Segmented Switcher */}
      <div className="p-3 border-b border-[#E5E1D8] bg-[#FAF9F6]">
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#EFECE5] border border-[#E5E1D8]">
          <button
            type="button"
            onClick={() => onChangeTab('queue')}
            className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
              activeTab === 'queue'
                ? 'bg-[#FFFFFF] text-[#18181B] shadow-[0_1px_3px_rgba(24,24,27,0.08)]'
                : 'text-[#57534E] hover:text-[#18181B]'
            }`}
          >
            <Inbox className="w-3.5 h-3.5" />
            <span>Queue</span>
            <span
              className={`inline-flex items-center justify-center min-w-[18px] h-4 px-1 rounded-full font-mono text-[10px] font-bold ${
                readyCount > 0
                  ? 'bg-[#059669] text-white'
                  : 'bg-[#E5E1D8] text-[#57534E]'
              }`}
            >
              {readyCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onChangeTab('files')}
            className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
              activeTab === 'files'
                ? 'bg-[#FFFFFF] text-[#18181B] shadow-[0_1px_3px_rgba(24,24,27,0.08)]'
                : 'text-[#57534E] hover:text-[#18181B]'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Files</span>
            <span className="inline-flex items-center justify-center min-w-[18px] h-4 px-1 rounded-full font-mono text-[10px] font-bold bg-[#E5E1D8] text-[#18181B]">
              {items.length}
            </span>
          </button>
        </div>

        {/* Intake Action Bar */}
        <div className="mt-2.5 grid grid-cols-4 gap-1.5">
          <button
            type="button"
            onClick={onOpenFiles}
            className="flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-lg bg-[#FFFFFF] border border-[#E5E1D8] hover:border-[#18181B] text-[#18181B] text-[10px] font-semibold transition-colors"
            title="Open files (Ctrl+O)"
          >
            <FolderOpen className="w-3.5 h-3.5 text-[#18181B]" />
            <span>Open</span>
          </button>
          <button
            type="button"
            onClick={onPasteClipboard}
            className="flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-lg bg-[#FFFFFF] border border-[#E5E1D8] hover:border-[#18181B] text-[#18181B] text-[10px] font-semibold transition-colors"
            title="Paste clipboard (Ctrl+V)"
          >
            <ClipboardPaste className="w-3.5 h-3.5 text-[#57534E]" />
            <span>Paste</span>
          </button>
          <button
            type="button"
            disabled={scanning}
            onClick={onScanWia}
            className="flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-lg bg-[#FFFFFF] border border-[#E5E1D8] hover:border-[#18181B] text-[#18181B] text-[10px] font-semibold transition-colors disabled:opacity-50"
            title="Windows WIA Scan"
          >
            <ScanLine className="w-3.5 h-3.5 text-[#57534E]" />
            <span>{scanning ? '...' : 'Scan'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenQrModal}
            className="flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] hover:bg-[#D1FAE5] text-[#065F46] text-[10px] font-bold transition-colors"
            title="Standee QR & Phone Upload (Q)"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>QR</span>
          </button>
        </div>
      </div>

      {/* Pane Body */}
      {activeTab === 'queue' ? (
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Filter Row */}
          <div className="px-3 py-2 flex items-center justify-between border-b border-[#E5E1D8]/70">
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setOrderFilter('ready')}
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors ${
                  orderFilter === 'ready'
                    ? 'bg-[#18181B] text-white'
                    : 'text-[#57534E] hover:bg-[#EFECE5]'
                }`}
              >
                Ready ({readyCount})
              </button>
              <button
                type="button"
                onClick={() => setOrderFilter('all')}
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors ${
                  orderFilter === 'all'
                    ? 'bg-[#18181B] text-white'
                    : 'text-[#57534E] hover:bg-[#EFECE5]'
                }`}
              >
                All ({orders.length})
              </button>
            </div>
            <button
              type="button"
              onClick={onRefreshOrders}
              disabled={ordersLoading}
              aria-label="Refresh incoming orders"
              className="p-1 rounded-md text-[#57534E] hover:text-[#18181B] hover:bg-[#EFECE5] disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${ordersLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {visibleOrders.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#D6D1C7] bg-[#FFFFFF] p-5 text-center space-y-2.5">
                <div className="w-10 h-10 mx-auto rounded-full bg-[#F4F2EC] text-[#57534E] flex items-center justify-center">
                  <Inbox className="w-5 h-5" />
                </div>
                <p className="text-xs font-bold text-[#18181B]">
                  {orderFilter === 'ready' ? 'Queue is clear' : 'No QR orders yet'}
                </p>
                <p className="text-[11px] text-[#78716C] leading-relaxed">
                  Share your permanent <span className="font-mono text-[#18181B]">/order</span> standee QR — incoming walk-in customers appear here live.
                </p>
                <button
                  type="button"
                  onClick={onOpenQrModal}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#18181B] hover:bg-[#27272A] text-white text-[11px] font-semibold"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Show Standee QR</span>
                </button>
              </div>
            ) : (
              visibleOrders.map((order) => {
                const presetLabel =
                  PRESET_CATALOG.find((p) => p.id === order.preset)?.shortLabel ?? order.preset;
                const statusBadge =
                  order.status === 'ready'
                    ? 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]'
                    : order.status === 'printed'
                      ? 'bg-[#F4F2EC] text-[#18181B] border-[#E5E1D8]'
                      : 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]';
                return (
                  <div
                    key={order.id}
                    className="rounded-xl border border-[#E5E1D8] bg-[#FFFFFF] p-3 shadow-[0_1px_2px_rgba(24,24,27,0.04)] space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-editorial text-lg font-bold text-[#18181B] leading-none">
                            {order.tokenLabel}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded-md border text-[10px] font-semibold uppercase ${statusBadge}`}>
                            {order.status}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#57534E] mt-1 font-medium">
                          {presetLabel} · {order.paper} · {order.copies}× · {order.itemCount}{' '}
                          {order.itemCount === 1 ? 'file' : 'files'}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-sm font-bold font-mono text-[#18181B]">
                          {currency}
                          {order.estimatedTotal}
                        </div>
                        <div className="text-[10px] text-[#78716C]">
                          {relativeTime(order.createdAt)}
                        </div>
                      </div>
                    </div>

                    {(order.customerName || order.note) && (
                      <div className="text-[11px] text-[#57534E] bg-[#FAF9F6] border border-[#E5E1D8]/80 rounded-lg px-2 py-1">
                        {order.customerName && (
                          <span className="font-semibold text-[#18181B]">{order.customerName}</span>
                        )}
                        {order.customerName && order.note && <span> · </span>}
                        {order.note && <span>{order.note}</span>}
                      </div>
                    )}

                    {order.status !== 'wiped' && (
                      <div className="flex items-center gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => onOpenOrder(order)}
                          className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-[#18181B] hover:bg-[#27272A] text-white text-[11px] font-semibold transition-colors"
                        >
                          <Printer className="w-3 h-3" />
                          <span>Open</span>
                        </button>
                        {order.status === 'ready' && (
                          <button
                            type="button"
                            onClick={() => onMarkOrderPrinted(order)}
                            className="py-1.5 px-2 rounded-lg bg-[#ECFDF5] hover:bg-[#D1FAE5] border border-[#A7F3D0] text-[#065F46] text-[11px] font-semibold"
                            title="Mark order printed"
                          >
                            Printed
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onWipeOrder(order)}
                          className="p-1.5 rounded-lg bg-[#FFFFFF] hover:bg-[#FEF2F2] border border-[#E5E1D8] hover:border-[#FECACA] text-[#78716C] hover:text-[#B91C1C]"
                          title="Wipe customer files"
                          aria-label={`Wipe order ${order.tokenLabel}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
          {items.length === 0 ? (
            <div className="space-y-3">
              <div
                role="button"
                tabIndex={0}
                onClick={onOpenFiles}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenFiles();
                  }
                }}
                className="h-44 rounded-xl border border-dashed border-[#D6D1C7] hover:border-[#18181B] bg-[#FFFFFF] p-4 flex flex-col items-center justify-center text-center cursor-pointer transition-all"
              >
                <div className="w-10 h-10 rounded-full bg-[#F4F2EC] text-[#18181B] flex items-center justify-center mb-2">
                  <UploadCloud className="w-5 h-5" />
                </div>
                <p className="text-xs font-bold text-[#18181B]">Drop photos or PDFs</p>
                <p className="text-[11px] text-[#78716C] mt-1">
                  Click to browse or press{' '}
                  <kbd className="px-1 py-0.5 bg-[#F4F2EC] border border-[#E5E1D8] rounded font-mono text-[10px]">
                    Ctrl+V
                  </kbd>
                </p>
              </div>

              <div className="rounded-xl border border-[#E5E1D8] bg-[#FFFFFF] p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#78716C]">
                  <Sparkles className="w-3 h-3 text-[#059669]" />
                  <span>Try 1-Click Sample</span>
                </div>
                <div className="space-y-1.5">
                  {(
                    [
                      { id: 'document', label: 'Sample Document (A4)' },
                      { id: 'id-pair', label: 'Sample ID Card (Front + Back)' },
                      { id: 'passport', label: 'Sample Passport Photo' },
                    ] as Array<{ id: SampleType; label: string }>
                  ).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      disabled={loadingSample}
                      onClick={() => onLoadSample(s.id)}
                      className="w-full text-left px-2.5 py-2 rounded-lg border border-[#E5E1D8] bg-[#FAF9F6] hover:bg-[#F4F2EC] hover:border-[#D6D1C7] text-[11px] font-semibold text-[#18181B] transition-colors disabled:opacity-50"
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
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
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectItem(item.itemId)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectItem(item.itemId);
                    }
                  }}
                  className={`group rounded-xl border p-2.5 cursor-pointer transition-all bg-[#FFFFFF] ${
                    isSelected
                      ? 'border-[#18181B] ring-1 ring-[#18181B]/10 shadow-[0_3px_10px_rgba(24,24,27,0.08)]'
                      : 'border-[#E5E1D8] hover:border-[#D6D1C7]'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <div className="w-12 h-14 rounded-lg bg-[#F4F2EC] border border-[#E5E1D8] shrink-0 overflow-hidden flex items-center justify-center">
                      {thumbSrc ? (
                        <img
                          src={thumbSrc}
                          alt={item.filename}
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <FileImage className="w-5 h-5 text-[#78716C]" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-1">
                        <p className="text-[11px] font-semibold text-[#18181B] truncate">
                          {idx + 1}. {item.filename}
                        </p>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemoveItem(item.itemId);
                          }}
                          aria-label={`Remove ${item.filename}`}
                          className="p-0.5 rounded text-[#78716C] hover:text-[#B91C1C] hover:bg-[#FEF2F2]"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        <DpiPill dpi={effectiveDpi} status={dpiStatus} />
                        {item.cloudState === 'processing' && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#059669]">
                            <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            AI
                          </span>
                        )}
                      </div>

                      {showIdSlots && (
                        <div className="flex items-center gap-1 pt-0.5">
                          {(['front', 'back'] as SlotType[]).map((slotOpt) => (
                            <button
                              key={slotOpt}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onAssignSlot(
                                  item.itemId,
                                  item.slot === slotOpt ? undefined : slotOpt
                                );
                              }}
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border capitalize transition-colors ${
                                item.slot === slotOpt
                                  ? 'bg-[#18181B] text-white border-[#18181B]'
                                  : 'bg-[#FAF9F6] text-[#57534E] border-[#E5E1D8] hover:border-[#A8A29E]'
                              }`}
                            >
                              {slotOpt}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSplitItem(item.itemId);
                            }}
                            title="Split 2-in-1 scan"
                            className="ml-auto p-1 rounded border border-[#E5E1D8] bg-[#FAF9F6] hover:bg-[#F4F2EC] text-[#57534E] hover:text-[#18181B]"
                          >
                            <Scissors className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </aside>
  );
};
