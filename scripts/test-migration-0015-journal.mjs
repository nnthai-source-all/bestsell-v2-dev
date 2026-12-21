import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createSqliteD1Adapter } from "./sqlite-d1-adapter.mjs";
import { validateMigrationManifest } from "./validate-artifact.mjs";
import { reconcileBillingInvoice, monthlyGrantStatements } from "../worker/shared/billing-reconciliation.js";

const ROOT = resolve(process.argv[2] || process.cwd());
const drizzleDir = join(ROOT, "drizzle");
const journal = JSON.parse(readFileSync(join(drizzleDir, "meta/_journal.json"), "utf8"));
const sql0015 = readFileSync(join(drizzleDir, "0015_add_billing_invoices.sql"), "utf8");
const worker = (await import(pathToFileURL(join(ROOT, "worker/index.js")))).default;

// ---------------------------------------------------------------------------
// Helpers: canonical schema snapshot & comparator (distinguishes missing col vs missing index)
// ---------------------------------------------------------------------------
function extractCheckConstraints(sqlText) {
  const s = String(sqlText || "");
  const normalize = (re) => {
    const m = s.match(re);
    if (!m) return null;
    return m[0].replace(/\s+/g, " ").trim().toLowerCase();
  };
  return {
    hasAnyCheck: /\bCHECK\s*\(/i.test(s),
    invoice_type: normalize(/CHECK\s*\(\s*invoice_type\s+IN\s*\([^)]+\)\s*\)/i),
    wallet_target: normalize(/CHECK\s*\(\s*wallet_target\s+IN\s*\([^)]+\)\s*\)/i),
    status: normalize(/CHECK\s*\(\s*status\s+IN\s*\([^)]+\)\s*\)/i),
  };
}

function inspectBillingSchema(rawDb) {
  const result = {};
  for (const tbl of ["billing_invoices", "tenant_credit_balances"]) {
    const sch = rawDb.prepare("SELECT type, name, sql FROM sqlite_schema WHERE name = ?").get(tbl);
    assert.ok(sch && sch.type === "table", `Expected table ${tbl} to exist`);
    const cols = rawDb.prepare(`PRAGMA table_info(${tbl})`).all().map(c => ({
      cid: c.cid,
      name: c.name,
      type: c.type,
      notnull: c.notnull,
      dflt_value: c.dflt_value,
      pk: c.pk,
    }));
    const idxList = rawDb.prepare(`PRAGMA index_list(${tbl})`).all();
    const explicitIndexes = [];
    const uniqueConstraints = [];
    for (const idx of idxList) {
      const xinfo = rawDb.prepare(`PRAGMA index_xinfo('${idx.name.replace(/'/g, "''")}')`).all()
        .filter(x => x.key === 1)
        .map(x => ({ seqno: x.seqno, name: x.name, desc: x.desc }));
      if (idx.origin === "c") {
        explicitIndexes.push({ name: idx.name, unique: idx.unique, cols: xinfo });
      } else if (idx.origin === "u") {
        uniqueConstraints.push({ unique: idx.unique, cols: xinfo });
      }
    }
    explicitIndexes.sort((a, b) => a.name.localeCompare(b.name));
    uniqueConstraints.sort((a, b) => JSON.stringify(a.cols).localeCompare(JSON.stringify(b.cols)));
    result[tbl] = {
      cols,
      checks: extractCheckConstraints(sch.sql),
      uniqueConstraints,
      explicitIndexes,
    };
  }
  return result;
}

function assertSchemasMatch(actual, expected, label) {
  for (const tbl of ["billing_invoices", "tenant_credit_balances"]) {
    const a = actual[tbl];
    const e = expected[tbl];
    const actualColNames = new Set(a.cols.map(c => c.name));
    for (const ec of e.cols) {
      if (!actualColNames.has(ec.name)) {
        throw new Error(`[${label}] MISSING_COLUMN: ${tbl}.${ec.name}`);
      }
    }
    assert.deepEqual(a.cols, e.cols, `[${label}] COLUMN_MISMATCH on ${tbl}`);
    assert.deepEqual(a.checks, e.checks, `[${label}] CHECK_MISMATCH on ${tbl}`);
    assert.deepEqual(a.uniqueConstraints, e.uniqueConstraints, `[${label}] UNIQUE_MISMATCH on ${tbl}`);
    const actualIdxNames = new Set(a.explicitIndexes.map(i => i.name));
    for (const ei of e.explicitIndexes) {
      if (!actualIdxNames.has(ei.name)) {
        throw new Error(`[${label}] MISSING_INDEX: ${tbl}.${ei.name}`);
      }
    }
    assert.deepEqual(a.explicitIndexes, e.explicitIndexes, `[${label}] INDEX_MISMATCH on ${tbl}`);
  }
}

