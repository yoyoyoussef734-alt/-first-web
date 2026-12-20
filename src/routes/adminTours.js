const express = require('express');
const content = require('../content');

// Mounted at /admin/api (behind the admin login). Only accepts JSON, which also blocks cross-site form posts.
const router = express.Router();
const MAX_PHOTO_BYTES = 6 * 1024 * 1024;

router.use((req, res, next) => {
  if ((req.method === 'POST' || req.method === 'PUT') && !req.is('json')) return res.status(415).json({ error: 'JSON only' });
  next();
});

const wrap = (fn) => (req, res) => {
  try { res.json(fn(req)); } catch (err) { res.status(400).json({ error: err.message }); }
};

router.get('/tours', wrap(() => ({ cities: content.CITIES, tours: content.all().tours })));
router.post('/tours/:city', wrap((req) => content.create(req.params.city)));
router.put('/tours/:city/:id', wrap((req) => content.update(req.params.city, Number(req.params.id), req.body || {})));
router.delete('/tours/:city/:id', wrap((req) => { content.remove(req.params.city, Number(req.params.id)); return { ok: true }; }));
router.post('/tours/:city/:id/move', wrap((req) => { content.move(req.params.city, Number(req.params.id), Number(req.body && req.body.dir)); return { ok: true }; }));

// Photo upload: the admin page shrinks the picture and sends it as a JPEG data URL.
router.post('/photo', (req, res) => {
  const prefix = 'data:image/jpeg;base64,';
  const s = String((req.body && req.body.dataUrl) || '');
  if (!s.startsWith(prefix)) return res.status(400).json({ error: 'Send a JPEG image' });
  const buf = Buffer.from(s.slice(prefix.length), 'base64');
  if (buf.length > MAX_PHOTO_BYTES) return res.status(413).json({ error: 'Photo is too large' });
  if (!(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) return res.status(400).json({ error: 'Not a valid JPEG' });
  res.json({ path: content.savePhoto(buf) });
});

module.exports = router;
