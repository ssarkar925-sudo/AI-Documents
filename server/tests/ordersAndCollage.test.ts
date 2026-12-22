import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { JobManager } from '../src/jobManager.js';
import { PAPER_SPECS, computeSheetLayout, mmToPt, renderSheetOutput } from '../src/sheetEngine.js';
import { ShopStore } from '../src/shopStore.js';
import type { CollageTemplate, PaperSize } from '../src/types.js';

const ALL_TEMPLATES: CollageTemplate[] = [
  '2-up',
  '3-hero',
  '4-grid',
  '6-grid',
  '9-grid',
  'strip-4',
  'polaroid-4',
];

const EXPECTED_CELL_COUNTS: Record<CollageTemplate, number> = {
  '2-up': 2,
  '3-hero': 3,
  '4-grid': 4,
  '6-grid': 6,
  '9-grid': 9,
  'strip-4': 4,
  'polaroid-4': 4,
};

async function makeColorPng(r: number, g: number, b: number, w = 600, h = 450): Promise<Buffer> {
  return sharp({
    create: { width: w, height: h, channels: 3, background: { r, g, b } },
  })
    .png()
    .toBuffer();
}

describe('Collage Templates (7 layouts, 300 DPI MediaBox, bgColor & order)', () => {
  let tmpRoot: string;
  let manager: JobManager;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-collage-'));
    manager = new JobManager({ tmpJobsDir: tmpRoot });
    await manager.init(0);
  });

  afterEach(async () => {
    await manager.shutdown();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('renders all 7 collage templates as valid PDFs with exact MediaBox across papers', async () => {
    const jobView = await manager.createJob();
    const palette: Array<[number, number, number]> = [
      [220, 60, 60],
      [60, 180, 90],
      [55, 110, 225],
      [240, 180, 50],
      [160, 80, 210],
      [40, 185, 195],
      [230, 110, 160],
      [100, 120, 140],
      [190, 140, 90],
    ];
    for (let i = 0; i < palette.length; i++) {
      const [r, g, b] = palette[i];
      await manager.addFileToJob(jobView.jobId, {
        buffer: await makeColorPng(r, g, b),
        filename: `photo_${i + 1}.png`,
        mimeType: 'image/png',
      });
    }
    const job = manager.getJob(jobView.jobId)!;
    const papers: PaperSize[] = ['A4', '4x6', '5x7', 'Letter'];

    for (const template of ALL_TEMPLATES) {
      const paper = papers[ALL_TEMPLATES.indexOf(template) % papers.length];
      const orientation = template === '3-hero' || template === '6-grid' ? 'landscape' : 'portrait';
      const rendered = await renderSheetOutput(job, {
        preset: 'collage',
        format: 'pdf',
        paper,
        cutMarks: true,
        marginMm: 5,
        collage: {
          template,
          orientation,
          gapMm: 3,
          bgColor: template === 'polaroid-4' ? '#FDF8F0' : '#F1F5F9',
          fitMode: 'fill',
        },
      });

      expect(rendered.contentType).toBe('application/pdf');
      expect(rendered.pageCount).toBe(1);
      expect(rendered.plan.cells).toHaveLength(EXPECTED_CELL_COUNTS[template]);
      expect(rendered.plan.orientation).toBe(orientation);
      expect(rendered.plan.bgColor).toBe(template === 'polaroid-4' ? '#FDF8F0' : '#F1F5F9');

      const pdfDoc = await PDFDocument.load(rendered.buffer);
      const size = pdfDoc.getPage(0).getSize();
      const spec = PAPER_SPECS[paper];
      const expectedW = orientation === 'landscape' ? spec.heightPt : spec.widthPt;
      const expectedH = orientation === 'landscape' ? spec.widthPt : spec.heightPt;
      expect(size.width).toBeCloseTo(expectedW, 1);
      expect(size.height).toBeCloseTo(expectedH, 1);

      if (template === 'polaroid-4') {
        expect(rendered.plan.cells.every((c) => Boolean(c.polaroidCard))).toBe(true);
      }
    }
  });

  it('leaves trailing slots empty cleanly and preserves explicit itemIds ordering', async () => {
    const jobView = await manager.createJob();
    const first = await manager.addFileToJob(jobView.jobId, {
      buffer: await makeColorPng(255, 0, 0),
      filename: 'first.png',
      mimeType: 'image/png',
    });
    const second = await manager.addFileToJob(jobView.jobId, {
      buffer: await makeColorPng(0, 0, 255),
      filename: 'second.png',
      mimeType: 'image/png',
    });
    const job = manager.getJob(jobView.jobId)!;

    const rendered = await renderSheetOutput(job, {
      preset: 'collage',
      format: 'preview-png',
      paper: '4x6',
      itemIds: [second.itemId, first.itemId],
      collage: {
        template: '4-grid',
        orientation: 'portrait',
        gapMm: 4,
        bgColor: '#FDF8F0',
        fitMode: 'fit',
      },
    });

    expect(rendered.contentType).toBe('image/png');
    expect(rendered.plan.cells).toHaveLength(2);
    expect(rendered.plan.cells[0].item.itemId).toBe(second.itemId);
    expect(rendered.plan.cells[1].item.itemId).toBe(first.itemId);

    const meta = await sharp(rendered.buffer).metadata();
    expect(meta.width).toBeGreaterThan(0);
    expect(meta.height).toBeGreaterThan(0);

    // 9-grid with 2 items also leaves trailing 7 slots empty
    const plan9 = computeSheetLayout(
      {
        preset: 'collage',
        format: 'pdf',
        paper: 'A4',
        collage: { template: '9-grid', orientation: 'portrait', gapMm: 2, bgColor: '#FFFFFF', fitMode: 'fill' },
      },
      job.items,
    );
    expect(plan9.cells).toHaveLength(2);
  });
});

