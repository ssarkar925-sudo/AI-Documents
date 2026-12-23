import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SERVER_ROOT } from './jobManager.js';
import { computePinVersion } from './sessionSecurity.js';
import {
  HttpError,
  type PaperSize,
  type PresetId,
  type PrintOrder,
  type PrintOrderConfig,
  type PrintOrderStatus,
  type PrinterProfile,
  type ShopPricing,
  type ShopSettings,
  type ShopStats,
} from './types.js';

export const DEFAULT_SHOP_CONFIG_PATH = process.env.VERCEL
  ? path.join(os.tmpdir(), 'docprint-shop-config.json')
  : path.join(SERVER_ROOT, 'shop-config.json');

export const DEFAULT_SHOP_SETTINGS: ShopSettings = {
  shopName: 'DocPrint Studio',
  receiptSubtitle: 'PRINT & DOCUMENT COUNTER',
  receiptFooter: 'Customer files auto-wiped',
  receiptWidthMm: 80,
  jobTtlSeconds: 1800,
  upiId: '',
};

export const DEFAULT_SHOP_PRICING: ShopPricing = {
  currency: '₹',
  docClean: 5,
  docColor: 10,
  idCard: 15,
  aadhaarPan: 20,
  passport8up: 40,
  photo4x6: 30,
  collage: 40,
  portalExport: 10,
};

export const DEFAULT_PRINTER_PROFILES: PrinterProfile[] = [
  {
    id: 'laser-a4-bw',
    name: 'Laser A4 B&W',
    paper: 'A4',
    docMode: 'grayscale',
    borderless: false,
    offsetXmm: 0,
    offsetYmm: 0,
    scalePercent: 100,
  },
  {
    id: 'inkjet-a4-color',
    name: 'Color Inkjet A4',
    paper: 'A4',
    docMode: 'color-preserve',
    borderless: false,
    offsetXmm: 0,
    offsetYmm: 0,
    scalePercent: 100,
  },
  {
    id: 'photo-4x6-glossy',
    name: 'Photo 4×6 Glossy',
    paper: '4x6',
    docMode: 'color-preserve',
    borderless: true,
    offsetXmm: 0,
    offsetYmm: 0,
    scalePercent: 100,
  },
];

export interface SupabaseShopConfig {
  url: string;
  key: string;
  shopId?: string;
}

export interface ShopStoreOptions {
  configPath?: string;
  supabase?: SupabaseShopConfig | false;
}

interface PersistedShopConfig {
  profiles: PrinterProfile[];
  pricing: ShopPricing;
  stats: ShopStats;
  settings?: ShopSettings;
  pinHash?: string | null;
  orders?: PrintOrder[];
}

interface RawPrintOrder {
  id: string;
  tokenNumber: number;
  tokenLabel: string;
  date: string;
  jobId: string;
  preset: PresetId;
  paper: PaperSize;
  copies: number;
  itemCount: number;
  estimatedTotal: number;
  customerName?: string | null;
  note?: string | null;
  config?: PrintOrderConfig | null;
  status: PrintOrderStatus;
  createdAt: string;
  updatedAt: string;
}

function normalizeOrder(raw: RawPrintOrder): PrintOrder {
  const order: PrintOrder = {
    id: raw.id,
    tokenNumber: Number(raw.tokenNumber),
    tokenLabel: String(raw.tokenLabel),
    date: String(raw.date),
    jobId: String(raw.jobId),
    preset: raw.preset,
    paper: raw.paper,
    copies: Number(raw.copies),
    itemCount: Number(raw.itemCount),
    estimatedTotal: Number(raw.estimatedTotal),
    config: raw.config && typeof raw.config === 'object' ? raw.config : {},
    status: raw.status,
    createdAt: String(raw.createdAt),
    updatedAt: String(raw.updatedAt),
  };
  if (typeof raw.customerName === 'string' && raw.customerName.trim()) {
    order.customerName = raw.customerName.trim();
  }
  if (typeof raw.note === 'string' && raw.note.trim()) {
    order.note = raw.note.trim();
  }
  return order;
}

