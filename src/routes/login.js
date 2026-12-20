const express = require('express');
const auth = require('../middleware/auth');

const router = express.Router();
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}[c]));

router.get('/', (req, res) => {
  const returnUrl = auth.safeReturnUrl(req.query.returnUrl);
  const error = req.query.error === '1' ? '<p class="error">Incorrect username or password.</p>' : '';
  res.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Admin login</title>
<style>body{font:16px system-ui,sans-serif;background:#f2f6f7;color:#102a43;margin:0;min-height:100vh;display:grid;place-items:center}.card{width:min(360px,calc(100% - 32px));background:white;padding:24px;border:1px solid #d5e0e6;border-radius:12px}label{display:block;margin:14px 0 4px}input{width:100%;padding:10px;border:1px solid #b9c7d1;border-radius:6px;font:inherit;box-sizing:border-box}button{margin-top:18px;padding:10px 16px;background:#0f3b5f;color:white;border:0;border-radius:6px;font:inherit;cursor:pointer}.error{color:#a12622}</style>
</head><body><main class="card"><h1>Admin login</h1>${error}
<form method="post" action="/login">
<input type="hidden" name="returnUrl" value="${escapeHtml(returnUrl)}">
<label for="username">Username</label><input id="username" name="username" autocomplete="username" required autofocus>
<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required>
<button type="submit">Sign in</button></form></main></body></html>`);
});

router.post('/', (req, res) => {
  if (auth.isLocked(req.ip)) {
    res.set('Retry-After', '600');
    return res.status(429).send('Too many failed logins. Try again in 10 minutes.');
  }

  if (!auth.verifyCredentials(req.body.username, req.body.password)) {
    if (auth.recordFailure(req.ip)) {
      res.set('Retry-After', '600');
      return res.status(429).send('Too many failed logins. Try again in 10 minutes.');
    }
    const returnUrl = auth.safeReturnUrl(req.body.returnUrl);
    return res.redirect(302, `/login?returnUrl=${encodeURIComponent(returnUrl)}&error=1`);
  }

  auth.clearFailures(req.ip);
  auth.setSession(res);
  return res.redirect(302, auth.safeReturnUrl(req.body.returnUrl));
});

module.exports = router;