// ---------------------------------------------------------------------------
// 1. Validator negative cases (10_claude_summary mục 3.3)
// ---------------------------------------------------------------------------
{
  const validFiles = journal.entries.map(e => `${e.tag}.sql`);
  validateMigrationManifest({
    sourceSqlFiles: validFiles,
    artifactSqlFiles: validFiles,
    sourceJournal: journal,
    artifactJournal: journal,
  });

  // 1a. Duplicate tag
  {
    const dup = structuredClone(journal);
    dup.entries.push({ ...dup.entries[15], idx: dup.entries.length });
    assert.throws(
      () => validateMigrationManifest({ sourceSqlFiles: validFiles, artifactSqlFiles: validFiles, sourceJournal: dup, artifactJournal: dup }),
      /duplicate tag/i,
      "Must reject duplicate tag"
    );
  }

  // 1b. Out-of-order / swapped tags
  {
    const swapped = structuredClone(journal);
    const tmp = swapped.entries[15].tag;
    swapped.entries[15].tag = swapped.entries[16].tag;
    swapped.entries[16].tag = tmp;
    assert.throws(
      () => validateMigrationManifest({ sourceSqlFiles: validFiles, artifactSqlFiles: validFiles, sourceJournal: swapped, artifactJournal: swapped }),
      /out of order/i,
      "Must reject swapped tag order"
    );
  }

  // 1c. Gapped idx
  {
    const gapped = structuredClone(journal);
    gapped.entries[16].idx = 17;
    assert.throws(
      () => validateMigrationManifest({ sourceSqlFiles: validFiles, artifactSqlFiles: validFiles, sourceJournal: gapped, artifactJournal: gapped }),
      /contiguous idx/i,
      "Must reject gapped idx"
    );
  }

  // 1d. Missing 0015 at idx 15
  {
    const no0015 = structuredClone(journal);
    no0015.entries.splice(15, 1);
    no0015.entries.forEach((e, i) => { e.idx = i; });
    const filesNo0015 = no0015.entries.map(e => `${e.tag}.sql`);
    assert.throws(
      () => validateMigrationManifest({ sourceSqlFiles: filesNo0015, artifactSqlFiles: filesNo0015, sourceJournal: no0015, artifactJournal: no0015 }),
      /0015_add_billing_invoices at idx 15/i,
      "Must explicitly require 0015_add_billing_invoices at idx 15"
    );
  }

  // 1e. Extra .sql file not in journal / source vs artifact mismatch
  {
    assert.throws(
      () => validateMigrationManifest({ sourceSqlFiles: [...validFiles, "0099_orphan.sql"], artifactSqlFiles: validFiles, sourceJournal: journal, artifactJournal: journal }),
      /bidirectionally|match/i,
      "Must reject orphan .sql file not in journal"
    );
  }
  console.log("PASS [1]: validateMigrationManifest positive & all 5 negative cases verified.");
}

// ---------------------------------------------------------------------------
// 2. Schema parity: Journal DB vs real Worker helper DB (via unconfigured webhook 503)
// ---------------------------------------------------------------------------
const journalDb = new DatabaseSync(":memory:");
journalDb.exec("PRAGMA foreign_keys = ON;");
for (const { tag } of journal.entries) {
  journalDb.exec(readFileSync(join(drizzleDir, `${tag}.sql`), "utf8"));
}
const expectedSchema = inspectBillingSchema(journalDb);

const helperDb = new DatabaseSync(":memory:");
{
  const env = { DB: createSqliteD1Adapter(helperDb) };
  const res = await worker.fetch(new Request("https://bestsell.example/api/billing/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: "BS123456", transferAmount: 10000 }),
  }), env);
  assert.equal(res.status, 503, "Unconfigured webhook must return 503");
  const body = await res.json();
  assert.equal(body.code, "WEBHOOK_NOT_CONFIGURED", "Unconfigured webhook must return WEBHOOK_NOT_CONFIGURED");
  const helperSchema = inspectBillingSchema(helperDb);
  assertSchemasMatch(helperSchema, expectedSchema, "journal_vs_worker_helper");
  console.log("PASS [2]: Journal DB and real Worker helper DB (via 503 WEBHOOK_NOT_CONFIGURED) have identical DDL, checks, PK, UNIQUE, and indexes.");
}

