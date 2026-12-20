const crypto = require('crypto');
const config = require('../config');

const SESSION_COOKIE = 'admin_session';
const SESSION_TTL = 12 * 60 * 60 * 1000;
const fails = new Map();
const WINDOW = 10 * 60 * 1000;
const MAX_FAILS = 3;

const same = (a, b) =>
  crypto.timingSafeEqual(
    crypto.createHash('sha256').update(String(a)).digest(),
    crypto.createHash('sha256').update(String(b)).digest()
  );

function isLocked(ip) {
  const state = fails.get(ip);
  if (!state) return false;
  if (state.lockUntil > Date.now()) return true;
  if (state.lockUntil) fails.delete(ip);
  return false;
}

function recordFailure(ip) {
  const now = Date.now();
  const state = fails.get(ip) || { recent: [], lockUntil: 0 };
  const recent = state.recent.filter((time) => now - time < WINDOW);
  recent.push(now);
  const lockUntil = recent.length >= MAX_FAILS ? now + WINDOW : 0;
  fails.set(ip, { recent, lockUntil });
  return lockUntil;
}

function signature(expires) {
  return crypto.createHmac('sha256', config.adminPass)
    .update(`${config.adminUser}:${expires}`)
    .digest('hex');
}

function cookieOptions() {
  return {
    httpOnly: true,
    secure: config.isProd,
    sameSite: 'lax',
    path: '/admin',
  };
}

function cookieValue(req) {
  const prefix = `${SESSION_COOKIE}=`;
  const item = (req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix));
  return item ? item.slice(prefix.length) : '';
}

function hasSession(req) {
  const [expires, provided] = cookieValue(req).split('.');
  const expiry = Number(expires);
  return Boolean(
    config.adminPass &&
    Number.isSafeInteger(expiry) &&
    expiry > Date.now() &&
    provided &&
    same(provided, signature(expiry))
  );
}

function verifyCredentials(user, pass) {
  return Boolean(config.adminPass && same(user, config.adminUser) && same(pass, config.adminPass));
}

function safeReturnUrl(value) {
  const target = String(value || '/admin');
  return /^\/admin(?:\/|$|\?)/.test(target) && !target.includes('\\') ? target : '/admin';
}

function redirectToLogin(req, res) {
  const returnUrl = safeReturnUrl(req.originalUrl);
  res.redirect(302, `/login?returnUrl=${encodeURIComponent(returnUrl)}`);
}

function auth(req, res, next) {
  if (isLocked(req.ip)) {
    const state = fails.get(req.ip);
    res.set('Retry-After', String(Math.ceil((state.lockUntil - Date.now()) / 1000)));
    return res.status(429).send('Too many failed logins. Try again in 10 minutes.');
  }

  if (hasSession(req)) return next();

  const header = req.headers.authorization || '';
  if (header.startsWith('Basic ')) {
    const raw = Buffer.from(header.slice(6), 'base64').toString();
    const i = raw.indexOf(':');
    const user = i < 0 ? raw : raw.slice(0, i);
    const pass = i < 0 ? '' : raw.slice(i + 1);
    if (verifyCredentials(user, pass)) {
      fails.delete(req.ip);
      auth.setSession(res);
      return next();
    }

    const lockUntil = recordFailure(req.ip);
    if (lockUntil) {
      res.set('Retry-After', String(WINDOW / 1000));
      return res.status(429).send('Too many failed logins. Try again in 10 minutes.');
    }
  }

  if (req.originalUrl.startsWith('/admin/api/')) {
    return res.status(401).json({ error: 'Authentication required', loginUrl: '/login?returnUrl=%2Fadmin' });
  }
  return redirectToLogin(req, res);
}

auth.verifyCredentials = verifyCredentials;
auth.isLocked = isLocked;
auth.recordFailure = recordFailure;
auth.clearFailures = (ip) => fails.delete(ip);
auth.safeReturnUrl = safeReturnUrl;
auth.setSession = (res) => {
  const expires = Date.now() + SESSION_TTL;
  res.cookie(SESSION_COOKIE, `${expires}.${signature(expires)}`, {
    ...cookieOptions(),
    maxAge: SESSION_TTL,
  });
};
auth.clearSession = (res) => res.clearCookie(SESSION_COOKIE, cookieOptions());

module.exports = auth;
