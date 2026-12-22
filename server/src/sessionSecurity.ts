import crypto from 'node:crypto';

/** Create a signer with an explicit production secret and an ephemeral dev key. */
export function createSessionSigner(env: NodeJS.ProcessEnv = process.env) {
  const configured = env.SESSION_SECRET?.trim();
  const production = env.NODE_ENV === 'production' || Boolean(env.VERCEL);
  if (production && (!configured || Buffer.byteLength(configured) < 32)) {
    throw new Error('SESSION_SECRET must contain at least 32 bytes in production');
  }
  const key = configured || crypto.randomBytes(32);
  const signature = (payload: string) => crypto.createHmac('sha256', key).update(payload).digest('hex');
  return {
    sign: (expiresAt: number) => `${expiresAt}.${signature(String(expiresAt))}`,
    verify: (token: string) => {
      const parts = token.split('.');
      if (parts.length !== 2 || !/^\d+$/.test(parts[0]) || !/^[a-f0-9]{64}$/.test(parts[1])) return false;
      const expiresAt = Number(parts[0]);
      if (!Number.isSafeInteger(expiresAt) || Date.now() >= expiresAt) return false;
      return crypto.timingSafeEqual(Buffer.from(parts[1], 'hex'), Buffer.from(signature(parts[0]), 'hex'));
    },
  };
}
