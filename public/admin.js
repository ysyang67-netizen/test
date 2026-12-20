const STATUSES = ['접수', '여신확인필요', '확인', '출고', '완료', '취소'];
let tiers = [], lastNewCount = null;

async function boot() {
  const me = (await api('/api/auth/me')).user;
  if (me?.role !== 'admin') { $('#loginBox').hidden = false; $('#app').hidden = true; return; }
  $('#loginBox').hidden = true; $('#app').hidden = false; $('#who').textContent = me.email;
  tiers = await api('/api/admin/tiers');
  await stats(); loadOrders();
  setInterval(async () => { await stats(); if (!$('#tab-orders').hidden) loadOrders(true); }, 30000);
}
$('#btnALogin').onclick = async () => {
  try { await api('/api/auth/login', { method: 'POST', body: { email: $('#aEmail').value, password: $('#aPw').value } }); boot(); } catch (e) { toast(e.message); }
};

async function stats() {
  const s = await api('/api/admin/stats');
  $('#sNew').textContent = s.newOrders; $('#sUsers').textContent = s.pendingUsers; $('#sGrades').textContent = s.grades; $('#sSales').textContent = won(s.monthSales) + '원';
  if (lastNewCount != null && s.newOrders > lastNewCount) { toast('🔔 새 주문이 들어왔습니다!'); document.title = '🔔 새 주문 - 레진마트 관리자'; }
  lastNewCount = s.newOrders;
}

document.querySelector('.tabs').onclick = e => {
  const t = e.target.dataset.tab; if (!t) return;
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b === e.target));
  document.querySelectorAll('section[id^=tab-]').forEach(s => s.hidden = s.id !== 'tab-' + t);
  ({ orders: loadOrders, users: loadUsers, pricing: loadPricing, grades: loadGrades })[t]();
};

