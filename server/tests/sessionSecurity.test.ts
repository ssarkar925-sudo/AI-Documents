import { describe, expect, it } from 'vitest';
import { createSessionSigner } from '../src/sessionSecurity.js';

describe('session signing', () => {
  it('requires a sufficiently long secret in production', () => {
    expect(() => createSessionSigner({ NODE_ENV: 'production' })).toThrow();
    expect(() => createSessionSigner({ VERCEL: '1', SESSION_SECRET: 'short' })).toThrow();
  });

  it('verifies valid sessions and rejects expired or modified tokens', () => {
    const signer = createSessionSigner({ NODE_ENV: 'production', SESSION_SECRET: 'a'.repeat(32) });
    const token = signer.sign(Date.now() + 60000);
    expect(signer.verify(token)).toBe(true);
    expect(signer.verify(`${token}0`)).toBe(false);
    expect(signer.verify(signer.sign(Date.now() - 1))).toBe(false);
    expect(createSessionSigner({ SESSION_SECRET: 'b'.repeat(32) }).verify(token)).toBe(false);
  });
});
