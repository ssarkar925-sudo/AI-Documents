import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  checkAuthSession,
  createJob,
  deleteShopProfile,
  fetchHealth,
  fetchReceiptBlob,
  fetchShopOrders,
  fetchShopPricing,
  fetchShopProfiles,
  fetchShopSettings,
  fetchShopStats,
  getJob,
  loadSampleFiles,
  logoutShopSession,
  portalExportItem,
  printSilent,
  processJobItems,
  removeJobItem,
  renderSheetBlob,
  reorderJobItems,
  saveShopProfile,
  scanWithWia,
  splitJobItem,
  subscribeJobEvents,
  updateCounterPin,
  updateItemSlot,
  updateShopOrderStatus,
  updateShopPricing,
  updateShopSettings,
  uploadDataUrl,
  uploadFiles,
  verifyShopPin,
  wipeJob,
} from './api';
import {
  createDefaultRecipe,
  estimateEffectiveDpi,
  getPresetConfig,
} from './presets';
import {
  BaseMode,
  CollageOptions,
  CustomerSession,
  JobInfo,
  JobItem,
  PassportSize,
  PipelineRecipe,
  PresetId,
  PrinterProfile,
  PrintOrder,
  RenderSheetPayload,
  SampleType,
  SheetConfig,
  ShopPricing,
  ShopSettings,
  ShopStats,
  SlotType,
} from './types';
import { estimateOrderPrice } from './presets';
import { Columns2, LayoutGrid, Lock, PanelRightClose, PanelRightOpen, Sparkles } from 'lucide-react';
import { TopHeaderBar } from './components/TopHeaderBar';
import { CounterHubPane, HubTab } from './components/CounterHubPane';
import { CollageStudioCanvas } from './components/CollageStudioCanvas';
import { CenterLiveCanvas } from './components/CenterLiveCanvas';
import { PortalPresetOption, RightInspector } from './components/RightInspector';
import { BottomPrintBar } from './components/BottomPrintBar';
import { QrUploadModal } from './components/QrUploadModal';
import { ShopDashboardModal } from './components/ShopDashboardModal';

const LazyMobileUploadPage = React.lazy(() =>
  import('./components/MobileUploadPage').then((m) => ({ default: m.MobileUploadPage }))
);

const MobileRouteFallback: React.FC = () => (
  <div className="min-h-screen bg-[#FAF9F6] text-[#57534E] flex items-center justify-center p-6 text-xs font-semibold">
    Loading DocPrint mobile upload…
  </div>
);

function parseMobileRoute(): {
  mode: 'none' | 'upload' | 'standee';
  jobId: string;
  token?: string;
} {
  const path = window.location.pathname;
  if (/^\/order\/?$/.test(path)) {
    return { mode: 'standee', jobId: '' };
  }
  const match = path.match(/^\/mobile-upload\/([^/]+)\/?$/);
  if (!match) {
    return { mode: 'none', jobId: '' };
  }
  const params = new URLSearchParams(window.location.search);
  return {
    mode: 'upload',
    jobId: decodeURIComponent(match[1]),
    token: params.get('token') ?? undefined,
  };
}

export function App() {
  const mobileRoute = useMemo(() => parseMobileRoute(), []);
  if (mobileRoute.mode === 'standee') {
    return (
      <Suspense fallback={<MobileRouteFallback />}>
        <LazyMobileUploadPage mode="standee" />
      </Suspense>
    );
  }
  if (mobileRoute.mode === 'upload' && mobileRoute.jobId) {
    return (
      <Suspense fallback={<MobileRouteFallback />}>
        <LazyMobileUploadPage
          mode="upload"
          jobId={mobileRoute.jobId}
          token={mobileRoute.token}
        />
      </Suspense>
    );
  }

  return <CounterWorkspace />;
}

