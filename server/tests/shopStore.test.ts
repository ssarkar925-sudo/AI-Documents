import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShopStore } from '../src/shopStore.js';

describe('ShopStore Supabase RPC sync & local JSON fallback', () => {
  let tmpRoot: string;
  let configPath: string;
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-store-'));
    configPath = path.join(tmpRoot, 'shop-config.json');
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('syncs profiles, pricing, and daily counters from Supabase RPCs and caches locally', async () => {
    const rpcCalls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const today = new Date().toISOString().slice(0, 10);

    globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      rpcCalls.push({ url, headers, body });

      if (url.endsWith('/rpc/get_shop_state')) {
        return new Response(
          JSON.stringify({
            profiles: [
              {
                id: 'epson-l3250',
                name: 'Epson L3250 4x6',
                paper: '4x6',
                docMode: 'color-preserve',
                borderless: true,
                offsetXmm: 1,
                offsetYmm: -1,
                scalePercent: 100,
              },
            ],
            pricing: {
              currency: '₹',
              docClean: 7,
              docColor: 12,
              idCard: 20,
              aadhaarPan: 25,
              passport8up: 50,
              photo4x6: 35,
              portalExport: 15,
            },
            stats: {
              date: today,
              sheetsPrintedToday: 3,
              jobsCompletedToday: 2,
              revenueToday: 60,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/rpc/upsert_printer_profile')) {
        return new Response(JSON.stringify({ id: body.p_id }), { status: 200 });
      }

      if (url.endsWith('/rpc/record_shop_activity')) {
        return new Response(
          JSON.stringify({
            date: today,
            sheetsPrintedToday: 5,
            jobsCompletedToday: 3,
            revenueToday: 160,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/rpc/delete_printer_profile')) {
        return new Response(JSON.stringify(true), { status: 200 });
      }

      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const store = new ShopStore({
      configPath,
      supabase: {
        url: 'https://example.supabase.co',
        key: 'test-supabase-key',
        shopId: 'counter-1',
      },
    });

    const profiles = await store.getProfiles();
    expect(profiles).toHaveLength(1);
    expect(profiles[0].id).toBe('epson-l3250');

    const statsBefore = await store.getStats();
    expect(statsBefore.persistence).toBe('supabase');
    expect(statsBefore.supabaseConnected).toBe(true);
    expect(statsBefore.sheetsPrintedToday).toBe(3);

    await store.upsertProfile({
      id: 'canon-g2010',
      name: 'Canon G2010 A4',
      paper: 'A4',
      docMode: 'color-preserve',
      borderless: false,
      offsetXmm: 0,
      offsetYmm: 0,
      scalePercent: 100,
    });

    const updatedStats = await store.recordSheetPrinted('job_999', 2, 'passport-8up-4x6');
    expect(updatedStats.sheetsPrintedToday).toBe(5);
    expect(updatedStats.jobsCompletedToday).toBe(3);
    expect(updatedStats.revenueToday).toBe(160);
    expect(updatedStats.persistence).toBe('supabase');

    const deleted = await store.deleteProfile('canon-g2010');
    expect(deleted).toBe(true);

    expect(rpcCalls[0].headers['x-shop-id']).toBe('counter-1');
    expect(rpcCalls.map((c) => c.url.split('/rpc/')[1])).toEqual([
      'get_shop_state',
      'upsert_printer_profile',
      'record_shop_activity',
      'delete_printer_profile',
    ]);

    const cachedRaw = await fs.readFile(configPath, 'utf8');
    const cached = JSON.parse(cachedRaw) as { stats: { sheetsPrintedToday: number } };
    expect(cached.stats.sheetsPrintedToday).toBe(5);
  });

  it('falls back to local JSON when Supabase RPC fails or is offline', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error('Network unreachable');
    }) as typeof fetch;

    const store = new ShopStore({
      configPath,
      supabase: {
        url: 'https://example.supabase.co',
        key: 'test-supabase-key',
      },
    });

    const profiles = await store.getProfiles();
    expect(profiles.length).toBeGreaterThanOrEqual(3);

    const stats = await store.recordSheetPrinted('job_offline', 1, 'doc-clean-a4');
    expect(stats.persistence).toBe('local-json');
    expect(stats.supabaseConnected).toBe(false);
    expect(stats.sheetsPrintedToday).toBe(1);
    expect(stats.revenueToday).toBe(5);

    const savedRaw = await fs.readFile(configPath, 'utf8');
    const saved = JSON.parse(savedRaw) as { stats: { sheetsPrintedToday: number } };
    expect(saved.stats.sheetsPrintedToday).toBe(1);
  });

  it('re-syncs pinHash from Supabase on warm sibling instance immediately after another instance updates PIN', async () => {
    let remotePinHash: string | null = null;
    const today = new Date().toISOString().slice(0, 10);

    globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;

      if (url.endsWith('/rpc/get_shop_state')) {
        return new Response(
          JSON.stringify({
            profiles: [],
            pricing: { currency: '₹', docClean: 5, docColor: 10, idCard: 15, aadhaarPan: 20, passport8up: 40, photo4x6: 30, collage: 40, portalExport: 10 },
            settings: {
              shopName: 'DocPrint Studio',
              receiptSubtitle: 'PRINT & DOCUMENT COUNTER',
              receiptFooter: 'Customer files auto-wiped',
              receiptWidthMm: 80,
              jobTtlSeconds: 1800,
              pinHash: remotePinHash,
            },
            stats: { date: today, sheetsPrintedToday: 0, jobsCompletedToday: 0, revenueToday: 0 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/rpc/set_shop_pin')) {
        remotePinHash = typeof body.p_pin_hash === 'string' ? body.p_pin_hash : null;
        return new Response('true', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const supa = { url: 'https://example.supabase.co', key: 'test-key', shopId: 'counter-1' };
    const instanceA = new ShopStore({ configPath: path.join(tmpRoot, 'a.json'), supabase: supa });
    const instanceB = new ShopStore({ configPath: path.join(tmpRoot, 'b.json'), supabase: supa });

    // Both warm instances initially see no PIN
    expect(await instanceA.isPinRequired()).toBe(false);
    expect(await instanceB.isPinRequired()).toBe(false);

    // Instance A enables PIN
    await instanceA.setCounterPin('4829');

    // Warm sibling Instance B immediately enforces the new PIN without restart or waiting for TTL
    expect(await instanceB.isPinRequired()).toBe(true);
    expect(await instanceB.verifyCounterPin('0000')).toBe(false);
    expect(await instanceB.verifyCounterPin('4829')).toBe(true);

    // Instance A clears PIN -> Instance B immediately sees PIN disabled
    await instanceA.setCounterPin(null);
    expect(await instanceB.isPinRequired()).toBe(false);
  });
});
