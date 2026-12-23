import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { createSqliteD1Adapter } from './sqlite-d1-adapter.mjs';

const ROOT = resolve(process.argv[2] || process.cwd());
const worker = (await import(pathToFileURL(join(ROOT, 'worker/index.js')))).default;
const { releaseSwitches, isReSubdomainChangesOpen } = await import(
  pathToFileURL(join(ROOT, 'worker/shared/release-switches.js'))
);

assert.equal(isReSubdomainChangesOpen(), false, 'RE_SUBDOMAIN_CHANGES_OPEN must default to false');

const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON;');
const drizzleDir = join(ROOT, 'drizzle');
const journal = JSON.parse(readFileSync(join(drizzleDir, 'meta/_journal.json'), 'utf8'));
for (const { tag } of journal.entries) {
  db.exec(readFileSync(join(drizzleDir, `${tag}.sql`), 'utf8'));
}

const sha256 = (t) => createHash('sha256').update(t).digest('hex');
const now = '2026-12-23T09:00:00.000Z';

const seedUser = db.prepare(
  'INSERT INTO users (id,email,alias,phone,organization_name,password_hash,platform_role,email_verified_at,mfa_enabled,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'
);
const seedMem = db.prepare(
  'INSERT INTO store_memberships (id,user_id,store_id,store_name,role,status,invited_by,created_at) VALUES (?,?,?,?,?,?,?,?)'
);
const seedSess = db.prepare('INSERT INTO staging_sessions VALUES (?,?,?,?,?,?,?,?,?)');

// Pro fixture tenant (mocvi-farm): owner + store_manager
seedUser.run('u-owner', 'owner@mocvi.test', 'Owner', '', 'MocVi', 'hash', 'user', now, 0, 'active', now, now);
seedUser.run('u-mgr', 'mgr@mocvi.test', 'Mgr', '', 'MocVi', 'hash', 'user', now, 0, 'active', now, now);
seedMem.run('m-owner', 'u-owner', 'mocvi-farm', 'MocVi', 'tenant_owner', 'active', 'seed', now);
seedMem.run('m-mgr', 'u-mgr', 'mocvi-farm', 'MocVi', 'store_manager', 'active', 'seed', now);

// Upgradable basic tenant (nova-land)
seedUser.run('u-nova', 'owner@nova.test', 'Nova', '', 'Nova', 'hash', 'user', now, 0, 'active', now, now);
seedMem.run('m-nova', 'u-nova', 'nova-land', 'Nova', 'tenant_owner', 'active', 'seed', now);

const tokOwner = '1'.repeat(64);
const tokMgr = '2'.repeat(64);
const tokNova = '3'.repeat(64);
seedSess.run(sha256(tokOwner), 'u-owner', 'owner@mocvi.test', 'Owner', 'tenant_owner', 'mocvi-farm', 'MocVi', now, '2099-01-01T00:00:00.000Z');
seedSess.run(sha256(tokMgr), 'u-mgr', 'mgr@mocvi.test', 'Mgr', 'store_manager', 'mocvi-farm', 'MocVi', now, '2099-01-01T00:00:00.000Z');
seedSess.run(sha256(tokNova), 'u-nova', 'owner@nova.test', 'Nova', 'tenant_owner', 'nova-land', 'Nova', now, '2099-01-01T00:00:00.000Z');

