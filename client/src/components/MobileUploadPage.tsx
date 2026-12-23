import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Camera,
  CheckCircle2,
  CreditCard,
  Download,
  FileText,
  FileUp,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Pencil,
  Printer,
  RefreshCw,
  RotateCw,
  Scissors,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserSquare2,
  X,
} from 'lucide-react';
import {
  apiUrl,
  fetchPublicShopInfo,
  fetchUpiQr,
  getJob,
  portalExportItem,
  processJobItems,
  registerJobToken,
  removeJobItem,
  reorderJobItems,
  startPublicOrder,
  submitCustomerOrder,
  uploadFiles,
} from '../api';
import { COLLAGE_TEMPLATES, estimateOrderPrice, getPresetConfig } from '../presets';
import type {
  CollageOptions,
  CollageTemplate,
  JobItem,
  PaperSize,
  PipelineRecipe,
  PresetId,
  PrintOrder,
  ShopPricing,
  SlotType,
} from '../types';
import { CollagePreviewGrid } from './CollagePreviewGrid';
import { MobileCropEditor } from './MobileCropEditor';

export interface MobileUploadPageProps {
  jobId?: string;
  token?: string;
  mode?: 'standee' | 'job' | 'upload';
}

type WizardStep = 1 | 2 | 3 | 4;
type UiLang = 'en' | 'hi' | 'bn';

const UI_COPY: Record<
  UiLang,
  {
    autoDelete: string;
    stepUpload: string;
    stepEdit: string;
    stepLayout: string;
    stepSend: string;
    uploadTitle: string;
    uploadSub: string;
    chooseFiles: string;
    takePhoto: string;
    nextEdit: string;
    editTitle: string;
    editSub: string;
    addMore: string;
    back: string;
    nextLayout: string;
    layoutTitle: string;
    layoutSub: string;
    paperSize: string;
    copies: string;
    addCutMarks: string;
    reviewPrice: string;
    reviewTitle: string;
    reviewSub: string;
    payAtCounter: string;
    printType: string;
    filesLabel: string;
    sentTitle: string;
    tokenLabel: string;
    showToken: string;
    estTotal: string;
    startAnother: string;
    sendOrder: string;
    sendingOrder: string;
    scanPayUpi: string;
    openUpiApp: string;
    portalDownload: string;
  }
> = {
  en: {
    autoDelete: 'Auto-deleted after print',
    stepUpload: 'Upload',
    stepEdit: 'Edit',
    stepLayout: 'Layout',
    stepSend: 'Send',
    uploadTitle: 'Upload Photos or PDF',
    uploadSub: 'Zero compression — send directly from your phone gallery or camera.',
    chooseFiles: 'Choose Photos or PDF',
    takePhoto: 'Take Photo with Camera',
    nextEdit: 'Next: Edit',
    editTitle: 'Crop, Rotate & Clean',
    editSub: 'Tap any photo to crop, auto-clean, or swap background.',
    addMore: '+ Add more',
    back: 'Back',
    nextLayout: 'Next: Layout & Collage',
    layoutTitle: 'Layout & Collage',
    layoutSub: 'Choose a print style, paper size, and number of copies.',
    paperSize: 'Paper Size',
    copies: 'Copies',
    addCutMarks: 'Add Cut Marks',
    reviewPrice: 'Review & Price',
    reviewTitle: 'Review & Send Order',
    reviewSub: 'Confirm your print details and get your counter token.',
    payAtCounter: 'Pay at counter after printing',
    printType: 'Print Type',
    filesLabel: 'Files',
    sentTitle: 'Sent to Print Counter!',
    tokenLabel: 'Your Order Token',
    showToken: 'Show this token at the counter',
    estTotal: 'Estimated Total',
    startAnother: 'Start Another Print Order',
    sendOrder: 'Send to Print Counter',
    sendingOrder: 'Sending Order...',
    scanPayUpi: 'Scan to Pay via UPI (Zero Fees)',
    openUpiApp: 'Open UPI App to Pay',
    portalDownload: 'Download Exam/Portal JPEG',
  },
  hi: {
    autoDelete: 'प्रिंट के बाद अपने-आप डिलीट',
    stepUpload: 'अपलोड',
    stepEdit: 'एडिट',
    stepLayout: 'लेआउट',
    stepSend: 'भेजें',
    uploadTitle: 'फोटो या PDF अपलोड करें',
    uploadSub: 'बिना क्वालिटी घटाए सीधे फोन गैलरी या कैमरे से भेजें।',
    chooseFiles: 'फोटो या PDF चुनें',
    takePhoto: 'कैमरे से फोटो लें',
    nextEdit: 'आगे: एडिट',
    editTitle: 'क्रॉप, घुमाएँ और साफ करें',
    editSub: 'क्रॉप, ऑटो-क्लीन या बैकग्राउंड बदलने के लिए फोटो पर टैप करें।',
    addMore: '+ और जोड़ें',
    back: 'पीछे',
    nextLayout: 'आगे: लेआउट और कोलाज',
    layoutTitle: 'लेआउट और कोलाज',
    layoutSub: 'प्रिंट स्टाइल, पेपर साइज और कॉपी संख्या चुनें।',
    paperSize: 'पेपर साइज',
    copies: 'कॉपी',
    addCutMarks: 'कट मार्क्स जोड़ें',
    reviewPrice: 'समीक्षा और मूल्य',
    reviewTitle: 'ऑर्डर की समीक्षा करें और भेजें',
    reviewSub: 'विवरण की पुष्टि करें और काउंटर टोकन प्राप्त करें।',
    payAtCounter: 'प्रिंट के बाद काउंटर पर भुगतान करें',
    printType: 'प्रिंट प्रकार',
    filesLabel: 'फाइलें',
    sentTitle: 'प्रिंट काउंटर पर भेज दिया गया!',
    tokenLabel: 'आपका ऑर्डर टोकन',
    showToken: 'काउंटर पर यह टोकन नंबर दिखाएँ',
    estTotal: 'अनुमानित राशि',
    startAnother: 'नया प्रिंट ऑर्डर शुरू करें',
    sendOrder: 'प्रिंट काउंटर पर भेजें',
    sendingOrder: 'भेज रहे हैं...',
    scanPayUpi: 'UPI से भुगतान करें',
    openUpiApp: 'UPI ऐप खोलें',
    portalDownload: 'पोर्टल साइज JPEG डाउनलोड',
  },
  bn: {
    autoDelete: 'প্রিন্টের পর স্বয়ংক্রিয়ভাবে মুছে যাবে',
    stepUpload: 'আপলোড',
    stepEdit: 'এডিট',
    stepLayout: 'লেআউট',
    stepSend: 'পাঠান',
    uploadTitle: 'ছবি বা PDF আপলোড করুন',
    uploadSub: 'গুণমান না কমিয়ে সরাসরি গ্যালারি বা ক্যামেরা থেকে পাঠান।',
    chooseFiles: 'ছবি বা PDF বেছে নিন',
    takePhoto: 'ক্যামেরা দিয়ে ছবি তুলুন',
    nextEdit: 'পরবর্তী: এডিট',
    editTitle: 'ক্রপ, ঘোরান ও পরিষ্কার করুন',
    editSub: 'ক্রপ, অটো-ক্লিন বা ব্যাকগ্রাউন্ড বদলাতে ছবিতে ট্যাপ করুন।',
    addMore: '+ আরও যোগ করুন',
    back: 'পিছনে',
    nextLayout: 'পরবর্তী: লেআউট ও কোলাজ',
    layoutTitle: 'লেআউট ও কোলাজ',
    layoutSub: 'প্রিন্ট ধরন, কাগজের মাপ ও কপি সংখ্যা বেছে নিন।',
    paperSize: 'কাগজের মাপ',
    copies: 'কপি',
    addCutMarks: 'কাট মার্ক যোগ করুন',
    reviewPrice: 'রিভিউ ও দাম',
    reviewTitle: 'অর্ডার রিভিউ ও পাঠান',
    reviewSub: 'তথ্য যাচাই করে আপনার কাউন্টার টোকেন নিন।',
    payAtCounter: 'প্রিন্টের পরে কাউন্টারে পেমেন্ট করুন',
    printType: 'প্রিন্ট ধরন',
    filesLabel: 'ফাইল',
    sentTitle: 'প্রিন্ট কাউন্টারে পাঠানো হয়েছে!',
    tokenLabel: 'আপনার অর্ডার টোকেন',
    showToken: 'কাউন্টারে এই টোকেন নম্বরটি দেখান',
    estTotal: 'আনুমানিক মোট',
    startAnother: 'নতুন প্রিন্ট অর্ডার শুরু করুন',
    sendOrder: 'প্রিন্ট কাউন্টারে পাঠান',
    sendingOrder: 'পাঠানো হচ্ছে...',
    scanPayUpi: 'UPI দিয়ে পেমেন্ট করুন',
    openUpiApp: 'UPI অ্যাপ খুলুন',
    portalDownload: 'পোর্টাল সাইজ JPEG ডাউনলোড',
  },
};

