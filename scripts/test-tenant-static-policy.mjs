import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { createSqliteD1Adapter } from './sqlite-d1-adapter.mjs';

const ROOT = resolve(process.argv[2] || process.cwd());
const SAAS_ROOT = join(ROOT, 'saas-ui');
const worker = (await import(pathToFileURL(join(ROOT, 'worker/index.js')))).default;

const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON;');
const drizzleDir = join(ROOT, 'drizzle');
const journal = JSON.parse(readFileSync(join(drizzleDir, 'meta/_journal.json'), 'utf8'));
for (const { tag } of journal.entries) {
  db.exec(readFileSync(join(drizzleDir, `${tag}.sql`), 'utf8'));
}

const now = '2026-12-23T09:00:00.000Z';

// Seed managed subdomain hosts
db.prepare(
  `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
   VALUES ('coffee-shop.bestsell.vn', 'shop-coffee-shop', 'coffee-shop', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
).run(now, now, now);

db.prepare(
  `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
   VALUES ('izumi-site.bestsell.vn', 'site-izumi-tenant', 'izumi-tenant', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
).run(now, now, now);
db.prepare(
  `INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at)
   VALUES ('izumi-tenant', 'home', 'published', '[]', ?)`
).run(now);

// Seed studio + RE project + custom domains for all 4 target kinds + unknown + unverified
db.prepare(
  `INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at)
   VALUES ('st-custom', 'home', 'published', '[]', ?)`
).run(now);

const reProjId = 'e'.repeat(32);
const reSiteId = 'f'.repeat(32);
const reJson = JSON.stringify({ slug: 're-custom-proj', projectName: 'RE Custom' });
db.prepare(
  `INSERT INTO re_projects (project_id, site_id, store_id, slug, draft_json, published_json, published_at, updated_at)
   VALUES (?, ?, 're-tenant', 're-custom-proj', ?, ?, ?, ?)`
).run(reProjId, reSiteId, reJson, reJson, now, now);

const customDomainSeeds = [
  ['shop-custom.example.com', 'shop-custom-shop', 'custom-shop', 'tok-shop', 'verified', 'active'],
  ['site-custom.example.com', 'site-izumi-tenant', 'izumi-tenant', 'tok-site', 'verified', 'active'],
  ['studio-custom.example.com', 'studio-st-custom', 'st-custom', 'tok-studio', 'verified', 'active'],
  ['re-custom.example.com', reSiteId, 're-tenant', 'tok-re', 'verified', 'active'],
  ['unknown-custom.example.com', 'unknown-site-xyz', 'unknown-tenant', 'tok-unk', 'verified', 'active'],
  ['unverified-custom.example.com', 'shop-unverified', 'unverified-tenant', 'tok-unv', 'pending', 'pending'],
];
for (const [dom, sid, tid, tok, dns, ssl] of customDomainSeeds) {
  db.prepare(
    `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
  ).run(dom, sid, tid, tok, dns, ssl, now, now, now);
}

// Mirrors scripts/serve-vps.mjs ASSETS.fetch verbatim
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
};

const vpsLikeAssets = {
  async fetch(req) {
    const u = new URL(req.url);
    let rel;
    try {
      rel = decodeURIComponent(u.pathname);
    } catch {
      return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    if (rel.startsWith('/saas-ui/')) rel = rel.slice('/saas-ui/'.length);
    else if (rel.startsWith('/')) rel = rel.slice(1);
    if (!rel || rel.endsWith('/')) rel = rel + 'index.html';
    if (!extname(rel)) {
      if (existsSync(resolve(SAAS_ROOT, rel + '.html'))) rel = rel + '.html';
    } else if (rel.endsWith('.htm') && !existsSync(resolve(SAAS_ROOT, rel))) {
      if (existsSync(resolve(SAAS_ROOT, rel + 'l'))) rel = rel + 'l';
    }
    const target = resolve(SAAS_ROOT, normalize(rel));
    const saasPrefix = SAAS_ROOT.endsWith(sep) ? SAAS_ROOT : SAAS_ROOT + sep;
    if (!target.startsWith(saasPrefix) || !existsSync(target) || statSync(target).isDirectory()) {
      return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    const resolvedRel = relative(SAAS_ROOT, target).split(sep).join('/');
    const data = readFileSync(target);
    const ext = extname(target).toLowerCase();
    return new Response(req.method === 'HEAD' ? null : data, {
      status: 200,
      headers: {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'X-BestSell-Resolved-Asset': resolvedRel,
      },
    });
  },
};

const env = { DB: createSqliteD1Adapter(db), ASSETS: vpsLikeAssets, CSP_MODE: 'enforce' };
const sha256Buf = (buf) => createHash('sha256').update(buf).digest('hex');

async function reqHost(host, rawPath, method = 'GET', customEnv = env) {
  return worker.fetch(new Request(`https://${host}${rawPath}`, { method, headers: { Host: host } }), customEnv);
}

// =========================================================================
// 1. Evasion / traversal / case / double-encoding probes on shop & builder_site hosts -> ALL 404
// =========================================================================
const BLOCKED_PROBES = [
  '/saas-ui/tenant-admin',
  '/saas-ui/tenant-admin.HTML',
  '/saas-ui/%74enant-admin.html',
  '/saas-ui/js/..%2ftenant-admin.html',
  '/saas-ui/js/%2e%2e/platform-admin.html',
  '/saas-ui/%2574enant-admin.html',
  '/saas-ui/js/%252e%252e/tenant-admin.html',
  '/saas-ui/shop.html.',
  '/saas-ui/shop.html/',
  '/saas-ui/css/app.css.',
  '/saas-ui/css/app.css/',
  '//saas-ui/shop.html',
  '//saas-ui/css/app.css',
  '/saas-ui//shop.html',
  '/saas-ui//css/app.css',
  '/saas-ui/js/tenant-admin-page.js',
  '/saas-ui/js/shell.js',
  '/saas-ui/assets/../auth.html',
  '/saas-ui/assets/..%2fauth',
  '/saas-ui/assets/..%2fjs%2ftenant-admin-page.js',
  '/saas-ui/DESIGN_REPORT.md',
  '/saas-ui/assets/fonts/OFL-archivo.txt',
  '/saas-ui/assets/docs/arbitrary-other.pdf',
];

for (const host of ['shophongto.bestsell.vn', 'coffee-shop.bestsell.vn', 'izumi-site.bestsell.vn']) {
  for (const probe of BLOCKED_PROBES) {
    const res = await reqHost(host, probe);
    assert.equal(res.status, 404, `Expected 404 on ${host}${probe}, got ${res.status}`);
    assert.equal(res.headers.get('X-BestSell-Resolved-Asset'), null, 'Internal header must never leak');
  }
}
for (const p of ['/saas-ui/shop.html', '/saas-ui/js/shop-page.js']) {
  const res = await reqHost('izumi-site.bestsell.vn', p);
  assert.equal(res.status, 404, `Expected 404 on builder_site for ${p}, got ${res.status}`);
}
console.log(`PASS Section 1: all ${BLOCKED_PROBES.length} evasion probes return 404 across shop & builder_site hosts`);

// =========================================================================
// 2. Allowed files on shop host (GET & HEAD) -> 200 with exact content & zero header leaks
// =========================================================================
const SHOP_ALLOWED_CHECKS = [
  ['/saas-ui/shop.html', 'shop.html'],
  ['/saas-ui/js/shop-page.js', 'js/shop-page.js'],
  ['/saas-ui/js/public-write.js', 'js/public-write.js'],
  ['/saas-ui/css/app.css', 'css/app.css'],
  ['/saas-ui/assets/bestsell-favicon.png', 'assets/bestsell-favicon.png'],
  ['/assets/bestsell-favicon.png', 'assets/bestsell-favicon.png'],
  ['/saas-ui/assets/docs/bestsell-brochure-sample.pdf', 'assets/docs/bestsell-brochure-sample.pdf'],
  ['/saas-ui/demos/sdvico/images/sea-40.jpg', 'demos/sdvico/images/sea-40.jpg'],
];
for (const [reqPath, relFile] of SHOP_ALLOWED_CHECKS) {
  const disk = readFileSync(join(SAAS_ROOT, relFile));
  for (const method of ['GET', 'HEAD']) {
    const res = await reqHost('coffee-shop.bestsell.vn', reqPath, method);
    assert.equal(res.status, 200, `Expected 200 on shop host ${method} ${reqPath}, got ${res.status}`);
    assert.equal(res.headers.get('X-BestSell-Resolved-Asset'), null);
    const body = Buffer.from(await res.arrayBuffer());
    if (method === 'GET') assert.equal(sha256Buf(body), sha256Buf(disk), `Body mismatch for ${reqPath}`);
    else assert.equal(body.length, 0);
  }
}
for (const method of ['GET', 'HEAD']) {
  const favRes = await reqHost('coffee-shop.bestsell.vn', '/favicon.ico', method);
  assert.equal(favRes.status, 200);
  assert.equal(favRes.headers.get('X-BestSell-Resolved-Asset'), null);
}
console.log('PASS Section 2: allowed shop assets + /favicon.ico return 200 (GET & HEAD) with exact bytes & 0 header leaks');

// =========================================================================
// 3. P1.2: Trusted resolved asset header enforcement (handleStatic + /favicon.ico, GET & HEAD)
// =========================================================================
{
  const makeMockEnv = (headerValue, status = 200) => ({
    ...env,
    ASSETS: {
      async fetch(req) {
        if (status !== 200) return new Response('Not Found', { status });
        const headers = new Headers({ 'Content-Type': 'text/css; charset=utf-8' });
        if (headerValue !== undefined) headers.set('X-BestSell-Resolved-Asset', headerValue);
        return new Response(req.method === 'HEAD' ? null : '/* body */', { status: 200, headers });
      },
    },
  });

  const scopedHosts = ['coffee-shop.bestsell.vn', 'shop-custom.example.com'];
  for (const host of scopedHosts) {
    for (const method of ['GET', 'HEAD']) {
      // Missing header -> 404 (handleStatic & /favicon.ico)
      assert.equal((await reqHost(host, '/saas-ui/css/app.css', method, makeMockEnv(undefined))).status, 404);
      assert.equal((await reqHost(host, '/favicon.ico', method, makeMockEnv(undefined))).status, 404);
      // Swapped to ANOTHER allowed file -> 404 (handleStatic & /favicon.ico)
      assert.equal((await reqHost(host, '/saas-ui/css/app.css', method, makeMockEnv('css/tokens.css'))).status, 404);
      assert.equal((await reqHost(host, '/favicon.ico', method, makeMockEnv('assets/bestsell-logo.png'))).status, 404);
      // Pointing to disallowed file -> 404 (handleStatic & /favicon.ico)
      assert.equal((await reqHost(host, '/saas-ui/css/app.css', method, makeMockEnv('tenant-admin.html'))).status, 404);
      assert.equal((await reqHost(host, '/favicon.ico', method, makeMockEnv('tenant-admin.html'))).status, 404);
      // Missing file (ASSETS 404) -> 404 (handleStatic & /favicon.ico)
      assert.equal((await reqHost(host, '/saas-ui/css/app.css', method, makeMockEnv('css/app.css', 404))).status, 404);
      assert.equal((await reqHost(host, '/favicon.ico', method, makeMockEnv('assets/bestsell-favicon.png', 404))).status, 404);
      // Exact matching header -> 200, header stripped
      const okCss = await reqHost(host, '/saas-ui/css/app.css', method, makeMockEnv('css/app.css'));
      assert.equal(okCss.status, 200);
      assert.equal(okCss.headers.get('X-BestSell-Resolved-Asset'), null);
      const okFav = await reqHost(host, '/favicon.ico', method, makeMockEnv('assets/bestsell-favicon.png'));
      assert.equal(okFav.status, 200);
      assert.equal(okFav.headers.get('X-BestSell-Resolved-Asset'), null);
    }
  }
  // Main host does NOT require X-BestSell-Resolved-Asset header
  assert.equal((await reqHost('bestsell.vn', '/saas-ui/css/app.css', 'GET', makeMockEnv(undefined))).status, 200);
  assert.equal((await reqHost('bestsell.vn', '/favicon.ico', 'GET', makeMockEnv(undefined))).status, 200);
  console.log('PASS Section 3: trusted resolved asset header enforced on tenant_host & custom_domain (handleStatic + /favicon.ico, GET & HEAD)');
}

// =========================================================================
// 4. P1.1: Custom domains (shop, builder_site, studio, re_project, unknown, unverified)
// =========================================================================
{
  const ADMIN_BLOCKED = [
    '/saas-ui/tenant-admin',
    '/saas-ui/tenant-admin.html',
    '/saas-ui/platform-admin.html',
    '/saas-ui/auth.html',
    '/saas-ui/index.html',
    '/saas-ui/builder.html',
    '/admin',
    '/platform-admin',
  ];
  const customCases = [
    {
      host: 'shop-custom.example.com',
      checkRoot: false,
      allowed: [
        ['/saas-ui/shop.html', 'shop.html'],
        ['/saas-ui/js/shop-page.js', 'js/shop-page.js'],
        ['/saas-ui/css/app.css', 'css/app.css'],
        ['/assets/bestsell-favicon.png', 'assets/bestsell-favicon.png'],
      ],
      blockedExtra: ['/saas-ui/js/published-site.js', '/saas-ui/js/re-master-store.js'],
    },
    {
      host: 'site-custom.example.com',
      checkRoot: true,
      allowed: [
        ['/saas-ui/js/published-site.js', 'js/published-site.js'],
        ['/saas-ui/css/app.css', 'css/app.css'],
        ['/saas-ui/assets/docs/bestsell-brochure-sample.pdf', 'assets/docs/bestsell-brochure-sample.pdf'],
      ],
      blockedExtra: ['/saas-ui/shop.html', '/saas-ui/js/shop-page.js'],
    },
    {
      host: 'studio-custom.example.com',
      checkRoot: true,
      allowed: [
        ['/saas-ui/js/published-site.js', 'js/published-site.js'],
        ['/saas-ui/css/app.css', 'css/app.css'],
      ],
      blockedExtra: ['/saas-ui/shop.html', '/saas-ui/js/shop-page.js'],
    },
    {
      host: 're-custom.example.com',
      checkRoot: true,
      allowed: [
        ['/saas-ui/js/re-master-store.js', 'js/re-master-store.js'],
        ['/saas-ui/demos/re-master/re-master-page.js', 'demos/re-master/re-master-page.js'],
        ['/saas-ui/css/app.css', 'css/app.css'],
      ],
      blockedExtra: ['/saas-ui/shop.html', '/saas-ui/js/shop-page.js'],
    },
  ];

  for (const tc of customCases) {
    if (tc.checkRoot) {
      const rootRes = await reqHost(tc.host, '/', 'GET');
      assert.equal(rootRes.status, 200, `Root / must still serve 200 on ${tc.host}, got ${rootRes.status}`);
    }
    for (const method of ['GET', 'HEAD']) {
      for (const bad of [...ADMIN_BLOCKED, ...tc.blockedExtra]) {
        const r = await reqHost(tc.host, bad, method);
        assert.equal(r.status, 404, `Expected 404 on ${tc.host} ${method} ${bad}, got ${r.status}`);
        assert.equal(r.headers.get('X-BestSell-Resolved-Asset'), null);
      }
      for (const [reqPath, relFile] of tc.allowed) {
        const r = await reqHost(tc.host, reqPath, method);
        assert.equal(r.status, 200, `Expected 200 on ${tc.host} ${method} ${reqPath}, got ${r.status}`);
        assert.equal(r.headers.get('X-BestSell-Resolved-Asset'), null);
        if (method === 'GET') {
          assert.equal(sha256Buf(Buffer.from(await r.arrayBuffer())), sha256Buf(readFileSync(join(SAAS_ROOT, relFile))));
        }
      }
      const fav = await reqHost(tc.host, '/favicon.ico', method);
      assert.equal(fav.status, 200);
      assert.equal(fav.headers.get('X-BestSell-Resolved-Asset'), null);
    }
  }

  // Unknown target custom domain -> 404 for ALL static assets including css/assets/favicon
  for (const p of ['/saas-ui/css/app.css', '/saas-ui/assets/bestsell-favicon.png', '/favicon.ico', '/saas-ui/tenant-admin.html']) {
    for (const method of ['GET', 'HEAD']) {
      assert.equal((await reqHost('unknown-custom.example.com', p, method)).status, 404);
    }
  }

  // Unverified custom domain -> 404 HOST_NOT_FOUND (same as main)
  const unv = await reqHost('unverified-custom.example.com', '/saas-ui/css/app.css', 'GET');
  assert.equal(unv.status, 404);
  assert.equal((await unv.json()).code, 'HOST_NOT_FOUND');

  console.log('PASS Section 4: custom domains (shop, builder_site, studio, re_project, unknown, unverified) enforced on GET & HEAD');
}

// =========================================================================
// 5. Main host regression (existing routes 200 + intentional malformed % -> 404)
// =========================================================================
{
  for (const p of ['/saas-ui/tenant-admin', '/saas-ui/js/tenant-admin-page.js', '/saas-ui/js/shell.js']) {
    const r = await reqHost('bestsell.vn', p);
    assert.equal(r.status, 200, `Main host must still serve ${p} with 200, got ${r.status}`);
    assert.equal(r.headers.get('X-BestSell-Resolved-Asset'), null);
  }
  const badPct = await reqHost('bestsell.vn', '/saas-ui/assets/%');
  assert.equal(badPct.status, 404, 'Malformed percent-encoding on main host must return 404 (not 500)');
  console.log('PASS Section 5: main host routes intact + GET /saas-ui/assets/% returns 404');
}

// =========================================================================
// 6. Independent 337-file expected table sweep (NOT generated from code under test)
// =========================================================================
const expectedTable = JSON.parse(
  readFileSync(join(ROOT, 'scripts/fixtures/shop-static-allowlist-expected.json'), 'utf8')
);
const trackedFiles = execSync('git ls-files saas-ui/', { cwd: ROOT, encoding: 'utf8' })
  .trim()
  .split(/\r?\n/)
  .filter(Boolean)
  .sort();

const expectedKeys = Object.keys(expectedTable).sort();
assert.deepEqual(
  expectedKeys,
  trackedFiles.map((f) => '/' + f),
  'Independent expected table keys must match git ls-files saas-ui/ exactly (337 files)'
);

let shop200 = 0;
let shop404 = 0;
for (const file of trackedFiles) {
  const urlPath = '/' + file;
  const diskHash = sha256Buf(readFileSync(join(ROOT, file)));

  // Main host: 200 with exact disk SHA-256
  const mainRes = await reqHost('bestsell.vn', urlPath);
  assert.equal(mainRes.status, 200, `Main host failed for ${urlPath}: ${mainRes.status}`);
  assert.equal(mainRes.headers.get('X-BestSell-Resolved-Asset'), null);
  assert.equal(sha256Buf(Buffer.from(await mainRes.arrayBuffer())), diskHash, `Main SHA mismatch for ${urlPath}`);

  // Shop host: exact status from independent fixture table
  const expectedStatus = expectedTable[urlPath];
  const shopRes = await reqHost('coffee-shop.bestsell.vn', urlPath);
  assert.equal(shopRes.status, expectedStatus, `Shop host ${urlPath}: expected ${expectedStatus}, got ${shopRes.status}`);
  assert.equal(shopRes.headers.get('X-BestSell-Resolved-Asset'), null);
  if (expectedStatus === 200) {
    assert.equal(sha256Buf(Buffer.from(await shopRes.arrayBuffer())), diskHash, `Shop SHA mismatch for ${urlPath}`);
    shop200++;
  } else {
    shop404++;
  }
}

console.log(`PASS Section 6: independent 337-file fixture sweep — main 200 (100% SHA), shop 200=${shop200}, shop 404=${shop404}`);
console.log('ALL TENANT STATIC POLICY TESTS PASSED');
