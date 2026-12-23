import React, { useEffect, useState } from 'react';
import { BarChart3, Check, IndianRupee, Lock, Plus, Printer, RefreshCw, Save, ShieldCheck, Trash2, X } from 'lucide-react';
import { DocOutputMode, PaperSize, PrinterProfile, ShopPricing, ShopSettings, ShopStats } from '../types';

const TTL_PRESETS: Array<{ label: string; seconds: number }> = [
  { label: '5 min', seconds: 300 },
  { label: '15 min', seconds: 900 },
  { label: '30 min', seconds: 1800 },
  { label: '60 min', seconds: 3600 },
];

interface ShopDashboardModalProps {
  stats: ShopStats;
  pricing: ShopPricing;
  settings: ShopSettings;
  pinRequired: boolean;
  pinSource: 'env' | 'ui' | 'none';
  profiles: PrinterProfile[];
  activeProfileId: string | null;
  receiptWidthMm: 58 | 80;
  onChangeReceiptWidth: (w: 58 | 80) => void;
  onSelectProfile: (profileId: string) => void;
  onSaveProfile: (profile: Omit<PrinterProfile, 'id'>) => Promise<void>;
  onDeleteProfile: (id: string) => Promise<void>;
  onSavePricing: (pricing: ShopPricing) => Promise<void>;
  onSaveSettings: (patch: Partial<Omit<ShopSettings, 'pinSource'>>) => Promise<void>;
  onSaveCounterPin: (pin: string | null) => Promise<void>;
  onLockCounter: () => void;
  onRefreshStats: () => Promise<void>;
  onClose: () => void;
}

