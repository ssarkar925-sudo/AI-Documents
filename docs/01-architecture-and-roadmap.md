# DocPrint Studio — Cloud AI Architecture & Build Roadmap

## 1. Product Overview & Core Capabilities

**DocPrint Studio** is a **cloud-powered web application** built for print shops, copy centers, and customer service counters. Staff operate it in any modern desktop browser using a bright, **light-only UI** engineered for high legibility at well-lit shop counters, while cloud API and GPU workers handle heavy AI document cleanup, photo enhancement, and exact 300 DPI sheet imposition.

### Core Capabilities

1. **Customer Document Processing (Cloud AI)**
   - **Browser & Mobile Intake**: Drag-and-drop, file picker, `Ctrl+V` clipboard paste, **Mobile QR / One-Time Upload Link** (lets walk-in customers upload original uncompressed files straight from their phone), PDF upload, and optional lightweight web-scan bridge (Phase 3).
   - **AI Geometry & Cleanup**: Cloud AI 4-corner document detection with manual quad handles, perspective deskew/dewarp, AI shadow & uneven-lighting removal, glare suppression, text-restoration sharpening, and output modes:
     - **B&W Binarized** (adaptive threshold for crisp text & forms)
     - **Clean Grayscale** (preserves pencil/stamp shading on clean white paper)
     - **Color-Preserve** (neutralizes grey/yellow paper cast while keeping signatures, stamps, and colored seals vivid)
   - **ID Card Front + Back**: Two-slot workflow that aligns and merges front and back captures onto one sheet at exact physical ISO/IEC 7810 ID-1 / CR80 dimensions (`85.60 × 53.98 mm`).

2. **Photo Processing (Cloud AI)**
   - **Cropping & Framing**: Freeform and aspect-locked crops (`4:6`, `5:7`, `1:1`, `35:45`, custom mm/in), micro-straighten rotation (`±15°`), 90° rotate/flip, and AI face/eye-line guides for passport and visa photos.
   - **Color & Tone Adjustments**: Non-destructive exposure, brightness, contrast, white balance (temperature/tint), saturation, and vibrance.
   - **AI Enhancement**: Unsharp mask sharpening, AI denoising, AI low-res super-resolution upscaling & face restoration, and AI portrait segmentation for background cleanup or solid-color replacement (white, light gray, passport blue).

3. **1-Click Ready-to-Print & Sheet Imposition**
   - **True-Scale 300 DPI Layout Engine**: Server-side imposition at exact physical dimensions on `A4`, `4×6 in`, `5×7 in`, and `Letter` sheets.
   - **Multi-Up Grids & Helpers**: Automatic packing (e.g., 8-up `35×45 mm` passport photos on `4×6`, 6-up `2×2 in` US passport photos on `5×7` or 8-up on `A4`/`Letter`, Front+Back ID cards on `A4` or `4×6`), configurable gutters, printer safe margins, bleed (`0–3 mm`), and vector corner crop marks / dashed cut lines.
   - **Direct Browser Print & Export**: 1-click print-ready 300 DPI PDF (with exact `MediaBox` and vector cut marks) delivered to the browser's native print dialog (`Actual Size / 100%` workflow), plus 300 DPI sRGB JPEG export.

---

## 2. Recommended Tech Stack & UI Theme

The stack delivers **zero heavy desktop install** for shop PCs, **elastic cloud GPU AI acceleration**, **short-lived encrypted cloud privacy**, and **deterministic 300 DPI PDF/JPEG output**.

### 2.1 UI Theme Policy: Light-Only Design
- **Strictly Light-Only Theme (No Dark Mode)**: White paper-like canvas (`#FFFFFF`), light neutral workspace panels (`#F8FAFC` / `#F1F5F9`), crisp subtle borders (`#CBD5E1`), and high-contrast dark ink typography (`#0F172A`).
- **Rationale**: Print-shop counters sit under bright overhead lighting, and operators evaluate white paper backgrounds, shadow removal, and print margins—dark UI surrounds distort perceived brightness and paper whiteness. No dark mode toggle or dark surfaces will be shipped.

