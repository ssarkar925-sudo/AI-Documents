import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { JobManager } from '../src/jobManager.js';
import { ShopStore } from '../src/shopStore.js';

describe('DocPrint Studio REST API Integration', () => {
  let tmpRoot: string;
  let manager: JobManager;
  let shopStore: ShopStore;
  let app: ReturnType<typeof createApp>['app'];

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-api-'));
    manager = new JobManager({ tmpJobsDir: tmpRoot });
    shopStore = new ShopStore(path.join(tmpRoot, 'shop-config.json'));
    await manager.init(0);
    app = createApp({ jobManager: manager, shopStore }).app;
  });

  afterEach(async () => {
    await manager.shutdown();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('runs full lifecycle: health -> create -> upload (token + multipart + dataUrl) -> process -> render-sheet -> wipe', async () => {
    const health = await request(app).get('/api/health').expect(200);
    expect(health.body.ok).toBe(true);
    expect(Array.isArray(health.body.configuredProviders)).toBe(true);
    expect(health.body.configuredProviders).toContain('cloud-cv-worker');

    // 1. Create job
    const createRes = await request(app).post('/api/jobs').expect(201);
    const { jobId, qrUploadUrl, qrDataUrl } = createRes.body;
    expect(jobId).toBeTruthy();
    expect(qrDataUrl).toMatch(/^data:image\/png;base64,/);
    const token = new URL(qrUploadUrl, 'http://localhost').searchParams.get('token')!;
    expect(token).toBeTruthy();

    // 2. Reject wrong QR token
    const samplePng = await sharp({
      create: { width: 900, height: 600, channels: 3, background: { r: 235, g: 240, b: 245 } },
    })
      .png()
      .toBuffer();

    await request(app)
      .post(`/api/jobs/${jobId}/upload?token=wrongtoken`)
      .attach('files', samplePng, 'front.png')
      .expect(403);

    // 3. Valid multipart upload (front slot)
    const uploadFront = await request(app)
      .post(`/api/jobs/${jobId}/upload?token=${token}&slot=front`)
      .attach('files', samplePng, 'front.png')
      .expect(201);
    expect(uploadFront.body.uploaded).toHaveLength(1);
    const frontItemId = uploadFront.body.uploaded[0].itemId;

    // 4. JSON dataUrl upload (back slot)
    const dataUrl = `data:image/png;base64,${samplePng.toString('base64')}`;
    const uploadBack = await request(app)
      .post(`/api/jobs/${jobId}/upload`)
      .send({ dataUrl, filename: 'back.png', slot: 'back' })
      .expect(201);
    expect(uploadBack.body.items).toHaveLength(2);

    // 5. Proxy serves with Cache-Control: no-store
    const proxyRes = await request(app)
      .get(`/api/jobs/${jobId}/items/${frontItemId}/proxy`)
      .expect(200);
    expect(proxyRes.headers['cache-control']).toBe('no-store');

    // 6. Process both items for ID Front+Back A4
    const procRes = await request(app)
      .post(`/api/jobs/${jobId}/process`)
      .send({
        preset: 'id-fb-a4',
        recipe: { mode: 'id', deshadow: 40, docMode: 'color-preserve', aiEnhance: true },
      })
      .expect(200);
    expect(procRes.body.processed).toHaveLength(2);
    expect(procRes.body.processed[0].effectiveDpi).toBeGreaterThan(200);

    const processedImgRes = await request(app)
      .get(`/api/jobs/${jobId}/items/${frontItemId}/processed`)
      .expect(200);
    expect(processedImgRes.headers['cache-control']).toBe('no-store');

    // 7. Render sheet PDF + JPEG + preview-png
    const pdfRes = await request(app)
      .post(`/api/jobs/${jobId}/render-sheet`)
      .send({ preset: 'id-fb-a4', format: 'pdf' })
      .expect(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    const pdfDoc = await PDFDocument.load(pdfRes.body);
    expect(pdfDoc.getPage(0).getSize().width).toBeCloseTo(595.28, 1);

    const jpgRes = await request(app)
      .post(`/api/jobs/${jobId}/render-sheet`)
      .send({ preset: 'id-fb-4x6', format: 'jpeg' })
      .expect(200);
    expect(jpgRes.headers['content-type']).toContain('image/jpeg');
    const jpgMeta = await sharp(jpgRes.body).metadata();
    expect(jpgMeta.density).toBe(300);

    const pngRes = await request(app)
      .post(`/api/jobs/${jobId}/render-sheet`)
      .send({ preset: 'passport-8up-4x6', format: 'preview-png', passportSize: '35x45mm' })
      .expect(200);
    expect(pngRes.headers['content-type']).toContain('image/png');

    // 8. Calibration sheet PDF
    const calRes = await request(app).get('/api/calibration-sheet.pdf?paper=A4').expect(200);
    expect(calRes.headers['content-type']).toContain('application/pdf');

    // 9. End & Wipe
    await request(app).delete(`/api/jobs/${jobId}`).expect(200);
    await request(app).get(`/api/jobs/${jobId}`).expect(404);
    await expect(fs.access(path.join(tmpRoot, jobId))).rejects.toThrow();
  });

  it('returns HTTP 400 (never 500) for empty jobs, corrupt uploads, malformed dataUrl, and out-of-bounds crop', async () => {
    const createRes = await request(app).post('/api/jobs').expect(201);
    const { jobId } = createRes.body;

    // Empty job render-sheet & process -> 400
    await request(app)
      .post(`/api/jobs/${jobId}/render-sheet`)
      .send({ preset: 'doc-clean-a4', format: 'pdf' })
      .expect(400);

    await request(app)
      .post(`/api/jobs/${jobId}/process`)
      .send({ preset: 'doc-clean-a4' })
      .expect(400);

    // Corrupt image buffer upload -> 400
    await request(app)
      .post(`/api/jobs/${jobId}/upload`)
      .attach('files', Buffer.from('not-a-valid-image'), 'corrupt.png')
      .expect(400);

    // Malformed dataUrl -> 400
    await request(app)
      .post(`/api/jobs/${jobId}/upload`)
      .send({ dataUrl: 'invalid-data-url', filename: 'bad.png' })
      .expect(400);

    // Out-of-bounds crop (x + w > 1) -> 400
    const validPng = await sharp({
      create: { width: 200, height: 200, channels: 3, background: { r: 240, g: 240, b: 240 } },
    })
      .png()
      .toBuffer();
    await request(app)
      .post(`/api/jobs/${jobId}/upload`)
      .attach('files', validPng, 'ok.png')
      .expect(201);

    await request(app)
      .post(`/api/jobs/${jobId}/process`)
      .send({
        preset: 'photo-4x6',
        recipe: { mode: 'photo', crop: { x: 0.8, y: 0.8, w: 0.5, h: 0.5 } },
      })
      .expect(400);
  });

  it('supports shop profiles, daily stats increment, 2-in-1 split, batch-pdf, and graceful scanner fallback', async () => {
    // 1. Default profiles & CRUD
    const profList = await request(app).get('/api/shop/profiles').expect(200);
    expect(profList.body.profiles).toHaveLength(3);

    const createdProf = await request(app)
      .post('/api/shop/profiles')
      .send({ name: 'Counter Laser', paper: 'A4', offsetXmm: 1.5, offsetYmm: -1.0 })
      .expect(201);
    const profId = createdProf.body.profile.id;
    expect(createdProf.body.profiles).toHaveLength(4);

    // 2. Job + upload + split
    const jobRes = await request(app).post('/api/jobs').expect(201);
    const { jobId } = jobRes.body;

    const twoUpImg = await sharp({
      create: { width: 400, height: 200, channels: 3, background: { r: 245, g: 245, b: 245 } },
    })
      .png()
      .toBuffer();

    const up = await request(app)
      .post(`/api/jobs/${jobId}/upload`)
      .attach('files', twoUpImg, 'cards.png')
      .expect(201);
    const origId = up.body.uploaded[0].itemId;

    const splitRes = await request(app)
      .post(`/api/jobs/${jobId}/items/${origId}/split`)
      .send({ direction: 'vertical' })
      .expect(201);
    expect(splitRes.body.items).toHaveLength(2);
    expect(splitRes.body.items[0].slot).toBe('front');
    expect(splitRes.body.items[1].slot).toBe('back');

    // 3. Batch PDF w/ profile & verify daily stats increment
    const batchRes = await request(app)
      .post(`/api/jobs/${jobId}/render-sheet`)
      .send({
        preset: 'doc-clean-a4',
        format: 'batch-pdf',
        pack2UpPerSheet: false,
        printerProfileId: profId,
      })
      .expect(200);
    expect(batchRes.headers['x-sheet-pages']).toBe('2');

    const stats = await request(app).get('/api/shop/stats').expect(200);
    expect(stats.body.sheetsPrintedToday).toBe(2);
    expect(stats.body.jobsCompletedToday).toBe(1);

    // 4. Delete custom profile
    const delProf = await request(app).delete(`/api/shop/profiles/${profId}`).expect(200);
    expect(delProf.body.profiles).toHaveLength(3);

    // 5. Scanners probe & scan graceful fallback
    const scanners = await request(app).get('/api/shop/scanners').expect(200);
    expect(typeof scanners.body.available).toBe('boolean');
    if (!scanners.body.available) {
      const scanFail = await request(app).post('/api/shop/scan').send({ jobId }).expect(400);
      expect(scanFail.body.available).toBe(false);
      expect(String(scanFail.body.reason)).not.toContain('powershell.exe');
    }
  });

  it('supports portal-export, shop pricing & revenueToday, silent-print fallback, and optional SHOP_PIN', async () => {
    // 1. Update pricing
    const initialPricing = await request(app).get('/api/shop/pricing').expect(200);
    expect(initialPricing.body.pricing.currency).toBe('₹');

    const updatedPricing = await request(app)
      .put('/api/shop/pricing')
      .send({ docClean: 12, portalExport: 15 })
      .expect(200);
    expect(updatedPricing.body.pricing.docClean).toBe(12);
    expect(updatedPricing.body.pricing.portalExport).toBe(15);

    // Partial update preserves previously saved custom prices (no schema-default clobbering)
    const partialPricing = await request(app)
      .put('/api/shop/pricing')
      .send({ docColor: 18 })
      .expect(200);
    expect(partialPricing.body.pricing.docClean).toBe(12);
    expect(partialPricing.body.pricing.portalExport).toBe(15);
    expect(partialPricing.body.pricing.docColor).toBe(18);

    // 2. Create job & upload test image
    const jobRes = await request(app).post('/api/jobs').expect(201);
    const { jobId, qrUploadUrl } = jobRes.body;
    const uploadToken = new URL(qrUploadUrl).searchParams.get('token');
    expect(uploadToken).toBeTruthy();

    const imgBuf = await sharp({
      create: { width: 800, height: 600, channels: 3, background: { r: 220, g: 225, b: 235 } },
    })
      .png()
      .toBuffer();

    const up = await request(app)
      .post(`/api/jobs/${jobId}/upload`)
      .attach('files', imgBuf, 'doc.png')
      .expect(201);
    const itemId = up.body.uploaded[0].itemId;

    // 3. Portal Ready Optimizer endpoint
    const portalRes = await request(app)
      .post(`/api/jobs/${jobId}/items/${itemId}/portal-export`)
      .send({ targetMaxKb: 30, targetWidthPx: 400, targetHeightPx: 300, isSignature: true })
      .expect(200);
    expect(portalRes.headers['content-type']).toContain('image/jpeg');
    expect(Number(portalRes.headers['x-final-size-bytes'])).toBeLessThanOrEqual(30 * 1024);
    expect(portalRes.headers['x-final-width']).toBe('400');
    expect(portalRes.headers['x-final-height']).toBe('300');

    // Render 1 sheet of doc-clean-a4 -> adds 12 to revenueToday (total 15 + 12 = 27)
    await request(app)
      .post(`/api/jobs/${jobId}/render-sheet`)
      .send({ preset: 'doc-clean-a4', format: 'pdf' })
      .expect(200);

    const statsAfter = await request(app).get('/api/shop/stats').expect(200);
    expect(statsAfter.body.revenueToday).toBe(27);

    // 4. Silent Windows print bridge safe fallback (missing/nonexistent printer)
    const printMissing = await request(app)
      .post('/api/shop/print-silent')
      .send({ jobId, sheetPayload: { preset: 'doc-clean-a4', format: 'pdf' } })
      .expect(400);
    expect(printMissing.body.available).toBe(false);

    // 5. Optional SHOP_PIN lock + mobile ?token= bypass
    process.env.SHOP_PIN = '4321';
    try {
      const healthPin = await request(app).get('/api/health').expect(200);
      expect(healthPin.body.pinRequired).toBe(true);

      await request(app).post('/api/auth/verify-pin').send({ pin: '0000' }).expect(401);
      await request(app).post('/api/auth/verify-pin').send({ pin: '4321' }).expect(200);

      await request(app).post('/api/jobs').expect(401);
      await request(app).get('/api/shop/stats').expect(401);

      const authedJob = await request(app)
        .post('/api/jobs')
        .set('x-shop-pin', '4321')
        .expect(201);
      const pinJobId = authedJob.body.jobId;
      const pinToken = new URL(authedJob.body.qrUploadUrl).searchParams.get('token');

      // Upload without PIN and without token -> 401
      await request(app)
        .post(`/api/jobs/${pinJobId}/upload`)
        .attach('files', imgBuf, 'blocked.png')
        .expect(401);

      // Mobile QR upload with valid ?token= succeeds without x-shop-pin
      const mobileUp = await request(app)
        .post(`/api/jobs/${pinJobId}/upload?token=${encodeURIComponent(pinToken!)}`)
        .attach('files', imgBuf, 'mobile.png')
        .expect(201);
      const pinItemId = mobileUp.body.uploaded[0].itemId;

      // Proxy requires PIN, cookie, or valid ?token= when SHOP_PIN is enabled
      await request(app).get(`/api/jobs/${pinJobId}/items/${pinItemId}/proxy`).expect(401);
      await request(app)
        .get(`/api/jobs/${pinJobId}/items/${pinItemId}/proxy?token=${encodeURIComponent(pinToken!)}`)
        .expect(200);
      await request(app)
        .get(`/api/jobs/${pinJobId}/items/${pinItemId}/proxy`)
        .set('x-shop-pin', '4321')
        .expect(200);
    } finally {
      delete process.env.SHOP_PIN;
    }

    // 6. Thermal Receipt PDF (58mm and 80mm)
    const r80 = await request(app)
      .get(`/api/jobs/${jobId}/receipt.pdf?widthMm=80&preset=passport-8up-4x6&copies=2`)
      .expect(200);
    expect(r80.headers['content-type']).toContain('application/pdf');
    expect(r80.headers['cache-control']).toContain('no-store');
    const r80Buf = Buffer.from(r80.body);
    expect(r80Buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const pdf80 = await PDFDocument.load(r80Buf);
    expect(pdf80.getPageCount()).toBe(1);
    expect(pdf80.getPage(0).getWidth()).toBeCloseTo((80 / 25.4) * 72, 1);

    const r58 = await request(app)
      .get(`/api/jobs/${jobId}/receipt.pdf?widthMm=58&preset=doc-clean-a4&copies=3`)
      .expect(200);
    const r58Buf = Buffer.from(r58.body);
    expect(r58Buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const pdf58 = await PDFDocument.load(r58Buf);
    expect(pdf58.getPage(0).getWidth()).toBeCloseTo((58 / 25.4) * 72, 1);

    // 7. Shop settings, UI Counter PIN session auth, and 1-click sample loader
    const settingsRes = await request(app)
      .put('/api/shop/settings')
      .send({
        shopName: 'Kiran Digital Seva',
        receiptSubtitle: 'Fast Print Counter',
        receiptFooter: 'Auto-wiped safely',
        receiptWidthMm: 58,
        jobTtlSeconds: 900,
      })
      .expect(200);
    expect(settingsRes.body.settings.shopName).toBe('Kiran Digital Seva');
    expect(settingsRes.body.settings.jobTtlSeconds).toBe(900);

    const sampleRes = await request(app)
      .post(`/api/jobs/${jobId}/sample`)
      .send({ sampleType: 'id-pair' })
      .expect(201);
    expect(sampleRes.body.uploaded).toHaveLength(2);
    expect(sampleRes.body.uploaded[0].slot).toBe('front');
    expect(sampleRes.body.uploaded[1].slot).toBe('back');

    // UI Counter PIN -> verify returns sessionToken -> clear PIN
    await request(app).put('/api/shop/pin').send({ pin: '5678' }).expect(200);
    const verifyUi = await request(app)
      .post('/api/auth/verify-pin')
      .send({ pin: '5678' })
      .expect(200);
    expect(typeof verifyUi.body.sessionToken).toBe('string');
    await request(app).get('/api/shop/settings').expect(401);
    await request(app)
      .get('/api/shop/settings')
      .set('x-shop-session', verifyUi.body.sessionToken)
      .expect(200);
    await request(app)
      .put('/api/shop/pin')
      .set('x-shop-session', verifyUi.body.sessionToken)
      .send({ pin: null })
      .expect(200);
  });
});
