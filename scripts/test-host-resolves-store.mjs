import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createSqliteD1Adapter } from './sqlite-d1-adapter.mjs';
import worker from '../worker/index.js';

const root = process.cwd();
const db = new DatabaseSync(':memory:');
const drizzleDir = join(root, 'drizzle');
const journal = JSON.parse(readFileSync(join(drizzleDir, 'meta/_journal.json'), 'utf8'));
for (const { tag } of journal.entries) {
  db.exec(readFileSync(join(drizzleDir, `${tag}.sql`), 'utf8'));
}

// Seed extra tables used by commerce/shop-content/media/re-projects
const d1 = createSqliteD1Adapter(db);
const now = '2026-12-22T09:00:00.000Z';

// Seed tenant 'coffee-vn' with alias subdomain 'alias-coffee.bestsell.vn' (site_id = 'shop-coffee-vn')
db.prepare(
  "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
  "VALUES ('alias-coffee.bestsell.vn', 'shop-coffee-vn', 'coffee-vn', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)"
).run(now, now, now);

// Seed Studio target 'studio-demo.bestsell.vn' -> 'studio-st1'
db.prepare(
  "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
  "VALUES ('studio-demo.bestsell.vn', 'studio-st1', 'st1', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)"
).run(now, now, now);
db.prepare(
  "INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at) VALUES ('st1', 'home', 'published', '[]', ?)"
).run(now);

// Seed RE target 'izumi-city.bestsell.vn' -> published project + a 2nd project under the SAME tenant
const reSiteId1 = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const reProjId1 = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const reSiteId2 = 'cccccccccccccccccccccccccccccccc';
const reProjId2 = 'dddddddddddddddddddddddddddddddd';
db.prepare(
  "INSERT INTO re_projects (store_id, slug, draft_json, published_json, updated_at, published_at, project_id, site_id) " +
  "VALUES ('store-9a0850b7', 'izumi-city', '{\"projectName\":\"Izumi City\"}', '{\"projectName\":\"Izumi City\"}', ?, ?, ?, ?)"
).run(now, now, reProjId1, reSiteId1);
db.prepare(
  "INSERT INTO staging_site_routes (slug, site_id) VALUES ('izumi-city', ?)"
).run(reSiteId1);
db.prepare(
  "INSERT INTO re_projects (store_id, slug, draft_json, published_json, updated_at, published_at, project_id, site_id) " +
  "VALUES ('store-9a0850b7', 'second-re-proj', '{\"projectName\":\"Second RE\"}', '{\"projectName\":\"Second RE\"}', ?, ?, ?, ?)"
).run(now, now, reProjId2, reSiteId2);
db.prepare(
  "INSERT INTO staging_site_routes (slug, site_id) VALUES ('second-re-proj', ?)"
).run(reSiteId2);
db.prepare(
  "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
  "VALUES ('izumi-city.bestsell.vn', ?, 'store-9a0850b7', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)"
).run(reSiteId1, now, now, now);

// Seed media for coffee-vn and another tenant 'other-shop'
const ownMediaId = '11111111111111111111111111111111';
const otherMediaId = '22222222222222222222222222222222';
db.prepare(
  "INSERT INTO media_assets (id, tenant_id, project_id, industry, slot, title, alt_text, mime_type, size_bytes, data_base64, created_by, created_at) " +
  "VALUES (?, 'coffee-vn', '', 'retail', 'gallery', 'Own', 'Own', 'image/png', 4, 'AAAA', 'u1', ?)"
).run(ownMediaId, now);
db.prepare(
  "INSERT INTO media_assets (id, tenant_id, project_id, industry, slot, title, alt_text, mime_type, size_bytes, data_base64, created_by, created_at) " +
  "VALUES (?, 'other-shop', '', 'retail', 'gallery', 'Other', 'Other', 'image/png', 4, 'BBBB', 'u2', ?)"
).run(otherMediaId, now);

