// 사용법: npm run import -- 파일.csv
const fs = require('node:fs');
const { open } = require('./db');
const { importCsv } = require('./importer');
const file = process.argv[2];
if (!file) { console.error('사용법: npm run import -- <파일.csv>'); process.exit(1); }
const r = importCsv(open(), fs.readFileSync(file, 'utf8'));
console.log(`총 ${r.total}행: 신규 ${r.inserted}, 갱신 ${r.updated}, 오류 ${r.errors.length}`);
r.errors.forEach(e => console.log(' -', e));
