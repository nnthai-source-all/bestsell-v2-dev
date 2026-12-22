import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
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
    return new Response(readFileSync(full), {
      status: 200,
      headers: { 'Content-Type': MIME[ext] || 'application/octet-stream' },
    });
  },
};

const env = { DB: d1, ASSETS: mockAssets, CSP_MODE: 'enforce' };

// =========================================================================
// 0. P1.2 Side-effect free check BEFORE any seeding (empty commerce tables)
// =========================================================================
{
  // Invalid POST b2b-quotes on thao-rita (compat) with wrong Origin or conflicting storeId must NOT seed DB
  const r1 = await worker.fetch(new Request('https://thao-rita.bestsell.vn/api/public/b2b-quotes', {
    method: 'POST',
    headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'thao-rita', customerName: 'X', customerPhone: '0901' }),
  }), env);
  assert.equal(r1.status, 403);
  const r2 = await worker.fetch(new Request('https://thao-rita.bestsell.vn/api/public/b2b-quotes', {
    method: 'POST',
    headers: { Origin: 'https://thao-rita.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ storeId: 'shophongto', expectedStoreId: 'thao-rita', customerName: 'X', customerPhone: '0901' }),
  }), env);
  assert.equal(r2.status, 404);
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

  // 3b. B2B Quote on site_domains source -> 409, 0 rows
  const quoteMutDb = makePreBatchMutatingDb(() => {
    db.prepare("UPDATE site_domains SET dns_status = 'failed' WHERE domain = 'alias-coffee.bestsell.vn'").run();
  });
  const rQRace = await worker.fetch(new Request('https://alias-coffee.bestsell.vn/api/public/b2b-quotes', {
    method: 'POST',
    headers: { Origin: 'https://alias-coffee.bestsell.vn', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedStoreId: 'coffee-vn', customerName: 'Race Quote', customerPhone: '0909000888' }),
  }), { ...env, DB: quoteMutDb });
  assert.equal(rQRace.status, 409);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM b2b_quote_requests WHERE customer_name = 'Race Quote'").get().n, 0);
  db.prepare("UPDATE site_domains SET dns_status = 'verified' WHERE domain = 'alias-coffee.bestsell.vn'").run();

  // 3c. B2B Quote on COMPAT source (shophongto) when a conflicting row appears in site_domains right before batch -> 409, 0 rows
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
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM b2b_quote_requests WHERE customer_name = 'Race Compat'").get().n, 0);
  db.prepare("DELETE FROM site_domains WHERE domain = 'shophongto.bestsell.vn'").run();

  // 3d. RE Booking with Idempotency-Key when project is unpublished right before batch -> 409, 0 leads, 0 bookings, 0 idempotency_keys
  const reMutDb = makePreBatchMutatingDb(() => {
    db.prepare("UPDATE re_projects SET published_json = NULL WHERE project_id = ?").run(reProjId1);
  });
  const rReRace = await worker.fetch(new Request(`https://izumi-city.bestsell.vn/api/public/re-projects/store-9a0850b7/${reProjId1}/bookings`, {
    method: 'POST',
    headers: { Origin: 'https://izumi-city.bestsell.vn', 'Content-Type': 'application/json', 'Idempotency-Key': 'race-booking-key-001' },
    body: JSON.stringify({ expectedStoreId: 'store-9a0850b7', name: 'Race Booking', phone: '0909000666', scheduled_at: '2026-12-26T09:00:00.000Z' }),
  }), { ...env, DB: reMutDb });
  assert.equal(rReRace.status, 409);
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
      if (/^https?:\/\//i.test(rawImg)) continue;
      const imgPath = rawImg.startsWith('/') ? rawImg : `/saas-ui/${rawImg}`;
      const rImg = await worker.fetch(new Request(`https://${compatHost}${imgPath}`), env);
      assert.equal(rImg.status, 200, `Image ${imgPath} on ${compatHost} returned ${rImg.status}`);
      assert.match(rImg.headers.get('Content-Type') || '', /^image\//i);
    }
  }

  // Studio published page with real image
  const rStudio = await worker.fetch(new Request('https://studio-demo.bestsell.vn/'), env);
  assert.equal(rStudio.status, 200, `Studio error: ${await rStudio.clone().text()}`);
  const studioHtml = await rStudio.text();
  assert.ok(studioHtml.includes('/assets/images/home-moc-vi-demo.png'));
  const rStudioImg = await worker.fetch(new Request('https://studio-demo.bestsell.vn/assets/images/home-moc-vi-demo.png'), env);
  assert.equal(rStudioImg.status, 200);
  assert.match(rStudioImg.headers.get('Content-Type') || '', /^image\//i);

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

  // System subdomains (except www1/staging) -> 404 on ALL paths
  for (const sysHost of ['admin.bestsell.vn', 'api.bestsell.vn', 'mail.bestsell.vn']) {
    for (const p of ['/', '/saas-ui/auth.html', '/api/auth/me', '/sitemap.xml']) {
      assert.equal((await worker.fetch(new Request(`https://${sysHost}${p}`), env)).status, 404, `Expected 404 on ${sysHost}${p}`);
    }
  }

  // DB error -> 503
  const brokenDb = { prepare() { return { bind() { return { async first() { throw new Error('SQLITE_BUSY'); } }; } }; } };
  assert.equal((await worker.fetch(new Request('https://alias-coffee.bestsell.vn/'), { ...env, DB: brokenDb })).status, 503);

  // Media scoping & short cache
  const rOwnMedia = await worker.fetch(new Request(`https://alias-coffee.bestsell.vn/api/public/media/${ownMediaId}`), env);
  assert.equal(rOwnMedia.status, 200);
  assert.equal(rOwnMedia.headers.get('Cache-Control'), 'public, max-age=300');
  assert.equal((await worker.fetch(new Request(`https://alias-coffee.bestsell.vn/api/public/media/${otherMediaId}`), env)).status, 404);
}

console.log('PASS: ALL PHASE 1 HOST-RESOLVES-STORE TESTS PASSED (P0.1, P0.2, P1.1-P1.6, P2; 0 wrong-tenant rows)!');
