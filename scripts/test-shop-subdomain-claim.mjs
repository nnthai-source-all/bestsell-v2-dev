import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createSqliteD1Adapter } from './lib/sqlite-adapter.mjs';
import worker from '../worker/index.js';
import { SHOP_PAGE_STORE_ID_RE } from '../worker/shared/host-routing.js';
import { releaseSwitches } from '../worker/shared/release-switches.js';

const root = process.cwd();
const drizzleDir = join(root, 'drizzle');
const journal = JSON.parse(readFileSync(join(drizzleDir, 'meta/_journal.json'), 'utf8'));

function createFreshDb({ skipBillingInvoices = false } = {}) {
  const raw = new DatabaseSync(':memory:');
  for (const { tag } of journal.entries) {
    raw.exec(readFileSync(join(drizzleDir, `${tag}.sql`), 'utf8'));
  }
  if (skipBillingInvoices) {
    raw.exec('DROP TABLE IF EXISTS billing_invoices');
  }
  return { raw, d1: createSqliteD1Adapter(raw) };
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const mockAssets = {
  async fetch(req) {
    const u = new URL(req.url);
    const rel = u.pathname.replace(/^\/+/, '');
    const full = join(root, rel);
    if (!full.startsWith(join(root, 'saas-ui')) || !existsSync(full)) {
      return new Response('Not Found', { status: 404 });
    }
    return new Response(readFileSync(full), {
      status: 200,
      headers: { 'Content-Type': MIME[extname(full).toLowerCase()] || 'application/octet-stream' },
    });
  },
};

function sha256Hex(str) {
  return createHash('sha256').update(str).digest('hex');
}

function seedUserSession(raw, {
  userId = randomUUID(),
  email = `${userId}@example.com`,
  storeId,
  storeName = storeId,
  role = 'tenant_owner',
  userStatus = 'active',
  memberStatus = 'active',
  platformRole = 'user',
  expiresAt = '2099-01-01T00:00:00.000Z',
}) {
  const now = new Date().toISOString();
  const rawToken = `tok_${randomUUID().replace(/-/g, '')}`;
  const tokenHash = sha256Hex(rawToken);

  raw.prepare(
    `INSERT OR IGNORE INTO users (id, email, alias, password_hash, platform_role, status, created_at, updated_at)
     VALUES (?, ?, ?, 'hash', ?, ?, ?, ?)`
  ).run(userId, email, email.split('@')[0], platformRole, userStatus, now, now);

  if (storeId) {
    raw.prepare(
      `INSERT OR REPLACE INTO store_memberships (id, user_id, store_id, store_name, role, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(randomUUID(), userId, storeId, storeName, role, memberStatus, now);
  }

  raw.prepare(
    `INSERT INTO staging_sessions (token, user_id, email, name, role, store_id, store_name, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(tokenHash, userId, email, email.split('@')[0], role, storeId, storeName, now, expiresAt);

  return { userId, email, rawToken, tokenHash, cookie: `bs_staging_sid=${rawToken}` };
}

function countRows(raw, table) {
  return Number(raw.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c);
}

async function callShopSubdomain(env, method, {
  cookie,
  host = 'bestsell.vn',
  origin = `https://${host}`,
  query = '',
  body,
  omitOrigin = false,
} = {}) {
  const headers = { Host: host };
  if (cookie) headers.Cookie = cookie;
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    if (!omitOrigin && origin) headers.Origin = origin;
  } else if (origin && !omitOrigin) {
    // GET tests can explicitly omit origin
  }
  const req = new Request(`https://${host}/api/tenant/shop-subdomain${query}`, {
    method,
    headers,
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
  const res = await worker.fetch(req, env);
  const json = await res.json().catch(() => null);
  return { res, status: res.status, json };
}

// =========================================================================
// 0. Default release switches: SUBDOMAIN_CLAIMS_OPEN = true, RE_SUBDOMAIN_CHANGES_OPEN = false
// =========================================================================
const INITIAL_SUBDOMAIN_CLAIMS_OPEN = releaseSwitches.SUBDOMAIN_CLAIMS_OPEN;
assert.equal(releaseSwitches.SUBDOMAIN_CLAIMS_OPEN, true, 'SUBDOMAIN_CLAIMS_OPEN must default to true');
assert.equal(releaseSwitches.RE_SUBDOMAIN_CHANGES_OPEN, false, 'RE_SUBDOMAIN_CHANGES_OPEN must remain false');

// =========================================================================
// 1. Adapter transactionSync tests (93 §9.13 + 96 C2)
// =========================================================================
{
  const { raw, d1 } = createFreshDb();
  const now = new Date().toISOString();

  // 1a. Commit persists
  const r = d1.transactionSync((tx) => {
    const res = tx.prepare(
      "INSERT INTO reserved_subdomains (label, category, note, updated_by, updated_at) VALUES (?, 'reserved', ?, 'test', ?)"
    ).bind('txcommit', 'ok', now).run();
    assert.equal(res.changes, 1);
    return 'committed';
  });
  assert.equal(r, 'committed');
  assert.ok(raw.prepare("SELECT 1 FROM reserved_subdomains WHERE label='txcommit'").get());

  // 1b. Rollback on throw + no open transaction + batch works afterwards
  assert.throws(() => {
    d1.transactionSync((tx) => {
      tx.prepare("INSERT INTO reserved_subdomains (label, category, note, updated_by, updated_at) VALUES (?, 'reserved', ?, 'test', ?)")
        .bind('txrollback', 'no', now).run();
      throw new Error('BOOM');
    });
  }, /BOOM/);
  assert.equal(raw.prepare("SELECT 1 FROM reserved_subdomains WHERE label='txrollback'").get(), undefined);
  assert.equal(raw.isTransaction, false, 'No open transaction after rollback');
  const batchRes = await d1.batch([
    d1.prepare("INSERT INTO reserved_subdomains (label, category, note, updated_by, updated_at) VALUES (?, 'reserved', ?, 'test', ?)")
      .bind('afterbatch', 'ok', now),
  ]);
  assert.equal(batchRes[0].changes, 1);

  // 1c. Promise return inside transactionSync throws & rolls back
  assert.throws(() => {
    d1.transactionSync((tx) => {
      tx.prepare("INSERT INTO reserved_subdomains (label, category, note, updated_by, updated_at) VALUES (?, 'reserved', ?, 'test', ?)")
        .bind('txpromise', 'no', now).run();
      return Promise.resolve('bad');
    });
  }, /Promise/i);
  assert.equal(raw.prepare("SELECT 1 FROM reserved_subdomains WHERE label='txpromise'").get(), undefined);
  assert.equal(raw.isTransaction, false);

  // 1d. Nested batch() inside transactionSync throws & rolls back
  assert.throws(() => {
    d1.transactionSync((tx) => {
      tx.prepare("INSERT INTO reserved_subdomains (label, category, note, updated_by, updated_at) VALUES (?, 'reserved', ?, 'test', ?)")
        .bind('txnest', 'no', now).run();
      return d1.batch([]);
    });
  }, /nested|transaction/i);
  assert.equal(raw.prepare("SELECT 1 FROM reserved_subdomains WHERE label='txnest'").get(), undefined);
  assert.equal(raw.isTransaction, false);

  // 1e. C2: tx handle invalidated after commit AND after rollback
  let leakedTxCommit = null;
  d1.transactionSync((tx) => { leakedTxCommit = tx; });
  assert.throws(() => leakedTxCommit.prepare('SELECT 1').first(), /closed|expired|active|outside/i);

  let leakedTxRollback = null;
  assert.throws(() => {
    d1.transactionSync((tx) => { leakedTxRollback = tx; throw new Error('FAIL_TX'); });
  }, /FAIL_TX/);
  assert.throws(() => leakedTxRollback.prepare('SELECT 1').first(), /closed|expired|active|outside/i);
}

// =========================================================================
// 2. P1.2 Regex parity with saas-ui/js/shop-page.js + unsupported store_id + CHECK_F
// =========================================================================
{
  const shopPageJs = readFileSync(join(root, 'saas-ui/js/shop-page.js'), 'utf8');
  assert.ok(
    shopPageJs.includes(`/${SHOP_PAGE_STORE_ID_RE.source}/`),
    `SHOP_PAGE_STORE_ID_RE (${SHOP_PAGE_STORE_ID_RE}) must match saas-ui/js/shop-page.js verbatim`
  );

  const { raw, d1 } = createFreshDb();
  const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = true;

  const badStore = 'shop_with_underscore';
  const sess = seedUserSession(raw, { storeId: badStore, email: 'badstore@example.com' });
  const beforeDom = countRows(raw, 'site_domains');
  const beforeAud = countRows(raw, 'auth_audit_logs');

  const g = await callShopSubdomain(env, 'GET', { cookie: sess.cookie });
  assert.equal(g.status, 200);
  assert.equal(g.json.unsupported, true);
  assert.equal(g.json.suggestion, null);

  const p = await callShopSubdomain(env, 'POST', {
    cookie: sess.cookie,
    body: { label: 'validlabel', storeId: badStore },
  });
  assert.equal(p.status, 409);
  assert.equal(p.json.code, 'STORE_ID_UNSUPPORTED');
  assert.equal(countRows(raw, 'site_domains'), beforeDom);
  assert.equal(countRows(raw, 'auth_audit_logs'), beforeAud);

  // CHECK_F in preflight-register-guard.mjs
  const tmpDir = mkdtempSync(join(tmpdir(), 'bestsell-checkf-'));
  try {
    const dbPath = join(tmpDir, 'test.sqlite');
    const fileDb = new DatabaseSync(dbPath);
    for (const { tag } of journal.entries) {
      fileDb.exec(readFileSync(join(drizzleDir, `${tag}.sql`), 'utf8'));
    }
    const now = new Date().toISOString();
    fileDb.prepare(
      `INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, created_at)
       VALUES ('m1', 'u1', 'bad_store_id', 'Bad', 'tenant_owner', 'active', ?)`
    ).run(now);
    fileDb.close();
    const out = execFileSync(process.execPath, [join(root, 'scripts/preflight-register-guard.mjs'), dbPath], { encoding: 'utf8' });
    assert.match(out, /CHECK_F_UNSUPPORTED_SHOP_STORE_IDS=1/);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

// =========================================================================
// 3. Acceptance 1 & 2: Happy path, Host routing, Idempotency, Immutability (Step 3)
// =========================================================================
{
  const { raw, d1 } = createFreshDb();
  const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = true;

  const storeId = 'tiemtra-an';
  const sess = seedUserSession(raw, { storeId, storeName: 'Tiệm Trà An', email: 'an@example.com' });
  // Active trial invoice (approved 1 month ago, 12m duration)
  const oneMonthAgo = new Date(Date.now() - 30 * 86400000).toISOString();
  raw.prepare(
    `INSERT INTO billing_invoices (id, tenant_id, user_id, user_email, invoice_type, plan_tier, amount_vnd, credits_grant, wallet_target, duration_months, transfer_code, qr_url, status, approved_by, approved_at, created_at, updated_at)
     VALUES ('inv-trial-1', ?, ?, 'an@example.com', 'plan_renewal', 'basic_1site', 0, 200, 'plan', 12, 'TRIAL1', 'https://qr.test', 'approved', 'system_trial', ?, ?, ?)`
  ).run(storeId, sess.userId, oneMonthAgo, oneMonthAgo, oneMonthAgo);

  const g1 = await callShopSubdomain(env, 'GET', { cookie: sess.cookie, omitOrigin: true });
  assert.equal(g1.status, 200);
  assert.equal(g1.json.storeId, storeId);
  assert.equal(g1.json.host, null);
  assert.equal(g1.json.locked, false);
  assert.equal(g1.json.legacy, false);
  assert.equal(g1.json.claimsOpen, true);
  assert.equal(g1.json.used, 0);
  assert.equal(g1.json.allowed, 1);
  assert.equal(g1.json.unsupported, false);
  assert.equal(g1.json.suggestion, storeId);

  const d0 = countRows(raw, 'site_domains');
  const a0 = countRows(raw, 'auth_audit_logs');

  const p1 = await callShopSubdomain(env, 'POST', {
    cookie: sess.cookie,
    body: { label: 'tiemtra-an', storeId },
  });
  assert.equal(p1.status, 201);
  assert.deepEqual(p1.json, { ok: true, host: 'tiemtra-an.bestsell.vn', locked: true, created: true });
  assert.equal(countRows(raw, 'site_domains'), d0 + 1);
  assert.equal(countRows(raw, 'auth_audit_logs'), a0 + 1);

  const domRow = raw.prepare("SELECT * FROM site_domains WHERE domain = 'tiemtra-an.bestsell.vn'").get();
  assert.equal(domRow.site_id, `shop-${storeId}`);
  assert.equal(domRow.tenant_id, storeId);
  assert.equal(domRow.verification_token, 'bestsell-managed-subdomain');
  assert.equal(domRow.dns_status, 'verified');
  assert.equal(domRow.ssl_status, 'active');

  const audRow = raw.prepare("SELECT * FROM auth_audit_logs WHERE event_type = 'SUBDOMAIN_CLAIMED' ORDER BY created_at DESC LIMIT 1").get();
  assert.equal(audRow.store_id, storeId);
  assert.equal(JSON.parse(audRow.meta_json).host, 'tiemtra-an.bestsell.vn');

  // Host routing verification (Phase 1 H): Host = tiemtra-an.bestsell.vn routes to shop
  const hostRoot = await worker.fetch(new Request('https://tiemtra-an.bestsell.vn/', {
    headers: { Host: 'tiemtra-an.bestsell.vn' },
  }), env);
  assert.equal(hostRoot.status, 302);
  assert.match(hostRoot.headers.get('location') || '', /\/saas-ui\/shop\.html$/);
  const hostCat = await worker.fetch(new Request('https://tiemtra-an.bestsell.vn/api/public/catalog', {
    headers: { Host: 'tiemtra-an.bestsell.vn' },
  }), env);
  assert.equal(hostCat.status, 200);
  const hostCatJson = await hostCat.json();
  assert.equal(hostCatJson.storeId || hostCatJson.store?.storeId || hostCatJson.store?.id, storeId);

  // Acceptance 2: Idempotent repeat (exact same label -> 200, 0 writes)
  const pRepeat = await callShopSubdomain(env, 'POST', {
    cookie: sess.cookie,
    body: { label: 'tiemtra-an', storeId },
  });
  assert.equal(pRepeat.status, 200);
  assert.deepEqual(pRepeat.json, { ok: true, host: 'tiemtra-an.bestsell.vn', locked: true, created: false });
  assert.equal(countRows(raw, 'site_domains'), d0 + 1);
  assert.equal(countRows(raw, 'auth_audit_logs'), a0 + 1);

  // Acceptance 2: Different label -> 409 SUBDOMAIN_LOCKED
  const pOther = await callShopSubdomain(env, 'POST', {
    cookie: sess.cookie,
    body: { label: 'tiemtra-khac', storeId },
  });
  assert.equal(pOther.status, 409);
  assert.equal(pOther.json.code, 'SUBDOMAIN_LOCKED');
  assert.equal(countRows(raw, 'site_domains'), d0 + 1);
  assert.equal(countRows(raw, 'auth_audit_logs'), a0 + 1);
}

// =========================================================================
// 4. Acceptance 3: Quota (Starter 3 RE -> shop 409; Starter shop+2 RE -> 3rd RE 409; basic_1site RE 403; C1 legacy dedup)
// =========================================================================
{
  const { raw, d1 } = createFreshDb();
  const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = true;
  const now = new Date().toISOString();

  // 4a. Starter with 3 RE project subdomains -> shop claim 409 SUBDOMAIN_QUOTA
  const s3 = 'starter-full';
  const sess3 = seedUserSession(raw, { storeId: s3, email: 's3@example.com' });
  raw.prepare(
    `INSERT INTO tenant_entitlements (tenant_id, plan_tier, max_premium_projects, max_pricing_rows, allow_custom_domain, allow_stacking_plan, allow_crm_routing, allow_bilingual_en, allow_ads_tracking, allow_quotes, updated_by, updated_at)
     VALUES (?, 'starter', 3, 100, 0, 1, 1, 0, 1, 1, 'test', ?)`
  ).run(s3, now);
  for (let i = 1; i <= 3; i++) {
    raw.prepare(
      `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
       VALUES (?, ?, ?, 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
    ).run(`proj${i}-${s3}.bestsell.vn`, `re-proj-${i}`, s3, now, now, now);
  }
  const dBefore = countRows(raw, 'site_domains');
  const aBefore = countRows(raw, 'auth_audit_logs');
  const pQuota = await callShopSubdomain(env, 'POST', {
    cookie: sess3.cookie,
    body: { label: 'starter-full', storeId: s3 },
  });
  assert.equal(pQuota.status, 409);
  assert.equal(pQuota.json.code, 'SUBDOMAIN_QUOTA');
  assert.equal(countRows(raw, 'site_domains'), dBefore);
  assert.equal(countRows(raw, 'auth_audit_logs'), aBefore);

  // 4b. Starter with 1 shop + 2 RE subdomains -> 3rd RE publish rejected
  const sMix = 'starter-mix';
  const sessMix = seedUserSession(raw, { storeId: sMix, email: 'smix@example.com' });
  raw.prepare(
    `INSERT INTO tenant_entitlements (tenant_id, plan_tier, max_premium_projects, max_pricing_rows, allow_custom_domain, allow_stacking_plan, allow_crm_routing, allow_bilingual_en, allow_ads_tracking, allow_quotes, updated_by, updated_at)
     VALUES (?, 'starter', 3, 100, 0, 1, 1, 0, 1, 1, 'test', ?)`
  ).run(sMix, now);
  const claimMix = await callShopSubdomain(env, 'POST', {
    cookie: sessMix.cookie,
    body: { label: 'starter-mix', storeId: sMix },
  });
  assert.equal(claimMix.status, 201);
  for (let i = 1; i <= 2; i++) {
    raw.prepare(
      `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
       VALUES (?, ?, ?, 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
    ).run(`mixre${i}.bestsell.vn`, `site-mix-${i}`, sMix, now, now, now);
  }
  raw.prepare(
    `INSERT INTO re_projects (project_id, site_id, store_id, slug, draft_json, updated_at)
     VALUES ('re-mix-3', 'site-mix-3', ?, 'du-an-mix-3', ?, ?)`
  ).run(sMix, JSON.stringify({ slug: 'du-an-mix-3', name: 'Du an 3', publishAddressMode: 'subdomain', publishSubdomain: 'mixre3' }), now);
  const re3Res = await worker.fetch(new Request('https://bestsell.vn/api/re-projects/du-an-mix-3/publish', {
    method: 'POST',
    headers: { Host: 'bestsell.vn', Origin: 'https://bestsell.vn', Cookie: sessMix.cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ publishAddressMode: 'subdomain', publishSubdomain: 'mixre3' }),
  }), env);
  assert.equal(re3Res.status, 409);

  // 4c. basic_1site RE publish in subdomain mode still rejected with 403 PLAN_LIMIT_REACHED
  const sBasic = 'basic-re';
  const sessBasic = seedUserSession(raw, { storeId: sBasic, email: 'basicre@example.com' });
  raw.prepare(
    `INSERT INTO re_projects (project_id, site_id, store_id, slug, draft_json, updated_at)
     VALUES ('re-basic-1', 'site-basic-1', ?, 'du-an-basic-1', ?, ?)`
  ).run(sBasic, JSON.stringify({ slug: 'du-an-basic-1', name: 'Du an Basic', publishAddressMode: 'subdomain', publishSubdomain: 'basicre1' }), now);
  const reBasicRes = await worker.fetch(new Request('https://bestsell.vn/api/re-projects/du-an-basic-1/publish', {
    method: 'POST',
    headers: { Host: 'bestsell.vn', Origin: 'https://bestsell.vn', Cookie: sessBasic.cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ publishAddressMode: 'subdomain', publishSubdomain: 'basicre1' }),
  }), env);
  assert.equal(reBasicRes.status, 403);
  const reBasicJson = await reBasicRes.json();
  assert.equal(reBasicJson.code, 'PLAN_LIMIT_REACHED');

  // 4d. C1: Legacy shop with existing site_domains row is NOT double-counted
  const sessLegacy = seedUserSession(raw, { storeId: 'shophongto', email: 'ht@example.com' });
  raw.prepare(
    `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
     VALUES ('shophongto.bestsell.vn', 'shop-shophongto', 'shophongto', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
  ).run(now, now, now);
  const gLegacy = await callShopSubdomain(env, 'GET', { cookie: sessLegacy.cookie });
  assert.equal(gLegacy.status, 200);
  assert.equal(gLegacy.json.used, 1, 'Legacy host already in site_domains must not be double-counted');
}

// =========================================================================
// 5. Acceptance 4: Concurrent claims (2 tenants same label; 1 tenant 2 labels)
// =========================================================================
{
  const { raw, d1 } = createFreshDb();
  const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = true;

  const sA = seedUserSession(raw, { storeId: 'tenant-race-a', email: 'ra@example.com' });
  const sB = seedUserSession(raw, { storeId: 'tenant-race-b', email: 'rb@example.com' });
  const d0 = countRows(raw, 'site_domains');
  const a0 = countRows(raw, 'auth_audit_logs');

  const [rA, rB] = await Promise.all([
    callShopSubdomain(env, 'POST', { cookie: sA.cookie, body: { label: 'shared-race', storeId: 'tenant-race-a' } }),
    callShopSubdomain(env, 'POST', { cookie: sB.cookie, body: { label: 'shared-race', storeId: 'tenant-race-b' } }),
  ]);
  const statuses1 = [rA.status, rB.status].sort((a, b) => a - b);
  assert.deepEqual(statuses1, [201, 409]);
  const loser1 = rA.status === 409 ? rA : rB;
  assert.equal(loser1.json.code, 'SUBDOMAIN_IN_USE');
  assert.equal(countRows(raw, 'site_domains'), d0 + 1);
  assert.equal(countRows(raw, 'auth_audit_logs'), a0 + 1);

  const sC = seedUserSession(raw, { storeId: 'tenant-race-c', email: 'rc@example.com' });
  const d1c = countRows(raw, 'site_domains');
  const a1c = countRows(raw, 'auth_audit_logs');
  const [rC1, rC2] = await Promise.all([
    callShopSubdomain(env, 'POST', { cookie: sC.cookie, body: { label: 'race-c-one', storeId: 'tenant-race-c' } }),
    callShopSubdomain(env, 'POST', { cookie: sC.cookie, body: { label: 'race-c-two', storeId: 'tenant-race-c' } }),
  ]);
  const statuses2 = [rC1.status, rC2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses2, [201, 409]);
  const loser2 = rC1.status === 409 ? rC1 : rC2;
  assert.equal(loser2.json.code, 'SUBDOMAIN_LOCKED');
  assert.equal(countRows(raw, 'site_domains'), d1c + 1);
  assert.equal(countRows(raw, 'auth_audit_logs'), a1c + 1);
}

// =========================================================================
// 6. Acceptance 5: Expiry (trial expired, paid expired, unactivated, grace, legacy_no_expiry, missing billing_invoices, entitlement error)
// =========================================================================
{
  const { raw, d1 } = createFreshDb();
  const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = true;
  const now = new Date().toISOString();

  // 6a. Trial expired -> 403 TRIAL_EXPIRED
  const sExpTrial = seedUserSession(raw, { storeId: 'trial-exp', email: 'te@example.com' });
  const old15m = new Date(Date.now() - 460 * 86400000).toISOString();
  raw.prepare(
    `INSERT INTO billing_invoices (id, tenant_id, user_id, user_email, invoice_type, plan_tier, amount_vnd, credits_grant, wallet_target, duration_months, transfer_code, qr_url, status, approved_by, approved_at, created_at, updated_at)
     VALUES ('inv-te', 'trial-exp', ?, 'te@example.com', 'plan_renewal', 'basic_1site', 0, 200, 'plan', 12, 'TRIALEXP', 'https://qr.test', 'approved', 'system_trial', ?, ?, ?)`
  ).run(sExpTrial.userId, old15m, old15m, old15m);
  let d0 = countRows(raw, 'site_domains'), a0 = countRows(raw, 'auth_audit_logs');
  const rTe = await callShopSubdomain(env, 'POST', { cookie: sExpTrial.cookie, body: { label: 'trial-exp', storeId: 'trial-exp' } });
  assert.equal(rTe.status, 403);
  assert.equal(rTe.json.code, 'TRIAL_EXPIRED');
  assert.equal(countRows(raw, 'site_domains'), d0);
  assert.equal(countRows(raw, 'auth_audit_logs'), a0);

  // 6b. Paid plan past 14-day grace -> 403 PLAN_EXPIRED
  const sExpPaid = seedUserSession(raw, { storeId: 'paid-exp', email: 'pe@example.com' });
  raw.prepare(
    `INSERT INTO tenant_entitlements (tenant_id, plan_tier, max_premium_projects, max_pricing_rows, allow_custom_domain, allow_stacking_plan, allow_crm_routing, allow_bilingual_en, allow_ads_tracking, allow_quotes, updated_by, updated_at)
     VALUES ('paid-exp', 'starter', 3, 100, 0, 1, 1, 0, 1, 1, 'test', ?)`
  ).run(now);
  raw.prepare(
    `INSERT INTO billing_invoices (id, tenant_id, user_id, user_email, invoice_type, plan_tier, amount_vnd, credits_grant, wallet_target, duration_months, transfer_code, qr_url, status, approved_by, approved_at, created_at, updated_at)
     VALUES ('inv-pe', 'paid-exp', ?, 'pe@example.com', 'plan_renewal', 'starter', 199000, 0, 'plan', 12, 'PAIDEXP', 'https://qr.test', 'approved', 'admin', ?, ?, ?)`
  ).run(sExpPaid.userId, old15m, old15m, old15m);
  d0 = countRows(raw, 'site_domains'); a0 = countRows(raw, 'auth_audit_logs');
  const rPe = await callShopSubdomain(env, 'POST', { cookie: sExpPaid.cookie, body: { label: 'paid-exp', storeId: 'paid-exp' } });
  assert.equal(rPe.status, 403);
  assert.equal(rPe.json.code, 'PLAN_EXPIRED');
  assert.equal(countRows(raw, 'site_domains'), d0);
  assert.equal(countRows(raw, 'auth_audit_logs'), a0);

  // 6c. Unactivated basic_1site -> 201
  const sUnact = seedUserSession(raw, { storeId: 'unact-shop', email: 'ua@example.com' });
  const rUnact = await callShopSubdomain(env, 'POST', { cookie: sUnact.cookie, body: { label: 'unact-shop', storeId: 'unact-shop' } });
  assert.equal(rUnact.status, 201);

  // 6d. Paid term in 14-day grace -> 201
  const sGrace = seedUserSession(raw, { storeId: 'grace-shop', email: 'gr@example.com' });
  raw.prepare(
    `INSERT INTO tenant_entitlements (tenant_id, plan_tier, max_premium_projects, max_pricing_rows, allow_custom_domain, allow_stacking_plan, allow_crm_routing, allow_bilingual_en, allow_ads_tracking, allow_quotes, updated_by, updated_at)
     VALUES ('grace-shop', 'starter', 3, 100, 0, 1, 1, 0, 1, 1, 'test', ?)`
  ).run(now);
  const expired5DaysAgo = new Date(Date.now() - (365 + 5) * 86400000).toISOString();
  raw.prepare(
    `INSERT INTO billing_invoices (id, tenant_id, user_id, user_email, invoice_type, plan_tier, amount_vnd, credits_grant, wallet_target, duration_months, transfer_code, qr_url, status, approved_by, approved_at, created_at, updated_at)
     VALUES ('inv-gr', 'grace-shop', ?, 'gr@example.com', 'plan_renewal', 'starter', 199000, 0, 'plan', 12, 'GRACE1', 'https://qr.test', 'approved', 'admin', ?, ?, ?)`
  ).run(sGrace.userId, expired5DaysAgo, expired5DaysAgo, expired5DaysAgo);
  const rGrace = await callShopSubdomain(env, 'POST', { cookie: sGrace.cookie, body: { label: 'grace-shop', storeId: 'grace-shop' } });
  assert.equal(rGrace.status, 201);

  // 6e. legacy_no_expiry (starter without paid invoice) -> 201
  const sLegNoExp = seedUserSession(raw, { storeId: 'legnoexp-shop', email: 'lne@example.com' });
  raw.prepare(
    `INSERT INTO tenant_entitlements (tenant_id, plan_tier, max_premium_projects, max_pricing_rows, allow_custom_domain, allow_stacking_plan, allow_crm_routing, allow_bilingual_en, allow_ads_tracking, allow_quotes, updated_by, updated_at)
     VALUES ('legnoexp-shop', 'starter', 3, 100, 0, 1, 1, 0, 1, 1, 'test', ?)`
  ).run(now);
  const rLne = await callShopSubdomain(env, 'POST', { cookie: sLegNoExp.cookie, body: { label: 'legnoexp-shop', storeId: 'legnoexp-shop' } });
  assert.equal(rLne.status, 201);

  // 6f. Missing billing_invoices table -> 503 (0 rows, 0 events)
  const noInv = createFreshDb({ skipBillingInvoices: true });
  const envNoInv = { DB: noInv.d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  const sNoInv = seedUserSession(noInv.raw, { storeId: 'noinv-shop', email: 'ni@example.com' });
  const rNoInv = await callShopSubdomain(envNoInv, 'POST', { cookie: sNoInv.cookie, body: { label: 'noinv-shop', storeId: 'noinv-shop' } });
  assert.equal(rNoInv.status, 503);
  assert.equal(countRows(noInv.raw, 'site_domains'), 0);
  assert.equal(countRows(noInv.raw, 'auth_audit_logs'), 0);

  // 6g. Error reading tenant_entitlements inside tx -> 503 (0 rows, 0 events)
  const sEntErr = seedUserSession(raw, { storeId: 'enterr-shop', email: 'ee@example.com' });
  const entFailDb = {
    prepare: (sql) => d1.prepare(sql),
    batch: (s) => d1.batch(s),
    transactionSync(fn) {
      return d1.transactionSync((tx) => fn({
        prepare(sql) {
          if (/FROM\s+tenant_entitlements/i.test(sql)) {
            throw new Error('ENTITLEMENTS_IO_ERR');
          }
          return tx.prepare(sql);
        },
      }));
    },
  };
  d0 = countRows(raw, 'site_domains'); a0 = countRows(raw, 'auth_audit_logs');
  const rEntErr = await callShopSubdomain({ ...env, DB: entFailDb }, 'POST', {
    cookie: sEntErr.cookie,
    body: { label: 'enterr-shop', storeId: 'enterr-shop' },
  });
  assert.equal(rEntErr.status, 503);
  assert.equal(countRows(raw, 'site_domains'), d0);
  assert.equal(countRows(raw, 'auth_audit_logs'), a0);
}

// =========================================================================
// 7. Acceptance 6 + P1.1: Ownership & session re-read inside tx
// =========================================================================
{
  const { raw, d1 } = createFreshDb();
  const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = true;

  // 7a. Two active owners -> 409 OWNERSHIP_AMBIGUOUS
  const sO1 = seedUserSession(raw, { storeId: 'two-owners', email: 'o1@example.com' });
  seedUserSession(raw, { storeId: 'two-owners', email: 'o2@example.com' });
  let d0 = countRows(raw, 'site_domains'), a0 = countRows(raw, 'auth_audit_logs');
  const rAmb = await callShopSubdomain(env, 'POST', { cookie: sO1.cookie, body: { label: 'two-owners', storeId: 'two-owners' } });
  assert.equal(rAmb.status, 409);
  assert.equal(rAmb.json.code, 'OWNERSHIP_AMBIGUOUS');
  assert.equal(countRows(raw, 'site_domains'), d0);
  assert.equal(countRows(raw, 'auth_audit_logs'), a0);

  // 7b. store_manager -> 403 OWNER_REQUIRED
  const sMgr = seedUserSession(raw, { storeId: 'mgr-shop', email: 'mgr@example.com', role: 'store_manager' });
  const rMgr = await callShopSubdomain(env, 'POST', { cookie: sMgr.cookie, body: { label: 'mgr-shop', storeId: 'mgr-shop' } });
  assert.equal(rMgr.status, 403);
  assert.equal(rMgr.json.code, 'OWNER_REQUIRED');

  // 7c. Missing storeId -> 400 STORE_CONTEXT_REQUIRED; mismatched storeId -> 409 STORE_CONTEXT_CHANGED
  const sCtx = seedUserSession(raw, { storeId: 'ctx-shop', email: 'ctx@example.com' });
  const rNoCtx = await callShopSubdomain(env, 'POST', { cookie: sCtx.cookie, body: { label: 'ctx-shop' } });
  assert.equal(rNoCtx.status, 400);
  assert.equal(rNoCtx.json.code, 'STORE_CONTEXT_REQUIRED');
  const rWrongCtx = await callShopSubdomain(env, 'POST', { cookie: sCtx.cookie, body: { label: 'ctx-shop', storeId: 'other-shop' } });
  assert.equal(rWrongCtx.status, 409);
  assert.equal(rWrongCtx.json.code, 'STORE_CONTEXT_CHANGED');

  // 7d. P1.1: Session switches store mid-flight (between outer auth and transactionSync) -> 409 STORE_CONTEXT_CHANGED
  const switchDb = {
    prepare: (sql) => d1.prepare(sql),
    batch: (s) => d1.batch(s),
    transactionSync(fn) {
      raw.prepare("UPDATE staging_sessions SET store_id = 'switched-store' WHERE token = ?").run(sCtx.tokenHash);
      return d1.transactionSync(fn);
    },
  };
  const rSwitched = await callShopSubdomain({ ...env, DB: switchDb }, 'POST', {
    cookie: sCtx.cookie,
    body: { label: 'ctx-shop', storeId: 'ctx-shop' },
  });
  assert.equal(rSwitched.status, 409);
  assert.equal(rSwitched.json.code, 'STORE_CONTEXT_CHANGED');
  assert.equal(countRows(raw, 'site_domains'), d0);

  // 7e. Owner revoked mid-flight (between outer auth and transactionSync) -> 403 OWNER_REQUIRED
  const sRev = seedUserSession(raw, { storeId: 'rev-shop', email: 'rev@example.com' });
  const revokeDb = {
    prepare: (sql) => d1.prepare(sql),
    batch: (s) => d1.batch(s),
    transactionSync(fn) {
      raw.prepare("UPDATE store_memberships SET status = 'revoked' WHERE user_id = ?").run(sRev.userId);
      return d1.transactionSync(fn);
    },
  };
  const rRev = await callShopSubdomain({ ...env, DB: revokeDb }, 'POST', {
    cookie: sRev.cookie,
    body: { label: 'rev-shop', storeId: 'rev-shop' },
  });
  assert.equal(rRev.status, 403);
  assert.equal(rRev.json.code, 'OWNER_REQUIRED');
  assert.equal(countRows(raw, 'site_domains'), d0);
}

// =========================================================================
// 8. Acceptance 7: Labels, reservations, legacy hosts, cross-tenant store_id, unverified site_domains
// =========================================================================
{
  const { raw, d1 } = createFreshDb();
  const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = true;
  const now = new Date().toISOString();

  const sLab = seedUserSession(raw, { storeId: 'label-tester', email: 'lt@example.com' });

  // Invalid labels -> 400
  for (const bad of ['https://foo.bestsell.vn', 'foo.bestsell.vn', 'CàPhê', 'a'.repeat(64), '-abc', 'abc-', '', 12345]) {
    const r = await callShopSubdomain(env, 'POST', { cookie: sLab.cookie, body: { label: bad, storeId: 'label-tester' } });
    assert.equal(r.status, 400, `Expected 400 for label=${JSON.stringify(bad)}, got ${r.status}`);
    assert.equal(r.json.code, 'INVALID_SUBDOMAIN');
  }

  // System, <=3, premium, reserved for other tenant, protected legacy hosts -> 409 RESERVED_SUBDOMAIN
  raw.prepare("INSERT INTO reserved_subdomains (label, category, assigned_tenant_id, note, updated_by, updated_at) VALUES ('otherbrand', 'reserved', 'someone-else', 'r', 'admin', ?)")
    .run(now);
  for (const resv of ['admin', 'staging', 'www1', 'abc', 'shop', 'vip', 'otherbrand', 'shophongto', 'thao-rita']) {
    const r = await callShopSubdomain(env, 'POST', { cookie: sLab.cookie, body: { label: resv, storeId: 'label-tester' } });
    assert.equal(r.status, 409, `Expected 409 for reserved=${resv}`);
    assert.equal(r.json.code, 'RESERVED_SUBDOMAIN');
  }

  // Cross-tenant store_id via store_memberships, tenant_products, and reserved register list -> 409 SUBDOMAIN_UNAVAILABLE
  seedUserSession(raw, { storeId: 'member-owned', email: 'mo@example.com' });
  raw.prepare(
    `INSERT INTO tenant_products (id, store_id, name, slug, price, status, created_at, updated_at)
     VALUES ('p1', 'product-owned', 'SP 1', 'sp-1', 10000, 'active', ?, ?)`
  ).run(now, now);
  for (const otherId of ['member-owned', 'product-owned', 'mocvi-farm']) {
    const r = await callShopSubdomain(env, 'POST', { cookie: sLab.cookie, body: { label: otherId, storeId: 'label-tester' } });
    assert.equal(r.status, 409, `Expected 409 for other store_id=${otherId}`);
    assert.equal(r.json.code, 'SUBDOMAIN_UNAVAILABLE');
  }

  // Host already in site_domains with pending/unverified status -> 409 SUBDOMAIN_IN_USE (Step 9, NOT Step 8!)
  raw.prepare(
    `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
     VALUES ('pending-host.bestsell.vn', 'site-other', 'some-other-tenant', 'verify-tok', 'pending', 'pending', 0, '2099-12-31T23:59:59.000Z', NULL, ?, ?)`
  ).run(now, now);
  const rPend = await callShopSubdomain(env, 'POST', { cookie: sLab.cookie, body: { label: 'pending-host', storeId: 'label-tester' } });
  assert.equal(rPend.status, 409);
  assert.equal(rPend.json.code, 'SUBDOMAIN_IN_USE');

  // Reserved specifically for caller -> 201 (even <=3 chars)
  const sGranted = seedUserSession(raw, { storeId: 'vip-owner', email: 'vo@example.com' });
  raw.prepare("INSERT INTO reserved_subdomains (label, category, assigned_tenant_id, note, updated_by, updated_at) VALUES ('vip', 'premium', 'vip-owner', 'granted', 'admin', ?)")
    .run(now);
  const rGranted = await callShopSubdomain(env, 'POST', { cookie: sGranted.cookie, body: { label: 'vip', storeId: 'vip-owner' } });
  assert.equal(rGranted.status, 201);
  assert.equal(rGranted.json.host, 'vip.bestsell.vn');

  // Label = caller's own store_id -> 201
  const rOwn = await callShopSubdomain(env, 'POST', { cookie: sLab.cookie, body: { label: 'label-tester', storeId: 'label-tester' } });
  assert.equal(rOwn.status, 201);
}

// =========================================================================
// 9. Acceptance 8: Protected Legacy Shops (shophongto, thao-rita) + RE + Platform Reserved API
// =========================================================================
{
  const { raw, d1 } = createFreshDb();
  const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = true;
  const now = new Date().toISOString();

  for (const [tid, lhost] of [['shophongto', 'shophongto.bestsell.vn'], ['thao-rita', 'thao-rita.bestsell.vn']]) {
    const sess = seedUserSession(raw, { storeId: tid, email: `${tid}@example.com` });
    const g = await callShopSubdomain(env, 'GET', { cookie: sess.cookie });
    assert.equal(g.status, 200);
    assert.equal(g.json.host, lhost);
    assert.equal(g.json.locked, true);
    assert.equal(g.json.legacy, true);

    const d0 = countRows(raw, 'site_domains');
    const pSame = await callShopSubdomain(env, 'POST', { cookie: sess.cookie, body: { label: tid, storeId: tid } });
    assert.equal(pSame.status, 200);
    assert.equal(pSame.json.created, false);
    assert.equal(countRows(raw, 'site_domains'), d0);

    const pDiff = await callShopSubdomain(env, 'POST', { cookie: sess.cookie, body: { label: 'newname', storeId: tid } });
    assert.equal(pDiff.status, 409);
    assert.equal(pDiff.json.code, 'SUBDOMAIN_LOCKED');

    // RE publish trying to claim legacy host (even by legacy tenant itself!) -> 409 RESERVED_SUBDOMAIN
    raw.prepare(
      `INSERT INTO tenant_entitlements (tenant_id, plan_tier, max_premium_projects, max_pricing_rows, allow_custom_domain, allow_stacking_plan, allow_crm_routing, allow_bilingual_en, allow_ads_tracking, allow_quotes, updated_by, updated_at)
       VALUES (?, 'pro_agency', 5, 100, 1, 1, 1, 1, 1, 1, 'test', ?)`
    ).run(tid, now);
    raw.prepare(
      `INSERT INTO re_projects (project_id, site_id, store_id, slug, draft_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(`re-${tid}`, `site-re-${tid}`, tid, `slug-${tid}`, JSON.stringify({ slug: `slug-${tid}`, name: 'RE Legacy', publishAddressMode: 'subdomain', publishSubdomain: tid }), now);
    const reLeg = await worker.fetch(new Request(`https://bestsell.vn/api/re-projects/slug-${tid}/publish`, {
      method: 'POST',
      headers: { Host: 'bestsell.vn', Origin: 'https://bestsell.vn', Cookie: sess.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ publishAddressMode: 'subdomain', publishSubdomain: tid }),
    }), env);
    assert.equal(reLeg.status, 409);
    assert.equal((await reLeg.json()).code, 'RESERVED_SUBDOMAIN');
  }

  // Platform admin reserved-subdomains PUT & DELETE blocked on legacy hosts
  const adminSess = seedUserSession(raw, { storeId: 'admin-store', email: 'padmin@example.com', platformRole: 'platform_admin' });
  for (const lbl of ['shophongto', 'thao-rita']) {
    const rPut = await worker.fetch(new Request('https://bestsell.vn/api/platform/reserved-subdomains', {
      method: 'PUT',
      headers: { Host: 'bestsell.vn', Origin: 'https://bestsell.vn', Cookie: adminSess.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: lbl, assignedTenantId: 'someone' }),
    }), env);
    assert.equal(rPut.status, 409);
    assert.equal((await rPut.json()).code, 'RESERVED_SUBDOMAIN');

    const rDel = await worker.fetch(new Request('https://bestsell.vn/api/platform/reserved-subdomains', {
      method: 'DELETE',
      headers: { Host: 'bestsell.vn', Origin: 'https://bestsell.vn', Cookie: adminSess.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: lbl }),
    }), env);
    assert.equal(rDel.status, 409);
    assert.equal((await rDel.json()).code, 'RESERVED_SUBDOMAIN');
  }
}

// =========================================================================
// 10. Acceptance 9 + C7: Access control, CSRF Origin, Host gating (shop, staging, www1, custom_domain -> 404)
// =========================================================================
{
  const { raw, d1 } = createFreshDb();
  const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = true;
  const now = new Date().toISOString();

  const sess = seedUserSession(raw, { storeId: 'access-shop', email: 'acc@example.com' });

  // No session -> 401
  assert.equal((await callShopSubdomain(env, 'GET')).status, 401);
  assert.equal((await callShopSubdomain(env, 'POST', { body: { label: 'access-shop', storeId: 'access-shop' } })).status, 401);

  // Query param override -> 403
  assert.equal((await callShopSubdomain(env, 'GET', { cookie: sess.cookie, query: '?shop=other' })).status, 403);
  assert.equal((await callShopSubdomain(env, 'POST', { cookie: sess.cookie, query: '?storeId=other', body: { label: 'access-shop', storeId: 'access-shop' } })).status, 403);

  // Missing / wrong Origin on POST -> 403; GET without Origin -> 200
  assert.equal((await callShopSubdomain(env, 'POST', { cookie: sess.cookie, omitOrigin: true, body: { label: 'access-shop', storeId: 'access-shop' } })).status, 403);
  assert.equal((await callShopSubdomain(env, 'POST', { cookie: sess.cookie, origin: 'https://evil.example', body: { label: 'access-shop', storeId: 'access-shop' } })).status, 403);
  assert.equal((await callShopSubdomain(env, 'GET', { cookie: sess.cookie, omitOrigin: true })).status, 200);

  // C7: Non-main hosts -> 404 (shop host, staging, www1, custom domain)
  raw.prepare(
    `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
     VALUES ('customshop.example.com', 'shop-access-shop', 'access-shop', 'custom-tok', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
  ).run(now, now, now);
  for (const h of ['shophongto.bestsell.vn', 'staging.bestsell.vn', 'www1.bestsell.vn', 'customshop.example.com']) {
    const rG = await callShopSubdomain(env, 'GET', { cookie: sess.cookie, host: h });
    assert.equal(rG.status, 404, `GET on ${h} must be 404`);
    const rP = await callShopSubdomain(env, 'POST', { cookie: sess.cookie, host: h, body: { label: 'access-shop', storeId: 'access-shop' } });
    assert.equal(rP.status, 404, `POST on ${h} must be 404`);
  }
}

// =========================================================================
// 11. Acceptance 10: Release switch closed (SUBDOMAIN_CLAIMS_OPEN = false)
// =========================================================================
{
  const { raw, d1 } = createFreshDb();
  const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  const sNew = seedUserSession(raw, { storeId: 'closed-new', email: 'cn@example.com' });
  const sHas = seedUserSession(raw, { storeId: 'closed-has', email: 'ch@example.com' });

  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = true;
  assert.equal((await callShopSubdomain(env, 'POST', { cookie: sHas.cookie, body: { label: 'closed-has', storeId: 'closed-has' } })).status, 201);

  // Close switch
  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = false;
  const d0 = countRows(raw, 'site_domains');
  const a0 = countRows(raw, 'auth_audit_logs');

  const pClosed = await callShopSubdomain(env, 'POST', { cookie: sNew.cookie, body: { label: 'closed-new', storeId: 'closed-new' } });
  assert.equal(pClosed.status, 503);
  assert.equal(pClosed.json.code, 'SUBDOMAIN_CLAIMS_PAUSED');
  assert.equal(countRows(raw, 'site_domains'), d0);
  assert.equal(countRows(raw, 'auth_audit_logs'), a0);

  const gClosed = await callShopSubdomain(env, 'GET', { cookie: sNew.cookie });
  assert.equal(gClosed.status, 200);
  assert.equal(gClosed.json.claimsOpen, false);
  assert.equal(gClosed.json.suggestion, null);

  // Repeat existing host still returns 200 even when closed!
  const pRep = await callShopSubdomain(env, 'POST', { cookie: sHas.cookie, body: { label: 'closed-has', storeId: 'closed-has' } });
  assert.equal(pRep.status, 200);
  assert.equal(pRep.json.host, 'closed-has.bestsell.vn');
  assert.equal(pRep.json.created, false);
  assert.equal(countRows(raw, 'site_domains'), d0);
}

// =========================================================================
// 12. Acceptance 11: Fault injection (audit throws -> 0 site_domains; missing transactionSync -> 503)
// =========================================================================
{
  const { raw, d1 } = createFreshDb();
  const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = true;

  const sFault = seedUserSession(raw, { storeId: 'fault-shop', email: 'fl@example.com' });
  const auditFailDb = {
    prepare: (sql) => d1.prepare(sql),
    batch: (s) => d1.batch(s),
    transactionSync(fn) {
      return d1.transactionSync((tx) => fn({
        prepare(sql) {
          if (/INSERT\s+INTO\s+auth_audit_logs/i.test(sql)) {
            throw new Error('AUDIT_DISK_FULL');
          }
          return tx.prepare(sql);
        },
      }));
    },
  };
  const rAudFail = await callShopSubdomain({ ...env, DB: auditFailDb }, 'POST', {
    cookie: sFault.cookie,
    body: { label: 'fault-shop', storeId: 'fault-shop' },
  });
  assert.equal(rAudFail.status, 503);
  assert.equal(countRows(raw, 'site_domains'), 0, 'site_domains MUST roll back when audit insert fails');
  assert.equal(countRows(raw, 'auth_audit_logs'), 0);

  // DB without transactionSync -> 503 TRANSACTIONAL_WRITE_UNAVAILABLE
  const noTxDb = { prepare: (sql) => d1.prepare(sql), batch: (s) => d1.batch(s) };
  const rNoTx = await callShopSubdomain({ ...env, DB: noTxDb }, 'POST', {
    cookie: sFault.cookie,
    body: { label: 'fault-shop', storeId: 'fault-shop' },
  });
  assert.equal(rNoTx.status, 503);
  assert.equal(rNoTx.json.code, 'TRANSACTIONAL_WRITE_UNAVAILABLE');
}

// =========================================================================
// 13. Acceptance 12 + C5 + C8: Register vs claimed subdomain (direct + mid-flight race)
// =========================================================================
{
  const { raw, d1 } = createFreshDb();
  const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = true;

  const sOwner = seedUserSession(raw, { storeId: 'owner-origin', email: 'oo@example.com' });
  assert.equal(
    (await callShopSubdomain(env, 'POST', { cookie: sOwner.cookie, body: { label: 'brandmoi', storeId: 'owner-origin' } })).status,
    201
  );

  // Direct register conflict with claimed subdomain label
  const uBefore = countRows(raw, 'users');
  const mBefore = countRows(raw, 'store_memberships');
  const regRes = await worker.fetch(new Request('https://bestsell.vn/api/auth/register', {
    method: 'POST',
    headers: { Host: 'bestsell.vn', Origin: 'https://bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'newcomer@example.com',
      password: 'Password123!',
      alias: 'Newcomer',
      storeName: 'Brand Moi',
      storeSlug: 'brandmoi',
    }),
  }), env);
  assert.equal(regRes.status, 409);
  assert.equal((await regRes.json()).code, 'STORE_SLUG_TAKEN');
  assert.equal(countRows(raw, 'users'), uBefore);
  assert.equal(countRows(raw, 'store_memberships'), mBefore);

  // C8: Mid-flight race — subdomain claimed AFTER register pre-check and BEFORE atomic batch()
  let injected = false;
  const raceDb = {
    prepare: (sql) => d1.prepare(sql),
    transactionSync: (fn) => d1.transactionSync(fn),
    async batch(stmts) {
      if (!injected) {
        injected = true;
        const now = new Date().toISOString();
        raw.prepare(
          `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
           VALUES ('racelabel.bestsell.vn', 'shop-other-racer', 'other-racer', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
        ).run(now, now, now);
      }
      return d1.batch(stmts);
    },
  };
  const regRace = await worker.fetch(new Request('https://bestsell.vn/api/auth/register', {
    method: 'POST',
    headers: { Host: 'bestsell.vn', Origin: 'https://bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'racer@example.com',
      password: 'Password123!',
      alias: 'Racer',
      storeName: 'Race Label',
      storeSlug: 'racelabel',
    }),
  }), { ...env, DB: raceDb });
  assert.equal(regRace.status, 409);
  assert.equal((await regRace.json()).code, 'STORE_SLUG_TAKEN');
  assert.equal(countRows(raw, 'users'), uBefore, 'Mid-flight race must leave 0 new users');
  assert.equal(countRows(raw, 'store_memberships'), mBefore, 'Mid-flight race must leave 0 new memberships');
}

// =========================================================================
// 14. Round 2 additions: P1.2 (auth DB error no leak), P1.3 (96 A full matrix), P2.1 (GET multi-owner), P2.2 (label != storeId + legacy used)
// =========================================================================
{
  const { raw, d1 } = createFreshDb();
  const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = true;
  const now = new Date().toISOString();

  // 14a. P1.2: DB error during getAuthenticatedSession on GET and POST -> 503 generic, NO raw DB error in body, sanitized log
  const sErr = seedUserSession(raw, { storeId: 'err-auth-shop', email: 'ea@example.com' });
  const secretErrMsg = 'SQLITE_CORRUPT_SECRET_DETAIL_9911';
  const authFailDb = {
    prepare(sql) {
      if (/FROM\s+staging_sessions/i.test(sql)) {
        return {
          bind() {
            return {
              first: async () => { throw new Error(secretErrMsg); },
            };
          },
        };
      }
      return d1.prepare(sql);
    },
    batch: (s) => d1.batch(s),
    transactionSync: (fn) => d1.transactionSync(fn),
  };
  const origConsoleErr = console.error;
  const capturedLogs = [];
  console.error = (...args) => { capturedLogs.push(args); };
  try {
    const rGetErr = await callShopSubdomain({ ...env, DB: authFailDb }, 'GET', { cookie: sErr.cookie });
    assert.equal(rGetErr.status, 503);
    assert.equal(JSON.stringify(rGetErr.json).includes(secretErrMsg), false, 'GET 503 body must not leak raw DB error');

    const rPostErr = await callShopSubdomain({ ...env, DB: authFailDb }, 'POST', {
      cookie: sErr.cookie,
      body: { label: 'err-auth-shop', storeId: 'err-auth-shop' },
    });
    assert.equal(rPostErr.status, 503);
    assert.equal(JSON.stringify(rPostErr.json).includes(secretErrMsg), false, 'POST 503 body must not leak raw DB error');
    assert.ok(capturedLogs.length >= 2);
    for (const entry of capturedLogs) {
      assert.equal(JSON.stringify(entry).includes(secretErrMsg), false, 'Server log must not leak raw DB error message');
      assert.equal(entry[1]?.stage, 'auth');
    }
  } finally {
    console.error = origConsoleErr;
  }

  // 14b. P1.3 (96 A): Single user sole owner of BOTH multi-a and multi-b; switch A -> B between GET and POST -> 409, 0 rows & 0 events for BOTH
  const multiUid = randomUUID();
  const sMulti = seedUserSession(raw, { userId: multiUid, storeId: 'multi-a', email: 'multi@example.com' });
  raw.prepare(
    `INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, created_at)
     VALUES (?, ?, 'multi-b', 'Multi B', 'tenant_owner', 'active', ?)`
  ).run(randomUUID(), multiUid, now);

  const gA = await callShopSubdomain(env, 'GET', { cookie: sMulti.cookie });
  assert.equal(gA.status, 200);
  assert.equal(gA.json.storeId, 'multi-a');

  // Switch active store in session from multi-a to multi-b before POST
  raw.prepare("UPDATE staging_sessions SET store_id = 'multi-b' WHERE token = ?").run(sMulti.tokenHash);
  const dBeforeMulti = countRows(raw, 'site_domains');
  const aBeforeMulti = countRows(raw, 'auth_audit_logs');
  const pStaleA = await callShopSubdomain(env, 'POST', {
    cookie: sMulti.cookie,
    body: { label: 'multi-a', storeId: 'multi-a' },
  });
  assert.equal(pStaleA.status, 409);
  assert.equal(pStaleA.json.code, 'STORE_CONTEXT_CHANGED');
  assert.equal(countRows(raw, 'site_domains'), dBeforeMulti);
  assert.equal(countRows(raw, 'auth_audit_logs'), aBeforeMulti);

  // 14c. P1.3: Session deleted right before transactionSync on store that ALREADY has host -> 401 BEFORE 200!
  const sClaimed = seedUserSession(raw, { storeId: 'already-has', email: 'ah@example.com' });
  assert.equal((await callShopSubdomain(env, 'POST', {
    cookie: sClaimed.cookie,
    body: { label: 'already-has', storeId: 'already-has' },
  })).status, 201);
  const delSessDb = {
    prepare: (sql) => d1.prepare(sql),
    batch: (s) => d1.batch(s),
    transactionSync(fn) {
      raw.prepare('DELETE FROM staging_sessions WHERE token = ?').run(sClaimed.tokenHash);
      return d1.transactionSync(fn);
    },
  };
  const rDelSess = await callShopSubdomain({ ...env, DB: delSessDb }, 'POST', {
    cookie: sClaimed.cookie,
    body: { label: 'already-has', storeId: 'already-has' },
  });
  assert.equal(rDelSess.status, 401, 'Deleted session must return 401 before 200 idempotency');
  assert.equal(rDelSess.json.code, 'UNAUTHENTICATED');

  // 14d. P1.3: Unparseable session expires_at -> 401 UNAUTHENTICATED
  const sBadExp = seedUserSession(raw, { storeId: 'badexp-shop', email: 'be@example.com', expiresAt: 'not-a-valid-date' });
  const rBadExp = await callShopSubdomain(env, 'POST', {
    cookie: sBadExp.cookie,
    body: { label: 'badexp-shop', storeId: 'badexp-shop' },
  });
  assert.equal(rBadExp.status, 401);

  // 14e. P1.3: Duplicate JSON keys & extra identity keys (even equal or null) -> 403 TENANT_OVERRIDE_FORBIDDEN
  const sStrict = seedUserSession(raw, { storeId: 'strict-shop', email: 'st@example.com' });
  for (const rawPayload of [
    '{"label":"strict-shop","storeId":"strict-shop","storeId":"strict-shop"}',
    '{"label":"strict-shop","storeId":"strict-shop","storeId":"other"}',
    '{"label":"strict-shop","storeId":"strict-shop","shop":"strict-shop"}',
    '{"label":"strict-shop","storeId":"strict-shop","tenantId":null}',
  ]) {
    const r = await callShopSubdomain(env, 'POST', { cookie: sStrict.cookie, body: rawPayload });
    assert.equal(r.status, 403, `Expected 403 for rawPayload=${rawPayload}, got ${r.status}`);
    assert.equal(r.json.code, 'TENANT_OVERRIDE_FORBIDDEN');
  }

  // 14f. P2.1: GET with 2 active owners -> suggestion === null
  const sTwoG = seedUserSession(raw, { storeId: 'two-owner-get', email: 'tg1@example.com' });
  seedUserSession(raw, { storeId: 'two-owner-get', email: 'tg2@example.com' });
  const gTwo = await callShopSubdomain(env, 'GET', { cookie: sTwoG.cookie });
  assert.equal(gTwo.status, 200);
  assert.equal(gTwo.json.suggestion, null, 'GET must not suggest when multiple active owners exist');

  // 14g. P2.2: Label DIFFERENT from storeId -> 201 -> 302 -> catalog returns canonical storeId
  const sDiff = seedUserSession(raw, { storeId: 'cuahang-goc', email: 'dg@example.com' });
  const pDiff = await callShopSubdomain(env, 'POST', {
    cookie: sDiff.cookie,
    body: { label: 'thuonghieu-rieng', storeId: 'cuahang-goc' },
  });
  assert.equal(pDiff.status, 201);
  assert.equal(pDiff.json.host, 'thuonghieu-rieng.bestsell.vn');
  const r302 = await worker.fetch(new Request('https://thuonghieu-rieng.bestsell.vn/', {
    headers: { Host: 'thuonghieu-rieng.bestsell.vn' },
  }), env);
  assert.equal(r302.status, 302);
  const rCat = await worker.fetch(new Request('https://thuonghieu-rieng.bestsell.vn/api/public/catalog', {
    headers: { Host: 'thuonghieu-rieng.bestsell.vn' },
  }), env);
  assert.equal(rCat.status, 200);
  const catJ = await rCat.json();
  assert.equal(catJ.storeId || catJ.store?.storeId || catJ.store?.id, 'cuahang-goc');

  // 14h. P2.2: Legacy shop used when NO DB row exists (used === 1) AND when over quota (host preserved)
  const sLegNoRow = seedUserSession(raw, { storeId: 'shophongto', email: 'legnorow@example.com' });
  const gLeg1 = await callShopSubdomain(env, 'GET', { cookie: sLegNoRow.cookie });
  assert.equal(gLeg1.status, 200);
  assert.equal(gLeg1.json.host, 'shophongto.bestsell.vn');
  assert.equal(gLeg1.json.legacy, true);
  assert.equal(gLeg1.json.locked, true);
  assert.equal(gLeg1.json.used, 1);

  raw.prepare(
    `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
     VALUES ('extra-ht.bestsell.vn', 'site-extra-ht', 'shophongto', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
  ).run(now, now, now);
  const gLegOver = await callShopSubdomain(env, 'GET', { cookie: sLegNoRow.cookie });
  assert.equal(gLegOver.status, 200);
  assert.equal(gLegOver.json.host, 'shophongto.bestsell.vn');
  assert.equal(gLegOver.json.used, 2);
  assert.equal(gLegOver.json.allowed, 1);
  const pLegOver = await callShopSubdomain(env, 'POST', {
    cookie: sLegNoRow.cookie,
    body: { label: 'shophongto', storeId: 'shophongto' },
  });
  assert.equal(pLegOver.status, 200);
  assert.equal(pLegOver.json.host, 'shophongto.bestsell.vn');
}

// =========================================================================
// 15. Round 3/3 additions: P1.2 (all 3 auth read points + legacy non-regression), P1.3 (GET bad date & exact boundary), P2 (UTF-8 byte limit + JSON escape/nested/Unicode)
// =========================================================================
{
  const { raw, d1 } = createFreshDb();
  const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = true;

  const sR3 = seedUserSession(raw, { storeId: 'r3-shop', email: 'r3@example.com' });
  const secretDetail = 'SECRET_SQLITE_INTERNAL_DIAG_7744';

  // 15a. P1.2: GET and POST x DB error at users, store_memberships, and sqlite_master (Auth V2) -> 503 without leak
  for (const [label, pattern] of [
    ['users', /FROM\s+users\b/i],
    ['store_memberships', /FROM\s+store_memberships\b/i],
    ['auth_v2_detect', /sqlite_master/i],
  ]) {
    const failDb = {
      prepare(sql) {
        if (pattern.test(sql)) {
          return {
            bind() {
              return {
                first: async () => { throw new Error(`${secretDetail}_${label}`); },
                all: async () => { throw new Error(`${secretDetail}_${label}`); },
              };
            },
            first: async () => { throw new Error(`${secretDetail}_${label}`); },
            all: async () => { throw new Error(`${secretDetail}_${label}`); },
          };
        }
        return d1.prepare(sql);
      },
      batch: (s) => d1.batch(s),
      transactionSync: (fn) => d1.transactionSync(fn),
    };
    const origErr = console.error;
    const logs = [];
    console.error = (...args) => { logs.push(args); };
    try {
      const rG = await callShopSubdomain({ ...env, DB: failDb }, 'GET', { cookie: sR3.cookie });
      assert.equal(rG.status, 503, `GET with ${label} error must return 503`);
      assert.equal(JSON.stringify(rG.json).includes(secretDetail), false);

      const rP = await callShopSubdomain({ ...env, DB: failDb }, 'POST', {
        cookie: sR3.cookie,
        body: { label: 'r3-shop', storeId: 'r3-shop' },
      });
      assert.equal(rP.status, 503, `POST with ${label} error must return 503`);
      assert.equal(JSON.stringify(rP.json).includes(secretDetail), false);

      assert.ok(logs.length >= 2);
      for (const entry of logs) {
        assert.equal(JSON.stringify(entry).includes(secretDetail), false);
        assert.equal(entry[1]?.stage, 'auth');
      }
    } finally {
      console.error = origErr;
    }
  }

  // 15b. P1.2 non-regression: existing route using getAuthenticatedSession still returns 401 on users read error (unchanged from main)
  const usersFailDb = {
    prepare(sql) {
      if (/FROM\s+users\b/i.test(sql)) {
        return { bind() { return { first: async () => { throw new Error('LEGACY_USERS_ERR'); } }; } };
      }
      return d1.prepare(sql);
    },
    batch: (s) => d1.batch(s),
  };
  const legacyRes = await worker.fetch(new Request('https://bestsell.vn/api/tenant/settings', {
    headers: { Host: 'bestsell.vn', Cookie: sR3.cookie },
  }), { ...env, DB: usersFailDb });
  assert.equal(legacyRes.status, 401, 'Legacy route using getAuthenticatedSession must remain unchanged (401 on users DB error)');

  // 15c. P1.3: GET with unparseable expires_at -> 401; GET and POST at exact boundary (expires_at === now) -> 401
  const sBadGet = seedUserSession(raw, { storeId: 'bad-get', email: 'bg@example.com', expiresAt: 'not-a-valid-date' });
  const rBadGet = await callShopSubdomain(env, 'GET', { cookie: sBadGet.cookie });
  assert.equal(rBadGet.status, 401, 'GET with unparseable expires_at must return 401');

  const fixedNowMs = Date.parse('2026-12-23T13:00:00.000Z');
  const sBound = seedUserSession(raw, { storeId: 'bound-shop', email: 'bnd@example.com', expiresAt: '2026-12-23T13:00:00.000Z' });
  const origNow = Date.now;
  Date.now = () => fixedNowMs;
  try {
    const rBoundGet = await callShopSubdomain(env, 'GET', { cookie: sBound.cookie });
    assert.equal(rBoundGet.status, 401, 'GET at exact expires_at === now boundary must return 401');
    const rBoundPost = await callShopSubdomain(env, 'POST', {
      cookie: sBound.cookie,
      body: { label: 'bound-shop', storeId: 'bound-shop' },
    });
    assert.equal(rBoundPost.status, 401, 'POST at exact expires_at === now boundary must return 401');
  } finally {
    Date.now = origNow;
  }

  // 15d. P2: UTF-8 byte limit (4096 vs 4097 bytes, and 1500 x U+3000 = 4500+ UTF-8 bytes)
  const baseObjStr = '{"label":"r3-shop","storeId":"r3-shop"}';
  const pad4096 = ' '.repeat(4096 - Buffer.byteLength(baseObjStr, 'utf8'));
  const r4096 = await callShopSubdomain(env, 'POST', { cookie: sR3.cookie, body: baseObjStr + pad4096 });
  assert.notEqual(r4096.json?.code, 'PAYLOAD_TOO_LARGE', '4096-byte body must NOT fail PAYLOAD_TOO_LARGE');

  const pad4097 = ' '.repeat(4097 - Buffer.byteLength(baseObjStr, 'utf8'));
  const r4097 = await callShopSubdomain(env, 'POST', { cookie: sR3.cookie, body: baseObjStr + pad4097 });
  assert.equal(r4097.status, 400);
  assert.equal(r4097.json.code, 'PAYLOAD_TOO_LARGE');

  const u3000Body = JSON.stringify({ label: 'r3-shop' + '\u3000'.repeat(1500), storeId: 'r3-shop' });
  assert.ok(u3000Body.length < 4096 && Buffer.byteLength(u3000Body, 'utf8') > 4096);
  const rU3000 = await callShopSubdomain(env, 'POST', { cookie: sR3.cookie, body: u3000Body });
  assert.equal(rU3000.status, 400);
  assert.equal(rU3000.json.code, 'PAYLOAD_TOO_LARGE');

  // 15e. P2: JSON escaped duplicate key, nested values, confusable Unicode key
  const sJson = seedUserSession(raw, { storeId: 'json-edge', email: 'je@example.com' });
  const rEscDup = await callShopSubdomain(env, 'POST', {
    cookie: sJson.cookie,
    body: '{"label":"json-edge","storeId":"json-edge","\\u0073toreId":"json-edge"}',
  });
  assert.equal(rEscDup.status, 403);
  assert.equal(rEscDup.json.code, 'TENANT_OVERRIDE_FORBIDDEN');

  for (const nestedBody of [
    '{"label":{"a":1},"storeId":"json-edge"}',
    '{"label":["json-edge"],"storeId":"json-edge"}',
  ]) {
    const rNested = await callShopSubdomain(env, 'POST', { cookie: sJson.cookie, body: nestedBody });
    assert.equal(rNested.status, 400);
    assert.equal(rNested.json.code, 'INVALID_SUBDOMAIN');
  }

  const rUni = await callShopSubdomain(env, 'POST', {
    cookie: sJson.cookie,
    body: '{"label":"json-edge","storeId":"json-edge","store\\u0130d":"json-edge"}',
  });
  assert.equal(rUni.status, 400);
  assert.equal(rUni.json.code, 'INVALID_PAYLOAD');
}

// =========================================================================
// 19. Origin & Sec-Fetch-Site matrix on POST /api/tenant/shop-subdomain when claims open
// =========================================================================
{
  const { raw, d1 } = createFreshDb();
  const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };
  releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = true;

  const sOrig = seedUserSession(raw, { storeId: 'orig-check-shop', email: 'orig@example.com' });
  const rejectOrigins = [
    ['subdomain', { Origin: 'https://evil-shop.bestsell.vn' }],
    ['missing', {}],
    ['null', { Origin: 'null' }],
    ['diff_port', { Origin: 'https://bestsell.vn:8443' }],
    ['evil_site', { Origin: 'https://evil.example' }],
    ['same_site', { Origin: 'https://bestsell.vn', 'Sec-Fetch-Site': 'same-site' }],
  ];
  for (const [tag, hdrs] of rejectOrigins) {
    const dBefore = countRows(raw, 'site_domains');
    const aBefore = countRows(raw, 'auth_audit_logs');
    const req = new Request('https://bestsell.vn/api/tenant/shop-subdomain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sOrig.cookie, ...hdrs },
      body: JSON.stringify({ label: 'orig-check-shop', storeId: 'orig-check-shop' }),
    });
    const res = await worker.fetch(req, env);
    assert.equal(res.status, 403, `POST /api/tenant/shop-subdomain (${tag}) must return 403, got ${res.status}`);
    assert.equal(countRows(raw, 'site_domains'), dBefore, `(${tag}) must not write site_domains`);
    assert.equal(countRows(raw, 'auth_audit_logs'), aBefore, `(${tag}) must not write auth_audit_logs`);
  }

  // Valid same-origin -> 201 + 1 site_domains row + 1 SUBDOMAIN_CLAIMED audit row
  const dBeforeOk = countRows(raw, 'site_domains');
  const aBeforeOk = countRows(raw, 'auth_audit_logs');
  const okReq = new Request('https://bestsell.vn/api/tenant/shop-subdomain', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: sOrig.cookie,
      Origin: 'https://bestsell.vn',
      'Sec-Fetch-Site': 'same-origin',
    },
    body: JSON.stringify({ label: 'orig-check-shop', storeId: 'orig-check-shop' }),
  });
  const okRes = await worker.fetch(okReq, env);
  assert.equal(okRes.status, 201, `Valid Origin POST /api/tenant/shop-subdomain must return 201, got ${okRes.status}`);
  assert.equal(countRows(raw, 'site_domains'), dBeforeOk + 1);
  assert.equal(countRows(raw, 'auth_audit_logs'), aBeforeOk + 1);
  const claimedRow = raw.prepare("SELECT domain, tenant_id FROM site_domains WHERE domain = 'orig-check-shop.bestsell.vn'").get();
  assert.equal(claimedRow?.tenant_id, 'orig-check-shop');
}

// Restore initial switch state
releaseSwitches.SUBDOMAIN_CLAIMS_OPEN = INITIAL_SUBDOMAIN_CLAIMS_OPEN;

console.log('ALL SHOP SUBDOMAIN CLAIM TESTS PASSED');
