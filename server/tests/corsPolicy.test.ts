import { describe, expect, it } from 'vitest';
import { allowedBrowserOrigins, httpOrigin, isAllowedBrowserOrigin } from '../src/corsPolicy.js';

describe('browser origin policy', () => {
  const allowed = allowedBrowserOrigins({ NODE_ENV: 'production', CORS_ALLOWED_ORIGINS: 'https://shop.example, https://preview.example' });
  it('allows configured and same-origin requests', () => {
    expect(isAllowedBrowserOrigin('https://shop.example', 'https://api.example', allowed)).toBe(true);
    expect(isAllowedBrowserOrigin('https://api.example', 'https://api.example', allowed)).toBe(true);
  });
  it('rejects unknown and opaque origins', () => {
    expect(isAllowedBrowserOrigin('https://evil.example', 'https://api.example', allowed)).toBe(false);
    expect(isAllowedBrowserOrigin('null', 'https://api.example', allowed)).toBe(false);
    expect(httpOrigin('https://user:password@shop.example')).toBeNull();
  });
});
