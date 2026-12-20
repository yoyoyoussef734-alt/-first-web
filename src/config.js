// ALL secrets are read here, from the .env file or from your host's "environment variables".
// They never go into public/ (the website files), and their values are never printed.
require('dotenv').config();

const env = process.env;
const config = {
  port: Number(env.PORT) || 3000,
  isProd: env.NODE_ENV === 'production',
  adminUser: env.ADMIN_USER || 'admin',
  adminPass: env.ADMIN_PASS || '',
  mail: {
    host: env.SMTP_HOST || '',
    port: Number(env.SMTP_PORT) || 587,
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.MAIL_FROM || '',
    to: env.MAIL_TO || '',
  },
};

// Start-up warnings. These mention the NAME of a setting, never its value.
const warnings = [];
if (!config.adminPass) {
  warnings.push('ADMIN_PASS is not set, so the admin pages stay locked. Set it in your .env file.');
} else if (config.adminPass.length < 12 || /^(change-this|password|admin|123456)/i.test(config.adminPass)) {
  warnings.push('ADMIN_PASS is weak. Use at least 12 characters and avoid common words.');
}
if (config.mail.host && !config.mail.to) warnings.push('SMTP_HOST is set but MAIL_TO is empty, so no email alerts will be sent.');
if (config.mail.host && !config.mail.from) warnings.push('SMTP_HOST is set but MAIL_FROM is empty.');

module.exports = Object.freeze({ ...config, warnings });
