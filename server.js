import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { moderation } from './moderation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = Number(process.env.PORT || 3000);
const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
const uploadsDir = path.join(dataDir, 'uploads');
const storeFile = path.join(dataDir, 'spots.json');
fs.mkdirSync(uploadsDir, { recursive: true });
if (!fs.existsSync(storeFile)) fs.writeFileSync(storeFile, '{"spots":[]}');

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use(express.json({ limit: '1mb' }));

const readStore = () => JSON.parse(fs.readFileSync(storeFile, 'utf8'));
const writeStore = (store) => {
  const tmp = `${storeFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store));
  fs.renameSync(tmp, storeFile);
};
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const publicSpot = ({ ownerHash, moderation: _moderation, ...spot }) => ({
  ...spot,
  reviews: (spot.reviews || []).map(({ reviewerHash, ...review }) => review),
});
const limiter = (max, windowMs) => {
  const hits = new Map();
  return (req, res, next) => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.until <= now) hits.set(key, { count: 1, until: now + windowMs });
    else if (++entry.count > max) return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    next();
  };
};
const writeLimit = limiter(30, 60 * 60 * 1000);
const reviewLimit = limiter(60, 60 * 60 * 1000);
const mod = moderation({ key: process.env.MODERATOR_KEY, origin: process.env.MODERATOR_ORIGIN, limitLogin: limiter(8, 60 * 1000) });
mod.register(app);
const listed = (spot) => !spot.moderation?.removedAt;

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const extension = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }[file.mimetype];
    cb(null, `${crypto.randomUUID()}${extension}`);
  },
});
const upload = multer({
  storage,
  limits: { files: 4, fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype) ? cb(null, true) : cb(new Error('Use a JPG, PNG, WebP, or GIF image.')),
});
app.use('/uploads', (req, res, next) => {
  let asset;
  try { asset = '/uploads/' + decodeURIComponent(req.path).split('/').filter(Boolean).join('/'); }
  catch { return res.sendStatus(400); }
  if (!readStore().spots.some((spot) => listed(spot) && spot.photos?.includes(asset))) return res.sendStatus(404);
  next();
}, express.static(uploadsDir, { maxAge: '0', fallthrough: false }));

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.get('/api/spots', (_req, res) => res.json(readStore().spots.filter(listed).map(publicSpot)));

function parseSpot(body, files, existing = null) {
  const lat = Number(body.lat), lng = Number(body.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) throw new Error('Choose a valid location on the map.');
  const title = String(body.title || '').trim().slice(0, 100);
  if (!title) throw new Error('Add a name for this place.');
  const keptPhotos = existing ? (Array.isArray(body.keepPhotos) ? body.keepPhotos : body.keepPhotos ? [body.keepPhotos] : []).filter((url) => existing.photos.includes(url)) : [];
  const photos = [...keptPhotos, ...(files || []).map((f) => `/uploads/${f.filename}`)].slice(0, 4);
  return {
    id: existing?.id || crypto.randomUUID(), lat, lng, title,
    access: ['public', 'semi', 'private', 'unknown'].includes(body.access) ? body.access : 'unknown',
    hasToilet: ['yes', 'no', 'maybe'].includes(body.hasToilet) ? body.hasToilet : 'maybe',
    stepFree: ['yes', 'no', 'unknown'].includes(body.stepFree) ? body.stepFree : 'unknown',
    desc: String(body.desc || '').trim().slice(0, 2000), photos,
    createdAt: existing?.createdAt || Date.now(), updatedAt: Date.now(),
    reviews: existing?.reviews || [], ownerHash: existing?.ownerHash,
  };
}

app.post('/api/spots', writeLimit, upload.array('photos', 4), (req, res) => {
  try {
    const ownerToken = String(req.body.ownerToken || '');
    if (ownerToken.length < 24 || ownerToken.length > 200) throw new Error('Could not establish edit access. Please refresh and try again.');
    const store = readStore();
    const spot = { ...parseSpot(req.body, req.files), ownerHash: hash(ownerToken) };
    store.spots.push(spot);
    writeStore(store);
    res.status(201).json(publicSpot(spot));
  } catch (error) {
    (req.files || []).forEach((f) => fs.rmSync(f.path, { force: true }));
    res.status(400).json({ error: error.message || 'Invalid spot.' });
  }
});

app.put('/api/spots/:id', writeLimit, upload.array('photos', 4), (req, res) => {
  const store = readStore();
  const index = store.spots.findIndex((spot) => spot.id === req.params.id);
  if (index < 0 || !listed(store.spots[index])) {
    (req.files || []).forEach((f) => fs.rmSync(f.path, { force: true }));
    return res.status(404).json({ error: 'Spot not found.' });
  }
  const old = store.spots[index];
  if (!req.body.ownerToken || hash(String(req.body.ownerToken)) !== old.ownerHash) {
    (req.files || []).forEach((f) => fs.rmSync(f.path, { force: true }));
    return res.status(403).json({ error: 'Only the person who added this spot can edit it from their device.' });
  }
  try {
    const next = { ...old, ...parseSpot(req.body, req.files, old) };
    for (const url of old.photos || []) if (!next.photos.includes(url)) fs.rmSync(path.join(uploadsDir, path.basename(url)), { force: true });
    store.spots[index] = next;
    writeStore(store);
    res.json(publicSpot(next));
  } catch (error) {
    (req.files || []).forEach((f) => fs.rmSync(f.path, { force: true }));
    res.status(400).json({ error: error.message || 'Invalid spot.' });
  }
});

app.delete('/api/spots/:id', writeLimit, (req, res) => {
  const store = readStore();
  const spot = store.spots.find((item) => item.id === req.params.id);
  if (!spot || !listed(spot)) return res.status(404).json({ error: 'Spot not found.' });
  if (!req.body?.ownerToken || hash(String(req.body.ownerToken)) !== spot.ownerHash) return res.status(403).json({ error: 'Only the person who added this spot can delete it from their device.' });
  store.spots = store.spots.filter((item) => item.id !== spot.id);
  for (const url of spot.photos || []) fs.rmSync(path.join(uploadsDir, path.basename(url)), { force: true });
  writeStore(store);
  res.status(204).end();
});

app.post('/api/spots/:id/reviews', reviewLimit, (req, res) => {
  const store = readStore();
  const spot = store.spots.find((item) => item.id === req.params.id);
  if (!spot || !listed(spot)) return res.status(404).json({ error: 'Spot not found.' });
  const reviewerToken = String(req.body?.reviewerToken || '');
  if (reviewerToken.length < 24 || reviewerToken.length > 200) return res.status(400).json({ error: 'Could not save your feedback. Please refresh and try again.' });
  const fields = ['cleanliness', 'accessibility', 'overall'];
  const ratings = {};
  for (const field of fields) {
    const score = Number(req.body?.[field]);
    if (!Number.isInteger(score) || score < 1 || score > 5) return res.status(400).json({ error: 'Choose a rating from 1 to 5 for each category.' });
    ratings[field] = score;
  }
  const tokenHash = hash(reviewerToken);
  const prior = spot.reviews.find((review) => review.reviewerHash === tokenHash);
  if (prior) Object.assign(prior, ratings, { updatedAt: Date.now() });
  else spot.reviews.push({ id: crypto.randomUUID(), ...ratings, reviewerHash: tokenHash, createdAt: Date.now() });
  writeStore(store);
  res.json(publicSpot(spot));
});


app.post('/api/moderation/spots', ...mod.mutation, writeLimit, upload.array('photos', 4), (req, res) => {
  try {
    const store = readStore();
    const spot = { ...parseSpot(req.body, req.files), createdByModerator: true };
    store.spots.push(spot);
    (store.moderationLog ||= []).push({ actor: 'site-owner', action: 'add', spotId: spot.id, at: Date.now() });
    writeStore(store);
    res.status(201).json(publicSpot(spot));
  } catch (error) {
    (req.files || []).forEach((file) => fs.rmSync(file.path, { force: true }));
    res.status(400).json({ error: error.message || 'Invalid spot.' });
  }
});

function setVisibility(visible) {
  return (req, res) => {
    const store = readStore();
    const spot = store.spots.find(item => item.id === req.params.id);
    if (!spot || listed(spot) === visible) return res.status(404).json({ error: 'Spot not found.' });
    const at = Date.now();
    if (visible) delete spot.moderation;
    else spot.moderation = { removedAt: at };
    (store.moderationLog ||= []).push({ actor: 'site-owner', action: visible ? 'restore' : 'remove', spotId: spot.id, at });
    writeStore(store);
    res.status(204).end();
  };
}

app.delete('/api/moderation/spots/:id', ...mod.mutation, setVisibility(false));
app.post('/api/moderation/spots/:id/restore', ...mod.mutation, setVisibility(true));

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.use((error, _req, res, _next) => {
  if (error instanceof multer.MulterError) return res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Each photo must be 5 MB or smaller.' : 'Upload up to 4 photos.' });
  if (error.message === 'Use a JPG, PNG, WebP, or GIF image.') return res.status(400).json({ error: error.message });
  console.error(error);
  res.status(500).json({ error: 'Something went wrong.' });
});

app.listen(port, '0.0.0.0', () => console.log(`RestroomPinpoint listening on ${port}; data: ${dataDir}`));
