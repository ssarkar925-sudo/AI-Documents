import sharp from 'sharp';
import type { SampleType } from './types.js';

export interface GeneratedSampleFile {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  slot?: 'front' | 'back' | null;
}

const sampleCache = new Map<SampleType, GeneratedSampleFile[]>();

/**
 * Generates crisp synthetic PNG sample files (zero PII) so first-time users can
 * test Document cleanup, Front+Back ID imposition, and Passport 8-up workflows in 1 click.
 * Results are memoized in memory to avoid re-rasterizing static SVGs per request.
 */
export async function generateSampleFiles(sampleType: SampleType): Promise<GeneratedSampleFile[]> {
  const cached = sampleCache.get(sampleType);
  if (cached) {
    return cached.map((file) => ({ ...file }));
  }

  const SANS = 'DejaVu Sans, Liberation Sans, Arial, sans-serif';
  const MONO = 'DejaVu Sans Mono, Liberation Mono, Courier New, monospace';

  let generated: GeneratedSampleFile[];
  if (sampleType === 'document') {
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="2480" height="3508" viewBox="0 0 1240 1754">
        <rect width="1240" height="1754" fill="#475569"/>
        <defs>
          <linearGradient id="shade" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#f8fafc"/>
            <stop offset="60%" stop-color="#e2e8f0"/>
            <stop offset="100%" stop-color="#cbd5e1"/>
          </linearGradient>
        </defs>
        <g transform="rotate(-1.8 620 877)">
          <rect x="110" y="95" width="1020" height="1560" rx="8" fill="url(#shade)" stroke="#334155" stroke-width="4"/>
          <rect x="170" y="160" width="900" height="110" fill="#1e3a8a"/>
          <text x="200" y="218" font-family="${SANS}" font-size="38" font-weight="bold" fill="#ffffff">SAMPLE CERTIFICATE / APPLICATION FORM</text>
          <text x="200" y="252" font-family="${SANS}" font-size="20" fill="#bfdbfe">DocPrint Studio Test Document • A4 300 DPI Deshadow Demo</text>
          <text x="175" y="360" font-family="${SANS}" font-size="26" font-weight="bold" fill="#0f172a">Applicant Details (Sample)</text>
          <line x1="175" y1="382" x2="1065" y2="382" stroke="#cbd5e1" stroke-width="3"/>
          <text x="175" y="445" font-family="${SANS}" font-size="24" fill="#1e293b">Reference No: DPS-2026-00419</text>
          <text x="175" y="495" font-family="${SANS}" font-size="24" fill="#1e293b">Full Name: Aarav Sharma (Sample Record)</text>
          <text x="175" y="545" font-family="${SANS}" font-size="24" fill="#1e293b">Category: Color Seal &amp; Ink Preservation Test</text>
          <rect x="175" y="610" width="890" height="420" fill="none" stroke="#64748b" stroke-width="2"/>
          <text x="205" y="670" font-family="${SANS}" font-size="22" fill="#334155">1. Uneven desk shadow gradient across bottom-right corner.</text>
          <text x="205" y="725" font-family="${SANS}" font-size="22" fill="#334155">2. Slight 1.8 degree camera tilt for auto-straighten verification.</text>
          <text x="205" y="780" font-family="${SANS}" font-size="22" fill="#334155">3. Blue office stamp preserves color in Doc Color A4 mode.</text>
          <circle cx="885" cy="915" r="78" fill="none" stroke="#2563eb" stroke-width="6" stroke-dasharray="10 5"/>
          <text x="885" y="908" text-anchor="middle" font-family="${SANS}" font-size="22" font-weight="bold" fill="#1d4ed8">VERIFIED</text>
          <text x="885" y="936" text-anchor="middle" font-family="${SANS}" font-size="18" fill="#1d4ed8">SAMPLE SEAL</text>
          <text x="175" y="1480" font-family="${SANS}" font-size="22" fill="#475569">Authorized Signatory: _______________________</text>
        </g>
      </svg>`;
    const buffer = await sharp(Buffer.from(svg)).png().toBuffer();
    generated = [{ buffer, filename: 'sample-document.png', mimeType: 'image/png' }];
  } else if (sampleType === 'id-pair') {
    const frontSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="1080" height="720" viewBox="0 0 1080 720">
        <rect width="1080" height="720" fill="#e2e8f0"/>
        <rect x="60" y="60" width="960" height="600" rx="28" fill="#ffffff" stroke="#1e293b" stroke-width="4"/>
        <rect x="60" y="60" width="960" height="96" rx="28" fill="#ea580c"/>
        <rect x="60" y="128" width="960" height="44" fill="#16a34a"/>
        <text x="540" y="116" text-anchor="middle" font-family="${SANS}" font-size="34" font-weight="bold" fill="#ffffff">SAMPLE IDENTITY CARD • FRONT</text>
        <rect x="115" y="220" width="210" height="255" rx="10" fill="#dbeafe" stroke="#2563eb" stroke-width="3"/>
        <circle cx="220" cy="310" r="48" fill="#93c5fd"/>
        <path d="M150 455 C150 385 290 385 290 455" fill="#60a5fa"/>
        <text x="370" y="268" font-family="${SANS}" font-size="30" font-weight="bold" fill="#0f172a">Name: Priya Verma (Demo)</text>
        <text x="370" y="325" font-family="${SANS}" font-size="26" fill="#334155">DOB: 14 / 08 / 1996</text>
        <text x="370" y="378" font-family="${SANS}" font-size="26" fill="#334155">Gender: Female</text>
        <text x="370" y="455" font-family="${MONO}" font-size="34" font-weight="bold" fill="#1e293b">ID NO: 0000 1234 5678</text>
        <text x="540" y="610" text-anchor="middle" font-family="${SANS}" font-size="22" font-weight="bold" fill="#64748b">SYNTHETIC PRINT-SHOP DEMO CARD (NO PII)</text>
      </svg>`;

    const backSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="1080" height="720" viewBox="0 0 1080 720">
        <rect width="1080" height="720" fill="#e2e8f0"/>
        <rect x="60" y="60" width="960" height="600" rx="28" fill="#ffffff" stroke="#1e293b" stroke-width="4"/>
        <rect x="60" y="60" width="960" height="72" rx="28" fill="#1d4ed8"/>
        <text x="540" y="108" text-anchor="middle" font-family="${SANS}" font-size="30" font-weight="bold" fill="#ffffff">SAMPLE IDENTITY CARD • BACK</text>
        <text x="115" y="220" font-family="${SANS}" font-size="28" font-weight="bold" fill="#0f172a">Address:</text>
        <text x="115" y="270" font-family="${SANS}" font-size="24" fill="#334155">102 Station Road, Demo Nagar</text>
        <text x="115" y="312" font-family="${SANS}" font-size="24" fill="#334155">Sector 5, Sample City - 700001</text>
        <rect x="700" y="200" width="240" height="240" fill="#f8fafc" stroke="#0f172a" stroke-width="4"/>
        <rect x="730" y="230" width="60" height="60" fill="#0f172a"/>
        <rect x="850" y="230" width="60" height="60" fill="#0f172a"/>
        <rect x="730" y="350" width="60" height="60" fill="#0f172a"/>
        <rect x="815" y="310" width="55" height="55" fill="#0f172a"/>
        <text x="540" y="610" text-anchor="middle" font-family="${SANS}" font-size="22" font-weight="bold" fill="#64748b">CR80 1:1 FRONT + BACK SHEET DEMO</text>
      </svg>`;

    const [frontBuf, backBuf] = await Promise.all([
      sharp(Buffer.from(frontSvg)).png().toBuffer(),
      sharp(Buffer.from(backSvg)).png().toBuffer(),
    ]);
    generated = [
      { buffer: frontBuf, filename: 'sample-id-front.png', mimeType: 'image/png', slot: 'front' },
      { buffer: backBuf, filename: 'sample-id-back.png', mimeType: 'image/png', slot: 'back' },
    ];
  } else {
    // 'passport'
    const passportSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="700" height="900" viewBox="0 0 700 900">
        <rect width="700" height="900" fill="#f5d0fe"/>
        <ellipse cx="350" cy="340" rx="145" ry="180" fill="#eab38f"/>
        <path d="M205 315 C205 155 495 155 495 315 C460 235 240 235 205 315 Z" fill="#1e293b"/>
        <circle cx="292" cy="335" r="14" fill="#0f172a"/>
        <circle cx="408" cy="335" r="14" fill="#0f172a"/>
        <path d="M312 425 Q350 448 388 425" fill="none" stroke="#9a3412" stroke-width="6" stroke-linecap="round"/>
        <rect x="295" y="505" width="110" height="95" fill="#eab38f"/>
        <path d="M105 900 C115 650 230 575 350 575 C470 575 585 650 595 900 Z" fill="#1d4ed8"/>
        <path d="M275 580 L350 670 L425 580 Z" fill="#ffffff"/>
      </svg>`;
    const buffer = await sharp(Buffer.from(passportSvg)).png().toBuffer();
    generated = [{ buffer, filename: 'sample-passport-portrait.png', mimeType: 'image/png' }];
  }

  sampleCache.set(sampleType, generated);
  return generated.map((file) => ({ ...file }));
}
