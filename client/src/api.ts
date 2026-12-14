import {
  JobInfo,
  JobItem,
  PipelineRecipe,
  PresetId,
  PrinterProfile,
  ProcessResponse,
  RenderSheetPayload,
  ShopStats,
  SlotType,
} from './types';
import { createDefaultRecipe } from './presets';

export function normalizeItem(jobId: string, raw: Record<string, unknown>): JobItem {
  const itemId = String(raw.itemId ?? raw.id ?? '');
  const filename = String(raw.filename ?? raw.originalName ?? 'file');
  const width = Number(raw.width ?? 0);
  const height = Number(raw.height ?? 0);
  const slot = raw.slot === 'front' || raw.slot === 'back' ? raw.slot : undefined;
  const proxyUrl = String(
    raw.proxyUrl ?? `/api/jobs/${encodeURIComponent(jobId)}/items/${encodeURIComponent(itemId)}/proxy`
  );
  const processedProxyUrl = raw.processedProxyUrl ? String(raw.processedProxyUrl) : undefined;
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

export async function createJob(): Promise<JobInfo> {
  const res = await fetch('/api/jobs', { method: 'POST' });
  if (!res.ok) {
    throw new Error(`Failed to create job (${res.status})`);
  }
  const data = await res.json();
  return {
    jobId: String(data.jobId),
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

export async function getJob(jobId: string): Promise<JobInfo> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
  if (!res.ok) {
    throw new Error(`Failed to load job (${res.status})`);
  }
  const data = await res.json();
  return {
    jobId: String(data.jobId ?? jobId),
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
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Failed to wipe job (${res.status})`);
  }
}

export async function uploadFiles(
  jobId: string,
  files: File[],
  options?: { slot?: SlotType; token?: string }
): Promise<JobItem[]> {
  const form = new FormData();
  for (const f of files) {
    form.append('files', f);
  }
  if (options?.slot) {
    form.append('slot', options.slot);
  }
  const qs = new URLSearchParams();
  if (options?.token) qs.set('token', options.token);
  if (options?.slot) qs.set('slot', options.slot);
  const query = qs.toString() ? `?${qs.toString()}` : '';

  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/upload${query}`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Upload failed (${res.status})`);
  }
  const data = await res.json();
  const rawItems: Record<string, unknown>[] = Array.isArray(data.items)
    ? data.items
    : Array.isArray(data.uploaded)
      ? data.uploaded
      : data.item
        ? [data.item]
        : [];
  return rawItems.map((it) => normalizeItem(jobId, it));
}

export async function uploadDataUrl(
  jobId: string,
  dataUrl: string,
  filename: string,
  options?: { slot?: SlotType; token?: string }
): Promise<JobItem[]> {
  const qs = options?.token ? `?token=${encodeURIComponent(options.token)}` : '';
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/upload${qs}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl, filename, slot: options?.slot }),
  });
  if (!res.ok) {
    throw new Error(`Clipboard upload failed (${res.status})`);
  }
  const data = await res.json();
  const rawItems: Record<string, unknown>[] = Array.isArray(data.items)
    ? data.items
    : Array.isArray(data.uploaded)
      ? data.uploaded
      : data.item
        ? [data.item]
        : [];
  return rawItems.map((it) => normalizeItem(jobId, it));
}

export async function processJobItems(
  jobId: string,
  itemIds: string[],
  preset: PresetId,
  recipe: PipelineRecipe,
  passportSize?: '35x45mm' | '2x2in',
  signal?: AbortSignal
): Promise<ProcessResponse> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/process`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ itemIds, preset, recipe, passportSize }),
    signal,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Cloud AI processing failed (${res.status})`);
  }
  return res.json();
}

export async function updateItemSlot(
  jobId: string,
  itemId: string,
  slot: SlotType | null
): Promise<void> {
  const res = await fetch(
    `/api/jobs/${encodeURIComponent(jobId)}/items/${encodeURIComponent(itemId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot }),
    }
  );
  if (!res.ok) {
    throw new Error(`Failed to update item slot (${res.status})`);
  }
}

export async function removeJobItem(jobId: string, itemId: string): Promise<void> {
  const res = await fetch(
    `/api/jobs/${encodeURIComponent(jobId)}/items/${encodeURIComponent(itemId)}`,
    { method: 'DELETE' }
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(`Failed to remove item (${res.status})`);
  }
}

export async function renderSheetBlob(
  jobId: string,
  payload: RenderSheetPayload,
  signal?: AbortSignal
): Promise<Blob> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/render-sheet`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Sheet render failed (${res.status})`);
  }
  return res.blob();
}

export function subscribeJobEvents(
  jobId: string,
  onUploadEvent: () => void
): () => void {
  if (typeof EventSource === 'undefined') {
    return () => {};
  }
  const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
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
  const res = await fetch(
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
  const res = await fetch('/api/shop/profiles');
  if (!res.ok) {
    throw new Error(`Failed to fetch printer profiles (${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data) ? data : Array.isArray(data.profiles) ? data.profiles : [];
}

export async function saveShopProfile(
  profile: Omit<PrinterProfile, 'id'> & { id?: string }
): Promise<PrinterProfile[]> {
  const res = await fetch('/api/shop/profiles', {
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
  const res = await fetch(`/api/shop/profiles/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(`Failed to delete profile (${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data.profiles) ? data.profiles : [];
}

export async function fetchShopStats(): Promise<ShopStats> {
  const res = await fetch('/api/shop/stats');
  if (!res.ok) {
    throw new Error(`Failed to fetch shop stats (${res.status})`);
  }
  const data = await res.json();
  return {
    date: data.date ? String(data.date) : undefined,
    sheetsPrintedToday: Number(data.sheetsPrintedToday ?? 0),
    jobsCompletedToday: Number(data.jobsCompletedToday ?? 0),
  };
}

export async function scanWithWia(
  jobId: string,
  slot?: SlotType
): Promise<{ available: boolean; reason?: string; items: JobItem[] }> {
  const res = await fetch('/api/shop/scan', {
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
