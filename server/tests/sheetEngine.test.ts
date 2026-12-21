import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JobManager } from '../src/jobManager.js';
import {
  CR80_HEIGHT_MM,
  CR80_WIDTH_MM,
  PAPER_SPECS,
  buildCutMarksSvg,
  computeSheetLayout,
  generateCalibrationSheetPdf,
  getFittedContentBoundsMm,
  renderSheetOutput,
} from '../src/sheetEngine.js';

describe('SheetEngine (300 DPI Imposition & Exact MediaBox)', () => {
  let tmpRoot: string;
  let manager: JobManager;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-se-'));
    manager = new JobManager({ tmpJobsDir: tmpRoot });
    await manager.init(0);
  });

  afterEach(async () => {
    await manager.shutdown();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('defines exact 300 DPI pixel dimensions for A4, 4x6, 5x7, and Letter', () => {
    expect(PAPER_SPECS.A4.widthPx).toBe(2480);
    expect(PAPER_SPECS.A4.heightPx).toBe(3508);
    expect(PAPER_SPECS['4x6'].widthPx).toBe(1200);
    expect(PAPER_SPECS['4x6'].heightPx).toBe(1800);
    expect(PAPER_SPECS['5x7'].widthPx).toBe(1500);
    expect(PAPER_SPECS['5x7'].heightPx).toBe(2100);
    expect(PAPER_SPECS.Letter.widthPx).toBe(2550);
    expect(PAPER_SPECS.Letter.heightPx).toBe(3300);
  });

  it('places CR80 front+back ID cards at exact 85.60x53.98mm on A4 and 4x6', async () => {
    const jobView = await manager.createJob();
    const imgBuf = await sharp({
      create: { width: 1011, height: 638, channels: 3, background: { r: 220, g: 230, b: 245 } },
    })
      .png()
      .toBuffer();

    await manager.addFileToJob(jobView.jobId, {
      buffer: imgBuf,
      filename: 'front.png',
      mimeType: 'image/png',
      slot: 'front',
    });
    await manager.addFileToJob(jobView.jobId, {
      buffer: imgBuf,
      filename: 'back.png',
      mimeType: 'image/png',
      slot: 'back',
    });

    const job = manager.getJob(jobView.jobId)!;
    const planA4 = computeSheetLayout({ preset: 'id-fb-a4', format: 'pdf', passportSize: '35x45mm', fitMode: 'fit' }, job.items);
    expect(planA4.paper).toBe('A4');
    expect(planA4.cells).toHaveLength(2);
    expect(planA4.cells[0].wMm).toBeCloseTo(CR80_WIDTH_MM, 2);
    expect(planA4.cells[0].hMm).toBeCloseTo(CR80_HEIGHT_MM, 2);
    expect(planA4.cells[0].wPx).toBe(1011);
    expect(planA4.cells[0].hPx).toBe(638);
    // 10mm vertical gap between front and back
    expect(planA4.cells[1].yMm - (planA4.cells[0].yMm + CR80_HEIGHT_MM)).toBeCloseTo(10, 2);

    const plan4x6 = computeSheetLayout({ preset: 'id-fb-4x6', format: 'pdf', passportSize: '35x45mm', fitMode: 'fit' }, job.items);
    expect(plan4x6.paper).toBe('4x6');
    expect(plan4x6.marginMm).toBe(4);
    expect(plan4x6.cells).toHaveLength(2);
    expect(plan4x6.cells[0].xMm).toBeGreaterThanOrEqual(4);
    expect(plan4x6.cells[0].yMm).toBeGreaterThanOrEqual(4);
  });

  it('packs 35x45mm 8-up on landscape 4x6 and auto-switches 2x2in to 5x7 6-up or A4/Letter 8-up', async () => {
    const jobView = await manager.createJob();
    const imgBuf = await sharp({
      create: { width: 600, height: 750, channels: 3, background: { r: 200, g: 210, b: 220 } },
    })
      .png()
      .toBuffer();
    await manager.addFileToJob(jobView.jobId, {
      buffer: imgBuf,
      filename: 'face.png',
      mimeType: 'image/png',
    });

    const job = manager.getJob(jobView.jobId)!;

    // 35x45mm -> 8-up on landscape 4x6
    const p35 = computeSheetLayout(
      { preset: 'passport-8up-4x6', format: 'pdf', passportSize: '35x45mm', fitMode: 'fill' },
      job.items,
    );
    expect(p35.paper).toBe('4x6');
    expect(p35.orientation).toBe('landscape');
    expect(p35.sheetWidthPx).toBe(1800);
    expect(p35.sheetHeightPx).toBe(1200);
    expect(p35.cells).toHaveLength(8);
    expect(p35.cells[0].wPx).toBe(413);
    expect(p35.cells[0].hPx).toBe(531);
    expect(p35.cells[1].xMm - (p35.cells[0].xMm + 35)).toBeCloseTo(1.5, 2);

    // 2x2in -> auto-switches 4x6 to 5x7 6-up
    const p2x2 = computeSheetLayout(
      { preset: 'passport-8up-4x6', format: 'pdf', passportSize: '2x2in', fitMode: 'fill' },
      job.items,
    );
    expect(p2x2.paper).toBe('5x7');
    expect(p2x2.orientation).toBe('landscape');
    expect(p2x2.cells).toHaveLength(6);
    expect(p2x2.cells[0].wMm).toBeCloseTo(50.8, 2);
    expect(p2x2.cells[0].hMm).toBeCloseTo(50.8, 2);

    // 2x2in on Letter -> 8-up
    const p2x2Letter = computeSheetLayout(
      { preset: 'passport-8up-4x6', paper: 'Letter', format: 'pdf', passportSize: '2x2in', fitMode: 'fill' },
      job.items,
    );
    expect(p2x2Letter.paper).toBe('Letter');
    expect(p2x2Letter.cells).toHaveLength(8);
  });

  it('renders PDF with exact MediaBox and 300 DPI JPEG metadata', async () => {
    const jobView = await manager.createJob();
    const imgBuf = await sharp({
      create: { width: 1200, height: 1800, channels: 3, background: { r: 245, g: 245, b: 245 } },
    })
      .png()
      .toBuffer();
    await manager.addFileToJob(jobView.jobId, {
      buffer: imgBuf,
      filename: 'photo.png',
      mimeType: 'image/png',
    });

    const job = manager.getJob(jobView.jobId)!;

    // PDF MediaBox check for 4x6 (288 x 432 pt)
    const pdfRes = await renderSheetOutput(job, {
      preset: 'photo-4x6',
      format: 'pdf',
      passportSize: '35x45mm',
      fitMode: 'fit',
    });
    const loadedPdf = await PDFDocument.load(pdfRes.buffer);
    const size = loadedPdf.getPage(0).getSize();
    expect(size.width).toBeCloseTo(288, 1);
    expect(size.height).toBeCloseTo(432, 1);

    // 300 DPI JPEG check
    const jpgRes = await renderSheetOutput(job, {
      preset: 'photo-4x6',
      format: 'jpeg',
      passportSize: '35x45mm',
      fitMode: 'fit',
    });
    const jpgMeta = await sharp(jpgRes.buffer).metadata();
    expect(jpgMeta.format).toBe('jpeg');
    expect(jpgMeta.density).toBe(300);
    expect(jpgMeta.width).toBe(1200);
    expect(jpgMeta.height).toBe(1800);

    // Calibration sheet PDF MediaBox check
    const calLetter = await generateCalibrationSheetPdf('Letter');
    const calDoc = await PDFDocument.load(calLetter);
    const calSize = calDoc.getPage(0).getSize();
    expect(calSize.width).toBeCloseTo(612, 1);
    expect(calSize.height).toBeCloseTo(792, 1);
  });

  it('auto-selects single-side vs both-sides-on-same-page and respects manual pageLayout overrides', async () => {
    const jobView = await manager.createJob();
    const imgBuf = await sharp({
      create: { width: 800, height: 1100, channels: 3, background: { r: 240, g: 244, b: 248 } },
    })
      .png()
      .toBuffer();

    const item1 = await manager.addFileToJob(jobView.jobId, {
      buffer: imgBuf,
      filename: 'page1.png',
      mimeType: 'image/png',
      slot: 'front',
    });

    const job = manager.getJob(jobView.jobId)!;

    // 1. doc-clean-a4 + auto with 1 item -> 1 cell
    const autoOne = computeSheetLayout(
      { preset: 'doc-clean-a4', format: 'pdf', pageLayout: 'auto' },
      [item1],
    );
    expect(autoOne.paper).toBe('A4');
    expect(autoOne.cells).toHaveLength(1);

    // Add 2nd item (back)
    const item2 = await manager.addFileToJob(jobView.jobId, {
      buffer: imgBuf,
      filename: 'page2.png',
      mimeType: 'image/png',
      slot: 'back',
    });

    // 2. doc-clean-a4 + auto with 2 items -> 2 non-overlapping cells on same A4 page (front above back)
    const autoTwo = computeSheetLayout(
      { preset: 'doc-clean-a4', format: 'pdf', pageLayout: 'auto' },
      [item1, item2],
    );
    expect(autoTwo.paper).toBe('A4');
    expect(autoTwo.cells).toHaveLength(2);
    expect(autoTwo.cutMarks).toBe(true);
    expect(autoTwo.cells[0].item.itemId).toBe(item1.itemId);
    expect(autoTwo.cells[1].item.itemId).toBe(item2.itemId);
    expect(autoTwo.cells[0].yMm + autoTwo.cells[0].hMm).toBeLessThan(autoTwo.cells[1].yMm);
    expect(autoTwo.cells[1].yMm - (autoTwo.cells[0].yMm + autoTwo.cells[0].hMm)).toBeCloseTo(8, 2);

    // 3. doc-clean-a4 + single-side with 2 items -> 1 cell
    const singleOverride = computeSheetLayout(
      { preset: 'doc-clean-a4', format: 'pdf', pageLayout: 'single-side' },
      [item1, item2],
    );
    expect(singleOverride.cells).toHaveLength(1);
    expect(singleOverride.cells[0].item.itemId).toBe(item1.itemId);

    // 4. id-fb-a4 + single-side with 2 items -> 1 CR80 cell
    const idSingle = computeSheetLayout(
      { preset: 'id-fb-a4', format: 'pdf', pageLayout: 'single-side' },
      [item1, item2],
    );
    expect(idSingle.cells).toHaveLength(1);
    expect(idSingle.cells[0].wMm).toBeCloseTo(CR80_WIDTH_MM, 2);
    expect(idSingle.cells[0].hMm).toBeCloseTo(CR80_HEIGHT_MM, 2);
  });

  it('auto-orients photo-4x6 to landscape for landscape photos and prevents bleed overlap in custom multi-up', async () => {
    const jobView = await manager.createJob();
    const landscapeBuf = await sharp({
      create: { width: 1800, height: 1200, channels: 3, background: { r: 210, g: 225, b: 240 } },
    })
      .png()
      .toBuffer();

    const item = await manager.addFileToJob(jobView.jobId, {
      buffer: landscapeBuf,
      filename: 'landscape.png',
      mimeType: 'image/png',
    });

    const plan = computeSheetLayout({ preset: 'photo-4x6', format: 'pdf' }, [item]);
    expect(plan.orientation).toBe('landscape');
    expect(plan.sheetWidthPx).toBe(1800);
    expect(plan.sheetHeightPx).toBe(1200);
    expect(plan.sheetWidthPt).toBe(432);
    expect(plan.sheetHeightPt).toBe(288);

    // Custom multi-up borderless should zero out cell bleed so neighbor cells never overlap
    const customMulti = computeSheetLayout(
      { preset: 'custom', format: 'pdf', copies: 4, borderless: true },
      [item],
    );
    expect(customMulti.cells).toHaveLength(4);
    expect(customMulti.bleedMm).toBe(0);
    expect(customMulti.cells[0].bleedMm).toBe(0);
  });

  it('renders multi-page batch-pdf (1-up and 2-up landscape) and applies calibration offsets', async () => {
    const jobView = await manager.createJob();
    const imgBuf = await sharp({
      create: { width: 800, height: 1100, channels: 3, background: { r: 230, g: 235, b: 240 } },
    })
      .png()
      .toBuffer();

    for (let i = 1; i <= 3; i++) {
      await manager.addFileToJob(jobView.jobId, {
        buffer: imgBuf,
        filename: `doc${i}.png`,
        mimeType: 'image/png',
      });
    }
    const job = manager.getJob(jobView.jobId)!;

    // 1. batch-pdf 1-up -> 3 pages
    const batch1 = await renderSheetOutput(job, {
      preset: 'doc-clean-a4',
      format: 'batch-pdf',
      pack2UpPerSheet: false,
    });
    expect(batch1.pageCount).toBe(3);
    const pdf1 = await PDFDocument.load(batch1.buffer);
    expect(pdf1.getPageCount()).toBe(3);

    // 2. batch-pdf 2-up landscape -> ceil(3/2) = 2 pages
    const batch2 = await renderSheetOutput(job, {
      preset: 'doc-clean-a4',
      format: 'batch-pdf',
      pack2UpPerSheet: true,
    });
    expect(batch2.pageCount).toBe(2);
    const pdf2 = await PDFDocument.load(batch2.buffer);
    expect(pdf2.getPageCount()).toBe(2);
    expect(pdf2.getPage(0).getSize().width).toBeCloseTo(841.89, 1);

    // 3. Calibration offset shifts cell coordinates cleanly
    const basePlan = computeSheetLayout(
      { preset: 'doc-clean-a4', format: 'pdf', offsetXmm: 0, offsetYmm: 0 },
      [job.items[0]],
    );
    const shiftedPlan = computeSheetLayout(
      { preset: 'doc-clean-a4', format: 'pdf', offsetXmm: 3.5, offsetYmm: -2.0 },
      [job.items[0]],
    );
    expect(shiftedPlan.cells[0].xMm - basePlan.cells[0].xMm).toBeCloseTo(3.5, 2);
    expect(shiftedPlan.cells[0].yMm - basePlan.cells[0].yMm).toBeCloseTo(-2.0, 2);
  }, 60_000);

  it('imposes aadhaar-pan-a4 side-by-side (2-up and 4-up 2x2) and passport-bg-4x6 8-up', async () => {
    const jobView = await manager.createJob();
    const cardBuf = await sharp({
      create: { width: 856, height: 540, channels: 3, background: { r: 235, g: 242, b: 250 } },
    })
      .png()
      .toBuffer();

    const items = [];
    for (let i = 1; i <= 4; i++) {
      items.push(
        await manager.addFileToJob(jobView.jobId, {
          buffer: cardBuf,
          filename: `card${i}.png`,
          mimeType: 'image/png',
        }),
      );
    }
    const job = manager.getJob(jobView.jobId)!;

    // 2 items side-by-side on A4
    const plan2 = computeSheetLayout({ preset: 'aadhaar-pan-a4', format: 'pdf' }, items.slice(0, 2));
    expect(plan2.paper).toBe('A4');
    expect(plan2.cells).toHaveLength(2);
    expect(plan2.cells[0].xMm + plan2.cells[0].wMm).toBeLessThan(plan2.cells[1].xMm);

    // 4 items (2 columns x 2 rows) on 1 A4 page
    const plan4 = computeSheetLayout({ preset: 'aadhaar-pan-a4', format: 'pdf' }, items);
    expect(plan4.paper).toBe('A4');
    expect(plan4.cells).toHaveLength(4);
    // Left column (0, 1) strictly left of right column (2, 3)
    expect(plan4.cells[0].xMm + plan4.cells[0].wMm).toBeLessThan(plan4.cells[2].xMm);
    expect(plan4.cells[0].yMm + plan4.cells[0].hMm).toBeLessThan(plan4.cells[1].yMm);
    expect(plan4.cells[2].yMm + plan4.cells[2].hMm).toBeLessThan(plan4.cells[3].yMm);

    const renderedAadhaar = await renderSheetOutput(job, { preset: 'aadhaar-pan-a4', format: 'pdf' });
    const pdfDoc = await PDFDocument.load(renderedAadhaar.buffer);
    expect(pdfDoc.getPageCount()).toBe(1);

    // Independent column heights when left column has tall e-Aadhaar slips and right column has CR80 PAN cards
    const tallBuf = await sharp({
      create: { width: 600, height: 800, channels: 3, background: { r: 240, g: 240, b: 240 } },
    })
      .png()
      .toBuffer();
    const tall1 = await manager.addFileToJob(jobView.jobId, {
      buffer: tallBuf,
      filename: 'tall1.png',
      mimeType: 'image/png',
    });
    const tall2 = await manager.addFileToJob(jobView.jobId, {
      buffer: tallBuf,
      filename: 'tall2.png',
      mimeType: 'image/png',
    });
    const mixedPlan = computeSheetLayout(
      { preset: 'aadhaar-pan-a4', format: 'pdf' },
      [tall1, tall2, items[0], items[1]],
    );
    expect(mixedPlan.cells[0].hMm).toBeGreaterThan(100);
    expect(mixedPlan.cells[2].hMm).toBeLessThan(70);

    // passport-bg-4x6 -> 8 copies on landscape 4x6
    const pBg = computeSheetLayout(
      { preset: 'passport-bg-4x6', format: 'pdf', passportSize: '35x45mm' },
      [items[0]],
    );
    expect(pBg.paper).toBe('4x6');
    expect(pBg.orientation).toBe('landscape');
    expect(pBg.cells).toHaveLength(8);

    // Row 1 top Y and Row 2 top Y align across columns in aadhaar-pan-a4
    expect(mixedPlan.cells[0].yMm).toBeCloseTo(mixedPlan.cells[2].yMm, 2);
    expect(mixedPlan.cells[1].yMm).toBeCloseTo(mixedPlan.cells[3].yMm, 2);

    // Tight fitted content bounds match image aspect ratio rather than oversized cell padding
    const fittedTall = getFittedContentBoundsMm({
      ...mixedPlan.cells[0],
      wMm: 150,
      hMm: 100,
    });
    expect(fittedTall.wMm).toBeCloseTo(75, 1);
    expect(fittedTall.hMm).toBeCloseTo(100, 1);

    // Explicit side-by-side vs up-down layouts
    const sideBySideDoc = computeSheetLayout(
      { preset: 'doc-color-a4', format: 'pdf', pageLayout: 'side-by-side' },
      items.slice(0, 2),
    );
    expect(sideBySideDoc.orientation).toBe('landscape');
    expect(sideBySideDoc.cells).toHaveLength(2);
    expect(sideBySideDoc.cells[0].xMm).toBeLessThan(sideBySideDoc.cells[1].xMm);
    expect(sideBySideDoc.cells[0].yMm).toBeCloseTo(sideBySideDoc.cells[1].yMm, 2);

    const upDownId = computeSheetLayout(
      { preset: 'id-fb-a4', format: 'pdf', pageLayout: 'up-down' },
      items.slice(0, 2),
    );
    expect(upDownId.cells).toHaveLength(2);
    expect(upDownId.cells[0].xMm).toBeCloseTo(upDownId.cells[1].xMm, 2);
    expect(upDownId.cells[0].yMm).toBeLessThan(upDownId.cells[1].yMm);

    const sideBySideId = computeSheetLayout(
      { preset: 'id-fb-a4', format: 'pdf', pageLayout: 'side-by-side' },
      items.slice(0, 2),
    );
    expect(sideBySideId.cells).toHaveLength(2);
    expect(sideBySideId.cells[0].xMm).toBeLessThan(sideBySideId.cells[1].xMm);
    expect(sideBySideId.cells[0].yMm).toBeCloseTo(sideBySideId.cells[1].yMm, 2);

    // Side-by-side landscape document renders vertical center divider; portrait renders horizontal divider
    const sideSvg = buildCutMarksSvg(sideBySideDoc);
    const midX = Math.round(sideBySideDoc.sheetWidthPx / 2);
    expect(sideSvg).toContain(`x1="${midX}"`);
    expect(sideSvg).toContain(`x2="${midX}"`);
    expect(sideSvg).toContain('stroke-dasharray="14,10"');

    const upDownDoc = computeSheetLayout(
      { preset: 'doc-clean-a4', format: 'pdf', pageLayout: 'up-down' },
      items.slice(0, 2),
    );
    const upDownSvg = buildCutMarksSvg(upDownDoc);
    const midY = Math.round(upDownDoc.sheetHeightPx / 2);
    expect(upDownSvg).toContain(`y1="${midY}"`);
    expect(upDownSvg).toContain(`y2="${midY}"`);
  });
});
