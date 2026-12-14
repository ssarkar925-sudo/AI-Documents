# DocPrint Studio — Using Process & Operator UX Guide

> Practical web-app workflow, **light-only** workspace layout, cloud AI presets, and counter SOP for fast customer-service and print-shop operation.

---

## 1. Target Users & Shop Scenarios

**Primary Users:** Print-shop counter operators, photo-kiosk staff, and customer-service clerks using a browser-based counter workstation under time pressure (target: **< 60 seconds** from file arrival to print).

| Shop Scenario | Typical Input | Customer Expectation | Cloud AI Processing Need |
| :--- | :--- | :--- | :--- |
| **Walk-In Mobile QR Upload** | Customer takes photo or has PDF/image on their phone | Instant transfer without cable or WhatsApp login | Temporary **Counter QR Code / Upload Link** pushes files straight into the active browser job |
| **WhatsApp Web / Messaging Doc** | Skewed phone photo of a letter, form, receipt, or school worksheet | Clean, flat, readable A4/Letter printout | Cloud AI 4-corner perspective deskew, shadow/glare/crease removal, crisp text contrast |
| **Stamped / Signed Form** | Phone photo or imported scanner PDF/JPEG with blue ink or red stamp | White paper background while keeping ink/stamps sharp and colored | Cloud AI shadow cleanup + **Color Preserve** mode (no harsh B&W washout) |
| **ID Card Copy (Front + Back)** | Two phone photos (via QR/WhatsApp) or imported scanner passes | Both sides printed **1:1 actual size** on one A4 (or 4x6) sheet | Auto-crop to card edges, AI glare/shadow cleanup, CR80 (`85.6 x 54 mm`) scaling, Front+Back pairing |
| **Passport / Visa Photo** | Walk-in customer portrait (phone camera or counter webcam/camera) | Compliant multi-copy sheet ready to cut immediately | AI face/eye centering (`35x45 mm` or `2x2 in`), **AI background removal/tidy** (white/light gray/blue), exposure/WB fix, **8-up on 4x6"** (or **6-up on 5x7"**) with cut lines |
| **General Photo Print** | Customer phone photo from QR upload, WhatsApp Web, or USB | Bright, sharp 4x6", 5x7", or A4 photo print without cropped heads | Aspect-locked crop, AI exposure/color retouch, denoise/upscale, bleed or safe-margin fit |
| **Blurry / Low-Res Document or Photo** | Dim, compressed, or slightly out-of-focus WhatsApp photo | Legible text and clean photo detail without gray toner waste | **Cloud AI Deblur / Super-Resolution Upscale** + adaptive contrast + low-DPI warning if source is too degraded |

---

## 2. Step-by-Step Using Process (End-to-End Flow)

Designed around a **5-step linear counter loop** in the web app, with non-blocking Cloud AI progress states.

```text
[1. Web Intake] ──▶ [2. Mode / Preset] ──▶ [3. Cloud AI Auto] ──▶ [4. Quick Fine-Tune] ──▶ [5. Print / Export]
  QR / Drop / Paste   Doc / Photo / ID       Upload -> AI GPU       Crop / Sliders /        300 DPI Sheet Preview
  File / Web-Scan     or 1-Click Preset      Deskew, Clean, Size    Compare (Optional)      Browser Print or PDF
```

### Step 1: Customer File Intake (Browser & Mobile QR)
1. Operator opens a clean **Active Job** in the web app and pulls in customer files via:
   - **Customer QR / Upload Link (`Q`):** Click **Phone QR** to display a one-time QR code on the counter screen (or customer display). The customer scans it, picks photos/PDFs on their phone, and files appear live in the Input Tray.
   - **Drag & Drop:** Drag files directly from Windows Explorer, WhatsApp Web, or email into the browser window.
   - **Paste (`Ctrl+V`):** Paste screenshots or images copied from WhatsApp Web / Telegram Desktop.
   - **File Picker (`Ctrl+O`) / Scanner Import:** Select files from USB/MFP scan folder, or click **Web Scan (`Ctrl+Shift+S`)** if using a local browser scan bridge.
