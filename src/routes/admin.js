const express = require('express');
const db = require('../db');

const reviews = require('../reviews');

const router = express.Router();
const STATUSES = ['new', 'contacted', 'booked', 'closed'];

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dests = (r) => (r.destinations && r.destinations.length ? r.destinations : r.destination ? [r.destination] : []);

router.get('/', (req, res) => {
  const rows = db.list();
  const body = rows
    .map(
      (r) => `<tr>
  <td>${esc(r.created.slice(0, 16).replace('T', ' '))}</td>
  <td><b>${esc(r.name)}</b><br><a href="mailto:${esc(r.email)}">${esc(r.email)}</a><br>${esc(r.phone || '')}</td>
  <td>Start: ${esc(r.startDate || '-')}<br>Days: ${esc(r.days || '-')}<br>People: ${esc(r.travelers)}<br>Budget: ${esc(r.budget || '-')}</td>
  <td>${esc(dests(r).join(', '))}<br><i>${esc((r.interests || []).join(', '))}</i></td>
  <td class="msg">${esc(r.message || '')}</td>
  <td>${esc(r.lang)}</td>
  <td><form method="post" action="/admin/status/${r.id}">
    <select name="status" onchange="this.form.submit()">
      ${STATUSES.map((s) => `<option${s === r.status ? ' selected' : ''}>${s}</option>`).join('')}
    </select></form></td>
  <td><form method="post" action="/admin/delete/${r.id}" onsubmit="return confirm('Delete this inquiry?')"><button>Delete</button></form></td>
</tr>`
    )
    .join('');
  res.send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Inquiries</title>
<style>body{font:15px system-ui;margin:20px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top}.msg{white-space:pre-wrap;max-width:320px}</style>
<h1>Inquiries (${rows.length})</h1>
<p><a href="/admin/tours">Edit tours</a> · <a href="/admin/reviews">Reviews (${reviews.list().filter((r) => r.status === 'pending').length} waiting)</a> · <a href="/admin/export.csv">Download CSV</a></p>
<table><tr><th>Date</th><th>Customer</th><th>Trip</th><th>Destinations / interests</th><th>Message</th><th>Lang</th><th>Status</th><th></th></tr>${body}</table>`);
});

router.post('/status/:id', (req, res) => {
  if (STATUSES.includes(req.body.status)) db.setStatus(Number(req.params.id), req.body.status);
  res.redirect('/admin');
});

router.post('/delete/:id', (req, res) => {
  db.remove(Number(req.params.id));
  res.redirect('/admin');
});

router.get('/export.csv', (req, res) => {
  // Quote every cell; prefix risky leading characters so spreadsheets don't run them as formulas.
  const cell = (v) => '"' + String(v ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1") + '"';
  const lines = db.list().map((r) =>
    [r.created, r.name, r.email, r.phone, r.startDate, r.days, r.travelers, r.budget, dests(r).join('; '), (r.interests || []).join('; '), r.message, r.lang, r.status]
      .map(cell).join(',')
  );
  res.type('text/csv').send('created,name,email,phone,start_date,days,travelers,budget,destinations,interests,message,lang,status\n' + lines.join('\n'));
});

module.exports = router;