// Minimal ASSETS mock serving real files from saas-ui/
const mockAssets = {
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === '/saas-ui/shop.html') {
      return new Response(readFileSync(join(root, 'saas-ui', 'shop.html'), 'utf8'), {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    if (u.pathname === '/saas-ui/demos/re-master/index.html') {
      return new Response('<!doctype html><html><head><title>RE</title></head><body>RE</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    if (u.pathname.startsWith('/saas-ui/css/') || u.pathname.startsWith('/saas-ui/js/') || u.pathname.startsWith('/saas-ui/assets/')) {
      return new Response('/* asset */', { status: 200, headers: { 'Content-Type': 'text/plain' } });
    }
    return new Response('Not Found', { status: 404 });
  },
};

const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };

// Bootstrap commerce tables and seed coffee-vn product + settings
{
  const bootRes = await worker.fetch(new Request('https://bestsell.vn/api/public/catalog?storeId=shophongto'), env);
  assert.equal(bootRes.status, 200);
  db.prepare(
    "INSERT INTO tenant_store_settings (store_id, store_name, logo, banner, hotline, zalo, email, address, subdomain, theme_color, updated_at) " +
    "VALUES ('coffee-vn', 'Tiệm Cà Phê VN', '', '', '0901234567', '', '', '', 'alias-coffee', '#1F4D3A', ?)"
  ).run(now);
  db.prepare(
    "INSERT INTO tenant_products (id, store_id, category_id, name, slug, sku, price, stock, status, variants_json, created_at, updated_at) " +
    "VALUES ('prod-cf-1', 'coffee-vn', 'cat-1', 'Cà phê Robusta', 'ca-phe-robusta', 'CF-01', 150000, 20, 'active', ?, ?, ?)"
  ).run(JSON.stringify([{ sku: 'CF-01', label: '500g', price: 150000, stock: 20 }]), now, now);
}

// =========================================================================
// 1. Unassigned, invalid, multi-label subdomains -> 404 on ALL paths & methods
// =========================================================================
for (const host of ['unassigned-shop.bestsell.vn', 'a.b.bestsell.vn', '-bad.bestsell.vn']) {
  for (const [method, path] of [
    ['GET', '/'],
    ['HEAD', '/'],
    ['POST', '/'],
    ['GET', '/api/public/catalog'],
    ['POST', '/api/public/b2b-quotes'],
    ['GET', '/sitemap.xml'],
    ['GET', '/sites/st1/home'],
    ['GET', '/saas-ui/shop.html'],
    ['GET', '/saas-ui/css/app.css'],
  ]) {
    const r = await worker.fetch(new Request(`https://${host}${path}`, { method }), env);
    assert.equal(r.status, 404, `Expected 404 for ${method} https://${host}${path}, got ${r.status}`);
  }
}

// 2. DB error on subdomain lookup -> 503 (never falls back to shophongto or main)
{
  const brokenDb = {
    prepare() {
      return {
        bind() {
          return {
            async first() { throw new Error('SQLITE_BUSY'); },
          };
        },
      };
    },
  };
  const r = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/'), { ...env, DB: brokenDb });
  assert.equal(r.status, 503);
  const rCat = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/catalog'), { ...env, DB: brokenDb });
  assert.equal(rCat.status, 503);
}

// 3. System subdomain www1 is reserved and never routed as a shop
{
  const rWww1 = await worker.fetch(new Request('https://www1.bestsell.vn/api/public/catalog'), env);
  assert.equal(rWww1.status, 200); // falls through as system host, NOT a shop host
  const rSubCheck = await worker.fetch(new Request('https://bestsell.vn/api/public/catalog?storeId=coffee-vn'), env);
  assert.equal(rSubCheck.status, 200);
}

// =========================================================================
// 4. Alias host != storeId (alias-coffee.bestsell.vn -> coffee-vn)
// =========================================================================
{
  // Root redirects same-host to /saas-ui/shop.html
  const rRoot = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/'), env);
  assert.equal(rRoot.status, 302);
  assert.equal(rRoot.headers.get('Location'), 'https://alias-coffee.bestsell.vn/saas-ui/shop.html');

  // Catalog WITHOUT query params resolves coffee-vn
  const rCat = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/catalog'), env);
  assert.equal(rCat.status, 200);
  const catData = await rCat.json();
  assert.equal(catData.storeId, 'coffee-vn');

  // Conflicting query params (shop, storeId, repeated storeId) -> 404 BEFORE any seeding/read
  for (const qs of ['?storeId=shophongto', '?shop=shophongto', '?storeId=coffee-vn&storeId=shophongto']) {
    const rBad = await worker.fetch(new Request(`https://alias-coffee.bestsell.vn/api/public/catalog${qs}`), env);
    assert.equal(rBad.status, 404, `Expected 404 for catalog${qs}`);
  }

  // Legacy store catalog & orders with wrong storeId in path -> 404
  const rLegacyCat = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/stores/shophongto/catalog'), env);
  assert.equal(rLegacyCat.status, 404);
  const rLegacyOrd = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/stores/shophongto/orders', {
    method: 'POST',
    headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'coffee-vn', items: [{ sku: 'CF-01', qty: 1 }] }),
  }), env);
  assert.equal(rLegacyOrd.status, 404);
}

