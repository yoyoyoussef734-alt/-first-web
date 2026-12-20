import initialContent from '../data/content.json' with { type: 'json' };

const LANGS = ['en', 'tr', 'it'];
const CITIES = Object.keys(initialContent.tours);
const MAX_PHOTOS = 8;
const MAX_PHOTO_BYTES = 6 * 1024 * 1024;
const SESSION_TTL = 12 * 60 * 60;
const encoder = new TextEncoder();
const loginFailures = new Map();
const requestHits = new Map();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function response(body, status = 200, headers = {}) {
  return new Response(body, { status, headers });
}

function json(body, status = 200, headers = {}) {
  return response(JSON.stringify(body), status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...headers,
  });
}

function redirect(location, headers = {}) {
  return response(null, 302, { Location: location, ...headers });
}

function secure(responseToSecure) {
  const headers = new Headers(responseToSecure.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  headers.set(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
      "font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
  headers.set('Strict-Transport-Security', 'max-age=31536000');
  return new Response(responseToSecure.body, {
    status: responseToSecure.status,
    statusText: responseToSecure.statusText,
    headers,
  });
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function clean(value, max) {
  return String(value ?? '').replace(/[|\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);
}

function text(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

function cleanLang(value = {}) {
  return {
    title: clean(value.title, 80),
    desc: clean(value.desc, 160),
    overview: clean(value.overview, 400),
    h: [0, 1, 2].map((i) => clean((value.h || [])[i], 100)),
  };
}

async function readJson(request, maxBytes = 20 * 1024) {
  if (!request.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    throw new HttpError(415, 'JSON only');
  }
  const length = Number(request.headers.get('content-length') || 0);
  if (length > maxBytes) throw new HttpError(413, 'Request is too large');
  const text = await request.text();
  if (encoder.encode(text).byteLength > maxBytes) throw new HttpError(413, 'Request is too large');
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Expected an object');
    return body;
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

async function ensureSeeded(env) {
  const initialized = await env.DB.prepare('SELECT value FROM settings WHERE key = ?')
    .bind('initial-content-v1')
    .first();
  if (initialized) return;

  const statements = [];
  for (const city of CITIES) {
    const tours = initialContent.tours[city] || [];
    tours.forEach((tour, position) => {
      statements.push(
        env.DB.prepare('INSERT OR IGNORE INTO tours (city, id, position, payload) VALUES (?, ?, ?, ?)')
          .bind(city, tour.id, position, JSON.stringify(tour))
      );
    });
    const maxId = tours.reduce((max, tour) => Math.max(max, tour.id), 0);
    statements.push(
      env.DB.prepare('INSERT OR IGNORE INTO tour_counters (city, last_id) VALUES (?, ?)')
        .bind(city, maxId)
    );
  }
  statements.push(
    env.DB.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
      .bind('initial-content-v1', '1')
  );
  await env.DB.batch(statements);
}

async function listTours(env, city) {
  await ensureSeeded(env);
  const { results } = await env.DB.prepare('SELECT payload FROM tours WHERE city = ? ORDER BY position, id')
    .bind(city)
    .all();
  return results.map((row) => JSON.parse(row.payload));
}

async function allTours(env) {
  await ensureSeeded(env);
  const { results } = await env.DB.prepare('SELECT city, payload FROM tours ORDER BY city, position, id').all();
  const tours = Object.fromEntries(CITIES.map((city) => [city, []]));
  for (const row of results) {
    if (tours[row.city]) tours[row.city].push(JSON.parse(row.payload));
  }
  return tours;
}

function exportPublic(tours) {
  const TO = {}, DET = {}, TID = {}, PH = {};
  for (const city of CITIES) {
    TO[city] = [];
    DET[city] = [];
    TID[city] = [];
    PH[city] = [];
    for (const tour of tours[city] || []) {
      if (!tour.published) continue;
      const english = tour.en || {};
      const row = [tour.dur];
      const detail = [tour.kind];
      for (const language of LANGS) {
        const content = tour[language] || {};
        const highlights = (content.h || []).filter(Boolean);
        const fallbackHighlights = (english.h || []).filter(Boolean);
        row.push(`${content.title || english.title || ''}|${content.desc || english.desc || ''}`);
        detail.push([content.overview || english.overview || ''].concat(
          highlights.length ? highlights : fallbackHighlights
        ).join('|'));
      }
      TO[city].push(row);
      DET[city].push(detail);
      TID[city].push(tour.id);
      PH[city].push(Array.isArray(tour.photos) ? tour.photos : []);
    }
  }
  return { TO, DET, TID, PH };
}

function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}

function rateAllowed(request, bucket, limit, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const key = `${bucket}:${clientIp(request)}`;
  const recent = (requestHits.get(key) || []).filter((time) => now - time < windowMs);
  recent.push(now);
  requestHits.set(key, recent);
  return recent.length <= limit;
}

function loginLocked(request) {
  const state = loginFailures.get(clientIp(request));
  if (!state) return false;
  if (state.lockUntil > Date.now()) return true;
  if (state.lockUntil) loginFailures.delete(clientIp(request));
  return false;
}

function recordLoginFailure(request) {
  const ip = clientIp(request);
  const now = Date.now();
  const recent = (loginFailures.get(ip)?.recent || []).filter((time) => now - time < 10 * 60 * 1000);
  recent.push(now);
  const lockUntil = recent.length >= 3 ? now + 10 * 60 * 1000 : 0;
  loginFailures.set(ip, { recent, lockUntil });
  return Boolean(lockUntil);
}

function safeReturnUrl(value) {
  const target = String(value || '/admin');
  return /^\/admin(?:\/|$|\?)/.test(target) && !target.includes('\\') ? target : '/admin';
}

function sessionCookie(request) {
  const prefix = 'admin_session=';
  return (request.headers.get('Cookie') || '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length) || '';
}

async function hmacKey(env) {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(env.ADMIN_PASS || ''),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function sessionIsValid(request, env) {
  if (!env.ADMIN_PASS) return false;
  const [expires, signature] = sessionCookie(request).split('.');
  const timestamp = Number(expires);
  if (!Number.isSafeInteger(timestamp) || timestamp <= Date.now() || !/^[a-f0-9]{64}$/.test(signature || '')) return false;
  const data = encoder.encode(`${env.ADMIN_USER || 'admin'}:${timestamp}`);
  const signatureBytes = Uint8Array.from(signature.match(/.{2}/g), (byte) => parseInt(byte, 16));
  return crypto.subtle.verify('HMAC', await hmacKey(env), signatureBytes, data);
}

async function constantTimeEqual(a, b) {
  const [left, right] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(String(a))),
    crypto.subtle.digest('SHA-256', encoder.encode(String(b))),
  ]);
  const x = new Uint8Array(left), y = new Uint8Array(right);
  let difference = 0;
  for (let i = 0; i < x.length; i++) difference |= x[i] ^ y[i];
  return difference === 0;
}

async function credentialsValid(user, password, env) {
  if (!env.ADMIN_PASS) return false;
  const [userMatches, passwordMatches] = await Promise.all([
    constantTimeEqual(user, env.ADMIN_USER || 'admin'),
    constantTimeEqual(password, env.ADMIN_PASS),
  ]);
  return userMatches && passwordMatches;
}

async function setSessionCookie(env) {
  const expires = Date.now() + SESSION_TTL * 1000;
  const data = encoder.encode(`${env.ADMIN_USER || 'admin'}:${expires}`);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(env), data));
  const hex = Array.from(signature, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `admin_session=${expires}.${hex}; Path=/admin; Max-Age=${SESSION_TTL}; HttpOnly; Secure; SameSite=Lax`;
}

async function authenticate(request, env) {
  if (loginLocked(request)) {
    return response('Too many failed logins. Try again in 10 minutes.', 429, { 'Retry-After': '600' });
  }
  if (await sessionIsValid(request, env)) return null;

  const path = new URL(request.url).pathname;
  if (path.startsWith('/admin/api/')) {
    return json({ error: 'Authentication required', loginUrl: '/login?returnUrl=%2Fadmin' }, 401);
  }
  const returnUrl = safeReturnUrl(path + new URL(request.url).search);
  return redirect(`/login?returnUrl=${encodeURIComponent(returnUrl)}`);
}

function loginPage(returnUrl, showError = false) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Admin login</title>
<style>body{font:16px system-ui,sans-serif;background:#f2f6f7;color:#102a43;margin:0;min-height:100vh;display:grid;place-items:center}.card{width:min(360px,calc(100% - 32px));background:white;padding:24px;border:1px solid #d5e0e6;border-radius:12px}label{display:block;margin:14px 0 4px}input{width:100%;padding:10px;border:1px solid #b9c7d1;border-radius:6px;font:inherit;box-sizing:border-box}button{margin-top:18px;padding:10px 16px;background:#0f3b5f;color:white;border:0;border-radius:6px;font:inherit;cursor:pointer}.error{color:#a12622}</style>
</head><body><main class="card"><h1>Admin login</h1>${showError ? '<p class="error">Incorrect username or password.</p>' : ''}
<form method="post" action="/login">
<input type="hidden" name="returnUrl" value="${escapeHtml(returnUrl)}">
<label for="username">Username</label><input id="username" name="username" autocomplete="username" required autofocus>
<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required>
<button type="submit">Sign in</button></form></main></body></html>`;
}

async function handleLogin(request, env, url) {
  if (request.method === 'GET') {
    return response(loginPage(safeReturnUrl(url.searchParams.get('returnUrl')), url.searchParams.get('error') === '1'), 200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
  }
  if (request.method !== 'POST') return response('Method not allowed', 405, { Allow: 'GET, POST' });
  if (Number(request.headers.get('content-length') || 0) > 16 * 1024) {
    return response('Request is too large', 413);
  }
  if (loginLocked(request)) return response('Too many failed logins. Try again in 10 minutes.', 429, { 'Retry-After': '600' });

  const form = await request.formData();
  const returnUrl = safeReturnUrl(form.get('returnUrl'));
  if (!(await credentialsValid(form.get('username'), form.get('password'), env))) {
    if (recordLoginFailure(request)) {
      return response('Too many failed logins. Try again in 10 minutes.', 429, { 'Retry-After': '600' });
    }
    return redirect(`/login?returnUrl=${encodeURIComponent(returnUrl)}&error=1`);
  }

  loginFailures.delete(clientIp(request));
  return redirect(returnUrl, { 'Set-Cookie': await setSessionCookie(env) });
}

async function getToursForCity(env, city) {
  if (!CITIES.includes(city)) throw new HttpError(400, 'Unknown city');
  return listTours(env, city);
}

async function photoExists(env, path) {
  if (typeof path !== 'string' || !/^tours\/(uploads\/)?[A-Za-z0-9_-]+\.jpg$/.test(path)) return false;
  if (path.startsWith('tours/uploads/') && await env.PHOTOS.head(path)) return true;
  const url = new URL(`/images/${path}`, 'https://assets.local');
  const asset = await env.ASSETS.fetch(new Request(url));
  return asset.ok;
}

async function cleanTour(input, id, env) {
  const duration = Math.round((Number(input.dur) || 1) * 2) / 2;
  const candidatePhotos = Array.isArray(input.photos) ? input.photos : [];
  const photos = [];
  for (const photo of candidatePhotos) {
    if (photos.length === MAX_PHOTOS) break;
    if (await photoExists(env, photo)) photos.push(photo);
  }
  const tour = {
    id,
    published: input.published !== false,
    dur: Math.min(60, Math.max(0.5, duration)),
    kind: input.kind === 's' ? 's' : 'l',
    photos,
  };
  for (const language of LANGS) tour[language] = cleanLang(input[language]);
  if (!tour.en.title) throw new HttpError(400, 'The English title is required');
  return tour;
}

async function unusedUpload(env, path) {
  if (!path.startsWith('tours/uploads/')) return;
  const rows = await env.DB.prepare('SELECT payload FROM tours').all();
  const referenced = rows.results.some((row) => (JSON.parse(row.payload).photos || []).includes(path));
  if (!referenced) await env.PHOTOS.delete(path);
}

async function getAdminTours(request, env) {
  if (request.method !== 'GET') return response('Method not allowed', 405, { Allow: 'GET' });
  const tours = await allTours(env);
  return json({ cities: CITIES, tours });
}

async function moveTour(env, city, id, direction) {
  if (!CITIES.includes(city)) throw new HttpError(400, 'Unknown city');
  const current = await env.DB.prepare('SELECT position FROM tours WHERE city = ? AND id = ?')
    .bind(city, id)
    .first();
  if (!current) throw new HttpError(404, 'Tour not found');
  const next = await env.DB.prepare(
    `SELECT id, position FROM tours WHERE city = ? AND position ${direction < 0 ? '<' : '>'} ? ORDER BY position ${direction < 0 ? 'DESC' : 'ASC'} LIMIT 1`
  ).bind(city, current.position).first();
  if (!next) return;
  await env.DB.batch([
    env.DB.prepare('UPDATE tours SET position = ? WHERE city = ? AND id = ?').bind(next.position, city, id),
    env.DB.prepare('UPDATE tours SET position = ? WHERE city = ? AND id = ?').bind(current.position, city, next.id),
  ]);
}

function decodeBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function uploadPhoto(request, env) {
  const body = await readJson(request, 8 * 1024 * 1024);
  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.dataUrl || ''));
  if (!match) throw new HttpError(400, 'Send a JPEG image');
  let bytes;
  try {
    bytes = decodeBase64(match[1]);
  } catch {
    throw new HttpError(400, 'Not a valid JPEG');
  }
  if (bytes.byteLength > MAX_PHOTO_BYTES) throw new HttpError(413, 'Photo is too large');
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new HttpError(400, 'Not a valid JPEG');
  const random = crypto.getRandomValues(new Uint8Array(8));
  const name = Array.from(random, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const path = `tours/uploads/${name}.jpg`;
  await env.PHOTOS.put(path, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
  return json({ path });
}

async function handleAdminApi(request, env, url) {
  const pathname = url.pathname.slice('/admin/api'.length) || '/';
  if (pathname === '/tours' && request.method === 'GET') return getAdminTours(request, env);
  if (pathname === '/photo' && request.method === 'POST') return uploadPhoto(request, env);

  const moveMatch = /^\/tours\/([^/]+)\/(\d+)\/move$/.exec(pathname);
  if (moveMatch && request.method === 'POST') {
    const body = await readJson(request, 20 * 1024);
    const direction = Number(body.dir);
    await moveTour(env, moveMatch[1], Number(moveMatch[2]), direction);
    return json({ ok: true });
  }

  const cityMatch = /^\/tours\/([^/]+)$/.exec(pathname);
  if (cityMatch && request.method === 'POST') {
    const city = cityMatch[1];
    if (!CITIES.includes(city)) throw new HttpError(400, 'Unknown city');
    await ensureSeeded(env);
    const max = Math.max(...(initialContent.tours[city] || []).map((tour) => tour.id), 0);
    const counter = await env.DB.prepare(
      `INSERT INTO tour_counters (city, last_id) VALUES (?, ? + 1)
       ON CONFLICT(city) DO UPDATE SET last_id = last_id + 1
       RETURNING last_id`
    ).bind(city, max).first();
    const positionRow = await env.DB.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS position FROM tours WHERE city = ?')
      .bind(city)
      .first();
    const tour = {
      id: counter.last_id,
      published: false,
      dur: 1,
      kind: 'l',
      photos: [],
      en: cleanLang({ title: 'New tour' }),
      tr: cleanLang(),
      it: cleanLang(),
    };
    await env.DB.prepare('INSERT INTO tours (city, id, position, payload) VALUES (?, ?, ?, ?)')
      .bind(city, tour.id, positionRow.position, JSON.stringify(tour))
      .run();
    return json(tour);
  }

  const tourMatch = /^\/tours\/([^/]+)\/(\d+)$/.exec(pathname);
  if (tourMatch) {
    const city = tourMatch[1], id = Number(tourMatch[2]);
    if (request.method === 'PUT') {
      const old = await env.DB.prepare('SELECT payload FROM tours WHERE city = ? AND id = ?').bind(city, id).first();
      if (!old) throw new HttpError(404, 'Tour not found');
      const tour = await cleanTour(await readJson(request, 20 * 1024), id, env);
      await env.DB.prepare('UPDATE tours SET payload = ? WHERE city = ? AND id = ?')
        .bind(JSON.stringify(tour), city, id)
        .run();
      const previous = JSON.parse(old.payload);
      for (const photo of previous.photos || []) {
        if (!tour.photos.includes(photo)) await unusedUpload(env, photo);
      }
      return json(tour);
    }
    if (request.method === 'DELETE') {
      const old = await env.DB.prepare('SELECT payload FROM tours WHERE city = ? AND id = ?').bind(city, id).first();
      if (!old) throw new HttpError(404, 'Tour not found');
      await env.DB.prepare('DELETE FROM tours WHERE city = ? AND id = ?').bind(city, id).run();
      for (const photo of JSON.parse(old.payload).photos || []) await unusedUpload(env, photo);
      return json({ ok: true });
    }
  }
  return response('Not found', 404);
}

async function serveUploadedImage(request, env, pathname) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return response('Method not allowed', 405, { Allow: 'GET, HEAD' });
  const key = pathname.slice('/images/'.length);
  if (!/^tours\/uploads\/[A-Za-z0-9_-]+\.jpg$/.test(key)) return response('Not found', 404);
  const object = await env.PHOTOS.get(key);
  if (!object) return response('Not found', 404);
  const headers = new Headers({
    'Content-Type': 'image/jpeg',
    'Cache-Control': 'public, max-age=31536000, immutable',
  });
  if (object.httpEtag) headers.set('ETag', object.httpEtag);
  return response(request.method === 'HEAD' ? null : object.body, 200, headers);
}

async function records(env, table) {
  const { results } = await env.DB.prepare(`SELECT id, created, status, payload FROM ${table} ORDER BY id DESC`).all();
  return results.map((row) => ({ id: row.id, created: row.created, status: row.status, ...JSON.parse(row.payload) }));
}

async function insertRecord(env, table, status, payload) {
  const created = new Date().toISOString();
  const result = await env.DB.prepare(`INSERT INTO ${table} (created, status, payload) VALUES (?, ?, ?)`)
    .bind(created, status, JSON.stringify(payload))
    .run();
  return { id: result.meta.last_row_id, created, status, ...payload };
}

const destinations = (row) => (row.destinations?.length ? row.destinations : row.destination ? [row.destination] : []);

async function publicReviews(env) {
  const { results } = await env.DB.prepare(
    "SELECT id, created, payload FROM reviews WHERE status = 'approved' ORDER BY id DESC LIMIT 30"
  ).all();
  return results.map((row) => {
    const item = JSON.parse(row.payload);
    return { n: item.name, c: item.country, r: item.rating, trip: item.trip, t: item.text, created: row.created };
  });
}

async function handlePublicApi(request, env, url) {
  if (url.pathname === '/api/tours' && request.method === 'GET') {
    return json(exportPublic(await allTours(env)), 200, { 'Cache-Control': 'no-store' });
  }
  if (url.pathname === '/api/reviews' && request.method === 'GET') {
    return json(await publicReviews(env), 200, { 'Cache-Control': 'no-store' });
  }
  if (url.pathname === '/api/inquiries' && request.method === 'POST') {
    if (!rateAllowed(request, 'inquiries', 10)) return json({ error: 'Too many requests' }, 429);
    const body = await readJson(request);
    const name = text(body.name, 100);
    const email = text(body.email, 150);
    if (!name || !/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'Invalid name or email');
    if (body.consent !== true) throw new HttpError(400, 'Consent required');
    const list = (value) => Array.isArray(value) ? value.slice(0, 20).map((item) => text(item, 40)).filter(Boolean) : [];
    const inquiry = {
      name,
      email,
      phone: text(body.phone, 30),
      startDate: /^\d{4}-\d{2}-\d{2}$/.test(body.startDate) ? body.startDate : '',
      days: Math.max(0, Math.min(365, Number(body.days) || 0)),
      travelers: Math.max(1, Math.min(100, Number(body.travelers) || 1)),
      budget: text(body.budget, 40),
      destinations: list(body.destinations),
      interests: list(body.interests),
      message: text(body.message, 1500),
      lang: LANGS.includes(body.lang) ? body.lang : 'en',
    };
    await insertRecord(env, 'inquiries', 'new', inquiry);
    return json({ ok: true });
  }
  if (url.pathname === '/api/reviews' && request.method === 'POST') {
    if (!rateAllowed(request, 'reviews', 3)) return json({ error: 'Too many requests' }, 429);
    const body = await readJson(request);
    if (body.website) return json({ ok: true });
    const name = text(body.name, 60), reviewText = text(body.text, 600), rating = Math.round(Number(body.rating));
    if (!name || reviewText.length < 10 || !(rating >= 1 && rating <= 5)) throw new HttpError(400, 'Invalid review');
    if (body.consent !== true) throw new HttpError(400, 'Consent required');
    await insertRecord(env, 'reviews', 'pending', {
      name,
      country: clean(body.country, 60),
      trip: clean(body.trip, 80),
      rating,
      text: reviewText,
      lang: LANGS.includes(body.lang) ? body.lang : 'en',
    });
    return json({ ok: true });
  }
  return json({ error: 'Not found' }, 404);
}

async function renderInquiries(env) {
  const rows = await records(env, 'inquiries');
  const body = rows.map((row) => `<tr>
  <td>${escapeHtml(row.created.slice(0, 16).replace('T', ' '))}</td>
  <td><b>${escapeHtml(row.name)}</b><br><a href="mailto:${escapeHtml(row.email)}">${escapeHtml(row.email)}</a><br>${escapeHtml(row.phone || '')}</td>
  <td>Start: ${escapeHtml(row.startDate || '-')}<br>Days: ${escapeHtml(row.days || '-')}<br>People: ${escapeHtml(row.travelers)}<br>Budget: ${escapeHtml(row.budget || '-')}</td>
  <td>${escapeHtml(destinations(row).join(', '))}<br><i>${escapeHtml((row.interests || []).join(', '))}</i></td>
  <td class="msg">${escapeHtml(row.message || '')}</td>
  <td>${escapeHtml(row.lang)}</td>
  <td><form method="post" action="/admin/status/${row.id}"><select name="status" onchange="this.form.submit()">
    ${['new', 'contacted', 'booked', 'closed'].map((status) => `<option${status === row.status ? ' selected' : ''}>${status}</option>`).join('')}
  </select></form></td>
  <td><form method="post" action="/admin/delete/${row.id}" onsubmit="return confirm('Delete this inquiry?')"><button>Delete</button></form></td>
</tr>`).join('');
  const waiting = (await records(env, 'reviews')).filter((row) => row.status === 'pending').length;
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Inquiries</title><style>body{font:15px system-ui;margin:20px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top}.msg{white-space:pre-wrap;max-width:320px}</style>
<h1>Inquiries (${rows.length})</h1><p><a href="/admin/tours">Edit tours</a> · <a href="/admin/reviews">Reviews (${waiting} waiting)</a> · <a href="/admin/export.csv">Download CSV</a> · <a href="/admin/logout">Log out</a></p>
<table><tr><th>Date</th><th>Customer</th><th>Trip</th><th>Destinations / interests</th><th>Message</th><th>Lang</th><th>Status</th><th></th></tr>${body}</table>`;
}

async function renderReviews(env) {
  const rows = await records(env, 'reviews');
  const body = rows.map((row) => `<tr>
  <td>${escapeHtml(row.created.slice(0, 16).replace('T', ' '))}</td>
  <td><b>${escapeHtml(row.name)}</b><br>${escapeHtml(row.country || '')}<br><i>${escapeHtml(row.trip || '')}</i></td>
  <td>${'★'.repeat(row.rating)}${'☆'.repeat(5 - row.rating)}</td>
  <td class="msg">${escapeHtml(row.text)}</td>
  <td>${escapeHtml(row.status)}</td>
  <td><form method="post" action="/admin/reviews/status/${row.id}" style="display:inline"><button name="status" value="approved">Approve</button><button name="status" value="rejected">Reject</button></form>
  <form method="post" action="/admin/reviews/delete/${row.id}" onsubmit="return confirm('Delete this review?')"><button>Delete</button></form></td>
</tr>`).join('');
  const pending = rows.filter((row) => row.status === 'pending').length;
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Reviews</title><style>body{font:15px system-ui;margin:20px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top}.msg{white-space:pre-wrap;max-width:360px}</style>
<h1>Reviews (${pending} waiting for approval)</h1><p><a href="/admin">← Inquiries</a> · <a href="/admin/tours">Edit tours</a> · <a href="/admin/logout">Log out</a></p>
<table><tr><th>Date</th><th>Guest</th><th>Rating</th><th>Review</th><th>Status</th><th></th></tr>${body}</table>`;
}

function csvCell(value) {
  return `"${String(value ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`;
}

async function adminPost(request, env, pathname) {
  const form = await request.formData();
  let match = /^\/admin\/status\/(\d+)$/.exec(pathname);
  if (match) {
    const status = String(form.get('status') || '');
    if (['new', 'contacted', 'booked', 'closed'].includes(status)) {
      await env.DB.prepare('UPDATE inquiries SET status = ? WHERE id = ?').bind(status, Number(match[1])).run();
    }
    return redirect('/admin');
  }
  match = /^\/admin\/delete\/(\d+)$/.exec(pathname);
  if (match) {
    await env.DB.prepare('DELETE FROM inquiries WHERE id = ?').bind(Number(match[1])).run();
    return redirect('/admin');
  }
  match = /^\/admin\/reviews\/status\/(\d+)$/.exec(pathname);
  if (match) {
    const status = String(form.get('status') || '');
    if (['pending', 'approved', 'rejected'].includes(status)) {
      await env.DB.prepare('UPDATE reviews SET status = ? WHERE id = ?').bind(status, Number(match[1])).run();
    }
    return redirect('/admin/reviews');
  }
  match = /^\/admin\/reviews\/delete\/(\d+)$/.exec(pathname);
  if (match) {
    await env.DB.prepare('DELETE FROM reviews WHERE id = ?').bind(Number(match[1])).run();
    return redirect('/admin/reviews');
  }
  return response('Not found', 404);
}

async function adminCsv(env) {
  const rows = await records(env, 'inquiries');
  const fields = ['created', 'name', 'email', 'phone', 'startDate', 'days', 'travelers', 'budget', 'destinations', 'interests', 'message', 'lang', 'status'];
  const lines = rows.map((row) => [
    row.created, row.name, row.email, row.phone, row.startDate, row.days, row.travelers, row.budget,
    destinations(row).join('; '), (row.interests || []).join('; '), row.message, row.lang, row.status,
  ].map(csvCell).join(','));
  return response([fields.join(','), ...lines].join('\n'), 200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="inquiries.csv"',
  });
}

async function handleAdmin(request, env, url) {
  const authResponse = await authenticate(request, env);
  if (authResponse) return authResponse;

  if (url.pathname === '/admin/logout' && request.method === 'GET') {
    return redirect('/login?returnUrl=%2Fadmin', {
      'Set-Cookie': 'admin_session=; Path=/admin; Max-Age=0; HttpOnly; Secure; SameSite=Lax',
    });
  }
  if (url.pathname.startsWith('/admin/api/')) {
    try {
      return await handleAdminApi(request, env, url);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      throw error;
    }
  }
  if (url.pathname === '/admin/tours' || url.pathname === '/admin/tours.html') {
    const assetUrl = new URL('/admin/tours.html', request.url);
    return env.ASSETS.fetch(new Request(assetUrl, { method: 'GET' }));
  }
  if (url.pathname === '/admin/reviews' && request.method === 'GET') {
    return response(await renderReviews(env), 200, { 'Content-Type': 'text/html; charset=utf-8' });
  }
  if (url.pathname === '/admin/export.csv' && request.method === 'GET') return adminCsv(env);
  if (request.method === 'POST') return adminPost(request, env, url.pathname);
  if (url.pathname === '/admin' && request.method === 'GET') {
    return response(await renderInquiries(env), 200, { 'Content-Type': 'text/html; charset=utf-8' });
  }
  return response('Admin page not found', 404);
}

async function handle(request, env) {
  const url = new URL(request.url);
  if (url.pathname === '/health' && request.method === 'GET') return json({ ok: true });
  if (url.pathname === '/login') return handleLogin(request, env, url);
  if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) return handleAdmin(request, env, url);
  if (url.pathname.startsWith('/api/')) {
    try {
      return await handlePublicApi(request, env, url);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      throw error;
    }
  }
  if (url.pathname.startsWith('/images/tours/uploads/')) return serveUploadedImage(request, env, url.pathname);
  if (url.pathname === '/') {
    return env.ASSETS.fetch(new Request(new URL('/index.html', request.url), request));
  }
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env) {
    try {
      return secure(await handle(request, env));
    } catch (error) {
      console.error('Request failed', error);
      const result = json({ error: 'Internal server error' }, 500);
      return secure(result);
    }
  },
};
