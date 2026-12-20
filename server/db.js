// SQLite 데이터베이스 (Node 22 내장 node:sqlite 사용 — 별도 네이티브 모듈 불필요)
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const { hashPassword } = require('./auth');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'resinmart.db');

function open(dbPath = DB_PATH) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  migrate(db);
  seed(db);
  return db;
}

function migrate(db) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS grades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    manufacturer TEXT NOT NULL,          -- 제조사 (LG화학, 롯데케미칼 ...)
    brand TEXT,                          -- 브랜드 (LUPOY, SEETEC ...)
    grade TEXT NOT NULL,                 -- 품목(그레이드)명
    polymer TEXT NOT NULL,               -- 수지 종류 (PP, ABS, PC ...)
    filler TEXT,                         -- 강화재 (GF30, TD20 ...)
    process TEXT DEFAULT '사출',          -- 가공법
    mfi REAL,                            -- 용융지수 g/10min
    mfi_condition TEXT,                  -- 측정 조건 (230℃/2.16kg)
    density REAL,                        -- 비중 g/cm3
    tensile_strength REAL,               -- 인장강도 MPa
    elongation REAL,                     -- 신율 %
    flexural_modulus REAL,               -- 굴곡탄성률 MPa
    izod_impact REAL,                    -- IZOD 충격강도 (notched) kJ/m2 또는 J/m — unit 컬럼 참조
    izod_unit TEXT DEFAULT 'kJ/m2',
    hdt REAL,                            -- 열변형온도 ℃ (1.80MPa 기준 권장)
    hdt_condition TEXT,
    ul94 TEXT,                           -- 난연등급 HB, V-2, V-1, V-0, 5VA ...
    ul94_thickness TEXT,
    features TEXT,                       -- 특징 (쉼표 구분: 고강성, 내열, 내후성, 투명 ...)
    applications TEXT,                   -- 용도 (쉼표 구분: 자동차 내장, 가전 하우징 ...)
    color TEXT,
    datasheet_url TEXT,                  -- 원본 물성표 링크
    source TEXT,                         -- 데이터 출처 (예: 'LG화학 TDS 2025-03, 대리점 제공')
    base_price REAL,                     -- 기준가 (원/kg, VAT 별도)
    moq_kg REAL DEFAULT 25,              -- 최소 주문량 (kg)
    active INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    UNIQUE(manufacturer, grade)
  );

  -- 고객 등급 (거래규모/신용에 따른 기본 할인율)
  CREATE TABLE IF NOT EXISTS price_tiers (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    discount_pct REAL NOT NULL DEFAULT 0,
    description TEXT
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'customer',   -- customer | admin
    company TEXT,
    name TEXT,
    phone TEXT,
    biz_no TEXT,                             -- 사업자등록번호
    approved INTEGER NOT NULL DEFAULT 0,     -- 관리자 승인 후 가격 노출
    tier_code TEXT REFERENCES price_tiers(code),
    adjust_pct REAL NOT NULL DEFAULT 0,      -- 고객별 추가 조정(+할증 / -할인) %
    credit_limit REAL NOT NULL DEFAULT 0,    -- 여신 한도 (원). 0 = 한도 미설정(무제한)
    payment_terms TEXT,                      -- 결제 조건 (현금, 30일 어음 ...)
    memo TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  -- 고객 x 품목 특별 단가 (있으면 최우선 적용)
  CREATE TABLE IF NOT EXISTS special_prices (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    grade_id INTEGER NOT NULL REFERENCES grades(id) ON DELETE CASCADE,
    price REAL NOT NULL,
    valid_until TEXT,
    PRIMARY KEY (user_id, grade_id)
  );

  -- 수량 구간 할인 (전 고객 공통)
  CREATE TABLE IF NOT EXISTS qty_breaks (
    min_kg REAL PRIMARY KEY,
    discount_pct REAL NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_no TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT '접수',     -- 접수 | 확인 | 출고 | 완료 | 취소 | 여신확인필요
    supply_amount REAL NOT NULL,
    vat REAL NOT NULL,
    total REAL NOT NULL,
    delivery_address TEXT,
    delivery_date TEXT,
    note TEXT,
    admin_memo TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    grade_id INTEGER NOT NULL REFERENCES grades(id),
    grade_label TEXT NOT NULL,               -- 주문 당시 품목명 스냅샷
    qty_kg REAL NOT NULL,
    unit_price REAL NOT NULL,
    amount REAL NOT NULL
  );
  `);
}

function seed(db) {
  const tierCount = db.prepare('SELECT COUNT(*) c FROM price_tiers').get().c;
  if (!tierCount) {
    const ins = db.prepare('INSERT INTO price_tiers (code,name,discount_pct,description) VALUES (?,?,?,?)');
    ins.run('S', 'S등급 (대형/우량)', 8, '월 50톤 이상, 신용 우량');
    ins.run('A', 'A등급', 5, '월 10~50톤');
    ins.run('B', 'B등급', 2, '월 1~10톤');
    ins.run('C', 'C등급 (일반)', 0, '신규/소량 거래');
  }
  const qbCount = db.prepare('SELECT COUNT(*) c FROM qty_breaks').get().c;
  if (!qbCount) {
    const ins = db.prepare('INSERT INTO qty_breaks (min_kg,discount_pct) VALUES (?,?)');
    ins.run(1000, 1); ins.run(5000, 2); ins.run(20000, 3.5);
  }
  const adminCount = db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin'").get().c;
  if (!adminCount) {
    const email = process.env.ADMIN_EMAIL || 'admin@resinmart.local';
    const pw = process.env.ADMIN_PASSWORD || 'admin1234!';
    db.prepare(`INSERT INTO users (email,password_hash,role,company,name,approved) VALUES (?,?, 'admin', '레진마트', '관리자', 1)`)
      .run(email, hashPassword(pw));
    if (!process.env.ADMIN_PASSWORD) {
      console.warn(`[경고] 기본 관리자 계정 ${email} / ${pw} 이 생성되었습니다. 운영 전 ADMIN_PASSWORD 환경변수로 변경하세요.`);
    }
    if (process.env.SEED_DEMO !== '0') {
      db.prepare(`INSERT INTO users (email,password_hash,company,name,approved,tier_code,credit_limit,payment_terms)
                  VALUES ('demo@customer.local', ?, '(주)데모사출', '김데모', 1, 'A', 50000000, '30일')`)
        .run(hashPassword('demo1234'));
    }
  }
  const gradeCount = db.prepare('SELECT COUNT(*) c FROM grades').get().c;
  const samplePath = path.join(__dirname, '..', 'data', 'sample_grades.csv');
  if (!gradeCount && process.env.SEED_DEMO !== '0' && fs.existsSync(samplePath)) {
    const { importCsv } = require('./importer');
    const r = importCsv(db, fs.readFileSync(samplePath, 'utf8'));
    console.log(`[seed] 샘플 품목 ${r.inserted}건 등록 (데모용 가상 데이터)`);
  }
}

module.exports = { open, DB_PATH };
