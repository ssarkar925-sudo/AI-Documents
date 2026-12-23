import crypto from 'node:crypto';

/** Derive a short, non-reversible version tag for binding sessions to the active PIN. */
export function computePinVersion(pinOrHash?: string | null): string {
  const trimmed = typeof pinOrHash === 'string' ? pinOrHash.trim() : '';
  if (!trimmed) return 'none';
  return crypto.createHash('sha256').update(trimmed).digest('hex').slice(0, 12);
}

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
    sign: (expiresAt: number, pinVersion = 'none') => {
      const version = /^[a-z0-9]{1,16}$/.test(pinVersion) ? pinVersion : computePinVersion(pinVersion);
      return `${expiresAt}.${version}.${signature(`${expiresAt}.${version}`)}`;
    },
    verify: (token: string, expectedPinVersion?: string) => {
      const parts = token.split('.');
      if (
        parts.length !== 3 ||
        !/^\d+$/.test(parts[0]) ||
        !/^[a-z0-9]{1,16}$/.test(parts[1]) ||
        !/^[a-f0-9]{64}$/.test(parts[2])
      ) {
        return false;
      }
      const expiresAt = Number(parts[0]);
      if (!Number.isSafeInteger(expiresAt) || Date.now() >= expiresAt) return false;
      if (expectedPinVersion !== undefined && parts[1] !== expectedPinVersion) return false;
      return crypto.timingSafeEqual(
        Buffer.from(parts[2], 'hex'),
        Buffer.from(signature(`${parts[0]}.${parts[1]}`), 'hex'),
      );
    },
  };
}
