// 물성표 데이터 가져오기 (CSV). 같은 제조사+품목명이면 갱신(upsert)
const { parseCsv } = require('./csv');

const COLUMNS = ['manufacturer','brand','grade','polymer','filler','process','mfi','mfi_condition','density',
  'tensile_strength','elongation','flexural_modulus','izod_impact','izod_unit','hdt','hdt_condition','ul94',
  'ul94_thickness','features','applications','color','datasheet_url','source','base_price','moq_kg','active'];
const NUMERIC = new Set(['mfi','density','tensile_strength','elongation','flexural_modulus','izod_impact','hdt','base_price','moq_kg','active']);

// 한글 헤더도 허용
const ALIASES = {
  '제조사':'manufacturer','브랜드':'brand','품목':'grade','품목명':'grade','그레이드':'grade','수지':'polymer','수지종류':'polymer',
  '강화재':'filler','가공법':'process','MI':'mfi','용융지수':'mfi','MI조건':'mfi_condition','비중':'density','밀도':'density',
  '인장강도':'tensile_strength','신율':'elongation','굴곡탄성률':'flexural_modulus','충격강도':'izod_impact','IZOD':'izod_impact',
  '충격단위':'izod_unit','열변형온도':'hdt','HDT':'hdt','HDT조건':'hdt_condition','난연':'ul94','UL94':'ul94','난연두께':'ul94_thickness',
  '특징':'features','용도':'applications','색상':'color','물성표URL':'datasheet_url','출처':'source','기준가':'base_price',
  '최소주문량':'moq_kg','사용':'active'
};

function normalizeRow(raw) {
  const r = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = COLUMNS.includes(k) ? k : ALIASES[k] || ALIASES[k.replace(/\s|\(.*\)/g, '')];
    if (!key) continue;
    if (NUMERIC.has(key)) {
      const n = v === '' ? null : Number(String(v).replace(/[,\s]/g, ''));
      r[key] = Number.isFinite(n) ? n : null;
    } else r[key] = v === '' ? null : v;
  }
  if (r.ul94) r.ul94 = r.ul94.toUpperCase().replace(/^V(\d)$/, 'V-$1');
  if (r.polymer) r.polymer = r.polymer.toUpperCase();
  return r;
}

function upsertGrade(db, r) {
  const cols = COLUMNS.filter(c => r[c] !== undefined);
  const placeholders = cols.map(() => '?').join(',');
  const updates = cols.filter(c => c !== 'manufacturer' && c !== 'grade').map(c => `${c}=excluded.${c}`);
  updates.push("updated_at=datetime('now','localtime')");
  const sql = `INSERT INTO grades (${cols.join(',')}) VALUES (${placeholders})
               ON CONFLICT(manufacturer, grade) DO UPDATE SET ${updates.join(',')}`;
  return db.prepare(sql).run(...cols.map(c => r[c] ?? null));
}

function importCsv(db, text) {
  const rows = parseCsv(text);
  let inserted = 0, updated = 0; const errors = [];
  db.exec('BEGIN');
  try {
    rows.forEach((raw, i) => {
      const r = normalizeRow(raw);
      if (!r.manufacturer || !r.grade || !r.polymer) {
        errors.push(`${i + 2}행: 제조사/품목명/수지종류는 필수입니다.`); return;
      }
      const exists = db.prepare('SELECT 1 FROM grades WHERE manufacturer=? AND grade=?').get(r.manufacturer, r.grade);
      upsertGrade(db, r);
      exists ? updated++ : inserted++;
    });
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { total: rows.length, inserted, updated, errors };
}

module.exports = { importCsv, normalizeRow, upsertGrade, COLUMNS };