// ---------------------------------------------------------------------------
// 3. Three drift variants MUST be caught as mismatched
// ---------------------------------------------------------------------------
{
  const makeDriftDb = ({ withCheck, creditDefault }) => {
    const d = new DatabaseSync(":memory:");
    let sql = sql0015;
    if (!withCheck) {
      sql = sql
        .replace(/\s+CHECK\s*\(invoice_type IN \([^)]+\)\)/i, "")
        .replace(/\s+CHECK\s*\(wallet_target IN \([^)]+\)\)/i, "")
        .replace(/\s+CHECK\s*\(status IN \([^)]+\)\)/i, "");
    }
    if (creditDefault !== 500) {
      sql = sql
        .replace("plan_credits_remaining INTEGER NOT NULL DEFAULT 500", `plan_credits_remaining INTEGER NOT NULL DEFAULT ${creditDefault}`)
        .replace("plan_credits_allowance INTEGER NOT NULL DEFAULT 500", `plan_credits_allowance INTEGER NOT NULL DEFAULT ${creditDefault}`);
    }
    d.exec(sql);
    return d;
  };

  // Variant 1: Worker at d7b1ae2 (no CHECK, default 0)
  assert.throws(() => assertSchemasMatch(inspectBillingSchema(makeDriftDb({ withCheck: false, creditDefault: 0 })), expectedSchema, "drift_d7b1ae2"), /CHECK_MISMATCH|COLUMN_MISMATCH/);
  // Variant 2: Worker at 574dda0 (no CHECK, default 500)
  assert.throws(() => assertSchemasMatch(inspectBillingSchema(makeDriftDb({ withCheck: false, creditDefault: 500 })), expectedSchema, "drift_574dda0"), /CHECK_MISMATCH/);
  // Variant 3: CHECK with default 0
  assert.throws(() => assertSchemasMatch(inspectBillingSchema(makeDriftDb({ withCheck: true, creditDefault: 0 })), expectedSchema, "drift_check_0"), /COLUMN_MISMATCH/);
  console.log("PASS [3]: All 3 schema drift variants (no-CHECK/0, no-CHECK/500, CHECK/0) caught cleanly.");
}

// ---------------------------------------------------------------------------
// 4. CHECK domain errors + duplicate transfer_code UNIQUE error
// ---------------------------------------------------------------------------
{
  const d = new DatabaseSync(":memory:");
  d.exec(sql0015);
  const now = "2026-12-21T06:00:00.000Z";
  const insertInv = (overrides = {}) => {
    const row = {
      id: "inv_" + Math.random().toString(36).slice(2, 10),
      tenant_id: "t1",
      user_email: "u@example.test",
      invoice_type: "topup",
      wallet_target: "topup",
      amount_vnd: 10000,
      transfer_code: "BS" + Math.random().toString(36).slice(2, 10).toUpperCase(),
      qr_url: "https://img.vietqr.io/test.png",
      status: "pending",
      ...overrides,
    };
    d.prepare(
      "INSERT INTO billing_invoices (id,tenant_id,user_email,invoice_type,wallet_target,amount_vnd,transfer_code,qr_url,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)"
    ).run(row.id, row.tenant_id, row.user_email, row.invoice_type, row.wallet_target, row.amount_vnd, row.transfer_code, row.qr_url, row.status, now, now);
  };

  assert.throws(() => insertInv({ invoice_type: "invalid_type" }), /CHECK constraint failed/i);
  assert.throws(() => insertInv({ wallet_target: "invalid_wallet" }), /CHECK constraint failed/i);
  assert.throws(() => insertInv({ status: "invalid_status" }), /CHECK constraint failed/i);

  insertInv({ transfer_code: "BSDUP001" });
  assert.throws(() => insertInv({ transfer_code: "BSDUP001" }), /UNIQUE constraint failed/i);
  console.log("PASS [4]: All 3 CHECK constraints and UNIQUE(transfer_code) enforced as expected.");
}

