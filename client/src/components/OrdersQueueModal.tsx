import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  FolderOpen,
  Loader2,
  RefreshCw,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { PrintOrder } from '../types';
import { PRESET_CATALOG } from '../presets';

interface OrdersQueueModalProps {
  orders: PrintOrder[];
  loading: boolean;
  error: string | null;
  currency: string;
  onRefresh: () => void;
  onOpenOrder: (order: PrintOrder) => Promise<void>;
  onMarkPrinted: (order: PrintOrder) => Promise<void>;
  onWipeOrder: (order: PrintOrder) => Promise<void>;
  onClose: () => void;
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function getPresetShortLabel(presetId: PrintOrder['preset']): string {
  return PRESET_CATALOG.find((p) => p.id === presetId)?.shortLabel ?? presetId;
}

export const OrdersQueueModal: React.FC<OrdersQueueModalProps> = ({
  orders,
  loading,
  error,
  currency,
  onRefresh,
  onOpenOrder,
  onMarkPrinted,
  onWipeOrder,
  onClose,
}) => {
  const [filter, setFilter] = useState<'ready' | 'all'>('ready');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const readyCount = orders.filter((o) => o.status === 'ready').length;
  const visibleOrders =
    filter === 'ready' ? orders.filter((o) => o.status === 'ready') : orders;

  const runAction = async (orderId: string, fn: () => Promise<void>) => {
    setBusyId(orderId);
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Order action failed');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/35 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="orders-queue-title"
    >
      <div
        className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-[#2563EB]" />
            <h3 id="orders-queue-title" className="text-sm font-bold text-[#0F172A]">
              Customer Orders Queue
            </h3>
            {readyCount > 0 && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[11px] font-bold text-[#1D4ED8] font-mono">
                {readyCount} ready
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-md border border-[#E2E8F0] bg-[#FFFFFF] p-0.5">
              <button
                type="button"
                onClick={() => setFilter('ready')}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
                  filter === 'ready'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Ready ({readyCount})
              </button>
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
                  filter === 'all'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                All ({orders.length})
              </button>
            </div>

            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#FFFFFF] border border-[#E2E8F0] hover:bg-[#F1F5F9] text-[11px] font-semibold text-[#475569] disabled:opacity-50"
              title="Refresh incoming orders"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              aria-label="Close orders queue"
              onClick={onClose}
              className="p-1 rounded-md text-[#475569] hover:text-[#0F172A] hover:bg-[#E2E8F0]/50"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-2.5 flex-1">
          {(error || actionError) && (
            <div className="px-3 py-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#DC2626]">
              {actionError || error}
            </div>
          )}

          {loading && orders.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-[#475569]">
              <Loader2 className="w-5 h-5 text-[#2563EB] animate-spin" />
              <span>Loading incoming customer orders...</span>
            </div>
          ) : visibleOrders.length === 0 ? (
            <div className="py-10 px-6 text-center bg-[#F8FAFC] border border-dashed border-[#CBD5E1] rounded-xl space-y-2">
              <div className="w-10 h-10 mx-auto rounded-full bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center border border-[#BFDBFE]">
                <ClipboardList className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-[#0F172A]">
                {filter === 'ready' && orders.length > 0
                  ? 'All caught up — no ready orders waiting'
                  : 'No self-service orders yet'}
              </p>
              <p className="text-xs text-[#475569] max-w-sm mx-auto leading-relaxed">
                Share your Standee QR (<code className="px-1 py-0.5 bg-[#FFFFFF] border border-[#E2E8F0] rounded font-mono text-[11px]">/order</code>) so walk-in customers appear here automatically.
              </p>
            </div>
          ) : (
            visibleOrders.map((order) => {
              const isBusy = busyId === order.id;
              const isWiped = order.status === 'wiped';
              const isReady = order.status === 'ready';
              const statusBadge =
                order.status === 'ready'
                  ? 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]'
                  : order.status === 'printed'
                    ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]'
                    : 'bg-[#F1F5F9] text-[#64748B] border-[#CBD5E1]';
              const statusLabel =
                order.status === 'ready'
                  ? 'Ready'
                  : order.status === 'printed'
                    ? 'Printed'
                    : 'Wiped';

              return (
                <div
                  key={order.id}
                  className={`p-3 rounded-lg border transition-colors ${
                    isReady
                      ? 'bg-[#FFFFFF] border-[#BFDBFE] shadow-sm'
                      : 'bg-[#F8FAFC] border-[#E2E8F0]'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#0F172A] text-white text-xs font-bold font-mono">
                          {order.tokenLabel || `#${String(order.tokenNumber).padStart(3, '0')}`}
                        </span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${statusBadge}`}
                        >
                          {statusLabel}
                        </span>
                        <span className="text-xs font-bold text-[#0F172A]">
                          {getPresetShortLabel(order.preset)}
                        </span>
                        <span className="text-[11px] font-mono text-[#475569]">
                          {order.paper} · ×{order.copies} · {order.itemCount}{' '}
                          {order.itemCount === 1 ? 'file' : 'files'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#475569]">
                        <span className="font-bold text-[#047857] font-mono">
                          {currency}
                          {order.estimatedTotal}
                        </span>
                        {order.customerName && (
                          <span className="inline-flex items-center gap-1 text-[#0F172A] font-medium">
                            <User className="w-3 h-3 text-[#64748B]" />
                            {order.customerName}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 text-[#64748B]">
                          <Clock className="w-3 h-3" />
                          {formatRelativeTime(order.createdAt)}
                        </span>
                        <span className="font-mono text-[10px] text-[#64748B]">
                          Job #{order.jobId.slice(0, 8)}
                        </span>
                      </div>

                      {order.note && (
                        <p className="text-[11px] text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] rounded px-2 py-1">
                          {order.note}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isWiped || isBusy}
                        onClick={() => runAction(order.id, () => onOpenOrder(order))}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <FolderOpen className="w-3 h-3" />
                        )}
                        <span>Open &amp; Print</span>
                      </button>

                      {isReady && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => runAction(order.id, () => onMarkPrinted(order))}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#047857] border border-[#A7F3D0] text-[11px] font-semibold transition-colors disabled:opacity-45"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Mark Printed</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isWiped || isBusy}
                        onClick={() => runAction(order.id, () => onWipeOrder(order))}
                        className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] text-[11px] font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                        title="Wipe customer files and mark order wiped"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Wipe</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
