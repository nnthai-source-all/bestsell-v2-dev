import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createSqliteD1Adapter } from './sqlite-d1-adapter.mjs';
import worker from '../worker/index.js';

const db = new DatabaseSync(':memory:');
const drizzleDir = join(process.cwd(), 'drizzle');
const journal = JSON.parse(readFileSync(join(drizzleDir, 'meta/_journal.json'), 'utf8'));
for (const { tag } of journal.entries) {
  db.exec(readFileSync(join(drizzleDir, `${tag}.sql`), 'utf8'));
}

// Seed 1 published RE project, 1 draft-only RE project, 1 published studio site, 1 draft-only studio site
db.prepare(
  "INSERT INTO re_projects (store_id, slug, draft_json, published_json, updated_at, published_at, project_id, site_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
).run('mocvi-farm', 'pub-re-seo', '{"projectName":"Pub"}', '{"projectName":"Pub"}', '2026-11-24T06:00:00Z', '2026-11-24T06:00:00Z', 'pid1', 'sid1');
db.prepare(
  "INSERT INTO re_projects (store_id, slug, draft_json, published_json, updated_at, published_at, project_id, site_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
).run('mocvi-farm', 'draft-only-re', '{"projectName":"Draft"}', null, '2026-11-24T06:00:00Z', null, 'pid2', 'sid2');
db.prepare(
  "INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at) VALUES (?, ?, ?, ?, ?)"
).run('store-seo-1', 'home', 'published', '[]', '2026-11-24T06:00:00Z');
db.prepare(
  "INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at) VALUES (?, ?, ?, ?, ?)"
).run('store-seo-1', 'contact', 'draft', '[]', '2026-11-24T06:00:00Z');

const d1 = createSqliteD1Adapter(db);

// 1. Staging default (ALLOW_PUBLIC_SEO_INDEX not set) -> strict Disallow: / + empty sitemap + X-Robots-Tag: noindex, nofollow
{
  const env = { DB: d1, CSP_MODE: 'enforce' };
  const rRobots = await worker.fetch(new Request('https://staging.example/robots.txt'), env);
  assert.equal(rRobots.status, 200);
  assert.equal(rRobots.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  const robotsText = await rRobots.text();
  assert.match(robotsText, /Disallow: \//);
  assert.doesNotMatch(robotsText, /Sitemap:/);

  const rMap = await worker.fetch(new Request('https://staging.example/sitemap.xml'), env);
  assert.equal(rMap.status, 200);
  assert.equal(rMap.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  const mapXml = await rMap.text();
  assert.ok(mapXml.includes('<urlset'));
  assert.ok(!mapXml.includes('pub-re-seo'), 'Staging sitemap must not leak URLs');
  assert.ok(!mapXml.includes('store-seo-1'), 'Staging sitemap must not leak studio URLs');

  const rPost = await worker.fetch(new Request('https://staging.example/robots.txt', { method: 'POST' }), env);
  assert.equal(rPost.status, 405);
}

// 2. Production SEO enabled (ALLOW_PUBLIC_SEO_INDEX=1) -> selective Disallow for admin/API + dynamic sitemap of published-only pages
{
  const env = { DB: d1, ALLOW_PUBLIC_SEO_INDEX: '1', CSP_MODE: 'enforce' };
  const rRobots = await worker.fetch(new Request('https://bestsell.example/robots.txt'), env);
  assert.equal(rRobots.status, 200);
  assert.equal(rRobots.headers.get('X-Robots-Tag'), null);
  const robotsText = await rRobots.text();
  assert.ok(robotsText.includes('Allow: /'));
  assert.ok(robotsText.includes('Disallow: /api/'));
  assert.ok(robotsText.includes('Disallow: /platform-admin'));
  assert.ok(robotsText.includes('Disallow: /saas-ui/builder.html'));
  assert.ok(robotsText.includes('Sitemap: https://bestsell.example/sitemap.xml'));

  const rMap = await worker.fetch(new Request('https://bestsell.example/sitemap.xml'), env);
  assert.equal(rMap.status, 200);
  assert.equal(rMap.headers.get('X-Robots-Tag'), null);
  const mapXml = await rMap.text();
  assert.ok(mapXml.includes('<loc>https://bestsell.example/</loc>'));
  assert.ok(mapXml.includes('<loc>https://bestsell.example/bds</loc>'));
  assert.ok(mapXml.includes('<loc>https://bestsell.example/pub-re-seo</loc>'));
  assert.ok(mapXml.includes('<loc>https://bestsell.example/sites/store-seo-1/home</loc>'));
  assert.ok(!mapXml.includes('draft-only-re'), 'Unpublished RE project must not appear in sitemap');
  assert.ok(!mapXml.includes('/sites/store-seo-1/contact'), 'Draft-only studio page must not appear in sitemap');
}

// 3. Static saas-ui pages: only the public marketing pages lose noindex, and only when SEO is enabled
{
  const ASSETS = { fetch: async () => new Response('<html></html>', { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex' } }) };
  const get = (env, path) => worker.fetch(new Request('https://bestsell.example' + path), env);
  const staging = { DB: d1, CSP_MODE: 'enforce', ASSETS };
  const prod = { ...staging, ALLOW_PUBLIC_SEO_INDEX: '1' };
  for (const path of ['/saas-ui/index.html', '/saas-ui/pricing.html', '/saas-ui/templates.html', '/saas-ui/showcase.html']) {
    assert.equal((await get(staging, path)).headers.get('X-Robots-Tag'), 'noindex, nofollow', path + ' must stay noindex on staging');
    assert.equal((await get(prod, path)).headers.get('X-Robots-Tag'), null, path + ' must be indexable when SEO is enabled');
  }
  for (const path of ['/saas-ui/auth.html', '/saas-ui/builder.html', '/saas-ui/tenant-admin.html', '/saas-ui/platform-admin.html', '/saas-ui/js/app.js']) {
    assert.equal((await get(prod, path)).headers.get('X-Robots-Tag'), 'noindex, nofollow', path + ' must always stay noindex');
  }
}

console.log('PASS: staging-safe and production /robots.txt & /sitemap.xml routes');