// ---------------------------------------------------------------------------
// 5. Missing index vs missing column distinction + idempotent re-exec of 0015
// ---------------------------------------------------------------------------
{
  // Missing index only
  const dMissingIdx = new DatabaseSync(":memory:");
  dMissingIdx.exec(sql0015);
  dMissingIdx.exec("DROP INDEX idx_billing_invoices_tenant;");
  assert.throws(
    () => assertSchemasMatch(inspectBillingSchema(dMissingIdx), expectedSchema, "missing_index"),
    /MISSING_INDEX: billing_invoices\.idx_billing_invoices_tenant/
  );

  // Missing column (distinct from missing index)
  const dMissingCol = new DatabaseSync(":memory:");
  dMissingCol.exec(sql0015.replace(/\s*bank_ref_code TEXT,/, ""));
  assert.throws(
    () => assertSchemasMatch(inspectBillingSchema(dMissingCol), expectedSchema, "missing_column"),
    /MISSING_COLUMN: billing_invoices\.bank_ref_code/
  );

  // Idempotent double-apply of 0015 on populated dummy data
  const dIdem = new DatabaseSync(":memory:");
  dIdem.exec(sql0015);
  const now = "2026-12-21T06:00:00.000Z";
  dIdem.prepare(
    "INSERT INTO billing_invoices (id,tenant_id,user_email,invoice_type,wallet_target,amount_vnd,transfer_code,qr_url,status,created_at,updated_at) VALUES ('inv_keep','t_keep','k@example.test','topup','topup',10000,'BSKEEP01','https://qr.test','pending',?,?)"
  ).run(now, now);
  dIdem.prepare(
    "INSERT INTO tenant_credit_balances (tenant_id,plan_credits_remaining,plan_credits_allowance,topup_credits_remaining,updated_at) VALUES ('t_keep',123,200,45,?)"
  ).run(now);
  dIdem.exec(sql0015);
  assert.equal(dIdem.prepare("SELECT COUNT(*) AS c FROM billing_invoices WHERE id='inv_keep'").get().c, 1);
  const bal = dIdem.prepare("SELECT plan_credits_remaining, plan_credits_allowance, topup_credits_remaining FROM tenant_credit_balances WHERE tenant_id='t_keep'").get();
  assert.deepEqual({ ...bal }, { plan_credits_remaining: 123, plan_credits_allowance: 200, topup_credits_remaining: 45 });
  console.log("PASS [5]: Missing index vs missing column distinguished; re-applying 0015 twice is idempotent and preserves data.");
}

