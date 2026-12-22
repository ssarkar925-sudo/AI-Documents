/** Parse only HTTP(S) origins for the browser allowlist. */
export function httpOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function allowedBrowserOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const configured = [env.PUBLIC_BASE_URL || '', ...(env.CORS_ALLOWED_ORIGINS || '').split(',')];
  if (env.NODE_ENV !== 'production' && !env.VERCEL) {
    configured.push('http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:3001', 'http://127.0.0.1:3001');
  }
  return new Set(configured.map((value) => httpOrigin(value.trim())).filter((value): value is string => Boolean(value)));
}

export function isAllowedBrowserOrigin(origin: string, requestOrigin: string, allowed: Set<string>): boolean {
  const normalized = httpOrigin(origin);
  return Boolean(normalized && normalized === origin && (normalized === requestOrigin || allowed.has(normalized)));
}
