let me = null, meta = null, lastItems = [];
let cart = JSON.parse(localStorage.getItem('rm_cart') || '[]');   // [{grade_id,label,qty_kg,moq_kg}]
const saveCart = () => { localStorage.setItem('rm_cart', JSON.stringify(cart)); $('#cartCount').textContent = cart.length; };
const sel = { polymers: new Set(), features: new Set(), manufacturers: new Set() };

function chips(el, values, set) {
  el.innerHTML = values.map(v => `<span class="chip" data-v="${esc(v)}">${esc(v)}</span>`).join('');
  el.onclick = e => { const c = e.target.closest('.chip'); if (!c) return; const v = c.dataset.v;
    set.has(v) ? set.delete(v) : set.add(v); c.classList.toggle('on'); };
}

async function init() {
  meta = await api('/api/meta');
  chips($('#polymers'), meta.polymers, sel.polymers);
  chips($('#features'), meta.features, sel.features);
  chips($('#manufacturers'), meta.manufacturers, sel.manufacturers);
  $('#ul94').innerHTML += meta.ul94.map(u => `<option>${u}</option>`).join('');
  $('#application').innerHTML += meta.applications.map(a => `<option>${esc(a)}</option>`).join('');
  $('#ranges').innerHTML = Object.entries(meta.props).map(([k, p]) =>
    `<div class="range"><span>${p.label}${p.unit ? ` <span class="muted">${p.unit}</span>` : ''}</span>
     <input type="number" step="any" data-k="${k}" data-b="min" placeholder="최소"><input type="number" step="any" data-k="${k}" data-b="max" placeholder="최대"></div>`).join('');
  await refreshMe();
  saveCart();
  search();
}

async function refreshMe() {
  me = (await api('/api/auth/me')).user;
  $('#who').textContent = me ? `${me.company || ''} ${me.name || me.email}${me.approved ? '' : ' (승인 대기)'}` : '';
  $('#btnLogin').hidden = !!me; $('#btnLogout').hidden = !me; $('#btnOrders').hidden = !me;
  if (me?.role === 'admin') $('#who').innerHTML += ' · <a href="/admin.html">관리자 화면</a>';
}

function criteria() {
  const ranges = {};
  document.querySelectorAll('#ranges input').forEach(i => { if (i.value !== '') (ranges[i.dataset.k] ||= {})[i.dataset.b] = Number(i.value); });
  return { keyword: $('#keyword').value.trim(), polymers: [...sel.polymers], filler: $('#filler').value,
    ul94_min: $('#ul94').value, ranges, features: [...sel.features], application: $('#application').value,
    manufacturers: [...sel.manufacturers] };
}

const scoreColor = s => s >= 90 ? '#0f9d58' : s >= 70 ? '#65a30d' : s >= 50 ? '#d97706' : '#dc2626';

async function search() {
  const r = await api('/api/recommend', { method: 'POST', body: criteria() });
  lastItems = r.items;
  $('#resultCount').textContent = r.count > r.items.length ? `(조건 해당 ${r.count}건 중 적합도 상위 ${r.items.length}개)` : `(${r.items.length}건)`;
  $('#priceNote').textContent = r.priceVisible ? '품목을 클릭하면 귀사 적용 단가를 볼 수 있습니다' : !me ? '🔒 품목 클릭 시 단가는 로그인 후 확인 가능' : '🔒 관리자 승인 후 단가가 표시됩니다';
  $('#results').innerHTML = r.items.length ? r.items.map(g => `<tr class="pick" onclick="if(!event.target.closest('button'))showDetail(${g.id})" title="클릭하면 상세 물성과 단가를 볼 수 있습니다">
    <td><span class="score" style="background:${scoreColor(g.score)}">${g.score}</span></td>
    <td><b>${esc(g.grade)}</b><br><span class="muted">${esc(g.manufacturer)} ${esc(g.brand || '')}</span></td>
    <td>${esc(g.polymer)}${g.filler ? `<br><span class="badge">${esc(g.filler)}</span>` : ''}</td>
    <td class="num p" data-l="MI">${num(g.mfi)}</td><td class="num p" data-l="인장 MPa">${num(g.tensile_strength)}</td><td class="num p" data-l="굴곡탄성 MPa">${num(g.flexural_modulus)}</td>
    <td class="num p" data-l="IZOD">${num(g.izod_impact)}</td><td class="num p" data-l="HDT ℃">${num(g.hdt)}</td><td class="p" data-l="난연">${esc(g.ul94 || '-')}</td>
    <td class="ck">${g.checks.map(c => `<span class="badge ${c.ok === true ? 'ok' : c.ok === false ? 'no' : 'na'}" title="${c.value != null ? '값: ' + c.value : ''}">${esc(c.label)}${c.ok === null ? ' ?' : ''}</span>`).join('') || '<span class="muted">-</span>'}</td>
    <td class="act" style="white-space:nowrap"><button class="sm" onclick="showDetail(${g.id})">상세</button> <button class="sm pri" onclick="addCart(${g.id})">담기</button></td>
  </tr>`).join('') : '<tr><td colspan="11" class="muted">조건에 맞는 품목이 없습니다. 조건을 완화해 보세요.</td></tr>';
}

