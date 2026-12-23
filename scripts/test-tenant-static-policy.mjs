import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, relative, resolve, sep } from 'node:path';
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

// Seed managed subdomain hosts (tenant_host): shop (no home), shop (with home), builder_site, studio, re_project
db.prepare(
  `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
   VALUES ('coffee-shop.bestsell.vn', 'shop-coffee-shop', 'coffee-shop', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
).run(now, now, now);

db.prepare(
  `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
   VALUES ('coffee-home.bestsell.vn', 'shop-coffee-home', 'coffee-home', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
).run(now, now, now);
db.prepare(
  `INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at)
   VALUES ('coffee-home', 'home', 'published', '[]', ?)`
).run(now);

db.prepare(
  `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
   VALUES ('izumi-site.bestsell.vn', 'site-izumi-tenant', 'izumi-tenant', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
).run(now, now, now);
db.prepare(
  `INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at)
   VALUES ('izumi-tenant', 'home', 'published', '[]', ?)`
).run(now);

db.prepare(
  `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
   VALUES ('studio-demo.bestsell.vn', 'studio-st-custom', 'st-custom', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
).run(now, now, now);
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
db.prepare(
  `INSERT INTO staging_site_routes (slug, site_id) VALUES ('re-custom-proj', ?)`
).run(reSiteId);
db.prepare(
  `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
   VALUES ('re-demo.bestsell.vn', ?, 're-tenant', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
).run(reSiteId, now, now, now);

// Seed custom domains (7 fixtures): shop w/ home, shop w/o home, site, studio, re_project, unknown, unverified
db.prepare(
  `INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at)
   VALUES ('custom-shop-home', 'home', 'published', '[]', ?)`
).run(now);

const customDomainSeeds = [
  ['shop-with-home.example.com', 'shop-custom-shop-home', 'custom-shop-home', 'tok-sh1', 'verified', 'active'],
  ['shop-no-home.example.com', 'shop-custom-shop-nohome', 'custom-shop-nohome', 'tok-sh2', 'verified', 'active'],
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

const d1 = createSqliteD1Adapter(db);
const env = { DB: d1, ASSETS: vpsLikeAssets, CSP_MODE: 'enforce' };
const sha256Buf = (buf) => createHash('sha256').update(buf).digest('hex');

async function reqHost(host, rawPath, method = 'GET', customEnv = env, targetWorker = worker) {
  return targetWorker.fetch(new Request(`https://${host}${rawPath}`, { method, headers: { Host: host } }), customEnv);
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
// 3. Trusted resolved asset header enforcement on tenant_host (handleStatic + /favicon.ico, GET & HEAD)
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

  for (const host of ['coffee-shop.bestsell.vn', 'shophongto.bestsell.vn']) {
    for (const method of ['GET', 'HEAD']) {
      assert.equal((await reqHost(host, '/saas-ui/css/app.css', method, makeMockEnv(undefined))).status, 404);
      assert.equal((await reqHost(host, '/favicon.ico', method, makeMockEnv(undefined))).status, 404);
      assert.equal((await reqHost(host, '/saas-ui/css/app.css', method, makeMockEnv('css/tokens.css'))).status, 404);
      assert.equal((await reqHost(host, '/favicon.ico', method, makeMockEnv('assets/bestsell-logo.png'))).status, 404);
      assert.equal((await reqHost(host, '/saas-ui/css/app.css', method, makeMockEnv('tenant-admin.html'))).status, 404);
      assert.equal((await reqHost(host, '/favicon.ico', method, makeMockEnv('tenant-admin.html'))).status, 404);
      assert.equal((await reqHost(host, '/saas-ui/css/app.css', method, makeMockEnv('css/app.css', 404))).status, 404);
      assert.equal((await reqHost(host, '/favicon.ico', method, makeMockEnv('assets/bestsell-favicon.png', 404))).status, 404);
      const okCss = await reqHost(host, '/saas-ui/css/app.css', method, makeMockEnv('css/app.css'));
      assert.equal(okCss.status, 200);
      assert.equal(okCss.headers.get('X-BestSell-Resolved-Asset'), null);
      const okFav = await reqHost(host, '/favicon.ico', method, makeMockEnv('assets/bestsell-favicon.png'));
      assert.equal(okFav.status, 200);
      assert.equal(okFav.headers.get('X-BestSell-Resolved-Asset'), null);
    }
  }
  assert.equal((await reqHost('bestsell.vn', '/saas-ui/css/app.css', 'GET', makeMockEnv(undefined))).status, 200);
  assert.equal((await reqHost('bestsell.vn', '/favicon.ico', 'GET', makeMockEnv(undefined))).status, 200);
  console.log('PASS Section 3: trusted resolved asset header enforced on tenant_host (handleStatic + /favicon.ico, GET & HEAD)');
}

