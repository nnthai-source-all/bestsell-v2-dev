import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";
import { createSqliteD1Adapter } from "./sqlite-d1-adapter.mjs";

const ROOT = resolve(process.argv[2] || process.cwd());
const drizzleDir = join(ROOT, "drizzle");
const journal = JSON.parse(readFileSync(join(drizzleDir, "meta/_journal.json"), "utf8"));

// 1. Real builder-templates.js library checks
{
  const src = readFileSync(join(ROOT, "saas-ui/js/builder-templates.js"), "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(src, sandbox);
  const lib = sandbox.window.BestSellBuilderTemplates;
  assert.equal(lib.detectIndustryFromPrompt(""), "all");
  assert.equal(lib.detectIndustryFromPrompt("coffee"), "all");
  assert.equal(lib.detectIndustryFromPrompt("abcxyz"), "all");
  assert.equal(lib.detectIndustryFromPrompt("spa"), "services");
  assert.equal(lib.detectIndustryFromPrompt("thời trang"), "ecommerce");
  assert.equal(lib.getByIndustry("all")[0].id, "re-horizon");
  assert.equal(lib.getByIndustry("ecommerce")[0].id, "ecom-hongto");
  console.log("PASS [1]: builder-templates.js detection and ordering verified.");
}

// 2. Old DB without industry column -> migration 0021 adds column cleanly
{
  const oldDb = new DatabaseSync(":memory:");
  oldDb.exec(readFileSync(join(drizzleDir, "0017_add_commerce_catalog.sql"), "utf8"));
  oldDb.exec(
    "INSERT INTO tenant_store_settings (store_id, store_name, updated_at) VALUES ('legacy-store', 'Legacy Store', '2026-01-01T00:00:00Z')"
  );
  oldDb.exec(readFileSync(join(drizzleDir, "0021_tenant_store_industry.sql"), "utf8"));
  const row = oldDb.prepare("SELECT industry FROM tenant_store_settings WHERE store_id='legacy-store'").get();
  assert.equal(row.industry, "");
  console.log("PASS [2]: Legacy DB migrates cleanly via 0021 with default empty industry.");
}

// 3. Full Worker API E2E: partial update, validation, isolation, reset safety, public catalog hygiene
const worker = (await import(pathToFileURL(join(ROOT, "worker/index.js")))).default;
const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys = ON;");
for (const { tag } of journal.entries) {
  db.exec(readFileSync(join(drizzleDir, tag + ".sql"), "utf8"));
}
const env = {
  DB: createSqliteD1Adapter(db),
  BESTSELL_OWNER_MOCVI_PASSWORD: "OwnerMocVi!IndTest2026",
  BESTSELL_OWNER_AURASLEEP_PASSWORD: "OwnerAura!IndTest2026",
  BESTSELL_EDITOR_MOCVI_PASSWORD: "EditorMocVi!IndTest2026",
  BESTSELL_SALE1_MOCVI_PASSWORD: "Sale1MocVi!IndTest2026",
  BESTSELL_SALE2_MOCVI_PASSWORD: "Sale2MocVi!IndTest2026",
  BESTSELL_PLATFORM_ADMIN_PASSWORD: "PlatformAdmin!IndTest2026",
};
const ORIGIN = "https://staging.bestsell.test";
async function req(path, { method = "GET", cookie = null, body = null } = {}) {
  const headers = { Origin: ORIGIN, "User-Agent": "IndTest/1.0" };
  if (cookie) headers.Cookie = cookie;
  if (body !== null) headers["Content-Type"] = "application/json";
  return await worker.fetch(
    new Request(ORIGIN + path, { method, headers, body: body !== null ? JSON.stringify(body) : undefined }),
    { ...env, __LOCAL_TEST_CLIENT_IP_RESOLVER: () => "203.0.113.31" },
    {}
  );
}
async function login(email, password) {
  const res = await req("/api/auth/login", { method: "POST", body: { email, password } });
  assert.equal(res.status, 200);
  return (res.headers.get("set-cookie") || "").split(";")[0];
}

const mocviOwner = await login("owner.mocvi@staging.local", env.BESTSELL_OWNER_MOCVI_PASSWORD);
const auraOwner = await login("owner.aurasleep@staging.local", env.BESTSELL_OWNER_AURASLEEP_PASSWORD);
const adminCookie = await login("admin@bestsell.local", env.BESTSELL_PLATFORM_ADMIN_PASSWORD);

// Default industry is empty string
const initGet = await (await req("/api/tenant/settings", { cookie: mocviOwner })).json();
assert.equal(initGet.settings.industry, "");

// Save store profile first
assert.equal((await req("/api/tenant/settings", {
  method: "PUT",
  cookie: mocviOwner,
  body: { storeName: "Mộc Vị Tea", hotline: "0908000111", themeColor: "#059669" },
})).status, 200);

// Invalid industry rejected
assert.equal((await req("/api/tenant/settings", {
  method: "PUT",
  cookie: mocviOwner,
  body: { industry: "all" },
})).status, 400);
assert.equal((await req("/api/tenant/settings", {
  method: "PUT",
  cookie: mocviOwner,
  body: { industry: "unknown_xyz" },
})).status, 400);

// Update only industry -> preserves profile fields
const saveInd = await req("/api/tenant/settings", {
  method: "PUT",
  cookie: mocviOwner,
  body: { industry: "services" },
});
assert.equal(saveInd.status, 200);
assert.equal((await saveInd.json()).industry, "services");

const afterMocvi = await (await req("/api/tenant/settings", { cookie: mocviOwner })).json();
assert.equal(afterMocvi.settings.industry, "services");
assert.equal(afterMocvi.settings.store_name, "Mộc Vị Tea");
assert.equal(afterMocvi.settings.hotline, "0908000111");
assert.equal(afterMocvi.settings.theme_color, "#059669");

// Cross-tenant isolation: AuraSleep stays empty / independent
assert.equal((await req("/api/tenant/settings?storeId=aurasleep-demo", { cookie: mocviOwner })).status, 403);
const saveAura = await req("/api/tenant/settings", {
  method: "PUT",
  cookie: auraOwner,
  body: { industry: "ecommerce" },
});
assert.equal(saveAura.status, 200);
assert.equal((await (await req("/api/tenant/settings", { cookie: mocviOwner })).json()).settings.industry, "services");
assert.equal((await (await req("/api/tenant/settings", { cookie: auraOwner })).json()).settings.industry, "ecommerce");

// Public catalog does NOT expose industry column
const pub = await (await req("/api/public/catalog?storeId=mocvi-farm")).json();
assert.equal(Object.prototype.hasOwnProperty.call(pub.settings, "industry"), false);

// Reset catalog on shophongto preserves saved industry
assert.equal((await req("/api/tenant/settings", {
  method: "PUT",
  cookie: adminCookie,
  body: { storeId: "shophongto", industry: "ecommerce" },
})).status, 200);
assert.equal((await req("/api/tenant/catalog/reset", {
  method: "POST",
  cookie: adminCookie,
  body: { storeId: "shophongto" },
})).status, 200);
const htAfter = await (await req("/api/tenant/settings?storeId=shophongto", { cookie: adminCookie })).json();
assert.equal(htAfter.settings.industry, "ecommerce");

console.log("PASS [3]: Worker tenant industry API, validation, isolation, public hygiene, and reset safety passed.");
