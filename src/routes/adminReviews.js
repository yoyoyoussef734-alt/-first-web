const express = require('express');
const reviews = require('../reviews');

const router = express.Router();
const STATUSES = ['pending', 'approved', 'rejected'];
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

router.get('/', (req, res) => {
  const rows = reviews.list();
  const body = rows
    .map(
      (r) => `<tr>
  <td>${esc(r.created.slice(0, 16).replace('T', ' '))}</td>
  <td><b>${esc(r.name)}</b><br>${esc(r.country || '')}<br><i>${esc(r.trip || '')}</i></td>
  <td>${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</td>
  <td class="msg">${esc(r.text)}</td>
  <td>${esc(r.status)}</td>
  <td>
    <form method="post" action="/admin/reviews/status/${r.id}" style="display:inline">
      <button name="status" value="approved">Approve</button>
      <button name="status" value="rejected">Reject</button>
    </form>
    <form method="post" action="/admin/reviews/delete/${r.id}" style="display:inline" onsubmit="return confirm('Delete this review?')"><button>Delete</button></form>
  </td>
</tr>`
    )
    .join('');
  const pending = rows.filter((r) => r.status === 'pending').length;
  res.send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Reviews</title>
<style>body{font:15px system-ui;margin:20px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top}.msg{white-space:pre-wrap;max-width:360px}</style>
<h1>Reviews (${pending} waiting for approval)</h1>
<p><a href="/admin">← Inquiries</a> · <a href="/admin/tours">Edit tours</a></p>
<table><tr><th>Date</th><th>Guest</th><th>Rating</th><th>Review</th><th>Status</th><th></th></tr>${body}</table>`);
});

router.post('/status/:id', (req, res) => {
  if (STATUSES.includes(req.body.status)) reviews.setStatus(Number(req.params.id), req.body.status);
  res.redirect('/admin/reviews');
});

router.post('/delete/:id', (req, res) => {
  reviews.remove(Number(req.params.id));
  res.redirect('/admin/reviews');
});

module.exports = router;
