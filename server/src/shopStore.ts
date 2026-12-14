import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { SERVER_ROOT } from './jobManager.js';
import type { PresetId, PrinterProfile, ShopPricing, ShopStats } from './types.js';

export const DEFAULT_SHOP_CONFIG_PATH = path.join(SERVER_ROOT, 'shop-config.json');

export const DEFAULT_SHOP_PRICING: ShopPricing = {
  currency: '₹',
  docClean: 5,
  docColor: 10,
  idCard: 15,
  aadhaarPan: 20,
  passport8up: 40,
  photo4x6: 30,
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

interface PersistedShopConfig {
  profiles: PrinterProfile[];
  pricing: ShopPricing;
  stats: ShopStats;
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Lightweight shop counter store persisting printer profiles, pricing & daily counts
 * in `server/shop-config.json` (zero customer PII or images stored).
 */
export class ShopStore {
  public readonly configPath: string;
  private profiles: PrinterProfile[] = DEFAULT_PRINTER_PROFILES.map((p) => ({ ...p }));
  private pricing: ShopPricing = { ...DEFAULT_SHOP_PRICING };
  private stats: ShopStats = {
    date: getTodayIso(),
    sheetsPrintedToday: 0,
    jobsCompletedToday: 0,
    revenueToday: 0,
  };
  private completedJobIdsToday = new Set<string>();
  private loaded = false;

  constructor(configPath = DEFAULT_SHOP_CONFIG_PATH) {
    this.configPath = configPath;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) {
      this.rolloverIfNewDay();
      return;
    }
    try {
      const raw = await fs.readFile(this.configPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedShopConfig>;
      if (Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
        this.profiles = parsed.profiles;
      }
      if (parsed.pricing && typeof parsed.pricing === 'object') {
        this.pricing = { ...DEFAULT_SHOP_PRICING, ...parsed.pricing };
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
    this.loaded = true;
    this.rolloverIfNewDay();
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

  private async save(): Promise<void> {
    const payload: PersistedShopConfig = {
      profiles: this.profiles,
      pricing: this.pricing,
      stats: this.stats,
    };
    await fs.mkdir(path.dirname(this.configPath), { recursive: true });
    await fs.writeFile(this.configPath, JSON.stringify(payload, null, 2), 'utf8');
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

    await this.save();
    return { ...profile };
  }

  async deleteProfile(id: string): Promise<boolean> {
    await this.ensureLoaded();
    const before = this.profiles.length;
    this.profiles = this.profiles.filter((p) => p.id !== id);
    if (this.profiles.length === before) return false;
    await this.save();
    return true;
  }

  async getPricing(): Promise<ShopPricing> {
    await this.ensureLoaded();
    return { ...this.pricing };
  }

  async updatePricing(input: Partial<ShopPricing>): Promise<ShopPricing> {
    await this.ensureLoaded();
    this.pricing = { ...this.pricing, ...input };
    await this.save();
    return { ...this.pricing };
  }

  private getUnitPriceForPreset(preset?: PresetId): number {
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
      case 'custom':
      default:
        return this.pricing.docColor;
    }
  }

  async getStats(): Promise<ShopStats> {
    await this.ensureLoaded();
    return { ...this.stats };
  }

  async recordSheetPrinted(
    jobId: string,
    pageCount = 1,
    preset?: PresetId,
  ): Promise<ShopStats> {
    await this.ensureLoaded();
    const pages = Math.max(1, pageCount);
    this.stats.sheetsPrintedToday += pages;
    this.stats.revenueToday += this.getUnitPriceForPreset(preset) * pages;
    if (!this.completedJobIdsToday.has(jobId)) {
      this.completedJobIdsToday.add(jobId);
      this.stats.jobsCompletedToday += 1;
    }
    await this.save();
    return { ...this.stats };
  }

  async recordPortalExport(jobId: string): Promise<ShopStats> {
    await this.ensureLoaded();
    this.stats.revenueToday += this.pricing.portalExport;
    if (!this.completedJobIdsToday.has(jobId)) {
      this.completedJobIdsToday.add(jobId);
      this.stats.jobsCompletedToday += 1;
    }
    await this.save();
    return { ...this.stats };
  }
}
