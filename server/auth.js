const crypto = require('node:crypto');

const SESSION_DAYS = 7;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const a = Buffer.from(hash, 'hex');
  const b = crypto.scryptSync(pw, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = Date.now() + SESSION_DAYS * 86400e3;
  db.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(token, userId, expires);
  return { token, expires };
}

// req.user 를 채우는 미들웨어
function sessionMiddleware(db) {
  return (req, _res, next) => {
    const token = parseCookies(req.headers.cookie).sid;
    req.user = null;
    if (token) {
      const row = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
                              WHERE s.token=? AND s.expires_at>?`).get(token, Date.now());
      if (row) { req.user = row; req.sessionToken = token; }
    }
    next();
  };
}

const requireLogin = (req, res, next) =>
  req.user ? next() : res.status(401).json({ error: '로그인이 필요합니다.' });

const requireApproved = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: '로그인이 필요합니다.' });
  if (!req.user.approved) return res.status(403).json({ error: '관리자 승인 후 가격 조회 및 주문이 가능합니다.' });
  next();
};

const requireAdmin = (req, res, next) =>
  req.user?.role === 'admin' ? next() : res.status(403).json({ error: '관리자 권한이 필요합니다.' });

module.exports = { hashPassword, verifyPassword, createSession, sessionMiddleware, requireLogin, requireApproved, requireAdmin, parseCookies };