async function showDetail(id) {
  const g = await api('/api/grades/' + id);
  const rows = [['제조사', g.manufacturer], ['브랜드', g.brand], ['수지 / 강화재', `${g.polymer} ${g.filler || ''}`], ['가공법', g.process],
    ['MI', g.mfi != null ? `${g.mfi} g/10min (${g.mfi_condition || ''})` : '-'], ['비중', g.density], ['인장강도', g.tensile_strength && g.tensile_strength + ' MPa'],
    ['신율', g.elongation && g.elongation + ' %'], ['굴곡탄성률', g.flexural_modulus && g.flexural_modulus + ' MPa'],
    ['IZOD 충격강도', g.izod_impact && `${g.izod_impact} ${g.izod_unit || ''}`], ['열변형온도', g.hdt && `${g.hdt} ℃ (${g.hdt_condition || ''})`],
    ['난연(UL94)', g.ul94 && `${g.ul94} ${g.ul94_thickness || ''}`], ['특징', g.features], ['용도', g.applications], ['색상', g.color],
    ['최소 주문량', g.moq_kg && g.moq_kg + ' kg'], ['데이터 출처', g.source], ['최종 갱신', g.updated_at]];
  $('#detailBody').innerHTML = `<h3>${esc(g.manufacturer)} ${esc(g.grade)}</h3><div class="kv">${rows.map(([k, v]) => `<div>${k}</div><div>${esc(v ?? '-')}</div>`).join('')}
    <div>단가</div><div>${g.price != null ? `<span class="price">${won(g.price)} 원/kg</span> (VAT 별도, 수량 할인 별도)` : '<span class="lock">🔒 로그인 및 승인 후 표시</span>'}</div></div>
    ${/^https?:\/\//i.test(g.datasheet_url || "") ? `<p><a href="${esc(g.datasheet_url)}" target="_blank" rel="noopener">원본 물성표(TDS) 보기 ↗</a></p>` : ''}
    <p class="muted" style="font-size:12px">물성값은 대표값(typical value)이며 규격값이 아닙니다. 최종 적용 전 제조사 물성표와 시사출로 확인하십시오.</p>
    <div class="row"><button class="pri" onclick="addCart(${g.id});closeModal('#mDetail')">장바구니 담기</button></div>`;
  openModal('#mDetail');
}

function addCart(id) {
  const g = lastItems.find(x => x.id === id);
  if (cart.some(c => c.grade_id === id)) return toast('이미 장바구니에 있습니다.');
  cart.push({ grade_id: id, label: `${g.manufacturer} ${g.grade} (${g.polymer})`, qty_kg: Math.max(g.moq_kg || 25, 25), moq_kg: g.moq_kg || 0 });
  saveCart(); toast('장바구니에 담았습니다.');
}

let lastQuote = null;
function renderCart() {
  if (!cart.length) { $('#cartBody').innerHTML = '<p class="muted">장바구니가 비어 있습니다.</p><div class="row" style="justify-content:flex-end"><button data-close>닫기</button></div>'; return; }
  const q = lastQuote;
  $('#cartBody').innerHTML = `<table><thead><tr><th>품목</th><th class="num">수량(kg)</th><th class="num">단가</th><th class="num">금액</th><th></th></tr></thead><tbody>
    ${cart.map((c, i) => { const l = q?.lines[i]; return `<tr><td>${esc(c.label)}${c.moq_kg ? `<br><span class="muted" style="font-size:12px">MOQ ${c.moq_kg}kg</span>` : ''}</td>
      <td class="num"><input type="number" min="${c.moq_kg}" step="25" value="${c.qty_kg}" style="width:100px" onchange="cart[${i}].qty_kg=Number(this.value);saveCart();lastQuote=null;renderCart()"></td>
      <td class="num">${l ? won(l.unit_price) : '🔒'}</td><td class="num">${l ? won(l.amount) : '-'}</td>
      <td><button class="sm" onclick="cart.splice(${i},1);saveCart();lastQuote=null;renderCart()">삭제</button></td></tr>`; }).join('')}
    </tbody></table>
    ${q ? `<p style="text-align:right">공급가 ${won(q.supply_amount)}원 + 부가세 ${won(q.vat)}원 = <span class="total">${won(q.total)}원</span></p>
      <div class="field"><label>납품 주소</label><input id="oAddr" style="width:100%"></div>
      <div class="row"><div class="field grow"><label>희망 납기일</label><input id="oDate" type="date"></div></div>
      <div class="field"><label>요청 사항</label><textarea id="oNote" rows="2" style="width:100%"></textarea></div>` :
      !me ? '<p class="notice">가격 확인과 주문은 로그인 후 가능합니다.</p>' : !me.approved ? '<p class="notice">관리자 승인 후 가격 확인과 주문이 가능합니다.</p>' : ''}
    <div class="row" style="justify-content:flex-end;margin-top:8px"><button data-close>닫기</button>
      ${!me ? '<button class="pri" onclick="closeModal(\'#mCart\');openLogin()">로그인</button>' :
        me.approved ? (q ? '<button class="pri" onclick="placeOrder()">주문하기</button>' : '<button class="pri" onclick="getQuote()">가격 확인</button>') : ''}</div>`;
}
async function getQuote() {
  try { lastQuote = await api('/api/quote', { method: 'POST', body: { items: cart } }); renderCart(); } catch (e) { toast(e.message); }
}
async function placeOrder() {
  try {
    const r = await api('/api/orders', { method: 'POST', body: { items: cart, delivery_address: $('#oAddr').value, delivery_date: $('#oDate').value, note: $('#oNote').value } });
    cart = []; saveCart(); lastQuote = null; closeModal('#mCart');
    toast(`주문 ${r.order_no} 접수 완료${r.status === '여신확인필요' ? ' (여신 확인 후 처리됩니다)' : ''}`);
  } catch (e) { toast(e.message); }
}