// =========================================================================
// 5. Strict Origin, expectedStoreId, and conflicting params on POST orders & b2b-quotes
// =========================================================================
{
  const orderBody = {
    expectedStoreId: 'coffee-vn',
    items: [{ sku: 'CF-01', qty: 1 }],
    fulfillmentMethod: 'delivery',
    deliveryAddress: '123 Lê Lợi, Q1, TP.HCM',
    customerName: 'Nguyễn Văn A',
    customerPhone: '0909123456',
    paymentMethod: 'COD',
  };
  const orderUrl = 'https://alias-coffee.bestsell.vn/api/public/stores/coffee-vn/orders';

  // Missing Origin -> 403
  const rNoOrigin = await worker.fetch(new Request(orderUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(orderBody),
  }), env);
  assert.equal(rNoOrigin.status, 403);

  // Origin: null -> 403
  const rNullOrigin = await worker.fetch(new Request(orderUrl, {
    method: 'POST',
    headers: { Origin: 'null', 'Content-Type': 'application/json' },
    body: JSON.stringify(orderBody),
  }), env);
  assert.equal(rNullOrigin.status, 403);

  // Wrong Origin -> 403
  const rWrongOrigin = await worker.fetch(new Request(orderUrl, {
    method: 'POST',
    headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    body: JSON.stringify(orderBody),
  }), env);
  assert.equal(rWrongOrigin.status, 403);

  // Valid Referer WITHOUT Origin -> MUST reject (403)
  const rRefererOnly = await worker.fetch(new Request(orderUrl, {
    method: 'POST',
    headers: { Referer: 'https://alias-coffee.bestsell.vn/saas-ui/shop.html', 'Content-Type': 'application/json' },
    body: JSON.stringify(orderBody),
  }), env);
  assert.equal(rRefererOnly.status, 403);

  // Missing expectedStoreId -> 409
  const { expectedStoreId: _omit, ...noExpected } = orderBody;
  const rNoExp = await worker.fetch(new Request(orderUrl, {
    method: 'POST',
    headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify(noExpected),
  }), env);
  assert.equal(rNoExp.status, 409);

  // Stale tab expectedStoreId -> 409
  const rStale = await worker.fetch(new Request(orderUrl, {
    method: 'POST',
    headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...orderBody, expectedStoreId: 'old-owner' }),
  }), env);
  assert.equal(rStale.status, 409);

  // Valid order -> 201 and written strictly to coffee-vn
  const rOkOrder = await worker.fetch(new Request(orderUrl, {
    method: 'POST',
    headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify(orderBody),
  }), env);
  assert.equal(rOkOrder.status, 201);
  const ordRows = db.prepare("SELECT store_id FROM staging_orders").all();
  assert.equal(ordRows.length, 1);
  assert.equal(ordRows[0].store_id, 'coffee-vn');

  // B2B quote: Referer without Origin -> 403; conflicting body.storeId -> 404; missing expectedStoreId -> 409; valid -> 201
  const quoteUrl = 'https://alias-coffee.bestsell.vn/api/public/b2b-quotes';
  const rQRef = await worker.fetch(new Request(quoteUrl, {
    method: 'POST',
    headers: { Referer: 'https://alias-coffee.bestsell.vn/saas-ui/shop.html', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'coffee-vn', customerName: 'Anh B', customerPhone: '0909000111' }),
  }), env);
  assert.equal(rQRef.status, 403);

  const rQConflict = await worker.fetch(new Request(quoteUrl, {
    method: 'POST',
    headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ storeId: 'shophongto', expectedStoreId: 'coffee-vn', customerName: 'Anh B', customerPhone: '0909000111' }),
  }), env);
  assert.equal(rQConflict.status, 404);

  const rQNoExp = await worker.fetch(new Request(quoteUrl, {
    method: 'POST',
    headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ customerName: 'Anh B', customerPhone: '0909000111' }),
  }), env);
  assert.equal(rQNoExp.status, 409);

  const rQOk = await worker.fetch(new Request(quoteUrl, {
    method: 'POST',
    headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'coffee-vn', customerName: 'Anh B', customerPhone: '0909000111' }),
  }), env);
  assert.equal(rQOk.status, 201);
  const qRows = db.prepare("SELECT store_id FROM b2b_quote_requests").all();
  assert.equal(qRows.length, 1);
  assert.equal(qRows[0].store_id, 'coffee-vn');
}

