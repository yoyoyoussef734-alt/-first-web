const express = require('express');
const db = require('../db');
const rateLimit = require('../middleware/rateLimit');
const { notifyNewInquiry } = require('../mailer');

const router = express.Router();
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const list = (v) => (Array.isArray(v) ? v.slice(0, 20).map((x) => text(x, 40)).filter(Boolean) : []);

router.post('/', rateLimit(10), (req, res) => {
  const b = req.body || {};
  const name = text(b.name, 100);
  const email = text(b.email, 150);
  if (!name || !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Invalid name or email' });
  if (b.consent !== true) return res.status(400).json({ error: 'Consent required' });

  const q = {
    name,
    email,
    phone: text(b.phone, 30),
    startDate: /^\d{4}-\d{2}-\d{2}$/.test(b.startDate) ? b.startDate : '',
    days: Math.max(0, Math.min(365, Number(b.days) || 0)),
    travelers: Math.max(1, Math.min(100, Number(b.travelers) || 1)),
    budget: text(b.budget, 40),
    destinations: list(b.destinations),
    interests: list(b.interests),
    message: text(b.message, 1500),
    lang: ['en', 'tr', 'it'].includes(b.lang) ? b.lang : 'en',
  };
  db.add(q);
  notifyNewInquiry(q);
  res.json({ ok: true });
});

module.exports = router;
