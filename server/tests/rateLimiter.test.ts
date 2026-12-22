import { describe, expect, it, vi } from 'vitest';
import { RateLimiter } from '../src/rateLimiter.js';

describe('rate limiter', () => {
  it('limits, isolates and resets local counters', async () => {
    const limiter = new RateLimiter({ SESSION_SECRET: 'test-secret' });
    expect((await limiter.hit('pin', 'client', 'consume', 2)).allowed).toBe(true);
    expect((await limiter.hit('pin', 'client', 'consume', 2)).allowed).toBe(true);
    expect((await limiter.hit('pin', 'client', 'check', 2)).allowed).toBe(false);
    expect((await limiter.hit('pin', 'client', 'consume', 2)).allowed).toBe(false);
    expect((await limiter.hit('orders', 'client', 'check', 2)).allowed).toBe(true);
    await limiter.hit('pin', 'client', 'reset', 2);
    expect((await limiter.hit('pin', 'client', 'check', 2)).allowed).toBe(true);
  });

  it('uses stable hashed keys across instances and fails closed on RPC errors', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ allowed: true, retry_after: 300 })));
    const env = { RATE_LIMIT_BACKEND: 'supabase', SESSION_SECRET: 's'.repeat(32), SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only' };
    await new RateLimiter(env, fetcher as typeof fetch).hit('pin', '192.0.2.1', 'consume', 10);
    await new RateLimiter(env, fetcher as typeof fetch).hit('pin', '192.0.2.1', 'check', 10);
    const calls = fetcher.mock.calls as unknown as Array<[string, RequestInit]>;
    const first = JSON.parse(String(calls[0][1].body));
    const second = JSON.parse(String(calls[1][1].body));
    expect(first.p_key).toMatch(/^[a-f0-9]{64}$/);
    expect(first.p_key).toBe(second.p_key);
    expect(String(calls[0][1].body)).not.toContain('192.0.2.1');
    const broken = new RateLimiter(env, (async () => new Response('', { status: 500 })) as typeof fetch);
    await expect(broken.hit('pin', 'client', 'check', 10)).rejects.toMatchObject({ status: 503 });
  });

  it('uses the scoped RPC with a publishable key when no service role is configured', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ allowed: false, retry_after: 42 })));
    const limiter = new RateLimiter({ NODE_ENV: 'production', SESSION_SECRET: 's'.repeat(32),
      SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'public-key',
      RATE_LIMIT_RPC_SECRET: 'a'.repeat(64) }, fetcher as typeof fetch);
    expect(await limiter.hit('pin', 'client', 'check', 10)).toEqual({ allowed: false, retryAfter: 42 });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/docprint_rate_limit_with_token$/);
    expect(JSON.parse(String(init.body)).p_token).toBe('a'.repeat(64));
  });
});
