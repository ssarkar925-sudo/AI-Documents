import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { JobManager } from '../src/jobManager.js';
import { computePinVersion, createSessionSigner } from '../src/sessionSecurity.js';
import { ShopStore } from '../src/shopStore.js';

describe('security, auth, cron, and ShopStore hardening', () => {
  let tmpRoot: string;
  let manager: JobManager;
  let shopStore: ShopStore;
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-sec-'));
    manager = new JobManager({ tmpJobsDir: tmpRoot });
    shopStore = new ShopStore(path.join(tmpRoot, 'shop-config.json'));
    await manager.init(0);
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await manager.shutdown();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('rejects invalid jobId, path traversal, and malformed percent-encoding with 400 and ignores bad cookies', async () => {
    const { app } = createApp({ jobManager: manager, shopStore });

    await request(app).get('/api/jobs/not-a-job').expect(400);
    await request(app).get('/api/jobs/..%2F..%2Fetc').expect(400);
    await request(app).delete('/api/jobs/job_short').expect(400);
    await request(app).get('/api/jobs/%E0%A4%A').expect(400);
    await request(app)
      .post('/api/shop/print-silent')
      .send({ jobId: '../bad', sheetPayload: { preset: 'doc-clean-a4', format: 'pdf' } })
      .expect(400);

    // Malformed cookie must not crash with URIError -> 500
    await request(app)
      .get('/api/shop/stats')
      .set('Cookie', 'docprint_session=%E0%A4%A; other=ok')
      .expect(200);
  });

  it('sanitizes unexpected 500 errors instead of leaking internal messages', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(shopStore, 'getStats').mockRejectedValue(new Error('SECRET_DB_PASSWORD_LEAK /var/app'));
    const { app } = createApp({ jobManager: manager, shopStore });

    const res = await request(app).get('/api/shop/stats').expect(500);
    expect(res.body.error).toBe('Internal server error');
    expect(JSON.stringify(res.body)).not.toContain('SECRET_DB_PASSWORD_LEAK');
    expect(spy).toHaveBeenCalled();
  });

  it('fails closed (503) on counter PIN checks when Supabase auth state cannot be fetched', async () => {
    globalThis.fetch = vi.fn(async () => new Response('down', { status: 500 })) as typeof fetch;
    const remoteStore = new ShopStore({
      configPath: path.join(tmpRoot, 'remote-shop.json'),
      supabase: { url: 'https://example.supabase.co', key: 'test-key', shopId: 'shop-1' },
    });

    await expect(remoteStore.isPinRequired()).rejects.toMatchObject({ status: 503 });
    await expect(remoteStore.verifyCounterPin('1234')).rejects.toMatchObject({ status: 503 });

    const { app } = createApp({ jobManager: manager, shopStore: remoteStore });
    await request(app).get('/api/shop/stats').expect(503);
    await request(app).get('/api/auth/session').expect(503);
  });

  it('supports CORS credentials, /api/auth/session, /api/auth/logout, maxAge, and PIN-version revocation', async () => {
    vi.stubEnv('CORS_ALLOWED_ORIGINS', 'https://allowed.example');
    const { app } = createApp({ jobManager: manager, shopStore });

    // CORS credentials allowed for allowlisted origin, rejected for unknown origin
    const corsRes = await request(app)
      .get('/api/public/shop-info')
      .set('Origin', 'https://allowed.example')
      .expect(200);
    expect(corsRes.headers['access-control-allow-credentials']).toBe('true');
    expect(corsRes.headers['access-control-allow-origin']).toBe('https://allowed.example');

    await request(app)
      .get('/api/public/shop-info')
      .set('Origin', 'https://evil.example')
      .expect(403);

    // Enable PIN via PUT /api/shop/pin -> returns rotated sessionToken + cookie with Max-Age
    const setPinRes = await request(app).put('/api/shop/pin').send({ pin: '1234' }).expect(200);
    expect(setPinRes.body.pinRequired).toBe(true);
    expect(typeof setPinRes.body.sessionToken).toBe('string');
    const firstCookie = Array.isArray(setPinRes.headers['set-cookie'])
      ? setPinRes.headers['set-cookie'][0]
      : String(setPinRes.headers['set-cookie'] ?? '');
    expect(firstCookie).toContain('HttpOnly');
    expect(firstCookie).toMatch(/Max-Age=43200/i);

    // Unauthenticated /api/auth/session returns 200 with authenticated: false
    const unauthSession = await request(app).get('/api/auth/session').expect(200);
    expect(unauthSession.body).toEqual({ authenticated: false, pinRequired: true, pinSource: 'ui' });

    // Valid session via x-shop-session
    const oldToken = setPinRes.body.sessionToken as string;
    const authSession = await request(app)
      .get('/api/auth/session')
      .set('x-shop-session', oldToken)
      .expect(200);
    expect(authSession.body).toEqual({ authenticated: true, pinRequired: true, pinSource: 'ui' });

    // Change PIN -> old token is immediately revoked, new rotated token works
    const changePinRes = await request(app)
      .put('/api/shop/pin')
      .set('x-shop-session', oldToken)
      .send({ pin: '5678' })
      .expect(200);
    const newToken = changePinRes.body.sessionToken as string;
    expect(newToken).not.toBe(oldToken);

    await request(app).get('/api/shop/stats').set('x-shop-session', oldToken).expect(401);
    await request(app).get('/api/shop/stats').set('x-shop-session', newToken).expect(200);

    // Logout clears docprint_session cookie
    const logoutRes = await request(app).post('/api/auth/logout').expect(200);
    expect(logoutRes.body.ok).toBe(true);
    const logoutCookie = Array.isArray(logoutRes.headers['set-cookie'])
      ? logoutRes.headers['set-cookie'][0]
      : String(logoutRes.headers['set-cookie'] ?? '');
    expect(logoutCookie).toMatch(/docprint_session=;/);

    // Direct signer PIN-version check
    const signer = createSessionSigner({ SESSION_SECRET: 'x'.repeat(32) });
    const v1 = computePinVersion('1111');
    const v2 = computePinVersion('2222');
    const signed = signer.sign(Date.now() + 60_000, v1);
    expect(signer.verify(signed, v1)).toBe(true);
    expect(signer.verify(signed, v2)).toBe(false);
    expect(signer.verify(`${Date.now() + 60_000}.${'0'.repeat(64)}`)).toBe(false);
  });

  it('protects /api/internal/cron-sweep and invokes sweepExpiredJobs', async () => {
    const sweepSpy = vi.spyOn(manager, 'sweepExpiredJobs').mockResolvedValue(2 as never);
    const { app } = createApp({ jobManager: manager, shopStore });

    // Prod without CRON_SECRET -> 503
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('CRON_SECRET', '');
    await request(app).get('/api/internal/cron-sweep').expect(503);

    // With CRON_SECRET -> rejects bad/missing bearer, accepts exact bearer
    vi.stubEnv('CRON_SECRET', 'cron-super-secret');
    await request(app).get('/api/internal/cron-sweep').expect(401);
    await request(app)
      .get('/api/internal/cron-sweep')
      .set('Authorization', 'Bearer wrong-secret')
      .expect(401);

    const okRes = await request(app)
      .get('/api/internal/cron-sweep')
      .set('Authorization', 'Bearer cron-super-secret')
      .expect(200);
    expect(okRes.body).toEqual({ ok: true, swept: 2 });
    expect(sweepSpy).toHaveBeenCalledTimes(1);

    const vercelRaw = await fs.readFile(path.resolve(process.cwd(), '..', 'vercel.json'), 'utf8');
    const vercel = JSON.parse(vercelRaw) as { crons?: Array<{ path: string; schedule: string }> };
    expect(vercel.crons).toEqual([{ path: '/api/internal/cron-sweep', schedule: '0 * * * *' }]);
  });

  it('accepts x-job-token on upload & PATCH /api/jobs/:jobId/order with PIN enabled, and sanitizes baseUrl', async () => {
    vi.stubEnv('SHOP_PIN', '4321');
    const { app } = createApp({ jobManager: manager, shopStore });

    // Non-http baseUrl is ignored safely
    const created = await request(app)
      .post('/api/jobs')
      .set('x-shop-pin', '4321')
      .send({ baseUrl: 'javascript:alert(1)' })
      .expect(201);
    const { jobId, qrUploadUrl } = created.body as { jobId: string; qrUploadUrl: string };
    expect(qrUploadUrl.startsWith('http://') || qrUploadUrl.startsWith('https://')).toBe(true);
    const token = new URL(qrUploadUrl).searchParams.get('token')!;

    const png = await sharp({
      create: { width: 120, height: 120, channels: 3, background: { r: 220, g: 220, b: 220 } },
    })
      .png()
      .toBuffer();

    // Multipart upload using x-job-token header (no query ?token=, no PIN)
    const up = await request(app)
      .post(`/api/jobs/${jobId}/upload`)
      .set('x-job-token', token)
      .attach('files', png, 'a.png')
      .attach('files', png, 'b.png')
      .attach('files', png, 'c.png')
      .expect(201);

    const [idA, idB, idC] = up.body.uploaded.map((item: { itemId: string }) => item.itemId) as string[];

    // Wrong x-job-token rejected even if PIN header not present
    await request(app)
      .patch(`/api/jobs/${jobId}/order`)
      .set('x-job-token', 'wrong-token')
      .send({ itemIds: [idC, idA] })
      .expect(401);

    // Valid x-job-token reorders items and preserves omitted items at the end
    const reordered = await request(app)
      .patch(`/api/jobs/${jobId}/order`)
      .set('x-job-token', token)
      .send({ itemIds: [idC, idA] })
      .expect(200);
    expect(reordered.body.items.map((i: { itemId: string }) => i.itemId)).toEqual([idC, idA, idB]);

    // Invalid payload rejected with 400
    await request(app)
      .patch(`/api/jobs/${jobId}/order`)
      .set('x-job-token', token)
      .send({ itemIds: [] })
      .expect(400);
  });

  it('deduplicates concurrent ShopStore ensureLoaded RPC calls and updates lastSyncedAt after mutations', async () => {
    let getStateCalls = 0;
    const today = new Date().toISOString().slice(0, 10);

    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/rpc/get_shop_state')) {
        getStateCalls += 1;
        await new Promise((r) => setTimeout(r, 30));
        return new Response(
          JSON.stringify({
            profiles: [],
            pricing: { currency: '₹', docClean: 5, docColor: 10, idCard: 15, aadhaarPan: 20, passport8up: 40, photo4x6: 30, collage: 40, portalExport: 10 },
            settings: { shopName: 'DocPrint Studio', receiptSubtitle: 'Sub', receiptFooter: 'Foot', receiptWidthMm: 80, jobTtlSeconds: 1800, pinHash: null },
            stats: { date: today, sheetsPrintedToday: 0, jobsCompletedToday: 0, revenueToday: 0 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/rpc/update_shop_pricing')) {
        return new Response(JSON.stringify({ docClean: 9 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    const remoteStore = new ShopStore({
      configPath: path.join(tmpRoot, 'dedup-shop.json'),
      supabase: { url: 'https://example.supabase.co', key: 'test-key', shopId: 'shop-1' },
    });

    await Promise.all([remoteStore.getProfiles(), remoteStore.getPricing(), remoteStore.getStats()]);
    expect(getStateCalls).toBe(1);

    await remoteStore.updatePricing({ docClean: 9 });
    await remoteStore.getPricing();
    // Should still be 1 because updatePricing refreshed lastSyncedAt
    expect(getStateCalls).toBe(1);
  });
});
