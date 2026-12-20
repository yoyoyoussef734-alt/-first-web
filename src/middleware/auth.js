const crypto = require('crypto');
const config = require('../config');

// Compare secrets in constant time so response timing can't leak anything.
const same = (a, b) =>
  crypto.timingSafeEqual(
    crypto.createHash('sha256').update(String(a)).digest(),
    crypto.createHash('sha256').update(String(b)).digest()
  );

const fails = new Map(); // ip -> { recent: [timestamp], lockUntil: number }
const WINDOW = 10 * 60 * 1000;
const MAX_FAILS = 3;

// HTTP Basic auth for /admin. Serve over HTTPS in production.
module.exports = function auth(req, res, next) {
  const now = Date.now();
  const state = fails.get(req.ip) || { recent: [], lockUntil: 0 };
  if (state.lockUntil > now) {
    const seconds = Math.ceil((state.lockUntil - now) / 1000);
    res.set('Retry-After', String(seconds));
    return res.status(429).send('Too many failed logins. Try again in 10 minutes.');
  }
  if (state.lockUntil && state.lockUntil <= now) fails.delete(req.ip);
  const recent = state.recent.filter((t) => now - t < WINDOW);

  const header = req.headers.authorization || '';
  if (header.startsWith('Basic ')) {
    const raw = Buffer.from(header.slice(6), 'base64').toString();
    const i = raw.indexOf(':');
    const userOk = same(i < 0 ? raw : raw.slice(0, i), config.adminUser);
    const passOk = same(i < 0 ? '' : raw.slice(i + 1), config.adminPass);
    if (config.adminPass && userOk && passOk) {
      fails.delete(req.ip);
      return next();
    }
    recent.push(now);
    if (recent.length >= MAX_FAILS) {
      const lockUntil = now + WINDOW;
      fails.set(req.ip, { recent, lockUntil });
      res.set('Retry-After', String(WINDOW / 1000));
      return res.status(429).send('Too many failed logins. Try again in 10 minutes.');
    }
    fails.set(req.ip, { recent, lockUntil: 0 }); // count only real wrong attempts
  }
  res.set('WWW-Authenticate', 'Basic realm="admin"').status(401).send('Login required');
};
