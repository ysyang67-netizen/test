const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = n => n == null ? '-' : Math.round(n).toLocaleString('ko-KR');
const num = n => n == null ? '-' : Number(n).toLocaleString('ko-KR', { maximumFractionDigits: 2 });
async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts,
    body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => t.style.display = 'none', 2800); }
const openModal = id => $(id).classList.add('show');
const closeModal = id => $(id).classList.remove('show');
document.addEventListener('click', e => { if (e.target.matches('[data-close]') || e.target.classList.contains('modal-bg')) e.target.closest('.modal-bg').classList.remove('show'); });
const statusBadge = s => `<span class="st st-${esc(s)}">${esc(s)}</span>`;

// 앱 설치(홈 화면 추가) 지원
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
