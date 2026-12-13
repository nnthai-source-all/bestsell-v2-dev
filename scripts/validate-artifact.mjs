import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const workerPath = resolve(projectRoot, "dist/server/index.js");
const manifestPath = resolve(projectRoot, "dist/.openai/hosting.json");
const migration0Path = resolve(projectRoot, "dist/.openai/drizzle/0000_init_staging_orders.sql");
const migration1Path = resolve(projectRoot, "dist/.openai/drizzle/0001_add_order_fulfillment.sql");
const migration2Path = resolve(projectRoot, "dist/.openai/drizzle/0002_add_studio_pages.sql");
const migration6Path = resolve(projectRoot, "dist/.openai/drizzle/0006_add_deal_engines.sql");
const migration7Path = resolve(projectRoot, "dist/.openai/drizzle/0007_add_site_domains.sql");
const migration8Path = resolve(projectRoot, "dist/.openai/drizzle/0008_add_media_assets.sql");
const migration9Path = resolve(projectRoot, "dist/.openai/drizzle/0009_add_routing_settings.sql");
const migration10Path = resolve(projectRoot, "dist/.openai/drizzle/0010_add_auth_v2_core.sql");
const migration11Path = resolve(projectRoot, "dist/.openai/drizzle/0011_add_auth_v2_p02_mfa_email_change.sql");
const migration12Path = resolve(projectRoot, "dist/.openai/drizzle/0012_add_tenant_entitlements.sql");
const migration13Path = resolve(projectRoot, "dist/.openai/drizzle/0013_add_glp_pages_and_versions.sql");
const builderPath = resolve(projectRoot, "dist/client/saas-ui/builder.html");
const journalPath = resolve(projectRoot, "dist/.openai/drizzle/meta/_journal.json");
const storefrontPath = resolve(projectRoot, "dist/client/saas-ui/demos/ecommerce/index.html");
const adminPath = resolve(projectRoot, "dist/client/saas-ui/tenant-admin.html");
const authPagePath = resolve(projectRoot, "dist/client/saas-ui/auth.html");
const accountPagePath = resolve(projectRoot, "dist/client/saas-ui/account.html");
const reStudioPath = resolve(projectRoot, "dist/client/saas-ui/re-master-admin.html");
const mediaHubPath = resolve(projectRoot, "dist/client/saas-ui/media.html");
const bdsPortalPath = resolve(projectRoot, "dist/client/saas-ui/bds.html");
const rePublicPath = resolve(projectRoot, "dist/client/saas-ui/demos/re-master/index.html");

const [source, manifestRaw, migration0Sql, migration1Sql, migration2Sql, migration6Sql, migration7Sql, migration8Sql, migration9Sql, migration10Sql, migration11Sql, migration12Sql, migration13Sql, journalRaw] = await Promise.all([
  readFile(workerPath, "utf8"),
  readFile(manifestPath, "utf8"),
  readFile(migration0Path, "utf8"),
  readFile(migration1Path, "utf8"),
  readFile(migration2Path, "utf8"),
  readFile(migration6Path, "utf8"),
  readFile(migration7Path, "utf8"),
  readFile(migration8Path, "utf8"),
  readFile(migration9Path, "utf8"),
  readFile(migration10Path, "utf8"),
  readFile(migration11Path, "utf8"),
  readFile(migration12Path, "utf8"),
  readFile(migration13Path, "utf8"),
  readFile(journalPath, "utf8"),
]);
await Promise.all([
  access(storefrontPath),
  access(adminPath),
  access(authPagePath),
  access(accountPagePath),
  access(builderPath),
  access(reStudioPath),
  access(mediaHubPath),
  access(bdsPortalPath),
  access(rePublicPath),
]);

const manifest = JSON.parse(manifestRaw);
assert.equal(manifest?.d1?.binding, "DB", "hosting.json must preserve d1.binding = DB");
assert.equal(manifest?.static, undefined, "Worker build must not define static in hosting.json");
assert.ok(manifest?.project_id, "hosting.json must preserve project_id");

