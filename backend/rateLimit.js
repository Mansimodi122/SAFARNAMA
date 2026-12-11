/**
 * Simple in-memory fixed/sliding-window rate limiter keyed by client IP and bucket name.
 */
export function createRateLimiter({ windowMs = 15 * 60 * 1000, max = null, disabled = false } = {}) {
  const hits = new Map();

  function prune(now) {
    if (hits.size < 2000) return;
    for (const [key, entry] of hits.entries()) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }

  return {
    check(req, bucket = "default", routeMax = 30) {
      const limit = Number.isFinite(max) && max > 0 ? Math.min(max, routeMax) : routeMax;
      if (disabled) return { allowed: true, remaining: limit, retryAfterSec: 0 };
      const now = Date.now();
      prune(now);

      const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
      const ip = forwarded || req.socket?.remoteAddress || "unknown";
      const key = `${bucket}:${ip}`;
      let entry = hits.get(key);

      if (!entry || entry.resetAt <= now) {
        entry = { count: 0, resetAt: now + windowMs };
        hits.set(key, entry);
      }

      entry.count += 1;
      const remaining = Math.max(0, limit - entry.count);
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      return {
        allowed: entry.count <= limit,
        remaining,
        retryAfterSec
      };
    }
  };
}
