import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSqliteD1Adapter } from './sqlite-d1-adapter.mjs';
import currentWorker from '../worker/index.js';

const MAIN_ORIGIN = 'https://bestsell.vn';
const BASELINE_COMMIT = '497796bc42ddc437403efcbd13a8ba604f2ce003';
const JOURNAL = JSON.parse(readFileSync(new URL('../drizzle/meta/_journal.json', import.meta.url), 'utf8'));
const MIGRATION_SQLS = JOURNAL.entries.map(({ tag }) =>
  readFileSync(new URL('../drizzle/' + tag + '.sql', import.meta.url), 'utf8')
);

const ORIGIN_ERROR_CODES = new Set([
  'INVALID_ORIGIN',
  'MISSING_ORIGIN',
  'CROSS_SITE_FORBIDDEN',
  'INVALID_FETCH_SITE',
  'ORIGIN_MISMATCH',
]);

const REJECT_CASES = [
  { id: 'b_subdomain', label: 'Origin: *.bestsell.vn', headers: { Origin: 'https://rh-alpha.bestsell.vn' } },
  { id: 'c_missing', label: 'Missing Origin & Referer', headers: {} },
  { id: 'd_null', label: 'Origin: null', headers: { Origin: 'null' } },
  { id: 'e_diff_port', label: 'Different port :8443', headers: { Origin: 'https://bestsell.vn:8443' } },
  { id: 'f_evil', label: 'Evil site', headers: { Origin: 'https://evil.example' } },
  { id: 'g_same_site', label: 'Sec-Fetch-Site: same-site', headers: { Origin: MAIN_ORIGIN, 'Sec-Fetch-Site': 'same-site' } },
];

const TRACKED_TABLES = [
  'billing_invoices',
  'staging_studio_pages',
  'staging_studio_backups',
  'tenant_categories',
  'tenant_products',
  'tenant_store_settings',
  'tenant_inventory_logs',
  'b2b_quote_requests',
];

async function sha256Hex(str) {
  return crypto.createHash('sha256').update(str).digest('hex');
}