function normalizePricing(raw?: Partial<ShopPricing>): ShopPricing {
  return {
    ...DEFAULT_SHOP_PRICING,
    ...raw,
    collage:
      raw && typeof raw.collage === 'number' && Number.isFinite(raw.collage)
        ? raw.collage
        : DEFAULT_SHOP_PRICING.collage,
  };
}

interface SupabaseShopStatePayload {
  profiles?: PrinterProfile[];
  pricing?: Partial<ShopPricing>;
  stats?: Partial<ShopStats>;
  settings?: Partial<ShopSettings> & { pinHash?: string | null };
}

function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const digest = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${digest}`;
}

function verifyPinHash(pin: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hex] = parts;
  const expected = Buffer.from(hex, 'hex');
  const actual = crypto.scryptSync(pin, salt, expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Lightweight shop counter store persisting printer profiles, pricing & daily counts
 * via Supabase RPCs when configured, with automatic fallback to `server/shop-config.json`
 * (zero customer PII or images stored).
 */
export class ShopStore {
  public readonly configPath: string;
  private readonly explicitSupabaseConfig?: SupabaseShopConfig | false;
  private readonly customConfigPathProvided: boolean;
  private profiles: PrinterProfile[] = DEFAULT_PRINTER_PROFILES.map((p) => ({ ...p }));
  private pricing: ShopPricing = { ...DEFAULT_SHOP_PRICING };
  private settings: ShopSettings = { ...DEFAULT_SHOP_SETTINGS };
  private pinHash: string | null = null;
  private orders: PrintOrder[] = [];
  private stats: ShopStats = {
    date: getTodayIso(),
    sheetsPrintedToday: 0,
    jobsCompletedToday: 0,
    revenueToday: 0,
  };
  private completedJobIdsToday = new Set<string>();
  private loaded = false;
  private lastSyncedAt = 0;
  private supabaseConnected = false;
  private inFlightLoad: { promise: Promise<boolean>; force: boolean } | null = null;

  constructor(configPathOrOptions: string | ShopStoreOptions = DEFAULT_SHOP_CONFIG_PATH) {
    if (typeof configPathOrOptions === 'string') {
      this.configPath = configPathOrOptions;
      this.customConfigPathProvided = configPathOrOptions !== DEFAULT_SHOP_CONFIG_PATH;
    } else {
      this.configPath = configPathOrOptions.configPath ?? DEFAULT_SHOP_CONFIG_PATH;
      this.explicitSupabaseConfig = configPathOrOptions.supabase;
      this.customConfigPathProvided =
        Boolean(configPathOrOptions.configPath) &&
        configPathOrOptions.configPath !== DEFAULT_SHOP_CONFIG_PATH;
    }
  }

  private getSupabaseConfig(): Required<SupabaseShopConfig> | null {
    if (this.explicitSupabaseConfig === false) return null;
    if (this.explicitSupabaseConfig) {
      const url = this.explicitSupabaseConfig.url.trim().replace(/\/+$/, '');
      const key = this.explicitSupabaseConfig.key.trim();
      const shopId = (this.explicitSupabaseConfig.shopId || 'default-shop').trim() || 'default-shop';
      return url && key ? { url, key, shopId } : null;
    }
    // Keep custom-path unit tests isolated unless Supabase config is passed explicitly.
    if (this.customConfigPathProvided || process.env.VITEST === 'true') return null;

    const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const key = (
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      ''
    ).trim();
    const shopId = (process.env.SUPABASE_SHOP_ID || 'default-shop').trim() || 'default-shop';
    return url && key ? { url, key, shopId } : null;
  }

  private async callSupabaseRpc<T>(fnName: string, body: Record<string, unknown>): Promise<T | null> {
    const cfg = this.getSupabaseConfig();
    if (!cfg) return null;

    try {
      const response = await fetch(`${cfg.url}/rest/v1/rpc/${fnName}`, {
        method: 'POST',
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
          'Content-Type': 'application/json',
          'x-shop-id': cfg.shopId,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        console.warn(`[ShopStore] Supabase RPC ${fnName} failed (${response.status}): ${text}`);
        this.supabaseConnected = false;
        return null;
      }
      this.supabaseConnected = true;
      return (await response.json()) as T;
    } catch (err) {
      console.warn(
        `[ShopStore] Supabase RPC ${fnName} error:`,
        err instanceof Error ? err.message : String(err),
      );
      this.supabaseConnected = false;
      return null;
    }
  }

  getPersistenceStatus(): { persistence: 'supabase' | 'local-json'; supabaseConnected: boolean } {
    const enabled = Boolean(this.getSupabaseConfig());
    return {
      persistence: enabled && this.supabaseConnected ? 'supabase' : 'local-json',
      supabaseConnected: enabled && this.supabaseConnected,
    };
  }

  private async ensureLoaded(force = false, requireRemote = false): Promise<void> {
    const cfg = this.getSupabaseConfig();
    if (this.inFlightLoad && (this.inFlightLoad.force || !force)) {
      const synced = await this.inFlightLoad.promise;
      if (requireRemote && cfg && !synced) {
        throw new HttpError(503, 'Auth state unavailable');
      }
      return;
    }
    if (this.inFlightLoad && force && !this.inFlightLoad.force) {
      await this.inFlightLoad.promise;
    }
    const promise = this.performLoad(force);
    this.inFlightLoad = { promise, force };
    try {
      const synced = await promise;
      if (requireRemote && cfg && !synced) {
        throw new HttpError(503, 'Auth state unavailable');
      }
    } finally {
      if (this.inFlightLoad?.promise === promise) {
        this.inFlightLoad = null;
      }
    }
  }

  private async performLoad(force = false): Promise<boolean> {
    if (!this.loaded) {
      try {
        const raw = await fs.readFile(this.configPath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedShopConfig>;
        if (Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
          this.profiles = parsed.profiles;
        }
        if (parsed.pricing && typeof parsed.pricing === 'object') {
          this.pricing = normalizePricing(parsed.pricing);
        }
        if (parsed.settings && typeof parsed.settings === 'object') {
          this.settings = { ...DEFAULT_SHOP_SETTINGS, ...parsed.settings };
        }
        if (typeof parsed.pinHash === 'string' && parsed.pinHash.includes(':')) {
          this.pinHash = parsed.pinHash;
        }
        if (Array.isArray(parsed.orders)) {
          this.orders = parsed.orders.map((o) => normalizeOrder(o as RawPrintOrder));
        }
        if (parsed.stats && typeof parsed.stats.date === 'string') {
          this.stats = {
            date: parsed.stats.date,
            sheetsPrintedToday: Number(parsed.stats.sheetsPrintedToday) || 0,
            jobsCompletedToday: Number(parsed.stats.jobsCompletedToday) || 0,
            revenueToday: Number(parsed.stats.revenueToday) || 0,
          };
        }
      } catch {
        // First run or missing file — keep defaults
      }
    }

    let remoteSynced = true;
    const cfg = this.getSupabaseConfig();
    const shouldSyncRemote =
      Boolean(cfg) && (force || !this.loaded || Date.now() - this.lastSyncedAt > 2_000);
    if (cfg && shouldSyncRemote) {
      const remote = await this.callSupabaseRpc<SupabaseShopStatePayload>('get_shop_state', {
        p_shop_id: cfg.shopId,
        p_stat_date: getTodayIso(),
      });
      if (remote) {
        if (Array.isArray(remote.profiles) && remote.profiles.length > 0) {
          this.profiles = remote.profiles;
        }
        if (remote.pricing && typeof remote.pricing === 'object') {
          this.pricing = normalizePricing(remote.pricing);
        }
        if (remote.settings && typeof remote.settings === 'object') {
          const { pinHash, ...restSettings } = remote.settings;
          this.settings = { ...DEFAULT_SHOP_SETTINGS, ...restSettings };
          this.pinHash = typeof pinHash === 'string' && pinHash.includes(':') ? pinHash : null;
        }
        if (remote.stats && typeof remote.stats.date === 'string') {
          this.stats = {
            date: remote.stats.date,
            sheetsPrintedToday: Number(remote.stats.sheetsPrintedToday) || 0,
            jobsCompletedToday: Number(remote.stats.jobsCompletedToday) || 0,
            revenueToday: Number(remote.stats.revenueToday) || 0,
          };
        }
        this.lastSyncedAt = Date.now();
        await this.saveLocal();
      } else {
        remoteSynced = false;
        console.warn('[ShopStore] Remote get_shop_state returned null; preserving cached state');
      }
    }

    this.loaded = true;
    this.rolloverIfNewDay();
    return remoteSynced;
  }

  private rolloverIfNewDay(): boolean {
    const today = getTodayIso();
    if (this.stats.date !== today) {
      this.stats = {
        date: today,
        sheetsPrintedToday: 0,
        jobsCompletedToday: 0,
        revenueToday: 0,
      };
      this.completedJobIdsToday.clear();
      return true;
    }
    return false;
  }

  private async saveLocal(): Promise<void> {
    const payload: PersistedShopConfig = {
      profiles: this.profiles,
      pricing: this.pricing,
      stats: this.stats,
      settings: this.settings,
      pinHash: this.pinHash,
      orders: this.orders.slice(0, 200),
    };
    await fs.mkdir(path.dirname(this.configPath), { recursive: true });
    await fs.writeFile(this.configPath, JSON.stringify(payload, null, 2), 'utf8');
  }

  async getSettings(): Promise<ShopSettings> {
    await this.ensureLoaded();
    return {
      ...this.settings,
      pinSource: this.getPinSource(),
    };
  }

  async updateSettings(input: Partial<ShopSettings>): Promise<ShopSettings> {
    await this.ensureLoaded();
    const cleanPatch = { ...input };
    delete cleanPatch.pinSource;
    this.settings = { ...this.settings, ...cleanPatch };
    await this.saveLocal();
    const cfg = this.getSupabaseConfig();
    if (cfg) {
      await this.callSupabaseRpc<ShopSettings>('update_shop_settings', {
        p_shop_id: cfg.shopId,
        p_shop_name: this.settings.shopName,
        p_receipt_subtitle: this.settings.receiptSubtitle,
        p_receipt_footer: this.settings.receiptFooter,
        p_receipt_width_mm: this.settings.receiptWidthMm,
        p_job_ttl_seconds: this.settings.jobTtlSeconds,
        p_upi_id: this.settings.upiId ?? '',
      });
    }
    this.lastSyncedAt = Date.now();
    return { ...this.settings, pinSource: this.getPinSource() };
  }

  getPinSource(): 'env' | 'ui' | 'none' {
    if (process.env.SHOP_PIN?.trim()) return 'env';
    return this.pinHash ? 'ui' : 'none';
  }

  getPinVersion(): string {
    return computePinVersion(process.env.SHOP_PIN?.trim() || this.pinHash);
  }

  async isPinRequired(): Promise<boolean> {
    if (process.env.SHOP_PIN?.trim()) return true;
    await this.ensureLoaded(true, true);
    return Boolean(this.pinHash);
  }

  async setCounterPin(pin: string | null): Promise<{ pinSource: 'env' | 'ui' | 'none' }> {
    await this.ensureLoaded();
    const trimmed = typeof pin === 'string' ? pin.trim() : '';
    this.pinHash = trimmed ? hashPin(trimmed) : null;
    this.lastSyncedAt = Date.now();
    await this.saveLocal();
    const cfg = this.getSupabaseConfig();
    if (cfg) {
      await this.callSupabaseRpc<boolean>('set_shop_pin', {
        p_shop_id: cfg.shopId,
        p_pin_hash: this.pinHash,
      });
    }
    return { pinSource: this.getPinSource() };
  }

  async verifyCounterPin(provided: string): Promise<boolean> {
    const clean = provided.trim();
    const envPin = process.env.SHOP_PIN?.trim();
    if (envPin) {
      const a = Buffer.from(envPin);
      const b = Buffer.from(clean);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    }
    await this.ensureLoaded(true, true);
    if (!this.pinHash) return true;
    if (!clean) return false;
    return verifyPinHash(clean, this.pinHash);
  }

  async getProfiles(): Promise<PrinterProfile[]> {
    await this.ensureLoaded();
    return this.profiles.map((p) => ({ ...p }));
  }

  async getProfileById(id: string): Promise<PrinterProfile | undefined> {
    await this.ensureLoaded();
    const found = this.profiles.find((p) => p.id === id);
    return found ? { ...found } : undefined;
  }

  async upsertProfile(
    input: Omit<PrinterProfile, 'id'> & { id?: string },
  ): Promise<PrinterProfile> {
    await this.ensureLoaded();
    const id =
      input.id && input.id.trim()
        ? input.id.trim()
        : `prf_${crypto.randomBytes(3).toString('hex')}`;

    const profile: PrinterProfile = {
      id,
      name: input.name,
      paper: input.paper,
      docMode: input.docMode,
      borderless: input.borderless,
      offsetXmm: input.offsetXmm,
      offsetYmm: input.offsetYmm,
      scalePercent: input.scalePercent,
    };

    const idx = this.profiles.findIndex((p) => p.id === id);
    if (idx >= 0) {
      this.profiles[idx] = profile;
    } else {
      this.profiles.push(profile);
    }

    await this.saveLocal();
    const cfg = this.getSupabaseConfig();
    if (cfg) {
      const synced = await this.callSupabaseRpc<PrinterProfile>('upsert_printer_profile', {
        p_shop_id: cfg.shopId,
        p_id: profile.id,
        p_name: profile.name,
        p_paper: profile.paper,
        p_doc_mode: profile.docMode,
        p_borderless: profile.borderless,
        p_offset_x_mm: profile.offsetXmm,
        p_offset_y_mm: profile.offsetYmm,
        p_scale_percent: profile.scalePercent,
      });
      if (synced) {
        this.lastSyncedAt = Date.now();
      }
    } else {
      this.lastSyncedAt = Date.now();
    }
    return { ...profile };
  }

  async deleteProfile(id: string): Promise<boolean> {
    await this.ensureLoaded();
    const before = this.profiles.length;
    this.profiles = this.profiles.filter((p) => p.id !== id);
    if (this.profiles.length === before) return false;
    await this.saveLocal();
    const cfg = this.getSupabaseConfig();
    if (cfg) {
      const synced = await this.callSupabaseRpc<boolean>('delete_printer_profile', {
        p_shop_id: cfg.shopId,
        p_id: id,
      });
      if (synced !== null) {
        this.lastSyncedAt = Date.now();
      }
    } else {
      this.lastSyncedAt = Date.now();
    }
    return true;
  }

  async getPricing(): Promise<ShopPricing> {
    await this.ensureLoaded();
    return { ...this.pricing };
  }

  async updatePricing(input: Partial<ShopPricing>): Promise<ShopPricing> {
    await this.ensureLoaded();
    this.pricing = { ...this.pricing, ...input };
    await this.saveLocal();
    const cfg = this.getSupabaseConfig();
    if (cfg) {
      const synced = await this.callSupabaseRpc<ShopPricing>('update_shop_pricing', {
        p_shop_id: cfg.shopId,
        p_currency: this.pricing.currency,
        p_doc_clean: this.pricing.docClean,
        p_doc_color: this.pricing.docColor,
        p_id_card: this.pricing.idCard,
        p_aadhaar_pan: this.pricing.aadhaarPan,
        p_passport_8up: this.pricing.passport8up,
        p_photo_4x6: this.pricing.photo4x6,
        p_collage: this.pricing.collage,
        p_portal_export: this.pricing.portalExport,
      });
      if (synced) {
        this.lastSyncedAt = Date.now();
      }
    } else {
      this.lastSyncedAt = Date.now();
    }
    return { ...this.pricing };
  }

  getUnitPriceForPreset(preset?: PresetId): number {
    switch (preset) {
      case 'doc-clean-a4':
        return this.pricing.docClean;
      case 'doc-color-a4':
        return this.pricing.docColor;
      case 'id-fb-a4':
      case 'id-fb-4x6':
        return this.pricing.idCard;
      case 'aadhaar-pan-a4':
        return this.pricing.aadhaarPan;
      case 'passport-8up-4x6':
      case 'passport-bg-4x6':
        return this.pricing.passport8up;
      case 'photo-4x6':
        return this.pricing.photo4x6;
      case 'collage':
        return this.pricing.collage;
      case 'custom':
      default:
        return this.pricing.docColor;
    }
  }

  async createOrder(input: {
    jobId: string;
    preset: PresetId;
    paper: PaperSize;
    copies: number;
    itemCount: number;
    customerName?: string;
    note?: string;
    config?: PrintOrderConfig;
  }): Promise<PrintOrder> {
    await this.ensureLoaded();
    const date = getTodayIso();
    const id = `ord_${crypto.randomBytes(6).toString('hex')}`;
    const copies = Math.max(1, Math.round(input.copies));
    const itemCount = Math.max(1, Math.round(input.itemCount));
    const estimatedTotal = Number((this.getUnitPriceForPreset(input.preset) * copies).toFixed(2));
    const customerName = input.customerName?.trim() || undefined;
    const note = input.note?.trim() || undefined;
    const config: PrintOrderConfig = input.config ?? {};

    const cfg = this.getSupabaseConfig();
    if (cfg) {
      const remote = await this.callSupabaseRpc<RawPrintOrder>('create_print_order', {
        p_shop_id: cfg.shopId,
        p_id: id,
        p_order_date: date,
        p_job_id: input.jobId,
        p_preset: input.preset,
        p_paper: input.paper,
        p_copies: copies,
        p_item_count: itemCount,
        p_estimated_total: estimatedTotal,
        p_customer_name: customerName ?? null,
        p_note: note ?? null,
        p_config_json: config,
      });
      if (remote && typeof remote.id === 'string') {
        const order = normalizeOrder(remote);
        this.orders = [order, ...this.orders.filter((o) => o.id !== order.id)].slice(0, 200);
        await this.saveLocal();
        return { ...order };
      }
    }

    const maxTokenToday = this.orders
      .filter((o) => o.date === date)
      .reduce((max, o) => Math.max(max, o.tokenNumber), 0);
    const tokenNumber = maxTokenToday + 1;
    const nowIso = new Date().toISOString();
    const order: PrintOrder = {
      id,
      tokenNumber,
      tokenLabel: `#${String(tokenNumber).padStart(3, '0')}`,
      date,
      jobId: input.jobId,
      preset: input.preset,
      paper: input.paper,
      copies,
      itemCount,
      estimatedTotal,
      ...(customerName ? { customerName } : {}),
      ...(note ? { note } : {}),
      config,
      status: 'ready',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.orders = [order, ...this.orders].slice(0, 200);
    await this.saveLocal();
    return { ...order };
  }

  async listOrders(limit = 100): Promise<PrintOrder[]> {
    await this.ensureLoaded();
    const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
    const cfg = this.getSupabaseConfig();
    if (cfg) {
      const remote = await this.callSupabaseRpc<RawPrintOrder[]>('list_print_orders', {
        p_shop_id: cfg.shopId,
        p_limit: safeLimit,
      });
      if (Array.isArray(remote)) {
        this.orders = remote.map(normalizeOrder);
        await this.saveLocal();
        return this.orders.slice(0, safeLimit).map((o) => ({ ...o }));
      }
    }
    return [...this.orders]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, safeLimit)
      .map((o) => ({ ...o }));
  }

  async updateOrderStatus(orderId: string, status: PrintOrderStatus): Promise<PrintOrder | null> {
    await this.ensureLoaded();
    const cfg = this.getSupabaseConfig();
    if (cfg) {
      const remote = await this.callSupabaseRpc<RawPrintOrder | null>('update_print_order_status', {
        p_shop_id: cfg.shopId,
        p_order_id: orderId,
        p_status: status,
      });
      if (this.supabaseConnected) {
        if (!remote || typeof remote.id !== 'string') {
          return null;
        }
        const updated = normalizeOrder(remote);
        const idx = this.orders.findIndex((o) => o.id === orderId);
        if (idx >= 0) {
          this.orders[idx] = updated;
        } else {
          this.orders.unshift(updated);
        }
        await this.saveLocal();
        return { ...updated };
      }
    }

    const idx = this.orders.findIndex((o) => o.id === orderId);
    if (idx < 0) return null;
    const updated: PrintOrder = {
      ...this.orders[idx],
      status,
      updatedAt: new Date().toISOString(),
    };
    this.orders[idx] = updated;
    await this.saveLocal();
    return { ...updated };
  }

  async getStats(): Promise<ShopStats> {
    await this.ensureLoaded();
    return {
      ...this.stats,
      ...this.getPersistenceStatus(),
    };
  }

  async recordSheetPrinted(
    jobId: string,
    pageCount = 1,
    preset?: PresetId,
  ): Promise<ShopStats> {
    await this.ensureLoaded();
    const pages = Math.max(1, pageCount);
    const revenueDelta = this.getUnitPriceForPreset(preset) * pages;
    const isNewJob = !this.completedJobIdsToday.has(jobId);

    this.stats.sheetsPrintedToday += pages;
    this.stats.revenueToday += revenueDelta;
    if (isNewJob) {
      this.completedJobIdsToday.add(jobId);
      this.stats.jobsCompletedToday += 1;
    }

    const cfg = this.getSupabaseConfig();
    if (cfg) {
      const remoteStats = await this.callSupabaseRpc<Partial<ShopStats>>('record_shop_activity', {
        p_shop_id: cfg.shopId,
        p_stat_date: getTodayIso(),
        p_sheets_delta: pages,
        p_revenue_delta: revenueDelta,
        p_is_new_job: isNewJob,
      });
      if (remoteStats && typeof remoteStats.date === 'string') {
        this.stats = {
          date: remoteStats.date,
          sheetsPrintedToday: Number(remoteStats.sheetsPrintedToday) || 0,
          jobsCompletedToday: Number(remoteStats.jobsCompletedToday) || 0,
          revenueToday: Number(remoteStats.revenueToday) || 0,
        };
      }
    }

    await this.saveLocal();
    return {
      ...this.stats,
      ...this.getPersistenceStatus(),
    };
  }

  async recordPortalExport(jobId: string): Promise<ShopStats> {
    await this.ensureLoaded();
    const revenueDelta = this.pricing.portalExport;
    const isNewJob = !this.completedJobIdsToday.has(jobId);

    this.stats.revenueToday += revenueDelta;
    if (isNewJob) {
      this.completedJobIdsToday.add(jobId);
      this.stats.jobsCompletedToday += 1;
    }

    const cfg = this.getSupabaseConfig();
    if (cfg) {
      const remoteStats = await this.callSupabaseRpc<Partial<ShopStats>>('record_shop_activity', {
        p_shop_id: cfg.shopId,
        p_stat_date: getTodayIso(),
        p_sheets_delta: 0,
        p_revenue_delta: revenueDelta,
        p_is_new_job: isNewJob,
      });
      if (remoteStats && typeof remoteStats.date === 'string') {
        this.stats = {
          date: remoteStats.date,
          sheetsPrintedToday: Number(remoteStats.sheetsPrintedToday) || 0,
          jobsCompletedToday: Number(remoteStats.jobsCompletedToday) || 0,
          revenueToday: Number(remoteStats.revenueToday) || 0,
        };
      }
    }

    await this.saveLocal();
    return {
      ...this.stats,
      ...this.getPersistenceStatus(),
    };
  }
}
