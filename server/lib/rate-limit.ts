interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
let lastSweep = Date.now();

function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

/**
 * Fixed-window limiter for a single process.
 *
 * Registration gets a deliberately generous budget: a campus NAT can put
 * hundreds of students behind one address in the same minute. Sensitive
 * endpoints (recovery, login, resend) get their own tight buckets. If the app
 * is ever run on more than one instance, move these counters to the database
 * or a shared store; the limits are advisory protection, not the only guard.
 */
export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  sweep(now);
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0, remaining: limit - 1 };
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((bucket.resetAt - now) / 1000),
      remaining: 0,
    };
  }
  return { allowed: true, retryAfterSeconds: 0, remaining: limit - bucket.count };
}

export function clientKey(ip: string, scope: string): string {
  return `${scope}:${ip}`;
}