interface StoredOrderSession {
  jobId: string;
  jobToken: string;
  expiresAt: string;
}

const SESSION_STORAGE_KEY = 'docprint_public_order_v1';

const DEFAULT_PRICING: ShopPricing = {
  currency: '₹',
  docClean: 5,
  docColor: 15,
  idCard: 20,
  aadhaarPan: 25,
  passport8up: 50,
  photo4x6: 30,
  collage: 40,
  portalExport: 20,
};

const DEFAULT_COLLAGE: CollageOptions = {
  template: '4-grid',
  orientation: 'portrait',
  gapMm: 3,
  bgColor: '#FFFFFF',
  fitMode: 'fill',
};

const CUSTOMER_PRESETS: Array<{
  id: PresetId;
  label: string;
  shortDesc: string;
  icon: 'doc' | 'doc-color' | 'id' | 'aadhaar' | 'passport' | 'photo' | 'collage';
}> = [
  { id: 'doc-clean-a4', label: 'Doc Clean A4', shortDesc: 'Sharp B&W / gray', icon: 'doc' },
  { id: 'doc-color-a4', label: 'Doc Color A4', shortDesc: 'Stamps & color ink', icon: 'doc-color' },
  { id: 'id-fb-a4', label: 'ID Front+Back', shortDesc: '1:1 card size', icon: 'id' },
  { id: 'aadhaar-pan-a4', label: 'Aadhaar+PAN', shortDesc: 'Combined A4 sheet', icon: 'aadhaar' },
  { id: 'passport-8up-4x6', label: 'Passport 8-up', shortDesc: '8 studio prints', icon: 'passport' },
  { id: 'photo-4x6', label: 'Photo 4×6', shortDesc: 'Glossy enhance', icon: 'photo' },
  { id: 'collage', label: 'Photo Collage', shortDesc: '7 grid & Polaroid', icon: 'collage' },
];

const PAPER_OPTIONS: Array<{ id: PaperSize; label: string }> = [
  { id: 'A4', label: 'A4' },
  { id: '4x6', label: '4×6"' },
  { id: '5x7', label: '5×7"' },
  { id: 'Letter', label: 'Letter' },
];

const COPY_OPTIONS = [1, 2, 4, 6, 8] as const;

const BG_SWATCHES: Array<{ value: CollageOptions['bgColor']; label: string }> = [
  { value: '#FFFFFF', label: 'White' },
  { value: '#FDF8F0', label: 'Cream' },
  { value: '#F1F5F9', label: 'Stone' },
];

const GAP_OPTIONS = [0, 2, 3, 5, 8] as const;

function readStoredSession(): StoredOrderSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredOrderSession>;
    if (!parsed.jobId || !parsed.jobToken || !parsed.expiresAt) return null;
    if (Date.parse(parsed.expiresAt) <= Date.now() + 30_000) return null;
    return {
      jobId: parsed.jobId,
      jobToken: parsed.jobToken,
      expiresAt: parsed.expiresAt,
    };
  } catch {
    return null;
  }
}

function saveStoredSession(session: StoredOrderSession | null): void {
  try {
    if (!session) {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return;
    }
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage errors
  }
}

function currencySymbol(currency?: string): string {
  if (!currency || currency.toUpperCase() === 'INR') return '₹';
  if (currency.toUpperCase() === 'USD') return '$';
  if (currency.toUpperCase() === 'EUR') return '€';
  if (currency.toUpperCase() === 'GBP') return '£';
  return currency;
}

function isPdfItem(item: JobItem): boolean {
  return (
    item.mimeType?.toLowerCase().includes('pdf') ||
    item.filename.toLowerCase().endsWith('.pdf')
  );
}

