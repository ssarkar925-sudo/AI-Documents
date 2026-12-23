import {
  CollageOptions,
  HealthStatus,
  JobInfo,
  JobItem,
  PaperSize,
  PassportSize,
  PipelineRecipe,
  PortalExportResult,
  PresetId,
  PrinterProfile,
  PrintOrder,
  ProcessResponse,
  PublicShopInfo,
  RenderSheetPayload,
  SampleType,
  ShopPricing,
  ShopSettings,
  ShopStats,
  SlotType,
} from './types';
import { createDefaultRecipe } from './presets';

const PIN_STORAGE_KEY = 'docprint_shop_pin';
let activeSessionToken = '';
const activeJobTokens = new Map<string, string>();

const API_BASE = (
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL || ''
)
  .trim()
  .replace(/\/+$/, '');

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return API_BASE ? `${API_BASE}${normalized}` : normalized;
}

function apiMediaUrl(path: string, jobId?: string): string {
  const resolved = apiUrl(path);
  const jobToken = jobId ? activeJobTokens.get(jobId) : '';
  if (jobToken && !/[?&]token=/.test(resolved)) {
    return `${resolved}${resolved.includes('?') ? '&' : '?'}token=${encodeURIComponent(jobToken)}`;
  }
  return resolved;
}

export function registerJobToken(jobId: string, jobToken?: string): void {
  if (!jobId) return;
  if (jobToken) {
    activeJobTokens.set(jobId, jobToken);
  }
}

export function clearAuthSession(): void {
  activeSessionToken = '';
  setApiShopPin('');
}

export function getApiShopPin(): string {
  try {
    return typeof sessionStorage !== 'undefined'
      ? sessionStorage.getItem(PIN_STORAGE_KEY) || ''
      : '';
  } catch {
    return '';
  }
}

export function setApiShopPin(pin: string): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (pin) {
      sessionStorage.setItem(PIN_STORAGE_KEY, pin);
    } else {
      sessionStorage.removeItem(PIN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restriction
  }
}

function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const target = typeof input === 'string' ? apiUrl(input) : input;
  const pin = getApiShopPin();
  const headers = new Headers(init.headers ?? {});
  if (activeSessionToken && !headers.has('x-shop-session')) {
    headers.set('x-shop-session', activeSessionToken);
  }
  if (pin && !headers.has('x-shop-pin')) {
    headers.set('x-shop-pin', pin);
  }
  return fetch(target, { ...init, headers, credentials: 'include' });
}

function jobAuthFetch(
  path: string,
  init: RequestInit = {},
  token?: string
): Promise<Response> {
  if (!token) {
    return apiFetch(path, init);
  }
  const sep = path.includes('?') ? '&' : '?';
  const withToken = /[?&]token=/.test(path)
    ? path
    : `${path}${sep}token=${encodeURIComponent(token)}`;
  const headers = new Headers(init.headers ?? {});
  headers.set('x-job-token', token);
  return fetch(apiUrl(withToken), { ...init, headers, credentials: 'include' });
}

