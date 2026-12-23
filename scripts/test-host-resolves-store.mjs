import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createSqliteD1Adapter } from './sqlite-d1-adapter.mjs';
import worker from '../worker/index.js';
import { DEFAULT_SDVICO_PRODUCTS } from '../worker/shared/commerce-catalog.js';

const root = process.cwd();
const db = new DatabaseSync(':memory:');
const drizzleDir = join(root, 'drizzle');
const journal = JSON.parse(readFileSync(join(drizzleDir, 'meta/_journal.json'), 'utf8'));
for (const { tag } of journal.entries) {
  db.exec(readFileSync(join(drizzleDir, `${tag}.sql`), 'utf8'));
}

const d1 = createSqliteD1Adapter(db);
const now = '2026-12-22T09:00:00.000Z';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

// Real file-backed ASSETS mock from saas-ui/
const mockAssets = {
  async fetch(req) {
    const u = new URL(req.url);
    const rel = u.pathname.replace(/^\/+/, '');
    const full = join(root, rel);
    if (!full.startsWith(join(root, 'saas-ui')) || !existsSync(full)) {
      return new Response('Not Found', { status: 404 });
    }
    const ext = extname(full).toLowerCase();
    const resolvedRel = rel.startsWith('saas-ui/') ? rel.slice('saas-ui/'.length) : rel;
    return new Response(req.method === 'HEAD' ? null : readFileSync(full), {
      status: 200,
      headers: {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'X-BestSell-Resolved-Asset': resolvedRel,
      },
    });
  },
};

const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };

// =========================================================================
// 0. P1.2 Side-effect free check BEFORE any DDL, seed, or rate-limit
// =========================================================================
{
  let ddlCount = 0;
  const countingDb = {
    prepare(sql) {
      if (/^\s*(CREATE|ALTER)\s+/i.test(sql)) ddlCount++;
      return d1.prepare(sql);
    },
    batch(stmts) { return d1.batch(stmts); },
  };
  const countingEnv = { ...env, DB: countingDb };

  // Invalid POST b2b-quotes: wrong Origin, conflicting storeId, null shop, null expectedStoreId (even with header), non-string customerName
  const badQuotes = [
    [403, 'INVALID_ORIGIN', { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, { expectedStoreId: 'thao-rita', customerName: 'X', customerPhone: '0901' }],
    [404, 'STORE_MISMATCH', { Origin: 'https://thao-rita.bestsell.vn', 'Content-Type': 'application/json' }, { storeId: 'shophongto', expectedStoreId: 'thao-rita', customerName: 'X', customerPhone: '0901' }],
    [400, 'INVALID_STORE_PARAM', { Origin: 'https://thao-rita.bestsell.vn', 'Content-Type': 'application/json' }, { shop: null, expectedStoreId: 'thao-rita', customerName: 'X', customerPhone: '0901' }],
    [400, 'INVALID_EXPECTED_STORE', { Origin: 'https://thao-rita.bestsell.vn', 'X-BestSell-Expected-Store': 'thao-rita', 'Content-Type': 'application/json' }, { expectedStoreId: null, customerName: 'X', customerPhone: '0901' }],
    [400, 'INVALID_FIELD_TYPE', { Origin: 'https://thao-rita.bestsell.vn', 'Content-Type': 'application/json' }, { expectedStoreId: 'thao-rita', customerName: 12345, customerPhone: '0901' }],
  ];
  for (const [expStatus, expCode, hdrs, payload] of badQuotes) {
    const r = await worker.fetch(new Request('https://thao-rita.bestsell.vn/api/public/b2b-quotes', {
      method: 'POST', headers: hdrs, body: JSON.stringify(payload),
    }), countingEnv);
    assert.equal(r.status, expStatus, `Expected ${expStatus} for ${expCode}, got ${r.status}`);
    assert.equal((await r.json()).code, expCode);
  }
  assert.equal(ddlCount, 0, 'Rejected POST must not execute any CREATE/ALTER DDL');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tenant_products WHERE store_id = 'thao-rita'").get().n, 0, 'Rejected POST must not trigger seedTenantCatalog');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tenant_store_settings WHERE store_id = 'thao-rita'").get().n, 0);
}

// Seed domain mappings & test fixtures
db.prepare(
  "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
  "VALUES ('alias-coffee.bestsell.vn', 'shop-coffee-vn', 'coffee-vn', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)"
).run(now, now, now);

// Inactive / disabled row in site_domains -> must 404
db.prepare(
  "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
  "VALUES ('disabled-shop.bestsell.vn', 'shop-coffee-vn', 'coffee-vn', 'bestsell-managed-subdomain', 'pending', 'pending', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)"
).run(now, now, now);

// Studio target with REAL image block (not empty blocks_json!)
db.prepare(
  "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
  "VALUES ('studio-demo.bestsell.vn', 'studio-st1', 'st1', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)"
).run(now, now, now);
const studioBlocks = JSON.stringify([
  {
    id: 'b1',
    type: 'hero',
    bg: '#ffffff',
    pad: '48px',
    image: 'assets/images/home-moc-vi-demo.png',
    heading: 'Studio Thật',
    sub: 'Có ảnh thật',
    body: 'Mô tả Studio thật',
    cta: 'Xem ngay',
    cta1: 'Xem ngay',
    cta2: '',
    eyebrow: 'Studio',
    layout: 'split',
    badge: '',
    quote: '',
    author: '',
    role: '',
    note: '',
    items: '',
    steps: '',
    fields: '',
  },
]);
db.prepare(
  "INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at) VALUES ('st1', 'home', 'published', ?, ?)"
).run(studioBlocks, now);

// RE target 'izumi-city.bestsell.vn' + old slug redirect + 2nd project of SAME tenant + 3rd project of OTHER tenant
const reSiteId1 = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const reProjId1 = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const reSiteId2 = 'cccccccccccccccccccccccccccccccc';
const reProjId2 = 'dddddddddddddddddddddddddddddddd';
const reSiteId3 = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const reProjId3 = 'ffffffffffffffffffffffffffffffff';
db.prepare(
  "INSERT INTO re_projects (store_id, slug, draft_json, published_json, updated_at, published_at, project_id, site_id) " +
  "VALUES ('store-9a0850b7', 'izumi-city', '{\"projectName\":\"Izumi City\"}', '{\"projectName\":\"Izumi City\"}', ?, ?, ?, ?)"
).run(now, now, reProjId1, reSiteId1);
db.prepare("INSERT INTO staging_site_routes (slug, site_id) VALUES ('izumi-city', ?)").run(reSiteId1);
db.prepare("INSERT INTO site_slug_redirects (old_slug, site_id, created_at) VALUES ('izumi-old-slug', ?, ?)").run(reSiteId1, now);

db.prepare(
  "INSERT INTO re_projects (store_id, slug, draft_json, published_json, updated_at, published_at, project_id, site_id) " +
  "VALUES ('store-9a0850b7', 'second-re-proj', '{\"projectName\":\"Second RE\"}', '{\"projectName\":\"Second RE\"}', ?, ?, ?, ?)"
).run(now, now, reProjId2, reSiteId2);
db.prepare("INSERT INTO staging_site_routes (slug, site_id) VALUES ('second-re-proj', ?)").run(reSiteId2);