### 2.2 Cloud & Web Technology Stack

| Layer | Technology Choice | Rationale |
| :--- | :--- | :--- |
| **Web Frontend** | **React + TypeScript + Tailwind CSS (Light-Only tokens) + Konva.js (HTML5 Canvas)** | Zero installation; runs in Chrome/Edge on any Windows shop PC. Konva handles smooth pan/zoom, 4-corner perspective pins, crop boxes, and before/after split overlays on proxy images. |
| **API Gateway & Realtime** | **Node.js (Fastify/NestJS) or Python (FastAPI)** + **WebSockets / SSE** + **Redis** | Manages shop auth, presigned upload URLs, job recipe state, and real-time job progress streaming from cloud workers to the browser. |
| **Cloud Image & AI Workers** | **Python + OpenCV + PyTorch / ONNX Runtime (CUDA / TensorRT)** on autoscaling GPU/CPU pools | Splits lightweight ops (crop, tone, imposition) onto low-cost CPU workers and routes heavy AI tasks to GPU workers: **BiRefNet / RMBG** (background removal), **YuNet / RetinaFace** (passport landmarks), **DocShadow / U-Net** (shadow & glare removal), **Real-ESRGAN / CodeFormer** (upscale & face clarity). |
| **PDF & Imposition Engine** | **PDFium (`pypdfium2`)** for PDF input + **ReportLab / PyMuPDF / Krilla** for 300 DPI PDF output | Server-side 300 DPI rasterization of customer PDFs; deterministic vector PDF output (`1 pt = 1/72 in`) embedding 300 DPI sRGB images + `0.25 pt` vector cut marks, ensuring exact physical scaling regardless of browser quirks. |
| **Ephemeral Cloud Storage** | **S3-compatible Object Storage (AWS S3 / Cloudflare R2)** with **SSE-KMS / AES-256** | Direct browser/phone presigned uploads avoid API bottlenecks; strict per-job prefix (`tmp-jobs/<shop-id>/<job-id>/`) with hard **30-minute TTL lifecycle deletion** and instant `End & Wipe` purge. |
| **Shop Config DB** | **PostgreSQL** | Stores shop accounts, saved custom presets, and per-printer calibration offsets only. **Zero customer images or PII stored in the database.** |
| **Scanner Intake (Ph. 3)** | **Mobile QR Upload (Ph. 1)** + **Optional Lightweight Web-Scan Bridge (Localhost WIA/TWAIN agent)** | Walk-in customers scan a QR code for instant phone upload; shops with USB flatbed/ADF scanners use a tiny signed localhost bridge that pushes scans directly into the browser session over HTTPS/WSS. |

---

## 3. System Architecture & Cloud Processing Pipeline

### 3.1 Component Architecture

```text
+-------------------------------------------------------------------------+
|  Browser Web App (React + Tailwind Light-Only Theme + Konva Canvas)     |
|  - Intake (Drop / Paste / QR Mobile Upload) | Before/After & Crop Pins  |
|  - 1-Click Presets | Live Proxy Preview | 300 DPI PDF Print Dialog      |
+--------------------+----------------------------------+-----------------+
                     | HTTPS / WSS (JSON Recipe + Presigned URLs)
+--------------------v----------------------------------v-----------------+
|  Cloud API & Job Orchestrator (FastAPI/Node + Redis Queue + Postgres)   |
|  - Auth & Shop Presets | QR Session Tokens | TTL Privacy Sweeper        |
+--------------------+----------------------------------+-----------------+
                     |                                  |
     +---------------v---------------+  +---------------v---------------+
     | Cloud CPU Workers             |  | Cloud GPU AI Workers          |
     | - PDFium 300 DPI Rasterize    |  | - AI Quad / Shadow / Glare    |
     | - Tone/Color, Crop, 300 DPI   |  | - AI Background Replace       |
     |   PDF/JPEG Sheet Imposition   |  | - AI Upscale & Face Clarity   |
     +---------------+---------------+  +---------------+---------------+
                     |                                  |
                     +----------------+-----------------+
                                      |
                     +----------------v-----------------+
                     | Encrypted Ephemeral Object Store |
                     | (AES-256, 30-min TTL, Instant    |
                     |  End & Wipe Purge)               |
                     +----------------------------------+
```