export function normalizeItem(jobId: string, raw: Record<string, unknown>): JobItem {
  const itemId = String(raw.itemId ?? raw.id ?? '');
  const filename = String(raw.filename ?? raw.originalName ?? 'file');
  const width = Number(raw.width ?? 0);
  const height = Number(raw.height ?? 0);
  const slot = raw.slot === 'front' || raw.slot === 'back' ? raw.slot : undefined;
  const proxyUrl = apiMediaUrl(
    String(
      raw.proxyUrl ?? `/api/jobs/${encodeURIComponent(jobId)}/items/${encodeURIComponent(itemId)}/proxy`
    ),
    jobId
  );
  const processedProxyUrl = raw.processedProxyUrl
    ? apiMediaUrl(String(raw.processedProxyUrl), jobId)
    : undefined;
  const rawNotes = raw.aiNotes;
  const aiNotes = Array.isArray(rawNotes)
    ? rawNotes.map(String)
    : typeof rawNotes === 'string' && rawNotes.trim()
      ? [rawNotes]
      : undefined;

  const recipe =
    raw.recipe && typeof raw.recipe === 'object'
      ? (raw.recipe as PipelineRecipe)
      : raw.lastRecipe && typeof raw.lastRecipe === 'object'
        ? (raw.lastRecipe as PipelineRecipe)
        : createDefaultRecipe('doc');

  return {
    itemId,
    filename,
    mimeType: raw.mimeType ? String(raw.mimeType) : undefined,
    width,
    height,
    slot,
    proxyUrl,
    processedProxyUrl,
    detectedQuad: Array.isArray(raw.detectedQuad)
      ? (raw.detectedQuad as JobItem['detectedQuad'])
      : undefined,
    detectedType:
      raw.detectedType === 'doc' || raw.detectedType === 'id' || raw.detectedType === 'photo'
        ? raw.detectedType
        : undefined,
    detectedRotate90:
      raw.detectedRotate90 === 0 ||
      raw.detectedRotate90 === 90 ||
      raw.detectedRotate90 === 180 ||
      raw.detectedRotate90 === 270
        ? raw.detectedRotate90
        : undefined,
    effectiveDpi: typeof raw.effectiveDpi === 'number' ? raw.effectiveDpi : undefined,
    dpiStatus:
      raw.dpiStatus === 'ok' || raw.dpiStatus === 'warn' || raw.dpiStatus === 'low'
        ? raw.dpiStatus
        : undefined,
    aiNotes,
    cloudState: processedProxyUrl ? 'ready' : 'ready',
    recipe,
  };
}

export async function fetchHealth(): Promise<HealthStatus> {
  const res = await fetch(apiUrl('/api/health'), { credentials: 'include' });
  if (!res.ok) {
    throw new Error(`Health check failed (${res.status})`);
  }
  return res.json();
}

export async function checkAuthSession(): Promise<{
  authenticated: boolean;
  pinRequired: boolean;
  pinSource: 'env' | 'ui' | 'none';
}> {
  const res = await apiFetch('/api/auth/session');
  if (!res.ok) {
    return { authenticated: false, pinRequired: true, pinSource: 'none' };
  }
  const data = await res.json().catch(() => ({}));
  return {
    authenticated: Boolean(data.authenticated),
    pinRequired: Boolean(data.pinRequired),
    pinSource:
      data.pinSource === 'env' || data.pinSource === 'ui' ? data.pinSource : 'none',
  };
}

export async function logoutShopSession(): Promise<void> {
  try {
    await fetch(apiUrl('/api/auth/logout'), {
      method: 'POST',
      credentials: 'include',
    });
  } catch {
    // Still clear client state even if network is offline
  } finally {
    clearAuthSession();
  }
}

export async function verifyShopPin(pin: string): Promise<boolean> {
  const res = await fetch(apiUrl('/api/auth/verify-pin'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'x-shop-pin': pin },
    body: JSON.stringify({ pin }),
  });
  if (res.status === 429) {
    const data = await res.json().catch(() => ({}));
    throw new Error(String(data.error || 'Too many failed PIN attempts. Wait 5 minutes.'));
  }
  if (!res.ok) return false;
  const data = await res.json().catch(() => ({}));
  if (typeof data.sessionToken === 'string' && data.sessionToken) {
    activeSessionToken = data.sessionToken;
  }
  return true;
}