async function showOrders() {
  const list = await api('/api/orders');
  $('#ordersBody').innerHTML = list.length ? list.map(o => `<div class="card" style="margin-bottom:10px">
    <div class="row"><b>${esc(o.order_no)}</b> ${statusBadge(o.status)}<span class="grow"></span><span class="muted">${esc(o.created_at)}</span></div>
    <ul>${o.items.map(i => `<li>${esc(i.grade_label)} — ${num(i.qty_kg)}kg × ${won(i.unit_price)}원 = ${won(i.amount)}원</li>`).join('')}</ul>
    <div class="row"><span class="grow">합계(VAT 포함) <b>${won(o.total)}원</b>${o.delivery_date ? ` · 희망납기 ${esc(o.delivery_date)}` : ''}</span>
    ${['접수', '여신확인필요'].includes(o.status) ? `<button class="sm" onclick="cancelOrder(${o.id})">주문 취소</button>` : ''}</div></div>`).join('') : '<p class="muted">주문 내역이 없습니다.</p>';
  openModal('#mOrders');
}
async function cancelOrder(id) { if (!confirm('주문을 취소할까요?')) return; try { await api(`/api/orders/${id}/cancel`, { method: 'POST' }); showOrders(); } catch (e) { toast(e.message); } }

let regMode = false;
function openLogin() { regMode = false; $('#regFields').hidden = true; $('#loginTitle').textContent = '로그인'; $('#btnDoLogin').textContent = '로그인'; $('#btnToggleReg').textContent = '회원가입'; openModal('#mLogin'); }
$('#btnToggleReg').onclick = () => { regMode = !regMode; $('#regFields').hidden = !regMode; $('#loginTitle').textContent = regMode ? '회원가입' : '로그인';
  $('#btnDoLogin').textContent = regMode ? '가입 신청' : '로그인'; $('#btnToggleReg').textContent = regMode ? '로그인으로' : '회원가입'; };
$('#btnDoLogin').onclick = async () => {
  try {
    if (regMode) {
      const r = await api('/api/auth/register', { method: 'POST', body: { email: $('#lEmail').value, password: $('#lPw').value,
        company: $('#rCompany').value, name: $('#rName').value, phone: $('#rPhone').value, biz_no: $('#rBiz').value } });
      toast(r.message); $('#btnToggleReg').click(); return;
    }
    await api('/api/auth/login', { method: 'POST', body: { email: $('#lEmail').value, password: $('#lPw').value } });
    closeModal('#mLogin'); await refreshMe(); lastQuote = null; search(); toast('로그인되었습니다.');
  } catch (e) { toast(e.message); }
};
$('#btnLogin').onclick = openLogin;
$('#btnLogout').onclick = async () => { await api('/api/auth/logout', { method: 'POST' }); await refreshMe(); lastQuote = null; search(); };
$('#btnCart').onclick = () => { renderCart(); openModal('#mCart'); };
$('#btnOrders').onclick = showOrders;
$('#btnSearch').onclick = async () => { await search(); if (innerWidth <= 900) $('#results').closest('section').scrollIntoView({ behavior: 'smooth' }); };
$('#keyword').onkeydown = e => { if (e.key === 'Enter') search(); };
$('#btnReset').onclick = () => { document.querySelectorAll('aside input').forEach(i => i.value = ''); document.querySelectorAll('aside select').forEach(s => s.value = '');
  Object.values(sel).forEach(s => s.clear()); document.querySelectorAll('.chip.on').forEach(c => c.classList.remove('on')); search(); };
init().catch(e => toast(e.message));