db.prepare(
  "INSERT INTO re_projects (store_id, slug, draft_json, published_json, updated_at, published_at, project_id, site_id) " +
  "VALUES ('other-re-tenant', 'other-re-proj', '{\"projectName\":\"Other RE\"}', '{\"projectName\":\"Other RE\"}', ?, ?, ?, ?)"
).run(now, now, reProjId3, reSiteId3);
db.prepare("INSERT INTO staging_site_routes (slug, site_id) VALUES ('other-re-proj', ?)").run(reSiteId3);

db.prepare(
  "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
  "VALUES ('izumi-city.bestsell.vn', ?, 'store-9a0850b7', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)"
).run(reSiteId1, now, now, now);

// Seed deals + public quotes for P1.3 (own project, other project same tenant, other tenant)
const tokenOwn = '1'.repeat(64);
const tokenOtherProjSameTenant = '2'.repeat(64);
const tokenOtherTenant = '3'.repeat(64);
const tokenMissing = '4'.repeat(64);
db.prepare("INSERT INTO deals (id, tenant_id, project_id, customer_name, phone, stage, created_at, updated_at) VALUES ('deal1', 'store-9a0850b7', ?, 'Khách 1', '0901111111', 'QUOTED', ?, ?)").run(reProjId1, now, now);
db.prepare("INSERT INTO deals (id, tenant_id, project_id, customer_name, phone, stage, created_at, updated_at) VALUES ('deal2', 'store-9a0850b7', ?, 'Khách 2', '0902222222', 'QUOTED', ?, ?)").run(reProjId2, now, now);
db.prepare("INSERT INTO deals (id, tenant_id, project_id, customer_name, phone, stage, created_at, updated_at) VALUES ('deal3', 'other-re-tenant', ?, 'Khách 3', '0903333333', 'QUOTED', ?, ?)").run(reProjId3, now, now);
db.prepare("INSERT INTO quotes (id, deal_id, tenant_id, version, unit_code, price_vnd, status, public_token, created_at) VALUES ('q1', 'deal1', 'store-9a0850b7', 1, 'A1-01', 5000000000, 'SENT', ?, ?)").run(tokenOwn, now);
db.prepare("INSERT INTO quotes (id, deal_id, tenant_id, version, unit_code, price_vnd, status, public_token, created_at) VALUES ('q2', 'deal2', 'store-9a0850b7', 1, 'B1-01', 6000000000, 'SENT', ?, ?)").run(tokenOtherProjSameTenant, now);
db.prepare("INSERT INTO quotes (id, deal_id, tenant_id, version, unit_code, price_vnd, status, public_token, created_at) VALUES ('q3', 'deal3', 'other-re-tenant', 1, 'C1-01', 7000000000, 'SENT', ?, ?)").run(tokenOtherTenant, now);

// Seed media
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

// Seed coffee-vn product & settings
db.prepare(
  "INSERT INTO tenant_store_settings (store_id, store_name, logo, banner, hotline, zalo, email, address, subdomain, theme_color, updated_at) " +
  "VALUES ('coffee-vn', 'Tiệm Cà Phê VN', '', '', '0901234567', '', '', '', 'alias-coffee', '#1F4D3A', ?)"
).run(now);
db.prepare(
  "INSERT INTO tenant_products (id, store_id, category_id, name, slug, sku, price, stock, status, variants_json, created_at, updated_at) " +
  "VALUES ('prod-cf-1', 'coffee-vn', 'cat-1', 'Cà phê Robusta', 'ca-phe-robusta', 'CF-01', 150000, 20, 'active', ?, ?, ?)"
).run(JSON.stringify([{ sku: 'CF-01', label: '500g', price: 150000, stock: 20 }]), now, now);