export async function createJob(): Promise<JobInfo> {
  const res = await apiFetch('/api/jobs', { method: 'POST' });
  if (!res.ok) {
    throw new Error(`Failed to create job (${res.status})`);
  }
  const data = await res.json();
  const jobId = String(data.jobId);
  const jobToken = typeof data.jobToken === 'string' ? data.jobToken : undefined;
  if (jobToken) {
    activeJobTokens.set(jobId, jobToken);
  }
  return {
    jobId,
    jobToken,
    createdAt: String(data.createdAt ?? new Date().toISOString()),
    expiresAt: String(data.expiresAt ?? new Date(Date.now() + 30 * 60_000).toISOString()),
    ttlSeconds: Number(data.ttlSeconds ?? 1800),
    ttlSecondsRemaining:
      typeof data.ttlSecondsRemaining === 'number'
        ? data.ttlSecondsRemaining
        : Number(data.ttlSeconds ?? 1800),
    qrUploadUrl: String(data.qrUploadUrl ?? `/mobile-upload/${data.jobId}`),
    qrDataUrl: String(data.qrDataUrl ?? ''),
    items: Array.isArray(data.items)
      ? data.items.map((it: Record<string, unknown>) => normalizeItem(String(data.jobId), it))
      : [],
  };
}

export async function getJob(jobId: string, token?: string): Promise<JobInfo> {
  if (token) {
    registerJobToken(jobId, token);
  }
  const res = await jobAuthFetch(`/api/jobs/${encodeURIComponent(jobId)}`, {}, token);
  if (!res.ok) {
    throw new Error(`Failed to load job (${res.status})`);
  }
  const data = await res.json();
  const resolvedId = String(data.jobId ?? jobId);
  const jobToken = typeof data.jobToken === 'string' ? data.jobToken : token;
  if (jobToken) {
    registerJobToken(resolvedId, jobToken);
  }
  return {
    jobId: resolvedId,
    jobToken,
    createdAt: String(data.createdAt ?? new Date().toISOString()),
    expiresAt: String(data.expiresAt ?? new Date(Date.now() + 30 * 60_000).toISOString()),
    ttlSeconds: Number(data.ttlSeconds ?? 1800),
    ttlSecondsRemaining:
      typeof data.ttlSecondsRemaining === 'number' ? data.ttlSecondsRemaining : undefined,
    qrUploadUrl: String(data.qrUploadUrl ?? `/mobile-upload/${jobId}`),
    qrDataUrl: String(data.qrDataUrl ?? ''),
    items: Array.isArray(data.items)
      ? data.items.map((it: Record<string, unknown>) => normalizeItem(jobId, it))
      : [],
  };
}