2. The app inspects pixel dimensions immediately and flags any image whose effective print resolution falls below **150 DPI** at the target output size (offering **Cloud AI Upscale**).

### Step 2: Choose Mode or 1-Click Preset
- Operator clicks a **1-Click Preset** (e.g., `Doc Clean A4`, `ID Front+Back A4`, `Passport 8-up 4x6`, `Photo Enhance 4x6`) or selects a base mode (`Document`, `Photo`, `ID / Passport`).
- Selecting a preset immediately triggers Step 3 without extra confirmation popups.

### Step 3: Cloud AI 1-Click Auto-Process
1. **Inline Progress State:** The canvas shows a subtle, non-blocking status pill (`Uploading encrypted...` -> `Cloud AI enhancing...` -> `Ready`), typically completing in **1–3 seconds**.
2. **Cloud AI Defaults Applied:**
   - **Document / ID:** AI edge detection & perspective unwarping (deskew), shadow/glare/fold removal, paper whitening, and text sharpening.
   - **Photo / Passport:** AI exposure & white-balance correction, denoise/deblur, and (for IDs/Passports) biometric face centering + **AI background removal/uniform replacement**.
   - **Sizing:** Places the processed result onto an exact **300 DPI** sheet layout (`A4`, `Letter`, `4x6"`, `5x7"`).

### Step 4: Quick Manual Fine-Tune *(Optional, 5–15 sec)*
If the customer requests a tweak or auto-crop needs adjustment:
- **Crop & Straighten:** Drag 4 corner pins (perspective mode for docs) or aspect-locked crop box (photo mode); click `R` to rotate 90° or drag micro-straighten (`±15°`).
- **Adjust:** Instant client-side preview sliders (Brightness, Contrast, Shadows, Warmth/Tint, Saturation; plus Doc Threshold / De-shadow strength).
- **Cloud AI Toggles:** One-click toggles for `AI Background Clean/Replace`, `AI Upscale 2x/4x`, `Text Crisp`, `Color Preserve`, or `Face Clarity`.
- **Verify:** Hold `Space` (or drag the split curtain) for instant **Before / After** comparison.

### Step 5: 1-Click Ready-to-Print Preview & Print
- Toggle **Sheet View (`P`)** to verify true physical scale, printer safe margins (`4–5 mm`), optional bleed, multi-up copy spacing, and cut marks.
- Click **Print Now (`Ctrl+P`)**: Server generates an exact **300 DPI** print stream/PDF with `@page` CSS physical dimensions (`100%` scale, no browser shrink-to-fit) and opens the browser print dialog directly to the shop printer.
- Or click **Export PDF / JPG (`Ctrl+S`)** to download a print-ready 300 DPI PDF or sRGB JPEG for customer delivery.

---

## 3. 1-Click Presets & Quick Modes Catalog

Every preset enforces **300 DPI** physical output dimensions in the cloud imposition engine so printed cards, documents, and passport photos measure accurately with a ruler.

