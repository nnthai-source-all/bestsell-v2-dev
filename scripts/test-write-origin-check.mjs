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

const EXPECTED_ROUTE_COUNT = 24;
const EXPECTED_POSITIVE_PER_ROUTE = 2;
const EXPECTED_REJECT_PER_ROUTE = 8;
const EXPECTED_TOTAL_CHECKS = 240;
const EXPECTED_TOTAL_REJECT_PAIRS = 192;
const EXPECTED_PREV_REJECT_PAIRS = 152;
const EXPECTED_RECON_REJECT_PAIRS = 24;
const EXPECTED_PUB_QUOTE_REJECT_PAIRS = 16;

const POSITIVE_CASES = [
  { id: 'a1_origin', label: 'Valid Origin + Sec-Fetch-Site: same-origin', headers: { Origin: MAIN_ORIGIN, 'Sec-Fetch-Site': 'same-origin' } },
  { id: 'a2_referer', label: 'No Origin + valid same-origin Referer', headers: { Referer: MAIN_ORIGIN + '/saas-ui/billing.html' } },
];

const REJECT_CASES = [
  { id: 'b_subdomain', label: 'Origin: *.bestsell.vn', headers: { Origin: 'https://rh-alpha.bestsell.vn' }, expectedCode: 'INVALID_ORIGIN' },
  { id: 'c_missing', label: 'Missing Origin & Referer', headers: {}, expectedCode: 'MISSING_ORIGIN' },
  { id: 'd_null', label: 'Origin: null', headers: { Origin: 'null' }, expectedCode: 'INVALID_ORIGIN' },
  { id: 'e_diff_port', label: 'Different port :8443', headers: { Origin: 'https://bestsell.vn:8443' }, expectedCode: 'INVALID_ORIGIN' },
  { id: 'f_evil', label: 'Evil site', headers: { Origin: 'https://evil.example' }, expectedCode: 'INVALID_ORIGIN' },
  { id: 'g_same_site', label: 'Sec-Fetch-Site: same-site', headers: { Origin: MAIN_ORIGIN, 'Sec-Fetch-Site': 'same-site' }, expectedCode: 'INVALID_FETCH_SITE' },
  { id: 'h_cross_site', label: 'Sec-Fetch-Site: cross-site', headers: { Origin: MAIN_ORIGIN, 'Sec-Fetch-Site': 'cross-site' }, expectedCode: 'CROSS_SITE_FORBIDDEN' },
  { id: 'i_bad_referer', label: 'No Origin + subdomain Referer', headers: { Referer: 'https://rh-alpha.bestsell.vn/page' }, expectedCode: 'INVALID_REFERER' },
];