// ---------------------------------------------------------------------------
// 6. Real credit balance write paths (10_claude_summary mục 3.5 — P1.1)
// ---------------------------------------------------------------------------
{
  const balDb = new DatabaseSync(":memory:");
  balDb.exec("PRAGMA foreign_keys = ON;");
  for (const { tag } of journal.entries) {
    balDb.exec(readFileSync(join(drizzleDir, `${tag}.sql`), "utf8"));
  }
  const d1 = createSqliteD1Adapter(balDb);
  const getBal = (tid) => {
    const row = balDb.prepare(
      "SELECT plan_credits_remaining AS rem, plan_credits_allowance AS allow, topup_credits_remaining AS topup FROM tenant_credit_balances WHERE tenant_id = ?"
    ).get(tid);
    return row ? { ...row } : null;
  };

  const now = "2026-12-21T06:00:00.000Z";
  const seedTopupInvoice = (id, tid, grant, code) => {
    balDb.prepare(
      "INSERT INTO billing_invoices (id,tenant_id,user_email,invoice_type,credits_grant,wallet_target,duration_months,amount_vnd,transfer_code,qr_url,status,created_at,updated_at) VALUES (?,?,?,'topup',?,'topup',0,10000,?,'https://qr.test','pending',?,?)"
    ).run(id, tid, `${tid}@example.test`, grant, code, now, now);
    return balDb.prepare("SELECT * FROM billing_invoices WHERE id = ?").get(id);
  };

  // 6a. First-time topup for tenant with no balance row -> (0, 0, creditsGrant) — NOT 500!
  const inv1 = seedTopupInvoice("inv_top1", "t_top_new", 150, "BSTOP001");
  const r1 = await reconcileBillingInvoice(d1, inv1, { bankRefCode: "FT001", actualAmountVnd: 10000, actor: "admin" });
  assert.equal(r1.status, 200);
  assert.deepEqual(getBal("t_top_new"), { rem: 0, allow: 0, topup: 150 });

  // 6b. Re-approving same invoice does NOT add credits twice
  const inv1After = balDb.prepare("SELECT * FROM billing_invoices WHERE id = 'inv_top1'").get();
  const r1Dup = await reconcileBillingInvoice(d1, inv1After, { bankRefCode: "FT001", actualAmountVnd: 10000, actor: "admin" });
  assert.equal(r1Dup.status, 200);
  assert.equal(r1Dup.alreadyApproved, true);
  assert.deepEqual(getBal("t_top_new"), { rem: 0, allow: 0, topup: 150 });

  // 6c. Topup for tenant who already has a plan preserves both plan columns
  balDb.prepare(
    "INSERT INTO tenant_credit_balances (tenant_id,plan_credits_remaining,plan_credits_allowance,topup_credits_remaining,updated_at) VALUES ('t_has_plan',80,100,20,?)"
  ).run(now);
  const inv2 = seedTopupInvoice("inv_top2", "t_has_plan", 250, "BSTOP002");
  const r2 = await reconcileBillingInvoice(d1, inv2, { bankRefCode: "FT002", actualAmountVnd: 10000, actor: "admin" });
  assert.equal(r2.status, 200);
  assert.deepEqual(getBal("t_has_plan"), { rem: 80, allow: 100, topup: 270 });

  // 6d. New trial activation via real worker HTTP route -> (200, 200, 0), and preserves existing topup if present
  const env = { DB: d1 };
  const ORIGIN = "https://bestsell.example";
  const createOwnerSession = async (userId, email, storeId) => {
    const rawTok = "tok_" + storeId + "_" + "a".repeat(48);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawTok));
    const tokHash = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
    balDb.prepare(
      "INSERT INTO users (id,email,alias,phone,organization_name,password_hash,platform_role,email_verified_at,mfa_enabled,mfa_secret,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,0,NULL,'active',?,?)"
    ).run(userId, email, storeId, "", storeId, "pbkdf2_placeholder", "user", now, now, now);
    balDb.prepare(
      "INSERT INTO store_memberships (id,user_id,store_id,store_name,role,status,invited_by,created_at) VALUES (?,?,?,?, 'tenant_owner','active','test',?)"
    ).run("mem_" + storeId, userId, storeId, storeId, now);
    balDb.prepare(
      "INSERT INTO staging_sessions VALUES (?,?,?,?,?,?,?,?,?)"
    ).run(tokHash, userId, email, storeId, "tenant_owner", storeId, storeId, now, "2099-01-01T00:00:00.000Z");
    return `bs_staging_sid=${rawTok}`;
  };

  // Fresh trial (t_trial_fresh has no prior balance row) -> (200, 200, 0)
  const freshCookie = await createOwnerSession("usr_tf1", "tf1@example.test", "t_trial_fresh");
  const tr1 = await worker.fetch(new Request(`${ORIGIN}/api/billing/activate-trial`, {
    method: "POST",
    headers: { Origin: ORIGIN, Cookie: freshCookie, "User-Agent": "BalTest/1.0" },
  }), env);
  assert.equal(tr1.status, 201);
  assert.deepEqual(getBal("t_trial_fresh"), { rem: 200, allow: 200, topup: 0 });

  // Trial when tenant already has prior topup balance -> (200, 200, existingTopup)
  const invPreTrial = seedTopupInvoice("inv_pre_trial", "t_trial_pretopup", 75, "BSPRETRIAL1");
  assert.equal((await reconcileBillingInvoice(d1, invPreTrial, { bankRefCode: "FTPRE1", actualAmountVnd: 10000, actor: "admin" })).status, 200);
  assert.deepEqual(getBal("t_trial_pretopup"), { rem: 0, allow: 0, topup: 75 });
  const preTopCookie = await createOwnerSession("usr_tf2", "tf2@example.test", "t_trial_pretopup");
  const tr2 = await worker.fetch(new Request(`${ORIGIN}/api/billing/activate-trial`, {
    method: "POST",
    headers: { Origin: ORIGIN, Cookie: preTopCookie, "User-Agent": "BalTest/1.0" },
  }), env);
  assert.equal(tr2.status, 201);
  assert.deepEqual(getBal("t_trial_pretopup"), { rem: 200, allow: 200, topup: 75 });

  // 6e. Monthly grants exact allowances 100 / 300 / 1000, idempotent in same period, upgrade subtracts used
  for (const [tid, tier, expectedAllowance] of [
    ["t_m_starter", "starter", 100],
    ["t_m_pro", "pro_agency", 300],
    ["t_m_ent", "enterprise", 1000],
  ]) {
    await d1.batch(monthlyGrantStatements(d1, tid, tier, now, false));
    assert.deepEqual(getBal(tid), { rem: expectedAllowance, allow: expectedAllowance, topup: 0 });
    // Repeating same period must NOT double-grant
    await d1.batch(monthlyGrantStatements(d1, tid, tier, now, false));
    assert.deepEqual(getBal(tid), { rem: expectedAllowance, allow: expectedAllowance, topup: 0 });
  }

  // Upgrade starter (100) -> pro_agency (300) after consuming 35 credits => remaining = 300 - 35 = 265, allowance = 300
  balDb.prepare("UPDATE tenant_credit_balances SET plan_credits_remaining = 65 WHERE tenant_id = 't_m_starter'").run();
  await d1.batch(monthlyGrantStatements(d1, "t_m_starter", "pro_agency", now, false));
  assert.deepEqual(getBal("t_m_starter"), { rem: 265, allow: 300, topup: 0 });

  console.log("PASS [6]: All real credit balance write paths (topup, idempotent re-approve, trial, pre-trial topup, monthly 100/300/1000, upgrade delta) verified.");
}