| Preset Name | Target Input | Cloud AI Auto-Processing Defaults | Sheet & Physical Sizing | Cut Marks & Margins | Color / Output Mode |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Doc Clean A4** | Phone photo or scan of text doc / form | AI 4-corner deskew, shadow/crease removal, background whiten, text crisp sharpen | **A4** (`210 x 297 mm`), 1-up auto-fit | `5 mm` safe print margin, no cut lines | **Grayscale / Adaptive B&W** (saves color toner) |
| **Doc Clean A4 (Color)** | Signed/stamped form, certificate, colored chart | AI 4-corner deskew, shadow removal, paper white-point balance preserving ink/stamps | **A4** (`210 x 297 mm`), 1-up auto-fit | `5 mm` safe print margin, no cut lines | **Color Preserve** |
| **ID Card Front+Back on A4** | Two images (Front + Back slots) or 2 scan uploads | AI deskew both cards, glare/shadow reduce, lock **1:1 CR80** (`85.6 x 54 mm`) | **A4** (`210 x 297 mm`), Front & Back stacked vertically centered (`10 mm` gap) | Thin corner **cut marks** (`0.25 pt` gray) | **Color Preserve** (300 DPI) |
| **ID Card Front+Back on 4x6** | Two images (Front + Back slots) | Same as above, compact layout | **4x6"** (`101.6 x 152.4 mm`), stacked vertically | Thin corner **cut marks**, `4 mm` safe margin | **Color Preserve** (300 DPI) |
| **Passport 8-up on 4x6** | Portrait / head-and-shoulders photo | AI face/eye crop (`35 x 45 mm` default; switchable to `2 x 2 in`), exposure/WB fix, subtle face clarify, **AI background replace** (white/light gray/blue) | **4x6"** (`101.6 x 152.4 mm`), **4x2 grid (8 copies)** for `35 x 45 mm`; switching to US `2 x 2 in` auto-switches sheet to **5x7"** for **3x2 grid (6 copies)** (or **8-up** on `A4`/`Letter`) | `1.5 mm` gutter + **dashed/corner cut lines** + safe margins | **sRGB Color** (300 DPI, Photo Paper profile) |
| **Photo Enhance 4x6** | Customer phone/camera photo | AI exposure, white balance, vibrance/contrast boost, denoise + sharpen (auto-upscale if `< 150 DPI`) | **4x6"** (`101.6 x 152.4 mm`), 1-up; Fit or Fill (crop) toggle | Borderless (`+2 mm` bleed) or `3 mm` white border toggle | **sRGB Color** (300 DPI) |
| **Custom Crop & Print** | Any document or photo | Preserves manual crop/adjustments without forced re-auto | Selectable **A4 / Letter / 4x6 / 5x7** + custom physical `mm/in` size + custom **N-up grid** (1, 2, 4, 6, 8, 9) | Configurable margin (`0–15 mm`), bleed, and cut marks | User choice (**Color / Grayscale / B&W**) |

> **Printer Margin & Browser Scale Rule:** Standard office printers cannot print edge-to-edge. Non-borderless presets enforce a minimum `4–5 mm` safe margin so text, card edges, and cut marks never clip. In the browser print dialog, operators keep scale at **100% / Actual Size** (never "Fit to Printable Area" for 1:1 IDs or passport photos).

---

## 4. Screen / UI Workspace Layout, Light Theme & Shortcuts

### Visual Theme: Bright Light-Only Workspace *(No Dark Mode)*
DocPrint Studio uses a **strictly light-only UI** with **no dark mode toggle and no dark panels/surfaces**.
- **Why Light-Only:** Print-shop counters have bright overhead lighting, and operators constantly judge white paper backgrounds, shadow cleanup, and photo brightness against real physical paper. Dark interfaces cause glare and mislead exposure judgment.
- **Surface & Contrast Spec:**
  - **Live Sheet / Paper Canvas:** Pure paper white (`#FFFFFF`) resting on a soft neutral desk backdrop (`#F1F5F9`) with subtle drop shadow.
  - **Toolbars & Side Panels:** Clean light surfaces (`#F8FAFC` / `#FFFFFF`) separated by crisp `1 px` hairline borders (`#E2E8F0`).
  - **Typography & Controls:** High-contrast dark ink text (`#0F172A`), muted secondary labels (`#475569`), and a clear primary action button (`#2563EB` solid blue with white text) for **PRINT NOW** and active presets.

### Workspace Layout (4-Zone Web Counter Interface)