function createFreshFixture() {
  const db = new DatabaseSync(':memory:');
  for (const sql of MIGRATION_SQLS) db.exec(sql);
  const env = { DB: createSqliteD1Adapter(db) };

  const now = new Date().toISOString();
  const future = new Date(Date.now() + 7 * 86400 * 1000).toISOString();

  const sidTest = 'tok_testshop_owner_0001';
  const sidHto = 'tok_shophongto_owner_0001';
  const hashTest = crypto.createHash('sha256').update(sidTest).digest('hex');
  const hashHto = crypto.createHash('sha256').update(sidHto).digest('hex');

  // Seed users + memberships + sessions for testshop and shophongto
  for (const u of [
    { id: 'u_testshop', email: 'owner@testshop.vn', storeId: 'testshop', name: 'Test Shop', sidHash: hashTest },
    { id: 'u_shophongto', email: 'owner@shophongto.vn', storeId: 'shophongto', name: 'Shop Hong To', sidHash: hashHto },
  ]) {
    db.prepare(
      "INSERT INTO users (id, email, alias, password_hash, platform_role, status, email_verified_at, created_at, updated_at) VALUES (?, ?, ?, 'h', 'user', 'active', ?, ?, ?)"
    ).run(u.id, u.email, u.name, now, now, now);
    db.prepare(
      "INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, created_at) VALUES (?, ?, ?, ?, 'tenant_owner', 'active', ?)"
    ).run('m_' + u.storeId, u.id, u.storeId, u.name, now);
    db.prepare(
      "INSERT INTO staging_sessions (token, user_id, email, name, role, store_id, store_name, created_at, expires_at) VALUES (?, ?, ?, ?, 'tenant_owner', ?, ?, ?, ?)"
    ).run(u.sidHash, u.id, u.email, u.name, u.storeId, u.name, now, future);
  }

  // Ensure lazily-created commerce catalog tables exist before snapshotting
  db.exec(`
    CREATE TABLE IF NOT EXISTS tenant_inventory_logs (
      id TEXT PRIMARY KEY, store_id TEXT NOT NULL, product_id TEXT NOT NULL, delta INTEGER NOT NULL,
      reason TEXT, created_by TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS b2b_quote_requests (
      id TEXT PRIMARY KEY, store_id TEXT NOT NULL, product_id TEXT, product_name TEXT, sku TEXT,
      customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL, customer_email TEXT,
      organization_name TEXT, quantity INTEGER DEFAULT 1, need_vat INTEGER DEFAULT 0,
      notes TEXT, status TEXT DEFAULT 'NEW', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
  `);

  // Seed billing invoice
  db.prepare(
    "INSERT INTO billing_invoices (id, tenant_id, user_id, user_email, shop_name, invoice_type, plan_tier, credits_grant, wallet_target, duration_months, amount_vnd, transfer_code, bank_name, bank_account, account_holder, qr_url, status, created_at, updated_at) " +
    "VALUES ('inv_test_1', 'testshop', 'u_testshop', 'owner@testshop.vn', 'Test Shop', 'plan_renewal', 'starter', 0, 'plan', 12, 1990000, 'BSTEST01', 'MB', '0819005040', 'LE KIM PHUONG', 'https://img.vietqr.io/test', 'pending', ?, ?)"
  ).run(now, now);

  // Seed studio draft + backup
  const sampleBlocks = JSON.stringify([
    { id: 'b1', type: 'hero', name: 'Hero', heading: 'Test Shop', subtitle: 'Sub', cta: 'Mua', bg: '#ffffff', pad: '48px', image: '' },
  ]);
  db.prepare(
    "INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at) VALUES ('testshop', 'home', 'draft', ?, ?)"
  ).run(sampleBlocks, now);
  db.prepare(
    "INSERT INTO staging_studio_backups (id, store_id, page_key, trigger_type, label, blocks_json, created_at) VALUES ('bk_test_1', 'testshop', 'home', 'manual_backup', 'Initial', ?, ?)"
  ).run(sampleBlocks, now);

  // Seed category, product, quote, settings
  db.prepare(
    "INSERT INTO tenant_categories (id, store_id, name, slug, icon, display_order, is_active, created_at, updated_at) VALUES ('cat_1', 'testshop', 'Danh muc 1', 'danh-muc-1', 'fa-tag', 1, 1, ?, ?)"
  ).run(now, now);
  db.prepare(
    "INSERT INTO tenant_products (id, store_id, category_id, name, slug, price, stock, sku, status, created_at, updated_at) VALUES ('prod_1', 'testshop', 'cat_1', 'San pham 1', 'san-pham-1', 100000, 5, 'SKU-001', 'active', ?, ?)"
  ).run(now, now);
  db.prepare(
    "INSERT INTO tenant_store_settings (store_id, store_name, updated_at) VALUES ('testshop', 'Test Shop', ?)"
  ).run(now);
  db.prepare(
    "INSERT INTO b2b_quote_requests (id, store_id, product_id, product_name, sku, customer_name, customer_phone, status, created_at, updated_at) VALUES ('quote_1', 'testshop', 'prod_1', 'San pham 1', 'SKU-001', 'Khach A', '0901234567', 'NEW', ?, ?)"
  ).run(now, now);

  return {
    db,
    env,
    cookieFor(storeId) {
      return 'bs_staging_sid=' + (storeId === 'shophongto' ? sidHto : sidTest);
    },
    snapshot() {
      const snap = {};
      for (const tbl of TRACKED_TABLES) {
        const rows = db.prepare(`SELECT * FROM ${tbl}`).all();
        snap[tbl] = JSON.stringify(rows);
      }
      return JSON.stringify(snap);
    },
  };
}