describe('Public Self-Service Orders, Token Scoping & Standee PDF', () => {
  let tmpRoot: string;
  let manager: JobManager;
  let shopStore: ShopStore;
  let app: ReturnType<typeof createApp>['app'];
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-orders-'));
    manager = new JobManager({ tmpJobsDir: tmpRoot });
    shopStore = new ShopStore(path.join(tmpRoot, 'shop-config.json'));
    await shopStore.setCounterPin('4321');
    await shopStore.updateSettings({ shopName: 'Sunrise Print Hub', jobTtlSeconds: 1200 });
    await manager.init(0);
    app = createApp({ jobManager: manager, shopStore }).app;
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    await manager.shutdown();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('exposes /api/public/shop-info without PIN and leaks zero secrets', async () => {
    const res = await request(app).get('/api/public/shop-info').expect(200);
    expect(res.body.shopName).toBe('Sunrise Print Hub');
    expect(res.body.jobTtlSeconds).toBe(1200);
    expect(res.body.pricing).toMatchObject({ collage: 40 });
    expect(res.body.pinHash).toBeUndefined();
    expect(res.body.pinSource).toBeUndefined();
    expect(res.body.pin).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('4321');
  });

  it('enforces strict per-job jobToken scoping across jobs and shop routes', async () => {
    // Start two public customer sessions without PIN
    const startA = await request(app).post('/api/public/orders/start').send({}).expect(201);
    const startB = await request(app).post('/api/public/orders/start').send({}).expect(201);
    expect(startA.body.jobId).toBeTruthy();
    expect(startA.body.jobToken).toBeTruthy();
    expect(startA.body.ttlSeconds).toBe(1200);
    expect(startA.body.shopName).toBe('Sunrise Print Hub');
    expect(startA.body.pricing.collage).toBe(40);

    const { jobId: jobA, jobToken: tokenA } = startA.body;
    const { jobId: jobB, jobToken: tokenB } = startB.body;

    // Cross-job token access MUST return 401
    await request(app)
      .get(`/api/jobs/${jobB}`)
      .set('x-job-token', tokenA)
      .expect(401);
    await request(app)
      .post(`/api/jobs/${jobB}/submit`)
      .query({ token: tokenA })
      .send({ preset: 'collage', paper: '4x6', copies: 1 })
      .expect(401);

    // Job token MUST NOT allow shop endpoints or wiping job
    await request(app).get('/api/shop/orders').set('x-job-token', tokenA).expect(401);
    await request(app).get('/api/shop/standee.pdf').set('x-job-token', tokenA).expect(401);
    await request(app).get('/api/shop/settings').set('x-job-token', tokenA).expect(401);
    await request(app).delete(`/api/jobs/${jobA}`).set('x-job-token', tokenA).expect(401);

    // Submitting with 0 items returns 400
    await request(app)
      .post(`/api/jobs/${jobA}/submit`)
      .set('x-job-token', tokenA)
      .send({ preset: 'collage', paper: '4x6', copies: 2 })
      .expect(400);

    // Valid token flow: upload -> process -> patch slot -> render-sheet -> receipt -> submit
    const imgBuf = await makeColorPng(180, 210, 240);
    const upRes = await request(app)
      .post(`/api/jobs/${jobA}/upload`)
      .set('x-job-token', tokenA)
      .attach('files', imgBuf, 'sample.png')
      .expect(201);
    const itemId = upRes.body.uploaded[0].itemId;

    await request(app).get(`/api/jobs/${jobA}`).set('x-job-token', tokenA).expect(200);
    await request(app)
      .patch(`/api/jobs/${jobA}/items/${itemId}`)
      .set('x-job-token', tokenA)
      .send({ slot: 'front' })
      .expect(200);
    await request(app)
      .post(`/api/jobs/${jobA}/process`)
      .set('x-job-token', tokenA)
      .send({ preset: 'collage' })
      .expect(200);
    await request(app)
      .get(`/api/jobs/${jobA}/items/${itemId}/proxy`)
      .query({ token: tokenA })
      .expect(200);
    await request(app)
      .get(`/api/jobs/${jobA}/items/${itemId}/processed`)
      .query({ token: tokenA })
      .expect(200);
    await request(app)
      .post(`/api/jobs/${jobA}/render-sheet`)
      .set('x-job-token', tokenA)
      .send({
        preset: 'collage',
        paper: '4x6',
        format: 'preview-png',
        collage: { template: 'polaroid-4', orientation: 'portrait', gapMm: 3, bgColor: '#FDF8F0', fitMode: 'fill' },
      })
      .expect(200);
    await request(app)
      .get(`/api/jobs/${jobA}/receipt.pdf?preset=collage&copies=2`)
      .set('x-job-token', tokenA)
      .expect(200);
    await request(app)
      .post(`/api/jobs/${jobA}/items/${itemId}/portal-export`)
      .set('x-job-token', tokenA)
      .send({ targetMaxKb: 50 })
      .expect(200);

    // UPI QR endpoint returns 404 when unconfigured, then valid QR + receipt PDF after setting upiId
    await request(app).get('/api/public/upi-qr?am=80&tn=Token-001').expect(404);
    await request(app)
      .put('/api/shop/settings')
      .set('x-shop-pin', '4321')
      .send({ upiId: 'bad-upi-format' })
      .expect(400);
    await request(app)
      .put('/api/shop/settings')
      .set('x-shop-pin', '4321')
      .send({ upiId: 'docprint@upi' })
      .expect(200);
    const upiRes = await request(app)
      .get('/api/public/upi-qr?am=80&tn=Token-001')
      .expect(200);
    expect(upiRes.body.upiUri).toContain('pa=docprint%40upi');
    expect(upiRes.body.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    const upiReceipt = await request(app)
      .get(`/api/jobs/${jobA}/receipt.pdf?preset=collage&copies=2`)
      .set('x-job-token', tokenA)
      .expect(200);
    expect(Buffer.from(upiReceipt.body).subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(upiReceipt.body.length).toBeGreaterThan(2000);

    // Upload to jobB so we can verify sequential tokens #001 -> #002
    await request(app)
      .post(`/api/jobs/${jobB}/upload`)
      .set('x-job-token', tokenB)
      .attach('files', imgBuf, 'b.png')
      .expect(201);

    const subA = await request(app)
      .post(`/api/jobs/${jobA}/submit`)
      .set('x-job-token', tokenA)
      .send({
        preset: 'collage',
        paper: '4x6',
        copies: 2,
        customerName: 'Riya',
        note: 'Glossy finish',
        collage: { template: 'polaroid-4', orientation: 'portrait', gapMm: 3, bgColor: '#FDF8F0', fitMode: 'fill' },
      })
      .expect(201);

    expect(subA.body.order).toMatchObject({
      tokenNumber: 1,
      tokenLabel: '#001',
      jobId: jobA,
      preset: 'collage',
      paper: '4x6',
      copies: 2,
      itemCount: 1,
      estimatedTotal: 80, // server-computed: 40 * 2
      customerName: 'Riya',
      note: 'Glossy finish',
      status: 'ready',
    });

    const subB = await request(app)
      .post(`/api/jobs/${jobB}/submit`)
      .set('x-job-token', tokenB)
      .send({ preset: 'doc-clean-a4', paper: 'A4', copies: 3 })
      .expect(201);
    expect(subB.body.order.tokenLabel).toBe('#002');
    expect(subB.body.order.estimatedTotal).toBe(15); // 5 * 3

    // Counter auth: list & update status
    const listRes = await request(app)
      .get('/api/shop/orders')
      .set('x-shop-pin', '4321')
      .expect(200);
    expect(listRes.body.orders).toHaveLength(2);

    const printedRes = await request(app)
      .patch(`/api/shop/orders/${subA.body.order.id}`)
      .set('x-shop-pin', '4321')
      .send({ status: 'printed' })
      .expect(200);
    expect(printedRes.body.order.status).toBe('printed');

    const wipedRes = await request(app)
      .patch(`/api/shop/orders/${subA.body.order.id}`)
      .set('x-shop-pin', '4321')
      .send({ status: 'wiped' })
      .expect(200);
    expect(wipedRes.body.order.status).toBe('wiped');

    // Invalid status rejected
    await request(app)
      .patch(`/api/shop/orders/${subA.body.order.id}`)
      .set('x-shop-pin', '4321')
      .send({ status: 'bogus' })
      .expect(400);

    // Delete item with own jobToken succeeds
    await request(app)
      .delete(`/api/jobs/${jobA}/items/${itemId}`)
      .set('x-job-token', tokenA)
      .expect(200);
  });

  it('generates crisp A5 standee.pdf (148x210mm) and sanitizes non-http baseUrl', async () => {
    const res = await request(app)
      .get('/api/shop/standee.pdf')
      .query({ baseUrl: 'https://docprint-studio.vercel.app/malicious?x=1' })
      .set('x-shop-pin', '4321')
      .expect(200);

    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['cache-control']).toBe('no-store');
    const pdfDoc = await PDFDocument.load(res.body);
    const size = pdfDoc.getPage(0).getSize();
    expect(size.width).toBeCloseTo(mmToPt(148), 1);
    expect(size.height).toBeCloseTo(mmToPt(210), 1);

    // javascript: URI is ignored and safely falls back to request origin
    const fallbackRes = await request(app)
      .get('/api/shop/standee.pdf')
      .query({ baseUrl: 'javascript:alert(1)' })
      .set('x-shop-pin', '4321')
      .expect(200);
    expect(fallbackRes.headers['content-type']).toContain('application/pdf');
  });

  it('rate-limits /api/public/orders/start at 20 per 5 minutes per IP', async () => {
    for (let i = 0; i < 20; i++) {
      await request(app).post('/api/public/orders/start').send({}).expect(201);
    }
    await request(app).post('/api/public/orders/start').send({}).expect(429);
  });

  it('falls back collage pricing to 40 when Supabase row omits collage column', async () => {
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/rpc/get_shop_state')) {
        return new Response(
          JSON.stringify({
            profiles: [],
            pricing: {
              currency: '₹',
              docClean: 5,
              docColor: 10,
              idCard: 15,
              aadhaarPan: 20,
              passport8up: 40,
              photo4x6: 30,
              portalExport: 10,
            },
            stats: {
              date: new Date().toISOString().slice(0, 10),
              sheetsPrintedToday: 0,
              jobsCompletedToday: 0,
              revenueToday: 0,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('null', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    const supaStore = new ShopStore({
      configPath: path.join(tmpRoot, 'supa-fallback.json'),
      supabase: { url: 'https://example.supabase.co', key: 'anon-test-key', shopId: 'test-shop' },
    });
    const pricing = await supaStore.getPricing();
    expect(pricing.collage).toBe(40);
  });
});