// =========================================================================
// 1. P0.1: RE project HTML, all 3 scripts (200 + JS MIME), data API, lead + booking POST, /bds 404, old slug redirect
// =========================================================================
{
  const rHtml = await worker.fetch(new Request('https://izumi-city.bestsell.vn/'), env);
  assert.equal(rHtml.status, 200);
  const html = await rHtml.text();
  assert.ok(html.includes('bestsell-site-context'));

  for (const scriptPath of [
    '/saas-ui/js/re-master-store.js',
    '/saas-ui/js/public-write.js',
    '/saas-ui/demos/re-master/re-master-page.js',
  ]) {
    const rJs = await worker.fetch(new Request(`https://izumi-city.bestsell.vn${scriptPath}`), env);
    assert.equal(rJs.status, 200, `Expected 200 for ${scriptPath} on RE host, got ${rJs.status}`);
    assert.match(rJs.headers.get('Content-Type') || '', /javascript/i);
  }

  // /bds and /bds/ MUST be 404 on RE host
  assert.equal((await worker.fetch(new Request('https://izumi-city.bestsell.vn/bds'), env)).status, 404);
  assert.equal((await worker.fetch(new Request('https://izumi-city.bestsell.vn/bds/'), env)).status, 404);

  // Old slug redirects to current slug; 2nd project of same tenant is 404
  const rOldSlug = await worker.fetch(new Request('https://izumi-city.bestsell.vn/izumi-old-slug'), env);
  assert.equal(rOldSlug.status, 302);
  assert.equal(rOldSlug.headers.get('Location'), '/izumi-city');
  assert.equal((await worker.fetch(new Request('https://izumi-city.bestsell.vn/second-re-proj'), env)).status, 404);

  // RE data API + valid Lead POST + valid Booking POST
  const rData = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}`), env);
  assert.equal(rData.status, 200);

  const rLeadOk = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}/leads`, {
    method: 'POST',
    headers: { Origin: 'https://izumi-city.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'store-9a0850b7', name: 'Khách Lead', phone: '0909111222' }),
  }), env);
  assert.equal(rLeadOk.status, 201);

  const rBookOk = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}/bookings`, {
    method: 'POST',
    headers: { Origin: 'https://izumi-city.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'store-9a0850b7', name: 'Khách Booking', phone: '0909333444', scheduled_at: '2026-12-25T09:00:00.000Z' }),
  }), env);
  assert.equal(rBookOk.status, 201);
}

// =========================================================================
// 2. P1.3: Public quote API & HTML (4 cases: own, other proj same tenant, other tenant, missing)
// =========================================================================
{
  for (const [tok, expectedStatus] of [
    [tokenOwn, 200],
    [tokenOtherProjSameTenant, 404],
    [tokenOtherTenant, 404],
    [tokenMissing, 404],
  ]) {
    const rApi = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/quotes/${tok}`), env);
    assert.equal(rApi.status, expectedStatus, `Quote API for ${tok.slice(0, 4)} expected ${expectedStatus}`);
    const rPage = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/quote/${tok}`), env);
    assert.equal(rPage.status, expectedStatus, `Quote HTML for ${tok.slice(0, 4)} expected ${expectedStatus}`);
  }
}

// =========================================================================
// 3. P0.2: Transactional guard — mutate site_domains RIGHT BEFORE db.batch() executes
//    (i.e. AFTER ALL SELECTs!). Must return 409 and write 0 primary AND 0 secondary rows!
// =========================================================================
{
  function makePreBatchMutatingDb(mutateFn) {
    let mutated = false;
    return {
      prepare(sql) { return d1.prepare(sql); },
      async batch(stmts) {
        if (!mutated) {
          mutated = true;
          mutateFn();
        }
        return await d1.batch(stmts);
      },
    };
  }

  // 3a. Order write with Idempotency-Key -> 409, 0 orders, 0 snapshots, 0 idempotency_keys
  const orderMutDb = makePreBatchMutatingDb(() => {
    db.prepare("UPDATE site_domains SET tenant_id = 'hijacker', site_id = 'shop-hijacker' WHERE domain = 'alias-coffee.bestsell.vn'").run();
  });
  const rOrdRace = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/stores/coffee-vn/orders', {
    method: 'POST',
    headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json', 'Idempotency-Key': 'race-order-key-001' },
    body: JSON.stringify({
      expectedStoreId: 'coffee-vn',
      items: [{ sku: 'CF-01', qty: 1 }],
      fulfillmentMethod: 'delivery',
      deliveryAddress: '123 Lê Lợi, Q1',
      customerName: 'Race Order',
      customerPhone: '0909000999',
      paymentMethod: 'COD',
    }),
  }), { ...env, DB: orderMutDb });
  assert.equal(rOrdRace.status, 409);
  assert.equal((await rOrdRace.json()).code, 'HOST_MAPPING_CHANGED');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staging_orders WHERE customer_name = 'Race Order'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staging_order_payment_snapshots").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM idempotency_keys WHERE endpoint = 'public:orders'").get().n, 0);
  db.prepare("UPDATE site_domains SET tenant_id = 'coffee-vn', site_id = 'shop-coffee-vn' WHERE domain = 'alias-coffee.bestsell.vn'").run();

  // 3b. B2B Quote on site_domains source -> 409 HOST_MAPPING_CHANGED, 0 rows
  const quoteMutDb = makePreBatchMutatingDb(() => {
    db.prepare("UPDATE site_domains SET dns_status = 'failed' WHERE domain = 'alias-coffee.bestsell.vn'").run();
  });
  const rQRace = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/b2b-quotes', {
    method: 'POST',
    headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'coffee-vn', customerName: 'Race Quote', customerPhone: '0909000888' }),
  }), { ...env, DB: quoteMutDb });
  assert.equal(rQRace.status, 409);
  assert.equal((await rQRace.json()).code, 'HOST_MAPPING_CHANGED');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM b2b_quote_requests WHERE customer_name = 'Race Quote'").get().n, 0);
  db.prepare("UPDATE site_domains SET dns_status = 'verified' WHERE domain = 'alias-coffee.bestsell.vn'").run();

  // 3c. B2B Quote on COMPAT source (shophongto) when a conflicting row appears in site_domains right before batch -> 409 HOST_MAPPING_CHANGED, 0 rows
  const compatMutDb = makePreBatchMutatingDb(() => {
    db.prepare(
      "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
      "VALUES ('shophongto.bestsell.vn', 'shop-other', 'other', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)"
    ).run(now, now, now);
  });
  const rCompatRace = await worker.fetch(new Request('https://shophongto.bestsell.vn/api/public/b2b-quotes', {
    method: 'POST',
    headers: { Origin: 'https://shophongto.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'shophongto', customerName: 'Race Compat', customerPhone: '0909000777' }),
  }), { ...env, DB: compatMutDb });
  assert.equal(rCompatRace.status, 409);
  assert.equal((await rCompatRace.json()).code, 'HOST_MAPPING_CHANGED');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM b2b_quote_requests WHERE customer_name = 'Race Compat'").get().n, 0);
  db.prepare("DELETE FROM site_domains WHERE domain = 'shophongto.bestsell.vn'").run();

  // 3d. RE Booking with Idempotency-Key when project is unpublished right before batch -> 409 HOST_MAPPING_CHANGED, 0 leads, 0 bookings, 0 idempotency_keys
  const reMutDb = makePreBatchMutatingDb(() => {
    db.prepare("UPDATE re_projects SET published_json = NULL WHERE project_id = ?").run(reProjId1);
  });
  const rReRace = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}/bookings`, {
    method: 'POST',
    headers: { Origin: 'https://izumi-city.bestsell.vn', 'Content-Type': 'application/json', 'Idempotency-Key': 'race-booking-key-001' },
    body: JSON.stringify({ expectedStoreId: 'store-9a0850b7', name: 'Race Booking', phone: '0909000666', scheduled_at: '2026-12-26T09:00:00.000Z' }),
  }), { ...env, DB: reMutDb });
  assert.equal(rReRace.status, 409);
  assert.equal((await rReRace.json()).code, 'HOST_MAPPING_CHANGED');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM re_leads WHERE name = 'Race Booking'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE note = '' AND scheduled_at = '2026-12-26T09:00:00.000Z'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM idempotency_keys WHERE endpoint = 'public:re_bookings' AND resource_scope = ?").get(reProjId1).n, 0);
  db.prepare("UPDATE re_projects SET published_json = '{\"projectName\":\"Izumi City\"}' WHERE project_id = ?").run(reProjId1);
}

// =========================================================================
// 4. P1.6: Strict Origin (missing, null, wrong, Referer-only) on ALL FOUR POST endpoints
// =========================================================================
{
  const fourPosts = [
    ['https://alias-coffee.bestsell.vn/api/public/stores/coffee-vn/orders', 'https://alias-coffee.bestsell.vn', { expectedStoreId: 'coffee-vn', items: [{ sku: 'CF-01', qty: 1 }], fulfillmentMethod: 'delivery', deliveryAddress: '123 Lê Lợi', customerName: 'A', customerPhone: '0909111222', paymentMethod: 'COD' }],
    ['https://alias-coffee.bestsell.vn/api/public/b2b-quotes', 'https://alias-coffee.bestsell.vn', { expectedStoreId: 'coffee-vn', customerName: 'A', customerPhone: '0909111222' }],
    [`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}/leads`, 'https://izumi-city.bestsell.vn', { expectedStoreId: 'store-9a0850b7', name: 'A', phone: '0909111222' }],
    [`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}/bookings`, 'https://izumi-city.bestsell.vn', { expectedStoreId: 'store-9a0850b7', name: 'A', phone: '0909111222', scheduled_at: '2026-12-27T09:00:00.000Z' }],
  ];
  for (const [u, ownOrigin, body] of fourPosts) {
    for (const [label, hdrs] of [
      ['missing-origin', { 'Content-Type': 'application/json' }],
      ['null-origin', { Origin: 'null', 'Content-Type': 'application/json' }],
      ['wrong-origin', { Origin: 'https://evil.example', 'Content-Type': 'application/json' }],
      ['referer-only', { Referer: `${ownOrigin}/page`, 'Content-Type': 'application/json' }],
    ]) {
      const r = await worker.fetch(new Request(u, { method: 'POST', headers: hdrs, body: JSON.stringify(body) }), env);
      assert.equal(r.status, 403, `Expected 403 for ${label} on ${u}, got ${r.status}`);
    }
  }
}