const TIGHTENED_ROUTES = [
  // Billing (worker/index.js: handleBillingRoutes)
  {
    name: 'POST /api/billing/invoices/create',
    method: 'POST',
    path: '/api/billing/invoices/create',
    storeId: 'testshop',
    body: { sku: 'topup-100' },
  },
  {
    name: 'POST /api/billing/invoices/:id/report-paid',
    method: 'POST',
    path: '/api/billing/invoices/inv_test_1/report-paid',
    storeId: 'testshop',
    body: null,
  },
  // Studio backups (worker/index.js: handleStudioApi)
  {
    name: 'POST /api/studio/backups/:page',
    method: 'POST',
    path: '/api/studio/backups/home',
    storeId: 'testshop',
    body: { label: 'CSRF test backup' },
  },
  {
    name: 'POST /api/studio/backups/:page/restore',
    method: 'POST',
    path: '/api/studio/backups/home/restore',
    storeId: 'testshop',
    body: { backupId: 'bk_test_1' },
  },
  // Commerce catalog (worker/shared/commerce-catalog.js: handleCommerceCatalogApi)
  {
    name: 'POST /api/tenant/catalog/reset',
    method: 'POST',
    path: '/api/tenant/catalog/reset',
    storeId: 'shophongto',
    body: { storeId: 'shophongto' },
  },
  {
    name: 'POST /api/tenant/categories',
    method: 'POST',
    path: '/api/tenant/categories?storeId=testshop',
    storeId: 'testshop',
    body: { storeId: 'testshop', id: 'cat_new', name: 'Danh muc moi' },
  },
  {
    name: 'PUT /api/tenant/categories/:id',
    method: 'PUT',
    path: '/api/tenant/categories/cat_1?storeId=testshop',
    storeId: 'testshop',
    body: { storeId: 'testshop', name: 'Danh muc sua' },
  },
  {
    name: 'DELETE /api/tenant/categories?id=...',
    method: 'DELETE',
    path: '/api/tenant/categories?id=cat_1&storeId=testshop',
    storeId: 'testshop',
    body: null,
  },
  {
    name: 'DELETE /api/tenant/categories/:id',
    method: 'DELETE',
    path: '/api/tenant/categories/cat_1?storeId=testshop',
    storeId: 'testshop',
    body: null,
  },
  {
    name: 'POST /api/tenant/products',
    method: 'POST',
    path: '/api/tenant/products?storeId=testshop',
    storeId: 'testshop',
    body: { storeId: 'testshop', name: 'SP Moi', price: 250000, stock: 10, sku: 'SKU-NEW', category_id: 'cat_1' },
  },
  {
    name: 'PUT /api/tenant/products/:id',
    method: 'PUT',
    path: '/api/tenant/products/prod_1?storeId=testshop',
    storeId: 'testshop',
    body: { storeId: 'testshop', name: 'SP Sua', price: 150000, stock: 8 },
  },
  {
    name: 'DELETE /api/tenant/products?id=...',
    method: 'DELETE',
    path: '/api/tenant/products?id=prod_1&storeId=testshop',
    storeId: 'testshop',
    body: null,
  },
  {
    name: 'DELETE /api/tenant/products/:id',
    method: 'DELETE',
    path: '/api/tenant/products/prod_1?storeId=testshop',
    storeId: 'testshop',
    body: null,
  },
  {
    name: 'POST /api/tenant/inventory/inflow',
    method: 'POST',
    path: '/api/tenant/inventory/inflow?storeId=testshop',
    storeId: 'testshop',
    body: { storeId: 'testshop', productId: 'prod_1', sku: 'SKU-001', quantity: 3, qty: 3, idempotency_key: 'inflow_test_001', reason: 'Nhap kho' },
  },
  {
    name: 'POST /api/tenant/settings',
    method: 'POST',
    path: '/api/tenant/settings?storeId=testshop',
    storeId: 'testshop',
    body: { storeId: 'testshop', shop_name: 'Ten Moi POST' },
  },
  {
    name: 'PUT /api/tenant/settings',
    method: 'PUT',
    path: '/api/tenant/settings?storeId=testshop',
    storeId: 'testshop',
    body: { storeId: 'testshop', shop_name: 'Ten Moi PUT' },
  },
  {
    name: 'POST /api/tenant/b2b-quotes',
    method: 'POST',
    path: '/api/tenant/b2b-quotes?storeId=testshop',
    storeId: 'testshop',
    body: { storeId: 'testshop', productId: 'prod_1', customerName: 'Khach B', customerPhone: '0909999888' },
  },
  {
    name: 'PATCH /api/tenant/b2b-quotes',
    method: 'PATCH',
    path: '/api/tenant/b2b-quotes?storeId=testshop',
    storeId: 'testshop',
    body: { id: 'quote_1', status: 'CONTACTED' },
  },
  {
    name: 'PUT /api/tenant/b2b-quotes',
    method: 'PUT',
    path: '/api/tenant/b2b-quotes?storeId=testshop',
    storeId: 'testshop',
    body: { id: 'quote_1', status: 'QUOTED' },
  },
];

async function sendReq(workerMod, env, cookie, route, extraHeaders) {
  const headers = {
    Cookie: cookie,
    ...extraHeaders,
  };
  let bodyStr;
  if (route.body !== null && route.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyStr = JSON.stringify(route.body);
  }
  const req = new Request(MAIN_ORIGIN + route.path, {
    method: route.method,
    headers,
    body: bodyStr,
  });
  return workerMod.fetch(req, env);
}

