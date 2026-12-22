# DocPrint Studio

## Production security configuration

Set `SESSION_SECRET` to a unique cryptographically random value of at least 32 bytes before starting the production server or deploying to Vercel. Generate one locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and store it in the deployment's secret environment variables. Changing it invalidates existing sessions.

For a separate frontend and API, set `CORS_ALLOWED_ORIGINS` to the frontend origin or a comma-separated list of trusted origins. `PUBLIC_BASE_URL` is also accepted. Same-origin requests remain supported. For LAN development, add the frontend's LAN origin explicitly.

### Shared rate limiting

Production uses Supabase for PIN failures and public order-start limits. Apply both migrations in `supabase/migrations` before deploying, then set `SUPABASE_URL`, `SESSION_SECRET`, and the rate-limit credentials in the server environment. The rate-limit table stores HMAC hashes of client addresses and expiry times. RPC failures return HTTP 503 rather than silently allowing requests. Local development uses in-memory counters unless `RATE_LIMIT_BACKEND=supabase` is set. Rotate the session secret only when needed, since it also invalidates sessions and changes rate-limit keys.

For least-privilege access, set `RATE_LIMIT_RPC_SECRET` with `SUPABASE_PUBLISHABLE_KEY` instead of a service-role key. Provision the SHA-256 hex digest of the 64-character random secret in `docprint_private.rate_limit_credential` as the singleton row. The scoped credential can only use the rate-limit RPC. A server-side `SUPABASE_SERVICE_ROLE_KEY` is also supported.

Print-shop document, ID card, passport photo, and government-portal image workstation with 300 DPI PDF/JPEG imposition, ephemeral privacy wiping (30-minute TTL + one-click End & Wipe), and mobile QR intake.

## Local Quickstart

```bash
npm run install:all
npm run dev
```

- **Server**: `http://localhost:3001` (binds `0.0.0.0` by default via `HOST`)
- **Client**: `http://localhost:5173`

Run tests and production build:

```bash
npm test
npm run build
```

## LAN Mobile QR Intake

When running on a print-shop PC, `POST /api/jobs` inspects the request origin/host:
- If `PUBLIC_BASE_URL` is set (for cloud deployments or custom domains, e.g. `https://print.myshop.com`), QR codes use that URL directly.
- Otherwise, if the counter browser opened `localhost` or `127.0.0.1`, the backend automatically detects the PC's primary non-internal IPv4 LAN address (e.g. `192.168.1.x`) so phones on the same Wi-Fi can scan and upload immediately.

## Optional Shop Counter Lock (`SHOP_PIN`)

Set `SHOP_PIN=1234` in `server/.env` (or cloud environment variables) to lock counter & shop endpoints behind a PIN screen:
- `GET /api/health` exposes `pinRequired: true`.
- Counter clients authenticate via `POST /api/auth/verify-pin` and send the `x-shop-pin` header.
- Phone QR uploads (`POST /api/jobs/:jobId/upload?token=...`) continue working for customers using the job's one-time upload token without needing the shop PIN.

## Cloud AI Providers & Local CV Fallback

Set any of `GEMINI_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `CLOUD_AI_ENDPOINT` in `server/.env` for smart Vision quad detection and Aadhaar cutout notes. Without external keys, DocPrint Studio runs its built-in high-speed local CV pipeline (`sharp` + projective warp + illumination deshadow + adaptive binarization).

## Optional Supabase Shop Persistence

Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SHOP_ID` in `server/.env` to persist **only** shop printer calibration profiles, pricing, and aggregated daily counters (`printer_profiles`, `shop_pricing`, `daily_stats`) via Supabase RPCs, with automatic fallback to `server/shop-config.json`. Customer documents and ID/passport photos are **never** uploaded to Supabase and remain strictly ephemeral in `server/tmp-jobs/`.

## Windows Silent Print Bridge

On Windows PCs, `POST /api/shop/print-silent` renders a 300 DPI sheet PDF and invokes `scripts/print-bridge.ps1` (supports SumatraPDF `-print-to`, Adobe Reader, or Windows `PrintTo`).

## Cloud Deployment (Docker / Render)

Build and run with Docker:

```bash
docker build -t docprint-studio .
docker run -p 3001:3001 -e PUBLIC_BASE_URL=https://your-domain.example docprint-studio
```

Or deploy directly via the included `render.yaml` Blueprint.

## Deploying Frontend on Vercel + Backend on Render/Railway

Because image/PDF imposition uses sharp + native ONNX runtime (`>250 MB`), 40 MB uploads, and ephemeral disk jobs (`server/tmp-jobs/`), deploy the React SPA on **Vercel** (set Root Directory to `client`, using `client/vercel.json`) and point it at your Docker backend:

1. Deploy the Docker backend via `render.yaml` (Render) or `Dockerfile` (Railway / Fly.io).
2. In your Vercel project Environment Variables, set `VITE_API_BASE_URL` to your deployed backend origin (e.g. `https://docprint-studio.onrender.com`, no trailing slash).
3. Set `PUBLIC_BASE_URL` on the backend to your Vercel frontend URL (or leave unset so `POST /api/jobs` uses the browser `Origin` header) so mobile QR codes open the Vercel upload route directly.
