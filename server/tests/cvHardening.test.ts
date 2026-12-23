import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  detectDocumentQuad,
  exportPortalOptimizedJpeg,
  processJobItem,
  processJobItems,
  splitImageBuffer,
  validateNormalizedQuad,
  validateNormalizedRect,
} from '../src/imageProcessor.js';
import { JobManager } from '../src/jobManager.js';
import { generateSampleFiles } from '../src/sampleGenerator.js';

describe('CV / Vision Hardening (#185)', () => {
  let tmpRoot: string;
  let manager: JobManager;
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-cv-hard-'));
    manager = new JobManager({ tmpJobsDir: tmpRoot });
    await manager.init(0);
  });

  afterEach(async () => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    await manager.shutdown();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('aiUpscale scales uniformly with fit: inside without center-cropping non-square images', async () => {
    const buf = await sharp({
      create: { width: 4000, height: 2500, channels: 3, background: { r: 245, g: 245, b: 245 } },
    })
      .jpeg({ quality: 80 })
      .toBuffer();

    const jobView = await manager.createJob();
    const item = await manager.addFileToJob(jobView.jobId, {
      buffer: buf,
      filename: 'wide-doc.jpg',
      mimeType: 'image/jpeg',
    });

    const { result } = await processJobItem(manager.getJob(jobView.jobId)!, item, 'doc-color-a4', {
      mode: 'doc',
      autoQuad: false,
      autoOrient: false,
      deshadow: 0,
      aiEnhance: false,
      aiUpscale: true,
    });

    // Clamped to 3600x2250, then uniform scale = min(2, 6000/3600) = 1.6667 -> 6000x3750 (exact 1.6 ratio)
    expect(result.width).toBe(6000);
    expect(result.height).toBe(3750);
    expect(result.aiNotes.some((n) => n.includes('High-res Lanczos 2× upscale & sharpen'))).toBe(true);
    expect(result.aiNotes.some((n) => n.includes('Cloud AI 2x upscale'))).toBe(false);
  }, 60000);

  it('runs tone/WB BEFORE portrait BG replacement so passport-blue hex [185,220,250] stays exact', async () => {
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="220" height="280">
        <rect width="220" height="280" fill="#eab308"/>
        <ellipse cx="110" cy="120" rx="44" ry="56" fill="#d8a27c"/>
        <rect x="52" y="182" width="116" height="98" fill="#1e293b"/>
      </svg>
    `;
    const buf = await sharp(Buffer.from(svg)).png().toBuffer();
    const jobView = await manager.createJob();
    const item = await manager.addFileToJob(jobView.jobId, {
      buffer: buf,
      filename: 'warm-portrait.png',
      mimeType: 'image/png',
    });

    await processJobItem(manager.getJob(jobView.jobId)!, item, 'passport-bg-4x6', {
      mode: 'photo',
      aiBgReplace: 'passport-blue',
      aiEnhance: true,
      exposure: 12,
      warmth: 20,
      contrast: 15,
    });

    const { data, info } = await sharp(item.processedPath!)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    // Top-left background pixel must be exact passport-blue [185, 220, 250] (untouched by WB/exposure/warmth)
    const idx = (8 * info.width + 8) * 3;
    expect(data[idx]).toBe(185);
    expect(data[idx + 1]).toBe(220);
    expect(data[idx + 2]).toBe(250);
  });

  it('clamps oversized working inputs (2200px for photos) and processes batches with bounded concurrency + deadline', async () => {
    const bigPhoto = await sharp({
      create: { width: 2800, height: 2000, channels: 3, background: { r: 210, g: 210, b: 210 } },
    })
      .jpeg({ quality: 75 })
      .toBuffer();

    const jobView = await manager.createJob();
    const item1 = await manager.addFileToJob(jobView.jobId, {
      buffer: bigPhoto,
      filename: 'big1.jpg',
      mimeType: 'image/jpeg',
    });
    const item2 = await manager.addFileToJob(jobView.jobId, {
      buffer: await sharp({
        create: { width: 200, height: 200, channels: 3, background: { r: 200, g: 200, b: 200 } },
      })
        .png()
        .toBuffer(),
      filename: 'small2.png',
      mimeType: 'image/png',
    });
    const item3 = await manager.addFileToJob(jobView.jobId, {
      buffer: await sharp({
        create: { width: 200, height: 200, channels: 3, background: { r: 220, g: 220, b: 220 } },
      })
        .png()
        .toBuffer(),
      filename: 'small3.png',
      mimeType: 'image/png',
    });

    const jobRecord = manager.getJob(jobView.jobId)!;
    const batch = await processJobItems(
      jobRecord,
      [item1.itemId, item2.itemId, item3.itemId],
      'photo-4x6',
      { mode: 'photo', aiEnhance: false, autoQuad: false, autoOrient: false },
      '35x45mm',
      { concurrency: 2, deadlineMs: 15000 },
    );

    expect(batch.processed.map((p) => p.itemId)).toEqual([
      item1.itemId,
      item2.itemId,
      item3.itemId,
    ]);
    expect(batch.processed[0].width).toBe(2200);
    expect(batch.processed[0].height).toBe(1571);
    expect(batch.processed[0].aiNotes.some((n) => n.includes('Clamped working input to 2200px'))).toBe(
      true,
    );
  });

  it('hardens Vision parsing, coordinate validation, env model names, response_format, and error logs', async () => {
    // 1. Single coord slightly > 1.5 (e.g. 1.6) must clamp to 1.0, NOT divide entire quad/rect by 1000
    const quad = validateNormalizedQuad([
      { x: 0.1, y: 0.1 },
      { x: 1.6, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.1, y: 0.9 },
    ]);
    expect(quad).toEqual([
      { x: 0.1, y: 0.1 },
      { x: 1, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.1, y: 0.9 },
    ]);

    const rect = validateNormalizedRect({ x: 0.1, y: 0.2, w: 1.6, h: 0.5 });
    expect(rect).toEqual({ x: 0.1, y: 0.2, w: 0.9, h: 0.5 });

    // True 0..1000 scale still normalizes properly
    const thousandQuad = validateNormalizedQuad([
      { x: 100, y: 100 },
      { x: 900, y: 100 },
      { x: 900, y: 900 },
      { x: 100, y: 900 },
    ]);
    expect(thousandQuad![0].x).toBeCloseTo(0.1, 3);
    expect(thousandQuad![2].x).toBeCloseTo(0.9, 3);

    // 2. Env-configurable model names, response_format, prose-wrapped JSON extraction,
    //    empty-actionable-fields fallback continuation, and redacted warning logs
    delete process.env.CLOUD_AI_ENDPOINT;
    process.env.GEMINI_API_KEY = 'super-secret-gemini-key';
    process.env.GEMINI_VISION_MODEL = 'gemini-custom-test-model';
    process.env.OPENAI_API_KEY = 'super-secret-openai-key';
    process.env.OPENAI_VISION_MODEL = 'gpt-4o-custom-test';
    process.env.OPENROUTER_API_KEY = 'super-secret-openrouter-key';
    process.env.OPENROUTER_VISION_MODEL = 'openai/custom-or-model';

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const seenBodies: Record<string, unknown>[] = [];
    const seenUrls: string[] = [];

    globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      seenUrls.push(url);
      if (init?.body && typeof init.body === 'string') {
        seenBodies.push(JSON.parse(init.body));
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response('unauthorized', { status: 401 });
      }
      if (url.includes('api.openai.com')) {
        // Non-actionable JSON must return null so fallback continues to OpenRouter
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"notes":["no useful geometry"]}' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('openrouter.ai')) {
        // Prose-wrapped JSON must still parse cleanly
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    'Sure, here is the result: {"quad":[{"x":0,"y":0},{"x":1,"y":0},{"x":1,"y":1},{"x":0,"y":1}],"notes":["OR prose JSON"]} Hope that helps!',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('unexpected', { status: 500 });
    }) as typeof fetch;

    const imgBuf = await sharp({
      create: { width: 240, height: 180, channels: 3, background: { r: 245, g: 245, b: 245 } },
    })
      .png()
      .toBuffer();
    const jobView = await manager.createJob();
    const item = await manager.addFileToJob(jobView.jobId, {
      buffer: imgBuf,
      filename: 'vision.png',
      mimeType: 'image/png',
    });

    const res = await processJobItem(manager.getJob(jobView.jobId)!, item, 'doc-clean-a4', {
      autoQuad: true,
      deshadow: 0,
      docMode: 'color-preserve',
      aiEnhance: false,
    });

    expect(res.provider).toBe('openrouter-vision');
    expect(seenUrls[0]).toContain('gemini-custom-test-model');
    expect(seenBodies[1]).toMatchObject({
      model: 'gpt-4o-custom-test',
      response_format: { type: 'json_object' },
    });
    expect(seenBodies[2]).toMatchObject({
      model: 'openai/custom-or-model',
      response_format: { type: 'json_object' },
    });

    // Concise HTTP status warning logged without exposing any secret API keys
    const allWarnings = warnSpy.mock.calls.flat().join(' ');
    expect(allWarnings).toContain('gemini-vision');
    expect(allWarnings).toContain('HTTP 401');
    expect(allWarnings).not.toContain('super-secret-');
  });

  it('does not slice a single light upright ID card when aadhaarCutoutOnly is true', async () => {
    // 300x480 (1.6x) upright light-tinted ID card with continuous content (no horizontal paper gap)
    const uprightCardSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="300" height="480">
        <rect width="300" height="480" fill="#dbeafe"/>
        <rect x="0" y="0" width="300" height="58" fill="#1e3a8a"/>
        <rect x="18" y="80" width="264" height="370" rx="10" fill="#c7d2fe" stroke="#3b82f6" stroke-width="2"/>
        <circle cx="150" cy="180" r="52" fill="#e2b494"/>
        <rect x="65" y="255" width="170" height="22" fill="#1e293b"/>
        <rect x="55" y="295" width="190" height="18" fill="#334155"/>
        <rect x="75" y="335" width="150" height="18" fill="#334155"/>
      </svg>
    `;
    const buf = await sharp(Buffer.from(uprightCardSvg)).png().toBuffer();
    const jobView = await manager.createJob();
    const item = await manager.addFileToJob(jobView.jobId, {
      buffer: buf,
      filename: 'upright-id.png',
      mimeType: 'image/png',
    });

    const res = await processJobItem(manager.getJob(jobView.jobId)!, item, 'aadhaar-pan-a4', {
      mode: 'id',
      aadhaarCutoutOnly: true,
      autoQuad: false,
      autoOrient: false,
    });

    expect(res.result.height).toBe(480);
    expect(res.result.aiNotes.join(' ')).not.toContain('37% lower band');
  });

  it('auto-trims blank borders on signatures and reports dimsReduced when portal export downscales', async () => {
    const jobView = await manager.createJob();

    // Signature centered inside huge blank white margins
    const sigSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="800" height="400">
        <rect width="800" height="400" fill="#ffffff"/>
        <path d="M260 210 Q320 155 370 215 T490 205 T540 190" fill="none" stroke="#1e293b" stroke-width="10" stroke-linecap="round"/>
      </svg>
    `;
    const sigBuf = await sharp(Buffer.from(sigSvg)).png().toBuffer();
    const sigItem = await manager.addFileToJob(jobView.jobId, {
      buffer: sigBuf,
      filename: 'sig-margins.png',
      mimeType: 'image/png',
    });

    const sigExport = await exportPortalOptimizedJpeg(sigItem, {
      targetMaxKb: 20,
      targetWidthPx: 300,
      targetHeightPx: 120,
      isSignature: true,
    });
    expect(sigExport.sizeBytes).toBeLessThanOrEqual(20 * 1024);
    expect(sigExport.dimsReduced).toBe(false);
    // Because blank borders were auto-trimmed before resizing, dark ink should sit near left/right edges
    const { data, info } = await sharp(sigExport.buffer)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let minInkX = info.width;
    let maxInkX = -1;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        if (data[(y * info.width + x) * 3] < 160) {
          if (x < minInkX) minInkX = x;
          if (x > maxInkX) maxInkX = x;
        }
      }
    }
    expect(maxInkX - minInkX).toBeGreaterThan(info.width * 0.75);

    // High-entropy noise forced into tiny 5 KB budget at 900x600 must trigger Phase 2 & dimsReduced=true
    const noise = Buffer.alloc(900 * 600 * 3);
    for (let i = 0; i < noise.length; i += 3) {
      noise[i] = (i * 53 + 11) % 256;
      noise[i + 1] = (i * 97 + 29) % 256;
      noise[i + 2] = (i * 131 + 7) % 256;
    }
    const noiseItem = await manager.addFileToJob(jobView.jobId, {
      buffer: await sharp(noise, { raw: { width: 900, height: 600, channels: 3 } }).png().toBuffer(),
      filename: 'noise.png',
      mimeType: 'image/png',
    });
    const reduced = await exportPortalOptimizedJpeg(noiseItem, {
      targetMaxKb: 5,
      targetWidthPx: 900,
      targetHeightPx: 600,
    });
    expect(reduced.sizeBytes).toBeLessThanOrEqual(5 * 1024);
    expect(reduced.dimsReduced).toBe(true);
    expect(reduced.width).toBeLessThan(900);
  });

  it('splitImageBuffer locates an off-center whitespace seam in 0.35..0.65 across all RGB channels', async () => {
    // Blue top card (y=0..82), white gap (y=83..99 -> center ~91 / 240 ≈ 0.38), blue-variation bottom card (y=100..239)
    const offCenterSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="200" height="240">
        <rect width="200" height="240" fill="#ffffff"/>
        <rect x="10" y="6" width="180" height="76" fill="#2563eb"/>
        <rect x="10" y="100" width="180" height="134" fill="#0f766e"/>
      </svg>
    `;
    const buf = await sharp(Buffer.from(offCenterSvg)).png().toBuffer();
    const [topHalf, botHalf] = await splitImageBuffer(buf, 'horizontal');
    const m1 = await sharp(topHalf).metadata();
    const m2 = await sharp(botHalf).metadata();

    expect(m1.height).toBeGreaterThanOrEqual(84);
    expect(m1.height).toBeLessThanOrEqual(99);
    expect(m1.height! + m2.height!).toBe(240);
  });

  it('memoizes sampleGenerator outputs and detects tilted A4 300 DPI document sample quad', async () => {
    const doc1 = await generateSampleFiles('document');
    const doc2 = await generateSampleFiles('document');

    // Memoized: identical underlying PNG buffer returned on repeat calls
    expect(doc1[0].buffer).toBe(doc2[0].buffer);
    expect(doc1[0].buffer.length).toBeLessThan(4.5 * 1024 * 1024);

    const meta = await sharp(doc1[0].buffer).metadata();
    expect(meta.width).toBe(2480);
    expect(meta.height).toBe(3508);

    // Higher desk contrast allows detectDocumentQuad to isolate the tilted sheet cleanly
    const detected = await detectDocumentQuad(doc1[0].buffer);
    expect(detected.detectedNonFullFrame).toBe(true);
    expect(detected.quad[0].x).toBeGreaterThan(0.04);
    expect(detected.quad[2].x).toBeLessThan(0.96);
  });
});
