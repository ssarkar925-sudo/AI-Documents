import React, { useEffect, useState } from 'react';
import { BarChart3, Check, IndianRupee, Plus, Printer, RefreshCw, Save, Trash2, X } from 'lucide-react';
import { DocOutputMode, PaperSize, PrinterProfile, ShopPricing, ShopStats } from '../types';

interface ShopDashboardModalProps {
  stats: ShopStats;
  pricing: ShopPricing;
  profiles: PrinterProfile[];
  activeProfileId: string | null;
  receiptWidthMm: 58 | 80;
  onChangeReceiptWidth: (w: 58 | 80) => void;
  onSelectProfile: (profileId: string) => void;
  onSaveProfile: (profile: Omit<PrinterProfile, 'id'>) => Promise<void>;
  onDeleteProfile: (id: string) => Promise<void>;
  onSavePricing: (pricing: ShopPricing) => Promise<void>;
  onRefreshStats: () => Promise<void>;
  onClose: () => void;
}

export const ShopDashboardModal: React.FC<ShopDashboardModalProps> = ({
  stats,
  pricing,
  profiles,
  activeProfileId,
  receiptWidthMm,
  onChangeReceiptWidth,
  onSelectProfile,
  onSaveProfile,
  onDeleteProfile,
  onSavePricing,
  onRefreshStats,
  onClose,
}) => {
  const [name, setName] = useState('');
  const [paper, setPaper] = useState<PaperSize>('A4');
  const [docMode, setDocMode] = useState<DocOutputMode>('color-preserve');
  const [borderless, setBorderless] = useState(false);
  const [offsetXmm, setOffsetXmm] = useState(0);
  const [offsetYmm, setOffsetYmm] = useState(0);
  const [scalePercent, setScalePercent] = useState(100);
  const [saving, setSaving] = useState(false);
  const [savingPrices, setSavingPrices] = useState(false);
  const [draftPricing, setDraftPricing] = useState<ShopPricing>(pricing);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraftPricing(pricing);
  }, [pricing]);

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

  const handleAddProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter a printer profile name.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSaveProfile({
        name: trimmed,
        paper,
        docMode,
        borderless,
        offsetXmm,
        offsetYmm,
        scalePercent,
      });
      setName('');
      setOffsetXmm(0);
      setOffsetYmm(0);
      setScalePercent(100);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save printer profile');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/35 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="shop-dashboard-title"
    >
      <div
        className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#2563EB]" />
            <h3 id="shop-dashboard-title" className="text-sm font-bold text-[#0F172A]">
              Shop Counter Dashboard & Printer Profiles
            </h3>
          </div>
          <button
            type="button"
            aria-label="Close shop dashboard"
            onClick={onClose}
            className="p-1 rounded-md text-[#475569] hover:text-[#0F172A] hover:bg-[#E2E8F0]/50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 space-y-5 overflow-y-auto">
          {/* Today's Stats */}
          <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-bold uppercase tracking-wider text-[#0F172A]">
                Today&apos;s Counter Activity {stats.date ? `(${stats.date})` : ''}
              </span>
              <div className="flex items-center gap-2">
                <span
                  data-testid="persistence-badge"
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                    stats.persistence === 'supabase'
                      ? 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]'
                      : 'bg-[#FFFFFF] text-[#475569] border-[#E2E8F0]'
                  }`}
                >
                  {stats.persistence === 'supabase' ? 'Supabase Synced' : 'Local JSON'}
                </span>
                <button
                  type="button"
                  onClick={onRefreshStats}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#FFFFFF] border border-[#E2E8F0] hover:bg-[#F1F5F9] text-[11px] font-medium text-[#475569]"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Refresh</span>
                </button>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-md p-3">
                <div className="text-[11px] font-medium text-[#475569]">
                  Sheets Printed Today
                </div>
                <div className="text-2xl font-bold text-[#2563EB] font-mono mt-0.5">
                  {stats.sheetsPrintedToday}
                </div>
              </div>
              <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-md p-3">
                <div className="text-[11px] font-medium text-[#475569]">
                  Jobs Completed Today
                </div>
                <div className="text-2xl font-bold text-[#0F172A] font-mono mt-0.5">
                  {stats.jobsCompletedToday}
                </div>
              </div>
              <div className="bg-[#ECFDF5] border border-[#A7F3D0] rounded-md p-3">
                <div className="text-[11px] font-medium text-[#047857] flex items-center gap-1">
                  <IndianRupee className="w-3 h-3" />
                  <span>Today&apos;s Revenue</span>
                </div>
                <div className="text-2xl font-bold text-[#047857] font-mono mt-0.5">
                  {pricing.currency}{stats.revenueToday ?? 0}
                </div>
              </div>
            </div>
          </div>

          {/* Editable Preset Pricing */}
          <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#0F172A]">
                Preset Pricing ({draftPricing.currency})
              </h4>
              <button
                type="button"
                disabled={savingPrices}
                onClick={async () => {
                  setSavingPrices(true);
                  try {
                    await onSavePricing(draftPricing);
                  } finally {
                    setSavingPrices(false);
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold disabled:opacity-50"
              >
                <Save className="w-3 h-3" />
                <span>{savingPrices ? 'Saving...' : 'Save Prices'}</span>
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  { key: 'docClean', label: 'Doc B&W' },
                  { key: 'docColor', label: 'Doc Color' },
                  { key: 'idCard', label: 'ID Card' },
                  { key: 'aadhaarPan', label: 'Aadhaar+PAN' },
                  { key: 'passport8up', label: 'Passport 8x' },
                  { key: 'photo4x6', label: 'Photo 4x6' },
                  { key: 'portalExport', label: 'Portal KB' },
                ] as Array<{ key: keyof Omit<ShopPricing, 'currency'>; label: string }>
              ).map(({ key, label }) => (
                <div key={key} className="bg-[#FFFFFF] border border-[#E2E8F0] rounded p-1.5">
                  <label className="block text-[10px] font-medium text-[#475569]">
                    {label}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    value={draftPricing[key]}
                    onChange={(e) =>
                      setDraftPricing((prev) => ({
                        ...prev,
                        [key]: Math.max(0, Number(e.target.value)),
                      }))
                    }
                    className="w-full mt-0.5 text-xs font-mono font-semibold text-[#0F172A] focus:outline-none"
                  />
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] font-medium text-[#475569]">
                Thermal Receipt Paper Width
              </span>
              <div className="inline-flex rounded-md border border-[#E2E8F0] bg-[#FFFFFF] p-0.5">
                {([80, 58] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => onChangeReceiptWidth(w)}
                    className={`px-2.5 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                      receiptWidthMm === w
                        ? 'bg-[#2563EB] text-white'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    {w} mm
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Saved Printer Profiles */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#0F172A] mb-2">
              Printer Calibration Profiles (Zero Customer PII)
            </h4>
            <div className="space-y-2">
              {profiles.length === 0 ? (
                <div className="p-4 text-center text-xs text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg">
                  No printer profiles saved yet.
                </div>
              ) : (
                profiles.map((prof) => {
                  const isActive = prof.id === activeProfileId;
                  return (
                    <div
                      key={prof.id}
                      className={`p-2.5 rounded-lg border flex items-center justify-between gap-2 ${
                        isActive
                          ? 'bg-[#EFF6FF] border-[#2563EB]'
                          : 'bg-[#FFFFFF] border-[#E2E8F0]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Printer className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                          <span className="text-xs font-bold text-[#0F172A] truncate">
                            {prof.name}
                          </span>
                          {isActive && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#2563EB] text-white text-[10px] font-semibold">
                              <Check className="w-2.5 h-2.5" />
                              Active
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#475569] mt-0.5 font-mono">
                          {prof.paper} · {prof.docMode} · {prof.borderless ? 'Borderless' : 'Margins'} · Offset ({prof.offsetXmm}mm, {prof.offsetYmm}mm) · {prof.scalePercent}%
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => onSelectProfile(prof.id)}
                            className="px-2.5 py-1 rounded bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#E2E8F0] hover:border-[#BFDBFE] text-[11px] font-semibold text-[#1D4ED8]"
                          >
                            Use
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteProfile(prof.id)}
                          aria-label={`Delete ${prof.name}`}
                          className="p-1.5 rounded text-[#475569] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Add Printer Profile Form */}
          <form
            onSubmit={handleAddProfile}
            className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3 space-y-3"
          >
            <h4 className="text-xs font-bold text-[#0F172A]">Add Printer Profile</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-[#475569] mb-1">
                  Printer Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Epson L805 Photo 4x6"
                  className="w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#475569] mb-1">
                  Default Paper
                </label>
                <select
                  value={paper}
                  onChange={(e) => setPaper(e.target.value as PaperSize)}
                  className="w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1.5 text-xs font-semibold text-[#0F172A]"
                >
                  <option value="A4">A4</option>
                  <option value="4x6">4×6 in</option>
                  <option value="5x7">5×7 in</option>
                  <option value="Letter">Letter</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-[#475569] mb-1">
                  Color Mode
                </label>
                <select
                  value={docMode}
                  onChange={(e) => setDocMode(e.target.value as DocOutputMode)}
                  className="w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1.5 text-xs text-[#0F172A]"
                >
                  <option value="color-preserve">Color Preserve</option>
                  <option value="grayscale">Grayscale</option>
                  <option value="bw-binarized">B&amp;W Binarized</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#475569] mb-1">
                  X Offset (mm)
                </label>
                <input
                  type="number"
                  min={-20}
                  max={20}
                  step={0.5}
                  value={offsetXmm}
                  onChange={(e) => setOffsetXmm(Number(e.target.value))}
                  className="w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1.5 text-xs font-mono text-[#0F172A]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#475569] mb-1">
                  Y Offset (mm)
                </label>
                <input
                  type="number"
                  min={-20}
                  max={20}
                  step={0.5}
                  value={offsetYmm}
                  onChange={(e) => setOffsetYmm(Number(e.target.value))}
                  className="w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1.5 text-xs font-mono text-[#0F172A]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#475569] mb-1">
                  Scale (%)
                </label>
                <input
                  type="number"
                  min={90}
                  max={110}
                  step={0.5}
                  value={scalePercent}
                  onChange={(e) => setScalePercent(Number(e.target.value))}
                  className="w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1.5 text-xs font-mono text-[#0F172A]"
                />
              </div>
            </div>

            {error && (
              <div className="text-xs font-medium text-[#DC2626]">{error}</div>
            )}

            <div className="flex items-center justify-between pt-1">
              <label className="inline-flex items-center gap-1.5 text-xs text-[#0F172A] cursor-pointer">
                <input
                  type="checkbox"
                  checked={borderless}
                  onChange={(e) => setBorderless(e.target.checked)}
                  className="rounded border-[#CBD5E1] text-[#2563EB]"
                />
                <span>Borderless by default</span>
              </label>

              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : 'Save Profile'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