// =========================================================================
// 6. Mid-flight host reassignment between classification and INSERT -> 409, 0 wrong rows!
// =========================================================================
{
  let lookupCount = 0;
  const raceDb = {
    prepare(sql) {
      const stmt = d1.prepare(sql);
      if (sql.includes('FROM site_domains WHERE domain = ?')) {
        return {
          bind(...args) {
            const bound = stmt.bind(...args);
            return {
              async first() {
                lookupCount++;
                const res = await bound.first();
                if (lookupCount === 1) {
                  // Simulate ownership change right after initial classification!
                  db.prepare("UPDATE site_domains SET tenant_id = 'new-owner', site_id = 'shop-new-owner' WHERE domain = 'alias-coffee.bestsell.vn'").run();
                }
                return res;
              },
            };
          },
        };
      }
      return stmt;
    },
    batch(stmts) { return d1.batch(stmts); },
  };
  const rRaceQuote = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/b2b-quotes', {
    method: 'POST',
    headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'coffee-vn', customerName: 'Race User', customerPhone: '0909888777' }),
  }), { ...env, DB: raceDb });
  assert.equal(rRaceQuote.status, 409);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM b2b_quote_requests WHERE customer_name = 'Race User'").get().n, 0);

  // Restore mapping for subsequent checks
  db.prepare("UPDATE site_domains SET tenant_id = 'coffee-vn', site_id = 'shop-coffee-vn' WHERE domain = 'alias-coffee.bestsell.vn'").run();
}

// =========================================================================
// 7. Blocked admin/auth/sitemap/cross-tenant routes on shop host + media cache/scoping
// =========================================================================
{
  for (const blockedPath of [
    '/sitemap.xml',
    '/api/auth/me',
    '/api/auth/login',
    '/api/tenant/catalog',
    '/api/billing/overview',
    '/api/public/re-directory',
    '/saas-ui/auth.html',
    '/saas-ui/commerce.html',
    '/saas-ui/tenant-admin.html',
    '/admin',
    '/login',
    '/sites/st1/home',
    '/izumi-city',
    '/api/public/re-projects/store-9a0850b7/izumi-city',
    '/api/public/shop-content/shophongto',
    '/api/public/glp/shophongto/p1',
    `/api/public/media/${otherMediaId}`,
  ]) {
    const r = await worker.fetch(new Request(`https://alias-coffee.bestsell.vn${blockedPath}`), env);
    assert.equal(r.status, 404, `Expected 404 for blocked path ${blockedPath} on shop host, got ${r.status}`);
  }

  // Own tenant media allowed with short cache (not 1-year immutable)
  const rOwnMedia = await worker.fetch(new Request(`https://alias-coffee.bestsell.vn/api/public/media/${ownMediaId}`), env);
  assert.equal(rOwnMedia.status, 200);
  assert.equal(rOwnMedia.headers.get('Cache-Control'), 'public, max-age=300');
}