function createFreshFixture(extraEnv = {}) {
  const db = new DatabaseSync(':memory:');
  for (const sql of MIGRATION_SQLS) db.exec(sql);
  const env = { DB: createSqliteD1Adapter(db), ...extraEnv };

  const now = new Date().toISOString();
  const future = new Date(Date.now() + 7 * 86400 * 1000).toISOString();

  const sidTest = 'tok_testshop_owner_0001';
  const sidHto = 'tok_shophongto_owner_0001';
  const sidAdmin = 'tok_platform_admin_0001';
  const hashTest = crypto.createHash('sha256').update(sidTest).digest('hex');
  const hashHto = crypto.createHash('sha256').update(sidHto).digest('hex');
  const hashAdmin = crypto.createHash('sha256').update(sidAdmin).digest('hex');

  // Seed users + memberships + sessions for testshop, shophongto, and platform_admin
  for (const u of [
    { id: 'u_testshop', email: 'owner@testshop.vn', storeId: 'testshop', name: 'Test Shop', role: 'tenant_owner', platformRole: 'user', sidHash: hashTest },
    { id: 'u_shophongto', email: 'owner@shophongto.vn', storeId: 'shophongto', name: 'Shop Hong To', role: 'tenant_owner', platformRole: 'user', sidHash: hashHto },
    { id: 'u_plat_admin', email: 'admin@bestsell.vn', storeId: 'testshop', name: 'Platform Admin', role: 'platform_admin', platformRole: 'platform_admin', sidHash: hashAdmin },
  ]) {
    db.prepare(
      "INSERT INTO users (id, email, alias, password_hash, platform_role, status, email_verified_at, mfa_enabled, mfa_secret, created_at, updated_at) VALUES (?, ?, ?, 'h', ?, 'active', ?, 1, 'JBSWY3DPEHPK3PXP', ?, ?)"
    ).run(u.id, u.email, u.name, u.platformRole, now, now, now);
    if (u.platformRole !== 'platform_admin') {
      db.prepare(
        "INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, created_at) VALUES (?, ?, ?, ?, ?, 'active', ?)"
      ).run('m_' + u.storeId, u.id, u.storeId, u.name, u.role, now);
    }
    db.prepare(
      "INSERT INTO staging_sessions (token, user_id, email, name, role, store_id, store_name, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(u.sidHash, u.id, u.email, u.name, u.role, u.storeId, u.name, now, future);
  }

  // Ensure lazily-created real tables exist with exact production schemas before snapshotting
  db.exec(`
    CREATE TABLE IF NOT EXISTS b2b_quote_requests (
      id TEXT PRIMARY KEY,
      store_id TEXT NOT NULL,
      product_id TEXT,
      product_name TEXT,
      sku TEXT,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_email TEXT,
      organization_name TEXT,
      quantity INTEGER DEFAULT 1,
      need_vat INTEGER DEFAULT 0,
      notes TEXT,
      status TEXT DEFAULT 'NEW',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // Seed billing invoices: inv_test_1 (plan) for report-paid, inv_recon_1 (topup) for reconciliation & webhook
  db.prepare(
    "INSERT INTO billing_invoices (id, tenant_id, user_id, user_email, shop_name, invoice_type, plan_tier, credits_grant, wallet_target, duration_months, amount_vnd, transfer_code, bank_name, bank_account, account_holder, qr_url, status, created_at, updated_at) " +
    "VALUES ('inv_test_1', 'testshop', 'u_testshop', 'owner@testshop.vn', 'Test Shop', 'plan_renewal', 'starter', 0, 'plan', 12, 1990000, 'BSTEST01', 'MB', '0819005040', 'LE KIM PHUONG', 'https://img.vietqr.io/test', 'pending', ?, ?)"
  ).run(now, now);
  db.prepare(
    "INSERT INTO billing_invoices (id, tenant_id, user_id, user_email, shop_name, invoice_type, plan_tier, credits_grant, wallet_target, duration_months, amount_vnd, transfer_code, bank_name, bank_account, account_holder, qr_url, status, created_at, updated_at) " +
    "VALUES ('inv_recon_1', 'testshop', 'u_testshop', 'owner@testshop.vn', 'Test Shop', 'topup', NULL, 100, 'topup', 0, 10000, 'BSRECON01', 'MB', '0819005040', 'LE KIM PHUONG', 'https://img.vietqr.io/recon', 'pending', ?, ?)"
  ).run(now, now);

  // Seed studio draft (differs from backup so restore produces an observable DB mutation) + backup
  const draftBlocks = JSON.stringify([
    { id: 'b1', type: 'hero', name: 'Hero', heading: 'Current Draft', subtitle: 'Sub', cta: 'Mua', bg: '#ffffff', pad: '48px', image: '' },
  ]);
  const backupBlocks = JSON.stringify([
    { id: 'b1', type: 'hero', name: 'Hero', heading: 'Restored Backup', subtitle: 'Sub', cta: 'Mua', bg: '#ffffff', pad: '48px', image: '' },
  ]);
  db.prepare(
    "INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at) VALUES ('testshop', 'home', 'draft', ?, ?)"
  ).run(draftBlocks, now);
  db.prepare(
    "INSERT INTO staging_studio_backups (id, store_id, page_key, trigger_type, label, blocks_json, created_at) VALUES ('bk_test_1', 'testshop', 'home', 'manual_backup', 'Initial', ?, ?)"
  ).run(backupBlocks, now);

  // Seed shophongto with custom product + edited category + settings so auto-seed is skipped
  // and POST /api/tenant/catalog/reset must visibly wipe custom data & restore preset catalog
  db.prepare(
    "INSERT INTO tenant_store_settings (store_id, store_name, updated_at) VALUES ('shophongto', 'Shop Hong To Custom', ?)"
  ).run(now);
  db.prepare(
    "INSERT INTO tenant_categories (id, store_id, name, slug, icon, display_order, is_active, created_at, updated_at) VALUES ('cat-nuoc-hoa', 'shophongto', 'DANH_MUC_DA_CHINH_SUA', 'nuoc-hoa', 'fa-tag', 1, 1, ?, ?)"
  ).run(now, now);
  db.prepare(
    "INSERT INTO tenant_products (id, store_id, category_id, name, slug, price, stock, sku, status, created_at, updated_at) VALUES ('custom_prod_reset_test', 'shophongto', 'cat-nuoc-hoa', 'SP Rieng Truoc Reset', 'sp-rieng', 99000, 2, 'CUSTOM-RST-01', 'active', ?, ?)"
  ).run(now, now);

  // Seed category, product, quote, settings for testshop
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
    cookieFor(actor) {
      if (actor === 'platform_admin') return 'bs_staging_sid=' + sidAdmin;
      if (actor === 'shophongto') return 'bs_staging_sid=' + sidHto;
      return 'bs_staging_sid=' + sidTest;
    },
    totalChanges() {
      return Number(db.prepare('SELECT total_changes() AS n').get().n);
    },
    snapshotAllTables() {
      const schemaObjects = db
        .prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")
        .all();
      const tables = schemaObjects.filter(o => o.type === 'table').map(o => o.name);
      const snap = { __schema__: schemaObjects, __tables__: tables };
      for (const tbl of tables) {
        snap[tbl] = db.prepare(`SELECT * FROM "${tbl}"`).all();
      }
      return JSON.stringify(snap);
    },
  };
}

const TIGHTENED_ROUTES = [
  // --- Platform Reconciliation (P0: worker/index.js: handlePlatformAdminRoutes) ---
  {
    name: 'POST /api/platform/reconciliation/approve',
    group: 'platform_reconciliation',
    method: 'POST',
    path: '/api/platform/reconciliation/approve',
    actor: 'platform_admin',
    body: { invoiceId: 'inv_recon_1', bankRefCode: 'FT20261224001', actualAmountVnd: 10000, note: 'OK approve' },
    assertBusinessChange(db) {
      const inv = db.prepare("SELECT status, bank_ref_code FROM billing_invoices WHERE id='inv_recon_1'").get();
      assert.equal(inv.status, 'approved');
      assert.equal(inv.bank_ref_code, 'FT20261224001');
      const bal = db.prepare("SELECT topup_credits_remaining FROM tenant_credit_balances WHERE tenant_id='testshop'").get();
      assert.equal(Number(bal?.topup_credits_remaining), 100);
      const audit = db.prepare("SELECT COUNT(*) AS n FROM auth_audit_logs WHERE event_type='BILLING_INVOICE_APPROVED'").get();
      assert.equal(Number(audit.n), 1);
      const mail = db.prepare("SELECT COUNT(*) AS n FROM auth_email_outbox WHERE to_email='owner@testshop.vn'").get();
      assert.equal(Number(mail.n), 1);
    },
  },
  {
    name: 'POST /api/platform/reconciliation/manual-match',
    group: 'platform_reconciliation',
    method: 'POST',
    path: '/api/platform/reconciliation/manual-match',
    actor: 'platform_admin',
    body: { tenantId: 'testshop', transferCode: 'CK BSRECON01 MB', bankRefCode: 'FT20261224002', actualAmountVnd: 10000, note: 'OK match' },
    assertBusinessChange(db) {
      const inv = db.prepare("SELECT status, bank_ref_code FROM billing_invoices WHERE id='inv_recon_1'").get();
      assert.equal(inv.status, 'approved');
      assert.equal(inv.bank_ref_code, 'FT20261224002');
      const bal = db.prepare("SELECT topup_credits_remaining FROM tenant_credit_balances WHERE tenant_id='testshop'").get();
      assert.equal(Number(bal?.topup_credits_remaining), 100);
    },
  },
  {
    name: 'POST /api/platform/reconciliation/flag-review',
    group: 'platform_reconciliation',
    method: 'POST',
    path: '/api/platform/reconciliation/flag-review',
    actor: 'platform_admin',
    body: { invoiceId: 'inv_recon_1', reason: 'Lech so tien can kiem tra' },
    assertBusinessChange(db) {
      const inv = db.prepare("SELECT status, admin_note FROM billing_invoices WHERE id='inv_recon_1'").get();
      assert.equal(inv.status, 'manual_review');
      assert.equal(inv.admin_note, 'Lech so tien can kiem tra');
    },
  },

  // --- Billing (worker/index.js: handleBillingRoutes) ---
  {
    name: 'POST /api/billing/invoices/create',
    group: 'billing',
    method: 'POST',
    path: '/api/billing/invoices/create',
    actor: 'testshop',
    body: { sku: 'topup-100' },
    assertBusinessChange(db, parsed) {
      assert.ok(parsed?.invoice?.id, 'Expected created invoice id');
      const cnt = db.prepare("SELECT COUNT(*) AS n FROM billing_invoices WHERE tenant_id='testshop'").get();
      assert.equal(Number(cnt.n), 3);
    },
  },
  {
    name: 'POST /api/billing/invoices/:id/report-paid',
    group: 'billing',
    method: 'POST',
    path: '/api/billing/invoices/inv_test_1/report-paid',
    actor: 'testshop',
    body: null,
    assertBusinessChange(db) {
      const inv = db.prepare("SELECT status, customer_reported_at FROM billing_invoices WHERE id='inv_test_1'").get();
      assert.equal(inv.status, 'customer_reported');
      assert.ok(inv.customer_reported_at);
    },
  },

  // --- Studio Backups (worker/index.js: handleStudioApi) ---
  {
    name: 'POST /api/studio/backups/:page',
    group: 'studio',
    method: 'POST',
    path: '/api/studio/backups/home',
    actor: 'testshop',
    body: { label: 'Manual snapshot' },
    assertBusinessChange(db) {
      const cnt = db.prepare("SELECT COUNT(*) AS n FROM staging_studio_backups WHERE store_id='testshop' AND page_key='home'").get();
      assert.equal(Number(cnt.n), 2);
    },
  },
  {
    name: 'POST /api/studio/backups/:page/restore',
    group: 'studio',
    method: 'POST',
    path: '/api/studio/backups/home/restore',
    actor: 'testshop',
    body: { backupId: 'bk_test_1' },
    assertBusinessChange(db) {
      const row = db.prepare("SELECT blocks_json FROM staging_studio_pages WHERE store_id='testshop' AND page_key='home' AND revision_kind='draft'").get();
      assert.match(row.blocks_json, /Restored Backup/);
    },
  },

  // --- Commerce Catalog (worker/shared/commerce-catalog.js: handleCommerceCatalogApi) ---
  {
    name: 'POST /api/tenant/catalog/reset',
    group: 'commerce',
    method: 'POST',
    path: '/api/tenant/catalog/reset',
    actor: 'shophongto',
    body: { storeId: 'shophongto' },
    assertBusinessChange(db) {
      const customProd = db.prepare("SELECT id FROM tenant_products WHERE store_id='shophongto' AND id='custom_prod_reset_test'").get();
      assert.equal(customProd, undefined, 'Expected custom product to be wiped by reset');
      const restoredCat = db.prepare("SELECT name FROM tenant_categories WHERE store_id='shophongto' AND id='cat-nuoc-hoa'").get();
      assert.equal(restoredCat?.name, 'Nước hoa cao cấp', 'Expected edited category to be restored to preset name');
      const presetProd = db.prepare("SELECT id FROM tenant_products WHERE store_id='shophongto' AND id='PRD-HT-01'").get();
      assert.equal(presetProd?.id, 'PRD-HT-01', 'Expected preset product PRD-HT-01 to be restored');
    },
  },
  {
    name: 'POST /api/tenant/categories',
    group: 'commerce',
    method: 'POST',
    path: '/api/tenant/categories?storeId=testshop',
    actor: 'testshop',
    body: { storeId: 'testshop', id: 'cat_new', name: 'Danh muc moi' },
    assertBusinessChange(db) {
      const row = db.prepare("SELECT name FROM tenant_categories WHERE store_id='testshop' AND id='cat_new'").get();
      assert.equal(row?.name, 'Danh muc moi');
    },
  },
  {
    name: 'PUT /api/tenant/categories/:id',
    group: 'commerce',
    method: 'PUT',
    path: '/api/tenant/categories/cat_1?storeId=testshop',
    actor: 'testshop',
    body: { storeId: 'testshop', name: 'Danh muc sua' },
    assertBusinessChange(db) {
      const row = db.prepare("SELECT name FROM tenant_categories WHERE store_id='testshop' AND id='cat_1'").get();
      assert.equal(row?.name, 'Danh muc sua');
    },
  },
  {
    name: 'DELETE /api/tenant/categories?id=...',
    group: 'commerce',
    method: 'DELETE',
    path: '/api/tenant/categories?id=cat_1&storeId=testshop',
    actor: 'testshop',
    body: null,
    assertBusinessChange(db) {
      const row = db.prepare("SELECT id FROM tenant_categories WHERE store_id='testshop' AND id='cat_1'").get();
      assert.equal(row, undefined);
    },
  },
  {
    name: 'DELETE /api/tenant/categories/:id',
    group: 'commerce',
    method: 'DELETE',
    path: '/api/tenant/categories/cat_1?storeId=testshop',
    actor: 'testshop',
    body: null,
    assertBusinessChange(db) {
      const row = db.prepare("SELECT id FROM tenant_categories WHERE store_id='testshop' AND id='cat_1'").get();
      assert.equal(row, undefined);
    },
  },
  {
    name: 'POST /api/tenant/products',
    group: 'commerce',
    method: 'POST',
    path: '/api/tenant/products?storeId=testshop',
    actor: 'testshop',
    body: { storeId: 'testshop', name: 'SP Moi', price: 250000, stock: 10, sku: 'SKU-NEW', category_id: 'cat_1' },
    assertBusinessChange(db) {
      const row = db.prepare("SELECT name, stock FROM tenant_products WHERE store_id='testshop' AND sku='SKU-NEW'").get();
      assert.equal(row?.name, 'SP Moi');
      assert.equal(Number(row?.stock), 10);
    },
  },
  {
    name: 'PUT /api/tenant/products/:id',
    group: 'commerce',
    method: 'PUT',
    path: '/api/tenant/products/prod_1?storeId=testshop',
    actor: 'testshop',
    body: { storeId: 'testshop', name: 'SP Sua', price: 150000, stock: 8 },
    assertBusinessChange(db) {
      const row = db.prepare("SELECT name, price, stock FROM tenant_products WHERE store_id='testshop' AND id='prod_1'").get();
      assert.equal(row?.name, 'SP Sua');
      assert.equal(Number(row?.price), 150000);
      assert.equal(Number(row?.stock), 8);
    },
  },
  {
    name: 'DELETE /api/tenant/products?id=...',
    group: 'commerce',
    method: 'DELETE',
    path: '/api/tenant/products?id=prod_1&storeId=testshop',
    actor: 'testshop',
    body: null,
    assertBusinessChange(db) {
      const row = db.prepare("SELECT id FROM tenant_products WHERE store_id='testshop' AND id='prod_1'").get();
      assert.equal(row, undefined);
    },
  },
  {
    name: 'DELETE /api/tenant/products/:id',
    group: 'commerce',
    method: 'DELETE',
    path: '/api/tenant/products/prod_1?storeId=testshop',
    actor: 'testshop',
    body: null,
    assertBusinessChange(db) {
      const row = db.prepare("SELECT id FROM tenant_products WHERE store_id='testshop' AND id='prod_1'").get();
      assert.equal(row, undefined);
    },
  },
  {
    name: 'POST /api/tenant/inventory/inflow',
    group: 'commerce',
    method: 'POST',
    path: '/api/tenant/inventory/inflow?storeId=testshop',
    actor: 'testshop',
    body: { storeId: 'testshop', productId: 'prod_1', sku: 'SKU-001', qty: 3, quantity: 3, idempotency_key: 'inflow_test_001', reason: 'Nhap kho' },
    assertBusinessChange(db) {
      const prod = db.prepare("SELECT stock FROM tenant_products WHERE store_id='testshop' AND id='prod_1'").get();
      assert.equal(Number(prod?.stock), 8);
      const led = db.prepare("SELECT qty_change, running_stock, sku FROM inventory_ledgers WHERE store_id='testshop' AND idempotency_key='inflow_test_001'").get();
      assert.equal(Number(led?.qty_change), 3);
      assert.equal(Number(led?.running_stock), 8);
      assert.equal(led?.sku, 'SKU-001');
    },
  },
  {
    name: 'POST /api/tenant/settings',
    group: 'commerce',
    method: 'POST',
    path: '/api/tenant/settings?storeId=testshop',
    actor: 'testshop',
    body: { storeId: 'testshop', store_name: 'Ten Moi POST' },
    assertBusinessChange(db) {
      const row = db.prepare("SELECT store_name FROM tenant_store_settings WHERE store_id='testshop'").get();
      assert.equal(row?.store_name, 'Ten Moi POST');
    },
  },
  {
    name: 'PUT /api/tenant/settings',
    group: 'commerce',
    method: 'PUT',
    path: '/api/tenant/settings?storeId=testshop',
    actor: 'testshop',
    body: { storeId: 'testshop', store_name: 'Ten Moi PUT' },
    assertBusinessChange(db) {
      const row = db.prepare("SELECT store_name FROM tenant_store_settings WHERE store_id='testshop'").get();
      assert.equal(row?.store_name, 'Ten Moi PUT');
    },
  },
  {
    name: 'POST /api/tenant/b2b-quotes',
    group: 'commerce',
    method: 'POST',
    path: '/api/tenant/b2b-quotes?storeId=testshop',
    actor: 'testshop',
    body: { storeId: 'testshop', productId: 'prod_1', customerName: 'Khach B', customerPhone: '0909999888' },
    assertBusinessChange(db) {
      const cnt = db.prepare("SELECT COUNT(*) AS n FROM b2b_quote_requests WHERE store_id='testshop'").get();
      assert.equal(Number(cnt.n), 2);
    },
  },
  {
    name: 'PATCH /api/tenant/b2b-quotes',
    group: 'commerce',
    method: 'PATCH',
    path: '/api/tenant/b2b-quotes?storeId=testshop',
    actor: 'testshop',
    body: { id: 'quote_1', status: 'CONTACTED' },
    assertBusinessChange(db) {
      const row = db.prepare("SELECT status FROM b2b_quote_requests WHERE id='quote_1'").get();
      assert.equal(row?.status, 'CONTACTED');
    },
  },
  {
    name: 'PUT /api/tenant/b2b-quotes',
    group: 'commerce',
    method: 'PUT',
    path: '/api/tenant/b2b-quotes?storeId=testshop',
    actor: 'testshop',
    body: { id: 'quote_1', status: 'QUOTED' },
    assertBusinessChange(db) {
      const row = db.prepare("SELECT status FROM b2b_quote_requests WHERE id='quote_1'").get();
      assert.equal(row?.status, 'QUOTED');
    },
  },
  // --- Public b2b-quotes PATCH/PUT on main host (session-authenticated via catalogAccess) ---
  {
    name: 'PATCH /api/public/b2b-quotes',
    group: 'public_b2b_quotes_write',
    method: 'PATCH',
    path: '/api/public/b2b-quotes?storeId=testshop',
    actor: 'testshop',
    body: { id: 'quote_1', status: 'CONTACTED' },
    assertBusinessChange(db) {
      const row = db.prepare("SELECT status FROM b2b_quote_requests WHERE id='quote_1'").get();
      assert.equal(row?.status, 'CONTACTED');
    },
  },
  {
    name: 'PUT /api/public/b2b-quotes',
    group: 'public_b2b_quotes_write',
    method: 'PUT',
    path: '/api/public/b2b-quotes?storeId=testshop',
    actor: 'testshop',
    body: { id: 'quote_1', status: 'QUOTED' },
    assertBusinessChange(db) {
      const row = db.prepare("SELECT status FROM b2b_quote_requests WHERE id='quote_1'").get();
      assert.equal(row?.status, 'QUOTED');
    },
  },
];

// Fixed matrix cardinality & uniqueness assertions (not dynamically self-derived)
assert.equal(TIGHTENED_ROUTES.length, EXPECTED_ROUTE_COUNT, `Expected exactly ${EXPECTED_ROUTE_COUNT} tightened routes`);
assert.equal(new Set(TIGHTENED_ROUTES.map(r => r.name)).size, EXPECTED_ROUTE_COUNT, 'Route names must be unique');
assert.equal(POSITIVE_CASES.length, EXPECTED_POSITIVE_PER_ROUTE, `Expected exactly ${EXPECTED_POSITIVE_PER_ROUTE} positive cases`);
assert.equal(new Set(POSITIVE_CASES.map(c => c.id)).size, EXPECTED_POSITIVE_PER_ROUTE, 'Positive case IDs must be unique');
assert.equal(REJECT_CASES.length, EXPECTED_REJECT_PER_ROUTE, `Expected exactly ${EXPECTED_REJECT_PER_ROUTE} reject cases`);
assert.equal(new Set(REJECT_CASES.map(c => c.id)).size, EXPECTED_REJECT_PER_ROUTE, 'Reject case IDs must be unique');

async function sendReq(workerMod, env, cookie, route, extraHeaders) {
  const headers = { Cookie: cookie, ...extraHeaders };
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

async function runSuiteAgainstWorker(workerMod, { baselineMode = false } = {}) {
  const positiveFailures = [];
  const baselineWriteConfirmed = [];
  const baselineUnexpected = [];

  for (const route of TIGHTENED_ROUTES) {
    // Positive cases: (a1) valid Origin + same-origin, (a2) no Origin + valid same-origin Referer
    for (const pc of POSITIVE_CASES) {
      const fx = createFreshFixture();
      const res = await sendReq(workerMod, fx.env, fx.cookieFor(route.actor), route, pc.headers);
      const text = await res.text();
      let parsed = {};
      try { parsed = JSON.parse(text); } catch {}
      let errMsg = null;
      if (res.status < 200 || res.status >= 300) {
        errMsg = `[${route.name}] ${pc.id} expected 2xx, got ${res.status}: ${text.slice(0, 160)}`;
      } else {
        try {
          route.assertBusinessChange(fx.db, parsed);
        } catch (err) {
          errMsg = `[${route.name}] ${pc.id} business-change assertion failed: ${err.message}`;
        }
      }
      if (errMsg) {
        if (baselineMode) positiveFailures.push({ route: route.name, caseId: pc.id, msg: errMsg });
        else assert.fail(errMsg);
      }
      fx.db.close();
    }

    // Negative cases:
    // - On current worker: MUST return 403 + exact error code + 0 total_changes() + identical sqlite_master schema & rows
    // - On baseline 497796b (baselineMode=true): MUST return 2xx AND pass route.assertBusinessChange() (proving real DB write)
    for (const rc of REJECT_CASES) {
      const fx = createFreshFixture();
      const beforeSnap = fx.snapshotAllTables();
      const beforeChanges = fx.totalChanges();
      const res = await sendReq(workerMod, fx.env, fx.cookieFor(route.actor), route, rc.headers);
      const text = await res.text();
      let parsed = {};
      try { parsed = JSON.parse(text); } catch {}
      const afterSnap = fx.snapshotAllTables();
      const afterChanges = fx.totalChanges();
      const deltaChanges = afterChanges - beforeChanges;
      const snapSame = beforeSnap === afterSnap;
      const actualCode = parsed.code || parsed.error || '';

      if (!baselineMode) {
        const ok = res.status === 403 && actualCode === rc.expectedCode && deltaChanges === 0 && snapSame;
        if (!ok) {
          assert.fail(
            `[${route.name}] ${rc.id}: expected 403/${rc.expectedCode} + 0 DML/DDL, got status=${res.status}, code=${actualCode}, deltaChanges=${deltaChanges}, snapSame=${snapSame}`
          );
        }
      } else {
        // Strict tooth check: only count as red-for-right-reason if baseline actually returned 2xx AND performed the business write
        if (res.status >= 200 && res.status < 300 && deltaChanges > 0) {
          try {
            route.assertBusinessChange(fx.db, parsed);
            baselineWriteConfirmed.push({ route: route.name, group: route.group, caseId: rc.id, status: res.status, deltaChanges });
          } catch (err) {
            baselineUnexpected.push({
              route: route.name,
              caseId: rc.id,
              msg: `[${route.name}] ${rc.id}: baseline returned ${res.status} but business-change failed: ${err.message}`,
            });
          }
        } else {
          baselineUnexpected.push({
            route: route.name,
            caseId: rc.id,
            msg: `[${route.name}] ${rc.id}: baseline did not execute write (status=${res.status}, code=${actualCode}, deltaChanges=${deltaChanges})`,
          });
        }
      }
      fx.db.close();
    }
  }
  return { positiveFailures, baselineWriteConfirmed, baselineUnexpected };
}

// 1. Full matrix on current worker (24 routes x (2 positive + 8 reject) = 240 checks)
await runSuiteAgainstWorker(currentWorker);
assert.equal(TIGHTENED_ROUTES.length * (POSITIVE_CASES.length + REJECT_CASES.length), EXPECTED_TOTAL_CHECKS);
console.log(
  `PASS [1]: All ${EXPECTED_ROUTE_COUNT} tightened routes x (${EXPECTED_POSITIVE_PER_ROUTE} positive + ${EXPECTED_REJECT_PER_ROUTE} reject) = ${EXPECTED_TOTAL_CHECKS} checks passed (exact error codes, verified business writes, 0 total_changes() & full sqlite_master schema+rows snapshot unchanged on reject).`
);

// 2. Public B2B quote & Webhook (both unconfigured 503 WEBHOOK_NOT_CONFIGURED and configured 200 without Origin)
{
  const fx = createFreshFixture();
  const pubQuoteRes = await currentWorker.fetch(
    new Request(MAIN_ORIGIN + '/api/public/b2b-quotes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: 'testshop', productId: 'prod_1', customerName: 'Khach Pub', customerPhone: '0901112223' }),
    }),
    fx.env
  );
  assert.equal(pubQuoteRes.status, 201, 'Public POST /api/public/b2b-quotes on main host must remain 201');

  // Unconfigured webhook without Origin -> 503 WEBHOOK_NOT_CONFIGURED
  const whUnconfRes = await currentWorker.fetch(
    new Request(MAIN_ORIGIN + '/api/billing/webhook/sepay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'BSRECON01', transferAmount: 10000, referenceCode: 'FTWH001' }),
    }),
    fx.env
  );
  const whUnconfJson = await whUnconfRes.json();
  assert.equal(whUnconfRes.status, 503);
  assert.equal(whUnconfJson.code, 'WEBHOOK_NOT_CONFIGURED');
  fx.db.close();

  // Configured webhook WITHOUT Origin or Referer -> 200 and reconciles invoice + credits
  const fxWh = createFreshFixture({ BANK_WEBHOOK_API_KEY: 'wh_secret_test_key_2026' });
  const whOkRes = await currentWorker.fetch(
    new Request(MAIN_ORIGIN + '/api/billing/webhook/sepay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Apikey wh_secret_test_key_2026' },
      body: JSON.stringify({ transferType: 'in', content: 'CK BSRECON01 MB', transferAmount: 10000, referenceCode: 'FTWH2026001' }),
    }),
    fxWh.env
  );
  const whOkJson = await whOkRes.json();
  assert.equal(whOkRes.status, 200, 'Configured webhook without Origin must return 200: ' + JSON.stringify(whOkJson));
  assert.equal(whOkJson.success, true);
  assert.equal(whOkJson.results?.[0]?.status, 200);
  const invAfter = fxWh.db.prepare("SELECT status, bank_ref_code FROM billing_invoices WHERE id='inv_recon_1'").get();
  assert.equal(invAfter.status, 'approved');
  assert.equal(invAfter.bank_ref_code, 'FTWH2026001');
  const balAfter = fxWh.db.prepare("SELECT topup_credits_remaining FROM tenant_credit_balances WHERE tenant_id='testshop'").get();
  assert.equal(Number(balAfter?.topup_credits_remaining), 100);
  fxWh.db.close();
  console.log('PASS [2]: Public B2B quote (201), unconfigured webhook (503 WEBHOOK_NOT_CONFIGURED), and configured webhook without Origin (200 + reconciled) verified.');
}

// 3. Known GET-with-write exception idempotency: repeated GET /api/billing/overview and /status must NOT double-grant monthly credits
{
  const fx = createFreshFixture();
  // Activate annual starter plan via real reconciliation API on inv_test_1
  const approveRes = await currentWorker.fetch(
    new Request(MAIN_ORIGIN + '/api/platform/reconciliation/approve', {
      method: 'POST',
      headers: {
        Cookie: fx.cookieFor('platform_admin'),
        Origin: MAIN_ORIGIN,
        'Sec-Fetch-Site': 'same-origin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ invoiceId: 'inv_test_1', bankRefCode: 'FTANNUAL2026', actualAmountVnd: 1990000, note: 'Annual starter' }),
    }),
    fx.env
  );
  assert.equal(approveRes.status, 200, 'Expected annual starter approve 200: ' + (await approveRes.clone().text()));

  const cookie = fx.cookieFor('testshop');
  // Check exact allowance granted immediately after approval (starter = 100/month)
  const balInit = fx.db.prepare("SELECT plan_credits_remaining, plan_credits_allowance, plan_reset_date FROM tenant_credit_balances WHERE tenant_id='testshop'").get();
  assert.equal(Number(balInit?.plan_credits_allowance), 100, 'Expected starter monthly allowance = 100 immediately after approve');
  assert.equal(Number(balInit?.plan_credits_remaining), 100, 'Expected starter initial remaining = 100 immediately after approve');
  assert.ok(balInit?.plan_reset_date, 'Expected plan_reset_date to be recorded');

  // Simulate partial consumption (100 -> 65) and verify repeated GET overview & status do NOT re-grant or reset balance
  fx.db.prepare("UPDATE tenant_credit_balances SET plan_credits_remaining = 65 WHERE tenant_id='testshop'").run();
  const expectedAfterConsume = 65;

  for (let i = 0; i < 3; i++) {
    const ovRes = await currentWorker.fetch(new Request(MAIN_ORIGIN + '/api/billing/overview', { method: 'GET', headers: { Cookie: cookie } }), fx.env);
    assert.equal(ovRes.status, 200);
    const ovJson = await ovRes.json();
    assert.equal(Number(ovJson.credits?.planRemaining), expectedAfterConsume, `Overview repeat #${i + 1} must preserve consumed balance 65`);

    const stRes = await currentWorker.fetch(new Request(MAIN_ORIGIN + '/api/billing/invoices/inv_test_1/status', { method: 'GET', headers: { Cookie: cookie } }), fx.env);
    assert.equal(stRes.status, 200);
    const stJson = await stRes.json();
    const stPlan = Number(stJson.credits?.planCreditsRemaining ?? stJson.credits?.planRemaining ?? stJson.credits?.plan_credits_remaining);
    assert.equal(stPlan, expectedAfterConsume, `Invoice status repeat #${i + 1} must preserve consumed balance 65`);
    const dbBal = fx.db.prepare("SELECT plan_credits_remaining FROM tenant_credit_balances WHERE tenant_id='testshop'").get();
    assert.equal(Number(dbBal?.plan_credits_remaining), expectedAfterConsume, `DB plan_credits_remaining repeat #${i + 1} must stay 65`);
  }
  fx.db.close();
  console.log('PASS [3]: Repeated GET /api/billing/overview & /status idempotency verified (initial allowance=100, after consuming 35 stayed 65 across 3+3 GETs).');
}

// 4. Tooth check against baseline 497796b:
//    MUST have 0 positive failures, 0 unexpected outcomes, AND EXACTLY 192/192 distinct (route, rejectCase) pairs
//    returning 2xx AND performing the verified business DB write!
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
    const { positiveFailures, baselineWriteConfirmed, baselineUnexpected } = await runSuiteAgainstWorker(baselineMod, { baselineMode: true });

    assert.equal(
      positiveFailures.length,
      0,
      `Tooth check failed: expected 0 positive failures on baseline ${BASELINE_COMMIT.slice(0, 7)}, got ${positiveFailures.length}: ${positiveFailures.map(f => f.msg).join(' | ')}`
    );
    assert.equal(
      baselineUnexpected.length,
      0,
      `Tooth check failed: ${baselineUnexpected.length} reject cases on baseline ${BASELINE_COMMIT.slice(0, 7)} did not execute real 2xx write: ${baselineUnexpected.slice(0, 5).map(f => f.msg).join(' | ')}`
    );

    const confirmedPairs = new Set(baselineWriteConfirmed.map(f => `${f.route}::${f.caseId}`));
    assert.equal(
      confirmedPairs.size,
      EXPECTED_TOTAL_REJECT_PAIRS,
      `Tooth check failed: expected exactly ${EXPECTED_TOTAL_REJECT_PAIRS} distinct baseline 2xx-write pairs, got ${confirmedPairs.size}`
    );

    const prevCount = baselineWriteConfirmed.filter(f => f.group !== 'platform_reconciliation' && f.group !== 'public_b2b_quotes_write').length;
    const reconCount = baselineWriteConfirmed.filter(f => f.group === 'platform_reconciliation').length;
    const pubQuoteCount = baselineWriteConfirmed.filter(f => f.group === 'public_b2b_quotes_write').length;
    assert.equal(prevCount, EXPECTED_PREV_REJECT_PAIRS);
    assert.equal(reconCount, EXPECTED_RECON_REJECT_PAIRS);
    assert.equal(pubQuoteCount, EXPECTED_PUB_QUOTE_REJECT_PAIRS);

    console.log(
      `PASS [4]: Tooth check on baseline ${BASELINE_COMMIT.slice(0, 7)} STRICTLY verified: 0 positive failures, exact ${confirmedPairs.size}/${EXPECTED_TOTAL_REJECT_PAIRS} reject pairs returned 2xx + verified DB write (19x8=${prevCount} previous + 3x8=${reconCount} reconciliation + 2x8=${pubQuoteCount} public b2b-quotes PATCH/PUT).`
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

console.log('ALL WRITE ORIGIN CHECK TESTS PASSED!');
