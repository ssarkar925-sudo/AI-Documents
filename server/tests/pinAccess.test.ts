import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { ShopStore } from '../src/shopStore.js';

describe('counter PIN access', () => {
  let dir: string;
  let app: ReturnType<typeof createApp>['app'];
  beforeEach(async () => {
    vi.stubEnv('SHOP_PIN', '4321');
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'docprint-pin-'));
    app = createApp({ shopStore: new ShopStore(path.join(dir, 'shop.json')) }).app;
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await fs.rm(dir, { recursive: true, force: true });
  });
  it('rejects PINs in URLs and accepts the header for compatibility', async () => {
    await request(app).get('/api/shop/stats?pin=4321').expect(401);
    await request(app).get('/api/shop/stats').set('x-shop-pin', '4321').expect(200);
  });
  it('shares the failure limit between header and login attempts', async () => {
    for (let i = 0; i < 10; i++) {
      await request(app).get('/api/shop/stats').set('x-shop-pin', 'wrong').expect(401);
    }
    await request(app).post('/api/auth/verify-pin').send({ pin: '4321' }).expect(429);
    const blocked = await request(app).get('/api/shop/stats').set('x-shop-pin', '4321').expect(429);
    expect(blocked.body.error).toMatch(/too many/i);
  });
});