async function runSuiteAgainstWorker(workerMod, { collectFailures = false } = {}) {
  const failures = [];
  for (const route of TIGHTENED_ROUTES) {
    // (a) Valid Origin -> must NOT be rejected for origin (should succeed 2xx)
    {
      const fx = createFreshFixture();
      const res = await sendReq(workerMod, fx.env, fx.cookieFor(route.storeId), route, {
        Origin: MAIN_ORIGIN,
        'Sec-Fetch-Site': 'same-origin',
      });
      const text = await res.text();
      let parsed = {};
      try { parsed = JSON.parse(text); } catch {}
      const code = parsed.code || parsed.error || '';
      if (res.status === 403 && ORIGIN_ERROR_CODES.has(code)) {
        const msg = `[${route.name}] valid Origin unexpectedly rejected: ${res.status} ${text}`;
        if (collectFailures) failures.push({ route: route.name, caseId: 'a_valid', msg });
        else assert.fail(msg);
      }
      if (res.status < 200 || res.status >= 300) {
        const msg = `[${route.name}] valid Origin expected 2xx, got ${res.status}: ${text}`;
        if (collectFailures) failures.push({ route: route.name, caseId: 'a_valid', msg });
        else assert.fail(msg);
      }
      fx.db.close();
    }

    // (b)-(g) Invalid/missing/same-site Origin -> MUST return 403 + 0 DB writes
    for (const rc of REJECT_CASES) {
      const fx = createFreshFixture();
      const before = fx.snapshot();
      const res = await sendReq(workerMod, fx.env, fx.cookieFor(route.storeId), route, rc.headers);
      const text = await res.text();
      const after = fx.snapshot();
      const dbUnchanged = before === after;
      if (res.status !== 403 || !dbUnchanged) {
        const msg = `[${route.name}] ${rc.id} (${rc.label}): expected 403 + 0 DB writes, got status=${res.status}, dbUnchanged=${dbUnchanged}, body=${text.slice(0, 160)}`;
        if (collectFailures) {
          failures.push({ route: route.name, caseId: rc.id, status: res.status, dbUnchanged, msg });
        } else {
          assert.fail(msg);
        }
      }
      fx.db.close();
    }
  }
  return failures;
}

// 1. Run full matrix on current worker (must PASS 100%)
await runSuiteAgainstWorker(currentWorker);
console.log(`PASS [1]: All ${TIGHTENED_ROUTES.length} tightened routes x 7 Origin cases (${TIGHTENED_ROUTES.length * 7} checks) passed with 0 DB writes on reject.`);

// 2. Verify public routes and API-key webhooks are NOT broken by the fix
{
  const fx = createFreshFixture();
  // Public B2B quote on main host without Origin (legacy public behavior preserved)
  const pubQuoteRes = await currentWorker.fetch(
    new Request(MAIN_ORIGIN + '/api/public/b2b-quotes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: 'testshop', productId: 'prod_1', customerName: 'Khach Pub', customerPhone: '0901112223' }),
    }),
    fx.env
  );
  assert.equal(pubQuoteRes.status, 201, 'Public POST /api/public/b2b-quotes on main host must remain 201: ' + (await pubQuoteRes.clone().text()));

  // Billing webhook without Origin (API key auth, not session cookie) must NOT return 403 origin error
  const whRes = await currentWorker.fetch(
    new Request(MAIN_ORIGIN + '/api/billing/webhook/sepay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'BSTEST01', transferAmount: 1990000 }),
    }),
    fx.env
  );
  assert.notEqual(whRes.status, 403, 'Webhook without Origin must not be blocked by Origin check');
  assert.equal(whRes.status, 503, 'Unconfigured webhook should still return 503 WEBHOOK_NOT_CONFIGURED');
  fx.db.close();
  console.log('PASS [2]: Public B2B quote and billing webhook remain unaffected.');
}

// 3. Tooth check against baseline 497796b (must FAIL on every one of the 19 tightened routes)
{
  const tmpDir = mkdtempSync(join(tmpdir(), 'bestsell-origin-tooth-'));
  try {
    writeFileSync(join(tmpDir, 'package.json'), '{"type":"module"}\n', 'utf8');
    const files = execFileSync('git', ['ls-tree', '-r', '--name-only', BASELINE_COMMIT, 'worker/'], { encoding: 'utf8' })
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
    for (const rel of files) {
      const dest = join(tmpDir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      const content = execFileSync('git', ['show', `${BASELINE_COMMIT}:${rel}`], { encoding: 'utf8' });
      writeFileSync(dest, content, 'utf8');
    }
    const baselineMod = (await import(pathToFileURL(join(tmpDir, 'worker', 'index.js')).href)).default;
    const baselineFailures = await runSuiteAgainstWorker(baselineMod, { collectFailures: true });
    const failingRoutes = new Set(baselineFailures.map(f => f.route));
    for (const route of TIGHTENED_ROUTES) {
      assert.ok(
        failingRoutes.has(route.name),
        `Tooth check failed: expected baseline ${BASELINE_COMMIT.slice(0, 7)} to FAIL on ${route.name}`
      );
    }
    console.log(
      `PASS [3]: Tooth check on baseline ${BASELINE_COMMIT.slice(0, 7)} confirmed RED on all ${failingRoutes.size}/${TIGHTENED_ROUTES.length} unguarded routes (${baselineFailures.length} rejected-case failures).`
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

console.log('ALL WRITE ORIGIN CHECK TESTS PASSED!');
