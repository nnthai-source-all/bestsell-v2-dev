import {createSqliteD1Adapter} from './sqlite-d1-adapter.mjs';
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(process.argv[2] || process.cwd());
const worker = (await import(pathToFileURL(join(ROOT, "worker/index.js")))).default;
const { releaseSwitches } = await import(pathToFileURL(join(ROOT, "worker/shared/release-switches.js")));

const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys = ON;");
const drizzleDir = join(ROOT, "drizzle");
const journal = JSON.parse(readFileSync(join(drizzleDir, "meta/_journal.json"), "utf8"));
for (const { tag } of journal.entries) {
  db.exec(readFileSync(join(drizzleDir, tag + ".sql"), "utf8"));
}

const env = {
  DB: createSqliteD1Adapter(db),
  BESTSELL_OWNER_MOCVI_PASSWORD: "OwnerMocVi!AuthTest2026",
  BESTSELL_OWNER_AURASLEEP_PASSWORD: "OwnerAura!AuthTest2026",
  BESTSELL_EDITOR_MOCVI_PASSWORD: "EditorMocVi!AuthTest2026",
  BESTSELL_SALE1_MOCVI_PASSWORD: "Sale1MocVi!AuthTest2026",
  BESTSELL_SALE2_MOCVI_PASSWORD: "Sale2MocVi!AuthTest2026",
  BESTSELL_PLATFORM_ADMIN_PASSWORD: "PlatformAdmin!AuthTest2026",
};

const ORIGIN = "https://staging.bestsell.vn";

async function req(path, { method = "GET", cookie = null, body = null, ua = "Chrome-Desktop-Test/125", ip = "203.0.113.10", extraHeaders = {}, envOverride = null } = {}) {
  const headers = {
    Origin: ORIGIN,
    "User-Agent": ua,
    ...extraHeaders,
  };
  if (cookie) headers.Cookie = cookie;
  if (body !== null) headers["Content-Type"] = "application/json";
  const reqEnv = {
    ...env,
    __LOCAL_TEST_CLIENT_IP_RESOLVER: () => ip,
    ...(envOverride || {}),
  };
  return await worker.fetch(
    new Request(ORIGIN + path, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
    }),
    reqEnv,
    {}
  );
}

function cookieFrom(res) {
  const raw = res.headers.get("set-cookie") || "";
  return raw.split(";")[0];
}
async function login(email,password) {
  const response = await req("/api/auth/login",{method:"POST",body:{email,password}});
  assert.equal(response.status,200);
  return cookieFrom(response);
}
const owner = await login("owner.mocvi@staging.local",env.BESTSELL_OWNER_MOCVI_PASSWORD);
const admin = await login("admin@bestsell.local",env.BESTSELL_PLATFORM_ADMIN_PASSWORD);
const created = await req("/api/billing/invoices/create",{method:"POST",cookie:owner,body:{sku:"plan-starter-12m-v2"}});
assert.equal(created.status,201);
const {invoice} = await created.json();
assert.equal(invoice.amount_vnd,199000);
const approved = await req("/api/platform/reconciliation/approve",{method:"POST",cookie:admin,body:{invoiceId:invoice.id,bankRefCode:"QA-ANNUAL-STARTER",actualAmountVnd:199000}});
assert.equal(approved.status,200);
const overview = await (await req("/api/billing/overview",{cookie:owner})).json();
assert.equal(overview.subscription.planTier,"starter");
assert.equal(overview.credits.planRemaining,100);
console.log("PASS authenticated Worker API: create invoice, approve, verify owner entitlements and wallet.");

