const { test } = require('node:test');
const assert = require('node:assert');
process.env.DB_PATH = ':memory:';
const { open } = require('../server/db');
const { createApp } = require('../server/index');

async function setup() {
  const db = open(':memory:');
  const server = createApp(db).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { method = 'GET', body, cookie } = {}) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) });
    return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], json: await r.json().catch(() => null) };
  };
  const login = async (email, password) => (await call('/api/auth/login', { method: 'POST', body: { email, password } })).cookie;
  return { db, server, call, login };
}

test('비로그인 사용자는 가격을 볼 수 없다', async () => {
  const { server, call } = await setup();
  const r = await call('/api/recommend', { method: 'POST', body: {} });
  assert.ok(r.json.items.length > 0);
  assert.ok(r.json.items.length <= 5, '추천은 최대 5개');
  assert.ok(r.json.items.every(i => !('price' in i) && !('base_price' in i)), '목록에는 단가 없음');
  const d = await call('/api/grades/' + r.json.items[0].id);
  assert.equal(d.json.price, null);
  assert.equal((await call('/api/quote', { method: 'POST', body: { items: [] } })).status, 401);
  server.close();
});

test('추천: 조건(PC, V-0, 인장 55 이상) 충족 품목이 상위', async () => {
  const { server, call } = await setup();
  const r = await call('/api/recommend', { method: 'POST', body: { polymers: ['PC'], ul94_min: 'V-0', ranges: { tensile_strength: { min: 55 } } } });
  assert.ok(r.json.items.length > 0);
  assert.ok(r.json.items.every(i => i.polymer.includes('PC') && ['V-0', '5VA', '5VB'].includes(i.ul94)));
  assert.equal(r.json.items[0].score, 100);
  server.close();
});

test('고객별 가격: 등급할인, 개별조정, 수량할인, 특별단가', async () => {
  const { db, server, call, login } = await setup();
  const c = await login('demo@customer.local', 'demo1234');   // A등급 5%
  const g = db.prepare("SELECT * FROM grades WHERE grade='SA-100'").get();   // 기준가 2550
  const list = await call('/api/recommend', { method: 'POST', cookie: c, body: {} });
  assert.ok(list.json.items.length === 5 && list.json.items.every(i => !('price' in i)));
  assert.equal((await call('/api/grades/' + g.id, { cookie: c })).json.price, Math.round(2550 * 0.95));
  let q = await call('/api/quote', { method: 'POST', cookie: c, body: { items: [{ grade_id: g.id, qty_kg: 500 }] } });
  assert.equal(q.json.lines[0].unit_price, Math.round(2550 * 0.95));
  q = await call('/api/quote', { method: 'POST', cookie: c, body: { items: [{ grade_id: g.id, qty_kg: 5000 }] } });   // 수량할인 2%
  assert.equal(q.json.lines[0].unit_price, Math.round(2550 * 0.95 * 0.98));
  assert.equal(q.json.lines[0].basis, undefined, '고객에게 산출근거 비공개');
  const a = await login('admin@resinmart.local', 'admin1234!');
  const uid = db.prepare("SELECT id FROM users WHERE email='demo@customer.local'").get().id;
  await call('/api/admin/users/' + uid, { method: 'PATCH', cookie: a, body: { adjust_pct: 3 } });
  q = await call('/api/quote', { method: 'POST', cookie: c, body: { items: [{ grade_id: g.id, qty_kg: 100 }] } });
  assert.equal(q.json.lines[0].unit_price, Math.round(2550 * 0.95 * 1.03));
  await call('/api/admin/special-prices', { method: 'PUT', cookie: a, body: { user_id: uid, grade_id: g.id, price: 2100 } });
  q = await call('/api/quote', { method: 'POST', cookie: c, body: { items: [{ grade_id: g.id, qty_kg: 100 }] } });
  assert.equal(q.json.lines[0].unit_price, 2100);
  server.close();
});

test('미승인 고객은 가격 불가, 주문은 관리자 화면에 나타나고 여신 초과 시 표시', async () => {
  const { db, server, call, login } = await setup();
  await call('/api/auth/register', { method: 'POST', body: { email: 'new@x.com', password: 'password1', company: '신규사' } });
  const n = await login('new@x.com', 'password1');
  assert.equal((await call('/api/quote', { method: 'POST', cookie: n, body: { items: [] } })).status, 403);
  const r = await call('/api/recommend', { method: 'POST', cookie: n, body: {} });
  assert.equal((await call('/api/grades/' + r.json.items[0].id, { cookie: n })).json.price, null);

  const c = await login('demo@customer.local', 'demo1234');
  const g = db.prepare("SELECT * FROM grades WHERE grade='SC-1100'").get();
  const o = await call('/api/orders', { method: 'POST', cookie: c, body: { items: [{ grade_id: g.id, qty_kg: 1000 }], note: '급함' } });
  assert.equal(o.json.status, '접수');
  const big = await call('/api/orders', { method: 'POST', cookie: c, body: { items: [{ grade_id: g.id, qty_kg: 20000 }] } });
  assert.equal(big.json.status, '여신확인필요');
  const a = await login('admin@resinmart.local', 'admin1234!');
  const list = await call('/api/admin/orders', { cookie: a });
  assert.equal(list.json.length, 2);
  await call('/api/admin/orders/' + list.json[1].id, { method: 'PATCH', cookie: a, body: { status: '출고' } });
  const mine = await call('/api/orders', { cookie: c });
  assert.equal(mine.json.find(x => x.order_no === o.json.order_no).status, '출고');
  assert.equal((await call('/api/admin/orders', { cookie: c })).status, 403);
  server.close();
});

test('CSV 가져오기: 한글 헤더, 갱신', async () => {
  const { server, call, login } = await setup();
  const a = await login('admin@resinmart.local', 'admin1234!');
  const csv = '제조사,품목명,수지,인장강도,난연,기준가\nX사,X-1,abs,44,v0,"2,600"\nX사,X-2,PP,30,HB,1800\n';
  let r = await call('/api/admin/grades/import', { method: 'POST', cookie: a, body: { csv } });
  assert.deepEqual([r.json.inserted, r.json.updated], [2, 0]);
  r = await call('/api/admin/grades/import', { method: 'POST', cookie: a, body: { csv } });
  assert.deepEqual([r.json.inserted, r.json.updated], [0, 2]);
  const g = (await call('/api/admin/grades?q=X-1', { cookie: a })).json[0];
  assert.equal(g.ul94, 'V-0'); assert.equal(g.polymer, 'ABS'); assert.equal(g.base_price, 2600);
  server.close();
});
