// Per-user rate limit for endpoints that call the paid AI provider.
//
// In-memory and per-process: right for a single Node instance on shared
// hosting, and it resets on restart, which is acceptable for a cost guard.
// Keyed by the signed-in user (requireAuth must run first), so users behind
// one shared IP never block each other.
function rateLimit({ windowMs, max, message }) {
  const hits = new Map();

  return (req, res, next) => {
    const key = req.user ? `u:${req.user.userId}` : `ip:${req.ip}`;
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);

    if (recent.length >= max) {
      const retryAfter = Math.ceil((windowMs - (now - recent[0])) / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ error: message });
    }

    recent.push(now);
    hits.set(key, recent);

    // Keep the map from growing forever.
    if (hits.size > 5000) {
      for (const [k, times] of hits) if (!times.some((t) => now - t < windowMs)) hits.delete(k);
    }
    next();
  };
}

module.exports = { rateLimit };
