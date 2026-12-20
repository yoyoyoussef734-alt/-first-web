// Simple in-memory limiter: max `limit` requests per `windowMs` per IP.
module.exports = function rateLimit(limit = 10, windowMs = 10 * 60 * 1000) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const recent = (hits.get(req.ip) || []).filter((t) => now - t < windowMs);
    recent.push(now);
    hits.set(req.ip, recent);
    if (recent.length > limit) return res.status(429).json({ error: 'Too many requests' });
    next();
  };
};
