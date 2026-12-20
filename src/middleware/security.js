const config = require('../config');

// Safe default headers for every response.
module.exports = function security(req, res, next) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    // The site only loads its own files plus Google Fonts, and only talks to its own server.
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
      "font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  };
  if (config.isProd) headers['Strict-Transport-Security'] = 'max-age=31536000'; // HTTPS only, once you are online
  res.set(headers);
  next();
};