### 3.2 Dual-Resolution Cloud Pipeline

Every edit is stored as a declarative **JSON `PipelineRecipe`** with normalized `[0.0–1.0]` coordinates:
- **Interactive Preview Path**: On intake, the cloud worker generates a `<= 2048 px` WebP/JPEG working proxy (plus cached AI alpha/shadow masks when AI presets are run). The browser displays the cloud-processed proxy on a Konva canvas (with instantaneous CSS/Canvas display preview during slider drags, synced immediately to authoritative cloud worker renders via WebSocket in `~0.3–1.5 s`).
- **Print/Export Path**: At `Print Now` or `Export PDF/JPG`, the cloud worker replays the exact `PipelineRecipe` on the full-resolution source file in object storage and returns a signed, short-lived 300 DPI PDF/JPEG URL.

### 3.3 Five-Stage Processing Pipeline

1. **Stage 1 — Cloud Intake & Normalization**
   - Client uploads directly to encrypted object storage via presigned URL (supporting Drag & Drop, File Picker, `Ctrl+V` paste, and **Mobile QR Upload** where a one-time token lets the customer's phone upload straight to the active job without messaging-app compression).
   - Cloud worker decodes JPEG/PNG/WebP/TIFF/HEIC or rasterizes PDF at 300 DPI via PDFium, applies EXIF orientation, converts to 8-bit sRGB, and computes effective DPI vs target output size to drive the **Resolution Readiness Badge** (`OK >= 250 DPI`, `Warn 150–249 DPI`, `Low < 150 DPI`).

2. **Stage 2 — Auto-Detect, Crop & Geometry**
   - **Document Path**: Cloud AI / edge-contour quad detector identifies the 4 document corners and applies perspective homography (`warpPerspective`) to deskew and estimate paper aspect ratio. Normalized corner pins are returned to the Konva canvas for instant manual adjustment.
   - **Photo Path**: Cloud face/eye landmark detector (YuNet/RetinaFace) auto-centers head height and eye-line inside passport templates (`35×45 mm` or `2×2 in`), or applies aspect-locked crop + micro-straighten (`±15°`) + 90° rotate/flip.

3. **Stage 3 — Cloud AI Adjust & Enhance**
   - **Document Enhancement Branch**:
     - *AI Shadow & Glare Removal*: Cloud illumination-normalization / neural de-shadowing removes harsh phone shadows, creases, and flash glare while preserving stroke edges.
     - *Output Mode*: `Color-Preserve` (white-balances paper to `#FFFFFF` while keeping blue/red ink, stamps, and signatures vivid), `Clean Grayscale` (luminance cleanup), or `B&W Binarized` (adaptive thresholding for crisp text).
   - **Photo Enhancement Branch**:
     - Exposure, Brightness, Contrast, White Balance (Temp/Tint), Saturation/Vibrance -> Denoise & Unsharp Mask -> Optional **Cloud AI Background Removal/Replacement** (white, light gray, passport blue) and optional **Cloud AI Upscale & Face Clarity** (flagged with a compliance warning for official biometric prints).

4. **Stage 4 — Print Sheet Imposition (Server-Side 300 DPI Engine)**
   - **Paper & Grid Math**: Renders exact pixel canvases at 300 DPI (`px = round(inches * 300)`) and exact PDF `MediaBox` dimensions in points (`pt = inches * 72`).

   | Paper Format | Physical Size | 300 DPI Pixel Canvas | Typical Use |
   | :--- | :--- | :--- | :--- |
   | **A4** | `210.0 × 297.0 mm` (`8.27 × 11.69 in`) | `2480 × 3508 px` | Documents, ID Card Front+Back, multi-up sheets |
   | **4×6 in** | `101.6 × 152.4 mm` (`4.00 × 6.00 in`) | `1200 × 1800 px` | Single photo, 8-up `35×45 mm` passport |
   | **5×7 in** | `127.0 × 177.8 mm` (`5.00 × 7.00 in`) | `1500 × 2100 px` | Portrait prints, 6-up `2×2 in` (`3×2`) US passport |
   | **Letter** | `215.9 × 279.4 mm` (`8.50 × 11.00 in`) | `2550 × 3300 px` | North American documents, 8-up `2×2 in` passport & multi-up layouts |

   - **Standard Slot & Preset Alignment**:
     - `Doc Clean A4`: AI deskew + shadow removal + Grayscale / Adaptive B&W, fit within A4 safe margins (`5 mm` default).
     - `Doc Clean A4 (Color)`: Same AI deskew + shadow removal + white-point balance in `Color-Preserve` mode to keep colored ink, signatures, and stamps crisp.
     - `ID Card Front+Back on A4` / `on 4x6`: Two slots (`front`, `back`) each rendered at exact ISO ID-1 / CR80 `85.60 × 53.98 mm` (`1011 × 638 px` @ 300 DPI), stacked vertically centered with `10 mm` gap on A4 (`5 mm` safe margin) or compactly on `4×6` (`4 mm` safe margin) with `0.25 pt` corner cut marks.
     - `Passport 8-up on 4x6`: `35 × 45 mm` (`413 × 531 px` @ 300 DPI) packed `4 cols × 2 rows` on landscape `4×6` (`152.4 × 101.6 mm` — total grid `144.5 × 91.5 mm` with `1.5 mm` gutters, leaving `~4.0 mm` H / `~5.0 mm` V safe margins) with dashed/corner cut lines. *(Switching to US `2×2 in` (`50.8 × 50.8 mm`) auto-switches the sheet to `5×7` (`177.8 × 127.0 mm`) for `3 × 2 = 6-up` (`155.4 × 103.1 mm` with `1.5 mm` gutters, leaving `~11.2 mm` H / `~12.0 mm` V safe margins), or `A4`/`Letter` for `8-up`.)*
     - `Photo Enhance 4x6`: AI exposure/WB/vibrance balance, denoise + mild sharpen, `4:6` Fit or Fill toggle with borderless (`+2 mm` bleed) or `3 mm` white border option.
     - `Custom Crop & Print`: User-defined crop, single or `N`-up grid (`1, 2, 4, 6, 8, 9`) on `A4`, `Letter`, `4×6`, or `5×7` with configurable margins (`0–15 mm`), bleed, and cut marks.

5. **Stage 5 — Browser Print & Export**
   - **1-Click Browser Print**: Streams the generated 300 DPI exact-MediaBox PDF into a dedicated hidden PDF viewer / print iframe and invokes the browser print dialog with `@page` sizing (`margin: 0`) and an operator reminder/preset to select `Actual Size / 100%` (plus optional silent local print-bridge support in Phase 3).
   - **Print-Ready PDF**: Exact-dimension PDF (`MediaBox` = paper size in pt) containing 300 DPI sRGB images + `0.25 pt` vector crop/cut marks.
   - **Print-Ready JPEG**: sRGB JPEG (Quality 95) with explicit JFIF `300 × 300 DPI` metadata headers.

---

## 4. Full Phased Build Roadmap (Cloud Web App)

### Phase 1: Cloud Web MVP & 1-Click 300 DPI Print (Weeks 1–4)
**Goal**: Live cloud web app with light-only counter UI, browser/QR intake, manual crop & core cleanup, ID front+back merging, 300 DPI PDF/JPEG generation, and strict cloud PII TTL cleanup.

- **Milestones & Deliverables**
  - **M1.1 Web Shell & Ephemeral Cloud Storage**: React + Tailwind **light-only** workspace, shop auth, presigned S3/R2 uploads (drag-drop, file picker, `Ctrl+V` paste, JPEG/PNG/WebP/TIFF/single-page PDF), **Mobile QR Upload** link, plus `End & Wipe` (`Ctrl+Shift+W`) immediate purge API and 30-min S3 lifecycle TTL rule.
  - **M1.2 Canvas & Geometry**: Non-destructive JSON `PipelineRecipe`, interactive 4-corner manual perspective pins + aspect-locked crop frame, `±15°` micro-straighten, `90°` rotate, live Before/After split view on `2048 px` cloud proxy.
  - **M1.3 Essential Adjustments & ID Merge**: Cloud worker execution (with instant browser proxy display) for brightness, contrast, exposure, saturation, sharpen, basic grayscale/threshold cleanup, and `ID Card Front+Back on A4` / `4x6` at `85.60 × 53.98 mm`.
  - **M1.4 Server-Side 300 DPI Imposition & Print**: PDF/JPEG generator for `A4`, `4×6`, `5×7`, `Letter` with cut marks, browser PDF print dialog flow, and a downloadable **1:1 Ruler Calibration Test Sheet**.
- **Phase 1 Acceptance Criteria**
  - Printed `A4` ID card output measures `85.6 ± 0.5 mm × 54.0 ± 0.5 mm` when printed at `100% / Actual Size`.
  - Browser slider adjustments respond in `< 30 ms` on the `2048 px` proxy; full-res 300 DPI PDF generation completes in `< 3 s`.
  - Clicking **End & Wipe** returns HTTP 200 and leaves `0` customer objects in the job's cloud storage prefix; unclosed jobs auto-delete after 30 minutes.
  - Zero dark-mode CSS classes or dark theme surfaces exist in the UI.

### Phase 2: Cloud AI Document/Photo Enhancement & Presets (Weeks 5–8)
**Goal**: Production GPU AI workers delivering 1-click cleanup for skewed/shadowed phone docs, passport photo alignment & background replacement, and low-res WhatsApp upscaling.

- **Milestones & Deliverables**
  - **M2.1 Cloud AI Document Pipeline**: GPU-accelerated 4-corner quad detection, neural shadow & glare removal, text sharpening, Sauvola/adaptive binarization, and `Color-Preserve` paper whitening.
  - **M2.2 Passport & Photo Presets**: `Doc Clean A4`, `Doc Clean A4 (Color)`, `Passport 8-up on 4x6` (`35×45 mm`), US `2×2 in` (`6-up` on `5×7` / `8-up` on `A4`/`Letter`), `Photo Enhance 4x6`, AI face/eye-line guides, white balance (temp/tint), vibrance, and AI denoise.
  - **M2.3 Cloud AI Matting & Super-Resolution**: GPU inference for background removal + solid-color replacement (white, light gray, passport blue) and opt-in `Real-ESRGAN` upscaling / face clarity with Resolution Readiness Badge and biometric compliance warning.
- **Phase 2 Acceptance Criteria**
  - Cloud AI quad detection frames angled phone photos of A4 pages in `>= 90%` of test cases within `< 1.5 s` round-trip.
  - AI de-shadowing produces clean `#FFFFFF` backgrounds on heavily shadowed documents without erasing blue/black ink stamps or signatures in `Color-Preserve` mode.
  - `Passport 8-up on 4x6` places `8 × 35×45 mm` photos with `1.5 mm` gutters and visible cut lines inside safe margins, completing full cloud AI + PDF render in `< 4 s`.

### Phase 3: Batch Queue, Web-Scan Bridge & Shop Operations (Weeks 9–12)
**Goal**: High-throughput shop counter workflows for multi-page PDFs, physical scanners, and multi-seat shop management.

- **Milestones & Deliverables**
  - **M3.1 Cloud Batch Queue & Multi-Page PDF**: Multi-file tray & multi-page PDF parallel worker fan-out, "Apply Recipe to All", mixed-job sheet packing, and multi-page 300 DPI batch PDF export.
  - **M3.2 Lightweight Web-Scan Bridge**: Optional signed localhost companion agent (`WIA 2.0 / TWAIN`) so pressing `Ctrl+Shift+S` in the browser triggers a flatbed/ADF scan and streams it straight into the cloud job.
  - **M3.3 Shop Account & Calibration**: Custom saved shop presets, per-printer scale & X/Y offset calibration profiles (`mm`) applied during PDF imposition, multi-operator shop seats, and usage/GPU quota dashboard.
- **Phase 3 Acceptance Criteria**
  - A 20-page customer PDF batch (`Doc Clean A4`) processes concurrently across cloud workers and returns a single merged 300 DPI PDF in `< 15 s`.
  - Localhost web-scan bridge acquires a 300 DPI scan from a Windows WIA scanner directly into the active browser tray in one click.
  - Per-printer X/Y calibration shifts PDF imposition output accurately within `±0.3 mm`.

---

## 5. Key Technical Risks & Mitigations

| Risk | Impact | Concrete Mitigation |
| :--- | :--- | :--- |
| **Browser Print Scaling ("Fit to Page")** | Browser print dialogs frequently default to "Fit to Printable Area" (~94–97%), shrinking ID cards and passport photos. | Generate exact-MediaBox PDFs with `@page { margin: 0 }`, display a clear 1-click **"Set Scale: 100% / Actual Size"** badge beside Print Now, provide a **1:1 Calibration Ruler Test Sheet** per printer, and apply per-printer compensation offsets in Phase 3. |
| **Cloud Upload & AI Latency on Shop Wi-Fi** | Uploading 15–30 MB phone photos or multi-page PDFs + GPU cold starts can stall counter service (`> 10 s`). | Use direct-to-S3/R2 presigned uploads, stream WebSocket progressive updates, keep a warm GPU pool for sub-2s AI inference, and send `<= 2048 px` proxies to the browser so slider/crop UI stays responsive while cloud workers re-render. |
| **Cloud GPU Inference Costs** | Running heavy GPU models on every slider tweak or simple document crop erodes unit margins. | Route non-AI ops (crop, tone, color, imposition, PDF) to cheap CPU workers; invoke GPU workers once per image for AI masks/upscale and cache intermediate masks in the ephemeral job prefix; enforce per-shop fair-use quotas. |
| **Cloud PII & Customer Privacy Compliance** | Storing customer ID cards, passports, and financial forms in the cloud poses breach and regulatory risks. | Enforce TLS 1.3 in transit and AES-256/SSE-KMS at rest; isolate files under `tmp-jobs/<shop-id>/<job-id>/`; zero model training on customer data; provide instant **End & Wipe** object purge plus mandatory **30-minute S3/R2 TTL lifecycle auto-deletion**. |
| **Printer Margins & Borderless Overspray** | Office printers clip `3–5 mm` hardware margins; borderless inkjet modes overspray `2–4%`, distorting passport sizes. | Enforce `4–5 mm` safe margins on A4/Letter/4×6 templates; keep `Passport 8-up` grid (`144.5 × 91.5 mm`) centered inside `4×6` (`152.4 × 101.6 mm`) with explicit Borderless vs Standard Margin toggles. |
| **Low-Res / WhatsApp-Compressed Inputs** | Messaging apps compress photos to `~800–1200 px`, causing blurry prints. | Compute effective DPI live (`<150 DPI` Low warning, `150–249` Warn, `>=250` OK); promote **Mobile QR Upload** at intake to capture originals directly, and offer Cloud AI `Real-ESRGAN` upscaling with a biometric compliance notice for official IDs/passports. |