const tenant = invoice.tenant_id;
{
  const statusPath = "/api/account/site-status";
  assert.equal((await req(statusPath)).status, 401);
  async function assertSiteState(hasData, isLive, publicUrl = null) {
    const result = await req(statusPath + "?storeId=unrelated-shop", {cookie:owner});
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), {storeId:tenant, hasData, isLive, publicUrl, subdomain:null, customDomain:null});
  }
  db.exec("SAVEPOINT site_status_fixture");
  try {
    for (const table of ["staging_studio_pages", "tenant_products", "re_projects"]) {
      db.prepare("DELETE FROM " + table + " WHERE store_id=?").run(tenant);
    }
    await assertSiteState(false, false);
    const publicCatalog = "/api/public/catalog?storeId=" + encodeURIComponent(tenant);
    assert.equal((await req(publicCatalog)).status, 200);
    db.prepare("INSERT INTO tenant_store_settings(store_id,store_name,updated_at,bank_account_no,bank_bin,bank_account_name) VALUES (?, 'QA shop', CURRENT_TIMESTAMP, '0903178339','970436','HỒNG TỎ') ON CONFLICT(store_id) DO UPDATE SET bank_account_no=excluded.bank_account_no,bank_bin=excluded.bank_bin,bank_account_name=excluded.bank_account_name").run(tenant);
    assert.equal((await (await req(publicCatalog)).json()).settings.bank_account_no, "");
    db.prepare("UPDATE tenant_store_settings SET bank_account_no='0000000001', bank_account_name='QA shop' WHERE store_id=?").run(tenant);
    assert.equal((await (await req(publicCatalog)).json()).settings.bank_account_no, "");
    assert.equal((await req("/api/tenant/payment-settings", {method:"PUT", cookie:owner, body:{codEnabled:true, vietqrEnabled:true, showBankInFooter:true, bankBin:"970436", bankAccountNo:"0000000001", bankAccountName:"QA SHOP"}})).status, 200);
    assert.equal((await (await req(publicCatalog)).json()).settings.bank_account_no, "0000000001");

    const sku = "qa-site-status-product";
    db.prepare("INSERT INTO tenant_products (id, store_id, name, slug, status, created_at, updated_at) VALUES (?, ?, 'QA product', ?, 'hidden', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)").run(sku, tenant, sku);
    await assertSiteState(true, false);
    db.prepare("UPDATE tenant_products SET status='active' WHERE id=?").run(sku);
    await assertSiteState(true, true, "/saas-ui/shop.html?shop=" + tenant);
    db.prepare("DELETE FROM tenant_products WHERE id=?").run(sku);
    await assertSiteState(false, false);
    db.prepare("INSERT INTO staging_studio_pages VALUES (?, 'home', 'draft', '[]', CURRENT_TIMESTAMP)").run(tenant);
    await assertSiteState(true, false);
    db.prepare("INSERT INTO staging_studio_pages VALUES (?, 'home', 'published', '[]', CURRENT_TIMESTAMP)").run(tenant);
    await assertSiteState(true, true, "/sites/" + tenant + "/home");
    const original = [{id:"first", type:"hero", heading:"Nội dung gốc", media:{photos:["a.jpg", "b.jpg"]}}];
    const backup = await req("/api/studio/backups/home", {method:"POST", cookie:owner, body:{blocks:original}});
    assert.equal(backup.status, 200);
    const backupId = (await backup.json()).id;
    const restore = page => req("/api/studio/backups/" + page + "/restore", {method:"POST", cookie:owner, body:{backupId}});
    assert.equal((await restore("about")).status, 404);
    const restored = await restore("home");
    assert.equal(restored.status, 200);
    assert.deepEqual((await restored.json()).blocks, original);
    const draft = await req("/api/studio/draft/home", {cookie:owner});
    assert.deepEqual((await draft.json()).blocks, original);
    const published = await req("/api/studio/published/home", {cookie:owner});
    assert.deepEqual((await published.json()).blocks, []);
  } finally {
    db.exec("ROLLBACK TO site_status_fixture; RELEASE site_status_fixture");
  }
}

db.prepare("UPDATE tenant_credit_balances SET plan_credits_remaining=65 WHERE tenant_id=?").run(tenant);
db.prepare("UPDATE tenant_entitlements SET allow_custom_domain=1 WHERE tenant_id=?").run(tenant);
async function approveSku(sku, ref) {
  const created = await req("/api/billing/invoices/create", {method:"POST", cookie:owner, body:{sku}});
  assert.equal(created.status, 201);
  const {invoice} = await created.json();
  const approval = await req("/api/platform/reconciliation/approve", {method:"POST", cookie:admin,
    body:{invoiceId:invoice.id, bankRefCode:ref, actualAmountVnd:invoice.amount_vnd}});
  assert.equal(approval.status, 200);
}
await approveSku("plan-starter-12m-v2", "QA-RENEW");
assert.equal(db.prepare("SELECT allow_custom_domain FROM tenant_entitlements WHERE tenant_id=?").get(tenant).allow_custom_domain, 1);
await approveSku("plan-pro_agency-12m-v2", "QA-UPGRADE");
for (let read=0; read<2; read++) {
  const result = await (await req("/api/billing/overview",{cookie:owner})).json();
  assert.equal(result.credits.planRemaining,265);
  assert.equal(result.credits.planAllowance,300);
}
console.log("PASS renewal preserves custom access and upgrade credits only the 200 difference.");