```text
+---------------------------------------------------------------------------------------------------+
| [Job #1042 · Cloud TTL 28m] [+ Open] [Paste] [QR Upload] [Scan] | Mode: (Doc)(Photo)(ID) | [End & Wipe] |
+-----------------+---------------------------------------------------+-----------------------------+
| INPUT TRAY      | LIVE CANVAS (Paper-White #FFFFFF / Backdrop #F1F5F9) | RIGHT INSPECTOR (#F8FAFC)|
|                 |                                                   |                             |
| [1] id_front    |   +-------------------------------------------+   | 1-CLICK PRESETS             |
|   * Front slot  |   |  (o)----------------------------- (o)     |   | [Doc Clean A4] [Doc Color]  |
|   * Cloud: Ready|   |   |                                 |     |   | [ID F+B A4]    [Passport 8x]|
| [2] id_back     |   |   |     Live Document / Photo       |     |   | [Photo 4x6]    [Custom...]  |
|   * Back slot   |   |   |     with 4-Corner / Crop        |     |   |                             |
|   * Cloud: Ready|   |   |     Handles & Split Compare     |     |   | QUICK ADJUST & CLOUD AI     |
| [+ Add / QR]    |   |  (o)----------------------------- (o)     |   | Brightness   [---|------]   |
|                 |   +-------------------------------------------+   | Contrast     [-----|----]   |
| Batch: 2 files  |   Status: [Cloud AI Ready · 1.4s]             |   | De-Shadow    [------|---]   |
| Resolution: OK  |   [Edit View]  [Sheet Print Preview]            |   | [x] AI Bg Tidy [ ] Upscale  |
| (312 DPI eff.)  |   Zoom: 100% [-] [+] [Fit]   Rotate: [90L] [90R]  |                             |
|                 |                                                   | SHEET LAYOUT                |
|                 |                                                   | Paper: [A4 v] Copies: [1]   |
|                 |                                                   | [x] Cut Marks [ ] Borderless|
+-----------------+---------------------------------------------------+-----------------------------+
| Scale: 100% Exact  |  Output: A4 · 300 DPI · 1 Sheet  | [Before/After] | [Export PDF] [PRINT NOW] |
+---------------------------------------------------------------------------------------------------+
```

#### Zone Responsibilities
1. **Top Header Bar:** Active `Job ID` + live **Cloud TTL countdown** (e.g., `28m`), intake actions (`Open`, `Paste`, `QR Upload`, `Scan`), mode tabs, and prominent **End & Wipe** button.
2. **Left Input Tray:** Queued uploads in the current customer job, **Front / Back slot pairing** for ID cards, per-item Cloud AI sync status (`Uploading` / `Processing` / `Ready`), and DPI readiness badge (`OK` / `Low DPI`).
3. **Center Live Canvas:**
   - **Edit View:** Interactive 4-corner perspective pins (docs/IDs) or aspect crop box (photos), zoom/pan, `90°` rotate, `±15°` straighten, Cloud AI progress badge, and draggable **Before / After** split curtain.
   - **Sheet Print Preview:** True-scale paper-white preview showing safe margins, N-up grid, and vector cut marks.
4. **Right Inspector:** Top-anchored **1-Click Presets**, **Quick Adjust** sliders, **Cloud AI Enhance** toggles (`AI Background Tidy/Replace`, `AI Upscale`, `Text Crisp`, `Color Preserve`), and **Sheet Layout** controls.
5. **Bottom 1-Click Print Bar:** Always visible. Displays `100% Exact Scale` check, physical output summary (`300 DPI · A4 · 1 sheet`), `Before/After` toggle, **Export PDF/JPG**, and primary **PRINT NOW** CTA.