export const ShopDashboardModal: React.FC<ShopDashboardModalProps> = ({
  stats,
  pricing,
  settings,
  pinRequired,
  pinSource,
  profiles,
  activeProfileId,
  receiptWidthMm,
  onChangeReceiptWidth,
  onSelectProfile,
  onSaveProfile,
  onDeleteProfile,
  onSavePricing,
  onSaveSettings,
  onSaveCounterPin,
  onLockCounter,
  onRefreshStats,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'branding'>('overview');
  const [name, setName] = useState('');
  const [paper, setPaper] = useState<PaperSize>('A4');
  const [docMode, setDocMode] = useState<DocOutputMode>('color-preserve');
  const [borderless, setBorderless] = useState(false);
  const [offsetXmm, setOffsetXmm] = useState(0);
  const [offsetYmm, setOffsetYmm] = useState(0);
  const [scalePercent, setScalePercent] = useState(100);
  const [saving, setSaving] = useState(false);
  const [savingPrices, setSavingPrices] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [savingPin, setSavingPin] = useState(false);
  const [draftPricing, setDraftPricing] = useState<ShopPricing>(pricing);
  const [draftSettings, setDraftSettings] = useState<ShopSettings>(settings);
  const [newPin, setNewPin] = useState('');
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraftPricing(pricing);
  }, [pricing]);

  useEffect(() => {
    setDraftSettings(settings);
  }, [settings]);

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
      className="fixed inset-0 z-50 bg-[#18181B]/35 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="shop-dashboard-title"
    >
      <div
        className="bg-[#FFFFFF] border border-[#E5E1D8] rounded-xl shadow-xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#E5E1D8] bg-[#FAF9F6] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#18181B]" />
            <h3 id="shop-dashboard-title" className="text-sm font-bold text-[#18181B]">
              Shop Counter Dashboard
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-md border border-[#E5E1D8] bg-[#FFFFFF] p-0.5">
              <button
                type="button"
                onClick={() => setActiveTab('overview')}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
                  activeTab === 'overview'
                    ? 'bg-[#18181B] text-white'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                Counter &amp; Printers
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('branding')}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
                  activeTab === 'branding'
                    ? 'bg-[#18181B] text-white'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                Branding &amp; Security
              </button>
            </div>
            <button
              type="button"
              aria-label="Close shop dashboard"
              onClick={onClose}
              className="p-1 rounded-md text-[#57534E] hover:text-[#18181B] hover:bg-[#E5E1D8]/50"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-4 space-y-5 overflow-y-auto">
          {activeTab === 'branding' ? (
            <div className="space-y-4">
              {/* Shop Branding & Receipt */}
              <div className="bg-[#FAF9F6] border border-[#E5E1D8] rounded-lg p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-[#18181B]">
                    Shop Branding &amp; Thermal Receipt
                  </h4>
                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={async () => {
                      setSavingSettings(true);
                      try {
                        await onSaveSettings({
                          shopName: draftSettings.shopName.trim() || 'DocPrint Studio',
                          receiptSubtitle: draftSettings.receiptSubtitle.trim(),
                          receiptFooter: draftSettings.receiptFooter.trim(),
                          receiptWidthMm: draftSettings.receiptWidthMm,
                          jobTtlSeconds: draftSettings.jobTtlSeconds,
                          upiId: (draftSettings.upiId ?? '').trim(),
                        });
                      } finally {
                        setSavingSettings(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#18181B] hover:bg-[#27272A] text-white text-[11px] font-semibold disabled:opacity-50"
                  >
                    <Save className="w-3 h-3" />
                    <span>{savingSettings ? 'Saving...' : 'Save Settings'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                      Shop Name (Receipt Header)
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={draftSettings.shopName}
                      onChange={(e) =>
                        setDraftSettings((prev) => ({ ...prev, shopName: e.target.value }))
                      }
                      placeholder="DocPrint Studio"
                      className="w-full rounded-md border border-[#E5E1D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#18181B] focus:outline-none focus:border-[#18181B]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                      Receipt Subtitle / Phone
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={draftSettings.receiptSubtitle}
                      onChange={(e) =>
                        setDraftSettings((prev) => ({ ...prev, receiptSubtitle: e.target.value }))
                      }
                      placeholder="Print & Document Counter"
                      className="w-full rounded-md border border-[#E5E1D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#18181B] focus:outline-none focus:border-[#18181B]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                      Receipt Footer Note
                    </label>
                    <input
                      type="text"
                      maxLength={160}
                      value={draftSettings.receiptFooter}
                      onChange={(e) =>
                        setDraftSettings((prev) => ({ ...prev, receiptFooter: e.target.value }))
                      }
                      placeholder="Files auto-wipe after privacy timer."
                      className="w-full rounded-md border border-[#E5E1D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#18181B] focus:outline-none focus:border-[#18181B]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                      UPI ID (Optional — Zero-Fee Payment QR)
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={draftSettings.upiId ?? ''}
                      onChange={(e) =>
                        setDraftSettings((prev) => ({ ...prev, upiId: e.target.value }))
                      }
                      placeholder="e.g. yourshop@upi"
                      className="w-full rounded-md border border-[#E5E1D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-mono text-[#18181B] focus:outline-none focus:border-[#18181B]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <span className="block text-[11px] font-medium text-[#57534E] mb-1">
                      Privacy Auto-Wipe Timer (New Jobs)
                    </span>
                    <div className="inline-flex rounded-md border border-[#E5E1D8] bg-[#FFFFFF] p-0.5">
                      {TTL_PRESETS.map((preset) => (
                        <button
                          key={preset.seconds}
                          type="button"
                          onClick={() =>
                            setDraftSettings((prev) => ({ ...prev, jobTtlSeconds: preset.seconds }))
                          }
                          className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
                            draftSettings.jobTtlSeconds === preset.seconds
                              ? 'bg-[#18181B] text-white'
                              : 'text-[#57534E] hover:text-[#18181B]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <span className="block text-[11px] font-medium text-[#57534E] mb-1">
                      Default Receipt Roll Width
                    </span>
                    <div className="inline-flex rounded-md border border-[#E5E1D8] bg-[#FFFFFF] p-0.5">
                      {([80, 58] as const).map((w) => (
                        <button
                          key={w}
                          type="button"
                          onClick={() => {
                            setDraftSettings((prev) => ({ ...prev, receiptWidthMm: w }));
                            onChangeReceiptWidth(w);
                          }}
                          className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
                            draftSettings.receiptWidthMm === w
                              ? 'bg-[#18181B] text-white'
                              : 'text-[#57534E] hover:text-[#18181B]'
                          }`}
                        >
                          {w} mm
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Counter PIN Security */}
              <div className="bg-[#FAF9F6] border border-[#E5E1D8] rounded-lg p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#18181B]" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#18181B]">
                      Counter PIN Protection
                    </h4>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                        pinRequired
                          ? 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]'
                          : 'bg-[#FFFFFF] text-[#57534E] border-[#E5E1D8]'
                      }`}
                    >
                      {pinSource === 'env'
                        ? 'Locked via Env'
                        : pinRequired
                          ? 'PIN Active'
                          : 'No PIN Set'}
                    </span>
                    {pinRequired && (
                      <button
                        type="button"
                        onClick={onLockCounter}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#FFFFFF] border border-[#E5E1D8] hover:bg-[#F4F2EC] text-[11px] font-semibold text-[#18181B]"
                      >
                        <Lock className="w-3 h-3" />
                        <span>Lock Counter</span>
                      </button>
                    )}
                  </div>
                </div>

                {pinSource === 'env' ? (
                  <p className="text-xs text-[#57534E]">
                    Counter PIN is enforced by the server <code className="px-1 py-0.5 bg-[#FFFFFF] border border-[#E5E1D8] rounded text-[11px]">SHOP_PIN</code> environment variable and cannot be changed from the UI.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <p className="text-xs text-[#57534E]">
                      Protect counter actions and customer jobs with a 4–32 character PIN (stored as a salted scrypt hash).
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="password"
                        value={newPin}
                        onChange={(e) => setNewPin(e.target.value)}
                        placeholder={pinRequired ? 'New PIN (4–32 chars)' : 'Set Counter PIN (4–32 chars)'}
                        className="flex-1 min-w-[180px] rounded-md border border-[#E5E1D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-mono text-[#18181B] focus:outline-none focus:border-[#18181B]"
                      />
                      <button
                        type="button"
                        disabled={savingPin || newPin.trim().length < 4}
                        onClick={async () => {
                          setSavingPin(true);
                          setPinMsg(null);
                          try {
                            await onSaveCounterPin(newPin.trim());
                            setNewPin('');
                            setPinMsg('Counter PIN updated.');
                          } catch (err) {
                            setPinMsg(err instanceof Error ? err.message : 'Failed to update PIN');
                          } finally {
                            setSavingPin(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-md bg-[#18181B] hover:bg-[#27272A] text-white text-xs font-semibold disabled:opacity-50"
                      >
                        {savingPin ? 'Saving...' : pinRequired ? 'Update PIN' : 'Enable PIN'}
                      </button>
                      {pinRequired && (
                        <button
                          type="button"
                          disabled={savingPin}
                          onClick={async () => {
                            setSavingPin(true);
                            setPinMsg(null);
                            try {
                              await onSaveCounterPin(null);
                              setNewPin('');
                              setPinMsg('Counter PIN disabled.');
                            } catch (err) {
                              setPinMsg(err instanceof Error ? err.message : 'Failed to disable PIN');
                            } finally {
                              setSavingPin(false);
                            }
                          }}
                          className="px-3 py-1.5 rounded-md bg-[#FFFFFF] border border-[#FECACA] hover:bg-[#FEF2F2] text-[#DC2626] text-xs font-semibold disabled:opacity-50"
                        >
                          Disable PIN
                        </button>
                      )}
                    </div>
                    {pinMsg && (
                      <p className="text-xs font-medium text-[#18181B]">{pinMsg}</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
          {/* Today's Stats */}
          <div className="bg-[#FAF9F6] border border-[#E5E1D8] rounded-lg p-3">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-bold uppercase tracking-wider text-[#18181B]">
                Today&apos;s Counter Activity {stats.date ? `(${stats.date})` : ''}
              </span>
              <div className="flex items-center gap-2">
                <span
                  data-testid="persistence-badge"
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                    stats.persistence === 'supabase'
                      ? 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]'
                      : 'bg-[#FFFFFF] text-[#57534E] border-[#E5E1D8]'
                  }`}
                >
                  {stats.persistence === 'supabase' ? 'Supabase Synced' : 'Local JSON'}
                </span>
                <button
                  type="button"
                  onClick={onRefreshStats}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#FFFFFF] border border-[#E5E1D8] hover:bg-[#F4F2EC] text-[11px] font-medium text-[#57534E]"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Refresh</span>
                </button>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="bg-[#FFFFFF] border border-[#E5E1D8] rounded-md p-3">
                <div className="text-[11px] font-medium text-[#57534E]">
                  Sheets Printed Today
                </div>
                <div className="text-2xl font-bold text-[#18181B] font-mono mt-0.5">
                  {stats.sheetsPrintedToday}
                </div>
              </div>
              <div className="bg-[#FFFFFF] border border-[#E5E1D8] rounded-md p-3">
                <div className="text-[11px] font-medium text-[#57534E]">
                  Jobs Completed Today
                </div>
                <div className="text-2xl font-bold text-[#18181B] font-mono mt-0.5">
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
          <div className="bg-[#FAF9F6] border border-[#E5E1D8] rounded-lg p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#18181B]">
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
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#18181B] hover:bg-[#27272A] text-white text-[11px] font-semibold disabled:opacity-50"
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
                  { key: 'collage', label: 'Collage' },
                  { key: 'portalExport', label: 'Portal KB' },
                ] as Array<{ key: keyof Omit<ShopPricing, 'currency'>; label: string }>
              ).map(({ key, label }) => (
                <div key={key} className="bg-[#FFFFFF] border border-[#E5E1D8] rounded p-1.5">
                  <label className="block text-[10px] font-medium text-[#57534E]">
                    {label}
                  </label>
                  <input
                    type="number"
                    aria-label={`${label} price`}
                    min={0}
                    max={10000}
                    value={draftPricing[key] ?? (key === 'collage' ? 40 : 0)}
                    onChange={(e) =>
                      setDraftPricing((prev) => ({
                        ...prev,
                        [key]: Math.max(0, Number(e.target.value)),
                      }))
                    }
                    className="w-full mt-0.5 text-xs font-mono font-semibold text-[#18181B] focus:outline-none"
                  />
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] font-medium text-[#57534E]">
                Thermal Receipt Paper Width
              </span>
              <div className="inline-flex rounded-md border border-[#E5E1D8] bg-[#FFFFFF] p-0.5">
                {([80, 58] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => onChangeReceiptWidth(w)}
                    className={`px-2.5 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                      receiptWidthMm === w
                        ? 'bg-[#18181B] text-white'
                        : 'text-[#57534E] hover:text-[#18181B]'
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
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#18181B] mb-2">
              Printer Calibration Profiles (Zero Customer PII)
            </h4>
            <div className="space-y-2">
              {profiles.length === 0 ? (
                <div className="p-4 text-center text-xs text-[#57534E] bg-[#FAF9F6] border border-[#E5E1D8] rounded-lg">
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
                          ? 'bg-[#ECFDF5] border-[#18181B]'
                          : 'bg-[#FFFFFF] border-[#E5E1D8]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Printer className="w-3.5 h-3.5 text-[#18181B] shrink-0" />
                          <span className="text-xs font-bold text-[#18181B] truncate">
                            {prof.name}
                          </span>
                          {isActive && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#18181B] text-white text-[10px] font-semibold">
                              <Check className="w-2.5 h-2.5" />
                              Active
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#57534E] mt-0.5 font-mono">
                          {prof.paper} · {prof.docMode} · {prof.borderless ? 'Borderless' : 'Margins'} · Offset ({prof.offsetXmm}mm, {prof.offsetYmm}mm) · {prof.scalePercent}%
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => onSelectProfile(prof.id)}
                            className="px-2.5 py-1 rounded bg-[#FAF9F6] hover:bg-[#ECFDF5] border border-[#E5E1D8] hover:border-[#A7F3D0] text-[11px] font-semibold text-[#065F46]"
                          >
                            Use
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteProfile(prof.id)}
                          aria-label={`Delete ${prof.name}`}
                          className="p-1.5 rounded text-[#57534E] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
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
            className="bg-[#FAF9F6] border border-[#E5E1D8] rounded-lg p-3 space-y-3"
          >
            <h4 className="text-xs font-bold text-[#18181B]">Add Printer Profile</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                  Printer Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Epson L805 Photo 4x6"
                  className="w-full rounded-md border border-[#E5E1D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#18181B] focus:outline-none focus:border-[#18181B]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                  Default Paper
                </label>
                <select
                  value={paper}
                  onChange={(e) => setPaper(e.target.value as PaperSize)}
                  className="w-full rounded-md border border-[#E5E1D8] bg-[#FFFFFF] px-2 py-1.5 text-xs font-semibold text-[#18181B]"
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
                <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                  Color Mode
                </label>
                <select
                  value={docMode}
                  onChange={(e) => setDocMode(e.target.value as DocOutputMode)}
                  className="w-full rounded-md border border-[#E5E1D8] bg-[#FFFFFF] px-2 py-1.5 text-xs text-[#18181B]"
                >
                  <option value="color-preserve">Color Preserve</option>
                  <option value="grayscale">Grayscale</option>
                  <option value="bw-binarized">B&amp;W Binarized</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                  X Offset (mm)
                </label>
                <input
                  type="number"
                  min={-20}
                  max={20}
                  step={0.5}
                  value={offsetXmm}
                  onChange={(e) => setOffsetXmm(Number(e.target.value))}
                  className="w-full rounded-md border border-[#E5E1D8] bg-[#FFFFFF] px-2 py-1.5 text-xs font-mono text-[#18181B]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                  Y Offset (mm)
                </label>
                <input
                  type="number"
                  min={-20}
                  max={20}
                  step={0.5}
                  value={offsetYmm}
                  onChange={(e) => setOffsetYmm(Number(e.target.value))}
                  className="w-full rounded-md border border-[#E5E1D8] bg-[#FFFFFF] px-2 py-1.5 text-xs font-mono text-[#18181B]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                  Scale (%)
                </label>
                <input
                  type="number"
                  min={90}
                  max={110}
                  step={0.5}
                  value={scalePercent}
                  onChange={(e) => setScalePercent(Number(e.target.value))}
                  className="w-full rounded-md border border-[#E5E1D8] bg-[#FFFFFF] px-2 py-1.5 text-xs font-mono text-[#18181B]"
                />
              </div>
            </div>

            {error && (
              <div className="text-xs font-medium text-[#DC2626]">{error}</div>
            )}

            <div className="flex items-center justify-between pt-1">
              <label className="inline-flex items-center gap-1.5 text-xs text-[#18181B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={borderless}
                  onChange={(e) => setBorderless(e.target.checked)}
                  className="rounded border-[#D6D1C7] text-[#18181B]"
                />
                <span>Borderless by default</span>
              </label>

              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#18181B] hover:bg-[#27272A] text-white text-xs font-semibold disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : 'Save Profile'}</span>
              </button>
            </div>
          </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
