const nodemailer = require('nodemailer');
const { mail } = require('./config');

const enabled = Boolean(mail.host && mail.to);
const transport = enabled
  ? nodemailer.createTransport({
      host: mail.host,
      port: mail.port,
      auth: mail.user ? { user: mail.user, pass: mail.pass } : undefined,
    })
  : null;

// Sends an alert to you. Failures are logged (without any secrets) and never block the customer.
function send(opts) {
  if (!enabled) return;
  transport.sendMail({ from: mail.from, to: mail.to, ...opts }).catch((err) => console.error('Email failed:', err.message));
}

function notifyNewInquiry(q) {
  const where = q.destinations.join(', ') || 'no destination chosen';
  send({
    replyTo: q.email,
    subject: `New inquiry: ${where} (${q.travelers} travelers)`,
    text: [
      `${q.name} <${q.email}>  Phone: ${q.phone || '-'}`,
      `Start date: ${q.startDate || '-'}   Days: ${q.days || '-'}   Travelers: ${q.travelers}`,
      `Budget per person: ${q.budget || '-'}`,
      `Destinations: ${where}`,
      `Interests: ${q.interests.join(', ') || '-'}`,
      `Language: ${q.lang}`,
      '',
      q.message || '(no message)',
    ].join('\n'),
  });
}

function notifyNewReview(r) {
  send({
    subject: `New review waiting for approval (${r.rating}/5)`,
    text: `${r.name}${r.country ? ' (' + r.country + ')' : ''}\nTrip: ${r.trip || '-'}\nRating: ${r.rating}/5\n\n${r.text}\n\nApprove or reject it at /admin/reviews`,
  });
}

module.exports = { notifyNewInquiry, notifyNewReview };
