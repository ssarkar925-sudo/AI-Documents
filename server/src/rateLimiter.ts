import crypto from 'node:crypto';
import { HttpError } from './types.js';

type Action = 'check' | 'consume' | 'reset';
export interface RateLimitResult { allowed: boolean; retryAfter: number }

/** Shared Supabase counters in production, bounded in-memory counters for local development. */
export class RateLimiter {
  private readonly counters = new Map<string, { hits: number; resetAt: number }>();
  private readonly secret: string | Buffer;
  private readonly shared: boolean;
  private readonly url: string;
  private readonly serviceKey: string;
  private readonly publishableKey: string;
  private readonly rpcToken: string;

  constructor(env: NodeJS.ProcessEnv = process.env, private readonly fetcher: typeof fetch = fetch) {
    this.shared = env.RATE_LIMIT_BACKEND === 'supabase' || env.NODE_ENV === 'production' || Boolean(env.VERCEL);
    this.secret = env.SESSION_SECRET?.trim() || crypto.randomBytes(32);
    this.url = (env.SUPABASE_URL || '').replace(/\/+$/, '');
    this.serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
    this.publishableKey = env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || '';
    this.rpcToken = env.RATE_LIMIT_RPC_SECRET || '';
  }

  async hit(scope: string, client: string, action: Action, limit: number, seconds = 300): Promise<RateLimitResult> {
    const key = crypto.createHmac('sha256', this.secret).update(`${scope}\0${client}`).digest('hex');
    if (this.shared) {
      const scoped = !this.serviceKey && Boolean(this.publishableKey && /^[a-f0-9]{64}$/.test(this.rpcToken));
      if (!this.url || (!this.serviceKey && !scoped) || typeof this.secret !== 'string') {
        throw new HttpError(503, 'Shared rate limiting is not configured');
      }
      try {
        const rpc = scoped ? 'docprint_rate_limit_with_token' : 'docprint_rate_limit';
        const response = await this.fetcher(`${this.url}/rest/v1/rpc/${rpc}`, {
          method: 'POST',
          headers: { apikey: scoped ? this.publishableKey : this.serviceKey,
            ...(!scoped ? { Authorization: `Bearer ${this.serviceKey}` } : {}), 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...(scoped ? { p_token: this.rpcToken } : {}), p_key: key, p_action: action, p_limit: limit, p_window_seconds: seconds }),
          signal: AbortSignal.timeout(4000),
        });
        if (!response.ok) throw new Error('Rate limit RPC failed');
        const data = await response.json() as { allowed?: unknown; retry_after?: unknown };
        if (typeof data.allowed !== 'boolean' || typeof data.retry_after !== 'number') throw new Error('Invalid rate limit response');
        return { allowed: data.allowed, retryAfter: data.retry_after };
      } catch {
        throw new HttpError(503, 'Shared rate limiting is temporarily unavailable');
      }
    }
    const now = Date.now();
    let entry = this.counters.get(key);
    if (entry && entry.resetAt <= now) { this.counters.delete(key); entry = undefined; }
    if (action === 'reset') { this.counters.delete(key); return { allowed: true, retryAfter: 0 }; }
    if (action === 'consume') {
      if (!entry) {
        if (this.counters.size >= 10000) {
          for (const [id, value] of this.counters) if (value.resetAt <= now) this.counters.delete(id);
          if (this.counters.size >= 10000) this.counters.delete(this.counters.keys().next().value!);
        }
        entry = { hits: 0, resetAt: now + seconds * 1000 };
        this.counters.set(key, entry);
      }
      entry.hits = Math.min(entry.hits + 1, limit + 1);
    }
    return {
      allowed: !entry || (action === 'check' ? entry.hits < limit : entry.hits <= limit),
      retryAfter: entry ? Math.max(0, Math.ceil((entry.resetAt - now) / 1000)) : 0,
    };
  }
}
