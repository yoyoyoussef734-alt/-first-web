const config = require('./config'); // loads .env first, before anything else reads settings

const path = require('path');
const express = require('express');
const auth = require('./middleware/auth');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // correct client IPs behind Render/Railway/nginx
app.use(require('./middleware/security'));
// Tour editor API: needs a bigger body limit (photos), so it is mounted before the small global parser.
app.use('/admin/api', auth, express.json({ limit: '8mb' }), require('./routes/adminTours'));
app.use(express.json({ limit: '20kb' }));
app.use(express.urlencoded({ extended: false }));

app.get('/health', (req, res) => res.json({ ok: true }));
app.use('/api/inquiries', require('./routes/inquiries'));
app.use('/api/reviews', require('./routes/reviews'));
app.use('/api/tours', require('./routes/tours'));
app.use('/login', require('./routes/login'));
app.get('/admin/logout', auth, (req, res) => {
  auth.clearSession(res);
  res.redirect('/login?returnUrl=%2Fadmin');
});
app.get('/admin/tours', auth, (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'admin', 'tours.html')));
app.use('/admin/reviews', auth, require('./routes/adminReviews'));
app.use('/admin', auth, require('./routes/admin'));
app.use('/admin', auth, (req, res) => res.status(404).send('Admin page not found'));
app.get('/plan', (req, res) => res.redirect('/#plan'));
app.use('/images', express.static(process.env.IMAGES_DIR || path.join(__dirname, '..', 'public', 'images'), { dotfiles: 'deny' }));
// Only the public/ folder is ever served. Dot-files such as .env are refused even if one lands in there by mistake.
app.use(express.static(path.join(__dirname, '..', 'public'), { dotfiles: 'deny' }));

config.warnings.forEach((w) => console.warn('WARNING: ' + w));
app.listen(config.port, () => console.log(`Site: http://localhost:${config.port}  Admin: http://localhost:${config.port}/admin`));