// =========================================================================
// 4. Custom domain known debt + byte-for-byte equivalence vs main (status, Location, SHA-256, DB query count)
// =========================================================================
{
  // Known debt record (nợ đã biết, xem 138): verified custom domain serves /saas-ui/tenant-admin.html with 200 like main
  const debtRes = await reqHost('shop-no-home.example.com', '/saas-ui/tenant-admin.html', 'GET');
  assert.equal(debtRes.status, 200, 'Known debt (see 138): verified custom domain retains main behavior for /saas-ui/tenant-admin.html');
  assert.equal(debtRes.headers.get('X-BestSell-Resolved-Asset'), null);

  // Seed dedicated verified custom domain with non-prefix site_id + published home for P2.3 re_projects error test
  db.prepare(
    `INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at)
     VALUES ('unknown-home-tenant', 'home', 'published', '[]', ?)`
  ).run(now);
  db.prepare(
    `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
     VALUES ('unknown-home.example.com', 'unknown-home-site', 'unknown-home-tenant', 'tok-unk-home', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
  ).run(now, now, now);

  // Bản production trước khi có chính sách tệp tĩnh; xem 138, 141
  const CUSTOM_DOMAIN_BASELINE_REF = '0f83609b4d4a501c1ee953707fa1b226922ed6f9';
  try {
    execFileSync('git', ['cat-file', '-e', `${CUSTOM_DOMAIN_BASELINE_REF}^{commit}`], { cwd: ROOT, stdio: 'ignore' });
  } catch {
    throw new Error(
      `Missing baseline commit ${CUSTOM_DOMAIN_BASELINE_REF} in local git history (shallow clone?); cannot verify custom_domain equivalence.`
    );
  }

  // Materialize baseline worker into a temp directory for exact equivalence testing
  const tmpMainDir = mkdtempSync(join(tmpdir(), 'bestsell-baseline-worker-'));
  try {
    const mainWorkerFiles = execFileSync('git', ['ls-tree', '-r', '--name-only', CUSTOM_DOMAIN_BASELINE_REF, 'worker/'], { cwd: ROOT, encoding: 'utf8' })
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
    assert.ok(mainWorkerFiles.length > 0, `No worker/ files found at baseline ${CUSTOM_DOMAIN_BASELINE_REF}`);
    for (const f of mainWorkerFiles) {
      const dest = join(tmpMainDir, f);
      mkdirSync(dirname(dest), { recursive: true });
      const content = execFileSync('git', ['show', `${CUSTOM_DOMAIN_BASELINE_REF}:${f}`], { cwd: ROOT });
      writeFileSync(dest, content);
    }
    const mainWorker = (await import(pathToFileURL(join(tmpMainDir, 'worker/index.js')))).default;

    const makeCountingEnv = ({ failReProjects = false } = {}) => {
      const counter = { queries: 0, directReQueries: 0 };
      const wrapStmt = (stmt, sql) => {
        const isDirectRe = /\bFROM\s+re_projects\b/i.test(sql) && !/\bJOIN\b/i.test(sql);
        const runFail = async () => {
          counter.queries++;
          counter.directReQueries++;
          throw new Error('SIMULATED_RE_PROJECTS_ERR');
        };
        const runOk = (fn) => async () => {
          counter.queries++;
          if (isDirectRe) counter.directReQueries++;
          return fn();
        };
        return {
          bind(...args) {
            return wrapStmt(stmt.bind(...args), sql);
          },
          first: failReProjects && isDirectRe ? runFail : runOk(() => stmt.first()),
          all: failReProjects && isDirectRe ? runFail : runOk(() => stmt.all()),
          run: failReProjects && isDirectRe ? runFail : runOk(() => stmt.run()),
        };
      };
      const wrappedDb = {
        prepare(sql) {
          return wrapStmt(d1.prepare(sql), sql);
        },
        async batch(stmts) {
          counter.queries += stmts.length;
          return d1.batch(stmts);
        },
      };
      return { env: { DB: wrappedDb, ASSETS: vpsLikeAssets, CSP_MODE: 'enforce' }, counter };
    };

    const customHosts = [
      'shop-with-home.example.com',
      'shop-no-home.example.com',
      'site-custom.example.com',
      'studio-custom.example.com',
      're-custom.example.com',
      'unknown-custom.example.com',
      'unverified-custom.example.com',
    ];
    const customPaths = [
      '/',
      '/api/health',
      '/api/auth/me',
      '/saas-ui/tenant-admin.html',
      '/saas-ui/js/published-site.js',
      '/saas-ui/js/bds-page.js',
      '/bds',
      '/bds/en',
      '/admin',
      '/auth',
      '/billing',
      '/favicon.ico',
      '/saas-ui/css/app.css',
      '/saas-ui/assets/bestsell-favicon.png',
      '/sites/izumi-tenant/home',
      '/re-custom-proj',
    ];

    const hashRespBody = async (res, path) => {
      const buf = Buffer.from(await res.arrayBuffer());
      if (path === '/api/health' && buf.length > 0) {
        // /api/health embeds live new Date().toISOString() in "time"; normalize that field only
        const norm = buf.toString('utf8').replace(/"time":"[^"]+"/g, '"time":"<TS>"');
        return sha256Buf(Buffer.from(norm, 'utf8'));
      }
      return sha256Buf(buf);
    };

    let totalCells = 0;
    for (const host of customHosts) {
      for (const path of customPaths) {
        for (const method of ['GET', 'HEAD']) {
          const m = makeCountingEnv();
          const b = makeCountingEnv();
          const mainRes = await reqHost(host, path, method, m.env, mainWorker);
          const branchRes = await reqHost(host, path, method, b.env, worker);
          const mainHash = await hashRespBody(mainRes, path);
          const branchHash = await hashRespBody(branchRes, path);
          assert.equal(branchRes.status, mainRes.status, `Status mismatch ${host} ${method} ${path}`);
          assert.equal(branchRes.headers.get('location'), mainRes.headers.get('location'), `Location mismatch ${host} ${method} ${path}`);
          assert.equal(branchHash, mainHash, `Body SHA-256 mismatch ${host} ${method} ${path}`);
          assert.equal(b.counter.queries, m.counter.queries, `DB query count mismatch ${host} ${method} ${path}: branch=${b.counter.queries} main=${m.counter.queries}`);
          assert.equal(branchRes.headers.get('X-BestSell-Resolved-Asset'), null);
          totalCells++;
        }
      }
    }

    // Error case (P2.3 of 141): direct re_projects query throws on verified custom domain WITH published home
    for (const path of ['/', '/api/health', '/api/auth/me']) {
      for (const method of ['GET', 'HEAD']) {
        const m = makeCountingEnv({ failReProjects: true });
        const b = makeCountingEnv({ failReProjects: true });
        const mainRes = await reqHost('unknown-home.example.com', path, method, m.env, mainWorker);
        const branchRes = await reqHost('unknown-home.example.com', path, method, b.env, worker);
        const mainHash = await hashRespBody(mainRes, path);
        const branchHash = await hashRespBody(branchRes, path);
        if (path === '/' && method === 'GET') {
          assert.equal(mainRes.status, 200, 'Baseline GET / on custom domain with home must be 200');
          assert.equal(branchRes.status, 200, 'Current GET / on custom domain with home must be 200');
        }
        assert.equal(m.counter.directReQueries, 0, `Baseline direct re_projects query count must be 0 for ${method} ${path}`);
        assert.equal(b.counter.directReQueries, 0, `Current direct re_projects query count must be 0 for ${method} ${path}`);
        assert.equal(branchRes.status, mainRes.status, `Error-case status mismatch ${method} ${path}`);
        assert.equal(branchRes.headers.get('location'), mainRes.headers.get('location'));
        assert.equal(branchHash, mainHash, `Error-case SHA mismatch ${method} ${path}`);
        assert.equal(b.counter.queries, m.counter.queries, `Error-case DB query count mismatch ${method} ${path}`);
        totalCells++;
      }
    }
    console.log(`PASS Section 4: custom_domain equivalence vs baseline ${CUSTOM_DOMAIN_BASELINE_REF.slice(0, 7)} (${totalCells}/${totalCells} cells exact match: status, Location, SHA-256, DB query count, 0 direct re_projects queries) + known debt recorded`);
  } finally {
    rmSync(tmpMainDir, { recursive: true, force: true });
  }
}

// =========================================================================
// 5. tenant_host root (GET & HEAD) + every embedded local <script src> loads 200 on same host
// =========================================================================
{
  const extractLocalScripts = (html) => {
    const out = [];
    const re = /<script\b[^>]*\bsrc=["']([^"']+)["']/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const src = m[1].trim();
      if (/^https?:\/\//i.test(src) || src.startsWith('//')) continue;
      out.push(src);
    }
    return out;
  };

  const tenantTargets = [
    { host: 'coffee-shop.bestsell.vn', label: 'shop (no home)', expectRootStatus: 302 },
    { host: 'coffee-home.bestsell.vn', label: 'shop (with home)', expectRootStatus: 302 },
    { host: 'izumi-site.bestsell.vn', label: 'builder_site', expectRootStatus: 200 },
    { host: 'studio-demo.bestsell.vn', label: 'studio', expectRootStatus: 200 },
    { host: 're-demo.bestsell.vn', label: 're_project', expectRootStatus: 200 },
  ];

  const scriptSummary = [];
  for (const t of tenantTargets) {
    const headRoot = await reqHost(t.host, '/', 'HEAD');
    assert.equal(headRoot.status, t.expectRootStatus, `${t.label} HEAD / expected ${t.expectRootStatus}, got ${headRoot.status}`);
    const getRoot = await reqHost(t.host, '/', 'GET');
    assert.equal(getRoot.status, t.expectRootStatus, `${t.label} GET / expected ${t.expectRootStatus}, got ${getRoot.status}`);

    let pageUrl = `https://${t.host}/`;
    let htmlRes = getRoot;
    if (getRoot.status === 302) {
      const loc = getRoot.headers.get('location');
      assert.ok(loc, `${t.label} 302 missing Location`);
      const nextUrl = new URL(loc, pageUrl);
      assert.equal(nextUrl.host, t.host, `${t.label} redirect stayed on same host`);
      pageUrl = nextUrl.href;
      const headFinal = await reqHost(t.host, nextUrl.pathname + nextUrl.search, 'HEAD');
      assert.equal(headFinal.status, 200, `${t.label} HEAD ${nextUrl.pathname} expected 200`);
      htmlRes = await reqHost(t.host, nextUrl.pathname + nextUrl.search, 'GET');
      assert.equal(htmlRes.status, 200, `${t.label} GET ${nextUrl.pathname} expected 200`);
    }

    const html = await htmlRes.text();
    const scripts = extractLocalScripts(html);
    assert.ok(scripts.length > 0, `${t.label} HTML should reference at least 1 local script`);
    for (const src of scripts) {
      const resolvedUrl = new URL(src, pageUrl);
      for (const method of ['GET', 'HEAD']) {
        const sRes = await reqHost(t.host, resolvedUrl.pathname, method);
        assert.equal(
          sRes.status,
          200,
          `${t.label} embedded script ${resolvedUrl.pathname} (${method}) failed with ${sRes.status}`
        );
        assert.equal(sRes.headers.get('X-BestSell-Resolved-Asset'), null);
      }
    }
    scriptSummary.push(`${t.label}: ${scripts.length} scripts OK`);
  }
  console.log(`PASS Section 5: tenant_host root (GET & HEAD) + embedded scripts verified (${scriptSummary.join('; ')})`);
}