export async function wipeJob(jobId: string): Promise<void> {
  const res = await apiFetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Failed to wipe job (${res.status})`);
  }
}

const MAX_UPLOAD_BYTES = 3.5 * 1024 * 1024;
const SERVERLESS_LIMIT_BYTES = 4.5 * 1024 * 1024;

function isHeicFile(file: File): boolean {
  const type = (file.type || '').toLowerCase();
  return (
    type === 'image/heic' ||
    type === 'image/heif' ||
    /\.(heic|heif)$/i.test(file.name)
  );
}

function isPdfFile(file: File): boolean {
  return (
    (file.type || '').toLowerCase() === 'application/pdf' ||
    /\.pdf$/i.test(file.name)
  );
}

async function encodeBitmapToJpeg(
  bitmap: ImageBitmap,
  maxDim: number,
  quality: number
): Promise<Blob | null> {
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  return new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', quality)
  );
}

async function shrinkOversizedImageForUpload(file: File): Promise<File> {
  if (isPdfFile(file) && file.size > SERVERLESS_LIMIT_BYTES) {
    throw new Error(
      `"${file.name}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB — exceeds the 4.5 MB PDF upload limit. Please compress the PDF or split pages.`
    );
  }

  const isImage =
    file.type.startsWith('image/') ||
    /\.(jpe?g|png|webp|bmp|gif|avif|heic|heif)$/i.test(file.name);

  if (file.size <= MAX_UPLOAD_BYTES && !isHeicFile(file)) {
    return file;
  }

  if (
    !isImage ||
    typeof document === 'undefined' ||
    typeof createImageBitmap === 'undefined'
  ) {
    if (isHeicFile(file)) {
      throw new Error(
        `"${file.name}" is a HEIC/HEIF photo. This browser cannot convert HEIC — please save or share it as JPEG.`
      );
    }
    return file;
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    if (isHeicFile(file)) {
      throw new Error(
        `"${file.name}" (HEIC/HEIF) is not supported by this browser. Please switch your camera format to JPEG or export as JPG.`
      );
    }
    if (file.size > SERVERLESS_LIMIT_BYTES) {
      throw new Error(
        `"${file.name}" (${(file.size / (1024 * 1024)).toFixed(1)} MB) could not be resized in this browser. Please upload a JPEG under 4.5 MB.`
      );
    }
    return file;
  }

  const attempts: Array<{ maxDim: number; quality: number }> = [
    { maxDim: 3200, quality: 0.88 },
    { maxDim: 2600, quality: 0.78 },
    { maxDim: 2100, quality: 0.78 },
    { maxDim: 1600, quality: 0.65 },
  ];

  let bestBlob: Blob | null = null;
  try {
    for (const attempt of attempts) {
      const blob = await encodeBitmapToJpeg(bitmap, attempt.maxDim, attempt.quality);
      if (!blob) continue;
      if (!bestBlob || blob.size < bestBlob.size) {
        bestBlob = blob;
      }
      if (blob.size < MAX_UPLOAD_BYTES) {
        break;
      }
    }
  } finally {
    bitmap.close();
  }

  if (!bestBlob) {
    if (isHeicFile(file)) {
      throw new Error(
        `"${file.name}" (HEIC/HEIF) could not be converted. Please upload a JPEG.`
      );
    }
    return file;
  }

  if (bestBlob.size >= SERVERLESS_LIMIT_BYTES) {
    throw new Error(
      `"${file.name}" is still too large (${(bestBlob.size / (1024 * 1024)).toFixed(1)} MB) after compression. Try a smaller photo.`
    );
  }

  if (bestBlob.size >= file.size && !isHeicFile(file)) {
    return file;
  }

  const baseName = file.name.replace(/\.[^.]+$/, '') || 'upload';
  return new File([bestBlob], `${baseName}.jpg`, { type: 'image/jpeg' });
}

function parseUploadedItems(jobId: string, data: Record<string, unknown>): JobItem[] {
  const rawItems: Record<string, unknown>[] = Array.isArray(data.items)
    ? data.items
    : Array.isArray(data.uploaded)
      ? data.uploaded
      : data.item
        ? [data.item as Record<string, unknown>]
        : [];
  return rawItems.map((it) => normalizeItem(jobId, it));
}

export async function uploadFiles(
  jobId: string,
  files: File[],
  options?: { slot?: SlotType; token?: string }
): Promise<JobItem[]> {
  const collected: JobItem[] = [];
  const qs = new URLSearchParams();
  if (options?.token) qs.set('token', options.token);
  if (options?.slot) qs.set('slot', options.slot);
  const query = qs.toString() ? `?${qs.toString()}` : '';
  const targetUrl = `/api/jobs/${encodeURIComponent(jobId)}/upload${query}`;

  // Upload sequentially (1 file per POST) to stay safely under Vercel's 4.5 MB body limit
  for (const rawFile of files) {
    const prepared = await shrinkOversizedImageForUpload(rawFile);
    const form = new FormData();
    form.append('files', prepared);
    if (options?.slot) {
      form.append('slot', options.slot);
    }

    const headers = new Headers();
    if (options?.token) {
      headers.set('x-job-token', options.token);
    }
    const res = options?.token
      ? await fetch(apiUrl(targetUrl), {
          method: 'POST',
          headers,
          body: form,
          credentials: 'include',
        })
      : await apiFetch(targetUrl, { method: 'POST', body: form });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        res.status === 413
          ? `"${rawFile.name}" exceeds the 4.5 MB upload limit; try a smaller JPEG or compressed PDF.`
          : errText || `Upload failed for "${rawFile.name}" (${res.status})`,
      );
    }
    const data = (await res.json()) as Record<string, unknown>;
    collected.push(...parseUploadedItems(jobId, data));
  }

  return collected;
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to encode clipboard image'));
    reader.readAsDataURL(blob);
  });
}