const journal = JSON.parse(journalRaw);
assert.equal(journal?.dialect, "sqlite");
assert.ok(Array.isArray(journal?.entries) && journal.entries.length >= 15, "drizzle journal must list all 0000..0014 migrations");
assert.match(migration0Sql, /CREATE TABLE IF NOT EXISTS staging_orders/i);
assert.match(migration0Sql, /CREATE TABLE IF NOT EXISTS staging_sessions/i);
assert.match(migration1Sql, /ALTER TABLE staging_orders ADD COLUMN fulfillment_method/i);
assert.match(migration1Sql, /ALTER TABLE staging_orders ADD COLUMN shipping_fee_vnd/i);

assert.ok(journal.entries.some(entry => entry.tag === "0002_add_studio_pages"));
assert.match(migration2Sql, /CREATE TABLE staging_studio_pages/i);
assert.ok(journal.entries.some(entry => entry.tag === "0006_add_deal_engines"));
assert.match(migration6Sql, /CREATE TABLE deals/i);
assert.match(migration6Sql, /CREATE TABLE quotes/i);
assert.match(migration6Sql, /CREATE TABLE bookings/i);
assert.ok(journal.entries.some(entry => entry.tag === "0007_add_site_domains"));
assert.match(migration7Sql, /CREATE TABLE site_domains/i);
assert.ok(journal.entries.some(entry => entry.tag === "0008_add_media_assets"));
assert.match(migration8Sql, /CREATE TABLE media_assets/i);
assert.ok(journal.entries.some(entry => entry.tag === "0009_add_routing_settings"));
assert.match(migration9Sql, /CREATE TABLE IF NOT EXISTS tenant_routing_settings/i);
assert.ok(journal.entries.some(entry => entry.tag === "0010_add_auth_v2_core"));
assert.match(migration10Sql, /CREATE TABLE IF NOT EXISTS users/i);
assert.match(migration10Sql, /CREATE TABLE IF NOT EXISTS store_memberships/i);
assert.match(migration10Sql, /CREATE TABLE IF NOT EXISTS auth_tokens/i);
assert.match(migration10Sql, /CREATE TABLE IF NOT EXISTS auth_email_outbox/i);
assert.ok(journal.entries.some(entry => entry.tag === "0011_add_auth_v2_p02_mfa_email_change"));
assert.match(migration11Sql, /CREATE TABLE IF NOT EXISTS auth_security_tokens/i);
assert.ok(journal.entries.some(entry => entry.tag === "0012_add_tenant_entitlements"));
assert.match(migration12Sql, /CREATE TABLE IF NOT EXISTS tenant_entitlements/i);
assert.ok(journal.entries.some(entry => entry.tag === "0013_add_glp_pages_and_versions"));
assert.match(migration13Sql, /CREATE TABLE IF NOT EXISTS glp_pages/i);
assert.match(migration13Sql, /CREATE TABLE IF NOT EXISTS glp_page_locales/i);
assert.match(migration13Sql, /CREATE TABLE IF NOT EXISTS glp_page_versions/i);
assert.match(migration13Sql, /CREATE TABLE IF NOT EXISTS media_asset_rights/i);

assert.ok(journal.entries.some(entry => entry.tag === "0014_add_idempotency_keys"));
const idempotencySql = await readFile(resolve(projectRoot, "dist/.openai/drizzle/0014_add_idempotency_keys.sql"), "utf8");
assert.match(idempotencySql, /CREATE TABLE IF NOT EXISTS idempotency_keys/i);
const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const workerModule = await import(moduleUrl);
assert.equal(
  typeof workerModule.default?.fetch,
  "function",
  `${pathToFileURL(workerPath)} must export default.fetch`,
);

assert.ok(journal.entries.some(entry => entry.tag === "0018_plans_entitlements_and_quotas"));
assert.ok(journal.entries.some(entry => entry.tag === "0020_tenant_payment_settings"));
assert.ok(journal.entries.some(entry => entry.tag === "0021_tenant_store_industry"));
for (const { tag } of journal.entries) {
  await access(resolve(projectRoot, "dist/.openai/drizzle", tag + ".sql"));
}
console.log("Validated Worker, client assets and all " + journal.entries.length + " journaled migrations.");
