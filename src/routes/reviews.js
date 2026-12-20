const express = require('express');
const reviews = require('../reviews');
const rateLimit = require('../middleware/rateLimit');
const { notifyNewReview } = require('../mailer');

const router = express.Router();
const text = (v, max) => String(v ?? '').trim().slice(0, max);

// Public: only approved reviews, and never anything private.
router.get('/', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(
    reviews.list()
      .filter((r) => r.status === 'approved')
      .slice(0, 30)
      .map((r) => ({ n: r.name, c: r.country, r: r.rating, trip: r.trip, t: r.text, created: r.created }))
  );
});

// Public: new reviews wait for your approval before they appear.
router.post('/', rateLimit(3), (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true }); // hidden honeypot field: bots fill it in, people don't

  const name = text(b.name, 60);
  const body = text(b.text, 600);
  const rating = Math.round(Number(b.rating));
  if (!name || body.length < 10 || !(rating >= 1 && rating <= 5)) return res.status(400).json({ error: 'Invalid review' });
  if (b.consent !== true) return res.status(400).json({ error: 'Consent required' });

  const row = {
    name,
    country: text(b.country, 60),
    trip: text(b.trip, 80),
    rating,
    text: body,
    lang: ['en', 'tr', 'it'].includes(b.lang) ? b.lang : 'en',
  };
  reviews.add(row);
  notifyNewReview(row);
  res.json({ ok: true });
});

module.exports = router;