async function shrinkDataUrlIfNeeded(dataUrl: string, filename: string): Promise<{ dataUrl: string; filename: string }> {
  if (
    dataUrl.length <= 2.8 * 1024 * 1024 ||
    typeof document === 'undefined' ||
    typeof createImageBitmap === 'undefined'
  ) {
    return { dataUrl, filename };
  }
  const resp = await fetch(dataUrl);
  const blob = await resp.blob();
  const tempFile = new File([blob], filename || 'clipboard.png', {
    type: blob.type || 'image/png',
  });
  const resized = await shrinkOversizedImageForUpload(tempFile);
  const nextUrl = await blobToDataUrl(resized);
  return { dataUrl: nextUrl, filename: resized.name };
}

export async function uploadDataUrl(
  jobId: string,
  dataUrl: string,
  filename: string,
  options?: { slot?: SlotType; token?: string }
): Promise<JobItem[]> {
  const prepared = await shrinkDataUrlIfNeeded(dataUrl, filename);
  const qs = options?.token ? `?token=${encodeURIComponent(options.token)}` : '';
  const targetUrl = `/api/jobs/${encodeURIComponent(jobId)}/upload${qs}`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options?.token) headers['x-job-token'] = options.token;

  const res = options?.token
    ? await fetch(apiUrl(targetUrl), {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          dataUrl: prepared.dataUrl,
          filename: prepared.filename,
          slot: options?.slot,
        }),
      })
    : await apiFetch(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          dataUrl: prepared.dataUrl,
          filename: prepared.filename,
          slot: options?.slot,
        }),
      });
  if (!res.ok) {
    throw new Error(
      res.status === 413
        ? 'Clipboard image exceeds the 4.5 MB upload limit. Try saving as JPEG first.'
        : `Clipboard upload failed (${res.status})`
    );
  }
  const data = (await res.json()) as Record<string, unknown>;
  return parseUploadedItems(jobId, data);
}

export async function processJobItems(
  jobId: string,
  itemIds: string[],
  preset: PresetId,
  recipe: PipelineRecipe,
  passportSize?: '35x45mm' | '2x2in',
  signal?: AbortSignal,
  token?: string
): Promise<ProcessResponse> {
  const res = await jobAuthFetch(
    `/api/jobs/${encodeURIComponent(jobId)}/process`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemIds, preset, recipe, passportSize }),
      signal,
    },
    token
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Cloud AI processing failed (${res.status})`);
  }
  return res.json();
}

export async function reorderJobItems(
  jobId: string,
  itemIds: string[],
  token?: string
): Promise<void> {
  const res = await jobAuthFetch(
    `/api/jobs/${encodeURIComponent(jobId)}/order`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemIds }),
    },
    token
  );
  if (!res.ok) {
    throw new Error(`Failed to save item order (${res.status})`);
  }
}

export async function updateItemSlot(
  jobId: string,
  itemId: string,
  slot: SlotType | null,
  token?: string
): Promise<void> {
  const res = await jobAuthFetch(
    `/api/jobs/${encodeURIComponent(jobId)}/items/${encodeURIComponent(itemId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot }),
    },
    token
  );
  if (!res.ok) {
    throw new Error(`Failed to update item slot (${res.status})`);
  }
}

export async function removeJobItem(
  jobId: string,
  itemId: string,
  token?: string
): Promise<void> {
  const res = await jobAuthFetch(
    `/api/jobs/${encodeURIComponent(jobId)}/items/${encodeURIComponent(itemId)}`,
    { method: 'DELETE' },
    token
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(`Failed to remove item (${res.status})`);
  }
}

