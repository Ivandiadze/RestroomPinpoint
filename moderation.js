import crypto from 'node:crypto';

const COOKIE = '__Host-restroom-moderator';
const TTL = 60 * 60 * 1000;
const digest = value => crypto.createHash('sha256').update(value).digest();

export function moderation({ key, origin, limitLogin }) {
  const validKey = typeof key === 'string' && /^[a-f0-9]{64}$/i.test(key);
  let allowedOrigin;
  try {
    const url = new URL(origin);
    if (url.protocol === 'https:' && origin === url.origin) allowedOrigin = origin;
  } catch {}
  const enabled = Boolean(validKey && allowedOrigin);
  const sessions = new Map();
  const expected = enabled ? digest(key) : null;
  const opts = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' };
  const cookie = req => (req.get('cookie') || '').split(';').map(x => x.trim())
    .find(x => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  function session(req) {
    const token = cookie(req);
    return token && (sessions.get(token) || 0) > Date.now() ? token : null;
  }
  function sameOrigin(req, res, next) {
    res.set('Cache-Control', 'no-store');
    if (!enabled) return res.sendStatus(404);
    if (req.get('origin') !== allowedOrigin) return res.status(403).json({ error: 'Request must originate from the map.' });
    next();
  }
  function requireSession(req, res, next) {
    if (!session(req)) return res.status(401).json({ error: 'Sign in as the site owner first.' });
    next();
  }
  function register(app) {
    app.get('/api/moderation/session', (req, res) => {
      res.set('Cache-Control', 'no-store').json({ enabled, active: Boolean(session(req)) });
    });
    app.post('/api/moderation/session', sameOrigin, limitLogin, (req, res) => {
      const provided = req.body?.key;
      if (typeof provided !== 'string' || !/^[a-f0-9]{64}$/i.test(provided) ||
          !crypto.timingSafeEqual(digest(provided), expected)) {
        return res.status(401).json({ error: 'Incorrect owner key.' });
      }
      const now = Date.now();
      for (const [id, expires] of sessions) if (expires <= now) sessions.delete(id);
      const old = session(req);
      if (old) sessions.delete(old);
      if (sessions.size >= 16) sessions.delete(sessions.keys().next().value);
      const id = crypto.randomBytes(32).toString('base64url');
      sessions.set(id, now + TTL);
      res.cookie(COOKIE, id, { ...opts, maxAge: TTL }).status(204).end();
    });
    app.delete('/api/moderation/session', sameOrigin, (req, res) => {
      sessions.delete(cookie(req));
      res.clearCookie(COOKIE, opts).status(204).end();
    });
  }
  return { register, mutation: [sameOrigin, requireSession] };
}
