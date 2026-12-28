import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

const PREFIX = 'enc:v1:';

function key() {
  const secret = process.env.PASSWORD_ENCRYPTION_KEY;
  if (!secret) throw new Error('PASSWORD_ENCRYPTION_KEY is not set');
  return createHash('sha256').update(secret).digest();
}

export function encryptValue(plain: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

// Values saved before encryption was added have no prefix and are returned unchanged.
export function decryptValue(value: string) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value;
  const raw = Buffer.from(value.slice(PREFIX.length), 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

export const encryptMap = (m: Record<string, string>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, encryptValue(String(v))]));
export const decryptMap = (m: Record<string, string>) => Object.fromEntries(Object.entries(m ?? {}).map(([k, v]) => [k, decryptValue(v)]));
