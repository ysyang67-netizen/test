// 데모용 브라우저 내 가짜 서버: 실제 server/ 의 추천·가격·CSV 로직을 그대로 재사용하고 저장소만 메모리(+localStorage)로 대체
const MOCK = (() => {
  const { recommend, PROPS } = __require('./recommend');
  const { quote, unitPrice } = __require('./pricing');
  const { parseCsv } = __require('./csv');
  const { normalizeRow, COLUMNS } = __require('./importer');
  const KEY = 'resinmart_demo_v1';
  const now = () => { const d = new Date(), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };

  function fresh() {
    const s = { seq: { grade: 0, user: 0, order: 0, item: 0 }, grades: [], users: [], orders: [], special: [],
      tiers: [{ code: 'S', name: 'S등급 (대형/우량)', discount_pct: 8, description: '월 50톤 이상, 신용 우량' }, { code: 'A', name: 'A등급', discount_pct: 5, description: '월 10~50톤' },
              { code: 'B', name: 'B등급', discount_pct: 2, description: '월 1~10톤' }, { code: 'C', name: 'C등급 (일반)', discount_pct: 0, description: '신규/소량 거래' }],
      qb: [{ min_kg: 1000, discount_pct: 1 }, { min_kg: 5000, discount_pct: 2 }, { min_kg: 20000, discount_pct: 3.5 }] };
    const u = (o) => s.users.push({ id: ++s.seq.user, role: 'customer', approved: 1, adjust_pct: 0, credit_limit: 0, payment_terms: '', memo: '', phone: '', biz_no: '', created_at: now(), ...o });
    u({ email: 'admin@resinmart.local', password: 'admin1234!', role: 'admin', company: '레진마트', name: '관리자' });
    u({ email: 'demo@customer.local', password: 'demo1234', company: '(주)데모사출', name: '김데모', tier_code: 'A', credit_limit: 50000000, payment_terms: '30일' });
    u({ email: 'big@customer.local', password: 'demo1234', company: '(주)대형정밀', name: '이대형', tier_code: 'S', adjust_pct: -1, credit_limit: 300000000, payment_terms: '60일 어음' });
    u({ email: 'new@customer.local', password: 'demo1234', company: '신규플라스틱', name: '박신규', tier_code: 'C', approved: 0 });
    importCsv(s, SAMPLE_CSV);
    return s;
  }
  function importCsv(s, text) {
    const rows = parseCsv(text); let inserted = 0, updated = 0; const errors = [];
    rows.forEach((raw, i) => {
      const r = normalizeRow(raw);
      if (!r.manufacturer || !r.grade || !r.polymer) return errors.push(`${i + 2}행: 제조사/품목명/수지종류는 필수입니다.`);
      const g = s.grades.find(x => x.manufacturer === r.manufacturer && x.grade === r.grade);
      if (g) { Object.assign(g, r, { updated_at: now() }); updated++; }
      else { s.grades.push({ ...Object.fromEntries(COLUMNS.map(c => [c, null])), process: '사출', izod_unit: 'kJ/m2', moq_kg: 25, active: 1, ...r, id: ++s.seq.grade, updated_at: now() }); inserted++; }
    });
    return { total: rows.length, inserted, updated, errors };
  }
  let S; try { S = JSON.parse(localStorage.getItem(KEY)); } catch { }
  if (!S) S = fresh();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { } };
  const sessions = { c: null, a: null };

  // pricing.js 가 쓰는 SQL 몇 개만 흉내내는 가짜 db
  const fakeDb = { prepare(sql) { return { get: (...a) => {
    if (sql.includes('FROM qty_breaks')) return [...S.qb].sort((x, y) => y.min_kg - x.min_kg).find(q => q.min_kg <= a[0]);
    if (sql.includes('FROM special_prices')) return S.special.find(p => p.user_id === a[0] && p.grade_id === a[1] && (!p.valid_until || p.valid_until >= a[2]));
    if (sql.includes('FROM price_tiers')) return S.tiers.find(t => t.code === a[0]);
    if (sql.includes('FROM grades')) return S.grades.find(g => g.id === a[0] && g.active);
  }, all: () => S.grades.filter(g => g.active) }; } };

  const err = (status, error) => { const e = new Error(error); e.status = status; throw e; };
  const pub = u => u && { id: u.id, email: u.email, role: u.role, company: u.company, name: u.name, approved: !!u.approved };
  const strip = (u, g) => { const { base_price, ...r } = g; if (!u?.approved) return { ...r, price: null };
    const p = unitPrice(fakeDb, u, g, 0); return { ...r, price: p.available ? p.unit_price : null }; };
  const openAmt = uid => S.orders.filter(o => o.user_id === uid && !['완료', '취소'].includes(o.status)).reduce((a, o) => a + o.total, 0);

  function handle(view, method, path, body) {
    const [p, qs] = path.split('?'); const q = Object.fromEntries(new URLSearchParams(qs || ''));
    const me = S.users.find(u => u.id === sessions[view]) || null;
    const m = (re) => { const r = p.match(re); return r && r.slice(1); };
    const need = () => { if (!me) err(401, '로그인이 필요합니다.'); if (!me.approved) err(403, '관리자 승인 후 가격 조회 및 주문이 가능합니다.'); };
    if (p.startsWith('/api/admin') && me?.role !== 'admin') err(403, '관리자 권한이 필요합니다.');
    let r;
    // 인증
    if (p === '/api/auth/me') return { user: pub(me) };
    if (p === '/api/auth/login') { const u = S.users.find(u => u.email === body.email && u.password === body.password);
      if (!u) err(401, '이메일 또는 비밀번호가 올바르지 않습니다.'); sessions[view] = u.id; return { user: pub(u) }; }
    if (p === '/api/auth/logout') { sessions[view] = null; return { ok: true }; }
    if (p === '/api/auth/register') { if (!body.email || !body.password || body.password.length < 8) err(400, '이메일과 8자 이상 비밀번호를 입력하세요.');
      if (S.users.some(u => u.email === body.email)) err(400, '이미 가입된 이메일입니다.');
      S.users.push({ id: ++S.seq.user, role: 'customer', approved: 0, tier_code: 'C', adjust_pct: 0, credit_limit: 0, created_at: now(), ...body });
      return { ok: true, message: '가입 신청이 완료되었습니다. 관리자 승인 후 가격 조회와 주문이 가능합니다.' }; }
    // 검색
    if (p === '/api/meta') { const act = S.grades.filter(g => g.active), uniq = a => [...new Set(a.filter(Boolean))].sort();
      const list = k => uniq(act.flatMap(g => (g[k] || '').split(',').map(s => s.trim())));
      return { polymers: uniq(act.map(g => g.polymer)), manufacturers: uniq(act.map(g => g.manufacturer)), features: list('features'), applications: list('applications'), props: PROPS, ul94: ['HB', 'V-2', 'V-1', 'V-0', '5VA'] }; }
    if (p === '/api/recommend') { const x = recommend(fakeDb, body || {}, 5); return { count: x.count, items: x.items.map(({ base_price, ...g }) => g), priceVisible: !!me?.approved }; }
    if ((r = m(/^\/api\/grades\/(\d+)$/))) { const g = fakeDb.prepare('FROM grades').get(+r[0]); if (!g) err(404, '품목을 찾을 수 없습니다.'); return strip(me, g); }
    // 견적/주문
    if (p === '/api/quote') { need(); const x = quote(fakeDb, me, body.items || []); x.lines.forEach(l => delete l.basis); return x; }
    if (p === '/api/orders' && method === 'POST') {
      need(); if (!body.items?.length) err(400, '주문 품목이 없습니다.');
      const x = quote(fakeDb, me, body.items);
      const status = me.credit_limit > 0 && openAmt(me.id) + x.total > me.credit_limit ? '여신확인필요' : '접수';
      const d = now().slice(0, 10).replace(/-/g, ''); const n = S.orders.filter(o => o.order_no.includes(d)).length + 1;
      const o = { id: ++S.seq.order, order_no: `RM${d}-${String(n).padStart(4, '0')}`, user_id: me.id, status, supply_amount: x.supply_amount, vat: x.vat, total: x.total,
        delivery_address: body.delivery_address || null, delivery_date: body.delivery_date || null, note: body.note || null, admin_memo: '', created_at: now(), updated_at: now(),
        items: x.lines.map(l => ({ id: ++S.seq.item, grade_id: l.grade_id, grade_label: l.label, qty_kg: l.qty_kg, unit_price: l.unit_price, amount: l.amount })) };
      S.orders.push(o); return { ok: true, order_no: o.order_no, status, total: o.total };
    }
    if (p === '/api/orders') { if (!me) err(401, '로그인이 필요합니다.'); return S.orders.filter(o => o.user_id === me.id).reverse().map(({ admin_memo, ...o }) => o); }
    if ((r = m(/^\/api\/orders\/(\d+)\/cancel$/))) { const o = S.orders.find(o => o.id === +r[0] && o.user_id === me?.id); if (!o) err(404, '주문이 없습니다.');
      if (!['접수', '여신확인필요'].includes(o.status)) err(400, '이미 처리 중인 주문은 레진마트로 연락해 주세요.'); o.status = '취소'; return { ok: true }; }
    // 관리자
    if (p === '/api/admin/stats') { const ym = now().slice(0, 7);
      return { newOrders: S.orders.filter(o => ['접수', '여신확인필요'].includes(o.status)).length, pendingUsers: S.users.filter(u => !u.approved).length,
        grades: S.grades.filter(g => g.active).length, monthSales: S.orders.filter(o => o.status !== '취소' && o.created_at.startsWith(ym)).reduce((a, o) => a + o.total, 0) }; }
    if (p === '/api/admin/orders') return S.orders.filter(o => !q.status || o.status === q.status).slice().reverse().map(o => {
      const u = S.users.find(u => u.id === o.user_id); return { ...o, company: u.company, name: u.name, email: u.email, phone: u.phone, credit_limit: u.credit_limit, tier_code: u.tier_code }; });
    if ((r = m(/^\/api\/admin\/orders\/(\d+)$/))) { const o = S.orders.find(o => o.id === +r[0]); if (body.status) o.status = body.status; if (body.admin_memo != null) o.admin_memo = body.admin_memo; o.updated_at = now(); return { ok: true }; }
    if (p === '/api/admin/users') return S.users.slice().sort((a, b) => a.approved - b.approved || b.id - a.id).map(({ password, ...u }) => ({ ...u, open_amount: openAmt(u.id) }));
    if ((r = m(/^\/api\/admin\/users\/(\d+)$/))) { const u = S.users.find(u => u.id === +r[0]);
      for (const k of ['approved', 'tier_code', 'adjust_pct', 'credit_limit', 'payment_terms', 'memo', 'company', 'name', 'phone']) if (k in body) u[k] = body[k]; return { ok: true }; }
    if (p === '/api/admin/tiers') { if (method === 'PUT') for (const t of body) { const e = S.tiers.find(x => x.code === t.code); const v = { ...t, discount_pct: Number(t.discount_pct) || 0 };
      e ? Object.assign(e, v) : S.tiers.push(v); } return [...S.tiers].sort((a, b) => b.discount_pct - a.discount_pct); }
    if (p === '/api/admin/qty-breaks') { if (method === 'PUT') S.qb = body.filter(x => x.min_kg > 0); return [...S.qb].sort((a, b) => a.min_kg - b.min_kg); }
    if (p === '/api/admin/special-prices') {
      if (method === 'PUT') { if (!(body.price > 0)) err(400, '단가를 입력하세요.'); const uid = +body.user_id, gid = +body.grade_id;
        S.special = S.special.filter(s => !(s.user_id === uid && s.grade_id === gid)); S.special.push({ user_id: uid, grade_id: gid, price: +body.price, valid_until: body.valid_until || null }); return { ok: true }; }
      if (method === 'DELETE') { S.special = S.special.filter(s => !(s.user_id === +q.user_id && s.grade_id === +q.grade_id)); return { ok: true }; }
      return S.special.map(s => { const u = S.users.find(u => u.id === s.user_id), g = S.grades.find(g => g.id === s.grade_id);
        return { ...s, company: u.company, email: u.email, manufacturer: g.manufacturer, grade: g.grade, base_price: g.base_price }; }); }
    if (p === '/api/admin/price-preview') { const u = S.users.find(u => u.id === +q.user_id), g = S.grades.find(g => g.id === +q.grade_id);
      if (!u || !g) err(400, '고객/품목을 선택하세요.'); return unitPrice(fakeDb, u, g, +q.qty_kg || 0); }
    if (p === '/api/admin/grades' && method === 'GET') { const k = (q.q || '').toLowerCase();
      return S.grades.filter(g => [g.manufacturer, g.grade, g.polymer, g.brand].some(v => (v || '').toLowerCase().includes(k)))
        .sort((a, b) => a.manufacturer.localeCompare(b.manufacturer) || a.polymer.localeCompare(b.polymer) || a.grade.localeCompare(b.grade)); }
    if (p === '/api/admin/grades') { const x = importCsv(S, [COLUMNS.join(','), COLUMNS.map(c => { const v = body[c] ?? ''; return /[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v; }).join(',')].join('\n'));
      if (x.errors.length) err(400, '제조사/품목명/수지종류는 필수입니다.'); return { ok: true }; }
    if ((r = m(/^\/api\/admin\/grades\/(\d+)$/))) { S.grades.find(g => g.id === +r[0]).active = 0; return { ok: true }; }
    if (p === '/api/admin/grades/import') return importCsv(S, String(body.csv || ''));
    err(404, 'Not found');
  }

  return {
    call(view, path, opts = {}) {
      const body = opts.body ? (typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body) : {};
      try { const out = handle(view, opts.method || 'GET', path, JSON.parse(JSON.stringify(body))); save(); return Promise.resolve(JSON.parse(JSON.stringify(out ?? null))); }
      catch (e) { return Promise.reject(e); }
    },
    reset() { S = fresh(); sessions.c = sessions.a = null; save(); },
  };
})();
api = (path, opts) => MOCK.call('c', path, opts);
aapi = (path, opts) => MOCK.call('a', path, opts);
window.alert = m => toast(m);
window.confirm = () => true;