// =========================================================================
// 5. P1.4: Real catalog images for BOTH compat shops + Studio real image + P2 script/GLP narrowing
// =========================================================================
{
  for (const compatHost of ['shophongto.bestsell.vn', 'thao-rita.bestsell.vn']) {
    const rCat = await worker.fetch(new Request(`https://${compatHost}/api/public/catalog`), env);
    assert.equal(rCat.status, 200);
    const cat = await rCat.json();
    const imgUrls = new Set();
    if (cat.settings?.logo) imgUrls.add(cat.settings.logo);
    if (cat.settings?.banner) imgUrls.add(cat.settings.banner);
    for (const p of cat.products || []) {
      if (p.image) imgUrls.add(p.image);
      for (const g of p.gallery || []) if (g) imgUrls.add(g);
    }
    assert.ok(imgUrls.size > 0, `${compatHost} must have images in catalog`);
    for (const rawImg of imgUrls) {
      const resolved = new URL(rawImg, `https://${compatHost}/saas-ui/`);
      if (resolved.origin !== `https://${compatHost}`) continue;
      const rImg = await worker.fetch(new Request(resolved.href), env);
      assert.equal(rImg.status, 200, `Image ${resolved.pathname} on ${compatHost} returned ${rImg.status}`);
      assert.match(rImg.headers.get('Content-Type') || '', /^image\//i);
    }
  }

  // Studio published page with real image + Studio demos image
  const rStudio = await worker.fetch(new Request('https://studio-demo.bestsell.vn/'), env);
  assert.equal(rStudio.status, 200, `Studio error: ${await rStudio.clone().text()}`);
  const studioHtml = await rStudio.text();
  assert.ok(studioHtml.includes('/assets/images/home-moc-vi-demo.png'));
  const rStudioImg = await worker.fetch(new Request('https://studio-demo.bestsell.vn/assets/images/home-moc-vi-demo.png'), env);
  assert.equal(rStudioImg.status, 200);
  assert.match(rStudioImg.headers.get('Content-Type') || '', /^image\//i);
  const rStudioDemoImg = await worker.fetch(new Request('https://studio-demo.bestsell.vn/saas-ui/demos/sdvico/images/sea-40.jpg'), env);
  assert.equal(rStudioDemoImg.status, 200);
  assert.match(rStudioDemoImg.headers.get('Content-Type') || '', /^image\//i);

  // P2: admin JS blocked on shop host; GLP blocked on RE host
  assert.equal((await worker.fetch(new Request('https://thao-rita.bestsell.vn/saas-ui/js/tenant-admin-page.js'), env)).status, 404);
  assert.equal((await worker.fetch(new Request('https://izumi-city.bestsell.vn/api/public/glp/store-9a0850b7/p1'), env)).status, 404);
}

// =========================================================================
// 6. P1.2 & P1.5: Conflicting ?shop on / & shop.html; system subdomains 404; disabled row 404; DB error 503
// =========================================================================
{
  assert.equal((await worker.fetch(new Request('https://thao-rita.bestsell.vn/?shop=shophongto'), env)).status, 404);
  assert.equal((await worker.fetch(new Request('https://thao-rita.bestsell.vn/saas-ui/shop.html?shop=shophongto'), env)).status, 404);
  assert.equal((await worker.fetch(new Request('https://thao-rita.bestsell.vn/saas-ui/shop.html?shop=thao-rita&shop=other'), env)).status, 404);

  // Disabled site_domains row -> 404
  assert.equal((await worker.fetch(new Request('https://disabled-shop.bestsell.vn/'), env)).status, 404);

  // System subdomains (including app; except www1/staging) -> 404 on ALL paths
  for (const sysHost of ['admin.bestsell.vn', 'api.bestsell.vn', 'app.bestsell.vn', 'mail.bestsell.vn']) {
    for (const p of ['/', '/saas-ui/auth.html', '/api/auth/me', '/sitemap.xml']) {
      assert.equal((await worker.fetch(new Request(`https://${sysHost}${p}`), env)).status, 404, `Expected 404 on ${sysHost}${p}`);
    }
  }

  // Inverted default: local test hosts (*.localhost, dev.bestsell.local) rejected by default, enabled with explicit flag
  assert.equal((await worker.fetch(new Request('http://shophongto.localhost/'), env)).status, 404);
  assert.equal((await worker.fetch(new Request('https://dev.bestsell.local/api/health'), env)).status, 404);
  assert.equal((await worker.fetch(new Request('http://shophongto.localhost/'), { ...env, BESTSELL_ALLOW_LOCAL_TEST_HOSTS: '1' })).status, 302);
  // Loopback health check works when peer is loopback (restricted to /api/health without local-test flag), rejected when peer is non-loopback
  assert.equal((await worker.fetch(new Request('http://127.0.0.1:3010/api/health'), { ...env, __LOCAL_PEER_IS_LOOPBACK: true })).status, 200);
  assert.equal((await worker.fetch(new Request('http://127.0.0.1:3010/'), { ...env, __LOCAL_PEER_IS_LOOPBACK: true })).status, 404);
  assert.equal((await worker.fetch(new Request('http://127.0.0.1:3010/api/health'), { ...env, __LOCAL_PEER_IS_LOOPBACK: false })).status, 404);

  // DB error -> 503
  const brokenDb = { prepare() { return { bind() { return { async first() { throw new Error('SQLITE_BUSY'); } }; } }; } };
  assert.equal((await worker.fetch(new Request('https://alias-coffee.bestsell.vn/'), { ...env, DB: brokenDb })).status, 503);

  // Media scoping & short cache
  const rOwnMedia = await worker.fetch(new Request(`https://alias-coffee.bestsell.vn/api/public/media/${ownMediaId}`), env);
  assert.equal(rOwnMedia.status, 200);
  assert.equal(rOwnMedia.headers.get('Cache-Control'), 'public, max-age=300');
  assert.equal((await worker.fetch(new Request(`https://alias-coffee.bestsell.vn/api/public/media/${otherMediaId}`), env)).status, 404);
}

// =========================================================================
// 7. P0.2: DB without batch() -> 503 TRANSACTIONAL_WRITE_UNAVAILABLE on ALL 4 POSTs (0 rows written)
// =========================================================================
{
  const noBatchDb = { prepare(sql) { return d1.prepare(sql); } };
  const noBatchEnv = { ...env, DB: noBatchDb };
  const posts = [
    ['https://alias-coffee.bestsell.vn/api/public/stores/coffee-vn/orders', 'https://alias-coffee.bestsell.vn', { expectedStoreId: 'coffee-vn', items: [{ sku: 'CF-01', qty: 1 }], fulfillmentMethod: 'delivery', deliveryAddress: '123 Lê Lợi', customerName: 'NB', customerPhone: '0909111222', paymentMethod: 'COD' }],
    ['https://alias-coffee.bestsell.vn/api/public/b2b-quotes', 'https://alias-coffee.bestsell.vn', { expectedStoreId: 'coffee-vn', customerName: 'NB', customerPhone: '0909111222' }],
    [`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}/leads`, 'https://izumi-city.bestsell.vn', { expectedStoreId: 'store-9a0850b7', name: 'NB', phone: '0909111222' }],
    [`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}/bookings`, 'https://izumi-city.bestsell.vn', { expectedStoreId: 'store-9a0850b7', name: 'NB', phone: '0909111222', scheduled_at: '2026-12-28T09:00:00.000Z' }],
  ];
  for (const [u, orig, body] of posts) {
    const r = await worker.fetch(new Request(u, { method: 'POST', headers: { Origin: orig, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), noBatchEnv);
    assert.equal(r.status, 503, `Expected 503 without batch() on ${u}, got ${r.status}`);
    assert.equal((await r.json()).code, 'TRANSACTIONAL_WRITE_UNAVAILABLE');
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staging_orders WHERE customer_name = 'NB'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM b2b_quote_requests WHERE customer_name = 'NB'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM re_leads WHERE name = 'NB'").get().n, 0);
}

// =========================================================================
// 8. P1.6 Restored regression cases + P2 slug rename before batch + deals/routing check
// =========================================================================
{
  // 8a. Unassigned / multi-label / invalid subdomains -> 404 across GET/HEAD/POST/DELETE
  for (const badHost of ['unassigned-shop.bestsell.vn', 'a.b.bestsell.vn', '-bad.bestsell.vn']) {
    for (const m of ['GET', 'HEAD', 'POST', 'DELETE']) {
      assert.equal((await worker.fetch(new Request(`https://${badHost}/`, { method: m }), env)).status, 404);
    }
  }

  // 8b. Alias host happy paths: redirect, catalog without query, order 201 (no Idempotency-Key), quote 201, stale tab 409 codes
  const rAliasRoot = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/'), env);
  assert.equal(rAliasRoot.status, 302);
  assert.equal(rAliasRoot.headers.get('Location'), 'https://alias-coffee.bestsell.vn/saas-ui/shop.html');
  const rAliasCat = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/catalog'), env);
  assert.equal(rAliasCat.status, 200);
  assert.equal((await rAliasCat.json()).storeId, 'coffee-vn');

  const rMissingExp = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/b2b-quotes', {
    method: 'POST', headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ customerName: 'NoExp', customerPhone: '0909111222' }),
  }), env);
  assert.equal(rMissingExp.status, 409);
  assert.equal((await rMissingExp.json()).code, 'MISSING_EXPECTED_STORE');

  const rStaleExp = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/b2b-quotes', {
    method: 'POST', headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'old-owner', customerName: 'StaleExp', customerPhone: '0909111222' }),
  }), env);
  assert.equal(rStaleExp.status, 409);
  assert.equal((await rStaleExp.json()).code, 'STALE_STORE_CONTEXT');

  const rOrderOk = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/stores/coffee-vn/orders', {
    method: 'POST', headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedStoreId: 'coffee-vn', items: [{ sku: 'CF-01', qty: 1 }],
      fulfillmentMethod: 'delivery', deliveryAddress: '123 Lê Lợi, Q1', customerName: 'Happy Order', customerPhone: '0909555666', paymentMethod: 'COD',
    }),
  }), env);
  assert.equal(rOrderOk.status, 201);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staging_orders WHERE store_id = 'coffee-vn' AND customer_name = 'Happy Order'").get().n, 1);

  const rQuoteOk = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/b2b-quotes', {
    method: 'POST', headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'coffee-vn', customerName: 'Happy Quote', customerPhone: '0909555777' }),
  }), env);
  assert.equal(rQuoteOk.status, 201);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM b2b_quote_requests WHERE store_id = 'coffee-vn' AND customer_name = 'Happy Quote'").get().n, 1);

  // 8c. Blocked admin/auth/sitemap paths + main shortcut preserved
  for (const p of ['/sitemap.xml', '/api/auth/me', '/api/tenant/catalog', '/saas-ui/auth.html', '/saas-ui/commerce.html', '/admin', '/login']) {
    assert.equal((await worker.fetch(new Request(`https://alias-coffee.bestsell.vn${p}`), env)).status, 404);
  }
  const rMainShortcut = await worker.fetch(new Request('https://bestsell.vn/shop/shophongto'), env);
  assert.equal(rMainShortcut.status, 302);
  assert.equal(rMainShortcut.headers.get('Location'), 'https://bestsell.vn/saas-ui/shop.html?shop=shophongto');

  // 8d. Lead standalone pre-batch race checks deals + tenant_routing_settings stay clean (0 new rows)
  const dealsBefore = db.prepare("SELECT COUNT(*) AS n FROM deals").get().n;
  let leadMutated = false;
  const leadRaceDb = {
    prepare(sql) { return d1.prepare(sql); },
    async batch(stmts) {
      if (!leadMutated) {
        leadMutated = true;
        db.prepare("UPDATE site_domains SET dns_status = 'failed' WHERE domain = 'izumi-city.bestsell.vn'").run();
      }
      return await d1.batch(stmts);
    },
  };
  const rLeadRace = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}/leads`, {
    method: 'POST', headers: { Origin: 'https://izumi-city.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'store-9a0850b7', name: 'Race Lead', phone: '0909444555' }),
  }), { ...env, DB: leadRaceDb });
  assert.equal(rLeadRace.status, 409);
  assert.equal((await rLeadRace.json()).code, 'HOST_MAPPING_CHANGED');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM re_leads WHERE name = 'Race Lead'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM deals").get().n, dealsBefore);
  db.prepare("UPDATE site_domains SET dns_status = 'verified' WHERE domain = 'izumi-city.bestsell.vn'").run();

  // 8e. P2: Slug renamed right before batch -> re_leads + bookings + deals stay consistent!
  let slugRenamed = false;
  const slugRaceDb = {
    prepare(sql) { return d1.prepare(sql); },
    async batch(stmts) {
      if (!slugRenamed) {
        slugRenamed = true;
        db.prepare("UPDATE re_projects SET slug = 'izumi-city-v2' WHERE project_id = ?").run(reProjId1);
      }
      return await d1.batch(stmts);
    },
  };
  const rSlugLead = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}/leads`, {
    method: 'POST', headers: { Origin: 'https://izumi-city.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'store-9a0850b7', name: 'Slug Rename Lead', phone: '0909333222' }),
  }), { ...env, DB: slugRaceDb });
  assert.equal(rSlugLead.status, 201);
  assert.equal(db.prepare("SELECT slug FROM re_leads WHERE name = 'Slug Rename Lead'").get().slug, 'izumi-city-v2');

  let slugRenamed2 = false;
  const slugRaceBookDb = {
    prepare(sql) { return d1.prepare(sql); },
    async batch(stmts) {
      if (!slugRenamed2) {
        slugRenamed2 = true;
        db.prepare("UPDATE re_projects SET slug = 'izumi-city-v3' WHERE project_id = ?").run(reProjId1);
      }
      return await d1.batch(stmts);
    },
  };
  const rSlugBook = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}/bookings`, {
    method: 'POST', headers: { Origin: 'https://izumi-city.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'store-9a0850b7', name: 'Slug Rename Booking', phone: '0909333223', scheduled_at: '2026-12-29T09:00:00.000Z' }),
  }), { ...env, DB: slugRaceBookDb });
  assert.equal(rSlugBook.status, 201);
  assert.equal(db.prepare("SELECT slug FROM re_leads WHERE name = 'Slug Rename Booking'").get().slug, 'izumi-city-v3');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE scheduled_at = '2026-12-29T09:00:00.000Z'").get().n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM deals WHERE customer_name = 'Slug Rename Booking'").get().n, 1);
}

// =========================================================================
// 9. P1 Main-domain B2B quote 4 cases (with & without ?storeId= in URL)
// =========================================================================
{
  const quotesBefore = db.prepare("SELECT COUNT(*) AS n FROM b2b_quote_requests").get().n;
  for (const urlBase of ['https://bestsell.vn/api/public/b2b-quotes', 'https://bestsell.vn/api/public/b2b-quotes?storeId=demo']) {
    // 9a. Numeric storeId -> 400, 0 rows in ANY shop
    const rNumStore = await worker.fetch(new Request(urlBase, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: 42, customerName: 'MainA', customerPhone: '0909000111' }),
    }), env);
    assert.equal(rNumStore.status, 400);

    // 9b. Numeric productId -> 400, 0 rows in ANY shop
    const rNumProd = await worker.fetch(new Request(urlBase, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: 'demo', productId: 42, customerName: 'MainB', customerPhone: '0909000112' }),
    }), env);
    assert.equal(rNumProd.status, 400);

    // 9c. Nonexistent string productId "42" -> 400
    const rMissingProd = await worker.fetch(new Request(urlBase, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: 'demo', productId: '42', customerName: 'MainC', customerPhone: '0909000113' }),
    }), env);
    assert.equal(rMissingProd.status, 400);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM b2b_quote_requests").get().n, quotesBefore, 'Invalid main-domain quotes must not insert into ANY shop');

  // 9d. Empty customerName "" + valid fallback name -> 201 using fallback name
  for (const [idx, urlBase] of ['https://bestsell.vn/api/public/b2b-quotes', 'https://bestsell.vn/api/public/b2b-quotes?storeId=demo'].entries()) {
    const fallbackName = `Fallback Name ${idx}`;
    const rFallback = await worker.fetch(new Request(urlBase, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: 'demo', customerName: '', name: fallbackName, customerPhone: '', phone: '0909000114' }),
    }), env);
    assert.equal(rFallback.status, 201);
    const saved = db.prepare("SELECT store_id, customer_name FROM b2b_quote_requests WHERE customer_name = ?").get(fallbackName);
    assert.equal(saved?.store_id, 'demo');
    assert.equal(saved?.customer_name, fallbackName);
  }
}

// =========================================================================
// 10. P1.6 Real round-robin assignment, order retry collision->revoke, no-batch with Idempotency-Key, & rate_limits untouched
// =========================================================================
{
  // 10a. Real round-robin assignment: seed 2 active sales users for store-9a0850b7
  db.prepare("INSERT INTO users (id, email, password_hash, alias, status, platform_role, created_at, updated_at) VALUES ('u_rr1', 'rr1@test.local', 'h', 'Sale 1', 'active', 'user', ?, ?)").run(now, now);
  db.prepare("INSERT INTO users (id, email, password_hash, alias, status, platform_role, created_at, updated_at) VALUES ('u_rr2', 'rr2@test.local', 'h', 'Sale 2', 'active', 'user', ?, ?)").run(now, now);
  db.prepare("INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, created_at) VALUES ('m_rr1', 'u_rr1', 'store-9a0850b7', 'Izumi', 'sales_agent', 'active', ?)").run(now);
  db.prepare("INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, created_at) VALUES ('m_rr2', 'u_rr2', 'store-9a0850b7', 'Izumi', 'sales_agent', 'active', ?)").run(now);
  db.prepare("INSERT INTO tenant_routing_settings (tenant_id, auto_assign_mode, sla_minutes, last_assigned_user_id, updated_at) VALUES ('store-9a0850b7', 'round_robin', 15, NULL, ?)").run(now);

  // Successful lead advances tenant_routing_settings.last_assigned_user_id
  const rRrOk = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}/leads`, {
    method: 'POST', headers: { Origin: 'https://izumi-city.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'store-9a0850b7', name: 'RR Ok Lead', phone: '0909777001' }),
  }), env);
  assert.equal(rRrOk.status, 201);
  const rrRowAfterOk = db.prepare("SELECT last_assigned_user_id FROM tenant_routing_settings WHERE tenant_id = 'store-9a0850b7'").get();
  assert.ok(rrRowAfterOk?.last_assigned_user_id, 'Round-robin pointer must be updated on successful lead');
  const ptrBeforeRevoke = rrRowAfterOk.last_assigned_user_id;

  // Revoke right before batch on BOTH lead and booking -> pointer, deals, bookings, re_leads unchanged!
  for (const [sub, extra] of [['/leads', {}], ['/bookings', { scheduled_at: '2026-12-30T09:00:00.000Z' }]]) {
    const dealsPre = db.prepare("SELECT COUNT(*) AS n FROM deals").get().n;
    const booksPre = db.prepare("SELECT COUNT(*) AS n FROM bookings").get().n;
    let mutated = false;
    const rrRaceDb = {
      prepare(sql) { return d1.prepare(sql); },
      async batch(stmts) {
        if (!mutated) {
          mutated = true;
          db.prepare("UPDATE site_domains SET dns_status = 'failed' WHERE domain = 'izumi-city.bestsell.vn'").run();
        }
        return await d1.batch(stmts);
      },
    };
    const r = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}${sub}`, {
      method: 'POST', headers: { Origin: 'https://izumi-city.bestsell.vn', 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedStoreId: 'store-9a0850b7', name: `RR Revoked ${sub}`, phone: '0909777002', ...extra }),
    }), { ...env, DB: rrRaceDb });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).code, 'HOST_MAPPING_CHANGED');
    assert.equal(db.prepare("SELECT last_assigned_user_id FROM tenant_routing_settings WHERE tenant_id = 'store-9a0850b7'").get().last_assigned_user_id, ptrBeforeRevoke);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM deals").get().n, dealsPre);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bookings").get().n, booksPre);
    db.prepare("UPDATE site_domains SET dns_status = 'verified' WHERE domain = 'izumi-city.bestsell.vn'").run();
  }

  // 10b. Order retry collision on attempt 1 -> revoke before attempt 2 (BOTH with & without Idempotency-Key) -> 409 HOST_MAPPING_CHANGED, 0 rows
  for (const idemKey of [null, 'retry-collide-key-001']) {
    const ordPre = db.prepare("SELECT COUNT(*) AS n FROM staging_orders").get().n;
    const snapPre = db.prepare("SELECT COUNT(*) AS n FROM staging_order_payment_snapshots").get().n;
    const idemPre = db.prepare("SELECT COUNT(*) AS n FROM idempotency_keys").get().n;
    let batchCalls = 0;
    const retryDb = {
      prepare(sql) { return d1.prepare(sql); },
      async batch(stmts) {
        batchCalls++;
        if (batchCalls === 1) {
          throw new Error('UNIQUE constraint failed: staging_orders.order_code');
        }
        db.prepare("UPDATE site_domains SET dns_status = 'failed' WHERE domain = 'alias-coffee.bestsell.vn'").run();
        return await d1.batch(stmts);
      },
    };
    const hdrs = { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json', ...(idemKey ? { 'Idempotency-Key': idemKey } : {}) };
    const rRetry = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/stores/coffee-vn/orders', {
      method: 'POST', headers: hdrs,
      body: JSON.stringify({
        expectedStoreId: 'coffee-vn', items: [{ sku: 'CF-01', qty: 1 }],
        fulfillmentMethod: 'delivery', deliveryAddress: '123 Lê Lợi', customerName: 'Retry Race', customerPhone: '0909666555', paymentMethod: 'COD',
      }),
    }), { ...env, DB: retryDb });
    assert.equal(rRetry.status, 409);
    assert.equal((await rRetry.json()).code, 'HOST_MAPPING_CHANGED');
    assert.equal(batchCalls, 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staging_orders").get().n, ordPre);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staging_order_payment_snapshots").get().n, snapPre);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM idempotency_keys").get().n, idemPre);
    db.prepare("UPDATE site_domains SET dns_status = 'verified' WHERE domain = 'alias-coffee.bestsell.vn'").run();
  }

  // 10c. No-batch 503 WITH Idempotency-Key + check ALL primary & secondary tables untouched + exact error codes
  {
    const noBatchDb = { prepare(sql) { return d1.prepare(sql); } };
    const ordPre = db.prepare("SELECT COUNT(*) AS n FROM staging_orders").get().n;
    const leadsPre = db.prepare("SELECT COUNT(*) AS n FROM re_leads").get().n;
    const snapPre = db.prepare("SELECT COUNT(*) AS n FROM staging_order_payment_snapshots").get().n;
    const idemPre = db.prepare("SELECT COUNT(*) AS n FROM idempotency_keys").get().n;
    const dealsPre = db.prepare("SELECT COUNT(*) AS n FROM deals").get().n;
    const booksPre = db.prepare("SELECT COUNT(*) AS n FROM bookings").get().n;
    const rNbOrd = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/stores/coffee-vn/orders', {
      method: 'POST', headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json', 'Idempotency-Key': 'nobatch-ord-001' },
      body: JSON.stringify({ expectedStoreId: 'coffee-vn', items: [{ sku: 'CF-01', qty: 1 }], fulfillmentMethod: 'delivery', deliveryAddress: '123 Lê Lợi', customerName: 'NB2', customerPhone: '0909111222', paymentMethod: 'COD' }),
    }), { ...env, DB: noBatchDb });
    assert.equal(rNbOrd.status, 503);
    assert.equal((await rNbOrd.json()).code, 'TRANSACTIONAL_WRITE_UNAVAILABLE');
    const rNbBook = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}/bookings`, {
      method: 'POST', headers: { Origin: 'https://izumi-city.bestsell.vn', 'Content-Type': 'application/json', 'Idempotency-Key': 'nobatch-book-001' },
      body: JSON.stringify({ expectedStoreId: 'store-9a0850b7', name: 'NB2', phone: '0909111222', scheduled_at: '2026-12-31T09:00:00.000Z' }),
    }), { ...env, DB: noBatchDb });
    assert.equal(rNbBook.status, 503);
    assert.equal((await rNbBook.json()).code, 'TRANSACTIONAL_WRITE_UNAVAILABLE');
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staging_orders").get().n, ordPre);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM re_leads").get().n, leadsPre);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staging_order_payment_snapshots").get().n, snapPre);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM idempotency_keys").get().n, idemPre);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM deals").get().n, dealsPre);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bookings").get().n, booksPre);
    assert.equal(db.prepare("SELECT last_assigned_user_id FROM tenant_routing_settings WHERE tenant_id = 'store-9a0850b7'").get().last_assigned_user_id, ptrBeforeRevoke);
  }

  // 10d. Invalid POSTs do NOT consume rate_limits (empty cart on order, missing expectedStoreId on RE lead)
  {
    const rlBefore = db.prepare("SELECT COALESCE(SUM(attempts), 0) AS total FROM auth_rate_limits").get().total;
    const rEmptyCart = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/stores/coffee-vn/orders', {
      method: 'POST', headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedStoreId: 'coffee-vn', items: [], customerName: 'Empty', customerPhone: '0909111222' }),
    }), env);
    assert.equal(rEmptyCart.status, 400);
    const rBadLead = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}/leads`, {
      method: 'POST', headers: { Origin: 'https://izumi-city.bestsell.vn', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'NoExpRL', phone: '0909111222' }),
    }), env);
    assert.equal(rBadLead.status, 409);
    const rlAfter = db.prepare("SELECT COALESCE(SUM(attempts), 0) AS total FROM auth_rate_limits").get().total;
    assert.equal(rlAfter, rlBefore, 'Invalid POSTs must not increment auth_rate_limits');
  }
}

// =========================================================================
// 11. P1 (29): Main-domain b2b-quotes seed parity with main (empty target shop DB)
// =========================================================================
{
  const sdvicoSampleProductId = DEFAULT_SDVICO_PRODUCTS[0].id;
  assert.ok(sdvicoSampleProductId, 'DEFAULT_SDVICO_PRODUCTS[0].id must be non-empty');
  const shops = ['shophongto', 'thao-rita', 'shop-third'];
  function countShopTables(targetDb, storeId) {
    const countIfTable = (table) => {
      const exists = targetDb.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?").get(table);
      return exists ? targetDb.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE store_id = ?`).get(storeId).n : 0;
    };
    return {
      settings: countIfTable('tenant_store_settings'),
      products: countIfTable('tenant_products'),
      quotes: countIfTable('b2b_quote_requests'),
    };
  }
  function assertAllShops(targetDb, expected, label) {
    for (const sid of shops) {
      assert.deepEqual(countShopTables(targetDb, sid), expected[sid], `${label} (${sid})`);
    }
  }

  // Sub-case 11A: pre-seed ONLY shophongto; leave thao-rita & shop-third empty
  const isoDb = new DatabaseSync(':memory:');
  for (const { tag } of journal.entries) {
    isoDb.exec(readFileSync(join(drizzleDir, `${tag}.sql`), 'utf8'));
  }
  const isoEnv = { DB: createSqliteD1Adapter(isoDb), ASSETS: mockAssets, CSP_MODE: 'enforce' };
  const bootHt = await worker.fetch(new Request('https://bestsell.vn/api/public/catalog?storeId=shophongto'), isoEnv);
  assert.equal(bootHt.status, 200);
  const htSettingsPre = isoDb.prepare("SELECT COUNT(*) AS n FROM tenant_store_settings WHERE store_id = 'shophongto'").get().n;
  const htProductsPre = isoDb.prepare("SELECT COUNT(*) AS n FROM tenant_products WHERE store_id = 'shophongto'").get().n;
  assert.ok(htSettingsPre > 0 && htProductsPre > 0, 'shophongto must be pre-seeded');

  const expect11A = {
    shophongto: { settings: htSettingsPre, products: htProductsPre, quotes: 0 },
    'thao-rita': { settings: 0, products: 0, quotes: 0 },
    'shop-third': { settings: 0, products: 0, quotes: 0 },
  };
  assertAllShops(isoDb, expect11A, '11A pre-(a)');

  // (a) storeId ONLY in body (no query) with real DEFAULT_SDVICO_PRODUCTS[0].id -> 400 (matches main!), 0 settings & 0 products created for thao-rita
  const rBodyOnlyProd = await worker.fetch(new Request('https://bestsell.vn/api/public/b2b-quotes', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ storeId: 'thao-rita', productId: sdvicoSampleProductId, customerName: 'MainParityA', customerPhone: '0909111001' }),
  }), isoEnv);
  assert.equal(rBodyOnlyProd.status, 400);
  assertAllShops(isoDb, expect11A, '11A post-(a)');

  // (a2) storeId ONLY in body WITHOUT productId -> 201 saved to thao-rita, still 0 settings & 0 products for thao-rita
  assertAllShops(isoDb, expect11A, '11A pre-(a2)');
  const rBodyOnlyNoProd = await worker.fetch(new Request('https://bestsell.vn/api/public/b2b-quotes', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ storeId: 'thao-rita', customerName: 'MainParityA2', customerPhone: '0909111002' }),
  }), isoEnv);
  assert.equal(rBodyOnlyNoProd.status, 201);
  assert.equal(isoDb.prepare("SELECT store_id FROM b2b_quote_requests WHERE customer_name = 'MainParityA2'").get().store_id, 'thao-rita');
  assertAllShops(isoDb, {
    shophongto: { settings: htSettingsPre, products: htProductsPre, quotes: 0 },
    'thao-rita': { settings: 0, products: 0, quotes: 1 },
    'shop-third': { settings: 0, products: 0, quotes: 0 },
  }, '11A post-(a2)');
  isoDb.close();

  // Sub-case 11B: ALL 3 shops start empty; URL ?storeId=shop-third (non-default 3rd shop) differs from body storeId='thao-rita'
  // Proves query is prioritized over body AND not ignored (otherwise default shophongto would be seeded).
  const isoDbB = new DatabaseSync(':memory:');
  for (const { tag } of journal.entries) {
    isoDbB.exec(readFileSync(join(drizzleDir, `${tag}.sql`), 'utf8'));
  }
  const isoEnvB = { DB: createSqliteD1Adapter(isoDbB), ASSETS: mockAssets, CSP_MODE: 'enforce' };
  const expect11BEmpty = {
    shophongto: { settings: 0, products: 0, quotes: 0 },
    'thao-rita': { settings: 0, products: 0, quotes: 0 },
    'shop-third': { settings: 0, products: 0, quotes: 0 },
  };
  assertAllShops(isoDbB, expect11BEmpty, '11B pre-(b)');

  const rDiffProd = await worker.fetch(new Request('https://bestsell.vn/api/public/b2b-quotes?storeId=shop-third', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ storeId: 'thao-rita', productId: sdvicoSampleProductId, customerName: 'MainParityB', customerPhone: '0909111003' }),
  }), isoEnvB);
  assert.equal(rDiffProd.status, 400);
  assertAllShops(isoDbB, expect11BEmpty, '11B post-(b)');

  assertAllShops(isoDbB, expect11BEmpty, '11B pre-(b2)');
  const rDiffNoProd = await worker.fetch(new Request('https://bestsell.vn/api/public/b2b-quotes?storeId=shop-third', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ storeId: 'thao-rita', customerName: 'MainParityB2', customerPhone: '0909111004' }),
  }), isoEnvB);
  assert.equal(rDiffNoProd.status, 201);
  assert.equal(isoDbB.prepare("SELECT store_id FROM b2b_quote_requests WHERE customer_name = 'MainParityB2'").get().store_id, 'thao-rita');
  assertAllShops(isoDbB, {
    shophongto: { settings: 0, products: 0, quotes: 0 },
    'thao-rita': { settings: 0, products: 0, quotes: 1 },
    'shop-third': { settings: 0, products: 0, quotes: 0 },
  }, '11B post-(b2)');
  isoDbB.close();
}

