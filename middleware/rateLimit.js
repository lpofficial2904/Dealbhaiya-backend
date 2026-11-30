module.exports = function createRateLimiter() {
  const limits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [key, value] of limits)
      if (now > value.until) limits.delete(key);
  }, 60000).unref();
  function rateLimit(max, duration) {
    return (req, res, next) => {
      const key = `${req.ip}:${req.baseUrl}:${req.path}`;
      const now = Date.now();
      let record = limits.get(key);
      if (!record || record.until < now) {
        record = { count: 0, until: now + duration };
        limits.set(key, record);
      }
      if (++record.count > max) {
        res.set("Retry-After", String(Math.ceil((record.until - now) / 1000)));
        return res
          .status(429)
          .json({ error: "Too many attempts. Please try again later." });
      }
      next();
    };
  }
  return rateLimit;
};