export async function renderSheetBlob(
  jobId: string,
  payload: RenderSheetPayload,
  signal?: AbortSignal,
  token?: string
): Promise<Blob> {
  const res = await jobAuthFetch(
    `/api/jobs/${encodeURIComponent(jobId)}/render-sheet`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    },
    token
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Sheet render failed (${res.status})`);
  }
  return res.blob();
}

export async function portalExportItem(
  jobId: string,
  itemId: string,
  opts: {
    targetMaxKb?: number;
    targetWidthPx?: number;
    targetHeightPx?: number;
    isSignature?: boolean;
  },
  token?: string
): Promise<PortalExportResult> {
  const res = await jobAuthFetch(
    `/api/jobs/${encodeURIComponent(jobId)}/items/${encodeURIComponent(itemId)}/portal-export`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(opts),
    },
    token
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Portal export failed (${res.status})`);
  }
  const blob = await res.blob();
  const sizeBytes = Number(res.headers.get('X-Final-Size-Bytes') ?? blob.size);
  const width = Number(res.headers.get('X-Final-Width') ?? 0);
  const height = Number(res.headers.get('X-Final-Height') ?? 0);
  return { blob, sizeBytes, width, height };
}

export async function fetchUpiQr(
  amount: number,
  note: string
): Promise<{ upiUri: string; upiId: string; qrDataUrl: string } | null> {
  const qs = new URLSearchParams({ am: String(amount), tn: note });
  const res = await fetch(apiUrl(`/api/public/upi-qr?${qs.toString()}`));
  if (!res.ok) return null;
  return res.json();
}

export function subscribeJobEvents(
  jobId: string,
  onUploadEvent: () => void,
  token?: string
): () => void {
  if (typeof EventSource === 'undefined') {
    return () => {};
  }
  const jobToken = token || activeJobTokens.get(jobId);
  const qs = jobToken ? `?token=${encodeURIComponent(jobToken)}` : '';
  const es = new EventSource(apiUrl(`/api/jobs/${encodeURIComponent(jobId)}/events${qs}`), {
    withCredentials: true,
  });
  const handler = () => {
    onUploadEvent();
  };
  es.addEventListener('item-added', handler);
  es.addEventListener('item-updated', handler);
  es.addEventListener('item-removed', handler);
  es.addEventListener('job-wiped', handler);
  es.addEventListener('upload', handler);
  es.addEventListener('items', handler);
  es.addEventListener('update', handler);
  es.onmessage = (evt) => {
    try {
      const parsed = JSON.parse(evt.data);
      if (parsed && (parsed.type === 'upload' || parsed.items || parsed.itemId)) {
        onUploadEvent();
      }
    } catch {
      // Ignore heartbeat / ping comments
    }
  };
  return () => {
    es.close();
  };
}

export async function splitJobItem(
  jobId: string,
  itemId: string,
  direction: 'auto' | 'horizontal' | 'vertical' = 'auto'
): Promise<{ items: JobItem[]; allItems: JobItem[] }> {
  const res = await apiFetch(
    `/api/jobs/${encodeURIComponent(jobId)}/items/${encodeURIComponent(itemId)}/split`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ direction }),
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Split 2-in-1 failed (${res.status})`);
  }
  const data = await res.json();
  const splitItems = Array.isArray(data.items)
    ? data.items.map((it: Record<string, unknown>) => normalizeItem(jobId, it))
    : [];
  const allItems = Array.isArray(data.allItems)
    ? data.allItems.map((it: Record<string, unknown>) => normalizeItem(jobId, it))
    : [];
  return { items: splitItems, allItems };
}

export async function fetchShopProfiles(): Promise<PrinterProfile[]> {
  const res = await apiFetch('/api/shop/profiles');
  if (!res.ok) {
    throw new Error(`Failed to fetch printer profiles (${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data) ? data : Array.isArray(data.profiles) ? data.profiles : [];
}

