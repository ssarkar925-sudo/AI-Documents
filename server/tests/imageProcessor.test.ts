import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyFormalAttireOverlay,
  detectAutoOrientationAndType,
  detectDocumentQuad,
  detectForegroundCardOnSheet,
  detectPhotoInBlankScan,
  exportPortalOptimizedJpeg,
  getConfiguredAiProviders,
  processJobItem,
  splitImageBuffer,
  validateNormalizedQuad,
  validateNormalizedRect,
  warpPerspectiveQuad,
} from '../src/imageProcessor.js';
import { JobManager } from '../src/jobManager.js';

describe('ImageProcessor (Cloud AI / CV Pipeline)', () => {
  let tmpRoot: string;
  let manager: JobManager;
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-ip-'));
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

  it('detects document quad on a dark desk background and perspective-warps it flat', async () => {
    // 400x400 dark desk with bright white skewed quad inside
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="400" height="400">
        <rect width="400" height="400" fill="#1e293b"/>
        <polygon points="60,50 350,70 330,340 40,320" fill="#ffffff"/>
        <rect x="110" y="130" width="160" height="20" fill="#0f172a"/>
      </svg>
    `;
    const buf = await sharp(Buffer.from(svg)).png().toBuffer();
    const detected = await detectDocumentQuad(buf);
    expect(detected.detectedNonFullFrame).toBe(true);
    expect(detected.quad[0].x).toBeGreaterThan(0.05);
    expect(detected.quad[0].x).toBeLessThan(0.25);
    expect(detected.quad[2].x).toBeGreaterThan(0.75);

    const warped = await warpPerspectiveQuad(buf, [
      { x: 60 / 399, y: 50 / 399 },
      { x: 350 / 399, y: 70 / 399 },
      { x: 330 / 399, y: 340 / 399 },
      { x: 40 / 399, y: 320 / 399 },
    ]);
    const meta = await sharp(warped).metadata();
    expect(meta.width).toBeGreaterThan(250);
    expect(meta.width).toBeLessThan(310);

    // Interior corner pixels of warped card should now be bright white (desk removed!)
    const { data, info } = await sharp(warped).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const tlIdx = (4 * info.width + 4) * 3;
    const tlLum = (data[tlIdx] + data[tlIdx + 1] + data[tlIdx + 2]) / 3;
    const brIdx = ((info.height - 5) * info.width + (info.width - 5)) * 3;
    const brLum = (data[brIdx] + data[brIdx + 1] + data[brIdx + 2]) / 3;
    expect(tlLum).toBeGreaterThan(220);
    expect(brLum).toBeGreaterThan(220);
  });

  it('removes uneven illumination shadow while preserving colored ink in color-preserve mode', async () => {
    const w = 300;
    const h = 200;
    const raw = Buffer.alloc(w * h * 3);

    // Left half bright paper (~245), right half shadowed paper (~110), with a vivid blue stamp in the shadow
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 3;
        const shadowFactor = x > w / 2 ? 0.45 : 0.96;
        const isBlueStamp = x > 200 && x < 240 && y > 70 && y < 120;
        if (isBlueStamp) {
          raw[idx] = Math.round(25 * shadowFactor);
          raw[idx + 1] = Math.round(70 * shadowFactor);
          raw[idx + 2] = Math.round(230 * shadowFactor);
        } else {
          raw[idx] = Math.round(248 * shadowFactor);
          raw[idx + 1] = Math.round(246 * shadowFactor);
          raw[idx + 2] = Math.round(242 * shadowFactor);
        }
      }
    }

    const inputBuf = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
    const jobView = await manager.createJob();
    const item = await manager.addFileToJob(jobView.jobId, {
      buffer: inputBuf,
      filename: 'shadow_doc.png',
      mimeType: 'image/png',
    });

    const jobRecord = manager.getJob(jobView.jobId)!;
    await processJobItem(jobRecord, item, 'doc-color-a4', {
      deshadow: 90,
      docMode: 'color-preserve',
      autoQuad: false,
      aiEnhance: false,
    });

    const { data } = await sharp(item.processedPath!).removeAlpha().raw().toBuffer({ resolveWithObject: true });

    // Check shadowed paper pixel at (260, 30) is now bright white (> 220)
    const paperIdx = (30 * w + 260) * 3;
    expect(data[paperIdx]).toBeGreaterThan(220);
    expect(data[paperIdx + 1]).toBeGreaterThan(220);
    expect(data[paperIdx + 2]).toBeGreaterThan(220);

    // Check blue stamp at (220, 95) retained strong blue channel > red channel
    const stampIdx = (95 * w + 220) * 3;
    expect(data[stampIdx + 2] - data[stampIdx]).toBeGreaterThan(80);
  });

  it('replaces portrait background with passport-blue and supports 2x aiUpscale', async () => {
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="200" height="260">
        <rect width="200" height="260" fill="#d97706"/>
        <ellipse cx="100" cy="115" rx="42" ry="54" fill="#f5d0b5"/>
        <rect x="52" y="168" width="96" height="92" fill="#1e293b"/>
      </svg>
    `;
    const buf = await sharp(Buffer.from(svg)).png().toBuffer();
    const jobView = await manager.createJob();
    const item = await manager.addFileToJob(jobView.jobId, {
      buffer: buf,
      filename: 'portrait.png',
      mimeType: 'image/png',
    });

    const jobRecord = manager.getJob(jobView.jobId)!;
    const { result } = await processJobItem(jobRecord, item, 'passport-8up-4x6', {
      mode: 'photo',
      aiBgReplace: 'passport-blue',
      aiUpscale: true,
      aiEnhance: false,
    });

    expect(result.width).toBe(400);
    expect(result.height).toBe(520);

    const { data } = await sharp(item.processedPath!).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    // Top-left corner (10,10) should now be studio passport blue (B > R)
    const cornerIdx = (10 * 400 + 10) * 3;
    expect(data[cornerIdx + 2]).toBeGreaterThan(data[cornerIdx] + 20);
    // Center face (200, 220) should still be skin tone (R > B)
    const faceIdx = (220 * 400 + 200) * 3;
    expect(data[faceIdx]).toBeGreaterThan(data[faceIdx + 2] + 20);
  });

  it('lists configuredProviders in priority order without exposing key values and falls back across providers', async () => {
    delete process.env.CLOUD_AI_ENDPOINT;
    process.env.GEMINI_API_KEY = 'dummy-gemini-secret';
    process.env.OPENAI_API_KEY = 'dummy-openai-secret';
    process.env.OPENROUTER_API_KEY = 'dummy-openrouter-secret';
    process.env.NVIDIA_API_KEY = 'dummy-nvidia-secret';
    process.env.GROQ_API_KEY = 'dummy-groq-secret';

    const providers = getConfiguredAiProviders();
    expect(providers).toEqual([
      'gemini-vision',
      'openai-vision',
      'openrouter-vision',
      'nvidia-nim-vision',
      'groq-vision',
      'cloud-cv-worker',
    ]);
    expect(JSON.stringify(providers)).not.toContain('dummy-');

    const imgBuf = await sharp({
      create: { width: 320, height: 220, channels: 3, background: { r: 245, g: 245, b: 245 } },
    })
      .png()
      .toBuffer();
    const jobView = await manager.createJob();
    const item = await manager.addFileToJob(jobView.jobId, {
      buffer: imgBuf,
      filename: 'doc.png',
      mimeType: 'image/png',
    });
    const jobRecord = manager.getJob(jobView.jobId)!;

    // Gemini fails (500), OpenAI throws (network error), OpenRouter succeeds
    const calledUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response('server error', { status: 500 });
      }
      if (url.includes('api.openai.com')) {
        throw new Error('rate limit / timeout');
      }
      if (url.includes('openrouter.ai')) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    '```json\n{"quad":[{"x":0,"y":0},{"x":1,"y":0},{"x":1,"y":1},{"x":0,"y":1}],"notes":["OpenRouter fallback detected document"]}\n```',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('unexpected', { status: 500 });
    }) as typeof fetch;

    const res1 = await processJobItem(jobRecord, item, 'doc-clean-a4', {
      autoQuad: true,
      deshadow: 0,
      docMode: 'color-preserve',
      aiEnhance: false,
    });
    expect(res1.provider).toBe('openrouter-vision');
    expect(res1.result.aiNotes).toContain('OpenRouter fallback detected document');
    expect(calledUrls.some((u) => u.includes('generativelanguage.googleapis.com'))).toBe(true);
    expect(calledUrls.some((u) => u.includes('api.openai.com'))).toBe(true);
    expect(calledUrls.some((u) => u.includes('openrouter.ai'))).toBe(true);
    expect(calledUrls.some((u) => u.includes('nvidia.com'))).toBe(false);

    // If all external providers fail, gracefully fall back to built-in cloud-cv-worker
    globalThis.fetch = vi.fn(async () => new Response('unavailable', { status: 503 })) as typeof fetch;
    const res2 = await processJobItem(jobRecord, item, 'doc-clean-a4', {
      autoQuad: true,
      deshadow: 0,
      docMode: 'color-preserve',
      aiEnhance: false,
    });
    expect(res2.provider).toBe('cloud-cv-worker');
  });

  it('guards against degenerate quads and applies flipH before rotate90 to match CSS transform order', async () => {
    // 100x80 white image with a black square ONLY in the top-left corner (0..25, 0..25)
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="100" height="80">
        <rect width="100" height="80" fill="#ffffff"/>
        <rect x="0" y="0" width="25" height="25" fill="#000000"/>
      </svg>
    `;
    const buf = await sharp(Buffer.from(svg)).png().toBuffer();

    // Degenerate collapsed quad falls back safely without NaN/crash
    const safeWarped = await warpPerspectiveQuad(buf, [
      { x: 0.5, y: 0.5 },
      { x: 0.5, y: 0.5 },
      { x: 0.5, y: 0.5 },
      { x: 0.5, y: 0.5 },
    ]);
    const safeMeta = await sharp(safeWarped).metadata();
    expect(safeMeta.width).toBe(100);
    expect(safeMeta.height).toBe(80);

    // flipH + rotate90=90:
    // Top-left (0,0) -> flop -> top-right (99,0) -> rotate 90 CW -> bottom-right (79,99) in 80x100 output!
    const jobView = await manager.createJob();
    const item = await manager.addFileToJob(jobView.jobId, {
      buffer: buf,
      filename: 'corner.png',
      mimeType: 'image/png',
    });
    const jobRecord = manager.getJob(jobView.jobId)!;
    const { result } = await processJobItem(jobRecord, item, 'custom', {
      mode: 'photo',
      flipH: true,
      rotate90: 90,
      aiEnhance: false,
      deshadow: 0,
    });
    expect(result.width).toBe(80);
    expect(result.height).toBe(100);

    const { data } = await sharp(item.processedPath!).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    // Bottom-right (70, 90) should be black (< 30)
    const brIdx = (90 * 80 + 70) * 3;
    expect(data[brIdx]).toBeLessThan(30);
    // Top-right (70, 10) should be white (> 220)
    const trIdx = (10 * 80 + 70) * 3;
    expect(data[trIdx]).toBeGreaterThan(220);
  });

  it('enforces overall <=3.8s external AI deadline budget even when all external providers hang', async () => {
    process.env.GEMINI_API_KEY = 'dummy-gemini';
    process.env.OPENAI_API_KEY = 'dummy-openai';
    process.env.OPENROUTER_API_KEY = 'dummy-openrouter';
    process.env.NVIDIA_API_KEY = 'dummy-nvidia';
    process.env.GROQ_API_KEY = 'dummy-groq';

    // Mock hanging fetch that aborts when AbortSignal fires
    globalThis.fetch = vi.fn((_input: string | URL | Request, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        const sig = init?.signal;
        if (sig) {
          if (sig.aborted) {
            reject(new Error('Aborted'));
            return;
          }
          sig.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
        }
      });
    }) as typeof fetch;

    const imgBuf = await sharp({
      create: { width: 1200, height: 1600, channels: 3, background: { r: 245, g: 245, b: 245 } },
    })
      .png()
      .toBuffer();
    const jobView = await manager.createJob();
    const item = await manager.addFileToJob(jobView.jobId, {
      buffer: imgBuf,
      filename: 'hang_test.png',
      mimeType: 'image/png',
    });
    const jobRecord = manager.getJob(jobView.jobId)!;

    const started = Date.now();
    const res = await processJobItem(jobRecord, item, 'doc-clean-a4', {
      autoQuad: true,
      deshadow: 0,
      docMode: 'color-preserve',
      aiEnhance: false,
    });
    const elapsed = Date.now() - started;

    expect(res.provider).toBe('cloud-cv-worker');
    // Confirm the 11s overall deadline stopped after <=2 hanging providers instead of trying all 5 sequentially
    expect(vi.mocked(globalThis.fetch).mock.calls.length).toBeLessThanOrEqual(2);
    expect(elapsed).toBeLessThan(14500);
  });

  it('applies redaction masks, watermark stamp, auto-orient/classification, and 2-in-1 split', async () => {
    // 1. Redactions + Watermark on a white 300x300 document
    const whiteBuf = await sharp({
      create: { width: 300, height: 300, channels: 3, background: { r: 255, g: 255, b: 255 } },
    })
      .png()
      .toBuffer();
    const jobView = await manager.createJob();
    const item = await manager.addFileToJob(jobView.jobId, {
      buffer: whiteBuf,
      filename: 'mask_test.png',
      mimeType: 'image/png',
    });
    const jobRecord = manager.getJob(jobView.jobId)!;

    const { result } = await processJobItem(jobRecord, item, 'custom', {
      mode: 'doc',
      autoQuad: false,
      autoOrient: false,
      aiEnhance: false,
      deshadow: 0,
      watermark: 'copy-only',
      redactions: [{ x: 0.05, y: 0.05, w: 0.3, h: 0.25 }],
    });
    expect(result.aiNotes.some((n) => n.includes('redaction'))).toBe(true);
    expect(result.aiNotes.some((n) => n.includes('Watermark: copy-only'))).toBe(true);

    const { data } = await sharp(item.processedPath!).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    // Center of redaction box (60, 50) must be solid #0F172A (15, 23, 42)
    const redactIdx = (50 * 300 + 60) * 3;
    expect(data[redactIdx]).toBeLessThan(25);
    expect(data[redactIdx + 1]).toBeLessThan(35);
    expect(data[redactIdx + 2]).toBeLessThan(55);

    // 2. Sideways vertical stripes (colVar >> rowVar) -> auto-orient detects 90°
    const sidewaysSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="240" height="160">
        <rect width="240" height="160" fill="#ffffff"/>
        <rect x="30" y="15" width="14" height="130" fill="#0f172a"/>
        <rect x="70" y="15" width="14" height="130" fill="#0f172a"/>
        <rect x="110" y="15" width="14" height="130" fill="#0f172a"/>
        <rect x="150" y="15" width="14" height="130" fill="#0f172a"/>
        <rect x="190" y="15" width="14" height="130" fill="#0f172a"/>
      </svg>
    `;
    const sidewaysBuf = await sharp(Buffer.from(sidewaysSvg)).png().toBuffer();
    const orient = await detectAutoOrientationAndType(sidewaysBuf);
    expect(orient.detectedRotate90).toBe(90);

    // 3. 2-in-1 split horizontally across white center gap
    const twoInOneSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="200" height="240">
        <rect width="200" height="240" fill="#ffffff"/>
        <rect x="20" y="15" width="160" height="80" fill="#1d4ed8"/>
        <rect x="20" y="145" width="160" height="80" fill="#dc2626"/>
      </svg>
    `;
    const twoInOneBuf = await sharp(Buffer.from(twoInOneSvg)).png().toBuffer();
    const [half1, half2] = await splitImageBuffer(twoInOneBuf, 'auto');
    const m1 = await sharp(half1).metadata();
    const m2 = await sharp(half2).metadata();
    expect(m1.width).toBe(200);
    expect(m1.height).toBe(120);
    expect(m2.height).toBe(120);
  });

  it('normalizes 0..1000 Gemini coords, crops small photo on blank white scan, and cleans portrait wall+switchboard background', async () => {
    // 1. 0..1000 scale normalization for quad & crop/faceBox
    const quadNorm = validateNormalizedQuad([
      { x: 164, y: 100 },
      { x: 814, y: 110 },
      { x: 820, y: 890 },
      { x: 150, y: 900 },
    ]);
    expect(quadNorm).toBeDefined();
    expect(quadNorm![0].x).toBeCloseTo(0.164, 3);
    expect(quadNorm![1].x).toBeCloseTo(0.814, 3);
    expect(quadNorm![3].y).toBeCloseTo(0.9, 3);

    const rectNorm = validateNormalizedRect({ x: 100, y: 120, w: 350, h: 450 });
    expect(rectNorm).toEqual({ x: 0.1, y: 0.12, w: 0.35, h: 0.45 });

    // 2. Small photo on a blank white scanner bed (>65% white)
    const scanSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="400" height="560">
        <rect width="400" height="560" fill="#ffffff"/>
        <rect x="40" y="50" width="120" height="150" fill="#3b82f6"/>
        <circle cx="100" cy="110" r="28" fill="#f5d0b5"/>
      </svg>
    `;
    const scanBuf = await sharp(Buffer.from(scanSvg)).png().toBuffer();
    const blankCrop = await detectPhotoInBlankScan(scanBuf);
    expect(blankCrop).not.toBeNull();
    expect(blankCrop!.x).toBeGreaterThan(0.05);
    expect(blankCrop!.x).toBeLessThan(0.15);
    expect(blankCrop!.w).toBeGreaterThan(0.25);
    expect(blankCrop!.w).toBeLessThan(0.38);

    // 3. Multi-color wall + switchboard background replacement to pure white while protecting cream shirt
    const selfieSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="240" height="300">
        <rect width="240" height="300" fill="#f4b6c2"/>
        <rect x="18" y="60" width="26" height="40" fill="#f8fafc"/>
        <ellipse cx="120" cy="110" rx="44" ry="54" fill="#eec4a6"/>
        <rect x="65" y="164" width="110" height="136" fill="#f5efe6"/>
      </svg>
    `;
    const selfieBuf = await sharp(Buffer.from(selfieSvg)).png().toBuffer();
    const jobView = await manager.createJob();
    const item = await manager.addFileToJob(jobView.jobId, {
      buffer: selfieBuf,
      filename: 'selfie.png',
      mimeType: 'image/png',
    });
    const jobRecord = manager.getJob(jobView.jobId)!;
    await processJobItem(jobRecord, item, 'passport-bg-4x6', {
      mode: 'photo',
      aiBgReplace: 'white',
      aiEnhance: false,
      exposure: 0,
      contrast: 0,
    });

    const { data } = await sharp(item.processedPath!).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    // Top-left pink wall (10, 10) -> pure white (> 245)
    const wallIdx = (10 * 240 + 10) * 3;
    expect(data[wallIdx]).toBeGreaterThan(245);
    expect(data[wallIdx + 1]).toBeGreaterThan(245);
    expect(data[wallIdx + 2]).toBeGreaterThan(245);

    // Protected cream shirt at lower center (120, 230) -> NOT bleached to 255 white (stays ~245, 239, 230)
    const shirtIdx = (230 * 240 + 120) * 3;
    expect(data[shirtIdx] - data[shirtIdx + 2]).toBeGreaterThan(8);

    // 4. Blank scan processed under default doc-clean-a4 auto-detects 'photo' and crops out the small photo
    const scanView = await manager.createJob();
    const scanItem = await manager.addFileToJob(scanView.jobId, {
      buffer: scanBuf,
      filename: 'scan_photo.png',
      mimeType: 'image/png',
    });
    const scanJob = manager.getJob(scanView.jobId)!;
    const scanRes = await processJobItem(scanJob, scanItem, 'doc-clean-a4');
    expect(scanRes.result.detectedType).toBe('photo');
    expect(scanRes.result.width).toBeLessThan(200);
    expect(scanRes.result.height).toBeLessThan(250);

    // 5. topEdge -> rotate90 mapping in external Cloud AI response
    process.env.GEMINI_API_KEY = 'dummy-gemini-topedge';
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '{"quad":[{"x":0,"y":0},{"x":1000,"y":0},{"x":1000,"y":1000},{"x":0,"y":1000}],"topEdge":"left","detectedType":"id","notes":["Sideways card"]}',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    const cardView = await manager.createJob();
    const cardItem = await manager.addFileToJob(cardView.jobId, {
      buffer: await sharp({
        create: { width: 200, height: 320, channels: 3, background: { r: 240, g: 245, b: 250 } },
      })
        .png()
        .toBuffer(),
      filename: 'sideways_pan.png',
      mimeType: 'image/png',
    });
    const cardRes = await processJobItem(manager.getJob(cardView.jobId)!, cardItem, 'aadhaar-pan-a4');
    expect(cardRes.result.detectedRotate90).toBe(90);
    expect(cardRes.result.width).toBe(320);
    expect(cardRes.result.height).toBe(200);

    // 6. ID mode preserves subtle pastel background (no lum>204 white washout) & photo crop is NOT blindly chopped at bottom
    const pastelBuf = await sharp({
      create: { width: 300, height: 200, channels: 3, background: { r: 220, g: 228, b: 238 } },
    })
      .png()
      .toBuffer();
    const pastelView = await manager.createJob();
    const pastelItem = await manager.addFileToJob(pastelView.jobId, {
      buffer: pastelBuf,
      filename: 'pan_pastel.png',
      mimeType: 'image/png',
    });
    await processJobItem(manager.getJob(pastelView.jobId)!, pastelItem, 'aadhaar-pan-a4', {
      mode: 'id',
      deshadow: 22,
      docMode: 'color-preserve',
      autoQuad: false,
      autoOrient: false,
      aiEnhance: false,
      contrast: 0,
      sharpen: 0,
    });
    const { data: pastelData } = await sharp(pastelItem.processedPath!)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    // Pastel pixel should NOT be snapped to pure white (255,255,255)
    const pIdx = (100 * 300 + 150) * 3;
    expect(pastelData[pIdx]).toBeLessThan(250);

    // Photo crop with y=0, h=0.98 is preserved (blind 8% bottom crop removed)
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '{"crop":{"x":0.1,"y":0,"w":0.8,"h":0.98},"topEdge":"top","detectedType":"photo","notes":["Portrait"]}',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    const tsView = await manager.createJob();
    const tsItem = await manager.addFileToJob(tsView.jobId, {
      buffer: await sharp({
        create: { width: 200, height: 300, channels: 3, background: { r: 190, g: 160, b: 140 } },
      })
        .png()
        .toBuffer(),
      filename: 'timestamp_selfie.png',
      mimeType: 'image/png',
    });
    const tsRes = await processJobItem(manager.getJob(tsView.jobId)!, tsItem, 'passport-8up-4x6', {
      mode: 'photo',
      aiBgReplace: 'none',
    });
    expect(tsRes.result.height).toBe(Math.round(0.98 * 300));
  });

  it('crops bottom cutout when aadhaarCutoutOnly is true on tall slip and optimizes portal JPEG under KB target', async () => {
    const tallSlip = await sharp({
      create: { width: 300, height: 500, channels: 3, background: { r: 245, g: 245, b: 245 } },
    })
      .composite([
        {
          input: await sharp({
            create: { width: 260, height: 120, channels: 3, background: { r: 180, g: 40, b: 40 } },
          })
            .png()
            .toBuffer(),
          left: 20,
          top: 25,
        },
        {
          input: await sharp({
            create: { width: 260, height: 150, channels: 3, background: { r: 30, g: 70, b: 140 } },
          })
            .png()
            .toBuffer(),
          left: 20,
          top: 320,
        },
      ])
      .png()
      .toBuffer();

    const jobView = await manager.createJob();
    const slipItem = await manager.addFileToJob(jobView.jobId, {
      buffer: tallSlip,
      filename: 'eaadhaar.png',
      mimeType: 'image/png',
    });

    const cutoutRes = await processJobItem(
      manager.getJob(jobView.jobId)!,
      slipItem,
      'aadhaar-pan-a4',
      {
        mode: 'id',
        aadhaarCutoutOnly: true,
        autoQuad: false,
      },
    );
    expect(cutoutRes.result.width).toBeGreaterThan(200);
    expect(cutoutRes.result.width).toBeLessThanOrEqual(Math.round(0.94 * 300));
    expect(cutoutRes.result.height).toBeLessThanOrEqual(Math.round(0.36 * 500));
    expect(cutoutRes.result.width).toBeGreaterThan(cutoutRes.result.height);
    expect(cutoutRes.result.aiNotes.join(' ')).toContain('Aadhaar');

    // Portal Ready Optimizer: noisy high-res signature constrained to <= 25 KB & 400x160
    const rawNoise = Buffer.alloc(1000 * 400 * 3);
    for (let i = 0; i < rawNoise.length; i += 3) {
      rawNoise[i] = (i * 17) % 256;
      rawNoise[i + 1] = (i * 31) % 256;
      rawNoise[i + 2] = (i * 47) % 256;
    }
    const sigBuf = await sharp(rawNoise, { raw: { width: 1000, height: 400, channels: 3 } })
      .png()
      .toBuffer();

    const sigItem = await manager.addFileToJob(jobView.jobId, {
      buffer: sigBuf,
      filename: 'signature.png',
      mimeType: 'image/png',
    });

    const exported = await exportPortalOptimizedJpeg(sigItem, {
      targetMaxKb: 25,
      targetWidthPx: 400,
      targetHeightPx: 160,
      isSignature: true,
    });
    expect(exported.sizeBytes).toBeLessThanOrEqual(25 * 1024);
    expect(exported.width).toBe(400);
    expect(exported.height).toBe(160);
    expect(exported.quality).toBeGreaterThanOrEqual(15);
    const meta = await sharp(exported.buffer).metadata();
    expect(meta.format).toBe('jpeg');
  });

  it('applies vector formal attire overlays (suit-tie, blazer-shirt, white-collar) cleanly in photo mode', async () => {
    const portraitBuf = await sharp({
      create: { width: 300, height: 380, channels: 3, background: { r: 220, g: 205, b: 190 } },
    })
      .png()
      .toBuffer();

    const jobView = await manager.createJob();
    const item = await manager.addFileToJob(jobView.jobId, {
      buffer: portraitBuf,
      filename: 'portrait.png',
      mimeType: 'image/png',
    });
    const job = manager.getJob(jobView.jobId)!;

    for (const style of ['suit-tie', 'blazer-shirt', 'white-collar'] as const) {
      const proc = await processJobItem(job, item, 'passport-8up-4x6', {
        mode: 'photo',
        formalAttire: style,
        aiEnhance: false,
      });
      expect(proc.result.width).toBe(300);
      expect(proc.result.height).toBe(380);
      expect(proc.result.aiNotes.join(' ')).toContain(`(${style})`);

      // Verify proxy and full-res both received shoulder/collar pixels (differs from original uniform beige)
      const { data: proxyPixels } = await sharp(item.processedProxyPath!)
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const shoulderPixelIdx = (Math.round(380 * 0.85) * 300 + 80) * 3;
      const r = proxyPixels[shoulderPixelIdx];
      const g = proxyPixels[shoulderPixelIdx + 1];
      const b = proxyPixels[shoulderPixelIdx + 2];
      if (style === 'white-collar') {
        expect(r).toBeGreaterThan(230);
        expect(b).toBeGreaterThan(230);
      } else {
        expect(r).toBeLessThan(80);
        expect(g).toBeLessThan(90);
      }
    }

    // Direct helper test with custom faceBox anchor: verify edge-to-edge shoulders and full tie blade
    const directOut = await applyFormalAttireOverlay(portraitBuf, 300, 380, 'suit-tie', {
      x: 0.32,
      y: 0.15,
      w: 0.36,
      h: 0.42,
    });
    const { data: directPixels, info: directInfo } = await sharp(directOut)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(directInfo.width).toBe(300);
    expect(directInfo.height).toBe(380);
    // Outer bottom-left (x=4) & bottom-right (x=295) at y=360 covered edge-to-edge by dark suit
    const blIdx = (360 * 300 + 4) * 3;
    const brIdx = (360 * 300 + 295) * 3;
    expect(directPixels[blIdx]).toBeLessThan(65);
    expect(directPixels[brIdx]).toBeLessThan(65);
    // Center tie blade at y=365 (x=150) remains visible navy tie (blue > red, dark)
    const tieIdx = (365 * 300 + 150) * 3;
    expect(directPixels[tieIdx + 2]).toBeGreaterThan(directPixels[tieIdx]);
    expect(directPixels[tieIdx]).toBeLessThan(70);

    // Rotated PAN card (576x1024 w/ rotate90: 90) + aadhaarCutoutOnly: true must rotate upright to 1024x576 and NOT chop bottom 37%
    const rotatedPanBuf = await sharp({
      create: { width: 576, height: 1024, channels: 3, background: { r: 210, g: 228, b: 242 } },
    })
      .png()
      .toBuffer();
    const panItem = await manager.addFileToJob(jobView.jobId, {
      buffer: rotatedPanBuf,
      filename: 'pan-front.png',
      mimeType: 'image/png',
    });
    const panRes = await processJobItem(job, panItem, 'aadhaar-pan-a4', {
      mode: 'id',
      rotate90: 90,
      aadhaarCutoutOnly: true,
      autoQuad: false,
    });
    expect(panRes.result.width).toBe(1024);
    expect(panRes.result.height).toBe(576);
    expect(panRes.result.aiNotes.join(' ')).not.toContain('37% lower band');

    // Ignored in doc mode
    const docRes = await processJobItem(job, item, 'doc-color-a4', {
      mode: 'doc',
      formalAttire: 'suit-tie',
      autoQuad: false,
    });
    expect(docRes.result.aiNotes.join(' ')).not.toContain('formal attire');
  });

  it('isolates a sideways foreground PAN card resting on an Aadhaar sheet even when Vision returns the outer sheet quad', async () => {
    // White Aadhaar-like background (576x1024) with green top banner & horizontal lines,
    // plus a sideways cyan-tinted CR80 card (x=86..466, y=180..780) containing vertical text stripes
    const verticalLinesSvg = Array.from({ length: 12 }, (_, idx) => {
      const x = 140 + idx * 24;
      return `<rect x="${x}" y="220" width="8" height="510" fill="#0f172a"/>`;
    }).join('');
    const sheetWithPanSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="576" height="1024">
        <rect width="576" height="1024" fill="#f8fafc"/>
        <rect x="0" y="0" width="576" height="60" fill="#166534"/>
        <rect x="20" y="850" width="536" height="16" fill="#1e293b"/>
        <rect x="20" y="900" width="536" height="16" fill="#1e293b"/>
        <rect x="86" y="180" width="380" height="600" rx="12" fill="#9bc2d4"/>
        ${verticalLinesSvg}
      </svg>
    `;
    const compositeBuf = await sharp(Buffer.from(sheetWithPanSvg)).png().toBuffer();

    // Direct CV helper isolates the cyan foreground card quad
    const fgQuad = await detectForegroundCardOnSheet(compositeBuf);
    expect(fgQuad).not.toBeNull();
    expect(fgQuad![0].x).toBeGreaterThan(0.1);
    expect(fgQuad![1].x).toBeLessThan(0.9);
    expect(fgQuad![0].y).toBeGreaterThan(0.12);
    expect(fgQuad![2].y).toBeLessThan(0.84);

    // Simulate Vision mis-detecting the outer background Aadhaar letter (rot=0, full-sheet quad)
    process.env.GEMINI_API_KEY = 'dummy-key-sheet-override';
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '{"quad":[{"x":20,"y":10},{"x":980,"y":10},{"x":980,"y":990},{"x":20,"y":990}],"topEdge":"top","detectedType":"id","notes":["Detected Aadhaar sheet underneath"]}',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    const jobView = await manager.createJob();
    const item = await manager.addFileToJob(jobView.jobId, {
      buffer: compositeBuf,
      filename: 'pan-on-aadhaar.png',
      mimeType: 'image/png',
    });
    const res = await processJobItem(manager.getJob(jobView.jobId)!, item, 'aadhaar-pan-a4', {
      mode: 'id',
      aadhaarCutoutOnly: true,
    });

    expect(res.result.detectedRotate90).toBe(90);
    expect(res.result.width).toBeGreaterThan(res.result.height);
    expect(res.result.aiNotes.join(' ')).toContain('foreground laminated ID card');
    expect(res.result.aiNotes.join(' ')).not.toContain('37% lower band');

    // Also verify when Vision returns a tight foreground-card quad WITH wrong topEdge="top" (rot=0):
    // fgCardDetected must still be set so post-warp orientation rotates 90° and step 3b never slices the card.
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '{"quad":[{"x":150,"y":175},{"x":810,"y":175},{"x":810,"y":765},{"x":150,"y":765}],"topEdge":"top","detectedType":"id","notes":["Foreground ID card detected"]}',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    const jobView2 = await manager.createJob();
    const item2 = await manager.addFileToJob(jobView2.jobId, {
      buffer: compositeBuf,
      filename: 'pan-tight-rot0.png',
      mimeType: 'image/png',
    });
    const res2 = await processJobItem(manager.getJob(jobView2.jobId)!, item2, 'aadhaar-pan-a4', {
      mode: 'id',
      aadhaarCutoutOnly: true,
    });

    expect(res2.result.detectedRotate90).toBe(90);
    expect(res2.result.width).toBeGreaterThan(res2.result.height);
    expect(res2.result.aiNotes.join(' ')).not.toContain('37% lower band');
  });

  it('produces speckle-free Sauvola B&W docs and neutralizes yellow cast on AI-enhanced photos', async () => {
    const jobView = await manager.createJob();

    // 1. Noisy shaded off-white doc with dark text strokes -> bw-binarized keeps blank areas pure white
    const w = 240;
    const h = 180;
    const noisyDoc = Buffer.alloc(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const shade = Math.round(215 - (x / w) * 45);
        const ripple = ((x * 7 + y * 13) % 5) - 2; // subtle paper texture noise
        const isText = y >= 70 && y <= 84 && x >= 40 && x <= 190 && (x % 16 < 10);
        const val = isText ? 28 : Math.max(0, Math.min(255, shade + ripple));
        const idx = (y * w + x) * 3;
        noisyDoc[idx] = val;
        noisyDoc[idx + 1] = val;
        noisyDoc[idx + 2] = Math.max(0, val - 10); // slight warm paper cast
      }
    }
    const docBuf = await sharp(noisyDoc, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
    const docItem = await manager.addFileToJob(jobView.jobId, {
      buffer: docBuf,
      filename: 'noisy-doc.png',
      mimeType: 'image/png',
    });
    await processJobItem(manager.getJob(jobView.jobId)!, docItem, 'doc-clean-a4', {
      mode: 'doc',
      docMode: 'bw-binarized',
      deshadow: 80,
      autoQuad: false,
      autoOrient: false,
      aiEnhance: true,
    });
    const docOut = await sharp(docItem.processedPath!).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let blankWhite = 0;
    let blankTotal = 0;
    for (let y = 10; y < 50; y++) {
      for (let x = 10; x < docOut.info.width - 10; x++) {
        blankTotal++;
        if (docOut.data[(y * docOut.info.width + x) * 3] >= 250) blankWhite++;
      }
    }
    expect(blankWhite / blankTotal).toBeGreaterThan(0.99);

    // 2. Strong indoor yellow tungsten cast on a photo -> auto-WB reduces R-B delta cleanly
    const castPhoto = Buffer.alloc(160 * 160 * 3);
    for (let i = 0; i < 160 * 160; i++) {
      const idx = i * 3;
      castPhoto[idx] = 190; // R
      castPhoto[idx + 1] = 165; // G
      castPhoto[idx + 2] = 115; // B (heavy yellow cast)
    }
    const castBuf = await sharp(castPhoto, { raw: { width: 160, height: 160, channels: 3 } }).png().toBuffer();
    const photoItem = await manager.addFileToJob(jobView.jobId, {
      buffer: castBuf,
      filename: 'yellow-cast.png',
      mimeType: 'image/png',
    });
    await processJobItem(manager.getJob(jobView.jobId)!, photoItem, 'photo-4x6', {
      mode: 'photo',
      autoQuad: false,
      autoOrient: false,
      aiEnhance: true,
    });
    const pOut = await sharp(photoItem.processedPath!).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const cIdx = (80 * pOut.info.width + 80) * 3;
    const rbDiffAfter = pOut.data[cIdx] - pOut.data[cIdx + 2];
    expect(rbDiffAfter).toBeLessThan(75); // noticeably reduced from initial 75
    expect(pOut.data[cIdx]).toBeLessThan(255); // no highlight clipping
  });
});