function buildAuthedMediaUrl(rawUrl: string, token?: string, cacheBust?: number): string {
  let url = apiUrl(rawUrl);
  if (token && !/[?&]token=/.test(url)) {
    url += `${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
  }
  if (cacheBust) {
    url += `${url.includes('?') ? '&' : '?'}v=${cacheBust}`;
  }
  return url;
}

function renderPresetIcon(icon: (typeof CUSTOMER_PRESETS)[number]['icon'], active: boolean) {
  const cls = `w-4 h-4 ${active ? 'text-[#18181B]' : 'text-[#57534E]'}`;
  switch (icon) {
    case 'doc':
      return <FileText className={cls} />;
    case 'doc-color':
      return <Sparkles className={cls} />;
    case 'id':
    case 'aadhaar':
      return <CreditCard className={cls} />;
    case 'passport':
      return <UserSquare2 className={cls} />;
    case 'photo':
      return <ImageIcon className={cls} />;
    case 'collage':
      return <LayoutGrid className={cls} />;
  }
}

export const MobileUploadPage: React.FC<MobileUploadPageProps> = ({
  jobId: propJobId,
  token: propToken,
  mode,
}) => {
  const isStandee = mode === 'standee' || !propJobId;

  const [activeJobId, setActiveJobId] = useState<string>(propJobId || '');
  const [activeJobToken, setActiveJobToken] = useState<string>(propToken || '');
  const [shopName, setShopName] = useState<string>('DocPrint Studio');
  const [pricing, setPricing] = useState<ShopPricing>(DEFAULT_PRICING);
  const [ttlMinutes, setTtlMinutes] = useState<number>(30);

  const [initializing, setInitializing] = useState<boolean>(true);
  const [initError, setInitError] = useState<string | null>(null);

  const [step, setStep] = useState<WizardStep>(1);
  const [lang, setLang] = useState<UiLang>('en');
  const [shopUpiId, setShopUpiId] = useState<string>('');
  const [upiQr, setUpiQr] = useState<{ upiUri: string; upiId: string; qrDataUrl: string } | null>(null);
  const [portalBusyPreset, setPortalBusyPreset] = useState<string | null>(null);
  const [portalItemId, setPortalItemId] = useState<string>('');
  const [portalMsg, setPortalMsg] = useState<string | null>(null);
  const [slot, setSlot] = useState<SlotType | ''>('');
  const [items, setItems] = useState<JobItem[]>([]);
  const [uploading, setUploading] = useState<boolean>(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editorBusy, setEditorBusy] = useState<boolean>(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Step 3 layout & order config
  const [preset, setPreset] = useState<PresetId>('doc-clean-a4');
  const [paper, setPaper] = useState<PaperSize>('A4');
  const [copies, setCopies] = useState<number>(1);
  const [cutMarks, setCutMarks] = useState<boolean>(false);
  const [borderless, setBorderless] = useState<boolean>(false);
  const [marginMm, setMarginMm] = useState<number>(5);
  const [sheetFitMode, setSheetFitMode] = useState<'fit' | 'fill'>('fit');
  const [collage, setCollage] = useState<CollageOptions>(DEFAULT_COLLAGE);
  const [customerName, setCustomerName] = useState<string>('');
  const [note, setNote] = useState<string>('');

  // Step 4 submission
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submittedOrder, setSubmittedOrder] = useState<PrintOrder | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const resetLocalOrderState = () => {
    setItems([]);
    setStep(1);
    setSlot('');
    setEditingItemId(null);
    setEditorError(null);
    setError(null);
    setSubmitting(false);
    setSubmittedOrder(null);
    setUpiQr(null);
    setPortalMsg(null);
    setCustomerName('');
    setNote('');
    setPreset('doc-clean-a4');
    setPaper('A4');
    setCopies(1);
    setCutMarks(false);
    setBorderless(false);
    setMarginMm(5);
    setSheetFitMode('fit');
    setCollage(DEFAULT_COLLAGE);
  };

  const startFreshStandeeOrder = useCallback(async () => {
    setInitializing(true);
    setInitError(null);
    saveStoredSession(null);
    resetLocalOrderState();
    try {
      const started = await startPublicOrder();
      registerJobToken(started.jobId, started.jobToken);
      setActiveJobId(started.jobId);
      setActiveJobToken(started.jobToken);
      if (started.shopName) setShopName(started.shopName);
      if (started.pricing) setPricing({ ...DEFAULT_PRICING, ...started.pricing });
      setTtlMinutes(Math.max(1, Math.round((started.ttlSeconds || 1800) / 60)));
      saveStoredSession({
        jobId: started.jobId,
        jobToken: started.jobToken,
        expiresAt: started.expiresAt,
      });
    } catch (err) {
      setInitError(
        err instanceof Error ? err.message : 'Unable to start order session. Please try again.'
      );
    } finally {
      setInitializing(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      setInitializing(true);
      setInitError(null);

      // Load public shop info in parallel (best-effort)
      fetchPublicShopInfo()
        .then((info) => {
          if (cancelled) return;
          if (info.shopName) setShopName(info.shopName);
          if (info.pricing) setPricing({ ...DEFAULT_PRICING, ...info.pricing });
          if (typeof info.upiId === 'string') setShopUpiId(info.upiId.trim());
          if (info.jobTtlSeconds) {
            setTtlMinutes(Math.max(1, Math.round(info.jobTtlSeconds / 60)));
          }
        })
        .catch(() => {
          // Keep defaults if shop-info unavailable
        });

      if (!isStandee && propJobId) {
        if (propToken) registerJobToken(propJobId, propToken);
        setActiveJobId(propJobId);
        setActiveJobToken(propToken || '');
        try {
          const job = await getJob(propJobId, propToken);
          if (!cancelled) {
            setItems(job.items);
            if (job.ttlSeconds) {
              setTtlMinutes(Math.max(1, Math.round(job.ttlSeconds / 60)));
            }
          }
        } catch (err) {
          if (!cancelled) {
            setInitError(
              err instanceof Error
                ? `This upload link is invalid or has expired (${err.message}). Please scan a fresh QR code at the counter.`
                : 'This upload link is invalid or has expired. Please scan a fresh QR code at the counter.'
            );
          }
        } finally {
          if (!cancelled) setInitializing(false);
        }
        return;
      }

      // Standee mode: resume unexpired session or start a fresh public order
      const saved = readStoredSession();
      if (saved) {
        registerJobToken(saved.jobId, saved.jobToken);
        try {
          const job = await getJob(saved.jobId, saved.jobToken);
          if (!cancelled) {
            setActiveJobId(saved.jobId);
            setActiveJobToken(saved.jobToken);
            setItems(job.items);
            if (job.ttlSeconds) {
              setTtlMinutes(Math.max(1, Math.round(job.ttlSeconds / 60)));
            }
            setInitializing(false);
          }
          return;
        } catch {
          saveStoredSession(null);
        }
      }

      try {
        const started = await startPublicOrder();
        if (cancelled) return;
        registerJobToken(started.jobId, started.jobToken);
        setActiveJobId(started.jobId);
        setActiveJobToken(started.jobToken);
        if (started.shopName) setShopName(started.shopName);
        if (started.pricing) setPricing({ ...DEFAULT_PRICING, ...started.pricing });
        setTtlMinutes(Math.max(1, Math.round((started.ttlSeconds || 1800) / 60)));
        saveStoredSession({
          jobId: started.jobId,
          jobToken: started.jobToken,
          expiresAt: started.expiresAt,
        });
      } catch (err) {
        if (!cancelled) {
          setInitError(
            err instanceof Error ? err.message : 'Unable to connect to print counter.'
          );
        }
      } finally {
        if (!cancelled) setInitializing(false);
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [isStandee, propJobId, propToken]);

  const handleSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !activeJobId) return;
    const files = Array.from(fileList);
    setUploading(true);
    setError(null);
    try {
      const uploaded = await uploadFiles(activeJobId, files, {
        slot: slot === 'front' || slot === 'back' ? slot : undefined,
        token: activeJobToken || undefined,
      });
      setItems((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Upload failed. Please try a smaller photo or ask the counter.'
      );
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    if (!activeJobId) return;
    setBusyItemId(itemId);
    setError(null);
    try {
      await removeJobItem(activeJobId, itemId, activeJobToken || undefined);
      setItems((prev) => {
        const next = prev.filter((it) => it.itemId !== itemId);
        if (next.length === 0 && step > 1) setStep(1);
        return next;
      });
      if (editingItemId === itemId) setEditingItemId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove file.');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleSwapItems = (indexA: number, indexB: number) => {
    setItems((prev) => {
      if (
        indexA < 0 ||
        indexB < 0 ||
        indexA >= prev.length ||
        indexB >= prev.length ||
        indexA === indexB
      ) {
        return prev;
      }
      const next = [...prev];
      const temp = next[indexA];
      next[indexA] = next[indexB];
      next[indexB] = temp;
      if (activeJobId) {
        reorderJobItems(
          activeJobId,
          next.map((it) => it.itemId),
          activeJobToken || undefined
        ).catch(() => undefined);
      }
      return next;
    });
  };

  const applyProcessToItem = async (item: JobItem, recipePatch: Partial<PipelineRecipe>) => {
    if (!activeJobId) return;
    const nextRecipe: PipelineRecipe = {
      ...item.recipe,
      ...recipePatch,
    };
    const res = await processJobItems(
      activeJobId,
      [item.itemId],
      preset,
      nextRecipe,
      undefined,
      undefined,
      activeJobToken || undefined
    );
    const proc = res.processed.find((p) => p.itemId === item.itemId) ?? res.processed[0];
    const bust = Date.now();
    setItems((prev) =>
      prev.map((it) => {
        if (it.itemId !== item.itemId) return it;
        const notes = proc?.aiNotes
          ? Array.isArray(proc.aiNotes)
            ? proc.aiNotes
            : [proc.aiNotes]
          : it.aiNotes;
        return {
          ...it,
          recipe: nextRecipe,
          processedProxyUrl: proc?.processedProxyUrl
            ? buildAuthedMediaUrl(proc.processedProxyUrl, activeJobToken || undefined, bust)
            : it.processedProxyUrl,
          effectiveDpi: proc?.effectiveDpi ?? it.effectiveDpi,
          dpiStatus: proc?.dpiStatus ?? it.dpiStatus,
          aiNotes: notes,
          cloudState: 'ready',
        };
      })
    );
  };

  const handleQuickRotate = async (item: JobItem) => {
    setBusyItemId(item.itemId);
    setError(null);
    try {
      const nextRot = (((item.recipe.rotate90 ?? 0) + 90) % 360) as 0 | 90 | 180 | 270;
      await applyProcessToItem(item, { rotate90: nextRot, crop: undefined });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rotate failed. Please try again.');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleEditorApply = async (recipePatch: Partial<PipelineRecipe>) => {
    const target = items.find((it) => it.itemId === editingItemId);
    if (!target) return;
    setEditorBusy(true);
    setEditorError(null);
    try {
      await applyProcessToItem(target, recipePatch);
      setEditingItemId(null);
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Could not apply edit.');
    } finally {
      setEditorBusy(false);
    }
  };

  const handleSelectPreset = (nextPreset: PresetId) => {
    setPreset(nextPreset);
    const cfg = getPresetConfig(nextPreset);
    setPaper(cfg.sheet.paper);
    setCopies(cfg.sheet.copies);
    setCutMarks(cfg.sheet.cutMarks);
    setBorderless(cfg.sheet.borderless);
    setMarginMm(cfg.sheet.marginMm);
    setSheetFitMode(cfg.sheet.fitMode);
    if (cfg.sheet.collage) {
      setCollage(cfg.sheet.collage);
    }
  };

  const handleSubmitOrder = async () => {
    if (!activeJobId || items.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      const order = await submitCustomerOrder(
        activeJobId,
        {
          preset,
          paper,
          copies,
          fitMode: preset === 'collage' ? collage.fitMode : sheetFitMode,
          cutMarks,
          borderless,
          marginMm,
          collage: preset === 'collage' ? collage : undefined,
          itemIds: items.map((it) => it.itemId),
          customerName: customerName.trim() || undefined,
          note: note.trim() || undefined,
        },
        activeJobToken || undefined
      );
      setSubmittedOrder(order);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not send order to counter. Please check your connection and try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const estimatedTotal = useMemo(
    () => estimateOrderPrice(pricing, preset, items.length, copies),
    [pricing, preset, items.length, copies]
  );

  const sym = currencySymbol(pricing.currency);
  const selectedPresetMeta =
    CUSTOMER_PRESETS.find((p) => p.id === preset) ?? CUSTOMER_PRESETS[0];
  const editingItem = items.find((it) => it.itemId === editingItemId) ?? null;

  const collagePreviewItems = useMemo(
    () =>
      items.map((it) => ({
        itemId: it.itemId,
        url: it.processedProxyUrl || it.proxyUrl,
        label: it.filename,
      })),
    [items]
  );

  const t = UI_COPY[lang];
  const imageItems = useMemo(() => items.filter((it) => !isPdfItem(it)), [items]);
  const selectedPortalItem = useMemo(
    () => imageItems.find((it) => it.itemId === portalItemId) ?? imageItems[0] ?? null,
    [imageItems, portalItemId]
  );

  useEffect(() => {
    if (!submittedOrder || !shopUpiId) {
      setUpiQr(null);
      return;
    }
    let cancelled = false;
    fetchUpiQr(submittedOrder.estimatedTotal, `Token ${submittedOrder.tokenLabel}`)
      .then((res) => {
        if (!cancelled) setUpiQr(res);
      })
      .catch(() => {
        if (!cancelled) setUpiQr(null);
      });
    return () => {
      cancelled = true;
    };
  }, [shopUpiId, submittedOrder]);

  const handlePortalDownload = async (presetOpt: {
    id: string;
    label: string;
    targetMaxKb: number;
    targetWidthPx?: number;
    targetHeightPx?: number;
    isSignature?: boolean;
  }) => {
    if (!activeJobId || !selectedPortalItem) return;
    setPortalBusyPreset(presetOpt.id);
    setPortalMsg(null);
    try {
      const res = await portalExportItem(
        activeJobId,
        selectedPortalItem.itemId,
        {
          targetMaxKb: presetOpt.targetMaxKb,
          targetWidthPx: presetOpt.targetWidthPx,
          targetHeightPx: presetOpt.targetHeightPx,
          isSignature: Boolean(presetOpt.isSignature),
        },
        activeJobToken || undefined
      );
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `portal-${presetOpt.id}-${selectedPortalItem.itemId.slice(0, 6)}.jpg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setPortalMsg(`Downloaded ${(res.sizeBytes / 1024).toFixed(1)} KB (${res.width}×${res.height} px)`);
    } catch (err) {
      setPortalMsg(err instanceof Error ? err.message : 'Portal download failed');
    } finally {
      setPortalBusyPreset(null);
    }
  };

  const canGoNext = items.length > 0;

  return (
    <div className="min-h-screen bg-[#F4F2EC] text-[#18181B] flex flex-col items-center px-3 py-4 sm:py-6">
      <div className="w-full max-w-lg bg-[#FFFFFF] border border-[#E5E1D8] rounded-2xl shadow-sm overflow-hidden flex flex-col">
        {/* Header */}
        <header className="px-4 py-3.5 border-b border-[#E5E1D8] bg-[#FAF9F6] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#18181B] text-white flex items-center justify-center shrink-0 shadow-xs">
              <Printer className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-[#18181B] truncate">{shopName}</h1>
              <div className="flex items-center gap-1 text-[11px] text-[#047857] font-medium">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t.autoDelete}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="inline-flex rounded-lg border border-[#E5E1D8] bg-[#FFFFFF] p-0.5 text-[10px] font-bold">
              {(
                [
                  { id: 'en', label: 'EN' },
                  { id: 'hi', label: 'हिं' },
                  { id: 'bn', label: 'বাং' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setLang(opt.id)}
                  className={`px-1.5 py-0.5 rounded ${
                    lang === opt.id
                      ? 'bg-[#18181B] text-white'
                      : 'text-[#57534E] hover:text-[#18181B]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {submittedOrder ? (
              <span className="text-xs font-mono font-bold px-2.5 py-1 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46]">
                Token {submittedOrder.tokenLabel}
              </span>
            ) : activeJobId ? (
              <span className="text-xs font-mono font-semibold px-2 py-1 rounded-lg bg-[#FFFFFF] border border-[#E5E1D8] text-[#18181B]">
                Job #{activeJobId.slice(0, 6)}
              </span>
            ) : null}

            {isStandee && !initializing && !submittedOrder && (
              <button
                type="button"
                onClick={() => void startFreshStandeeOrder()}
                title="Start New Order"
                className="px-2 py-1 rounded-lg border border-[#E5E1D8] bg-[#FFFFFF] hover:bg-[#F4F2EC] text-[11px] font-semibold text-[#57534E] flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                <span className="hidden sm:inline">New</span>
              </button>
            )}
          </div>
        </header>

        {/* Loading state */}
        {initializing && (
          <div className="px-5 py-16 flex flex-col items-center justify-center gap-3 text-center">
            <Loader2 className="w-7 h-7 animate-spin text-[#18181B]" />
            <p className="text-sm font-semibold text-[#18181B]">Setting up your print session...</p>
            <p className="text-xs text-[#78716C]">Private encrypted link · No app needed</p>
          </div>
        )}

        {/* Fatal Init Error */}
        {!initializing && initError && (
          <div className="p-6 text-center space-y-4">
            <div className="p-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-sm font-medium text-[#B91C1C]">
              {initError}
            </div>
            <button
              type="button"
              onClick={() => void startFreshStandeeOrder()}
              className="py-3 px-5 rounded-xl bg-[#18181B] hover:bg-[#27272A] text-white text-sm font-bold inline-flex items-center gap-2"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Try Again</span>
            </button>
          </div>
        )}

        {/* Confirmation Screen */}
        {!initializing && !initError && submittedOrder && (
          <div className="p-6 text-center space-y-5">
            <div className="w-14 h-14 mx-auto rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[#059669] flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8" />
            </div>

            <div className="space-y-1">
              <p className="text-xs font-bold uppercase tracking-wider text-[#047857]">
                {t.sentTitle}
              </p>
              <div className="py-4 px-5 mt-2 rounded-2xl bg-[#18181B] text-white shadow-md">
                <p className="text-[11px] font-semibold uppercase tracking-widest text-[#D6D1C7]">
                  {t.tokenLabel}
                </p>
                <p className="text-5xl font-black tracking-tight font-mono mt-1">
                  {submittedOrder.tokenLabel}
                </p>
                <p className="text-xs font-medium text-[#D6D1C7] mt-2">
                  {t.showToken}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF9F6] p-3.5 text-left space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#57534E] font-medium">{t.estTotal}</span>
                <span className="text-base font-extrabold text-[#18181B]">
                  {sym}
                  {submittedOrder.estimatedTotal}
                </span>
              </div>
              <div className="pt-2 border-t border-[#E5E1D8] flex flex-wrap gap-1.5 text-[11px] font-semibold text-[#44403C]">
                <span className="px-2 py-0.5 rounded-md bg-[#FFFFFF] border border-[#E5E1D8]">
                  {selectedPresetMeta.label}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-[#FFFFFF] border border-[#E5E1D8]">
                  {submittedOrder.paper}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-[#FFFFFF] border border-[#E5E1D8]">
                  {submittedOrder.copies} {submittedOrder.copies === 1 ? 'copy' : 'copies'}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-[#FFFFFF] border border-[#E5E1D8]">
                  {submittedOrder.itemCount} {submittedOrder.itemCount === 1 ? 'file' : 'files'}
                </span>
              </div>
              {submittedOrder.customerName && (
                <p className="text-xs text-[#57534E]">
                  Name: <strong className="text-[#18181B]">{submittedOrder.customerName}</strong>
                </p>
              )}
              {submittedOrder.note && (
                <p className="text-xs text-[#57534E]">
                  Note: <span className="text-[#18181B]">{submittedOrder.note}</span>
                </p>
              )}
            </div>

            {upiQr && (
              <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3.5 space-y-2.5">
                <p className="text-xs font-bold text-[#065F46]">{t.scanPayUpi}</p>
                <div className="mx-auto w-40 h-40 p-2 rounded-lg bg-[#FFFFFF] border border-[#E5E1D8] flex items-center justify-center">
                  <img
                    src={upiQr.qrDataUrl}
                    alt={`UPI QR for ${upiQr.upiId}`}
                    className="w-full h-full object-contain"
                  />
                </div>
                <p className="text-[11px] font-mono text-[#44403C]">{upiQr.upiId}</p>
                <a
                  href={upiQr.upiUri}
                  className="inline-flex items-center justify-center gap-1.5 w-full py-2.5 px-3 rounded-lg bg-[#27272A] hover:bg-[#047857] text-white text-xs font-bold"
                >
                  <span>{t.openUpiApp}</span>
                </a>
              </div>
            )}

            {selectedPortalItem && (
              <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF9F6] p-3 space-y-2.5 text-left">
                <p className="text-[11px] font-bold text-[#18181B]">{t.portalDownload}</p>
                {imageItems.length > 1 && (
                  <select
                    aria-label="Select image for portal export"
                    value={selectedPortalItem.itemId}
                    onChange={(e) => setPortalItemId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6D1C7] bg-[#FFFFFF] text-[11px] font-semibold text-[#18181B]"
                  >
                    {imageItems.map((img, i) => (
                      <option key={img.itemId} value={img.itemId}>
                        #{i + 1} · {img.filename}
                      </option>
                    ))}
                  </select>
                )}
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'photo-20kb', label: 'Photo 20 KB', targetMaxKb: 20, targetWidthPx: 240, targetHeightPx: 300, isSignature: false },
                      { id: 'photo-50kb', label: 'Photo 50 KB', targetMaxKb: 50, targetWidthPx: 400, targetHeightPx: 500, isSignature: false },
                      { id: 'sign-20kb', label: 'Signature 20 KB', targetMaxKb: 20, targetWidthPx: 300, targetHeightPx: 120, isSignature: true },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={portalBusyPreset !== null}
                      onClick={() => void handlePortalDownload(opt)}
                      className="py-2 px-1.5 rounded-lg bg-[#FFFFFF] border border-[#E5E1D8] hover:border-[#18181B] text-[10px] font-semibold text-[#18181B] flex flex-col items-center justify-center gap-1 disabled:opacity-50"
                    >
                      {portalBusyPreset === opt.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#18181B]" />
                      ) : (
                        <Download className="w-3.5 h-3.5 text-[#18181B]" />
                      )}
                      <span className="text-center leading-tight">{opt.label}</span>
                    </button>
                  ))}
                </div>
                {portalMsg && (
                  <p className="text-[11px] text-[#047857] font-medium">{portalMsg}</p>
                )}
              </div>
            )}

            <div className="p-3 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] flex items-center gap-2 text-left text-[11px] text-[#065F46]">
              <ShieldCheck className="w-4 h-4 shrink-0 text-[#059669]" />
              <span>
                Your files are encrypted and automatically wiped after printing (max {ttlMinutes}{' '}
                min TTL).
              </span>
            </div>

            <button
              type="button"
              onClick={() =>
                isStandee ? void startFreshStandeeOrder() : resetLocalOrderState()
              }
              className="w-full py-3.5 px-4 rounded-xl bg-[#18181B] hover:bg-[#27272A] text-white text-sm font-bold shadow-sm flex items-center justify-center gap-2"
            >
              <RefreshCw className="w-4 h-4" />
              <span>{t.startAnother}</span>
            </button>
          </div>
        )}

        {/* Active 4-Step Wizard */}
        {!initializing && !initError && !submittedOrder && (
          <>
            {/* Step Bar */}
            <nav
              aria-label="Order steps"
              className="px-3 py-2.5 border-b border-[#E5E1D8] bg-[#FFFFFF] grid grid-cols-4 gap-1.5"
            >
              {(
                [
                  { id: 1, label: t.stepUpload },
                  { id: 2, label: t.stepEdit },
                  { id: 3, label: t.stepLayout },
                  { id: 4, label: t.stepSend },
                ] as const
              ).map((s) => {
                const active = step === s.id;
                const done = step > s.id;
                const disabled = s.id > 1 && items.length === 0;
                return (
                  <button
                    key={s.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => setStep(s.id)}
                    className={`py-1.5 px-1 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-colors ${
                      active
                        ? 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]'
                        : done
                          ? 'bg-[#FAF9F6] text-[#047857] border border-[#D1FAE5]'
                          : 'bg-[#FAF9F6] text-[#78716C] border border-transparent'
                    } disabled:opacity-45`}
                  >
                    <span
                      className={`w-4 h-4 rounded-full text-[10px] flex items-center justify-center font-extrabold ${
                        active
                          ? 'bg-[#18181B] text-white'
                          : done
                            ? 'bg-[#10B981] text-white'
                            : 'bg-[#E5E1D8] text-[#57534E]'
                      }`}
                    >
                      {s.id}
                    </span>
                    <span>{s.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Step Body */}
            <div className="p-4 space-y-4">
              {error && (
                <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#B91C1C] flex items-start justify-between gap-2">
                  <span>{error}</span>
                  <button
                    type="button"
                    onClick={() => setError(null)}
                    aria-label="Dismiss error"
                    className="shrink-0 text-[#B91C1C] hover:text-[#7F1D1D]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* STEP 1: UPLOAD */}
              {step === 1 && (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <h2 className="text-base font-bold text-[#18181B]">{t.uploadTitle}</h2>
                    <p className="text-xs text-[#57534E]">{t.uploadSub}</p>
                  </div>

                  {/* Optional Tag */}
                  <div>
                    <label className="block text-xs font-semibold text-[#18181B] mb-1.5">
                      Tag (Optional)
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
                          className={`py-2 px-2 rounded-xl text-xs font-semibold border transition-colors ${
                            slot === opt.id
                              ? 'bg-[#ECFDF5] border-[#18181B] text-[#065F46]'
                              : 'bg-[#FAF9F6] border-[#E5E1D8] text-[#57534E]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Upload Buttons */}
                  <div className="space-y-2.5">
                    <button
                      type="button"
                      disabled={uploading || !activeJobId}
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full py-3.5 px-4 rounded-xl bg-[#18181B] hover:bg-[#27272A] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-sm disabled:opacity-50"
                    >
                      {uploading ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : (
                        <FileUp className="w-5 h-5" />
                      )}
                      <span>{uploading ? 'Uploading...' : t.chooseFiles}</span>
                    </button>

                    <button
                      type="button"
                      disabled={uploading || !activeJobId}
                      onClick={() => cameraInputRef.current?.click()}
                      className="w-full py-3 px-4 rounded-xl bg-[#FAF9F6] hover:bg-[#F4F2EC] text-[#18181B] border border-[#E5E1D8] font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      <Camera className="w-5 h-5 text-[#18181B]" />
                      <span>{t.takePhoto}</span>
                    </button>
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="image/*,application/pdf"
                    className="hidden"
                    onChange={(e) => void handleSelected(e.target.files)}
                  />
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => void handleSelected(e.target.files)}
                  />

                  {/* Live Thumbnail Strip */}
                  {items.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-[#18181B]">
                          Uploaded ({items.length})
                        </span>
                        <span className="text-[11px] text-[#047857] font-semibold">
                          Ready to edit
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        {items.map((item, idx) => {
                          const thumbUrl = item.processedProxyUrl || item.proxyUrl;
                          const isRemoving = busyItemId === item.itemId;
                          return (
                            <div
                              key={item.itemId}
                              className="relative aspect-square rounded-xl border border-[#D6D1C7] bg-[#FAF9F6] overflow-hidden group"
                            >
                              {isPdfItem(item) ? (
                                <div className="w-full h-full flex flex-col items-center justify-center p-2 text-center gap-1">
                                  <FileText className="w-7 h-7 text-[#18181B]" />
                                  <span className="text-[10px] font-semibold text-[#44403C] line-clamp-2 break-all">
                                    {item.filename}
                                  </span>
                                </div>
                              ) : (
                                <img
                                  src={thumbUrl}
                                  alt={item.filename}
                                  className="w-full h-full object-cover"
                                />
                              )}

                              <span className="absolute top-1 left-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#18181B]/75 text-white text-[9px] font-bold flex items-center justify-center">
                                {idx + 1}
                              </span>

                              {item.slot && (
                                <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-[#18181B]/90 text-white text-[9px] font-bold uppercase">
                                  {item.slot}
                                </span>
                              )}

                              <button
                                type="button"
                                disabled={isRemoving}
                                onClick={() => void handleDeleteItem(item.itemId)}
                                aria-label={`Remove ${item.filename}`}
                                className="absolute top-1 right-1 w-6 h-6 rounded-full bg-[#FFFFFF]/95 border border-[#D6D1C7] text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center justify-center shadow-xs disabled:opacity-50"
                              >
                                {isRemoving ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <X className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={!canGoNext || uploading}
                    onClick={() => setStep(2)}
                    className="w-full py-3.5 px-4 rounded-xl bg-[#18181B] hover:bg-[#27272A] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm disabled:opacity-40"
                  >
                    <span>{t.nextEdit}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* STEP 2: EDIT */}
              {step === 2 && (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-[#18181B]">{t.editTitle}</h2>
                      <p className="text-xs text-[#57534E]">
                        {t.editSub}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="text-xs font-semibold text-[#18181B] hover:underline shrink-0"
                    >
                      {t.addMore}
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {items.map((item, idx) => {
                      const imgUrl = item.processedProxyUrl || item.proxyUrl;
                      const isBusy = busyItemId === item.itemId;
                      return (
                        <div
                          key={item.itemId}
                          className="p-2.5 rounded-xl border border-[#E5E1D8] bg-[#FAF9F6] flex items-center gap-3"
                        >
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setEditorError(null);
                              setEditingItemId(item.itemId);
                            }}
                            className="relative w-16 h-16 rounded-lg border border-[#D6D1C7] bg-[#FFFFFF] overflow-hidden shrink-0"
                          >
                            {isPdfItem(item) ? (
                              <div className="w-full h-full flex items-center justify-center">
                                <FileText className="w-6 h-6 text-[#18181B]" />
                              </div>
                            ) : (
                              <img
                                src={imgUrl}
                                alt={item.filename}
                                className="w-full h-full object-cover"
                              />
                            )}
                            <span className="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-[#18181B]/75 text-white text-[9px] font-bold flex items-center justify-center">
                              {idx + 1}
                            </span>
                          </button>

                          <div className="flex-1 min-w-0 space-y-1.5">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[#18181B] truncate">
                                {item.filename}
                              </p>
                              <div className="flex flex-wrap items-center gap-1 mt-0.5">
                                {item.slot && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#065F46] text-[10px] font-bold uppercase">
                                    {item.slot}
                                  </span>
                                )}
                                {item.recipe.aiBgReplace &&
                                  item.recipe.aiBgReplace !== 'none' && (
                                    <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#047857] text-[10px] font-semibold">
                                      {item.recipe.aiBgReplace === 'white'
                                        ? 'White BG'
                                        : 'Blue BG'}
                                    </span>
                                  )}
                                {item.recipe.docMode === 'bw-binarized' && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#E5E1D8] text-[#44403C] text-[10px] font-semibold">
                                    B&W
                                  </span>
                                )}
                                {item.recipe.watermark === 'copy-only' && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#92400E] text-[10px] font-semibold">
                                    Copy Only
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setEditorError(null);
                                  setEditingItemId(item.itemId);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-[#18181B] hover:bg-[#27272A] text-white text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Edit</span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleQuickRotate(item)}
                                className="px-2 py-1 rounded-lg border border-[#D6D1C7] bg-[#FFFFFF] hover:bg-[#F4F2EC] text-[#18181B] text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <RotateCw className="w-3 h-3 text-[#18181B]" />
                                )}
                                <span>90°</span>
                              </button>

                              {items.length > 1 && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleSwapItems(idx, idx + 1 < items.length ? idx + 1 : 0)
                                  }
                                  title="Swap position"
                                  className="px-2 py-1 rounded-lg border border-[#D6D1C7] bg-[#FFFFFF] hover:bg-[#F4F2EC] text-[#18181B] text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
                                >
                                  <ArrowLeftRight className="w-3 h-3 text-[#57534E]" />
                                  <span>Swap</span>
                                </button>
                              )}

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteItem(item.itemId)}
                                aria-label={`Delete ${item.filename}`}
                                className="px-2 py-1 rounded-lg border border-[#FECACA] bg-[#FFFFFF] hover:bg-[#FEF2F2] text-[#B91C1C] text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="py-3 px-4 rounded-xl border border-[#E5E1D8] bg-[#FFFFFF] hover:bg-[#FAF9F6] text-[#18181B] text-sm font-semibold flex items-center gap-1"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>{t.back}</span>
                    </button>
                    <button
                      type="button"
                      disabled={!canGoNext}
                      onClick={() => setStep(3)}
                      className="flex-1 py-3 px-4 rounded-xl bg-[#18181B] hover:bg-[#27272A] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm disabled:opacity-40"
                    >
                      <span>{t.nextLayout}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 3: LAYOUT & COLLAGE */}
              {step === 3 && (
                <div className="space-y-4">
                  <div>
                    <h2 className="text-base font-bold text-[#18181B]">{t.layoutTitle}</h2>
                    <p className="text-xs text-[#57534E]">
                      {t.layoutSub}
                    </p>
                  </div>

                  {/* Preset Cards */}
                  <div className="grid grid-cols-2 gap-2">
                    {CUSTOMER_PRESETS.map((p) => {
                      const active = preset === p.id;
                      const isCollageCard = p.id === 'collage';
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectPreset(p.id)}
                          className={`p-2.5 rounded-xl border text-left transition-all ${
                            isCollageCard ? 'col-span-2' : ''
                          } ${
                            active
                              ? 'border-[#18181B] bg-[#ECFDF5] shadow-xs'
                              : 'border-[#E5E1D8] bg-[#FFFFFF] hover:bg-[#FAF9F6]'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <div
                              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                active ? 'bg-[#D1FAE5]' : 'bg-[#F4F2EC]'
                              }`}
                            >
                              {renderPresetIcon(p.icon, active)}
                            </div>
                            <div className="min-w-0">
                              <div
                                className={`text-xs font-bold truncate ${
                                  active ? 'text-[#065F46]' : 'text-[#18181B]'
                                }`}
                              >
                                {p.label}
                              </div>
                              <div className="text-[10px] text-[#57534E] truncate">
                                {p.shortDesc}
                              </div>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Paper + Copies + Cut Marks */}
                  <div className="p-3 rounded-xl border border-[#E5E1D8] bg-[#FAF9F6] space-y-3">
                    <div>
                      <label className="block text-[11px] font-bold text-[#18181B] mb-1.5">
                        {t.paperSize}
                      </label>
                      <div className="grid grid-cols-4 gap-1.5">
                        {PAPER_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setPaper(opt.id)}
                            className={`py-2 rounded-lg text-xs font-semibold border transition-colors ${
                              paper === opt.id
                                ? 'border-[#18181B] bg-[#ECFDF5] text-[#065F46]'
                                : 'border-[#E5E1D8] bg-[#FFFFFF] text-[#57534E]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-[#18181B] mb-1.5">
                        {t.copies}
                      </label>
                      <div className="grid grid-cols-5 gap-1.5">
                        {COPY_OPTIONS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setCopies(c)}
                            className={`py-2 rounded-lg text-xs font-bold border transition-colors ${
                              copies === c
                                ? 'border-[#18181B] bg-[#ECFDF5] text-[#065F46]'
                                : 'border-[#E5E1D8] bg-[#FFFFFF] text-[#57534E]'
                            }`}
                          >
                            {c}
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setCutMarks((prev) => !prev)}
                      className={`w-full px-3 py-2 rounded-lg border flex items-center justify-between text-xs font-semibold ${
                        cutMarks
                          ? 'border-[#18181B] bg-[#ECFDF5] text-[#065F46]'
                          : 'border-[#E5E1D8] bg-[#FFFFFF] text-[#44403C]'
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <Scissors className="w-3.5 h-3.5" />
                        <span>{t.addCutMarks}</span>
                      </span>
                      <span className="text-[11px] font-bold">{cutMarks ? 'ON' : 'OFF'}</span>
                    </button>
                  </div>

                  {/* Collage Studio Panel */}
                  {preset === 'collage' && (
                    <div className="p-3 rounded-xl border border-[#A7F3D0] bg-[#FAF9F6] space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-[#065F46] flex items-center gap-1.5">
                          <LayoutGrid className="w-4 h-4" />
                          <span>Collage Designer</span>
                        </span>
                        <span className="text-[10px] font-semibold text-[#57534E]">
                          {items.length} {items.length === 1 ? 'photo' : 'photos'}
                        </span>
                      </div>

                      {/* Template Selector (all 7) */}
                      <div className="grid grid-cols-4 gap-1.5">
                        {COLLAGE_TEMPLATES.map((tpl) => {
                          const active = collage.template === tpl.id;
                          return (
                            <button
                              key={tpl.id}
                              type="button"
                              onClick={() =>
                                setCollage((prev) => ({
                                  ...prev,
                                  template: tpl.id as CollageTemplate,
                                }))
                              }
                              className={`py-2 px-1 rounded-lg border text-center transition-colors ${
                                active
                                  ? 'border-[#18181B] bg-[#ECFDF5] text-[#065F46]'
                                  : 'border-[#E5E1D8] bg-[#FFFFFF] text-[#44403C]'
                              }`}
                            >
                              <div className="text-[11px] font-bold leading-tight">
                                {tpl.label}
                              </div>
                              <div className="text-[9px] text-[#78716C]">{tpl.cellCount} pics</div>
                            </button>
                          );
                        })}
                      </div>

                      {/* Interactive Live Collage Preview */}
                      <CollagePreviewGrid
                        items={collagePreviewItems}
                        template={collage.template}
                        orientation={collage.orientation}
                        gapMm={collage.gapMm}
                        bgColor={collage.bgColor}
                        fitMode={collage.fitMode}
                        paper={paper}
                        onSwap={handleSwapItems}
                      />

                      {/* Orientation + Fit/Fill */}
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold text-[#57534E] mb-1">
                            Orientation
                          </label>
                          <div className="grid grid-cols-2 gap-1">
                            {(['portrait', 'landscape'] as const).map((o) => (
                              <button
                                key={o}
                                type="button"
                                onClick={() => setCollage((prev) => ({ ...prev, orientation: o }))}
                                className={`py-1.5 rounded-lg border text-[11px] font-semibold capitalize ${
                                  collage.orientation === o
                                    ? 'border-[#18181B] bg-[#ECFDF5] text-[#065F46]'
                                    : 'border-[#E5E1D8] bg-[#FFFFFF] text-[#57534E]'
                                }`}
                              >
                                {o}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-[#57534E] mb-1">
                            Photo Fit
                          </label>
                          <div className="grid grid-cols-2 gap-1">
                            {(['fill', 'fit'] as const).map((f) => (
                              <button
                                key={f}
                                type="button"
                                onClick={() => setCollage((prev) => ({ ...prev, fitMode: f }))}
                                className={`py-1.5 rounded-lg border text-[11px] font-semibold capitalize ${
                                  collage.fitMode === f
                                    ? 'border-[#18181B] bg-[#ECFDF5] text-[#065F46]'
                                    : 'border-[#E5E1D8] bg-[#FFFFFF] text-[#57534E]'
                                }`}
                              >
                                {f}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Gap + Background */}
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold text-[#57534E] mb-1">
                            Gap ({collage.gapMm} mm)
                          </label>
                          <div className="grid grid-cols-5 gap-1">
                            {GAP_OPTIONS.map((g) => (
                              <button
                                key={g}
                                type="button"
                                onClick={() => setCollage((prev) => ({ ...prev, gapMm: g }))}
                                className={`py-1.5 rounded-md border text-[10px] font-bold ${
                                  collage.gapMm === g
                                    ? 'border-[#18181B] bg-[#ECFDF5] text-[#065F46]'
                                    : 'border-[#E5E1D8] bg-[#FFFFFF] text-[#57534E]'
                                }`}
                              >
                                {g}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-[#57534E] mb-1">
                            Background
                          </label>
                          <div className="grid grid-cols-3 gap-1">
                            {BG_SWATCHES.map((bg) => (
                              <button
                                key={bg.value}
                                type="button"
                                onClick={() =>
                                  setCollage((prev) => ({ ...prev, bgColor: bg.value }))
                                }
                                className={`py-1.5 px-1 rounded-md border text-[10px] font-semibold flex items-center justify-center gap-1 ${
                                  collage.bgColor === bg.value
                                    ? 'border-[#18181B] bg-[#ECFDF5] text-[#065F46]'
                                    : 'border-[#E5E1D8] bg-[#FFFFFF] text-[#57534E]'
                                }`}
                              >
                                <span
                                  className="w-2.5 h-2.5 rounded-full border border-[#D6D1C7] shrink-0"
                                  style={{ backgroundColor: bg.value }}
                                />
                                <span>{bg.label}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Optional Name & Note */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#18181B] mb-1">
                        Your Name (optional)
                      </label>
                      <input
                        type="text"
                        maxLength={40}
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="e.g. Rahul"
                        className="w-full px-3 py-2 rounded-xl border border-[#D6D1C7] bg-[#FFFFFF] text-xs text-[#18181B] placeholder:text-[#78716C] focus:outline-none focus:ring-2 focus:ring-[#18181B]/30 focus:border-[#18181B]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#18181B] mb-1">
                        Note for Shopkeeper (optional)
                      </label>
                      <input
                        type="text"
                        maxLength={120}
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="e.g. glossy paper"
                        className="w-full px-3 py-2 rounded-xl border border-[#D6D1C7] bg-[#FFFFFF] text-xs text-[#18181B] placeholder:text-[#78716C] focus:outline-none focus:ring-2 focus:ring-[#18181B]/30 focus:border-[#18181B]"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="py-3 px-4 rounded-xl border border-[#E5E1D8] bg-[#FFFFFF] hover:bg-[#FAF9F6] text-[#18181B] text-sm font-semibold flex items-center gap-1"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>{t.back}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setStep(4)}
                      className="flex-1 py-3 px-4 rounded-xl bg-[#18181B] hover:bg-[#27272A] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm"
                    >
                      <span>{t.reviewPrice}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 4: REVIEW, PRICE & SUBMIT */}
              {step === 4 && (
                <div className="space-y-4">
                  <div>
                    <h2 className="text-base font-bold text-[#18181B]">{t.reviewTitle}</h2>
                    <p className="text-xs text-[#57534E]">
                      {t.reviewSub}
                    </p>
                  </div>

                  {/* Estimated Price Hero */}
                  <div className="p-4 rounded-2xl bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-between">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wide text-[#065F46]">
                        {t.estTotal}
                      </p>
                      <p className="text-[11px] text-[#57534E]">{t.payAtCounter}</p>
                    </div>
                    <div className="text-3xl font-black text-[#18181B]">
                      {sym}
                      {estimatedTotal}
                    </div>
                  </div>

                  {/* Mini Collage Preview when Collage */}
                  {preset === 'collage' && (
                    <CollagePreviewGrid
                      items={collagePreviewItems}
                      template={collage.template}
                      orientation={collage.orientation}
                      gapMm={collage.gapMm}
                      bgColor={collage.bgColor}
                      fitMode={collage.fitMode}
                      paper={paper}
                      compact
                    />
                  )}

                  {/* Summary Table */}
                  <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF9F6] divide-y divide-[#E5E1D8] text-xs">
                    <div className="px-3.5 py-2.5 flex items-center justify-between">
                      <span className="text-[#57534E]">{t.printType}</span>
                      <span className="font-bold text-[#18181B]">
                        {selectedPresetMeta.label}
                        {preset === 'collage'
                          ? ` (${COLLAGE_TEMPLATES.find((t) => t.id === collage.template)?.label ?? collage.template})`
                          : ''}
                      </span>
                    </div>
                    <div className="px-3.5 py-2.5 flex items-center justify-between">
                      <span className="text-[#57534E]">{t.paperSize}</span>
                      <span className="font-bold text-[#18181B]">{paper}</span>
                    </div>
                    <div className="px-3.5 py-2.5 flex items-center justify-between">
                      <span className="text-[#57534E]">{t.copies}</span>
                      <span className="font-bold text-[#18181B]">{copies}</span>
                    </div>
                    <div className="px-3.5 py-2.5 flex items-center justify-between">
                      <span className="text-[#57534E]">{t.filesLabel}</span>
                      <span className="font-bold text-[#18181B]">{items.length}</span>
                    </div>
                    <div className="px-3.5 py-2.5 flex items-center justify-between">
                      <span className="text-[#57534E]">Cut Marks</span>
                      <span className="font-bold text-[#18181B]">{cutMarks ? 'Yes' : 'No'}</span>
                    </div>
                    {customerName.trim() && (
                      <div className="px-3.5 py-2.5 flex items-center justify-between">
                        <span className="text-[#57534E]">Name</span>
                        <span className="font-bold text-[#18181B]">{customerName.trim()}</span>
                      </div>
                    )}
                    {note.trim() && (
                      <div className="px-3.5 py-2.5 flex items-start justify-between gap-4">
                        <span className="text-[#57534E] shrink-0">Note</span>
                        <span className="font-medium text-[#18181B] text-right">{note.trim()}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => setStep(3)}
                      className="py-3.5 px-4 rounded-xl border border-[#E5E1D8] bg-[#FFFFFF] hover:bg-[#FAF9F6] text-[#18181B] text-sm font-semibold flex items-center gap-1 disabled:opacity-50"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>{t.back}</span>
                    </button>
                    <button
                      type="button"
                      disabled={submitting || items.length === 0}
                      onClick={() => void handleSubmitOrder()}
                      className="flex-1 py-3.5 px-4 rounded-xl bg-[#18181B] hover:bg-[#27272A] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm disabled:opacity-60"
                    >
                      {submitting ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : (
                        <Send className="w-4 h-4" />
                      )}
                      <span>{submitting ? t.sendingOrder : t.sendOrder}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Footer Privacy Badge */}
              <div className="pt-3 border-t border-[#E5E1D8] flex items-center gap-2 text-[11px] text-[#57534E]">
                <ShieldCheck className="w-4 h-4 text-[#18181B] shrink-0" />
                <span>
                  Encrypted ephemeral transfer · Auto-deleted after printing (max {ttlMinutes} min
                  TTL).
                </span>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Crop & Filter Editor Modal */}
      {editingItem && (
        <MobileCropEditor
          item={editingItem}
          busy={editorBusy}
          error={editorError}
          onCancel={() => {
            if (!editorBusy) {
              setEditingItemId(null);
              setEditorError(null);
            }
          }}
          onApply={handleEditorApply}
        />
      )}
    </div>
  );
};