export async function saveShopProfile(
  profile: Omit<PrinterProfile, 'id'> & { id?: string }
): Promise<PrinterProfile[]> {
  const res = await apiFetch('/api/shop/profiles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Failed to save profile (${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data.profiles) ? data.profiles : [];
}

export async function deleteShopProfile(id: string): Promise<PrinterProfile[]> {
  const res = await apiFetch(`/api/shop/profiles/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(`Failed to delete profile (${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data.profiles) ? data.profiles : [];
}

export async function fetchShopStats(): Promise<ShopStats> {
  const res = await apiFetch('/api/shop/stats');
  if (!res.ok) {
    throw new Error(`Failed to fetch shop stats (${res.status})`);
  }
  const data = await res.json();
  return {
    date: data.date ? String(data.date) : undefined,
    sheetsPrintedToday: Number(data.sheetsPrintedToday ?? 0),
    jobsCompletedToday: Number(data.jobsCompletedToday ?? 0),
    revenueToday: typeof data.revenueToday === 'number' ? data.revenueToday : 0,
    persistence: data.persistence === 'supabase' ? 'supabase' : 'local-json',
    supabaseConnected: Boolean(data.supabaseConnected),
  };
}

export async function fetchShopPricing(): Promise<ShopPricing> {
  const res = await apiFetch('/api/shop/pricing');
  if (!res.ok) {
    throw new Error(`Failed to fetch shop pricing (${res.status})`);
  }
  const data = await res.json();
  return data.pricing ?? data;
}

export async function updateShopPricing(pricing: ShopPricing): Promise<ShopPricing> {
  const res = await apiFetch('/api/shop/pricing', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(pricing),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Failed to save pricing (${res.status})`);
  }
  const data = await res.json();
  return data.pricing ?? data;
}

export function getReceiptPdfUrl(
  jobId: string,
  opts: { widthMm: 58 | 80; preset: PresetId; copies?: number }
): string {
  const qs = new URLSearchParams({
    widthMm: String(opts.widthMm),
    preset: opts.preset,
    copies: String(opts.copies ?? 1),
  });
  return apiMediaUrl(
    `/api/jobs/${encodeURIComponent(jobId)}/receipt.pdf?${qs.toString()}`,
    jobId
  );
}

export async function fetchReceiptBlob(
  jobId: string,
  opts: { widthMm: 58 | 80; preset: PresetId; copies?: number }
): Promise<Blob> {
  const url = getReceiptPdfUrl(jobId, opts);
  const res = await apiFetch(url);
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Failed to generate receipt (${res.status})`);
  }
  return res.blob();
}

export async function printSilent(
  jobId: string,
  sheetPayload: RenderSheetPayload,
  printerName?: string
): Promise<{ printed: boolean; reason?: string }> {
  const res = await apiFetch('/api/shop/print-silent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jobId, sheetPayload, printerName }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      printed: false,
      reason: String(data.reason || data.error || `Silent print unavailable (${res.status})`),
    };
  }
  return { printed: true };
}

export async function scanWithWia(
  jobId: string,
  slot?: SlotType
): Promise<{ available: boolean; reason?: string; items: JobItem[] }> {
  const res = await apiFetch('/api/shop/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jobId, slot }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      available: false,
      reason: String(data.reason || data.error || `No WIA scanner detected (${res.status})`),
      items: [],
    };
  }
  const rawItems: Record<string, unknown>[] = Array.isArray(data.items)
    ? data.items
    : data.item
      ? [data.item]
      : [];
  return {
    available: data.available !== false,
    reason: data.reason ? String(data.reason) : undefined,
    items: rawItems.map((it) => normalizeItem(jobId, it)),
  };
}

export async function loadSampleFiles(
  jobId: string,
  sampleType: SampleType
): Promise<JobItem[]> {
  const res = await apiFetch(`/api/jobs/${encodeURIComponent(jobId)}/sample`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sampleType }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Sample load failed (${res.status})`);
  }
  const data = await res.json();
  const rawItems: Record<string, unknown>[] = Array.isArray(data.uploaded)
    ? data.uploaded
    : Array.isArray(data.items)
      ? data.items
      : [];
  return rawItems.map((it) => normalizeItem(jobId, it));
}

export async function fetchShopSettings(): Promise<ShopSettings> {
  const res = await apiFetch('/api/shop/settings');
  if (!res.ok) {
    throw new Error(`Failed to fetch shop settings (${res.status})`);
  }
  const data = await res.json();
  return data.settings ?? data;
}

export async function updateShopSettings(
  patch: Partial<Omit<ShopSettings, 'pinSource'>>
): Promise<ShopSettings> {
  const res = await apiFetch('/api/shop/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Failed to save settings (${res.status})`);
  }
  const data = await res.json();
  return data.settings ?? data;
}