const reservedPath = "/api/platform/reserved-subdomains";
const reserve = (label, tenantId, cookie=admin) => req(reservedPath,{method:"PUT",cookie,body:{label,tenantId}});
assert.equal((await reserve("spa",tenant,owner)).status,403);
for (const label of ["Administrator","admin-sale","test-admin","bestsell-vn","official-shop","xn--abc"]) {
  assert.equal((await reserve(label,tenant)).status,400,label);
}
assert.equal((await reserve("vip","missing-fixture")).status,404);
assert.equal((await reserve("SpA",tenant)).status,200);
const registry = await (await req(reservedPath,{cookie:admin})).json();
assert.equal(registry.items.find(row=>row.label==="spa").assigned_tenant_id,tenant);
assert.equal((await req(reservedPath,{method:"DELETE",cookie:admin,body:{label:"SPA"}})).status,200);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reserved_subdomains WHERE label='spa'").get().n,0);
console.log("PASS platform-only name grants, system exclusions, tenant validation and normalized revocation.");

const aura = await login("owner.aurasleep@staging.local",env.BESTSELL_OWNER_AURASLEEP_PASSWORD);
async function createProject(cookie,slug,label) {
  const response = await req("/api/re-projects",{method:"POST",cookie,body:{project:{slug,projectName:slug,publishAddressMode:"subdomain",publishSubdomain:label}}});
  assert.equal(response.status,201,await response.clone().text());
  return (await response.json()).projectId;
}
const publish = (cookie,id) => req("/api/re-projects/"+id+"/publish",{method:"POST",cookie});
db.prepare("INSERT INTO tenant_entitlements (tenant_id,plan_tier,max_premium_projects,updated_at,updated_by) VALUES ('aurasleep-demo','starter',3,datetime('now'),'qa') ON CONFLICT(tenant_id) DO UPDATE SET plan_tier='starter',max_premium_projects=3").run();
let grantId;
releaseSwitches.RE_SUBDOMAIN_CHANGES_OPEN = true;
try {
const firstId = await createProject(owner,"qa-domain-one","qa-shared");
const secondId = await createProject(aura,"qa-domain-two","qa-shared");
const responses = await Promise.all([publish(owner,firstId),publish(aura,secondId)]);
assert.deepEqual(responses.map(r=>r.status).sort(),[200,409],JSON.stringify(await Promise.all(responses.map(r=>r.clone().text()))));
await reserve("tea",tenant);
grantId = await createProject(owner,"qa-allowed","tea");
const deniedId = await createProject(aura,"qa-denied","tea");
assert.equal((await publish(aura,deniedId)).status,409);
assert.equal((await publish(owner,grantId)).status,200);
console.log("PASS competing storefront publications and tenant-specific short-name grant.");
} finally {
  releaseSwitches.RE_SUBDOMAIN_CHANGES_OPEN = false;
}
db.exec("SAVEPOINT project_status_fixture");
try {
  db.prepare("DELETE FROM staging_studio_pages WHERE store_id=?").run(tenant);
  db.prepare("DELETE FROM tenant_products WHERE store_id=?").run(tenant);
  db.prepare("UPDATE re_projects SET published_json=NULL WHERE store_id=? AND project_id<>?").run(tenant, grantId);
  const readStatus = async () => {
    const response = await req("/api/account/site-status", {cookie:owner});
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.equal((await readStatus()).publicUrl, "https://tea.bestsell.vn/");
  const site = db.prepare("SELECT site_id FROM re_projects WHERE project_id=?").get(grantId);
  db.prepare("INSERT INTO site_domains(domain, site_id, tenant_id, verification_token, expires_at, created_at, updated_at) VALUES ('qa-property.example.org', ?, ?, 'fixture', '2099-01-01', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)").run(site.site_id, tenant);
  assert.equal((await readStatus()).publicUrl, "https://tea.bestsell.vn/");
  db.prepare("UPDATE site_domains SET dns_status='verified', ssl_status='active' WHERE domain='qa-property.example.org'").run();
  const verified = await readStatus();
  assert.equal(verified.publicUrl, "https://qa-property.example.org/");
  assert.equal(verified.subdomain, "tea.bestsell.vn");
  assert.equal(verified.customDomain, "qa-property.example.org");
} finally {
  db.exec("ROLLBACK TO project_status_fixture; RELEASE project_status_fixture");
}


const managedCount = () => db.prepare("SELECT COUNT(*) AS n FROM site_domains WHERE tenant_id=? AND verification_token='bestsell-managed-subdomain'").get(tenant).n;
for (let i=managedCount();i<4;i++) {
  db.prepare("INSERT INTO site_domains(domain,site_id,tenant_id,verification_token,dns_status,expires_at,created_at,updated_at) VALUES(?,?,?,'bestsell-managed-subdomain','verified','2099-01-01','2020-01-01','2020-01-01')").run("fixture-"+i+".bestsell.vn","fixture-"+i,tenant);
}
const candidateA=await createProject(owner,"qa-last-a","qa-last-a");
const candidateB=await createProject(owner,"qa-last-b","qa-last-b");
releaseSwitches.RE_SUBDOMAIN_CHANGES_OPEN = true;
let lastSlot;
try {
  lastSlot=await Promise.all([publish(owner,candidateA),publish(owner,candidateB)]);
} finally {
  releaseSwitches.RE_SUBDOMAIN_CHANGES_OPEN = false;
}
assert.deepEqual(lastSlot.map(r=>r.status).sort(),[200,409]);
assert.equal(managedCount(),5);
const claimCustom = name => req("/api/re-projects/"+grantId+"/domains",{method:"POST",cookie:owner,body:{domain:name}});
for (let i=0;i<4;i++) assert.equal((await claimCustom("domain-"+i+".example.net")).status,201);
const customSlot=await Promise.all([claimCustom("last-a.example.net"),claimCustom("last-b.example.net")]);
assert.deepEqual(customSlot.map(r=>r.status).sort(),[201,403]);
db.prepare("UPDATE site_domains SET expires_at='2000-01-01' WHERE domain='domain-0.example.net'").run();
assert.equal((await claimCustom("replacement.example.net")).status,201);
console.log("PASS one tenant racing for final managed and custom domain slots; expired pending claims release quota.");

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const upload = () => req("/api/media", {method:"POST",cookie:owner,body:{dataBase64:png}});
const oversized = Buffer.from(png,"base64");
oversized.writeUInt32BE(10000,16);
for (const data of [Buffer.from(png,"base64").subarray(0,24), oversized]) {
  const rejected = await req("/api/media",{method:"POST",cookie:owner,body:{dataBase64:data.toString("base64")}});
  assert.equal(rejected.status,400);
  assert.match(await rejected.text(),/INVALID_IMAGE_FORMAT/);
}
assert.equal(db.prepare("SELECT count(*) AS n FROM media_assets WHERE tenant_id=?").get(tenant).n,0);

db.prepare("WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<3499) INSERT INTO media_assets(id,tenant_id,title,mime_type,size_bytes,data_base64,created_by,created_at) SELECT printf('%032x',i),?,'QA','image/png',68,?,'QA',datetime('now') FROM n").run(tenant,png);
const competing = await Promise.all([upload(),upload()]);
assert.deepEqual(competing.map(r=>r.status).sort(),[201,409]);
const accepted = await competing.find(r=>r.status===201).json();
const deleted = await req("/api/media/"+accepted.item.id,{method:"DELETE",cookie:owner});
assert.equal(deleted.status,200);
assert.equal((await upload()).status,201);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM media_assets WHERE tenant_id=?").get(tenant).n,3500);
console.log("PASS concurrent last media slot and reuse after deletion.");

db.prepare("UPDATE tenant_entitlements SET plan_tier='starter' WHERE tenant_id=?").run(tenant);
assert.equal((await upload()).status,409);
const afterDowngrade = await (await req("/api/media",{cookie:owner})).json();
assert.deepEqual(afterDowngrade.quota,{used:3500,limit:1000});
assert.equal((await publish(owner,grantId)).status,409);
assert.equal(managedCount(),5);
db.prepare("UPDATE tenant_entitlements SET plan_tier='pro_agency' WHERE tenant_id=?").run(tenant);
console.log("PASS invalid images consume no slots; downgrade preserves stored images and blocks new uploads.");

db.prepare("UPDATE billing_invoices SET approved_at=CASE WHEN plan_tier='pro_agency' THEN '2012-01-01T00:00:00Z' ELSE '2010-01-01T00:00:00Z' END WHERE tenant_id=?").run(tenant);
for (const path of ["/api/media", "/api/tenant/products?storeId="+encodeURIComponent(tenant)]) {
  const denied = await req(path, {method:"POST",cookie:owner,body:{}});
  assert.equal(denied.status,403);
  assert.match(await denied.text(),/PLAN_EXPIRED/);
  assert.equal((await req(path,{cookie:owner})).status,200);
}
console.log("PASS expired paid plan blocks media and product writes and still permits reads.");