// ───── 주문 처리 ─────
let orderFilter = '';
async function loadOrders(silent) {
  const list = await api('/api/admin/orders' + (orderFilter ? '?status=' + encodeURIComponent(orderFilter) : ''));
  document.title = '레진마트 관리자';
  $('#tab-orders').innerHTML = `<div class="row" style="margin-bottom:10px"><h2 class="grow" style="margin:0">주문 목록</h2>
    <select onchange="orderFilter=this.value;loadOrders()"><option value="">전체 상태</option>${STATUSES.map(s => `<option ${s === orderFilter ? 'selected' : ''}>${s}</option>`).join('')}</select>
    <button onclick="loadOrders()">새로고침</button></div>
    <table><thead><tr><th>주문번호 / 일시</th><th>고객</th><th>품목</th><th class="num">합계(VAT포함)</th><th>납품</th><th>상태 / 메모</th></tr></thead><tbody>
    ${list.map(o => `<tr><td><b>${esc(o.order_no)}</b><br><span class="muted">${esc(o.created_at)}</span></td>
      <td>${esc(o.company || '')}<br><span class="muted">${esc(o.name || '')} ${esc(o.phone || '')}<br>${esc(o.email)} · 등급 ${esc(o.tier_code || '-')}</span>
        ${o.credit_limit ? `<br><span class="muted">여신한도 ${won(o.credit_limit)}</span>` : ''}</td>
      <td>${o.items.map(i => `${esc(i.grade_label)}<br><span class="muted">${num(i.qty_kg)}kg × ${won(i.unit_price)} = ${won(i.amount)}</span>`).join('<br>')}</td>
      <td class="num"><b>${won(o.total)}</b><br><span class="muted">공급가 ${won(o.supply_amount)}</span></td>
      <td>${esc(o.delivery_date || '-')}<br><span class="muted">${esc(o.delivery_address || '')}</span>${o.note ? `<br>📝 ${esc(o.note)}` : ''}</td>
      <td style="min-width:190px">${statusBadge(o.status)}<div class="row" style="margin-top:6px">
        <select id="st${o.id}">${STATUSES.map(s => `<option ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
        <input id="mm${o.id}" placeholder="관리자 메모" value="${esc(o.admin_memo || '')}" style="margin-top:4px">
        <button class="sm pri" style="margin-top:4px" onclick="saveOrder(${o.id})">저장</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">주문이 없습니다.</td></tr>'}
    </tbody></table>`;
}
async function saveOrder(id) {
  await api('/api/admin/orders/' + id, { method: 'PATCH', body: { status: $('#st' + id).value, admin_memo: $('#mm' + id).value } });
  toast('저장되었습니다.'); stats(); loadOrders();
}

// ───── 고객 / 등급 ─────
async function loadUsers() {
  const users = await api('/api/admin/users');
  $('#tab-users').innerHTML = `<h2>고객 관리</h2><p class="muted">승인된 고객만 가격 조회·주문이 가능합니다. 적용 단가 = 기준가 × (1 − 등급할인%) × (1 + 개별조정%) × (1 − 수량할인%). 고객별 특별단가가 있으면 그것이 우선합니다.</p>
    <div style="overflow:auto"><table><thead><tr><th>고객</th><th>승인</th><th>등급</th><th>개별조정 %<br><span class="muted">(+할증/−할인)</span></th><th>여신한도(원)<br><span class="muted">0=제한없음</span></th><th>미결 주문액</th><th>결제조건</th><th>메모</th><th></th></tr></thead><tbody>
    ${users.map(u => `<tr><td><b>${esc(u.company || '-')}</b> ${u.role === 'admin' ? '<span class="badge">관리자</span>' : ''}<br><span class="muted">${esc(u.name || '')} ${esc(u.email)}<br>${esc(u.phone || '')} ${esc(u.biz_no || '')}</span></td>
      <td><input type="checkbox" id="ap${u.id}" ${u.approved ? 'checked' : ''}></td>
      <td><select id="tr${u.id}"><option value="">-</option>${tiers.map(t => `<option value="${esc(t.code)}" ${t.code === u.tier_code ? 'selected' : ''}>${esc(t.name)} (${t.discount_pct}%)</option>`).join('')}</select></td>
      <td><input type="number" step="0.1" id="ad${u.id}" value="${u.adjust_pct}"></td>
      <td><input type="number" step="1000000" id="cl${u.id}" value="${u.credit_limit}"></td>
      <td class="num ${u.credit_limit && u.open_amount > u.credit_limit ? 'price' : ''}">${won(u.open_amount)}</td>
      <td><input id="pt${u.id}" value="${esc(u.payment_terms || '')}"></td><td><input id="me${u.id}" value="${esc(u.memo || '')}"></td>
      <td><button class="sm pri" onclick="saveUser(${u.id})">저장</button></td></tr>`).join('')}</tbody></table></div>`;
}
async function saveUser(id) {
  await api('/api/admin/users/' + id, { method: 'PATCH', body: { approved: $('#ap' + id).checked ? 1 : 0, tier_code: $('#tr' + id).value || null,
    adjust_pct: Number($('#ad' + id).value) || 0, credit_limit: Number($('#cl' + id).value) || 0, payment_terms: $('#pt' + id).value, memo: $('#me' + id).value } });
  toast('저장되었습니다.'); stats();
}

// ───── 가격 정책 ─────
async function loadPricing() {
  const [qb, sps, users, grades] = await Promise.all([api('/api/admin/qty-breaks'), api('/api/admin/special-prices'), api('/api/admin/users'), api('/api/admin/grades')]);
  tiers = await api('/api/admin/tiers');
  const custs = users.filter(u => u.role === 'customer');
  const gOpts = grades.filter(g => g.active).map(g => `<option value="${g.id}">${esc(g.manufacturer)} ${esc(g.grade)} (${esc(g.polymer)}) - 기준가 ${won(g.base_price)}</option>`).join('');
  const cOpts = custs.map(u => `<option value="${u.id}">${esc(u.company || u.email)} [${esc(u.tier_code || '-')}]</option>`).join('');
  $('#tab-pricing').innerHTML = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px">
    <div><h2>고객 등급별 기본 할인</h2><table id="tierTbl"><thead><tr><th>코드</th><th>등급명</th><th>할인 %</th><th>기준 설명</th></tr></thead><tbody>
      ${tiers.map(t => `<tr><td><input value="${esc(t.code)}" readonly></td><td><input value="${esc(t.name)}"></td><td><input type="number" step="0.1" value="${t.discount_pct}"></td><td><input value="${esc(t.description || '')}"></td></tr>`).join('')}
      <tr><td><input placeholder="신규코드"></td><td><input></td><td><input type="number" step="0.1"></td><td><input></td></tr></tbody></table>
      <button class="pri" style="margin-top:8px" onclick="saveTiers()">등급 저장</button></div>
    <div><h2>수량 구간 할인 (전 고객 공통)</h2><table id="qbTbl"><thead><tr><th>주문 수량 (kg 이상)</th><th>추가 할인 %</th></tr></thead><tbody>
      ${[...qb, {}, {}].map(q => `<tr><td><input type="number" value="${q.min_kg ?? ''}"></td><td><input type="number" step="0.1" value="${q.discount_pct ?? ''}"></td></tr>`).join('')}</tbody></table>
      <button class="pri" style="margin-top:8px" onclick="saveQb()">수량할인 저장</button></div></div>
    <h2 style="margin-top:24px">고객별 특별 단가 (최우선 적용)</h2>
    <div class="row"><select id="spUser">${cOpts}</select><select id="spGrade" style="max-width:420px">${gOpts}</select>
      <input id="spPrice" type="number" placeholder="단가 원/kg" style="width:120px"><input id="spUntil" type="date" title="유효기한(선택)">
      <button class="pri" onclick="saveSp()">등록/수정</button><button onclick="preview()">적용가 미리보기</button><input id="pvQty" type="number" placeholder="수량kg" style="width:90px"></div>
    <p id="pvOut" class="notice" hidden></p>
    <table style="margin-top:10px"><thead><tr><th>고객</th><th>품목</th><th class="num">기준가</th><th class="num">특별단가</th><th>유효기한</th><th></th></tr></thead><tbody>
      ${sps.map(s => `<tr><td>${esc(s.company || s.email)}</td><td>${esc(s.manufacturer)} ${esc(s.grade)}</td><td class="num">${won(s.base_price)}</td><td class="num price">${won(s.price)}</td><td>${esc(s.valid_until || '상시')}</td>
        <td><button class="sm" onclick="delSp(${s.user_id},${s.grade_id})">삭제</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">등록된 특별 단가가 없습니다.</td></tr>'}</tbody></table>`;
}
async function saveTiers() {
  const rows = [...document.querySelectorAll('#tierTbl tbody tr')].map(tr => [...tr.querySelectorAll('input')].map(i => i.value))
    .filter(r => r[0] && r[1]).map(([code, name, discount_pct, description]) => ({ code, name, discount_pct, description }));
  await api('/api/admin/tiers', { method: 'PUT', body: rows }); toast('저장되었습니다.'); loadPricing();
}
async function saveQb() {
  const rows = [...document.querySelectorAll('#qbTbl tbody tr')].map(tr => [...tr.querySelectorAll('input')].map(i => i.value))
    .filter(r => r[0] !== '').map(([min_kg, discount_pct]) => ({ min_kg: Number(min_kg), discount_pct: Number(discount_pct) }));
  await api('/api/admin/qty-breaks', { method: 'PUT', body: rows }); toast('저장되었습니다.'); loadPricing();
}
async function saveSp() {
  try { await api('/api/admin/special-prices', { method: 'PUT', body: { user_id: $('#spUser').value, grade_id: $('#spGrade').value, price: Number($('#spPrice').value), valid_until: $('#spUntil').value } });
    toast('저장되었습니다.'); loadPricing(); } catch (e) { toast(e.message); }
}
async function delSp(u, g) { await api(`/api/admin/special-prices?user_id=${u}&grade_id=${g}`, { method: 'DELETE' }); loadPricing(); }
async function preview() {
  const p = await api(`/api/admin/price-preview?user_id=${$('#spUser').value}&grade_id=${$('#spGrade').value}&qty_kg=${$('#pvQty').value || 0}`);
  const b = p.basis || {};
  $('#pvOut').hidden = false;
  $('#pvOut').textContent = !p.available ? p.reason : b.type === 'special'
    ? `적용 단가 ${won(p.unit_price)}원/kg  ← 특별단가 ${won(b.special)}원`
    : `적용 단가 ${won(p.unit_price)}원/kg  ← 기준가 ${won(b.base)} × (1−${b.tierPct}%) × (1${b.adjustPct >= 0 ? '+' : ''}${b.adjustPct}%) × (1−수량할인 ${b.qtyPct}%)`;
}

// ───── 품목 / 물성표 ─────
const GCOLS = [['manufacturer', '제조사*'], ['brand', '브랜드'], ['grade', '품목명*'], ['polymer', '수지*'], ['filler', '강화재'], ['mfi', 'MI'], ['mfi_condition', 'MI조건'],
  ['density', '비중'], ['tensile_strength', '인장강도'], ['elongation', '신율'], ['flexural_modulus', '굴곡탄성률'], ['izod_impact', 'IZOD'], ['izod_unit', 'IZOD단위'],
  ['hdt', 'HDT'], ['hdt_condition', 'HDT조건'], ['ul94', 'UL94'], ['ul94_thickness', '난연두께'], ['features', '특징(쉼표)'], ['applications', '용도(쉼표)'],
  ['color', '색상'], ['datasheet_url', '물성표URL'], ['source', '데이터 출처'], ['base_price', '기준가(원/kg)'], ['moq_kg', 'MOQ(kg)']];
let gradeCache = [];
async function loadGrades() {
  gradeCache = await api('/api/admin/grades?q=' + encodeURIComponent($('#gq')?.value || ''));
  const q = $('#gq')?.value || '';
  $('#tab-grades').innerHTML = `<div class="row"><h2 class="grow" style="margin:0">품목 / 물성표 데이터베이스</h2>
      <input id="gq" placeholder="검색" value="${esc(q)}" onkeydown="if(event.key==='Enter')loadGrades()">
      <button onclick="editGrade()">+ 품목 추가</button>
      <label class="row" style="gap:4px"><button onclick="this.nextElementSibling.click()">CSV 가져오기</button><input type="file" accept=".csv" hidden onchange="importFile(this)"></label>
      <a href="/api/admin/grades/export"><button>CSV 내보내기 / 양식</button></a></div>
    <p class="muted">CSV 열 이름은 영문(manufacturer, grade, polymer …) 또는 한글(제조사, 품목명, 수지, 인장강도 …) 모두 가능합니다. 같은 제조사+품목명은 덮어씁니다. 엑셀 저장 CSV(EUC-KR)도 자동 인식합니다.</p>
    <div style="overflow:auto"><table><thead><tr><th>제조사</th><th>품목</th><th>수지</th><th class="num">MI</th><th class="num">인장</th><th class="num">굴곡탄성</th><th class="num">IZOD</th><th class="num">HDT</th><th>UL94</th><th class="num">기준가</th><th>출처</th><th>상태</th><th></th></tr></thead><tbody>
    ${gradeCache.map(g => `<tr style="${g.active ? '' : 'opacity:.45'}"><td>${esc(g.manufacturer)}</td><td><b>${esc(g.grade)}</b><br><span class="muted">${esc(g.brand || '')}</span></td><td>${esc(g.polymer)} ${esc(g.filler || '')}</td>
      <td class="num">${num(g.mfi)}</td><td class="num">${num(g.tensile_strength)}</td><td class="num">${num(g.flexural_modulus)}</td><td class="num">${num(g.izod_impact)}</td><td class="num">${num(g.hdt)}</td>
      <td>${esc(g.ul94 || '')}</td><td class="num">${won(g.base_price)}</td><td class="muted" style="font-size:12px">${esc(g.source || '')}</td><td>${g.active ? '판매' : '중지'}</td>
      <td style="white-space:nowrap"><button class="sm" onclick="editGrade(${g.id})">수정</button> ${g.active ? `<button class="sm" onclick="deactivate(${g.id})">중지</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div><div id="gEdit"></div>`;
}
function editGrade(id) {
  const g = gradeCache.find(x => x.id === id) || { moq_kg: 25, izod_unit: 'kJ/m2' };
  $('#gEdit').innerHTML = `<div class="card" style="margin-top:16px"><h2>${id ? '품목 수정' : '품목 추가'}</h2>
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px">${GCOLS.map(([k, l]) => `<div class="field"><label>${l}</label><input data-gk="${k}" value="${esc(g[k] ?? '')}" style="width:100%" ${id && (k === 'manufacturer' || k === 'grade') ? 'readonly' : ''}></div>`).join('')}</div>
    <div class="row"><button class="pri" onclick="saveGrade(${id ? 1 : 0})">저장</button><button onclick="$('#gEdit').innerHTML=''">취소</button></div></div>`;
  $('#gEdit').scrollIntoView({ behavior: 'smooth' });
}
async function saveGrade(reactivate) {
  const body = { active: 1 }; document.querySelectorAll('[data-gk]').forEach(i => body[i.dataset.gk] = i.value);
  try { await api('/api/admin/grades', { method: 'POST', body }); toast('저장되었습니다.'); loadGrades(); stats(); } catch (e) { toast(e.message); }
}
async function deactivate(id) { if (!confirm('판매 중지할까요? (주문 이력은 유지됩니다)')) return; await api('/api/admin/grades/' + id, { method: 'DELETE' }); loadGrades(); stats(); }
async function importFile(input) {
  const buf = await input.files[0].arrayBuffer();
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('\uFFFD')) text = new TextDecoder('euc-kr').decode(buf);   // 엑셀 한글 CSV
  try {
    const r = await api('/api/admin/grades/import', { method: 'POST', body: { csv: text } });
    alert(`총 ${r.total}행: 신규 ${r.inserted}건, 갱신 ${r.updated}건${r.errors.length ? '\n오류:\n' + r.errors.join('\n') : ''}`);
    loadGrades(); stats();
  } catch (e) { toast(e.message); }
  input.value = '';
}

boot().catch(e => toast(e.message));
