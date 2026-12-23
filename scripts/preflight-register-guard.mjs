#!/usr/bin/env node
// Read-only preflight check for register store-claim guard on a SQLite database.
// Prints ONLY aggregate counts and PASS/FAIL statuses — NEVER store IDs, emails, domains, or names.
import { DatabaseSync } from "node:sqlite";
import { OWNED_STORE_ID_TABLES, STORE_ID_IN_USE_EXISTS_SQL } from "../worker/shared/register-store-guard.js";
import { LEGACY_COMPAT_SHOP_HOSTS, isSupportedShopStoreId } from "../worker/shared/host-routing.js";

const dbPath = process.argv[2];
if (!dbPath) {
  console.error("Usage: node scripts/preflight-register-guard.mjs <path-to-sqlite-db>");
  process.exit(2);
}

const db = new DatabaseSync(dbPath, { readOnly: true });
try {
  // (a) Check every (table, column) in OWNED_STORE_ID_TABLES
  let presentPairs = 0;
  const missingPairs = [];
  for (const [tbl, col] of OWNED_STORE_ID_TABLES) {
    const tblRow = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(tbl);
    if (!tblRow) {
      missingPairs.push(`${tbl}.${col}(no_table)`);
      continue;
    }
    const cols = db.prepare(`PRAGMA table_info(${tbl})`).all();
    if (cols.some((c) => c.name === col)) {
      presentPairs++;
    } else {
      missingPairs.push(`${tbl}.${col}(no_column)`);
    }
  }
  const checkAOk = missingPairs.length === 0;
  console.log(`CHECK_A_SCHEMA_PAIRS=${checkAOk ? "PASS" : "FAIL"} (${presentPairs}/${OWNED_STORE_ID_TABLES.length})`);
  if (!checkAOk) console.log(`CHECK_A_MISSING_COUNT=${missingPairs.length}`);

  // (b) Prepare combined check statement
  let checkBOk = false;
  try {
    db.prepare(`SELECT 1 AS hit WHERE (${STORE_ID_IN_USE_EXISTS_SQL})`);
    checkBOk = true;
  } catch {
    checkBOk = false;
  }
  console.log(`CHECK_B_COMBINED_PREPARE=${checkBOk ? "PASS" : "FAIL"}`);

  // (c) Count store_ids (case-insensitive) with >1 distinct active tenant_owner user_id
  const multiOwnerRow = db.prepare(
    "SELECT COUNT(*) AS n FROM (" +
    "  SELECT LOWER(store_id) AS sid FROM store_memberships " +
    "  WHERE role = 'tenant_owner' AND status = 'active' " +
    "  GROUP BY LOWER(store_id) HAVING COUNT(DISTINCT user_id) > 1" +
    ")"
  ).get();
  console.log(`CHECK_C_MULTI_ACTIVE_OWNER_STORES=${multiOwnerRow.n}`);

  // (d) Count distinct store_id/tenant_id present in OWNED_STORE_ID_TABLES with NO active tenant_owner
  if (checkAOk) {
    const unionSql = OWNED_STORE_ID_TABLES
      .map(([tbl, col]) => `SELECT LOWER(${col}) AS sid FROM ${tbl} WHERE ${col} IS NOT NULL AND TRIM(${col}) <> ''`)
      .join(" UNION ");
    const orphanRow = db.prepare(
      `SELECT COUNT(*) AS n FROM (${unionSql}) all_s ` +
      "WHERE NOT EXISTS (" +
      "  SELECT 1 FROM store_memberships m " +
      "  WHERE LOWER(m.store_id) = all_s.sid AND m.role = 'tenant_owner' AND m.status = 'active'" +
      ")"
    ).get();
    console.log(`CHECK_D_STORES_WITHOUT_ACTIVE_OWNER=${orphanRow.n}`);
  } else {
    console.log("CHECK_D_STORES_WITHOUT_ACTIVE_OWNER=SKIPPED_MISSING_SCHEMA");
  }

  // (e) Count rows in site_domains / reserved_subdomains for legacy compat hosts/labels
  const legacyHosts = Object.keys(LEGACY_COMPAT_SHOP_HOSTS).map((h) => h.toLowerCase());
  const legacyLabels = Object.values(LEGACY_COMPAT_SHOP_HOSTS).map((l) => l.toLowerCase());
  const hostPlaceholders = legacyHosts.map(() => "?").join(",");
  const labelPlaceholders = legacyLabels.map(() => "?").join(",");
  const sdCount = db.prepare(`SELECT COUNT(*) AS n FROM site_domains WHERE LOWER(domain) IN (${hostPlaceholders})`).get(...legacyHosts).n;
  const rsCount = db.prepare(`SELECT COUNT(*) AS n FROM reserved_subdomains WHERE LOWER(label) IN (${labelPlaceholders}) OR LOWER(COALESCE(assigned_tenant_id, '')) IN (${labelPlaceholders})`).get(...legacyLabels, ...legacyLabels).n;
  console.log(`CHECK_E_LEGACY_SITE_DOMAINS_COUNT=${sdCount}`);
  console.log(`CHECK_E_LEGACY_RESERVED_SUBDOMAINS_COUNT=${rsCount}`);

  // (f) Count distinct store_ids in store_memberships / tenant_store_settings that do not satisfy shop-page storeId rule
  const storeRows = db.prepare(
    "SELECT DISTINCT LOWER(store_id) AS sid FROM store_memberships WHERE store_id IS NOT NULL AND TRIM(store_id) <> '' " +
    "UNION SELECT DISTINCT LOWER(store_id) AS sid FROM tenant_store_settings WHERE store_id IS NOT NULL AND TRIM(store_id) <> ''"
  ).all();
  const unsupportedCount = storeRows.filter((r) => !isSupportedShopStoreId(r.sid)).length;
  console.log(`CHECK_F_UNSUPPORTED_SHOP_STORE_IDS=${unsupportedCount}`);

  if (!checkAOk || !checkBOk) process.exit(1);
} finally {
  db.close();
}