### Keyboard Shortcuts (Fast Counter Operation)

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + O` | Open file(s) from computer into active job |
| `Ctrl + V` | Paste image from clipboard (WhatsApp Web / Snipping Tool) |
| `Q` | Show **Customer QR Upload** modal for walk-in phone transfer |
| `Ctrl + Shift + S` | Trigger Web-Scan / import from scanner |
| `1` – `5` | Apply 1-Click Presets (`1` Doc A4, `2` Doc Color, `3` ID F+B, `4` Passport 8-up, `5` Photo 4x6) |
| `A` | Re-run Cloud AI Auto-Process on active item |
| `C` | Focus / toggle Crop & Corner Handles |
| `R` / `Shift + R` | Rotate 90° clockwise / counter-clockwise |
| `Hold Space` | Momentary **Before** view (release to return to **After**) |
| `P` | Toggle **Edit View** <-> **Sheet Print Preview** |
| `Ctrl + P` | **1-Click Print Now** (300 DPI stream / browser print at 100% scale) |
| `Ctrl + S` | Export Print-Ready PDF (300 DPI) or JPEG |
| `Ctrl + Shift + W` | **End Job & Wipe Cloud Session** (purges cloud + browser state) |

---

## 5. Customer Intake -> Print Delivery SOP (Operator Checklist)

Follow this checklist at the counter to avoid reprints, sizing errors, and customer privacy leaks.

### Phase 1: Intake & Quality Check
- [ ] **Prefer uncompressed source:** For QR or WhatsApp intake, ask customers to send documents as **"Document"** (or upload original file via QR) rather than compressed chat thumbnails.
- [ ] **Check DPI badge:** If Input Tray shows `Low DPI (<150 DPI)`, toggle **Cloud AI Upscale** for general photos/docs, or warn the customer if a small-text/official document lacks readable detail.
- [ ] **Verify ID completeness:** For ID copies, confirm both **Front** and **Back** are uploaded into their slots before applying the `ID Front+Back` preset.

### Phase 2: Cloud AI Process & Visual QC
- [ ] **Run 1-Click Preset** matching the request (`Doc Clean`, `Doc Color`, `ID F+B`, `Passport 8-up`, `Photo 4x6`).
- [ ] **Wait for `Cloud AI Ready`:** Confirm processing completes before printing (`1–3s`).
- [ ] **Check corners & edges:** Confirm no text lines, signatures, stamps, or chin/hair (for passport) are clipped by auto-crop.
- [ ] **Hold `Space` (Before/After):** Verify AI cleanup did not erase faint pencil marks, light blue stamps, or signatures (switch to **Color Preserve** if needed).
- [ ] **Passport compliance check:** Confirm eyes/head sit inside template guides, background replacement has clean hair edges without halos, and AI retouching has not altered facial features for official IDs.

### Phase 3: Sheet & Browser Print Verification
- [ ] **Switch to Sheet Preview (`P`):** Confirm paper size (`A4` vs `4x6"` vs `5x7"`), copy count, and cut marks look right.
- [ ] **Verify Browser Print Dialog:** Confirm target printer, physical paper tray (`A4` plain vs `4x6"`/`5x7"` photo paper), and **Scale = 100% (Actual Size)** with browser headers/footers turned **OFF**.

### Phase 4: Delivery & Cloud Privacy Wipe
- [ ] **Hand over prints** (trim along cut marks for IDs/passports if shop offers cutting).
- [ ] **If customer wants a digital copy:** Click `Export PDF`, send to customer, and **delete the downloaded file** from the browser/Downloads folder immediately after confirmation.
- [ ] **Wipe customer session (`Ctrl+Shift+W` or `End & Wipe`):**
  - All uploads travel over **HTTPS/TLS** to isolated, encrypted cloud storage scoped strictly to the temporary `Job ID`.
  - Clicking **End & Wipe** immediately calls the cloud purge endpoint to delete originals, Cloud AI intermediates, and generated PDFs, and clears the browser tab's memory/cache.
  - **Automatic Cloud TTL Failsafe:** Even if an operator closes the tab or forgets to wipe, encrypted cloud storage lifecycle rules **auto-delete all job files after 30 minutes** of inactivity.