const CounterWorkspace: React.FC = () => {
  const [job, setJob] = useState<JobInfo | null>(null);
  const [ttlRemaining, setTtlRemaining] = useState<number>(1800);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [baseMode, setBaseMode] = useState<BaseMode>('doc');
  const [preset, setPreset] = useState<PresetId>('doc-clean-a4');
  const [sheet, setSheet] = useState<SheetConfig>(
    () => getPresetConfig('doc-clean-a4').sheet
  );
  const [viewMode, setViewMode] = useState<'edit' | 'sheet'>('edit');
  const [hubTab, setHubTab] = useState<HubTab>('files');
  const [collageStudioOpen, setCollageStudioOpen] = useState<boolean>(false);
  const [controlsOpen, setControlsOpen] = useState<boolean>(true);
  const [splitCompare, setSplitCompare] = useState<boolean>(false);
  const [holdBefore, setHoldBefore] = useState<boolean>(false);
  const [showHandles, setShowHandles] = useState<boolean>(false);
  const [qrModalOpen, setQrModalOpen] = useState<boolean>(false);
  const [shopModalOpen, setShopModalOpen] = useState<boolean>(false);
  const localItemOrderRef = useRef<Map<string, string[]>>(new Map());
  const [orders, setOrders] = useState<PrintOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState<boolean>(false);
  const ordersInitializedRef = useRef<boolean>(false);
  const knownReadyOrderIdsRef = useRef<Set<string>>(new Set());
  const [autoDetectMode, setAutoDetectMode] = useState<boolean>(true);
  const [printerProfiles, setPrinterProfiles] = useState<PrinterProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [shopStats, setShopStats] = useState<ShopStats>({
    sheetsPrintedToday: 0,
    jobsCompletedToday: 0,
    revenueToday: 0,
  });
  const [shopPricing, setShopPricing] = useState<ShopPricing>({
    currency: '₹',
    docClean: 5,
    docColor: 10,
    idCard: 15,
    aadhaarPan: 20,
    passport8up: 40,
    photo4x6: 30,
    portalExport: 10,
    collage: 40,
  });
  const [pinRequired, setPinRequired] = useState<boolean>(false);
  const [pinSource, setPinSource] = useState<'env' | 'ui' | 'none'>('none');
  const [pinUnlocked, setPinUnlocked] = useState<boolean>(false);
  const [pinInput, setPinInput] = useState<string>('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinChecking, setPinChecking] = useState<boolean>(false);
  const [loadingSample, setLoadingSample] = useState<boolean>(false);
  const [portalExporting, setPortalExporting] = useState<boolean>(false);
  const [silentPrint, setSilentPrint] = useState<boolean>(false);
  const [printingReceipt, setPrintingReceipt] = useState<boolean>(false);
  const [receiptWidthMm, setReceiptWidthMm] = useState<58 | 80>(80);
  const [shopSettings, setShopSettings] = useState<ShopSettings>({
    shopName: 'DocPrint Studio',
    receiptSubtitle: 'Print & Document Counter',
    receiptFooter: 'Files auto-wipe after privacy timer.',
    receiptWidthMm: 80,
    jobTtlSeconds: 1800,
    pinSource: 'none',
  });
  const [scanning, setScanning] = useState<boolean>(false);
  const [tabs, setTabs] = useState<CustomerSession[]>(() => [
    {
      id: 'tab-1',
      label: 'Customer 1',
      job: null,
      ttlRemaining: 1800,
      activeItemId: null,
      baseMode: 'doc',
      preset: 'doc-clean-a4',
      sheet: getPresetConfig('doc-clean-a4').sheet,
      aiStatusText: 'Cloud AI Ready',
      manualModeLocked: false,
    },
  ]);
  const [activeTabId, setActiveTabId] = useState<string>('tab-1');
  const activeTabIdRef = useRef<string>('tab-1');
  activeTabIdRef.current = activeTabId;
  const nextTabCounterRef = useRef<number>(2);
  const tabsRef = useRef<CustomerSession[]>(tabs);
  tabsRef.current = tabs;
  const [aiStatusText, setAiStatusText] = useState<string>('Cloud AI Ready');
  const [toast, setToast] = useState<string | null>(null);
  const [wiping, setWiping] = useState<boolean>(false);
  const [printing, setPrinting] = useState<boolean>(false);
  const [exporting, setExporting] = useState<'pdf' | 'jpeg' | 'batch-pdf' | null>(null);

  const [sheetPreviewUrl, setSheetPreviewUrl] = useState<string | null>(null);
  const [sheetPreviewLoading, setSheetPreviewLoading] = useState<boolean>(false);
  const [sheetPreviewError, setSheetPreviewError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sheetPreviewUrlRef = useRef<string | null>(null);
  const sheetPreviewAbortRef = useRef<AbortController | null>(null);
  const jobRef = useRef<JobInfo | null>(null);
  const autoProcessedIdsRef = useRef<Set<string>>(new Set());
  const autoAdaptedItemIdsRef = useRef<Set<string>>(new Set());
  const manualModeLockedRef = useRef<boolean>(false);
  const uploadingInFlightRef = useRef<number>(0);
  jobRef.current = job;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const updateJobForTarget = useCallback(
    (targetJobId: string, updater: (prevJob: JobInfo) => JobInfo) => {
      if (jobRef.current?.jobId === targetJobId) {
        setJob((prev) => (prev && prev.jobId === targetJobId ? updater(prev) : prev));
      }
      setTabs((prev) =>
        prev.map((t) => {
          if (t.job?.jobId !== targetJobId) return t;
          const nextJob = updater(t.job);
          const nextActiveId =
            t.activeItemId && nextJob.items.some((i) => i.itemId === t.activeItemId)
              ? t.activeItemId
              : nextJob.items[0]?.itemId ?? null;
          return { ...t, job: nextJob, activeItemId: nextActiveId };
        })
      );
    },
    []
  );

  const updateTabMetaForJob = useCallback(
    (
      targetJobId: string,
      patch: Partial<
        Pick<
          CustomerSession,
          'aiStatusText' | 'baseMode' | 'preset' | 'sheet' | 'activeItemId' | 'ttlRemaining'
        >
      >
    ) => {
      if (jobRef.current?.jobId === targetJobId) {
        if (patch.aiStatusText !== undefined) setAiStatusText(patch.aiStatusText);
        if (patch.baseMode !== undefined) setBaseMode(patch.baseMode);
        if (patch.preset !== undefined) setPreset(patch.preset);
        if (patch.sheet !== undefined) setSheet(patch.sheet);
        if (patch.activeItemId !== undefined) setActiveItemId(patch.activeItemId);
        if (patch.ttlRemaining !== undefined) setTtlRemaining(patch.ttlRemaining);
      }
      setTabs((prev) =>
        prev.map((t) => (t.job?.jobId === targetJobId ? { ...t, ...patch } : t))
      );
    },
    []
  );

  const initNewJob = useCallback(
    async (targetTabId?: string) => {
      const tabId = targetTabId ?? activeTabIdRef.current;
      try {
        const created = await createJob();
        const ttl = created.ttlSecondsRemaining ?? created.ttlSeconds ?? 1800;
        const defaultSheet = getPresetConfig('doc-clean-a4').sheet;

        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId
              ? {
                  ...t,
                  job: created,
                  ttlRemaining: ttl,
                  activeItemId: null,
                  baseMode: 'doc',
                  preset: 'doc-clean-a4',
                  sheet: defaultSheet,
                  aiStatusText: 'Cloud AI Ready',
                  manualModeLocked: false,
                }
              : t
          )
        );

        if (activeTabIdRef.current === tabId) {
          setJob(created);
          setTtlRemaining(ttl);
          setActiveItemId(null);
          setBaseMode('doc');
          setPreset('doc-clean-a4');
          setSheet(defaultSheet);
          setShowHandles(false);
          setHoldBefore(false);
          setViewMode('edit');
          setSplitCompare(false);
          setAiStatusText('Cloud AI Ready');
          manualModeLockedRef.current = false;
          sheetPreviewAbortRef.current?.abort();
          if (sheetPreviewUrlRef.current) {
            URL.revokeObjectURL(sheetPreviewUrlRef.current);
            sheetPreviewUrlRef.current = null;
          }
          setSheetPreviewUrl(null);
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Unable to connect to DocPrint server'
        );
      }
    },
    [showToast]
  );

  const refreshShopData = useCallback(async () => {
    try {
      const [profiles, stats, pricing, settings] = await Promise.all([
        fetchShopProfiles(),
        fetchShopStats(),
        fetchShopPricing().catch(() => null),
        fetchShopSettings().catch(() => null),
      ]);
      setPrinterProfiles(profiles);
      setActiveProfileId((curr) => curr ?? profiles[0]?.id ?? null);
      setShopStats(stats);
      if (pricing) {
        setShopPricing(pricing);
      }
      if (settings) {
        setShopSettings(settings);
        setReceiptWidthMm(settings.receiptWidthMm);
        if (settings.pinSource) {
          setPinSource(settings.pinSource);
        }
      }
    } catch {
      // Non-blocking if shop endpoints are temporarily unavailable
    }
  }, []);

  const refreshOrders = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) {
        setOrdersLoading(true);
      }
      try {
        const list = await fetchShopOrders();
        const readyIds = new Set(
          list.filter((o) => o.status === 'ready').map((o) => o.id)
        );
        if (ordersInitializedRef.current) {
          const newOrders = list.filter(
            (o) => o.status === 'ready' && !knownReadyOrderIdsRef.current.has(o.id)
          );
          if (newOrders.length > 0) {
            const first = newOrders[0];
            showToast(
              newOrders.length === 1
                ? `New order ${first.tokenLabel} ready (${first.itemCount} file${first.itemCount === 1 ? '' : 's'})`
                : `${newOrders.length} new customer orders ready in Orders queue`
            );
          }
        } else {
          ordersInitializedRef.current = true;
        }
        knownReadyOrderIdsRef.current = readyIds;
        setOrders(list);
      } catch (err) {
        if (!opts?.silent) {
          showToast(
            err instanceof Error ? err.message : 'Failed to load incoming orders'
          );
        }
      } finally {
        if (!opts?.silent) {
          setOrdersLoading(false);
        }
      }
    },
    [showToast]
  );

  // Poll incoming customer orders every 8s when unlocked
  useEffect(() => {
    if (!pinUnlocked) return;
    refreshOrders({ silent: true });
    const interval = setInterval(() => {
      refreshOrders({ silent: true });
    }, 8000);
    return () => clearInterval(interval);
  }, [pinUnlocked, refreshOrders]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const health = await fetchHealth();
        if (cancelled) return;
        if (health.pinSource) {
          setPinSource(health.pinSource);
        } else if (health.pinRequired) {
          setPinSource('env');
        }
        if (health.pinRequired) {
          setPinRequired(true);
          const session = await checkAuthSession().catch(() => null);
          if (cancelled) return;
          if (session?.pinSource) {
            setPinSource(session.pinSource);
          }
          if (session?.authenticated || session?.pinRequired === false) {
            setPinUnlocked(true);
            initNewJob();
            refreshShopData();
            return;
          }
          setPinUnlocked(false);
          return;
        }
      } catch {
        // Fallback to direct startup if health check fails
      }
      if (!cancelled) {
        setPinUnlocked(true);
        initNewJob();
        refreshShopData();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initNewJob, refreshShopData]);

  const handleUnlockPin = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!pinInput.trim()) {
        setPinError('Enter counter PIN.');
        return;
      }
      setPinChecking(true);
      setPinError(null);
      try {
        const ok = await verifyShopPin(pinInput.trim());
        if (!ok) {
          setPinError('Invalid counter PIN. Try again.');
          return;
        }
        setPinUnlocked(true);
        setPinInput('');
        initNewJob();
        refreshShopData();
      } catch (err) {
        setPinError(
          err instanceof Error && err.message ? err.message : 'Unable to verify PIN right now.'
        );
      } finally {
        setPinChecking(false);
      }
    },
    [initNewJob, pinInput, refreshShopData]
  );

  // Keep active tab snapshot synchronized and tick TTL for all open tabs
  useEffect(() => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTabId
          ? {
              ...t,
              job,
              ttlRemaining,
              activeItemId,
              baseMode,
              preset,
              sheet,
              aiStatusText,
              manualModeLocked: manualModeLockedRef.current,
            }
          : t
      )
    );
  }, [activeTabId, activeItemId, aiStatusText, baseMode, job, preset, sheet, ttlRemaining]);

  // 1-second TTL countdown across active & background tabs
  useEffect(() => {
    const timer = setInterval(() => {
      setTtlRemaining((prev) => (prev > 0 ? prev - 1 : 0));
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTabId
            ? t
            : { ...t, ttlRemaining: t.ttlRemaining > 0 ? t.ttlRemaining - 1 : 0 }
        )
      );
    }, 1000);
    return () => clearInterval(timer);
  }, [activeTabId]);

  const handleSelectTab = useCallback(
    (tabId: string) => {
      if (tabId === activeTabId) return;
      const target = tabsRef.current.find((t) => t.id === tabId);
      if (!target) return;

      // Save current active tab synchronously before switching
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTabId
            ? {
                ...t,
                job: jobRef.current,
                ttlRemaining,
                activeItemId,
                baseMode,
                preset,
                sheet,
                aiStatusText,
                manualModeLocked: manualModeLockedRef.current,
              }
            : t
        )
      );

      setActiveTabId(tabId);
      setJob(target.job);
      setTtlRemaining(target.ttlRemaining);
      setActiveItemId(target.activeItemId);
      setBaseMode(target.baseMode);
      setPreset(target.preset);
      setSheet(target.sheet);
      setAiStatusText(target.aiStatusText);
      manualModeLockedRef.current = target.manualModeLocked;
      setShowHandles(false);
      setHoldBefore(false);
      setViewMode('edit');
      setSplitCompare(false);
      sheetPreviewAbortRef.current?.abort();
      if (sheetPreviewUrlRef.current) {
        URL.revokeObjectURL(sheetPreviewUrlRef.current);
        sheetPreviewUrlRef.current = null;
      }
      setSheetPreviewUrl(null);
    },
    [activeItemId, activeTabId, aiStatusText, baseMode, preset, sheet, ttlRemaining]
  );

  const handleNewTab = useCallback(async () => {
    if (tabsRef.current.length >= 5) {
      showToast('Maximum 5 concurrent customer tabs open.');
      return;
    }
    const num = nextTabCounterRef.current++;
    const newId = `tab-${num}`;
    const defaultSheet = getPresetConfig('doc-clean-a4').sheet;

    // Save current active tab snapshot
    setTabs((prev) => [
      ...prev.map((t) =>
        t.id === activeTabId
          ? {
              ...t,
              job: jobRef.current,
              ttlRemaining,
              activeItemId,
              baseMode,
              preset,
              sheet,
              aiStatusText,
              manualModeLocked: manualModeLockedRef.current,
            }
          : t
      ),
      {
        id: newId,
        label: `Customer ${num}`,
        job: null,
        ttlRemaining: 1800,
        activeItemId: null,
        baseMode: 'doc',
        preset: 'doc-clean-a4',
        sheet: defaultSheet,
        aiStatusText: 'Cloud AI Ready',
        manualModeLocked: false,
      },
    ]);

    setActiveTabId(newId);
    setJob(null);
    setTtlRemaining(1800);
    setActiveItemId(null);
    setBaseMode('doc');
    setPreset('doc-clean-a4');
    setSheet(defaultSheet);
    setAiStatusText('Cloud AI Ready');
    manualModeLockedRef.current = false;
    setShowHandles(false);
    setHoldBefore(false);
    setViewMode('edit');
    setSplitCompare(false);
    sheetPreviewAbortRef.current?.abort();
    if (sheetPreviewUrlRef.current) {
      URL.revokeObjectURL(sheetPreviewUrlRef.current);
      sheetPreviewUrlRef.current = null;
    }
    setSheetPreviewUrl(null);

    try {
      const created = await createJob();
      setTabs((prev) =>
        prev.map((t) =>
          t.id === newId
            ? {
                ...t,
                job: created,
                ttlRemaining: created.ttlSecondsRemaining ?? created.ttlSeconds ?? 1800,
              }
            : t
        )
      );
      if (activeTabIdRef.current === newId) {
        setJob(created);
        setTtlRemaining(created.ttlSecondsRemaining ?? created.ttlSeconds ?? 1800);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to create customer job');
    }
  }, [activeItemId, activeTabId, aiStatusText, baseMode, preset, sheet, showToast, ttlRemaining]);

  const handleCloseTab = useCallback(
    async (tabId: string) => {
      if (tabsRef.current.length <= 1) return;
      const closing = tabsRef.current.find((t) => t.id === tabId);
      const remaining = tabsRef.current.filter((t) => t.id !== tabId);
      setTabs(remaining);

      if (closing?.job?.jobId) {
        for (const it of closing.job.items) {
          autoProcessedIdsRef.current.delete(it.itemId);
          autoAdaptedItemIdsRef.current.delete(it.itemId);
        }
        wipeJob(closing.job.jobId).catch(() => undefined);
      }

      if (tabId === activeTabId && remaining[0]) {
        const next = remaining[0];
        setActiveTabId(next.id);
        setJob(next.job);
        setTtlRemaining(next.ttlRemaining);
        setActiveItemId(next.activeItemId);
        setBaseMode(next.baseMode);
        setPreset(next.preset);
        setSheet(next.sheet);
        setAiStatusText(next.aiStatusText);
        manualModeLockedRef.current = next.manualModeLocked;
        setShowHandles(false);
        setHoldBefore(false);
        setViewMode('edit');
        setSplitCompare(false);
        sheetPreviewAbortRef.current?.abort();
        if (sheetPreviewUrlRef.current) {
          URL.revokeObjectURL(sheetPreviewUrlRef.current);
          sheetPreviewUrlRef.current = null;
        }
        setSheetPreviewUrl(null);
      }
    },
    [activeTabId]
  );

  const runProcess = useCallback(
    async (
      itemIds: string[],
      targetPreset: PresetId,
      targetRecipe: PipelineRecipe,
      options?: {
        passportSize?: PassportSize;
        recipeByItemId?: Map<string, PipelineRecipe>;
        jobId?: string;
      }
    ) => {
      const targetJobId = options?.jobId ?? jobRef.current?.jobId;
      if (!targetJobId || itemIds.length === 0) return;

      const getRecipeForItem = (id: string) =>
        options?.recipeByItemId?.get(id) ?? targetRecipe;

      updateJobForTarget(targetJobId, (prev) => ({
        ...prev,
        items: prev.items.map((it) =>
          itemIds.includes(it.itemId)
            ? { ...it, cloudState: 'processing', recipe: getRecipeForItem(it.itemId) }
            : it
        ),
      }));
      updateTabMetaForJob(targetJobId, { aiStatusText: 'Cloud AI enhancing...' });

      try {
        const ps = options?.passportSize ?? sheet.passportSize;
        const responses = options?.recipeByItemId
          ? await Promise.all(
              itemIds.map((id) =>
                processJobItems(
                  targetJobId,
                  [id],
                  targetPreset,
                  getRecipeForItem(id),
                  ps
                )
              )
            )
          : [
              await processJobItems(
                targetJobId,
                itemIds,
                targetPreset,
                targetRecipe,
                ps
              ),
            ];

        // Abort update only if this tab/job was closed or wiped
        const targetTab = tabsRef.current.find((t) => t.job?.jobId === targetJobId);
        if (!targetTab && jobRef.current?.jobId !== targetJobId) return;

        const stamp = Date.now();
        const resultMap = new Map(
          responses.flatMap((r) => r.processed).map((p) => [p.itemId, p])
        );
        const maxDuration = Math.max(
          0,
          ...responses.map((r) => r.durationMs ?? 0)
        );

        updateJobForTarget(targetJobId, (prev) => ({
          ...prev,
          items: prev.items.map((it) => {
            const p = resultMap.get(it.itemId);
            if (!p) return it;
            const baseRec = getRecipeForItem(it.itemId);
            const sep = p.processedProxyUrl.includes('?') ? '&' : '?';
            const notes = Array.isArray(p.aiNotes)
              ? p.aiNotes.map(String)
              : typeof p.aiNotes === 'string' && p.aiNotes
                ? [p.aiNotes]
                : it.aiNotes;
            return {
              ...it,
              processedProxyUrl: `${p.processedProxyUrl}${sep}t=${stamp}`,
              detectedQuad: p.detectedQuad ?? it.detectedQuad,
              detectedType: p.detectedType ?? it.detectedType,
              detectedRotate90: p.detectedRotate90 ?? it.detectedRotate90,
              effectiveDpi: p.effectiveDpi,
              dpiStatus: p.dpiStatus,
              aiNotes: notes,
              cloudState: 'ready',
              recipe: {
                ...baseRec,
                quad: baseRec.quad ?? p.detectedQuad,
                rotate90:
                  baseRec.autoOrient !== false &&
                  baseRec.rotate90 === 0 &&
                  typeof p.detectedRotate90 === 'number'
                    ? p.detectedRotate90
                    : baseRec.rotate90,
              },
            };
          }),
        }));

        // Auto-Classify & Auto-Orient UX notification + preset adaptation when Auto-Detect is ON
        const allProc = responses.flatMap((r) => r.processed);
        const firstProc = allProc[0];
        const tabSnapshot = tabsRef.current.find((t) => t.job?.jobId === targetJobId);
        const isLocked =
          jobRef.current?.jobId === targetJobId
            ? manualModeLockedRef.current
            : Boolean(tabSnapshot?.manualModeLocked);

        if (
          firstProc &&
          autoDetectMode &&
          !autoAdaptedItemIdsRef.current.has(firstProc.itemId)
        ) {
          for (const p of allProc) {
            autoAdaptedItemIdsRef.current.add(p.itemId);
          }
          const anyId = allProc.some((p) => p.detectedType === 'id');
          const latestTabJob =
            jobRef.current?.jobId === targetJobId
              ? jobRef.current
              : tabsRef.current.find((t) => t.job?.jobId === targetJobId)?.job;
          const totalCount = latestTabJob?.items.length ?? itemIds.length;
          const detType = anyId ? 'id' : firstProc.detectedType;
          const detRot = firstProc.detectedRotate90;
          const typeLabel =
            detType === 'id' ? 'ID Card' : detType === 'photo' ? 'Photo' : 'Document';
          const rotSuffix = detRot ? ` · Auto-upright ${detRot}°` : '';
          if (detType || detRot) {
            showToast(`Auto-detected: ${typeLabel}${rotSuffix}`);
          }
          const shouldAutoSwitchToAadhaarPan =
            totalCount >= 3 && anyId && targetPreset !== 'aadhaar-pan-a4';
          if (
            !isLocked &&
            ((detType && detType !== targetRecipe.mode) || shouldAutoSwitchToAadhaarPan)
          ) {
            const nextPreset: PresetId =
              detType === 'id'
                ? totalCount >= 3
                  ? 'aadhaar-pan-a4'
                  : 'id-fb-a4'
                : detType === 'photo'
                  ? targetPreset === 'passport-bg-4x6'
                    ? 'passport-bg-4x6'
                    : 'passport-8up-4x6'
                  : 'doc-clean-a4';
            const cfg = getPresetConfig(nextPreset, ps);
            const currentLayout =
              tabSnapshot?.sheet.pageLayout ?? sheet.pageLayout;
            updateTabMetaForJob(targetJobId, {
              baseMode: detType ?? 'id',
              preset: nextPreset,
              sheet: { ...cfg.sheet, pageLayout: currentLayout },
            });

            // Re-run process once with the auto-detected preset's color/bg/crop recipe
            const targetIds =
              nextPreset === 'aadhaar-pan-a4'
                ? (latestTabJob?.items.slice(0, 4).map((i) => i.itemId) ?? itemIds)
                : itemIds;
            const adaptedRecipe: PipelineRecipe = {
              ...createDefaultRecipe(detType ?? 'id'),
              ...cfg.recipePatch,
              mode: detType ?? 'id',
              quad: undefined,
              crop: undefined,
              autoQuad: (detType ?? 'id') !== 'photo',
              aiEnhance: true,
            };
            await runProcessRef.current(targetIds, nextPreset, adaptedRecipe, {
              passportSize: cfg.sheet.passportSize,
              jobId: targetJobId,
            });
            return;
          }
        }

        const sec = maxDuration ? (maxDuration / 1000).toFixed(1) : '0.8';
        updateTabMetaForJob(targetJobId, { aiStatusText: `Cloud AI Ready · ${sec}s` });
      } catch (err) {
        updateJobForTarget(targetJobId, (prev) => ({
          ...prev,
          items: prev.items.map((it) =>
            itemIds.includes(it.itemId) ? { ...it, cloudState: 'error' } : it
          ),
        }));
        updateTabMetaForJob(targetJobId, { aiStatusText: 'Cloud AI Error' });
        showToast(err instanceof Error ? err.message : 'Cloud AI processing failed');
      }
    },
    [autoDetectMode, sheet.pageLayout, sheet.passportSize, showToast, updateJobForTarget, updateTabMetaForJob]
  );

  const runProcessRef = useRef(runProcess);
  runProcessRef.current = runProcess;

  // Merge newly synced items from server for any open tab without clobbering local recipes/slots
  const syncJobFromServer = useCallback(
    async (jobId: string) => {
      try {
        const latest = await getJob(jobId);
        // Guard against stale response arriving after End & Wipe / tab close
        const matchingTab = tabsRef.current.find((t) => t.job?.jobId === jobId);
        const isActiveJob = jobRef.current?.jobId === jobId;
        if (!isActiveJob && !matchingTab) return;

        if (typeof latest.ttlSecondsRemaining === 'number') {
          updateTabMetaForJob(jobId, { ttlRemaining: latest.ttlSecondsRemaining });
        }

        const prevJob = isActiveJob ? jobRef.current : matchingTab?.job ?? null;
        const tabMode = isActiveJob ? baseMode : matchingTab?.baseMode ?? 'doc';
        const tabPreset = isActiveJob ? preset : matchingTab?.preset ?? 'doc-clean-a4';
        const tabPassportSize = isActiveJob
          ? sheet.passportSize
          : matchingTab?.sheet.passportSize ?? '35x45mm';

        const existingMap = new Map((prevJob?.items ?? []).map((it) => [it.itemId, it]));
        const newlyArrivedIds: string[] = [];

        let hasFront =
          (prevJob?.items ?? []).some((i) => i.slot === 'front') ||
          latest.items.some((i) => i.slot === 'front');
        let hasBack =
          (prevJob?.items ?? []).some((i) => i.slot === 'back') ||
          latest.items.some((i) => i.slot === 'back');

        const autoRecipe: PipelineRecipe = {
          ...createDefaultRecipe(tabMode),
          ...getPresetConfig(tabPreset, tabPassportSize).recipePatch,
          mode: tabMode,
          quad: undefined,
          crop: undefined,
          autoQuad: true,
          aiEnhance: true,
        };

        const mergedItems: JobItem[] = [];
        for (const srv of latest.items) {
          const local = existingMap.get(srv.itemId);
          if (local) {
            mergedItems.push({
              ...srv,
              slot: local.slot ?? srv.slot,
              recipe: local.recipe,
              processedProxyUrl: local.processedProxyUrl ?? srv.processedProxyUrl,
              detectedQuad: local.detectedQuad ?? srv.detectedQuad,
              effectiveDpi: local.effectiveDpi ?? srv.effectiveDpi,
              dpiStatus: local.dpiStatus ?? srv.dpiStatus,
              cloudState: local.cloudState,
            });
          } else {
            let assignedSlot: SlotType | undefined = srv.slot;
            if (!assignedSlot && (tabMode === 'doc' || tabMode === 'id')) {
              if (!hasFront) {
                assignedSlot = 'front';
                hasFront = true;
              } else if (!hasBack) {
                assignedSlot = 'back';
                hasBack = true;
              }
              if (assignedSlot) {
                updateItemSlot(jobId, srv.itemId, assignedSlot).catch(() => undefined);
              }
            }
            if (
              uploadingInFlightRef.current === 0 &&
              !autoProcessedIdsRef.current.has(srv.itemId) &&
              !srv.processedProxyUrl
            ) {
              autoProcessedIdsRef.current.add(srv.itemId);
              newlyArrivedIds.push(srv.itemId);
            }
            mergedItems.push({
              ...srv,
              slot: assignedSlot,
              recipe: autoRecipe,
            });
          }
        }

        // Preserve any local drag-and-drop collage order across 3.5s poll merges
        const localOrder = localItemOrderRef.current.get(jobId);
        let orderedItems = mergedItems;
        if (localOrder && localOrder.length > 0) {
          const byId = new Map(mergedItems.map((it) => [it.itemId, it]));
          const reordered: JobItem[] = [];
          for (const id of localOrder) {
            const found = byId.get(id);
            if (found) {
              reordered.push(found);
              byId.delete(id);
            }
          }
          for (const remaining of byId.values()) {
            reordered.push(remaining);
          }
          orderedItems = reordered;
          localItemOrderRef.current.set(
            jobId,
            reordered.map((it) => it.itemId)
          );
        }

        updateJobForTarget(jobId, () => ({ ...latest, items: orderedItems }));

        if (newlyArrivedIds.length > 0) {
          await runProcessRef.current(newlyArrivedIds, tabPreset, autoRecipe, {
            passportSize: tabPassportSize,
            jobId,
          });
        }
      } catch {
        // Silent retry on next poll/event
      }
    },
    [baseMode, preset, sheet.passportSize, updateJobForTarget, updateTabMetaForJob]
  );

  const syncJobRef = useRef(syncJobFromServer);
  syncJobRef.current = syncJobFromServer;

  const openTabJobIdsKey = useMemo(() => {
    const ids = new Set<string>();
    if (job?.jobId) ids.add(job.jobId);
    for (const t of tabs) {
      if (t.job?.jobId) ids.add(t.job.jobId);
    }
    return Array.from(ids).sort().join(',');
  }, [job?.jobId, tabs]);

  // SSE + polling fallback across all open customer tabs for live Mobile QR uploads
  useEffect(() => {
    const jobIds = openTabJobIdsKey ? openTabJobIdsKey.split(',') : [];
    if (jobIds.length === 0) return;
    const unsubs = jobIds.map((id) =>
      subscribeJobEvents(id, () => {
        syncJobRef.current(id);
      })
    );
    const poll = setInterval(() => {
      for (const id of jobIds) {
        syncJobRef.current(id);
      }
    }, 3500);
    return () => {
      for (const unsub of unsubs) unsub();
      clearInterval(poll);
    };
  }, [openTabJobIdsKey]);

  const activeItem = useMemo(() => {
    if (!job) return null;
    return job.items.find((i) => i.itemId === activeItemId) ?? job.items[0] ?? null;
  }, [job, activeItemId]);

  const activeRecipe: PipelineRecipe = useMemo(() => {
    return activeItem?.recipe ?? createDefaultRecipe(baseMode);
  }, [activeItem, baseMode]);

  // Build render-sheet payload cleanly
  const buildSheetPayload = useCallback(
    (format: RenderSheetPayload['format']): RenderSheetPayload => {
      const items = jobRef.current?.items ?? [];
      const frontItem = items.find((i) => i.slot === 'front') ?? items[0];
      const backItem =
        items.find((i) => i.slot === 'back') ??
        items.find((i) => i.itemId !== frontItem?.itemId) ??
        items[1];

      const isDualSidePreset =
        preset === 'doc-clean-a4' ||
        preset === 'doc-color-a4' ||
        preset === 'id-fb-a4' ||
        preset === 'id-fb-4x6';

      const useBothSides =
        sheet.pageLayout === 'both-sides' ||
        sheet.pageLayout === 'side-by-side' ||
        sheet.pageLayout === 'up-down' ||
        (sheet.pageLayout === 'auto' && items.length >= 2 && isDualSidePreset);

      let itemIds: string[] = [];

      if (format === 'batch-pdf' || preset === 'collage') {
        itemIds = items.map((i) => i.itemId);
      } else if (preset === 'aadhaar-pan-a4') {
        itemIds = items.slice(0, 4).map((i) => i.itemId);
      } else if (useBothSides && items.length >= 2) {
        itemIds = Array.from(
          new Set([frontItem?.itemId, backItem?.itemId].filter(Boolean) as string[])
        );
      } else if (sheet.pageLayout === 'single-side' && isDualSidePreset) {
        const singleId =
          preset === 'id-fb-a4' || preset === 'id-fb-4x6'
            ? frontItem?.itemId ?? activeItem?.itemId ?? items[0]?.itemId
            : activeItem?.itemId ?? frontItem?.itemId ?? items[0]?.itemId;
        if (singleId) itemIds = [singleId];
      } else if (activeItem) {
        itemIds = [activeItem.itemId];
      } else if (items[0]) {
        itemIds = [items[0].itemId];
      }

      const activeProfile =
        printerProfiles.find((p) => p.id === activeProfileId) ?? null;

      return {
        preset,
        paper: sheet.paper,
        passportSize: sheet.passportSize,
        pageLayout: sheet.pageLayout,
        pack2UpPerSheet: Boolean(sheet.pack2UpPerSheet),
        copies: sheet.copies,
        marginMm: sheet.marginMm,
        bleedMm: sheet.bleedMm,
        cutMarks: sheet.cutMarks,
        borderless: sheet.borderless,
        fitMode: sheet.fitMode,
        collage: preset === 'collage' ? sheet.collage : undefined,
        format,
        itemIds,
        printerProfileId: activeProfile?.id,
        offsetXmm: activeProfile?.offsetXmm,
        offsetYmm: activeProfile?.offsetYmm,
      };
    },
    [activeItem, activeProfileId, preset, printerProfiles, sheet]
  );

  const fetchSheetPreview = useCallback(async () => {
    const currentJob = jobRef.current;
    if (!currentJob || currentJob.items.length === 0) {
      setSheetPreviewUrl(null);
      return;
    }
    sheetPreviewAbortRef.current?.abort();
    const controller = new AbortController();
    sheetPreviewAbortRef.current = controller;

    setSheetPreviewLoading(true);
    setSheetPreviewError(null);
    try {
      const blob = await renderSheetBlob(
        currentJob.jobId,
        buildSheetPayload('preview-png'),
        controller.signal
      );
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      if (sheetPreviewUrlRef.current) {
        URL.revokeObjectURL(sheetPreviewUrlRef.current);
      }
      sheetPreviewUrlRef.current = url;
      setSheetPreviewUrl(url);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setSheetPreviewError(
        err instanceof Error ? err.message : 'Failed to render sheet preview'
      );
    } finally {
      if (!controller.signal.aborted) {
        setSheetPreviewLoading(false);
      }
    }
  }, [buildSheetPayload]);

  const fetchSheetPreviewRef = useRef(fetchSheetPreview);
  fetchSheetPreviewRef.current = fetchSheetPreview;

  const slotSignature = (job?.items ?? [])
    .map((i) => `${i.itemId}:${i.slot ?? ''}`)
    .join(',');

  const itemOrderSignature = (job?.items ?? [])
    .map((i) => i.itemId)
    .join(',');

  // Auto-refresh Sheet Print Preview cleanly once per change (debounced + abort-safe)
  useEffect(() => {
    if (viewMode !== 'sheet') return;
    const t = setTimeout(() => {
      fetchSheetPreviewRef.current();
    }, 80);
    return () => {
      clearTimeout(t);
    };
  }, [
    viewMode,
    preset,
    sheet.paper,
    sheet.copies,
    sheet.passportSize,
    sheet.pageLayout,
    sheet.pack2UpPerSheet,
    sheet.marginMm,
    sheet.bleedMm,
    sheet.cutMarks,
    sheet.borderless,
    sheet.fitMode,
    sheet.collage?.template,
    sheet.collage?.orientation,
    sheet.collage?.gapMm,
    sheet.collage?.bgColor,
    sheet.collage?.fitMode,
    activeProfileId,
    job?.items.length,
    activeItem?.itemId,
    activeItem?.processedProxyUrl,
    itemOrderSignature,
    slotSignature,
  ]);

  // Upload handlers
  const handleFilesAdded = useCallback(
    async (files: File[]) => {
      const currentJob = jobRef.current;
      if (!currentJob || files.length === 0) return;
      uploadingInFlightRef.current += 1;
      setAiStatusText('Uploading to Cloud...');
      try {
        const uploaded = await uploadFiles(currentJob.jobId, files);
        if (uploaded.length === 0 || jobRef.current?.jobId !== currentJob.jobId) return;

        // Auto-assign front/back slots in doc and id modes on both client and server
        const existingItems = jobRef.current.items;
        let hasFront = existingItems.some((i) => i.slot === 'front');
        let hasBack = existingItems.some((i) => i.slot === 'back');

        // Auto-select Aadhaar + PAN side-by-side A4 when 3 or 4 doc/id items are uploaded together
        const totalItemsCount = existingItems.length + uploaded.length;
        const shouldAutoAadhaarPan =
          autoDetectMode &&
          !manualModeLockedRef.current &&
          totalItemsCount >= 3 &&
          totalItemsCount <= 4 &&
          baseMode !== 'photo';

        const effectivePreset: PresetId = shouldAutoAadhaarPan ? 'aadhaar-pan-a4' : preset;
        const effectiveMode: BaseMode = shouldAutoAadhaarPan ? 'id' : baseMode;
        if (shouldAutoAadhaarPan) {
          setBaseMode('id');
          setPreset('aadhaar-pan-a4');
          setSheet(getPresetConfig('aadhaar-pan-a4', sheet.passportSize).sheet);
        }

        const prepared = await Promise.all(
          uploaded.map(async (item) => {
            autoProcessedIdsRef.current.add(item.itemId);
            let assignedSlot: SlotType | undefined = item.slot;
            if (
              !assignedSlot &&
              (effectiveMode === 'id' ||
                effectiveMode === 'doc' ||
                effectivePreset === 'id-fb-a4' ||
                effectivePreset === 'id-fb-4x6' ||
                effectivePreset === 'doc-clean-a4' ||
                effectivePreset === 'doc-color-a4' ||
                effectivePreset === 'aadhaar-pan-a4')
            ) {
              if (!hasFront) {
                assignedSlot = 'front';
                hasFront = true;
              } else if (!hasBack) {
                assignedSlot = 'back';
                hasBack = true;
              }
              if (assignedSlot) {
                await updateItemSlot(currentJob.jobId, item.itemId, assignedSlot).catch(() => undefined);
              }
            }
            const recipe: PipelineRecipe = {
              ...createDefaultRecipe(effectiveMode),
              ...getPresetConfig(effectivePreset, sheet.passportSize).recipePatch,
              mode: effectiveMode,
              quad: undefined,
              crop: undefined,
              autoQuad: true,
              aiEnhance: true,
            };
            return { ...item, slot: assignedSlot, recipe };
          })
        );

        updateJobForTarget(currentJob.jobId, (prev) => {
          const prevIds = new Set(prev.items.map((i) => i.itemId));
          const dedupedNew = prepared.filter((p) => !prevIds.has(p.itemId));
          const merged = prev.items.map((existing) => {
            const match = prepared.find((p) => p.itemId === existing.itemId);
            return match ? { ...existing, slot: match.slot ?? existing.slot, recipe: match.recipe } : existing;
          });
          return {
            ...prev,
            items: [...merged, ...dedupedNew],
          };
        });
        const firstNew = prepared[0];
        updateTabMetaForJob(currentJob.jobId, { activeItemId: firstNew.itemId });

        // Immediately trigger Cloud AI Auto-Process (with quad: undefined so each item auto-detects)
        await runProcess(
          prepared.map((p) => p.itemId),
          effectivePreset,
          prepared[0].recipe,
          { jobId: currentJob.jobId }
        );
      } catch (err) {
        updateTabMetaForJob(currentJob.jobId, { aiStatusText: 'Upload Failed' });
        showToast(err instanceof Error ? err.message : 'Upload failed');
      } finally {
        uploadingInFlightRef.current = Math.max(0, uploadingInFlightRef.current - 1);
      }
    },
    [autoDetectMode, baseMode, preset, runProcess, sheet.passportSize, showToast, updateJobForTarget, updateTabMetaForJob]
  );

  // Paste handler (Ctrl+V anywhere)
  const handleClipboardImage = useCallback(
    async (blob: Blob, filename = `paste-${Date.now()}.png`) => {
      const currentJob = jobRef.current;
      if (!currentJob) return;
      const targetJobId = currentJob.jobId;
      const targetBaseMode = baseMode;
      const targetPreset = preset;
      const targetPassportSize = sheet.passportSize;
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = String(reader.result || '');
        if (!dataUrl) return;
        uploadingInFlightRef.current += 1;
        updateTabMetaForJob(targetJobId, { aiStatusText: 'Uploading pasted image...' });
        try {
          const uploaded = await uploadDataUrl(targetJobId, dataUrl, filename);
          const targetJobSnapshot =
            tabsRef.current.find((t) => t.job?.jobId === targetJobId)?.job ??
            (jobRef.current?.jobId === targetJobId ? jobRef.current : null);
          if (uploaded.length === 0 || !targetJobSnapshot) return;

          const existingItems = targetJobSnapshot.items;
          let hasFront = existingItems.some((i) => i.slot === 'front');
          let hasBack = existingItems.some((i) => i.slot === 'back');

          const recipe: PipelineRecipe = {
            ...createDefaultRecipe(targetBaseMode),
            ...getPresetConfig(targetPreset, targetPassportSize).recipePatch,
            mode: targetBaseMode,
            quad: undefined,
            crop: undefined,
            autoQuad: true,
            aiEnhance: true,
          };
          const prepared = await Promise.all(
            uploaded.map(async (u) => {
              autoProcessedIdsRef.current.add(u.itemId);
              let assignedSlot: SlotType | undefined = u.slot;
              if (!assignedSlot && (targetBaseMode === 'id' || targetBaseMode === 'doc')) {
                if (!hasFront) {
                  assignedSlot = 'front';
                  hasFront = true;
                } else if (!hasBack) {
                  assignedSlot = 'back';
                  hasBack = true;
                }
                if (assignedSlot) {
                  await updateItemSlot(targetJobId, u.itemId, assignedSlot).catch(() => undefined);
                }
              }
              return { ...u, slot: assignedSlot, recipe };
            })
          );
          updateJobForTarget(targetJobId, (prev) => {
            const prevIds = new Set(prev.items.map((i) => i.itemId));
            const dedupedNew = prepared.filter((p) => !prevIds.has(p.itemId));
            return { ...prev, items: [...prev.items, ...dedupedNew] };
          });
          if (jobRef.current?.jobId === targetJobId) {
            setActiveItemId(prepared[0].itemId);
          }
          updateTabMetaForJob(targetJobId, { activeItemId: prepared[0].itemId });
          await runProcess(
            prepared.map((p) => p.itemId),
            targetPreset,
            recipe,
            { jobId: targetJobId }
          );
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Paste upload failed');
        } finally {
          uploadingInFlightRef.current = Math.max(0, uploadingInFlightRef.current - 1);
        }
      };
      reader.readAsDataURL(blob);
    },
    [
      baseMode,
      preset,
      runProcess,
      sheet.passportSize,
      showToast,
      updateJobForTarget,
      updateTabMetaForJob,
    ]
  );

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            handleClipboardImage(blob);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleClipboardImage]);

  const handlePasteButton = useCallback(async () => {
    try {
      if (navigator.clipboard && 'read' in navigator.clipboard) {
        const items = await navigator.clipboard.read();
        for (const clipItem of items) {
          const imgType = clipItem.types.find((t) => t.startsWith('image/'));
          if (imgType) {
            const blob = await clipItem.getType(imgType);
            await handleClipboardImage(blob);
            return;
          }
        }
      }
      showToast('No image in clipboard — copy an image or press Ctrl+V.');
    } catch {
      showToast('Press Ctrl+V directly in the window to paste clipboard images.');
    }
  }, [handleClipboardImage, showToast]);

  // Mode, Preset & Recipe handlers
  const handleSelectPreset = useCallback(
    (presetId: PresetId) => {
      manualModeLockedRef.current = true;
      const cfg = getPresetConfig(presetId, sheet.passportSize);
      setPreset(presetId);
      setBaseMode(cfg.mode);
      setSheet(cfg.sheet);
      setShowHandles(false);

      const currentItems = jobRef.current?.items ?? [];
      if (currentItems.length > 0 && activeItem) {
        const isMultiDual =
          presetId === 'id-fb-a4' ||
          presetId === 'id-fb-4x6' ||
          presetId === 'doc-clean-a4' ||
          presetId === 'doc-color-a4';
        const idsToProcess =
          presetId === 'aadhaar-pan-a4'
            ? currentItems.slice(0, 4).map((i) => i.itemId)
            : presetId === 'collage'
              ? currentItems.map((i) => i.itemId)
              : isMultiDual
                ? currentItems.slice(0, 2).map((i) => i.itemId)
                : [activeItem.itemId];

        const recipeByItemId = new Map<string, PipelineRecipe>();
        for (const it of currentItems) {
          if (!idsToProcess.includes(it.itemId)) continue;
          recipeByItemId.set(it.itemId, {
            ...it.recipe,
            ...cfg.recipePatch,
            mode: cfg.mode,
            // Preserve each item's own quad/crop (or leave undefined for photo)
            quad: cfg.mode === 'photo' ? undefined : it.recipe.quad,
            crop: cfg.mode === 'photo' ? it.recipe.crop : undefined,
          });
        }

        const primaryRecipe =
          recipeByItemId.get(activeItem.itemId) ?? activeItem.recipe;

        setJob((prev) =>
          prev
            ? {
                ...prev,
                items: prev.items.map((it) => {
                  const updated = recipeByItemId.get(it.itemId);
                  return updated ? { ...it, recipe: updated } : it;
                }),
              }
            : prev
        );

        runProcess(idsToProcess, presetId, primaryRecipe, {
          passportSize: cfg.sheet.passportSize,
          recipeByItemId,
        });
      }
    },
    [activeItem, runProcess, sheet.passportSize]
  );

  const handleChangeMode = useCallback(
    (mode: BaseMode) => {
      manualModeLockedRef.current = true;
      setBaseMode(mode);
      if (activeItem) {
        const nextRecipe: PipelineRecipe = {
          ...activeItem.recipe,
          mode,
          docMode: mode === 'doc' ? activeItem.recipe.docMode : 'color-preserve',
        };
        setJob((prev) =>
          prev
            ? {
                ...prev,
                items: prev.items.map((it) =>
                  it.itemId === activeItem.itemId ? { ...it, recipe: nextRecipe } : it
                ),
              }
            : prev
        );
      }
    },
    [activeItem]
  );

  const handleChangePassportSize = useCallback(
    (size: PassportSize) => {
      const targetPreset =
        preset === 'passport-bg-4x6' ? 'passport-bg-4x6' : 'passport-8up-4x6';
      const cfg = getPresetConfig(targetPreset, size);
      setSheet(cfg.sheet);
      if (activeItem) {
        runProcess([activeItem.itemId], targetPreset, activeItem.recipe, {
          passportSize: size,
        });
      }
    },
    [activeItem, preset, runProcess]
  );

  const handleUpdateRecipe = useCallback(
    (patch: Partial<PipelineRecipe>, triggerProcess = true) => {
      if (!activeItem) return;
      const nextRecipe: PipelineRecipe = {
        ...activeItem.recipe,
        ...patch,
      };
      setJob((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) =>
                it.itemId === activeItem.itemId ? { ...it, recipe: nextRecipe } : it
              ),
            }
          : prev
      );
      if (triggerProcess) {
        runProcess([activeItem.itemId], preset, nextRecipe);
      }
    },
    [activeItem, preset, runProcess]
  );

  const handleResetAdjustments = useCallback(() => {
    if (!activeItem) return;
    const def = createDefaultRecipe(baseMode);
    const nextRecipe: PipelineRecipe = {
      ...activeItem.recipe,
      brightness: def.brightness,
      contrast: def.contrast,
      exposure: def.exposure,
      saturation: def.saturation,
      warmth: def.warmth,
      sharpen: def.sharpen,
      deshadow: def.deshadow,
      straightenDeg: 0,
      rotate90: 0,
      flipH: false,
    };
    setJob((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.map((it) =>
              it.itemId === activeItem.itemId ? { ...it, recipe: nextRecipe } : it
            ),
          }
        : prev
    );
    runProcess([activeItem.itemId], preset, nextRecipe);
  }, [activeItem, baseMode, preset, runProcess]);

  // Re-run Cloud AI Auto-Process (A): clears quad/crop so server re-detects & exits Manual Crop
  const handleRunAutoProcess = useCallback(() => {
    if (!activeItem) return;
    setShowHandles(false);
    const autoRecipe: PipelineRecipe = {
      ...activeItem.recipe,
      quad: undefined,
      crop: undefined,
      autoQuad: activeItem.recipe.mode !== 'photo',
      aiEnhance: true,
    };
    setJob((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.map((it) =>
              it.itemId === activeItem.itemId ? { ...it, recipe: autoRecipe } : it
            ),
          }
        : prev
    );
    runProcess([activeItem.itemId], preset, autoRecipe);
  }, [activeItem, preset, runProcess]);

  // Apply manual adjustments/crop from RightInspector & exit Manual Crop to show /processed result
  const handleApplyManualProcess = useCallback(() => {
    if (!activeItem) return;
    setShowHandles(false);
    runProcess([activeItem.itemId], preset, activeItem.recipe);
  }, [activeItem, preset, runProcess]);

  // Apply geometry drag from CenterLiveCanvas without forcing Manual Crop closed mid-edit
  const handleApplyGeometry = useCallback(() => {
    if (!activeItem) return;
    runProcess([activeItem.itemId], preset, activeItem.recipe);
  }, [activeItem, preset, runProcess]);

  const handleAssignSlot = useCallback(
    (itemId: string, slot: SlotType | undefined) => {
      const currentJob = jobRef.current;
      setJob((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) => {
                if (it.itemId === itemId) return { ...it, slot };
                // Ensure uniqueness for front / back
                if (slot && it.slot === slot) return { ...it, slot: undefined };
                return it;
              }),
            }
          : prev
      );
      if (currentJob) {
        updateItemSlot(currentJob.jobId, itemId, slot ?? null).catch(() => undefined);
      }
    },
    []
  );

  const handleSwapFrontBack = useCallback(async () => {
    const currentJob = jobRef.current;
    if (!currentJob || currentJob.items.length < 2) return;
    const frontItem = currentJob.items.find((i) => i.slot === 'front') ?? currentJob.items[0];
    const backItem =
      currentJob.items.find((i) => i.slot === 'back') ??
      currentJob.items.find((i) => i.itemId !== frontItem?.itemId);
    if (!frontItem || !backItem || frontItem.itemId === backItem.itemId) return;

    setJob((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.map((it) => {
              if (it.itemId === frontItem.itemId) return { ...it, slot: 'back' };
              if (it.itemId === backItem.itemId) return { ...it, slot: 'front' };
              return it;
            }),
          }
        : prev
    );

    await updateItemSlot(currentJob.jobId, frontItem.itemId, 'back').catch(() => undefined);
    await updateItemSlot(currentJob.jobId, backItem.itemId, 'front').catch(() => undefined);

    if (viewMode === 'sheet') {
      fetchSheetPreview();
    }
  }, [fetchSheetPreview, viewMode]);

  const handleSplitItem = useCallback(
    async (itemId: string) => {
      const currentJob = jobRef.current;
      if (!currentJob) return;
      const targetJobId = currentJob.jobId;
      const targetBaseMode = baseMode;
      const targetPreset = preset;
      const targetPassportSize = sheet.passportSize;
      const targetWatermark = activeItem?.recipe.watermark ?? 'none';

      updateTabMetaForJob(targetJobId, { aiStatusText: 'Splitting 2-in-1 image...' });
      try {
        const { items: splitHalves, allItems } = await splitJobItem(
          targetJobId,
          itemId,
          'auto'
        );
        const targetTabJob =
          tabsRef.current.find((t) => t.job?.jobId === targetJobId)?.job ??
          (jobRef.current?.jobId === targetJobId ? jobRef.current : null);
        if (!targetTabJob) return;

        const targetMode: BaseMode = targetBaseMode === 'photo' ? 'id' : targetBaseMode;
        const nextPreset: PresetId = targetBaseMode === 'photo' ? 'id-fb-a4' : targetPreset;
        if (targetBaseMode === 'photo') {
          updateTabMetaForJob(targetJobId, {
            baseMode: 'id',
            preset: 'id-fb-a4',
            sheet: getPresetConfig('id-fb-a4', targetPassportSize).sheet,
          });
        }

        const baseRecipe: PipelineRecipe = {
          ...createDefaultRecipe(targetMode),
          ...getPresetConfig(nextPreset, targetPassportSize).recipePatch,
          mode: targetMode,
          quad: undefined,
          crop: undefined,
          autoQuad: true,
          aiEnhance: true,
          watermark: targetWatermark,
        };

        const existingMap = new Map(targetTabJob.items.map((it) => [it.itemId, it]));
        const nextItems: JobItem[] = (allItems.length > 0 ? allItems : splitHalves).map(
          (srv) => {
            autoProcessedIdsRef.current.add(srv.itemId);
            const prevLocal = existingMap.get(srv.itemId);
            if (prevLocal) {
              return { ...srv, slot: srv.slot ?? prevLocal.slot, recipe: prevLocal.recipe };
            }
            return { ...srv, recipe: baseRecipe };
          }
        );

        updateJobForTarget(targetJobId, (prev) => ({ ...prev, items: nextItems }));
        const firstSplit = splitHalves[0] ?? nextItems[0];
        if (firstSplit) {
          if (jobRef.current?.jobId === targetJobId) {
            setActiveItemId(firstSplit.itemId);
          }
          updateTabMetaForJob(targetJobId, { activeItemId: firstSplit.itemId });
        }

        const toProcess = (splitHalves.length > 0 ? splitHalves : nextItems).map(
          (i) => i.itemId
        );
        await runProcess(toProcess, nextPreset, baseRecipe, { jobId: targetJobId });
        showToast('Split 2-in-1 into Front & Back on same page.');
      } catch (err) {
        updateTabMetaForJob(targetJobId, { aiStatusText: 'Split Failed' });
        showToast(err instanceof Error ? err.message : 'Split 2-in-1 failed');
      }
    },
    [
      activeItem?.recipe.watermark,
      baseMode,
      preset,
      runProcess,
      sheet.passportSize,
      showToast,
      updateJobForTarget,
      updateTabMetaForJob,
    ]
  );

  const handleScanWia = useCallback(async () => {
    const currentJob = jobRef.current;
    if (!currentJob) return;
    const targetJobId = currentJob.jobId;
    const targetBaseMode = baseMode;
    const targetPreset = preset;
    const targetPassportSize = sheet.passportSize;
    setScanning(true);
    try {
      const res = await scanWithWia(targetJobId);
      if (!res.available || res.items.length === 0) {
        showToast(
          res.reason
            ? `${res.reason} — opening file picker.`
            : 'No WIA scanner detected — opening file picker.'
        );
        fileInputRef.current?.click();
        return;
      }

      const targetTabJob =
        tabsRef.current.find((t) => t.job?.jobId === targetJobId)?.job ??
        (jobRef.current?.jobId === targetJobId ? jobRef.current : null);
      if (!targetTabJob) return;

      const recipe: PipelineRecipe = {
        ...createDefaultRecipe(targetBaseMode),
        ...getPresetConfig(targetPreset, targetPassportSize).recipePatch,
        mode: targetBaseMode,
        quad: undefined,
        crop: undefined,
        autoQuad: true,
        aiEnhance: true,
      };
      const prepared = res.items.map((it) => {
        autoProcessedIdsRef.current.add(it.itemId);
        return { ...it, recipe };
      });
      updateJobForTarget(targetJobId, (prev) => {
        const prevIds = new Set(prev.items.map((i) => i.itemId));
        const dedupedNew = prepared.filter((p) => !prevIds.has(p.itemId));
        return { ...prev, items: [...prev.items, ...dedupedNew] };
      });
      if (jobRef.current?.jobId === targetJobId) {
        setActiveItemId(prepared[0].itemId);
      }
      updateTabMetaForJob(targetJobId, { activeItemId: prepared[0].itemId });
      await runProcess(
        prepared.map((p) => p.itemId),
        targetPreset,
        recipe,
        { jobId: targetJobId }
      );
    } catch {
      showToast('Scanner unavailable — opening file picker.');
      fileInputRef.current?.click();
    } finally {
      setScanning(false);
    }
  }, [
    baseMode,
    preset,
    runProcess,
    sheet.passportSize,
    showToast,
    updateJobForTarget,
    updateTabMetaForJob,
  ]);

  const handleSelectProfile = useCallback(
    (profileId: string) => {
      setActiveProfileId(profileId);
      const prof = printerProfiles.find((p) => p.id === profileId);
      if (prof) {
        setSheet((prev) => ({
          ...prev,
          paper: prof.paper,
          borderless: prof.borderless,
        }));
      }
    },
    [printerProfiles]
  );

  const handleSaveProfile = useCallback(
    async (profile: Omit<PrinterProfile, 'id'>) => {
      const updated = await saveShopProfile(profile);
      setPrinterProfiles(updated);
      if (updated.length > 0) {
        setActiveProfileId(updated[updated.length - 1].id);
      }
      showToast(`Saved printer profile "${profile.name}".`);
    },
    [showToast]
  );

  const handleDeleteProfile = useCallback(
    async (id: string) => {
      const updated = await deleteShopProfile(id);
      setPrinterProfiles(updated);
      setActiveProfileId((curr) => (curr === id ? updated[0]?.id ?? null : curr));
    },
    []
  );

  const handleSavePricing = useCallback(
    async (pricing: ShopPricing) => {
      const updated = await updateShopPricing(pricing);
      setShopPricing(updated);
      showToast('Shop pricing updated.');
    },
    [showToast]
  );

  const handleSaveSettings = useCallback(
    async (patch: Partial<Omit<ShopSettings, 'pinSource'>>) => {
      const updated = await updateShopSettings(patch);
      setShopSettings(updated);
      setReceiptWidthMm(updated.receiptWidthMm);
      showToast('Shop branding & privacy timer saved.');
    },
    [showToast]
  );

  const handleSaveCounterPin = useCallback(
    async (pin: string | null) => {
      const res = await updateCounterPin(pin);
      setPinRequired(res.pinRequired);
      setPinSource(res.pinSource);
      if (res.pinRequired && pin) {
        await verifyShopPin(pin);
        setPinUnlocked(true);
      }
      showToast(res.pinRequired ? 'Counter PIN updated.' : 'Counter PIN disabled.');
    },
    [showToast]
  );

  const handleLockCounter = useCallback(() => {
    void logoutShopSession();
    setShopModalOpen(false);
    setPinUnlocked(false);
    setPinError(null);
  }, []);

  const handleLoadSample = useCallback(
    async (sampleType: SampleType) => {
      let currentJob = jobRef.current;
      if (!currentJob) {
        await initNewJob();
        currentJob = jobRef.current;
      }
      if (!currentJob) return;

      const targetJobId = currentJob.jobId;
      const targetPreset: PresetId =
        sampleType === 'id-pair'
          ? 'id-fb-a4'
          : sampleType === 'passport'
            ? 'passport-8up-4x6'
            : 'doc-clean-a4';
      const presetCfg = getPresetConfig(targetPreset, sheet.passportSize);
      manualModeLockedRef.current = true;
      setBaseMode(presetCfg.mode);
      setPreset(targetPreset);
      setSheet(presetCfg.sheet);
      setLoadingSample(true);

      try {
        const items = await loadSampleFiles(targetJobId, sampleType);
        if (items.length === 0) return;

        const recipe: PipelineRecipe = {
          ...createDefaultRecipe(presetCfg.mode),
          ...presetCfg.recipePatch,
          mode: presetCfg.mode,
          quad: undefined,
          crop: undefined,
          autoQuad: true,
          aiEnhance: true,
        };
        const prepared = items.map((it) => {
          autoProcessedIdsRef.current.add(it.itemId);
          autoAdaptedItemIdsRef.current.add(it.itemId);
          return { ...it, recipe };
        });

        updateJobForTarget(targetJobId, (prev) => ({
          ...prev,
          items: [...prev.items, ...prepared],
        }));
        if (jobRef.current?.jobId === targetJobId) {
          setActiveItemId(prepared[0].itemId);
        }
        updateTabMetaForJob(targetJobId, { activeItemId: prepared[0].itemId });
        await runProcess(
          prepared.map((p) => p.itemId),
          targetPreset,
          recipe,
          { jobId: targetJobId }
        );
        showToast('Sample loaded & processed.');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to load sample');
      } finally {
        setLoadingSample(false);
      }
    },
    [initNewJob, runProcess, sheet.passportSize, showToast, updateJobForTarget, updateTabMetaForJob]
  );

  const handleToggleAadhaarCutout = useCallback(
    (enabled: boolean) => {
      const currentJob = jobRef.current;
      if (!currentJob || currentJob.items.length === 0) return;
      const targetJobId = currentJob.jobId;
      const recipeByItemId = new Map<string, PipelineRecipe>();
      const nextItems = currentJob.items.map((it) => {
        const nextRec: PipelineRecipe = {
          ...it.recipe,
          aadhaarCutoutOnly: enabled,
          quad: undefined,
          crop: undefined,
          autoQuad: true,
        };
        recipeByItemId.set(it.itemId, nextRec);
        return { ...it, recipe: nextRec };
      });
      updateJobForTarget(targetJobId, (prev) => ({
        ...prev,
        items: prev.items.map((it) => {
          const updated = recipeByItemId.get(it.itemId);
          return updated ? { ...it, recipe: updated } : it;
        }),
      }));
      const primaryRecipe =
        (activeItem ? recipeByItemId.get(activeItem.itemId) : undefined) ??
        nextItems[0].recipe;
      runProcess(
        nextItems.map((it) => it.itemId),
        preset,
        primaryRecipe,
        { recipeByItemId, jobId: targetJobId }
      );
    },
    [activeItem, preset, runProcess, updateJobForTarget]
  );

  const handlePortalExport = useCallback(
    async (opts: PortalPresetOption) => {
      const currentJob = jobRef.current;
      if (!currentJob || !activeItem) return;
      setPortalExporting(true);
      try {
        const res = await portalExportItem(currentJob.jobId, activeItem.itemId, {
          targetMaxKb: opts.targetMaxKb,
          targetWidthPx: opts.targetWidthPx,
          targetHeightPx: opts.targetHeightPx,
          isSignature: opts.isSignature,
        });
        const url = URL.createObjectURL(res.blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `portal-${opts.targetMaxKb}kb-${activeItem.itemId.slice(0, 6)}.jpg`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        refreshShopData();
        showToast(
          `Portal ready: ${(res.sizeBytes / 1024).toFixed(1)} KB (${res.width}×${res.height} px)`
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Portal export failed');
      } finally {
        setPortalExporting(false);
      }
    },
    [activeItem, refreshShopData, showToast]
  );

  const handleRemoveItem = useCallback((itemId: string) => {
    const currentJob = jobRef.current;
    autoProcessedIdsRef.current.delete(itemId);
    autoAdaptedItemIdsRef.current.delete(itemId);
    if (currentJob) {
      const nextItems = currentJob.items.filter((i) => i.itemId !== itemId);
      const nextOrder = nextItems.map((i) => i.itemId);
      localItemOrderRef.current.set(currentJob.jobId, nextOrder);
      setJob({ ...currentJob, items: nextItems });
      setActiveItemId((curr) => (curr === itemId ? nextItems[0]?.itemId ?? null : curr));
      removeJobItem(currentJob.jobId, itemId).catch(() => undefined);
    } else {
      setJob((prev) => (prev ? { ...prev, items: prev.items.filter((i) => i.itemId !== itemId) } : prev));
    }
  }, []);

  const openPdfBlobForPrint = useCallback((blob: Blob, fallbackFilename: string) => {
    const pdfUrl = URL.createObjectURL(blob);
    const win = window.open(pdfUrl, '_blank');
    if (!win) {
      const a = document.createElement('a');
      a.href = pdfUrl;
      a.download = fallbackFilename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(pdfUrl), 60_000);
  }, []);

  const handlePrintReceipt = useCallback(async () => {
    const currentJob = jobRef.current;
    if (!currentJob) return;
    setPrintingReceipt(true);
    try {
      const receiptCopies =
        preset === 'aadhaar-pan-a4' || preset === 'id-fb-a4' || preset === 'id-fb-4x6'
          ? 1
          : sheet.copies;
      const blob = await fetchReceiptBlob(currentJob.jobId, {
        widthMm: receiptWidthMm,
        preset,
        copies: receiptCopies,
      });
      openPdfBlobForPrint(blob, `receipt-${currentJob.jobId.slice(0, 8)}.pdf`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Receipt generation failed');
    } finally {
      setPrintingReceipt(false);
    }
  }, [openPdfBlobForPrint, preset, receiptWidthMm, sheet.copies, showToast]);

  // Print Now (Optional Silent Print Bridge -> fallback to 300 DPI PDF in visible print tab)
  const handlePrintNow = useCallback(async () => {
    const currentJob = jobRef.current;
    if (!currentJob || currentJob.items.length === 0) return;
    setPrinting(true);
    try {
      const payload = buildSheetPayload('pdf');
      if (silentPrint) {
        const activeProfile =
          printerProfiles.find((p) => p.id === activeProfileId) ?? null;
        const silentRes = await printSilent(
          currentJob.jobId,
          payload,
          activeProfile?.name
        );
        if (silentRes.printed) {
          refreshShopData();
          showToast(
            `Sent to ${activeProfile?.name ?? 'printer'} via Silent Print Bridge.`
          );
          return;
        }
        showToast(
          silentRes.reason
            ? `${silentRes.reason} — opening print view.`
            : 'Silent bridge unavailable — opening print view.'
        );
      }

      const pdfBlob = await renderSheetBlob(currentJob.jobId, payload);
      openPdfBlobForPrint(pdfBlob, `docprint-${currentJob.jobId.slice(0, 8)}-${sheet.paper}.pdf`);
      refreshShopData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Print generation failed');
    } finally {
      setPrinting(false);
    }
  }, [
    activeProfileId,
    buildSheetPayload,
    openPdfBlobForPrint,
    printerProfiles,
    refreshShopData,
    sheet.paper,
    showToast,
    silentPrint,
  ]);

  // Export PDF, Batch PDF, or JPG
  const handleExport = useCallback(
    async (format: 'pdf' | 'jpeg' | 'batch-pdf') => {
      const currentJob = jobRef.current;
      if (!currentJob || currentJob.items.length === 0) return;
      setExporting(format);
      try {
        const blob = await renderSheetBlob(currentJob.jobId, buildSheetPayload(format));
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        const ext = format === 'jpeg' ? 'jpg' : 'pdf';
        const suffix = format === 'batch-pdf' ? 'batch' : sheet.paper;
        a.download = `docprint-${currentJob.jobId.slice(0, 8)}-${suffix}.${ext}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        refreshShopData();
      } catch (err) {
        showToast(err instanceof Error ? err.message : `Export ${format.toUpperCase()} failed`);
      } finally {
        setExporting(null);
      }
    },
    [buildSheetPayload, refreshShopData, sheet.paper, showToast]
  );

  // Incoming Customer Orders Queue actions
  const handleOpenOrder = useCallback(
    async (order: PrintOrder) => {
      const loaded = await getJob(order.jobId);
      const rawCfg =
        order.config && typeof order.config === 'object' ? order.config : {};
      const nextPreset: PresetId = order.preset;
      const passportSize =
        rawCfg.passportSize === '2x2in' || rawCfg.passportSize === '35x45mm'
          ? rawCfg.passportSize
          : sheet.passportSize;
      const presetCfg = getPresetConfig(nextPreset, passportSize);
      const nextCollage =
        rawCfg.collage && typeof rawCfg.collage === 'object'
          ? (rawCfg.collage as CollageOptions)
          : presetCfg.sheet.collage;
      const nextSheet: SheetConfig = {
        ...presetCfg.sheet,
        paper: order.paper || presetCfg.sheet.paper,
        copies: ([1, 2, 4, 6, 8, 9].includes(order.copies)
          ? order.copies
          : presetCfg.sheet.copies) as SheetConfig['copies'],
        passportSize,
        fitMode:
          rawCfg.fitMode === 'fit' || rawCfg.fitMode === 'fill'
            ? rawCfg.fitMode
            : presetCfg.sheet.fitMode,
        cutMarks:
          typeof rawCfg.cutMarks === 'boolean'
            ? rawCfg.cutMarks
            : presetCfg.sheet.cutMarks,
        borderless:
          typeof rawCfg.borderless === 'boolean'
            ? rawCfg.borderless
            : presetCfg.sheet.borderless,
        marginMm:
          typeof rawCfg.marginMm === 'number'
            ? rawCfg.marginMm
            : presetCfg.sheet.marginMm,
        collage: nextCollage,
      };
      for (const it of loaded.items) {
        if (it.processedProxyUrl) {
          autoProcessedIdsRef.current.add(it.itemId);
        }
      }
      const ttl = loaded.ttlSecondsRemaining ?? loaded.ttlSeconds ?? 1800;
      const firstItemId = loaded.items[0]?.itemId ?? null;
      const tabId = activeTabIdRef.current;

      setTabs((prev) =>
        prev.map((t) =>
          t.id === tabId
            ? {
                ...t,
                label: order.tokenLabel,
                job: loaded,
                ttlRemaining: ttl,
                activeItemId: firstItemId,
                baseMode: presetCfg.mode,
                preset: nextPreset,
                sheet: nextSheet,
                aiStatusText: `Order ${order.tokenLabel} loaded`,
                manualModeLocked: true,
              }
            : t
        )
      );
      setJob(loaded);
      setTtlRemaining(ttl);
      setActiveItemId(firstItemId);
      setBaseMode(presetCfg.mode);
      setPreset(nextPreset);
      setSheet(nextSheet);
      setAiStatusText(`Order ${order.tokenLabel} loaded`);
      manualModeLockedRef.current = true;
      setShowHandles(false);
      setHoldBefore(false);
      setSplitCompare(false);
      if (nextPreset === 'collage') {
        setCollageStudioOpen(true);
      } else {
        setCollageStudioOpen(false);
        setViewMode('sheet');
      }
      showToast(`Opened order ${order.tokenLabel} (${loaded.items.length} file(s))`);
    },
    [sheet.passportSize, showToast]
  );

  const handleMarkOrderPrinted = useCallback(
    async (order: PrintOrder) => {
      const updated = await updateShopOrderStatus(order.id, 'printed');
      setOrders((prev) => prev.map((o) => (o.id === order.id ? updated : o)));
      knownReadyOrderIdsRef.current.delete(order.id);
      showToast(`Marked order ${order.tokenLabel} as Printed`);
    },
    [showToast]
  );

  const handleWipeOrder = useCallback(
    async (order: PrintOrder) => {
      await wipeJob(order.jobId);
      const updated = await updateShopOrderStatus(order.id, 'wiped');
      setOrders((prev) => prev.map((o) => (o.id === order.id ? updated : o)));
      knownReadyOrderIdsRef.current.delete(order.id);
      if (jobRef.current?.jobId === order.jobId) {
        await initNewJob(activeTabIdRef.current);
      }
      showToast(`Wiped files for order ${order.tokenLabel}`);
    },
    [initNewJob, showToast]
  );

  // End & Wipe
  const handleEndAndWipe = useCallback(async () => {
    const currentJob = jobRef.current;
    const targetTabId = activeTabIdRef.current;
    setWiping(true);
    if (currentJob?.items) {
      for (const it of currentJob.items) {
        autoProcessedIdsRef.current.delete(it.itemId);
        autoAdaptedItemIdsRef.current.delete(it.itemId);
      }
    }
    // Clear active job state + tab reference first so SSE/polling stops before deleting on server
    setJob(null);
    setActiveItemId(null);
    setViewMode('edit');
    setTabs((prev) =>
      prev.map((t) => (t.id === targetTabId ? { ...t, job: null, activeItemId: null } : t))
    );
    try {
      if (currentJob?.jobId) {
        localItemOrderRef.current.delete(currentJob.jobId);
        await wipeJob(currentJob.jobId);
      }
      await initNewJob(targetTabId);
      showToast('Session wiped from cloud — fresh job ready.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to wipe job');
    } finally {
      setWiping(false);
    }
  }, [initNewJob, showToast]);

  // Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (shopModalOpen || qrModalOpen || (pinRequired && !pinUnlocked)) return;

      const target = e.target as HTMLElement | null;
      const isTextInput =
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          (target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'range'));
      const isInteractiveElement =
        target &&
        Boolean(target.closest('button, a, [role="button"], input, select, textarea'));

      // Global Ctrl shortcuts always active
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'w') {
        e.preventDefault();
        handleEndAndWipe();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleScanWia();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        fileInputRef.current?.click();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        if (!printing) handlePrintNow();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleExport('pdf');
        return;
      }

      if (isTextInput || e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.code === 'Space') {
        if (isInteractiveElement || collageStudioOpen) return;
        e.preventDefault();
        if (!e.repeat) setHoldBefore(true);
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'q') {
        e.preventDefault();
        setQrModalOpen((v) => !v);
      } else if (key === 'p' && !collageStudioOpen) {
        e.preventDefault();
        setViewMode((v) => (v === 'edit' ? 'sheet' : 'edit'));
      } else if (key === 'a' && !collageStudioOpen) {
        e.preventDefault();
        handleRunAutoProcess();
      } else if (key === 'c' && !collageStudioOpen) {
        e.preventDefault();
        setShowHandles((v) => !v);
      } else if (key === 'r' && !collageStudioOpen) {
        e.preventDefault();
        if (activeItem) {
          const delta = e.shiftKey ? 270 : 90;
          handleUpdateRecipe(
            { rotate90: (((activeItem.recipe.rotate90 + delta) % 360) as 0 | 90 | 180 | 270) },
            true
          );
        }
      } else if (key === '1') {
        setCollageStudioOpen(false);
        handleSelectPreset('doc-clean-a4');
      } else if (key === '2') {
        setCollageStudioOpen(false);
        handleSelectPreset('doc-color-a4');
      } else if (key === '3') {
        setCollageStudioOpen(false);
        handleSelectPreset('id-fb-a4');
      } else if (key === '4') {
        setCollageStudioOpen(false);
        handleSelectPreset('passport-8up-4x6');
      } else if (key === '5') {
        setCollageStudioOpen(false);
        handleSelectPreset('photo-4x6');
      } else if (key === '6') {
        setCollageStudioOpen(false);
        handleSelectPreset('aadhaar-pan-a4');
      } else if (key === '7') {
        setCollageStudioOpen(false);
        handleSelectPreset('passport-bg-4x6');
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setHoldBefore(false);
      }
    };

    const onWindowBlur = () => {
      setHoldBefore(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [
    activeItem,
    collageStudioOpen,
    handleEndAndWipe,
    handleExport,
    handlePrintNow,
    handleRunAutoProcess,
    handleScanWia,
    handleSelectPreset,
    handleUpdateRecipe,
    pinRequired,
    pinUnlocked,
    printing,
    qrModalOpen,
    shopModalOpen,
  ]);

  const handleSwapItems = useCallback((indexA: number, indexB: number) => {
    const currentJob = jobRef.current;
    if (!currentJob) return;
    if (
      indexA < 0 ||
      indexB < 0 ||
      indexA >= currentJob.items.length ||
      indexB >= currentJob.items.length ||
      indexA === indexB
    ) {
      return;
    }
    const next = [...currentJob.items];
    const temp = next[indexA];
    next[indexA] = next[indexB];
    next[indexB] = temp;
    const nextIds = next.map((it) => it.itemId);
    localItemOrderRef.current.set(currentJob.jobId, nextIds);
    setJob({ ...currentJob, items: next });
    reorderJobItems(currentJob.jobId, nextIds).catch(() => {
      // Keep local order in tab memory even if server persistence is temporarily offline
    });
  }, []);

  const activeIsLowDpi = useMemo(() => {
    if (!activeItem) return false;
    if (activeItem.dpiStatus) return activeItem.dpiStatus === 'low';
    return (
      estimateEffectiveDpi(
        activeItem.width,
        activeItem.height,
        sheet.paper,
        preset,
        sheet.passportSize
      ).status === 'low'
    );
  }, [activeItem, preset, sheet.paper, sheet.passportSize]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#F4F2EC] text-[#18181B] overflow-hidden">
      {/* Hidden File Picker */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,application/pdf"
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          if (files.length > 0) {
            handleFilesAdded(files);
            setHubTab('files');
          }
          e.target.value = '';
        }}
      />

      {/* Unified Slim Editorial Header */}
      <TopHeaderBar
        jobId={job?.jobId ?? ''}
        ttlSecondsRemaining={ttlRemaining}
        sheetsPrintedToday={shopStats.sheetsPrintedToday}
        tabs={tabs}
        activeTabId={activeTabId}
        onSelectTab={handleSelectTab}
        onNewTab={handleNewTab}
        onCloseTab={handleCloseTab}
        onOpenQrModal={() => setQrModalOpen(true)}
        onOpenShopDashboard={() => {
          refreshShopData();
          setShopModalOpen(true);
        }}
        onEndAndWipe={handleEndAndWipe}
        wiping={wiping}
      />

      {/* Dual-View Counter Dashboard */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Counter Hub: Live Queue | Files */}
        <CounterHubPane
          activeTab={hubTab}
          onChangeTab={(tab) => {
            setHubTab(tab);
            if (tab === 'queue') refreshOrders({ silent: true });
          }}
          orders={orders}
          ordersLoading={ordersLoading}
          currency={shopPricing.currency}
          onRefreshOrders={() => refreshOrders()}
          onOpenOrder={handleOpenOrder}
          onMarkOrderPrinted={handleMarkOrderPrinted}
          onWipeOrder={handleWipeOrder}
          items={job?.items ?? []}
          activeItemId={activeItem?.itemId ?? null}
          baseMode={baseMode}
          preset={preset}
          paper={sheet.paper}
          passportSize={sheet.passportSize}
          scanning={scanning}
          loadingSample={loadingSample}
          onSelectItem={(id) => {
            setActiveItemId(id);
            if (collageStudioOpen) setCollageStudioOpen(false);
          }}
          onAssignSlot={handleAssignSlot}
          onSplitItem={handleSplitItem}
          onRemoveItem={handleRemoveItem}
          onDropFiles={handleFilesAdded}
          onOpenFiles={() => fileInputRef.current?.click()}
          onPasteClipboard={handlePasteButton}
          onScanWia={handleScanWia}
          onOpenQrModal={() => setQrModalOpen(true)}
          onLoadSample={(sampleType) => {
            setHubTab('files');
            handleLoadSample(sampleType);
          }}
        />

        {/* Right Instant-Print Workspace */}
        <div className="flex-1 min-w-0 min-h-0 relative flex flex-col overflow-hidden">
          {/* Sleek Workspace Mode Strip */}
          <div className="h-11 shrink-0 bg-[#FAF9F6] border-b border-[#E5E1D8] px-3.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#EFECE5] border border-[#E5E1D8]">
              <button
                type="button"
                onClick={() => {
                  setCollageStudioOpen(false);
                  setViewMode('edit');
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all ${
                  !collageStudioOpen && viewMode === 'edit'
                    ? 'bg-[#FFFFFF] text-[#18181B] shadow-[0_1px_2px_rgba(24,24,27,0.08)]'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => {
                  setCollageStudioOpen(false);
                  setViewMode('sheet');
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all ${
                  !collageStudioOpen && viewMode === 'sheet'
                    ? 'bg-[#FFFFFF] text-[#18181B] shadow-[0_1px_2px_rgba(24,24,27,0.08)]'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                Sheet Preview
              </button>
              <button
                type="button"
                onClick={() => {
                  setCollageStudioOpen(true);
                  if (preset !== 'collage') {
                    handleSelectPreset('collage');
                  }
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all ${
                  collageStudioOpen
                    ? 'bg-[#18181B] text-white shadow-sm'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                <LayoutGrid className="w-3 h-3" />
                <span>Collage Studio</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="hidden lg:flex items-center gap-0.5 p-0.5 rounded-lg bg-[#EFECE5] border border-[#E5E1D8]">
                {(['doc', 'id', 'photo'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => handleChangeMode(m)}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase transition-colors ${
                      baseMode === m
                        ? 'bg-[#FFFFFF] text-[#18181B] shadow-[0_1px_2px_rgba(24,24,27,0.06)]'
                        : 'text-[#57534E] hover:text-[#18181B]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setAutoDetectMode((v) => !v)}
                className={`hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                  autoDetectMode
                    ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
                    : 'bg-[#FFFFFF] border-[#E5E1D8] text-[#57534E]'
                }`}
                title="Auto-detect document / ID / portrait mode"
              >
                <Sparkles className="w-3 h-3" />
                <span>Auto AI</span>
              </button>

              {!collageStudioOpen && (
                <button
                  type="button"
                  onClick={() => setSplitCompare((v) => !v)}
                  className={`hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                    splitCompare
                      ? 'bg-[#18181B] border-[#18181B] text-white'
                      : 'bg-[#FFFFFF] border-[#E5E1D8] text-[#57534E] hover:text-[#18181B]'
                  }`}
                  title="Before / After split compare"
                >
                  <Columns2 className="w-3 h-3" />
                  <span>Compare</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setControlsOpen((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E5E1D8] bg-[#FFFFFF] hover:bg-[#F4F2EC] text-[11px] font-semibold text-[#18181B] transition-colors"
                title={controlsOpen ? 'Hide Controls Drawer' : 'Show Controls Drawer'}
              >
                {controlsOpen ? (
                  <PanelRightClose className="w-3.5 h-3.5 text-[#57534E]" />
                ) : (
                  <PanelRightOpen className="w-3.5 h-3.5 text-[#57534E]" />
                )}
                <span>Controls</span>
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 flex overflow-hidden">
            {collageStudioOpen ? (
              <CollageStudioCanvas
                items={job?.items ?? []}
                paper={sheet.paper}
                collage={
                  sheet.collage ?? {
                    template: '4-grid',
                    orientation: 'portrait',
                    gapMm: 3,
                    bgColor: '#FFFFFF',
                    fitMode: 'fill',
                  }
                }
                cutMarks={sheet.cutMarks}
                estimatedPrice={`${shopPricing.currency}${estimateOrderPrice(
                  shopPricing,
                  'collage',
                  job?.items.length ?? 0,
                  sheet.copies
                )}`}
                onUpdateCollage={(patch) =>
                  setSheet((prev) => ({
                    ...prev,
                    collage: {
                      template: prev.collage?.template ?? '4-grid',
                      orientation: prev.collage?.orientation ?? 'portrait',
                      gapMm: prev.collage?.gapMm ?? 3,
                      bgColor: prev.collage?.bgColor ?? '#FFFFFF',
                      fitMode: prev.collage?.fitMode ?? 'fill',
                      ...patch,
                    },
                  }))
                }
                onChangePaper={(nextPaper) => setSheet((prev) => ({ ...prev, paper: nextPaper }))}
                onToggleCutMarks={() => setSheet((prev) => ({ ...prev, cutMarks: !prev.cutMarks }))}
                onSwapItems={handleSwapItems}
                onRemoveItem={handleRemoveItem}
                onAddFiles={() => fileInputRef.current?.click()}
                onPrintCollage={handlePrintNow}
              />
            ) : (
              <CenterLiveCanvas
                item={activeItem}
                baseMode={baseMode}
                preset={preset}
                sheet={sheet}
                viewMode={viewMode}
                splitCompare={splitCompare}
                holdBefore={holdBefore}
                showHandles={showHandles}
                sheetPreviewUrl={sheetPreviewUrl}
                sheetPreviewLoading={sheetPreviewLoading}
                sheetPreviewError={sheetPreviewError}
                aiStatusText={aiStatusText}
                onToggleHandles={() => setShowHandles((v) => !v)}
                onExitSplitCompare={() => setSplitCompare(false)}
                onRefreshSheetPreview={fetchSheetPreview}
                onRunAutoProcess={handleRunAutoProcess}
                onApplyGeometry={handleApplyGeometry}
                onSplitItem={handleSplitItem}
                onUpdateRecipe={handleUpdateRecipe}
              />
            )}

            {/* Collapsible Right Studio Controls Drawer */}
            {controlsOpen && (
              <RightInspector
                preset={preset}
                recipe={activeRecipe}
                sheet={sheet}
                hasItem={Boolean(activeItem)}
                itemCount={job?.items.length ?? 0}
                isLowDpi={activeIsLowDpi}
                portalExporting={portalExporting}
                onSelectPreset={(nextPreset) => {
                  handleSelectPreset(nextPreset);
                  if (nextPreset === 'collage') {
                    setCollageStudioOpen(true);
                  } else {
                    setCollageStudioOpen(false);
                  }
                }}
                onChangePassportSize={handleChangePassportSize}
                onToggleAadhaarCutout={handleToggleAadhaarCutout}
                onPortalExport={handlePortalExport}
                onUpdateRecipe={handleUpdateRecipe}
                onResetAdjustments={handleResetAdjustments}
                onApplyManualProcess={handleApplyManualProcess}
                onUpdateSheet={(patch) => setSheet((prev) => ({ ...prev, ...patch }))}
                onSwapFrontBack={handleSwapFrontBack}
              />
            )}
          </div>

          {/* Floating Command Dock */}
          <BottomPrintBar
            sheet={sheet}
            preset={preset}
            hasItems={(job?.items.length ?? 0) > 0}
            hasJob={Boolean(job?.jobId)}
            itemCount={job?.items.length ?? 0}
            profiles={printerProfiles}
            activeProfileId={activeProfileId}
            silentPrint={silentPrint}
            printing={printing}
            printingReceipt={printingReceipt}
            receiptWidthMm={receiptWidthMm}
            exporting={exporting}
            onToggleSilentPrint={setSilentPrint}
            onSelectProfile={handleSelectProfile}
            onExportJpg={() => handleExport('jpeg')}
            onExportPdf={() => handleExport('pdf')}
            onExportBatchPdf={() => handleExport('batch-pdf')}
            onPrintReceipt={handlePrintReceipt}
            onPrintNow={handlePrintNow}
          />
        </div>
      </div>

      {/* QR Upload Modal */}
      {qrModalOpen && job && (
        <QrUploadModal job={job} onClose={() => setQrModalOpen(false)} />
      )}

      {/* Shop Counter Dashboard & Printer Profiles Modal */}
      {shopModalOpen && (
        <ShopDashboardModal
          stats={shopStats}
          pricing={shopPricing}
          settings={shopSettings}
          pinRequired={pinRequired}
          pinSource={pinSource}
          profiles={printerProfiles}
          activeProfileId={activeProfileId}
          receiptWidthMm={receiptWidthMm}
          onChangeReceiptWidth={setReceiptWidthMm}
          onSelectProfile={handleSelectProfile}
          onSaveProfile={handleSaveProfile}
          onDeleteProfile={handleDeleteProfile}
          onSavePricing={handleSavePricing}
          onSaveSettings={handleSaveSettings}
          onSaveCounterPin={handleSaveCounterPin}
          onLockCounter={handleLockCounter}
          onRefreshStats={refreshShopData}
          onClose={() => setShopModalOpen(false)}
        />
      )}

      {/* Optional SHOP_PIN Counter Unlock Gate */}
      {pinRequired && !pinUnlocked && (
        <div
          className="fixed inset-0 z-50 bg-[#F4F2EC]/95 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pin-gate-title"
        >
          <form
            onSubmit={handleUnlockPin}
            className="bg-[#FFFFFF] border border-[#E5E1D8] rounded-2xl shadow-xl max-w-sm w-full p-6 space-y-4"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#18181B] text-[#FAF9F6] flex items-center justify-center">
                <Lock className="w-4 h-4" />
              </div>
              <div>
                <h3 id="pin-gate-title" className="font-editorial text-base font-bold text-[#18181B]">
                  Counter Locked
                </h3>
                <p className="text-xs text-[#78716C]">
                  Enter operator PIN to access customer jobs
                </p>
              </div>
            </div>

            <div>
              <input
                type="password"
                autoFocus
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="Enter Counter PIN"
                className="w-full rounded-xl border border-[#E5E1D8] bg-[#FAF9F6] px-3 py-2.5 text-sm font-mono text-[#18181B] focus:outline-none focus:border-[#18181B]"
              />
              {pinError && (
                <p className="text-xs font-medium text-[#B91C1C] mt-1.5">{pinError}</p>
              )}
            </div>

            <button
              type="submit"
              disabled={pinChecking}
              className="w-full py-2.5 rounded-xl bg-[#18181B] hover:bg-[#059669] text-white text-xs font-bold shadow-sm transition-colors disabled:opacity-50"
            >
              {pinChecking ? 'Verifying...' : 'Unlock Counter'}
            </button>
          </form>
        </div>
      )}

      {/* Editorial Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#18181B] text-[#FAF9F6] shadow-lg text-xs font-semibold"
        >
          {toast}
        </div>
      )}
    </div>
  );
};

export default App;
