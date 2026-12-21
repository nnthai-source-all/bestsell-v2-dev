import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createSqliteD1Adapter } from "./sqlite-d1-adapter.mjs";

const ROOT = resolve(process.argv[2] || process.cwd());
const drizzleDir = join(ROOT, "drizzle");
const journal = JSON.parse(readFileSync(join(drizzleDir, "meta/_journal.json"), "utf8"));
const worker = (await import(pathToFileURL(join(ROOT, "worker/index.js")))).default;

const ORIGIN = "https://bestsell.example";
const EXPECTED_MSG = "Hệ thống thanh toán tạm thời chưa sẵn sàng. Vui lòng thử lại sau.";

function createFreshDb() {
  const rawDb = new DatabaseSync(":memory:");
  rawDb.exec("PRAGMA foreign_keys = ON;");
  for (const { tag } of journal.entries) {
    rawDb.exec(readFileSync(join(drizzleDir, `${tag}.sql`), "utf8"));
  }
  return rawDb;
}

async function seedSession(rawDb, { userId, email, role = "tenant_owner", platformRole = "user", storeId, storeName = storeId }) {
  const now = new Date().toISOString();
  const rawTok = `tok_${userId}_${"b".repeat(48)}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawTok));
  const tokHash = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
  rawDb.prepare(
    "INSERT OR IGNORE INTO users (id,email,alias,phone,organization_name,password_hash,platform_role,email_verified_at,mfa_enabled,mfa_secret,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,0,NULL,'active',?,?)"
  ).run(userId, email, storeName, "", storeName, "pbkdf2_placeholder", platformRole, now, now, now);
  rawDb.prepare(
    "INSERT OR IGNORE INTO store_memberships (id,user_id,store_id,store_name,role,status,invited_by,created_at) VALUES (?,?,?,?,?,'active','test',?)"
  ).run(`mem_${userId}_${storeId}`, userId, storeId, storeName, role, now);
  rawDb.prepare(
    "INSERT INTO staging_sessions VALUES (?,?,?,?,?,?,?,?,?)"
  ).run(tokHash, userId, email, storeName, role, storeId, storeName, now, "2099-01-01T00:00:00.000Z");
  return `bs_staging_sid=${rawTok}`;
}

function seedInvoice(rawDb, { id, tenantId, email = `${tenantId}@example.test`, status = "pending", amountVnd = 10000, creditsGrant = 100, planTier = null, durationMonths = 0, transferCode = `BS${id.slice(-6).toUpperCase()}` }) {
  const now = new Date().toISOString();
  rawDb.prepare(
    "INSERT INTO billing_invoices (id,tenant_id,user_email,shop_name,invoice_type,plan_tier,credits_grant,wallet_target,duration_months,amount_vnd,transfer_code,qr_url,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
  ).run(
    id, tenantId, email, tenantId, planTier ? "plan_renewal" : "topup", planTier, creditsGrant,
    planTier ? "plan" : "topup", durationMonths, amountVnd, transferCode, "https://qr.test", status, now, now
  );
}

async function fetchApi(env, path, { method = "GET", cookie = null, body = null } = {}) {
  const headers = { Origin: ORIGIN, "User-Agent": "BillingErrTest/1.0" };
  if (cookie) headers.Cookie = cookie;
  if (body !== null) headers["Content-Type"] = "application/json";
  return worker.fetch(new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  }), env);
}

async function captureConsoleErrors(fn) {
  const logs = [];
  const orig = console.error;
  console.error = (...args) => logs.push(args.map(a => String(a)).join(" "));
  try {
    const result = await fn();
    return { result, logs };
  } finally {
    console.error = orig;
  }
}

async function assertClean503(res, forbiddenFragments = []) {
  assert.equal(res.status, 503, `Expected 503, got ${res.status}`);
  const text = await res.text();
  const data = JSON.parse(text);
  assert.equal(data.ok, false);
  assert.equal(data.code, "BILLING_UNAVAILABLE");
  assert.equal(data.error, EXPECTED_MSG);
  assert.equal(data.credits, undefined, "503 response must not include credits");
  const lower = text.toLowerCase();
  for (const bad of ["tenant_credit_balances", "billing_invoices", "select ", "create table", "sqlite", ...forbiddenFragments]) {
    assert.ok(!lower.includes(bad.toLowerCase()), `503 body leaked internal text "${bad}": ${text}`);
  }
  return data;
}

// ---------------------------------------------------------------------------
// 1. Đọc số dư: không có hàng -> 0; có hàng 3 giá trị khác nhau; gói năm đọc lặp không cấp trùng
// ---------------------------------------------------------------------------
{
  const rawDb = createFreshDb();
  const d1 = createSqliteD1Adapter(rawDb);
  const env = { DB: d1 };
  const cookie = await seedSession(rawDb, { userId: "u1", email: "u1@example.test", storeId: "t_empty" });

  // 1a. No row, non-annual tenant -> 200 with three zeros
  const ov0 = await fetchApi(env, "/api/billing/overview", { cookie });
  assert.equal(ov0.status, 200);
  const ov0Data = await ov0.json();
  assert.equal(ov0Data.credits.planRemaining, 0);
  assert.equal(ov0Data.credits.planAllowance, 0);
  assert.equal(ov0Data.credits.topupRemaining, 0);

  // 1b. Row with 3 distinct values -> exact field names on overview & status
  const now = new Date().toISOString();
  rawDb.prepare(
    "INSERT INTO tenant_credit_balances (tenant_id,plan_credits_remaining,plan_credits_allowance,plan_reset_date,topup_credits_remaining,updated_at) VALUES ('t_empty',120,300,'2027-02-01T00:00:00.000Z',45,?)"
  ).run(now);
  seedInvoice(rawDb, { id: "inv_st_1", tenantId: "t_empty", transferCode: "BSST0001" });

  const ov1 = await fetchApi(env, "/api/billing/overview", { cookie });
  assert.equal(ov1.status, 200);
  const ov1Data = await ov1.json();
  assert.deepEqual(ov1Data.credits, {
    planRemaining: 120,
    planAllowance: 300,
    planResetDate: "2027-02-01T00:00:00.000Z",
    topupRemaining: 45,
  });

  const st1 = await fetchApi(env, "/api/billing/invoices/inv_st_1/status", { cookie });
  assert.equal(st1.status, 200);
  const st1Data = await st1.json();
  assert.deepEqual(st1Data.credits, {
    planCreditsRemaining: 120,
    planCreditsAllowance: 300,
    planResetDate: "2027-02-01T00:00:00.000Z",
    topupCreditsRemaining: 45,
  });

  // 1c. Active annual plan -> repeated overview calls do not double-grant
  const cookieAnn = await seedSession(rawDb, { userId: "u_ann", email: "ann@example.test", storeId: "t_ann" });
  rawDb.prepare(
    "INSERT INTO tenant_entitlements (tenant_id,plan_tier,max_premium_projects,max_pricing_rows,allow_custom_domain,allow_stacking_plan,allow_crm_routing,allow_bilingual_en,allow_ads_tracking,allow_quotes,updated_at) VALUES ('t_ann','pro_agency',3,60,1,1,1,1,1,1,?)"
  ).run(now);
  rawDb.prepare(
    "INSERT INTO billing_invoices (id,tenant_id,user_email,shop_name,invoice_type,plan_tier,credits_grant,wallet_target,duration_months,amount_vnd,transfer_code,qr_url,status,approved_by,approved_at,created_at,updated_at) VALUES ('inv_ann_1','t_ann','ann@example.test','t_ann','plan_renewal','pro_agency',0,'plan',12,4788000,'BSANN001','https://qr.test','approved','admin',?,?,?)"
  ).run(now, now, now);

  const ann1 = await (await fetchApi(env, "/api/billing/overview", { cookie: cookieAnn })).json();
  assert.equal(ann1.credits.planRemaining, 300);
  assert.equal(ann1.credits.planAllowance, 300);
  // Deduct 30, then call overview again in same period -> must stay 270 (no double-grant)
  rawDb.prepare("UPDATE tenant_credit_balances SET plan_credits_remaining = 270 WHERE tenant_id = 't_ann'").run();
  const ann2 = await (await fetchApi(env, "/api/billing/overview", { cookie: cookieAnn })).json();
  assert.equal(ann2.credits.planRemaining, 270);
  assert.equal(ann2.credits.planAllowance, 300);

  console.log("PASS [1]: Balance read happy paths (empty->0, distinct fields on overview & status, annual idempotency) verified.");
}

// ---------------------------------------------------------------------------
// 2. Lỗi đọc bất đồng bộ qua VIEW trỏ nguồn giả (non-annual tenant, tới đúng SELECT W:3839)
// ---------------------------------------------------------------------------
{
  const rawDb = createFreshDb();
  const baseD1 = createSqliteD1Adapter(rawDb);
  const cookie = await seedSession(rawDb, { userId: "u_vw", email: "vw@example.test", storeId: "t_vw" });
  seedInvoice(rawDb, { id: "inv_vw_1", tenantId: "t_vw", transferCode: "BSVW0001" });

  // Replace tenant_credit_balances table with a broken VIEW pointing to a missing source
  rawDb.exec("DROP TABLE tenant_credit_balances;");
  rawDb.exec("CREATE VIEW tenant_credit_balances AS SELECT * FROM missing_fake_wallet_src;");

  let selectHits = 0;
  const trackedDb = {
    prepare(sql) {
      if (sql.includes("SELECT * FROM tenant_credit_balances WHERE tenant_id = ? LIMIT 1")) selectHits++;
      return baseD1.prepare(sql);
    },
    batch(stmts) { return baseD1.batch(stmts); },
    exec(sql) { return baseD1.exec(sql); },
  };
  const env = { DB: trackedDb };

  const { result: rOv, logs: logsOv } = await captureConsoleErrors(() => fetchApi(env, "/api/billing/overview", { cookie }));
  await assertClean503(rOv, ["missing_fake_wallet_src"]);
  assert.equal(selectHits, 1, "overview must reach SELECT W:3839");
  assert.equal(logsOv.length, 1, "overview async read error must log exactly once");

  const { result: rSt, logs: logsSt } = await captureConsoleErrors(() => fetchApi(env, "/api/billing/invoices/inv_vw_1/status", { cookie }));
  await assertClean503(rSt, ["missing_fake_wallet_src"]);
  assert.equal(selectHits, 2, "status must reach SELECT W:3839");
  assert.equal(logsSt.length, 1, "status async read error must log exactly once");

  console.log("PASS [2]: Async read failure via broken VIEW reaches SELECT W:3839, returns clean 503 on both overview & status, logs once each.");
}

// ---------------------------------------------------------------------------
// 3. Lỗi đọc đồng bộ ở prepare() đúng câu SELECT W:3839
// ---------------------------------------------------------------------------
{
  const rawDb = createFreshDb();
  const baseD1 = createSqliteD1Adapter(rawDb);
  const cookie = await seedSession(rawDb, { userId: "u_sy", email: "sy@example.test", storeId: "t_sy" });
  seedInvoice(rawDb, { id: "inv_sy_1", tenantId: "t_sy", transferCode: "BSSY0001" });

  let targetPrepareHits = 0;
  const syncThrowDb = {
    prepare(sql) {
      if (sql === "SELECT * FROM tenant_credit_balances WHERE tenant_id = ? LIMIT 1") {
        targetPrepareHits++;
        throw new Error("SYNC_PREPARE_BOOM_SECRET_TOKEN");
      }
      return baseD1.prepare(sql);
    },
    batch(stmts) { return baseD1.batch(stmts); },
    exec(sql) { return baseD1.exec(sql); },
  };
  const env = { DB: syncThrowDb };

  const { result: rOv, logs: logsOv } = await captureConsoleErrors(() => fetchApi(env, "/api/billing/overview", { cookie }));
  await assertClean503(rOv, ["SYNC_PREPARE_BOOM_SECRET_TOKEN"]);
  assert.equal(targetPrepareHits, 1);
  assert.equal(logsOv.length, 1);

  const { result: rSt, logs: logsSt } = await captureConsoleErrors(() => fetchApi(env, "/api/billing/invoices/inv_sy_1/status", { cookie }));
  await assertClean503(rSt, ["SYNC_PREPARE_BOOM_SECRET_TOKEN"]);
  assert.equal(targetPrepareHits, 2);
  assert.equal(logsSt.length, 1);

  console.log("PASS [3]: Sync prepare() throw on exact balance SELECT returns clean 503 on both overview & status, logs once each.");
}

// ---------------------------------------------------------------------------
// 4. Lỗi batch cấp tháng bị từ chối ở W:3836 (04_codex_review P1.3)
// ---------------------------------------------------------------------------
{
  const rawDb = createFreshDb();
  const baseD1 = createSqliteD1Adapter(rawDb);
  const now = new Date().toISOString();
  const cookie = await seedSession(rawDb, { userId: "u_bt", email: "bt@example.test", storeId: "t_bt" });
  rawDb.prepare(
    "INSERT INTO tenant_entitlements (tenant_id,plan_tier,max_premium_projects,max_pricing_rows,allow_custom_domain,allow_stacking_plan,allow_crm_routing,allow_bilingual_en,allow_ads_tracking,allow_quotes,updated_at) VALUES ('t_bt','starter',1,6,0,0,0,0,0,1,?)"
  ).run(now);
  rawDb.prepare(
    "INSERT INTO billing_invoices (id,tenant_id,user_email,shop_name,invoice_type,plan_tier,credits_grant,wallet_target,duration_months,amount_vnd,transfer_code,qr_url,status,approved_by,approved_at,created_at,updated_at) VALUES ('inv_bt_1','t_bt','bt@example.test','t_bt','plan_renewal','starter',0,'plan',12,1788000,'BSBT0001','https://qr.test','approved','admin',?,?,?)"
  ).run(now, now, now);

  let batchCalls = 0;
  const batchFailDb = {
    prepare(sql) { return baseD1.prepare(sql); },
    async batch() {
      batchCalls++;
      throw new Error("MONTHLY_BATCH_REJECT_SECRET");
    },
    exec(sql) { return baseD1.exec(sql); },
  };
  const env = { DB: batchFailDb };

  const { result: rOv, logs } = await captureConsoleErrors(() => fetchApi(env, "/api/billing/overview", { cookie }));
  await assertClean503(rOv, ["MONTHLY_BATCH_REJECT_SECRET"]);
  assert.equal(batchCalls, 1);
  assert.equal(logs.length, 1);

  console.log("PASS [4]: Rejected monthly grant batch at W:3836 returns clean 503 BILLING_UNAVAILABLE and logs once.");
}

// ---------------------------------------------------------------------------
// 5. Phiếu vắng hoặc khác tenant -> 404, không đọc ví
// ---------------------------------------------------------------------------
{
  const rawDb = createFreshDb();
  const baseD1 = createSqliteD1Adapter(rawDb);
  const cookieA = await seedSession(rawDb, { userId: "u_a", email: "a@example.test", storeId: "t_a" });
  seedInvoice(rawDb, { id: "inv_b_only", tenantId: "t_b", transferCode: "BSB00001" });

  let balanceSelectHits = 0;
  const guardDb = {
    prepare(sql) {
      if (sql.includes("SELECT * FROM tenant_credit_balances")) balanceSelectHits++;
      return baseD1.prepare(sql);
    },
    batch(s) { return baseD1.batch(s); },
    exec(s) { return baseD1.exec(s); },
  };
  const env = { DB: guardDb };

  const rMissing = await fetchApi(env, "/api/billing/invoices/inv_does_not_exist/status", { cookie: cookieA });
  assert.equal(rMissing.status, 404);
  const rOther = await fetchApi(env, "/api/billing/invoices/inv_b_only/status", { cookie: cookieA });
  assert.equal(rOther.status, 404);
  assert.equal(balanceSelectHits, 0, "404 invoice status must never query tenant_credit_balances");

  console.log("PASS [5]: Missing or cross-tenant invoice returns 404 without querying balance table.");
}

// ---------------------------------------------------------------------------
// 6. Chặn run của CREATE TABLE IF NOT EXISTS billing_invoices ở lần gọi 1 và lần gọi 2 (hai test riêng)
// ---------------------------------------------------------------------------
for (const failOnCall of [1, 2]) {
  const rawDb = createFreshDb();
  const baseD1 = createSqliteD1Adapter(rawDb);
  const cookie = await seedSession(rawDb, { userId: `u_ddl${failOnCall}`, email: `ddl${failOnCall}@example.test`, storeId: `t_ddl${failOnCall}` });

  let createTableHits = 0;
  let balanceSelectHits = 0;
  const ddlFailDb = {
    prepare(sql) {
      if (sql.includes("SELECT * FROM tenant_credit_balances")) balanceSelectHits++;
      const stmt = baseD1.prepare(sql);
      if (sql.startsWith("CREATE TABLE IF NOT EXISTS billing_invoices")) {
        return {
          ...stmt,
          bind(...args) { return stmt.bind(...args); },
          async run() {
            createTableHits++;
            if (createTableHits === failOnCall) {
              throw new Error(`DDL_FAIL_ON_CALL_${failOnCall}_SECRET`);
            }
            return stmt.run();
          },
        };
      }
      return stmt;
    },
    batch(s) { return baseD1.batch(s); },
    exec(s) { return baseD1.exec(s); },
  };
  const env = { DB: ddlFailDb };

  const { result: res, logs } = await captureConsoleErrors(() => fetchApi(env, "/api/billing/overview", { cookie }));
  await assertClean503(res, [`DDL_FAIL_ON_CALL_${failOnCall}_SECRET`]);
  assert.equal(createTableHits, failOnCall);
  assert.equal(balanceSelectHits, 0, `Balance SELECT must not run when DDL fails on call ${failOnCall}`);
  assert.equal(logs.length, 1, `DDL failure on call ${failOnCall} must log exactly once (no double log)`);
  assert.ok(logs[0].includes("[billing_invoices] Table auto-migration error"), `DDL failure log on call ${failOnCall} must include [billing_invoices] Table auto-migration error: ${logs[0]}`);
  assert.ok(logs[0].includes(`DDL_FAIL_ON_CALL_${failOnCall}_SECRET`), `DDL failure log on call ${failOnCall} must include underlying error cause: ${logs[0]}`);
  if (failOnCall === 1) {
    assert.ok(!logs[0].includes("tenant="), `Call 1 (before auth) must not claim a tenant in log: ${logs[0]}`);
  } else {
    assert.ok(logs[0].includes(`tenant=t_ddl${failOnCall}`), `Call 2 (inside getTenantCreditBalances) must include tenant=t_ddl${failOnCall} in log: ${logs[0]}`);
  }
}
console.log("PASS [6]: Blocking CREATE TABLE billing_invoices on 1st call (W:4563, no tenant) and 2nd call (W:3827, with tenant=t_ddl2) both return clean 503, skip SELECT, and log once.");

// ---------------------------------------------------------------------------
// 7. Webhook: DB sạch không khóa -> 503 WEBHOOK_NOT_CONFIGURED + tạo schema; DDL lỗi -> 503 BILLING_UNAVAILABLE
// ---------------------------------------------------------------------------
{
  const cleanDb = new DatabaseSync(":memory:");
  const rOk = await fetchApi({ DB: createSqliteD1Adapter(cleanDb) }, "/api/billing/webhook", {
    method: "POST",
    body: { content: "BS123456", transferAmount: 10000 },
  });
  assert.equal(rOk.status, 503);
  const dOk = await rOk.json();
  assert.equal(dOk.code, "WEBHOOK_NOT_CONFIGURED");
  assert.ok(cleanDb.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='billing_invoices'").get());
  assert.ok(cleanDb.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='tenant_credit_balances'").get());

  const brokenD1 = {
    prepare(sql) {
      if (sql.startsWith("CREATE TABLE IF NOT EXISTS billing_invoices")) {
        return { async run() { throw new Error("WEBHOOK_DDL_BROKEN_SECRET"); } };
      }
      return createSqliteD1Adapter(cleanDb).prepare(sql);
    },
  };
  const { result: rErr, logs } = await captureConsoleErrors(() => fetchApi({ DB: brokenD1 }, "/api/billing/webhook", {
    method: "POST",
    body: { content: "BS123456", transferAmount: 10000 },
  }));
  await assertClean503(rErr, ["WEBHOOK_DDL_BROKEN_SECRET"]);
  assert.equal(logs.length, 1);

  console.log("PASS [7]: Webhook returns 503 WEBHOOK_NOT_CONFIGURED on healthy DB (and creates tables), or clean 503 BILLING_UNAVAILABLE when DDL fails.");
}

// ---------------------------------------------------------------------------
// 8. Request chưa đăng nhập khi DDL lỗi -> 503 BILLING_UNAVAILABLE (không phải 500 hay 401)
// ---------------------------------------------------------------------------
{
  const rawDb = createFreshDb();
  const baseD1 = createSqliteD1Adapter(rawDb);
  const brokenD1 = {
    prepare(sql) {
      if (sql.startsWith("CREATE TABLE IF NOT EXISTS billing_invoices")) {
        return { async run() { throw new Error("UNAUTH_DDL_SECRET"); } };
      }
      return baseD1.prepare(sql);
    },
  };
  const { result: res, logs } = await captureConsoleErrors(() => fetchApi({ DB: brokenD1 }, "/api/billing/overview"));
  await assertClean503(res, ["UNAUTH_DDL_SECRET"]);
  assert.equal(logs.length, 1);

  console.log("PASS [8]: Unauthenticated /api/billing/overview when DDL fails returns clean 503 BILLING_UNAVAILABLE (not 500/401) and logs once.");
}

// ---------------------------------------------------------------------------
// 9. Platform Admin: 3 đường ghi dừng 503 (không đổi phiếu/ví), 2 danh sách đọc vẫn 200 (log 1 lần)
// ---------------------------------------------------------------------------
{
  const rawDb = createFreshDb();
  const baseD1 = createSqliteD1Adapter(rawDb);
  const adminCookie = await seedSession(rawDb, {
    userId: "u_padmin",
    email: "padmin@example.test",
    role: "platform_admin",
    platformRole: "platform_admin",
    storeId: "bestsell-platform",
    storeName: "BestSell Platform HQ",
  });
  await seedSession(rawDb, { userId: "u_t1", email: "t1@example.test", storeId: "t_plat_1", storeName: "Shop One" });
  seedInvoice(rawDb, { id: "inv_p1", tenantId: "t_plat_1", amountVnd: 10000, creditsGrant: 100, transferCode: "BSPLAT01" });
  const now = new Date().toISOString();
  rawDb.prepare(
    "INSERT INTO tenant_credit_balances (tenant_id,plan_credits_remaining,plan_credits_allowance,topup_credits_remaining,updated_at) VALUES ('t_plat_1',50,100,10,?)"
  ).run(now);

  const makeDdlFailDb = () => ({
    prepare(sql) {
      if (sql.startsWith("CREATE TABLE IF NOT EXISTS billing_invoices")) {
        return { async run() { throw new Error("PLATFORM_DDL_SECRET"); } };
      }
      return baseD1.prepare(sql);
    },
    batch(s) { return baseD1.batch(s); },
    exec(s) { return baseD1.exec(s); },
  });

  // 9a. Three write endpoints -> 503, full invoice & wallet rows unchanged after EACH POST, 1 log each
  const invBefore = { ...rawDb.prepare("SELECT * FROM billing_invoices WHERE id = 'inv_p1'").get() };
  const balBefore = { ...rawDb.prepare("SELECT * FROM tenant_credit_balances WHERE tenant_id = 't_plat_1'").get() };
  for (const [path, body] of [
    ["/api/platform/reconciliation/approve", { invoiceId: "inv_p1", bankRefCode: "FT999", actualAmountVnd: 10000 }],
    ["/api/platform/reconciliation/manual-match", { tenantId: "t_plat_1", transferCode: "BSPLAT01", bankRefCode: "FT999", actualAmountVnd: 10000 }],
    ["/api/platform/reconciliation/flag-review", { invoiceId: "inv_p1", reason: "Check" }],
  ]) {
    const { result: res, logs } = await captureConsoleErrors(() =>
      fetchApi({ DB: makeDdlFailDb() }, path, { method: "POST", cookie: adminCookie, body })
    );
    await assertClean503(res, ["PLATFORM_DDL_SECRET"]);
    assert.equal(logs.length, 1, `${path} must log DDL error exactly once`);
    const invAfter = { ...rawDb.prepare("SELECT * FROM billing_invoices WHERE id = 'inv_p1'").get() };
    const balAfter = { ...rawDb.prepare("SELECT * FROM tenant_credit_balances WHERE tenant_id = 't_plat_1'").get() };
    assert.deepEqual(invAfter, invBefore, `${path} must not mutate any column of billing_invoices`);
    assert.deepEqual(balAfter, balBefore, `${path} must not mutate any column of tenant_credit_balances`);
  }

  // 9b. Two read-only list endpoints -> still 200 when tables are readable, 1 log each
  const { result: rTenants, logs: lTenants } = await captureConsoleErrors(() =>
    fetchApi({ DB: makeDdlFailDb() }, "/api/platform/tenants", { cookie: adminCookie })
  );
  assert.equal(rTenants.status, 200);
  const dTenants = await rTenants.json();
  assert.ok(dTenants.count >= 1, "Platform tenants list must have at least 1 tenant so W:4124 is actually reached");
  assert.equal(lTenants.length, 1, "/api/platform/tenants must log DDL error exactly once and continue");

  const { result: rInvs, logs: lInvs } = await captureConsoleErrors(() =>
    fetchApi({ DB: makeDdlFailDb() }, "/api/platform/reconciliation/invoices", { cookie: adminCookie })
  );
  assert.equal(rInvs.status, 200);
  const dInvs = await rInvs.json();
  assert.ok(dInvs.count >= 1);
  assert.equal(lInvs.length, 1, "/api/platform/reconciliation/invoices must log DDL error exactly once and continue");

  console.log("PASS [9]: Platform write endpoints fail closed (503, DB untouched, 1 log); read-only lists degrade gracefully (200, 1 log).");
}

console.log("ALL BILLING ERROR HANDLING WORKER TESTS PASSED!");
