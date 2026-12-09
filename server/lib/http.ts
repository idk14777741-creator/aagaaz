import type { Context } from 'hono';
import { env } from '../env';

/**
 * Client address for rate limiting.
 *
 * Forwarded headers are ignored unless TRUST_PROXY_HOPS says exactly how many
 * proxies sit in front of the app, and even then we take the entry that many
 * hops from the right (the address the nearest trusted proxy observed), never
 * the left-most value a client can forge.
 */
export function clientIp(c: Context): string {
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)
    ?.incoming;
  const remote = incoming?.socket?.remoteAddress ?? 'local';
  if (env.trustProxyHops <= 0) return remote;

  const forwarded = c.req.header('x-forwarded-for');
  if (!forwarded) {
    return c.req.header('cf-connecting-ip')?.trim() || remote;
  }
  const chain = forwarded
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const index = chain.length - env.trustProxyHops;
  return chain[index] ?? remote;
}