// =========================================================================
// 8. Studio & RE target scoping (izumi-city regression + block 2nd project of same tenant)
// =========================================================================
{
  // Studio host blocks shop catalog, serves studio home
  const rStudioCat = await worker.fetch(new Request('https://studio-demo.bestsell.vn/api/public/catalog'), env);
  assert.equal(rStudioCat.status, 404);
  const rStudioHome = await worker.fetch(new Request('https://studio-demo.bestsell.vn/'), env);
  assert.equal(rStudioHome.status, 200);

  // RE host izumi-city serves its own project, blocks 2nd project of SAME tenant
  const rIzumiRoot = await worker.fetch(new Request('https://izumi-city.bestsell.vn/'), env);
  assert.equal(rIzumiRoot.status, 200);
  const rIzumiOwnApi = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}`), env);
  assert.equal(rIzumiOwnApi.status, 200);
  const rOtherSlug = await worker.fetch(new Request('https://izumi-city.bestsell.vn/second-re-proj'), env);
  assert.equal(rOtherSlug.status, 404);
  const rOtherApi = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId2}`), env);
  assert.equal(rOtherApi.status, 404);

  // RE lead POST requires strict Origin and expectedStoreId
  const rLeadNoExp = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}/leads`, {
    method: 'POST',
    headers: { Origin: 'https://izumi-city.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Khách A', phone: '0909111222' }),
  }), env);
  assert.equal(rLeadNoExp.status, 409);
}

// =========================================================================
// 9. Exact-match compat hosts (shophongto, thao-rita), no startsWith, main host unchanged
// =========================================================================
{
  const rHt = await worker.fetch(new Request('https://shophongto.bestsell.vn/'), env);
  assert.equal(rHt.status, 302);
  assert.equal(rHt.headers.get('Location'), 'https://shophongto.bestsell.vn/saas-ui/shop.html');

  const rTr = await worker.fetch(new Request('https://thao-rita.bestsell.vn/'), env);
  assert.equal(rTr.status, 302);
  assert.equal(rTr.headers.get('Location'), 'https://thao-rita.bestsell.vn/saas-ui/shop.html');

  const rTrCat = await worker.fetch(new Request('https://thao-rita.bestsell.vn/api/public/catalog'), env);
  assert.equal(rTrCat.status, 200);
  assert.equal((await rTrCat.json()).storeId, 'thao-rita');

  // Main host shortcut preserved
  const rMainShortcut = await worker.fetch(new Request('https://bestsell.vn/shop/shophongto'), env);
  assert.equal(rMainShortcut.status, 302);
  assert.equal(rMainShortcut.headers.get('Location'), 'https://bestsell.vn/saas-ui/shop.html?shop=shophongto');

  // shop.html static links point to fixed main domain
  const shopHtml = readFileSync(join(root, 'saas-ui', 'shop.html'), 'utf8');
  assert.ok(shopHtml.includes('href="https://bestsell.vn/saas-ui/auth.html" id="topLoginLink"'));
  assert.ok(shopHtml.includes('href="https://bestsell.vn/saas-ui/auth.html" class="btn-header-action" id="headerLoginBtn"'));
}

console.log('PASS: ALL PHASE 1 HOST-RESOLVES-STORE TESTS PASSED (9 groups, 0 wrong-tenant rows)!');
