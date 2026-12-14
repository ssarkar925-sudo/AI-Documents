import React, { useRef, useState } from 'react';
import { Camera, CheckCircle2, FileUp, Loader2, Printer, ShieldCheck } from 'lucide-react';
import { uploadFiles } from '../api';
import { SlotType } from '../types';

interface MobileUploadPageProps {
  jobId: string;
  token?: string;
}

export const MobileUploadPage: React.FC<MobileUploadPageProps> = ({ jobId, token }) => {
  const [slot, setSlot] = useState<SlotType | ''>('');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadedNames, setUploadedNames] = useState<string[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const handleSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setUploading(true);
    setError(null);
    try {
      const items = await uploadFiles(jobId, files, {
        slot: slot === 'front' || slot === 'back' ? slot : undefined,
        token,
      });
      setUploadedNames((prev) => [
        ...prev,
        ...(items.length > 0 ? items.map((i) => i.filename) : files.map((f) => f.name)),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed. Please ask the counter operator.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  };

  return (
    <div className="min-h-screen bg-[#F1F5F9] text-[#0F172A] flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E2E8F0] rounded-2xl shadow-sm overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-[#2563EB] text-white flex items-center justify-center">
              <Printer className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-[#0F172A]">DocPrint Studio</h1>
              <p className="text-xs text-[#475569]">Direct Counter Upload</p>
            </div>
          </div>
          <span className="text-xs font-mono font-semibold px-2.5 py-1 rounded-md bg-[#FFFFFF] border border-[#E2E8F0] text-[#0F172A]">
            Job #{jobId.slice(0, 8)}
          </span>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          <p className="text-sm text-[#475569] leading-relaxed">
            Send your original photo, ID card, or PDF directly to the print counter without compression.
          </p>

          {/* Optional ID Slot */}
          <div>
            <label className="block text-xs font-semibold text-[#0F172A] mb-1.5">
              Document / ID Side (Optional)
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: '', label: 'Auto / Doc' },
                  { id: 'front', label: 'ID Front' },
                  { id: 'back', label: 'ID Back' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => setSlot(opt.id)}
                  className={`py-2 px-2 rounded-lg text-xs font-semibold border transition-colors ${
                    slot === opt.id
                      ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                      : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Primary Actions */}
          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-3.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-sm disabled:opacity-50"
            >
              {uploading ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <FileUp className="w-5 h-5" />
              )}
              <span>{uploading ? 'Uploading to Counter...' : 'Choose Photos or PDF'}</span>
            </button>

            <button
              type="button"
              disabled={uploading}
              onClick={() => cameraInputRef.current?.click()}
              className="w-full py-3 px-4 rounded-xl bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#0F172A] border border-[#E2E8F0] font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Camera className="w-5 h-5 text-[#2563EB]" />
              <span>Take Photo with Camera</span>
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,application/pdf"
            className="hidden"
            onChange={(e) => handleSelected(e.target.files)}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => handleSelected(e.target.files)}
          />

          {error && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#B91C1C]">
              {error}
            </div>
          )}

          {uploadedNames.length > 0 && (
            <div className="p-3.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#047857]">
                <CheckCircle2 className="w-4 h-4" />
                <span>Sent to print counter!</span>
              </div>
              <ul className="space-y-1 text-xs text-[#065F46]">
                {uploadedNames.map((name, i) => (
                  <li key={`${name}-${i}`} className="truncate font-medium">
                    • {name}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="pt-2 border-t border-[#E2E8F0] flex items-center gap-2 text-[11px] text-[#475569]">
            <ShieldCheck className="w-4 h-4 text-[#2563EB] shrink-0" />
            <span>
              Encrypted ephemeral transfer · Auto-deleted after printing (max 30 min TTL).
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