export async function updateCounterPin(
  pin: string | null
): Promise<{ pinRequired: boolean; pinSource: 'env' | 'ui' | 'none' }> {
  const res = await apiFetch('/api/shop/pin', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(String(data.error || `Failed to update PIN (${res.status})`));
  }
  return {
    pinRequired: Boolean(data.pinRequired),
    pinSource: data.pinSource === 'env' || data.pinSource === 'ui' ? data.pinSource : 'none',
  };
}

export interface SubmitCustomerOrderPayload {
  preset: PresetId;
  paper: PaperSize;
  copies: number;
  passportSize?: PassportSize;
  fitMode?: 'fit' | 'fill';
  cutMarks?: boolean;
  borderless?: boolean;
  marginMm?: number;
  collage?: CollageOptions;
  itemIds?: string[];
  customerName?: string;
  note?: string;
}

export async function fetchPublicShopInfo(): Promise<PublicShopInfo> {
  const res = await fetch(apiUrl('/api/public/shop-info'));
  if (!res.ok) {
    throw new Error(`Failed to load shop info (${res.status})`);
  }
  return res.json();
}

export async function startPublicOrder(): Promise<{
  jobId: string;
  jobToken: string;
  expiresAt: string;
  ttlSeconds: number;
  shopName: string;
  pricing: ShopPricing;
}> {
  const res = await fetch(apiUrl('/api/public/orders/start'), {
    method: 'POST',
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(String(data.error || `Failed to start order (${res.status})`));
  }
  const data = await res.json();
  if (data.jobId && data.jobToken) {
    registerJobToken(String(data.jobId), String(data.jobToken));
  }
  return {
    jobId: String(data.jobId),
    jobToken: String(data.jobToken ?? ''),
    expiresAt: String(data.expiresAt ?? new Date(Date.now() + 30 * 60_000).toISOString()),
    ttlSeconds: Number(data.ttlSeconds ?? 1800),
    shopName: String(data.shopName ?? 'DocPrint Studio'),
    pricing: data.pricing,
  };
}

export async function submitCustomerOrder(
  jobId: string,
  payload: SubmitCustomerOrderPayload,
  token?: string
): Promise<PrintOrder> {
  const res = await jobAuthFetch(
    `/api/jobs/${encodeURIComponent(jobId)}/submit`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    token
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(String(data.error || `Failed to submit order (${res.status})`));
  }
  return data.order ?? data;
}

export async function fetchShopOrders(): Promise<PrintOrder[]> {
  const res = await apiFetch('/api/shop/orders');
  if (!res.ok) {
    throw new Error(`Failed to fetch orders (${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data.orders) ? data.orders : Array.isArray(data) ? data : [];
}

export async function updateShopOrderStatus(
  orderId: string,
  status: PrintOrder['status']
): Promise<PrintOrder> {
  const res = await apiFetch(`/api/shop/orders/${encodeURIComponent(orderId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(String(data.error || `Failed to update order (${res.status})`));
  }
  return data.order ?? data;
}

export async function fetchStandeeBlob(baseUrl?: string): Promise<Blob> {
  const origin = baseUrl || (typeof window !== 'undefined' ? window.location.origin : '');
  const qs = origin ? `?baseUrl=${encodeURIComponent(origin)}` : '';
  const res = await apiFetch(`/api/shop/standee.pdf${qs}`);
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Failed to generate standee PDF (${res.status})`);
  }
  return res.blob();
}
