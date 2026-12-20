// 서버 없이 브라우저에서만 동작하는 데모 페이지(demo/index.html) 생성: node demo/build.js
const fs = require('node:fs'), path = require('node:path');
const R = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const body = html => html.match(/<body>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '').replace(/<div class="toast" id="toast"><\/div>/, '');
const mod = (name, file) => `__mods[${JSON.stringify(name)}]=function(module,exports,require){\n${R('server', file)}\n};`;

const customer = body(R('public/index.html'));
const admin = body(R('public/admin.html'))
  .replace(/<header>[\s\S]*?<\/header>/, '<header><h1>레진마트 관리자</h1><span class="sp"></span><span class="who" id="awho"></span></header>')
  .replace(/<main>/, '<main class="admin">');
const appJs = R('public/app.js').replace(`<a href="/admin.html">관리자 화면</a>`, `<a href="#admin">관리자 화면</a>`);
const adminJs = R('public/admin.js').replace(/\bapi\(/g, 'aapi(').replace(/#who/g, '#awho')
  .replace(/<a href="\/api\/admin\/grades\/export">.*?<\/a>/, '')
  .replace('setInterval(async', 'window.__iv = window.__iv || setInterval(async');
const css = R('public/style.css') + `
#demobar{background:#1f2937;color:#fff;padding:8px 24px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:13px}
#demobar button{background:transparent;color:#fff;border-color:#4b5563}#demobar button.on{background:#fff;color:#1f2937}
#demobar .sp{flex:1}#demobar code{background:#374151;padding:1px 6px;border-radius:4px}
main.admin{display:block}main.admin section.card{overflow-x:auto}
@media(max-width:700px){#demobar{padding:8px 12px;font-size:12px}#demobar>span:nth-of-type(2){flex-basis:100%;order:9}}.tabs{display:flex;gap:4px;margin-bottom:16px;flex-wrap:wrap}.tabs button.on{background:var(--pri);color:#fff;border-color:var(--pri)}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-bottom:16px}.stats .card b{font-size:22px;display:block}
td input,td select{width:100%;min-width:60px}#viewAdmin #tab-pricing>div{grid-template-columns:repeat(auto-fit,minmax(320px,1fr))!important}`;

const html = `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>레진마트 데모</title>
<link rel="manifest" href="manifest.webmanifest"><meta name="theme-color" content="#a50034"><link rel="icon" href="icons/icon-192.png"><link rel="apple-touch-icon" href="icons/icon-192.png">
<meta name="claude:search" content="사출용 레진(플라스틱 원료)을 원하는 물성으로 검색하고 적합도 순으로 추천받는 쇼핑몰형 웹 앱 데모입니다. 로그인한 고객에게만 고객별 단가가 보이고, 장바구니에서 견적과 주문을 할 수 있습니다. 관리자 화면에서는 주문 처리, 고객 등급·여신, 가격 정책, 물성표 CSV 등록을 합니다. 가상 샘플 데이터로 브라우저 안에서만 동작합니다.">
<style>${css}</style></head><body>
<div id="demobar"><b>데모 모드</b><span>가상 데이터 · 이 브라우저 안에서만 동작</span>
<button id="vC" class="on" onclick="showView('c')">고객 화면</button><button id="vA" onclick="showView('a')">관리자 화면</button>
<span class="sp"></span><span>고객 <code>demo@customer.local / demo1234</code> · 관리자 <code>admin@resinmart.local / admin1234!</code></span>
<button onclick="MOCK.reset();location.hash='';location.reload()">데모 초기화</button></div>
<div id="viewCustomer">${customer}</div>
<div id="viewAdmin" hidden>${admin}</div>
<div class="toast" id="toast"></div>
<script>
var __mods={},__cache={};function __require(n){if(__cache[n])return __cache[n].exports;var m={exports:{}};__cache[n]=m;__mods[n](m,m.exports,__require);return m.exports}
${mod('./csv', 'csv.js')}
${mod('./importer', 'importer.js')}
${mod('./recommend', 'recommend.js')}
${mod('./pricing', 'pricing.js')}
var SAMPLE_CSV=${JSON.stringify(R('data/sample_grades.csv'))};
var aapi;
</script>
<script>${R('public/common.js')}</script>
<script>${R('demo/mock-api.js')}</script>
<script>${appJs}</script>
<script>${adminJs}</script>
<script>
function showView(v){document.getElementById('viewCustomer').hidden=v!=='c';document.getElementById('viewAdmin').hidden=v!=='a';
 document.getElementById('vC').classList.toggle('on',v==='c');document.getElementById('vA').classList.toggle('on',v==='a');
 if(location.hash!==(v==='a'?'#admin':'#customer'))history.replaceState(null,'',v==='a'?'#admin':'#customer');
 if(v==='a'){boot();if(window.__adminEmail===undefined){window.__adminEmail=1;document.getElementById('aEmail').value='admin@resinmart.local';document.getElementById('aPw').value='admin1234!';}}else{refreshMe().then(search)}}
addEventListener('hashchange',()=>showView(location.hash==='#admin'?'a':'c'));
if(location.hash==='#admin')showView('a');
</script>
</body></html>`;
fs.writeFileSync(path.join(__dirname, 'index.html'), html);
// 홈 화면 설치(PWA)용 파일 복사 — demo/ 폴더를 그대로 정적 호스팅(GitHub Pages 등)하면 앱으로 설치 가능
fs.mkdirSync(path.join(__dirname, 'icons'), { recursive: true });
for (const f of ['icons/icon-192.png', 'icons/icon-512.png', 'manifest.webmanifest']) fs.copyFileSync(path.join(__dirname, '..', 'public', f), path.join(__dirname, f));
fs.writeFileSync(path.join(__dirname, 'sw.js'), R('public/sw.js'));
console.log('demo/index.html', (html.length / 1024).toFixed(0) + 'KB');