// =========================================================================
// 12. Builder-site target (`site-<tenant>` in staging_studio_pages, no re_projects)
//     & fail-closed unassigned custom_domain (example.com -> 404 / DB error -> 503)
// =========================================================================
{
  const bDb = new DatabaseSync(':memory:');
  for (const { tag } of journal.entries) {
    bDb.exec(readFileSync(join(drizzleDir, `${tag}.sql`), 'utf8'));
  }
  const bEnv = { DB: createSqliteD1Adapter(bDb), ASSETS: mockAssets, CSP_MODE: 'enforce' };
  const sampleBlocks = JSON.stringify([
    { type: 'hero', heading: 'Izumi City Builder Site', subtitle: 'Published studio page', bg: '#0f172a', pad: '48px' },
  ]);

  // 12A. Production-shaped data: site_id = 'site-<tenant>', NO re_projects row, published staging_studio_pages
  bDb.prepare(
    "INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at) VALUES (?, 'home', 'published', ?, ?)"
  ).run('store-9a0850b7', sampleBlocks, now);
  bDb.prepare(
    "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
    "VALUES ('izumi-builder.bestsell.vn', 'site-store-9a0850b7', 'store-9a0850b7', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-01-01T00:00:00.000Z', ?, ?, ?)"
  ).run(now, now, now);

  // Exact body parity with /sites/store-9a0850b7/home (same handlePublishedStudioPage as 0c6ac78)
  const rMainStudio = await worker.fetch(new Request('https://bestsell.vn/sites/store-9a0850b7/home'), bEnv);
  assert.equal(rMainStudio.status, 200);
  const mainStudioHtml = await rMainStudio.text();

  const rBuilderRoot = await worker.fetch(new Request('https://izumi-builder.bestsell.vn/'), bEnv);
  assert.equal(rBuilderRoot.status, 200, 'site-<tenant> with published studio page must return 200 on /');
  const builderHtml = await rBuilderRoot.text();
  assert.equal(builderHtml, mainStudioHtml, 'builder_site / body must match handlePublishedStudioPage output');
  assert.ok(builderHtml.includes('Izumi City Builder Site'));
  assert.ok(builderHtml.includes('/saas-ui/js/published-site.js'));

  // Allowed runtime script for published studio page
  const rPubJs = await worker.fetch(new Request('https://izumi-builder.bestsell.vn/saas-ui/js/published-site.js'), bEnv);
  assert.equal(rPubJs.status, 200);

  // Blocked paths & cross-shop query on builder_site host
  assert.equal((await worker.fetch(new Request('https://izumi-builder.bestsell.vn/saas-ui/auth.html'), bEnv)).status, 404);
  assert.equal((await worker.fetch(new Request('https://izumi-builder.bestsell.vn/api/auth/me'), bEnv)).status, 404);
  assert.equal((await worker.fetch(new Request('https://izumi-builder.bestsell.vn/?shop=shophongto'), bEnv)).status, 404);

  // 12B. Unpublished studio site (draft only) -> 404; garbage site_id -> 404
  bDb.prepare(
    "INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at) VALUES (?, 'home', 'draft', ?, ?)"
  ).run('store-draftonly', sampleBlocks, now);
  bDb.prepare(
    "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
    "VALUES ('draft-builder.bestsell.vn', 'site-store-draftonly', 'store-draftonly', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-01-01T00:00:00.000Z', ?, ?, ?)"
  ).run(now, now, now);
  assert.equal((await worker.fetch(new Request('https://draft-builder.bestsell.vn/'), bEnv)).status, 404);

  bDb.prepare(
    "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
    "VALUES ('garbage-site.bestsell.vn', 'garbage-xyz-999', 'store-9a0850b7', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-01-01T00:00:00.000Z', ?, ?, ?)"
  ).run(now, now, now);
  assert.equal((await worker.fetch(new Request('https://garbage-site.bestsell.vn/'), bEnv)).status, 404);

  // 12C. Unregistered custom_domain (example.com) -> 404 before router; DB error -> 503
  for (const p of ['/', '/saas-ui/index.html', '/api/health', '/api/public/catalog']) {
    const rEx = await worker.fetch(new Request(`https://example.com${p}`), bEnv);
    assert.equal(rEx.status, 404, `example.com ${p} must return 404`);
  }
  const brokenDbEnv = {
    DB: { prepare() { throw new Error('simulated DB failure'); } },
    ASSETS: mockAssets,
    CSP_MODE: 'enforce',
  };
  const rExDbErr = await worker.fetch(new Request('https://example.com/'), brokenDbEnv);
  assert.equal(rExDbErr.status, 503, 'example.com with DB error must fail closed with 503');

  bDb.close();
}

console.log('PASS: ALL PHASE 1 HOST-RESOLVES-STORE TESTS PASSED (P0.1, P0.2, P1.1-P1.6, P2; 0 wrong-tenant rows)!');