const env = {
  DB: createSqliteD1Adapter(db),
  ASSETS: {
    async fetch(req) {
      return new Response('<html><head><title>RE</title></head><body>ok</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    },
  },
};

const ORIGIN = 'https://bestsell.vn';
const call = (path, method = 'GET', token, body) =>
  worker.fetch(
    new Request(ORIGIN + path, {
      method,
      headers: {
        Host: 'bestsell.vn',
        ...(token ? { Cookie: 'bs_staging_sid=' + token } : {}),
        ...(method !== 'GET' ? { Origin: ORIGIN, 'Content-Type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env
  );

function snapshot() {
  return {
    siteDomains: db.prepare(
      'SELECT domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at FROM site_domains ORDER BY domain'
    ).all(),
    routes: db.prepare('SELECT slug, site_id FROM staging_site_routes ORDER BY slug').all(),
    projects: db.prepare('SELECT project_id, site_id, slug, published_json, published_at FROM re_projects ORDER BY project_id').all(),
  };
}

// Seed an existing published project with managed subdomain (izumi-like)
const existingProjectId = 'a'.repeat(32);
const existingSiteId = 'b'.repeat(32);
const initialPublished = JSON.stringify({
  slug: 'izumi-demo',
  projectName: 'Izumi V1',
  publishAddressMode: 'subdomain',
  publishSubdomain: 'izumi-demo',
});
db.prepare(
  'INSERT INTO re_projects (project_id, site_id, store_id, slug, draft_json, published_json, published_at, updated_at) VALUES (?,?,?,?,?,?,?,?)'
).run(existingProjectId, existingSiteId, 'mocvi-farm', 'izumi-demo', initialPublished, initialPublished, now, now);
db.prepare('INSERT INTO staging_site_routes (slug, site_id) VALUES (?,?)').run('izumi-demo', existingSiteId);
db.prepare(
  `INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
   VALUES ('izumi-demo.bestsell.vn', ?, 'mocvi-farm', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', ?, ?, ?)`
).run(existingSiteId, now, now, now);

// =========================================================================
// Case 1: Existing project with subdomain -> republish same subdomain => 200
// =========================================================================
{
  const putRes = await call('/api/re-projects/izumi-demo/draft', 'PUT', tokOwner, {
    project: { projectName: 'Izumi V2', publishAddressMode: 'subdomain', publishSubdomain: 'izumi-demo' },
  });
  assert.equal(putRes.status, 200);
  const pubRes = await call('/api/re-projects/izumi-demo/publish', 'POST', tokOwner);
  assert.equal(pubRes.status, 200, await pubRes.clone().text());
  const pubJson = await pubRes.json();
  assert.equal(pubJson.activeSubdomain, 'izumi-demo.bestsell.vn');
  assert.equal(pubJson.project.projectName, 'Izumi V2');
  const rows = db.prepare("SELECT domain FROM site_domains WHERE site_id = ? AND verification_token = 'bestsell-managed-subdomain'").all(existingSiteId);
  assert.deepEqual(rows.map((r) => r.domain), ['izumi-demo.bestsell.vn']);
  // Live host still serves 200
  const hostRes = await worker.fetch(new Request('https://izumi-demo.bestsell.vn/', { headers: { Host: 'izumi-demo.bestsell.vn' } }), env);
  assert.equal(hostRes.status, 200);
  console.log('PASS Case 1: republish same subdomain succeeds with updated content');
}

// =========================================================================
// Case 2: Pro tenant, project without subdomain -> publish subdomain => 409 (owner + store_manager)
// =========================================================================
{
  const createRes = await call('/api/re-projects', 'POST', tokOwner, {
    project: { slug: 'new-re-proj', projectName: 'New RE', publishAddressMode: 'subdomain', publishSubdomain: 'new-re-proj' },
  });
  assert.equal(createRes.status, 201);
  // Save draft explicitly in subdomain mode (draft save is NOT blocked)
  const draftRes = await call('/api/re-projects/new-re-proj/draft', 'PUT', tokOwner, {
    project: { projectName: 'New RE Draft', publishAddressMode: 'subdomain', publishSubdomain: 'new-re-proj' },
  });
  assert.equal(draftRes.status, 200);

  for (const [roleName, tok] of [['tenant_owner', tokOwner], ['store_manager', tokMgr]]) {
    const before = snapshot();
    const res = await call('/api/re-projects/new-re-proj/publish', 'POST', tok);
    assert.equal(res.status, 409, `${roleName} must get 409`);
    const j = await res.json();
    assert.equal(j.code, 'SUBDOMAIN_CHANGES_PAUSED');
    assert.deepEqual(snapshot(), before, `${roleName} rejected publish must leave DB completely unchanged`);
  }
  console.log('PASS Case 2: new RE subdomain claim blocked (409) for both tenant_owner and store_manager, 0 DB changes');
}

// =========================================================================
// Case 3: Project has subdomain X, draft changes to Y => 409, X intact & still served
// =========================================================================
{
  const draftRes = await call('/api/re-projects/izumi-demo/draft', 'PUT', tokOwner, {
    project: { projectName: 'Izumi Renamed', publishAddressMode: 'subdomain', publishSubdomain: 'izumi-newname' },
  });
  assert.equal(draftRes.status, 200);
  const before = snapshot();
  const res = await call('/api/re-projects/izumi-demo/publish', 'POST', tokOwner);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'SUBDOMAIN_CHANGES_PAUSED');
  assert.deepEqual(snapshot(), before, 'Rename attempt must leave site_domains, routes, published_json untouched');
  const hostRes = await worker.fetch(new Request('https://izumi-demo.bestsell.vn/', { headers: { Host: 'izumi-demo.bestsell.vn' } }), env);
  assert.equal(hostRes.status, 200);
  console.log('PASS Case 3: changing subdomain X -> Y blocked (409), X intact & still served');
}

// =========================================================================
// Case 4: Project has subdomain X, switch mode to subdirectory / custom_domain => 409, X intact
// =========================================================================
{
  for (const mode of ['subdirectory', 'custom_domain']) {
    const draftRes = await call('/api/re-projects/izumi-demo/draft', 'PUT', tokOwner, {
      project: { projectName: `Izumi ${mode}`, publishAddressMode: mode },
    });
    assert.equal(draftRes.status, 200);
    const before = snapshot();
    const res = await call('/api/re-projects/izumi-demo/publish', 'POST', tokOwner);
    assert.equal(res.status, 409, `Mode switch to ${mode} must be 409`);
    assert.equal((await res.json()).code, 'SUBDOMAIN_CHANGES_PAUSED');
    assert.deepEqual(snapshot(), before, `Mode switch to ${mode} must not delete X or update published_json`);
  }
  // Restore draft back to izumi-demo for later cases
  await call('/api/re-projects/izumi-demo/draft', 'PUT', tokOwner, {
    project: { projectName: 'Izumi V2', publishAddressMode: 'subdomain', publishSubdomain: 'izumi-demo' },
  });
  console.log('PASS Case 4: switching from subdomain X to subdirectory/custom_domain blocked (409), X intact');
}

// =========================================================================
// Case 5: Legacy pre-existing draft with publishSubdomain (seeded before lock) => 409
// =========================================================================
{
  const oldProjId = 'c'.repeat(32);
  const oldSiteId = 'd'.repeat(32);
  db.prepare(
    'INSERT INTO re_projects (project_id, site_id, store_id, slug, draft_json, updated_at) VALUES (?,?,?,?,?,?)'
  ).run(
    oldProjId,
    oldSiteId,
    'mocvi-farm',
    'legacy-draft-re',
    JSON.stringify({ slug: 'legacy-draft-re', projectName: 'Legacy Draft', publishAddressMode: 'subdomain', publishSubdomain: 'legacy-draft-re' }),
    '2026-12-01T00:00:00.000Z'
  );
  const before = snapshot();
  const res = await call('/api/re-projects/legacy-draft-re/publish', 'POST', tokOwner);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'SUBDOMAIN_CHANGES_PAUSED');
  assert.deepEqual(snapshot(), before);
  console.log('PASS Case 5: pre-existing draft with subdomain label blocked (409), 0 DB changes');
}

// =========================================================================
// Case 6: Upgrade plan from basic_1site to pro_agency then publish new subdomain => 409
// =========================================================================
{
  db.prepare(
    `INSERT INTO tenant_entitlements (tenant_id, plan_tier, max_premium_projects, max_pricing_rows, allow_custom_domain, allow_stacking_plan, allow_crm_routing, allow_bilingual_en, allow_ads_tracking, allow_quotes, updated_by, updated_at)
     VALUES ('nova-land', 'pro_agency', 5, 100, 1, 1, 1, 1, 1, 1, 'upgrade', ?)`
  ).run(now);
  const cr = await call('/api/re-projects', 'POST', tokNova, {
    project: { slug: 'nova-tower', projectName: 'Nova Tower', publishAddressMode: 'subdomain', publishSubdomain: 'nova-tower' },
  });
  assert.equal(cr.status, 201);
  const before = snapshot();
  const res = await call('/api/re-projects/nova-tower/publish', 'POST', tokNova);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'SUBDOMAIN_CHANGES_PAUSED');
  assert.deepEqual(snapshot(), before);
  console.log('PASS Case 6: newly upgraded Pro tenant still blocked (409) when claiming RE subdomain');
}

// =========================================================================
// Case 7: Two concurrent publish requests (one keeps name, one changes/claims) => exactly one 200 & one 409, site_domains intact
// =========================================================================
{
  // Prepare project A (izumi-demo -> keep same name) and project B (new-re-proj -> claim new name)
  await call('/api/re-projects/izumi-demo/draft', 'PUT', tokOwner, {
    project: { projectName: 'Izumi V3 Concurrent', publishAddressMode: 'subdomain', publishSubdomain: 'izumi-demo' },
  });
  // Seed an unrelated site_domains row to verify all 11 of its columns stay byte-identical
  db.prepare(
    `INSERT OR IGNORE INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at)
     VALUES ('unrelated-other.bestsell.vn', 'shop-other', 'other-tenant', 'bestsell-managed-subdomain', 'verified', 'active', 1, '2099-12-31T23:59:59.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
  ).run();
  // Compare ALL 11 columns of site_domains: ignore verified_at & updated_at ONLY for the republished row (izumi-demo.bestsell.vn);
  // all other rows must match on all 11 columns verbatim.
  const normalizeForRepublish = (rows) =>
    rows.map((r) =>
      r.domain === 'izumi-demo.bestsell.vn'
        ? { ...r, verified_at: '<republished>', updated_at: '<republished>' }
        : r
    );
  const domainsBefore = db.prepare(
    'SELECT domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at FROM site_domains ORDER BY domain'
  ).all();
  const [resKeep, resChange] = await Promise.all([
    call('/api/re-projects/izumi-demo/publish', 'POST', tokOwner),
    call('/api/re-projects/new-re-proj/publish', 'POST', tokOwner),
  ]);
  assert.equal(resKeep.status, 200);
  assert.equal(resChange.status, 409);
  assert.equal((await resChange.json()).code, 'SUBDOMAIN_CHANGES_PAUSED');
  const domainsAfter = db.prepare(
    'SELECT domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at FROM site_domains ORDER BY domain'
  ).all();
  assert.deepEqual(
    normalizeForRepublish(domainsAfter),
    normalizeForRepublish(domainsBefore),
    'Republished row may only refresh verified_at/updated_at; all other rows must match all 11 columns verbatim'
  );
  console.log('PASS Case 7: concurrent keep (200) vs change (409), site_domains intact (all 11 columns on other rows, only verified_at/updated_at on republished row)');
}

// =========================================================================
// Case 8: Lock open (in-process toggle) => behaves like main (claim, rename, remove all 200)
// =========================================================================
{
  releaseSwitches.RE_SUBDOMAIN_CHANGES_OPEN = true;
  try {
    assert.equal(isReSubdomainChangesOpen(), true);
    // Claim new subdomain -> 200
    const resClaim = await call('/api/re-projects/new-re-proj/publish', 'POST', tokOwner);
    assert.equal(resClaim.status, 200, await resClaim.clone().text());
    assert.equal((await resClaim.json()).activeSubdomain, 'new-re-proj.bestsell.vn');

    // Rename subdomain -> 200
    await call('/api/re-projects/new-re-proj/draft', 'PUT', tokOwner, {
      project: { projectName: 'New RE Renamed', publishAddressMode: 'subdomain', publishSubdomain: 'new-re-renamed' },
    });
    const resRen = await call('/api/re-projects/new-re-proj/publish', 'POST', tokOwner);
    assert.equal(resRen.status, 200, await resRen.clone().text());
    assert.equal((await resRen.json()).activeSubdomain, 'new-re-renamed.bestsell.vn');

    // Switch back to subdirectory -> 200 & managed row removed
    await call('/api/re-projects/new-re-proj/draft', 'PUT', tokOwner, {
      project: { projectName: 'New RE Subdir', publishAddressMode: 'subdirectory' },
    });
    const resSub = await call('/api/re-projects/new-re-proj/publish', 'POST', tokOwner);
    assert.equal(resSub.status, 200, await resSub.clone().text());
    assert.equal((await resSub.json()).activeSubdomain, null);
    const left = db.prepare("SELECT domain FROM site_domains WHERE domain LIKE 'new-re-%'").all();
    assert.equal(left.length, 0);
  } finally {
    releaseSwitches.RE_SUBDOMAIN_CHANGES_OPEN = false;
  }
  console.log('PASS Case 8: lock open restores main behavior (claim, rename, remove all 200)');
}

console.log('ALL RE SUBDOMAIN LOCK TESTS PASSED');
