// Tour content (texts, durations, photos) managed from /admin/tours.
// Stored in data/content.json. On first run it is filled from src/seed/tours.json (the tours the site shipped with).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const seed = require('./seed/tours.json');

const file = process.env.CONTENT_FILE || path.join(__dirname, '..', 'data', 'content.json');
const IMG_ROOT = process.env.IMAGES_DIR || path.join(__dirname, '..', 'public', 'images');
const CITIES = Object.keys(seed.tours);
const LANGS = ['en', 'tr', 'it'];
const MAX_PHOTOS = 8;

fs.mkdirSync(path.dirname(file), { recursive: true });

let data;
function save() {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, file);
}
try {
  data = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (err) {
  if (err.code !== 'ENOENT') throw new Error('Cannot read ' + file + ': ' + err.message); // never overwrite a damaged file
  data = JSON.parse(JSON.stringify(seed));
  save();
}

// Tour numbers are permanent: a number is never given out twice, even after a tour is deleted (old links stay safe).
data.next = data.next || {};
for (const c of CITIES) data.next[c] = Math.max(data.next[c] || 0, (data.tours[c] || []).reduce((m, t) => Math.max(m, t.id), 0) + 1);

// "|" is used as a separator in the website's data, so it is not allowed in texts.
const clean = (s, max) => String(s ?? '').replace(/[|\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);
const cleanLang = (l = {}) => ({
  title: clean(l.title, 80),
  desc: clean(l.desc, 160),
  overview: clean(l.overview, 400),
  h: [0, 1, 2].map((i) => clean((l.h || [])[i], 100)),
});
const photoOk = (p) => typeof p === 'string' && /^tours\/(uploads\/)?[A-Za-z0-9_-]+\.jpg$/.test(p) && fs.existsSync(path.join(IMG_ROOT, p));

function cleanTour(input, id) {
  const dur = Math.round((Number(input.dur) || 1) * 2) / 2;
  const t = {
    id,
    published: input.published !== false,
    dur: Math.min(60, Math.max(0.5, dur)),
    kind: input.kind === 's' ? 's' : 'l',
    photos: (Array.isArray(input.photos) ? input.photos : []).filter(photoOk).slice(0, MAX_PHOTOS),
  };
  for (const l of LANGS) t[l] = cleanLang(input[l]);
  if (!t.en.title) throw new Error('The English title is required');
  return t;
}

const find = (city, id) => (data.tours[city] || []).find((t) => t.id === id);
const referenced = (p) => Object.values(data.tours).flat().some((t) => t.photos.includes(p));
function dropUnusedUploads(paths) {
  for (const p of paths) {
    if (p.startsWith('tours/uploads/') && !referenced(p)) {
      try { fs.unlinkSync(path.join(IMG_ROOT, p)); } catch (e) { /* already gone */ }
    }
  }
}

module.exports = {
  CITIES,
  all: () => JSON.parse(JSON.stringify(data)),

  create(city) {
    if (!CITIES.includes(city)) throw new Error('Unknown city');
    const id = data.next[city]++;
    const t = { id, published: false, dur: 1, kind: 'l', photos: [], en: cleanLang({ title: 'New tour' }), tr: cleanLang(), it: cleanLang() };
    data.tours[city].push(t);
    save();
    return t;
  },

  update(city, id, input) {
    const old = find(city, id);
    if (!old) throw new Error('Tour not found');
    const t = cleanTour(input, id);
    const removed = old.photos.filter((p) => !t.photos.includes(p));
    data.tours[city][data.tours[city].indexOf(old)] = t;
    save();
    dropUnusedUploads(removed);
    return t;
  },

  remove(city, id) {
    const old = find(city, id);
    if (!old) throw new Error('Tour not found');
    data.tours[city] = data.tours[city].filter((t) => t.id !== id);
    save();
    dropUnusedUploads(old.photos);
  },

  move(city, id, dir) {
    const a = data.tours[city] || [];
    const i = a.findIndex((t) => t.id === id), j = i + (dir < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    save();
  },

  // Saves an uploaded JPEG (already checked by the route) and returns its path under /images/
  savePhoto(buf) {
    const rel = 'tours/uploads/' + crypto.randomBytes(8).toString('hex') + '.jpg';
    fs.mkdirSync(path.join(IMG_ROOT, 'tours', 'uploads'), { recursive: true });
    fs.writeFileSync(path.join(IMG_ROOT, rel), buf);
    return rel;
  },

  // The shape the website already understands. Only published tours. Empty Turkish/Italian fields fall back to English.
  exportPublic() {
    const TO = {}, DET = {}, TID = {}, PH = {};
    for (const c of CITIES) {
      TO[c] = []; DET[c] = []; TID[c] = []; PH[c] = [];
      for (const t of data.tours[c]) {
        if (!t.published) continue;
        const en = t.en, row = [t.dur], det = [t.kind];
        for (const l of LANGS) {
          const x = t[l] || {};
          const h = (x.h || []).filter(Boolean);
          row.push((x.title || en.title) + '|' + (x.desc || en.desc));
          det.push([x.overview || en.overview].concat(h.length ? h : en.h.filter(Boolean)).join('|'));
        }
        TO[c].push(row); DET[c].push(det); TID[c].push(t.id); PH[c].push(t.photos.filter(photoOk));
      }
    }
    return { TO, DET, TID, PH };
  },
};
