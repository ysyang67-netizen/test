// 고객별 가격 계산
// 우선순위: ① 고객x품목 특별단가 → ② 기준가 × (1 - 등급할인%) × (1 + 고객별조정%)
// 이후 수량 구간 할인 적용 (특별단가에도 적용할지는 APPLY_QTY_TO_SPECIAL 로 결정)
const APPLY_QTY_TO_SPECIAL = false;

function qtyDiscount(db, qtyKg) {
  const row = db.prepare('SELECT discount_pct FROM qty_breaks WHERE min_kg<=? ORDER BY min_kg DESC LIMIT 1').get(qtyKg);
  return row ? row.discount_pct : 0;
}

function unitPrice(db, user, grade, qtyKg = 0) {
  if (grade.base_price == null) return { available: false, reason: '가격 문의' };
  const today = new Date().toISOString().slice(0, 10);
  const sp = db.prepare(`SELECT price FROM special_prices WHERE user_id=? AND grade_id=?
                         AND (valid_until IS NULL OR valid_until='' OR valid_until>=?)`).get(user.id, grade.id, today);
  const tier = user.tier_code ? db.prepare('SELECT * FROM price_tiers WHERE code=?').get(user.tier_code) : null;
  const tierPct = tier ? tier.discount_pct : 0;
  const qPct = qtyDiscount(db, qtyKg);
  let price, basis;
  if (sp) {
    price = sp.price * (APPLY_QTY_TO_SPECIAL ? 1 - qPct / 100 : 1);
    basis = { type: 'special', special: sp.price, qtyPct: APPLY_QTY_TO_SPECIAL ? qPct : 0 };
  } else {
    price = grade.base_price * (1 - tierPct / 100) * (1 + (user.adjust_pct || 0) / 100) * (1 - qPct / 100);
    basis = { type: 'formula', base: grade.base_price, tierPct, adjustPct: user.adjust_pct || 0, qtyPct: qPct };
  }
  return { available: true, unit_price: Math.round(price), basis };
}

function quote(db, user, items) {
  const lines = [];
  for (const it of items) {
    const qty = Number(it.qty_kg);
    if (!(qty > 0)) throw new Error('수량(kg)을 올바르게 입력하세요.');
    const g = db.prepare('SELECT * FROM grades WHERE id=? AND active=1').get(Number(it.grade_id));
    if (!g) throw new Error(`품목을 찾을 수 없습니다 (id=${it.grade_id})`);
    if (g.moq_kg && qty < g.moq_kg) throw new Error(`${g.grade}: 최소 주문량은 ${g.moq_kg}kg 입니다.`);
    const p = unitPrice(db, user, g, qty);
    if (!p.available) throw new Error(`${g.grade}: 가격 미등록 품목입니다. 별도 문의 바랍니다.`);
    lines.push({ grade_id: g.id, label: `${g.manufacturer} ${g.grade} (${g.polymer})`, qty_kg: qty,
                 unit_price: p.unit_price, amount: Math.round(p.unit_price * qty), basis: p.basis });
  }
  const supply = lines.reduce((s, l) => s + l.amount, 0);
  const vat = Math.round(supply * 0.1);
  return { lines, supply_amount: supply, vat, total: supply + vat };
}

module.exports = { unitPrice, quote, qtyDiscount };
