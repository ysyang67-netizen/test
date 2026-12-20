const express = require('express');
const path = require('node:path');
const { open } = require('./db');
const auth = require('./auth');
const { recommend, PROPS } = require('./recommend');
const { unitPrice, quote } = require('./pricing');
const { importCsv, normalizeRow, upsertGrade, COLUMNS } = require('./importer');
const { toCsv } = require('./csv');

const RECOMMEND_LIMIT = 5;

function createApp(db) {
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  app.use(auth.sessionMiddleware(db));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  const canSeePrice = u => u && u.approved;
  const publicUser = u => u && ({ id: u.id, email: u.email, role: u.role, company: u.company, name: u.name, approved: !!u.approved });
  // 로그인/승인된 고객에게만 가격을 붙이고, 그 외에는 가격 필드를 제거
  const withPrice = (req, g) => {
    const { base_price, ...rest } = g;
    if (!canSeePrice(req.user)) return { ...rest, price: null };
    const p = unitPrice(db, req.user, g, 0);
    return { ...rest, price: p.available ? p.unit_price : null };
  };
  const wrap = fn => (req, res) => { try { fn(req, res); } catch (e) { res.status(400).json({ error: e.message }); } };

  // ───────── 인증 ─────────
  app.post('/api/auth/register', wrap((req, res) => {
    const { email, password, company, name, phone, biz_no } = req.body || {};
    if (!email || !password || password.length < 8) throw new Error('이메일과 8자 이상 비밀번호를 입력하세요.');
    if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw new Error('이미 가입된 이메일입니다.');
    db.prepare(`INSERT INTO users (email,password_hash,company,name,phone,biz_no,tier_code) VALUES (?,?,?,?,?,?,'C')`)
      .run(email, auth.hashPassword(password), company || null, name || null, phone || null, biz_no || null);
    res.json({ ok: true, message: '가입 신청이 완료되었습니다. 관리자 승인 후 가격 조회와 주문이 가능합니다.' });
  }));

  app.post('/api/auth/login', wrap((req, res) => {
    const { email, password } = req.body || {};
    const u = db.prepare('SELECT * FROM users WHERE email=?').get(email || '');
    if (!u || !auth.verifyPassword(password || '', u.password_hash)) return res.status(401).json({ error: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    const s = auth.createSession(db, u.id);
    res.setHeader('Set-Cookie', `sid=${s.token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7 * 86400}${process.env.COOKIE_SECURE === '1' ? '; Secure' : ''}`);
    res.json({ user: publicUser(u) });
  }));

  app.post('/api/auth/logout', (req, res) => {
    if (req.sessionToken) db.prepare('DELETE FROM sessions WHERE token=?').run(req.sessionToken);
    res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; Max-Age=0');
    res.json({ ok: true });
  });

  app.get('/api/auth/me', (req, res) => res.json({ user: publicUser(req.user) }));

  // ───────── 품목 검색 / 추천 (누구나) ─────────
  app.get('/api/meta', (_req, res) => {
    const col = c => db.prepare(`SELECT DISTINCT ${c} v FROM grades WHERE active=1 AND ${c} IS NOT NULL ORDER BY v`).all().map(r => r.v);
    const feats = new Set(), apps = new Set();
    for (const r of db.prepare('SELECT features, applications FROM grades WHERE active=1').all()) {
      (r.features || '').split(',').map(s => s.trim()).filter(Boolean).forEach(f => feats.add(f));
      (r.applications || '').split(',').map(s => s.trim()).filter(Boolean).forEach(a => apps.add(a));
    }
    res.json({ polymers: col('polymer'), manufacturers: col('manufacturer'), features: [...feats].sort(),
               applications: [...apps].sort(), props: PROPS, ul94: ['HB', 'V-2', 'V-1', 'V-0', '5VA'] });
  });

  app.post('/api/recommend', wrap((req, res) => {
    // 추천 목록은 최대 5개, 단가는 포함하지 않음 (품목 상세 조회 시에만 단가 제공)
    const r = recommend(db, req.body || {}, RECOMMEND_LIMIT);
    res.json({ count: r.count, items: r.items.map(({ base_price, ...g }) => g), priceVisible: !!canSeePrice(req.user) });
  }));

  app.get('/api/grades/:id', wrap((req, res) => {
    const g = db.prepare('SELECT * FROM grades WHERE id=? AND active=1').get(Number(req.params.id));
    if (!g) return res.status(404).json({ error: '품목을 찾을 수 없습니다.' });
    res.json(withPrice(req, g));
  }));

  // ───────── 견적 / 주문 (승인 고객) ─────────
  app.post('/api/quote', auth.requireApproved, wrap((req, res) => {
    const q = quote(db, req.user, req.body.items || []);
    q.lines.forEach(l => delete l.basis);            // 고객에게는 산출근거 비공개
    res.json(q);
  }));

  app.post('/api/orders', auth.requireApproved, wrap((req, res) => {
    const { items, delivery_address, delivery_date, note } = req.body || {};
    if (!items?.length) throw new Error('주문 품목이 없습니다.');
    const q = quote(db, req.user, items);
    // 여신 한도 체크: 미완료 주문 합계 + 이번 주문 > 한도이면 '여신확인필요'
    let status = '접수';
    if (req.user.credit_limit > 0) {
      const open = db.prepare(`SELECT COALESCE(SUM(total),0) s FROM orders WHERE user_id=? AND status NOT IN ('완료','취소')`).get(req.user.id).s;
      if (open + q.total > req.user.credit_limit) status = '여신확인필요';
    }
    const d = new Date();
    const prefix = `RM${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const seq = db.prepare('SELECT COUNT(*) c FROM orders WHERE order_no LIKE ?').get(prefix + '%').c + 1;
    const orderNo = `${prefix}-${String(seq).padStart(4, '0')}`;
    db.exec('BEGIN');
    try {
      const r = db.prepare(`INSERT INTO orders (order_no,user_id,status,supply_amount,vat,total,delivery_address,delivery_date,note)
                            VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(orderNo, req.user.id, status, q.supply_amount, q.vat, q.total, delivery_address || null, delivery_date || null, note || null);
      const ins = db.prepare('INSERT INTO order_items (order_id,grade_id,grade_label,qty_kg,unit_price,amount) VALUES (?,?,?,?,?,?)');
      for (const l of q.lines) ins.run(r.lastInsertRowid, l.grade_id, l.label, l.qty_kg, l.unit_price, l.amount);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    res.json({ ok: true, order_no: orderNo, status, total: q.total });
  }));

  app.get('/api/orders', auth.requireLogin, (req, res) => {
    const orders = db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC').all(req.user.id);
    const items = db.prepare('SELECT * FROM order_items WHERE order_id=?');
    res.json(orders.map(o => { const { admin_memo, ...rest } = o; return { ...rest, items: items.all(o.id) }; }));
  });

  app.post('/api/orders/:id/cancel', auth.requireLogin, wrap((req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=? AND user_id=?').get(Number(req.params.id), req.user.id);
    if (!o) return res.status(404).json({ error: '주문이 없습니다.' });
    if (!['접수', '여신확인필요'].includes(o.status)) throw new Error('이미 처리 중인 주문은 레진마트로 연락해 주세요.');
    db.prepare("UPDATE orders SET status='취소', updated_at=datetime('now','localtime') WHERE id=?").run(o.id);
    res.json({ ok: true });
  }));

  // ───────── 관리자 ─────────
  const admin = express.Router();
  admin.use(auth.requireAdmin);

  admin.get('/stats', (_req, res) => {
    const one = sql => db.prepare(sql).get().c;
    res.json({
      newOrders: one("SELECT COUNT(*) c FROM orders WHERE status IN ('접수','여신확인필요')"),
      pendingUsers: one("SELECT COUNT(*) c FROM users WHERE approved=0"),
      grades: one('SELECT COUNT(*) c FROM grades WHERE active=1'),
      monthSales: db.prepare("SELECT COALESCE(SUM(total),0) c FROM orders WHERE status!='취소' AND created_at>=date('now','start of month','localtime')").get().c,
    });
  });

  admin.get('/orders', (req, res) => {
    const st = req.query.status;
    const orders = db.prepare(`SELECT o.*, u.company, u.name, u.email, u.phone, u.credit_limit, u.tier_code FROM orders o JOIN users u ON u.id=o.user_id
                               ${st ? 'WHERE o.status=?' : ''} ORDER BY o.id DESC LIMIT 500`).all(...(st ? [st] : []));
    const items = db.prepare('SELECT * FROM order_items WHERE order_id=?');
    res.json(orders.map(o => ({ ...o, items: items.all(o.id) })));
  });

  admin.patch('/orders/:id', wrap((req, res) => {
    const { status, admin_memo } = req.body || {};
    const valid = ['접수', '여신확인필요', '확인', '출고', '완료', '취소'];
    if (status && !valid.includes(status)) throw new Error('잘못된 상태값');
    db.prepare(`UPDATE orders SET status=COALESCE(?,status), admin_memo=COALESCE(?,admin_memo), updated_at=datetime('now','localtime') WHERE id=?`)
      .run(status ?? null, admin_memo ?? null, Number(req.params.id));
    res.json({ ok: true });
  }));

  admin.get('/users', (_req, res) => {
    res.json(db.prepare(`SELECT id,email,role,company,name,phone,biz_no,approved,tier_code,adjust_pct,credit_limit,payment_terms,memo,created_at,
      (SELECT COALESCE(SUM(total),0) FROM orders o WHERE o.user_id=users.id AND status NOT IN ('완료','취소')) open_amount
      FROM users ORDER BY approved, id DESC`).all());
  });

  admin.patch('/users/:id', wrap((req, res) => {
    const allowed = ['approved', 'tier_code', 'adjust_pct', 'credit_limit', 'payment_terms', 'memo', 'company', 'name', 'phone'];
    const sets = allowed.filter(k => k in (req.body || {}));
    if (!sets.length) return res.json({ ok: true });
    db.prepare(`UPDATE users SET ${sets.map(k => `${k}=?`).join(',')} WHERE id=?`).run(...sets.map(k => req.body[k]), Number(req.params.id));
    res.json({ ok: true });
  }));

  admin.get('/tiers', (_req, res) => res.json(db.prepare('SELECT * FROM price_tiers ORDER BY discount_pct DESC').all()));
  admin.put('/tiers', wrap((req, res) => {
    const up = db.prepare(`INSERT INTO price_tiers (code,name,discount_pct,description) VALUES (?,?,?,?)
                           ON CONFLICT(code) DO UPDATE SET name=excluded.name, discount_pct=excluded.discount_pct, description=excluded.description`);
    for (const t of req.body || []) up.run(t.code, t.name, Number(t.discount_pct) || 0, t.description || null);
    res.json({ ok: true });
  }));

  admin.get('/qty-breaks', (_req, res) => res.json(db.prepare('SELECT * FROM qty_breaks ORDER BY min_kg').all()));
  admin.put('/qty-breaks', wrap((req, res) => {
    db.exec('DELETE FROM qty_breaks');
    const ins = db.prepare('INSERT INTO qty_breaks (min_kg,discount_pct) VALUES (?,?)');
    for (const q of req.body || []) if (q.min_kg > 0) ins.run(Number(q.min_kg), Number(q.discount_pct) || 0);
    res.json({ ok: true });
  }));

  admin.get('/special-prices', (req, res) => {
    res.json(db.prepare(`SELECT sp.*, u.company, u.email, g.manufacturer, g.grade, g.base_price FROM special_prices sp
      JOIN users u ON u.id=sp.user_id JOIN grades g ON g.id=sp.grade_id
      ${req.query.user_id ? 'WHERE sp.user_id=?' : ''} ORDER BY u.company, g.grade`).all(...(req.query.user_id ? [Number(req.query.user_id)] : [])));
  });
  admin.put('/special-prices', wrap((req, res) => {
    const { user_id, grade_id, price, valid_until } = req.body || {};
    if (!(price > 0)) throw new Error('단가를 입력하세요.');
    db.prepare(`INSERT INTO special_prices (user_id,grade_id,price,valid_until) VALUES (?,?,?,?)
                ON CONFLICT(user_id,grade_id) DO UPDATE SET price=excluded.price, valid_until=excluded.valid_until`)
      .run(Number(user_id), Number(grade_id), Number(price), valid_until || null);
    res.json({ ok: true });
  }));
  admin.delete('/special-prices', wrap((req, res) => {
    db.prepare('DELETE FROM special_prices WHERE user_id=? AND grade_id=?').run(Number(req.query.user_id), Number(req.query.grade_id));
    res.json({ ok: true });
  }));

  // 특정 고객 기준 가격 미리보기 (산출 근거 포함)
  admin.get('/price-preview', wrap((req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(Number(req.query.user_id));
    const g = db.prepare('SELECT * FROM grades WHERE id=?').get(Number(req.query.grade_id));
    if (!u || !g) throw new Error('고객/품목을 선택하세요.');
    res.json(unitPrice(db, u, g, Number(req.query.qty_kg) || 0));
  }));

  admin.get('/grades', (req, res) => {
    const k = `%${req.query.q || ''}%`;
    res.json(db.prepare(`SELECT * FROM grades WHERE manufacturer LIKE ? OR grade LIKE ? OR polymer LIKE ? OR brand LIKE ?
                         ORDER BY manufacturer, polymer, grade LIMIT 1000`).all(k, k, k, k));
  });
  admin.post('/grades', wrap((req, res) => {
    const r = normalizeRow(req.body || {});
    if (!r.manufacturer || !r.grade || !r.polymer) throw new Error('제조사/품목명/수지종류는 필수입니다.');
    upsertGrade(db, r);
    res.json({ ok: true });
  }));
  admin.delete('/grades/:id', wrap((req, res) => {
    // 주문 이력 보존을 위해 삭제 대신 비활성화
    db.prepare('UPDATE grades SET active=0 WHERE id=?').run(Number(req.params.id));
    res.json({ ok: true });
  }));
  admin.post('/grades/import', wrap((req, res) => res.json(importCsv(db, String(req.body.csv || '')))));
  admin.get('/grades/export', (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="grades.csv"');
    res.send(toCsv(db.prepare('SELECT * FROM grades ORDER BY manufacturer, grade').all(), COLUMNS));
  });

  app.use('/api/admin', admin);
  return app;
}

if (require.main === module) {
  const db = open();
  const port = Number(process.env.PORT) || 3000;
  createApp(db).listen(port, () => console.log(`레진마트 실행 중: http://localhost:${port}  (관리자: /admin.html)`));
}

module.exports = { createApp };