// =========================================================================
// 6. Main host regression (existing routes 200 + intentional malformed % -> 404)
// =========================================================================
{
  for (const p of ['/saas-ui/tenant-admin', '/saas-ui/js/tenant-admin-page.js', '/saas-ui/js/shell.js']) {
    const r = await reqHost('bestsell.vn', p);
    assert.equal(r.status, 200, `Main host must still serve ${p} with 200, got ${r.status}`);
    assert.equal(r.headers.get('X-BestSell-Resolved-Asset'), null);
  }
  const badPct = await reqHost('bestsell.vn', '/saas-ui/assets/%');
  assert.equal(badPct.status, 404, 'Malformed percent-encoding on main host must return 404 (not 500)');
  console.log('PASS Section 6: main host routes intact + GET /saas-ui/assets/% returns 404');
}

// =========================================================================
// 7. Independent 337-file expected table sweep (NOT generated from code under test)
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

  const mainRes = await reqHost('bestsell.vn', urlPath);
  assert.equal(mainRes.status, 200, `Main host failed for ${urlPath}: ${mainRes.status}`);
  assert.equal(mainRes.headers.get('X-BestSell-Resolved-Asset'), null);
  assert.equal(sha256Buf(Buffer.from(await mainRes.arrayBuffer())), diskHash, `Main SHA mismatch for ${urlPath}`);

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

console.log(`PASS Section 7: independent 337-file fixture sweep — main 200 (100% SHA), shop 200=${shop200}, shop 404=${shop404}`);
console.log('ALL TENANT STATIC POLICY TESTS PASSED');