// ---------------------------------------------------------------------------
// 7. Static guard on all 5 INSERT INTO tenant_credit_balances + negative 500-leak proof
// ---------------------------------------------------------------------------
{
  const checkInsertExplicitPlanCols = (sqlSource) => {
    const matches = [...sqlSource.matchAll(/INSERT\s+(?:OR\s+\w+\s+)?INTO\s+tenant_credit_balances\s*\(([^)]+)\)/gi)];
    for (const m of matches) {
      const colList = m[1].split(",").map(s => s.trim().toLowerCase());
      assert.ok(colList.includes("plan_credits_remaining"), `Missing plan_credits_remaining in INSERT: ${m[0]}`);
      assert.ok(colList.includes("plan_credits_allowance"), `Missing plan_credits_allowance in INSERT: ${m[0]}`);
    }
    return matches.length;
  };

  const workerSrc = readFileSync(join(ROOT, "worker/index.js"), "utf8");
  const reconSrc = readFileSync(join(ROOT, "worker/shared/billing-reconciliation.js"), "utf8");
  const totalInserts = checkInsertExplicitPlanCols(workerSrc) + checkInsertExplicitPlanCols(reconSrc);
  assert.equal(totalInserts, 5, `Expected exactly 5 INSERT INTO tenant_credit_balances statements, found ${totalInserts}`);

  // Negative static cases: omitting either column MUST be caught by checkInsertExplicitPlanCols
  assert.throws(
    () => checkInsertExplicitPlanCols("INSERT INTO tenant_credit_balances (tenant_id, plan_credits_allowance, topup_credits_remaining, updated_at) VALUES (?, 0, 50, ?)"),
    /Missing plan_credits_remaining/
  );
  assert.throws(
    () => checkInsertExplicitPlanCols("INSERT INTO tenant_credit_balances (tenant_id, plan_credits_remaining, topup_credits_remaining, updated_at) VALUES (?, 0, 50, ?)"),
    /Missing plan_credits_allowance/
  );

  // Runtime proof that omitting either column on the 500-default schema actually produces 500
  const leakDb = new DatabaseSync(":memory:");
  leakDb.exec(sql0015);
  const now = "2026-12-21T06:00:00.000Z";
  leakDb.prepare("INSERT INTO tenant_credit_balances (tenant_id, plan_credits_allowance, topup_credits_remaining, updated_at) VALUES ('omit_rem', 0, 50, ?)").run(now);
  assert.equal(leakDb.prepare("SELECT plan_credits_remaining FROM tenant_credit_balances WHERE tenant_id='omit_rem'").get().plan_credits_remaining, 500);
  leakDb.prepare("INSERT INTO tenant_credit_balances (tenant_id, plan_credits_remaining, topup_credits_remaining, updated_at) VALUES ('omit_allow', 0, 50, ?)").run(now);
  assert.equal(leakDb.prepare("SELECT plan_credits_allowance FROM tenant_credit_balances WHERE tenant_id='omit_allow'").get().plan_credits_allowance, 500);

  console.log("PASS [7]: Static guard verified all 5 INSERTs specify both plan credit columns; negative cases prove 500-default leak is caught.");
}

console.log("ALL MIGRATION 0015 JOURNAL + SCHEMA + CREDIT BALANCE TESTS PASSED!");
