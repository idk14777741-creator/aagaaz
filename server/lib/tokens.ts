import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt } from 'node:crypto';
import { env } from '../env';

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/** 32 random bytes, URL-safe. This is the only secret inside the QR code. */
export function createToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(`aagaaz:ticket:${token}`).digest('hex');
}

export function createTicketCode(): string {
  const pick = () => CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  const group = () => Array.from({ length: 4 }, pick).join('');
  return `AAG-${group()}-${group()}`;
}

let cachedKey: Buffer | null = null;
function key(): Buffer {
  if (!cachedKey) {
    cachedKey = createHash('sha256').update(`aagaaz:ticket-enc:v1:${env.ticketSecret}`).digest();
  }
  return cachedKey;
}

/** AES-256-GCM so a database dump alone cannot reproduce scannable passes. */
export function encryptToken(token: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${encrypted.toString('base64url')}.${tag.toString('base64url')}`;
}

export function decryptToken(payload: string): string {
  const [version, ivPart, dataPart, tagPart] = payload.split('.');
  if (version !== 'v1' || !ivPart || !dataPart || !tagPart) {
    throw new Error('Unrecognised ticket payload');
  }
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(ivPart, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataPart, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

/**
 * Accepts either a raw token or a scanned URL / QR payload and returns the
 * bare token. Rejects anything that is not plausibly ours.
 */
export function extractToken(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  let candidate = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      const segments = url.pathname.split('/').filter(Boolean);
      const index = segments.indexOf('t');
      candidate = index >= 0 ? (segments[index + 1] ?? '') : (segments.at(-1) ?? '');
    } catch {
      return null;
    }
  }
  if (candidate.length < 20 || candidate.length > 128) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(candidate)) return null;
  return candidate;
}
