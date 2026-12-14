/**
 * Rate limiter ringan in-memory (sliding window per IP + bucket).
 * Digunakan untuk melindungi endpoint autentikasi dan AI dari spam / brute-force.
 */
function createRateLimiter({ windowMs = 60_000, max = 30, message = 'Terlalu banyak permintaan, coba lagi beberapa saat.' } = {}) {
  const hits = new Map();

  return function rateLimiter(req, res, next) {
    if (process.env.DISABLE_RATE_LIMIT === '1') return next();
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const record = hits.get(key);

    if (!record || now > record.resetAt) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (record.count >= max) {
      const retryAfter = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({ message });
    }

    record.count += 1;
    return next();
  };
}

module.exports = { createRateLimiter };
