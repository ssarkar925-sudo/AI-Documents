import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, ExternalLink, Loader2, QrCode, Smartphone, X } from 'lucide-react';
import { JobInfo } from '../types';
import { fetchStandeeBlob } from '../api';

interface QrUploadModalProps {
  job: JobInfo;
  onClose: () => void;
}

export const QrUploadModal: React.FC<QrUploadModalProps> = ({ job, onClose }) => {
  const [copied, setCopied] = useState(false);
  const [copiedOrderUrl, setCopiedOrderUrl] = useState(false);
  const [downloadingStandee, setDownloadingStandee] = useState(false);
  const [standeeError, setStandeeError] = useState<string | null>(null);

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

  const fullUrl = job.qrUploadUrl.startsWith('http')
    ? job.qrUploadUrl
    : `${window.location.origin}${job.qrUploadUrl.startsWith('/') ? '' : '/'}${job.qrUploadUrl}`;
  const standeeOrderUrl = `${window.location.origin}/order`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleCopyOrderUrl = async () => {
    try {
      await navigator.clipboard.writeText(standeeOrderUrl);
      setCopiedOrderUrl(true);
      setTimeout(() => setCopiedOrderUrl(false), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleDownloadStandee = async () => {
    setDownloadingStandee(true);
    setStandeeError(null);
    try {
      const blob = await fetchStandeeBlob(window.location.origin);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'docprint-standee-a5.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      setStandeeError(
        err instanceof Error ? err.message : 'Failed to download standee QR PDF'
      );
    } finally {
      setDownloadingStandee(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#18181B]/35 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-modal-title"
    >
      <div
        className="bg-[#FFFFFF] border border-[#E5E1D8] rounded-xl shadow-xl max-w-md w-full overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[#E5E1D8] bg-[#FAF9F6] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode className="w-4 h-4 text-[#18181B]" />
            <h3 id="qr-modal-title" className="text-sm font-bold text-[#18181B]">
              Customer Phone QR Upload
            </h3>
          </div>
          <button
            type="button"
            aria-label="Close QR upload modal"
            onClick={onClose}
            className="p-1 rounded-md text-[#57534E] hover:text-[#18181B] hover:bg-[#E5E1D8]/50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 flex flex-col items-center text-center">
          <p className="text-xs text-[#57534E] mb-4 leading-relaxed">
            Ask the walk-in customer to scan this QR code with their phone camera. Files upload directly into <strong>Job #{job.jobId.slice(0, 8)}</strong> without messaging-app compression.
          </p>

          <div className="p-3 bg-[#FFFFFF] border-2 border-[#E5E1D8] rounded-xl shadow-sm">
            {job.qrDataUrl ? (
              <img
                src={job.qrDataUrl}
                alt="Mobile Upload QR Code"
                className="w-48 h-48 object-contain"
              />
            ) : (
              <div className="w-48 h-48 bg-[#FAF9F6] flex items-center justify-center text-xs text-[#57534E]">
                QR Code unavailable
              </div>
            )}
          </div>

          <div className="mt-4 w-full flex items-center gap-1.5 bg-[#FAF9F6] border border-[#E5E1D8] rounded-lg px-2.5 py-1.5">
            <Smartphone className="w-3.5 h-3.5 text-[#57534E] shrink-0" />
            <input
              type="text"
              readOnly
              value={fullUrl}
              className="flex-1 bg-transparent text-[11px] font-mono text-[#18181B] focus:outline-none truncate"
            />
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#FFFFFF] border border-[#E5E1D8] hover:bg-[#F4F2EC] text-[11px] font-semibold text-[#18181B] shrink-0"
            >
              {copied ? (
                <>
                  <Check className="w-3 h-3 text-[#10B981]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>

          <div className="mt-4 w-full flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 text-[#047857] font-medium">
              <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
              Ready for phone uploads · {job.items.length} file(s) in job
            </span>

            <a
              href={job.qrUploadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#18181B] font-semibold hover:underline"
            >
              <span>Open link</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          {/* Permanent Acrylic Standee QR */}
          <div className="mt-4 pt-4 border-t border-[#E5E1D8] w-full text-left space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-[#18181B]">
                  Permanent Standee QR (Self-Service)
                </div>
                <p className="text-[11px] text-[#57534E]">
                  Print once for your counter — walk-in orders arrive in <strong>Orders</strong> with a token #.
                </p>
              </div>
            </div>

            <div className="w-full flex items-center gap-1.5 bg-[#FAF9F6] border border-[#E5E1D8] rounded-lg px-2.5 py-1.5">
              <QrCode className="w-3.5 h-3.5 text-[#18181B] shrink-0" />
              <input
                type="text"
                readOnly
                value={standeeOrderUrl}
                aria-label="Permanent standee order URL"
                className="flex-1 bg-transparent text-[11px] font-mono text-[#18181B] focus:outline-none truncate"
              />
              <button
                type="button"
                onClick={handleCopyOrderUrl}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#FFFFFF] border border-[#E5E1D8] hover:bg-[#F4F2EC] text-[11px] font-semibold text-[#18181B] shrink-0"
              >
                {copiedOrderUrl ? (
                  <>
                    <Check className="w-3 h-3 text-[#10B981]" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            <button
              type="button"
              disabled={downloadingStandee}
              onClick={handleDownloadStandee}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#18181B] hover:bg-[#27272A] text-white text-xs font-semibold transition-colors disabled:opacity-50"
            >
              {downloadingStandee ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>
                {downloadingStandee
                  ? 'Generating Standee PDF...'
                  : 'Download Permanent Standee QR (A5 PDF)'}
              </span>
            </button>

            {standeeError && (
              <p className="text-[11px] font-medium text-[#DC2626]">{standeeError}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
