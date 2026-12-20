// 원하는 특성을 입력하면 적합도 점수로 품목을 추천
const UL94_RANK = { HB: 1, 'V-2': 2, 'V-1': 3, 'V-0': 4, '5VB': 5, '5VA': 6 };

const PROPS = {
  mfi: { label: 'MI', unit: 'g/10min' },
  density: { label: '비중', unit: '' },
  tensile_strength: { label: '인장강도', unit: 'MPa' },
  elongation: { label: '신율', unit: '%' },
  flexural_modulus: { label: '굴곡탄성률', unit: 'MPa' },
  izod_impact: { label: 'IZOD 충격', unit: 'kJ/m²' },
  hdt: { label: '열변형온도', unit: '℃' },
};

const splitList = s => String(s || '').split(/[,/·;]/).map(x => x.trim()).filter(Boolean);

function rangeScore(v, min, max) {
  if (v == null) return { score: 0.4, ok: null };
  let dist = 0;
  if (min != null && v < min) dist = (min - v) / Math.max(Math.abs(min), 1e-9);
  if (max != null && v > max) dist = (v - max) / Math.max(Math.abs(max), 1e-9);
  if (dist === 0) return { score: 1, ok: true };
  return { score: Math.max(0, 1 - dist * 2), ok: false };   // 50% 벗어나면 0점
}

/**
 * criteria = {
 *   polymers: ['PP','ABS'], filler: 'GF', manufacturers: [...], keyword: '...',
 *   ranges: { mfi: {min,max,weight}, ... },
 *   ul94_min: 'V-0', features: ['내열','고광택'], application: '자동차'
 * }
 */
function recommend(db, criteria = {}, limit = 30) {
  let rows = db.prepare('SELECT * FROM grades WHERE active=1').all();
  const polys = (criteria.polymers || []).map(p => p.toUpperCase());
  if (polys.length) rows = rows.filter(r => polys.some(p => r.polymer.toUpperCase() === p || r.polymer.toUpperCase().includes(p)));
  if (criteria.manufacturers?.length) rows = rows.filter(r => criteria.manufacturers.includes(r.manufacturer));
  if (criteria.filler) {
    const f = criteria.filler.toUpperCase();
    rows = rows.filter(r => f === '무강화' ? !r.filler : (r.filler || '').toUpperCase().includes(f));
  }
  if (criteria.ul94_min && UL94_RANK[criteria.ul94_min]) {
    const need = UL94_RANK[criteria.ul94_min];
    rows = rows.filter(r => (UL94_RANK[r.ul94] || 0) >= need);
  }
  if (criteria.keyword) {
    const k = criteria.keyword.toLowerCase();
    rows = rows.filter(r => [r.grade, r.brand, r.manufacturer, r.polymer, r.features, r.applications]
      .some(x => (x || '').toLowerCase().includes(k)));
  }

  const ranges = Object.entries(criteria.ranges || {})
    .filter(([k, v]) => PROPS[k] && v && (v.min != null && v.min !== '' || v.max != null && v.max !== ''))
    .map(([k, v]) => [k, { min: v.min === '' || v.min == null ? null : Number(v.min),
                           max: v.max === '' || v.max == null ? null : Number(v.max), weight: Number(v.weight) || 1 }]);
  const feats = criteria.features || [];
  const app = (criteria.application || '').trim();

  const results = rows.map(r => {
    let total = 0, wsum = 0; const checks = [];
    for (const [k, c] of ranges) {
      const s = rangeScore(r[k], c.min, c.max);
      total += s.score * c.weight; wsum += c.weight;
      checks.push({ key: k, label: PROPS[k].label, value: r[k], min: c.min, max: c.max, ok: s.ok });
    }
    const rFeats = splitList(r.features);
    for (const f of feats) {
      const ok = rFeats.some(x => x.includes(f) || f.includes(x));
      total += ok ? 1 : 0; wsum += 1;
      checks.push({ key: 'feature', label: `특징: ${f}`, ok });
    }
    if (app) {
      const ok = (r.applications || '').includes(app);
      total += ok ? 1 : 0; wsum += 1;
      checks.push({ key: 'application', label: `용도: ${app}`, ok });
    }
    const score = wsum ? Math.round((total / wsum) * 100) : 100;
    return { ...r, score, checks };
  });
  results.sort((a, b) => b.score - a.score || a.manufacturer.localeCompare(b.manufacturer) || a.grade.localeCompare(b.grade));
  return { count: results.length, items: results.slice(0, limit) };
}

module.exports = { recommend, UL94_RANK, PROPS };
