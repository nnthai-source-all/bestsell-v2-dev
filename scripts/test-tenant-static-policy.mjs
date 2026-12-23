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
const { isAllowedTenantFinalStaticPath } = await import(
  pathToFileURL(join(ROOT, 'worker/shared/host-routing.js'))
);

const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON;');
const drizzleDir = join(ROOT, 'drizzle');
const journal = JSON.parse(readFileSync(join(drizzleDir, 'meta/_journal.json'), 'utf8'));
for (const { tag } of journal.entries) {
  db.exec(readFileSync(join(drizzleDir, `${tag}.sql`), 'utf8'));
}

const now = '2026-12-23T09:00:00.000Z';

// Seed a managed shop host, a builder_site host, and an re_project host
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

// Mirrors scripts/serve-vps.mjs ASSETS.fetch verbatim (decodeURIComponent, .html/index.html inference, resolve, X-BestSell-Resolved-Asset)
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

async function getRaw(host, rawPath) {
  return worker.fetch(new Request(`https://${host}${rawPath}`, { headers: { Host: host } }), env);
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
];

for (const host of ['shophongto.bestsell.vn', 'coffee-shop.bestsell.vn', 'izumi-site.bestsell.vn']) {
  for (const probe of BLOCKED_PROBES) {
    const res = await getRaw(host, probe);
    assert.equal(res.status, 404, `Expected 404 on ${host}${probe}, got ${res.status}`);
    assert.equal(res.headers.get('X-BestSell-Resolved-Asset'), null, 'Internal header must never leak');
  }
}
// Site host must also block /saas-ui/shop.html and shop-page.js
for (const p of ['/saas-ui/shop.html', '/saas-ui/js/shop-page.js']) {
  const res = await getRaw('izumi-site.bestsell.vn', p);
  assert.equal(res.status, 404, `Expected 404 on builder_site for ${p}, got ${res.status}`);
}
console.log(`PASS Section 1: all ${BLOCKED_PROBES.length} evasion probes return 404 across shop & builder_site hosts`);

// =========================================================================
// 2. Allowed files on shop host -> 200 with exact content & no internal header leak
// =========================================================================
const SHOP_ALLOWED_CHECKS = [
  ['/saas-ui/shop.html', 'shop.html'],
  ['/saas-ui/js/shop-page.js', 'js/shop-page.js'],
  ['/saas-ui/js/public-write.js', 'js/public-write.js'],
  ['/saas-ui/css/app.css', 'css/app.css'],
  ['/saas-ui/assets/bestsell-favicon.png', 'assets/bestsell-favicon.png'],
  ['/assets/bestsell-favicon.png', 'assets/bestsell-favicon.png'],
  ['/saas-ui/demos/sdvico/images/sea-40.jpg', 'demos/sdvico/images/sea-40.jpg'],
];
for (const [reqPath, relFile] of SHOP_ALLOWED_CHECKS) {
  const res = await getRaw('coffee-shop.bestsell.vn', reqPath);
  assert.equal(res.status, 200, `Expected 200 on shop host for ${reqPath}, got ${res.status}`);
  assert.equal(res.headers.get('X-BestSell-Resolved-Asset'), null);
  const body = Buffer.from(await res.arrayBuffer());
  const disk = readFileSync(join(SAAS_ROOT, relFile));
  assert.equal(sha256Buf(body), sha256Buf(disk), `Body mismatch for ${reqPath}`);
}
const favRes = await getRaw('coffee-shop.bestsell.vn', '/favicon.ico');
assert.equal(favRes.status, 200);
assert.equal(favRes.headers.get('X-BestSell-Resolved-Asset'), null);
console.log('PASS Section 2: allowed shop assets return 200 with exact content and zero header leaks');

// =========================================================================
// 3. Defense-in-depth: if ASSETS returns X-BestSell-Resolved-Asset pointing to disallowed file -> 404
// =========================================================================
{
  const poisonedEnv = {
    ...env,
    ASSETS: {
      async fetch() {
        return new Response('<html>SECRET ADMIN</html>', {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'X-BestSell-Resolved-Asset': 'tenant-admin.html',
          },
        });
      },
    },
  };
  const r = await worker.fetch(
    new Request('https://coffee-shop.bestsell.vn/saas-ui/css/app.css', {
      headers: { Host: 'coffee-shop.bestsell.vn' },
    }),
    poisonedEnv
  );
  assert.equal(r.status, 404, 'handleStatic must reject disallowed X-BestSell-Resolved-Asset with 404');
  console.log('PASS Section 3: defense-in-depth blocks disallowed X-BestSell-Resolved-Asset');
}

// =========================================================================
// 4. Main host unchanged for probes & all tracked saas-ui/ files
// =========================================================================
{
  for (const p of ['/saas-ui/tenant-admin', '/saas-ui/js/tenant-admin-page.js', '/saas-ui/js/shell.js']) {
    const r = await getRaw('bestsell.vn', p);
    assert.equal(r.status, 200, `Main host must still serve ${p} with 200, got ${r.status}`);
    assert.equal(r.headers.get('X-BestSell-Resolved-Asset'), null);
  }
}

// =========================================================================
// 5. Exhaustive sweep over EVERY file in git ls-files saas-ui/
// =========================================================================
const trackedFiles = execSync('git ls-files saas-ui/', { cwd: ROOT, encoding: 'utf8' })
  .trim()
  .split(/\r?\n/)
  .filter(Boolean);

const shopAllowed200 = [];
const shopBlocked404 = [];
const shopHostCtx = { kind: 'tenant_host', targetKind: 'shop', tenantId: 'coffee-shop' };

for (const file of trackedFiles) {
  const rel = file.slice('saas-ui/'.length);
  const urlPath = '/saas-ui/' + rel;
  const diskHash = sha256Buf(readFileSync(join(ROOT, file)));

  // Main host: must return 200 with exact disk SHA-256
  const mainRes = await getRaw('bestsell.vn', urlPath);
  assert.equal(mainRes.status, 200, `Main host failed for ${urlPath}: ${mainRes.status}`);
  assert.equal(mainRes.headers.get('X-BestSell-Resolved-Asset'), null);
  const mainHash = sha256Buf(Buffer.from(await mainRes.arrayBuffer()));
  assert.equal(mainHash, diskHash, `Main host SHA mismatch for ${urlPath}`);

  // Shop host: must return 200 iff allowed by final-path policy, else 404
  const expectedAllowed = isAllowedTenantFinalStaticPath(rel, shopHostCtx, { allowShopHtml: true });
  const shopRes = await getRaw('coffee-shop.bestsell.vn', urlPath);
  assert.equal(shopRes.headers.get('X-BestSell-Resolved-Asset'), null);
  if (expectedAllowed) {
    assert.equal(shopRes.status, 200, `Shop host should allow ${urlPath}, got ${shopRes.status}`);
    shopAllowed200.push(urlPath);
  } else {
    assert.equal(shopRes.status, 404, `Shop host must block ${urlPath}, got ${shopRes.status}`);
    shopBlocked404.push(urlPath);
  }
}

console.log(`PASS Section 5: exhaustive sweep of ${trackedFiles.length} saas-ui/ files — main 200 (100% SHA match), shop 200=${shopAllowed200.length}, shop 404=${shopBlocked404.length}`);
if (process.env.PRINT_SHOP_200_LIST === '1') {
  console.log('--- SHOP_200_LIST_START ---');
  for (const p of shopAllowed200) console.log(p);
  console.log('--- SHOP_200_LIST_END ---');
}
console.log('ALL TENANT STATIC POLICY TESTS PASSED');
