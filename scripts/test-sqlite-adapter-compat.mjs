import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createSqliteD1Adapter } from './lib/sqlite-adapter.mjs';
import worker from '../worker/index.js';

const root = process.cwd();
const drizzleDir = join(root, 'drizzle');
const journal = JSON.parse(readFileSync(join(drizzleDir, 'meta/_journal.json'), 'utf8'));

// Exact baseline inline adapter copied verbatim from main:scripts/serve-vps.mjs:152-180
function createMainBaselineAdapter(db) {
  return {
    prepare(sql) {
      const wrap = (args = []) => {
        const stmt = db.prepare(sql);
        return {
          bind(...nextArgs) { return wrap(nextArgs); },
          _execInBatch: () => stmt.run(...args),
          first: async () => stmt.get(...args) ?? null,
          all: async () => ({ results: stmt.all(...args) }),
          run: async () => stmt.run(...args),
        };
      };
      return wrap([]);
    },
    async batch(stmts) {
      db.exec('BEGIN IMMEDIATE;');
      try {
        const results = [];
        for (const s of stmts) {
          results.push(s._execInBatch ? s._execInBatch() : await s.run());
        }
        db.exec('COMMIT;');
        return results;
      } catch (err) {
        try { db.exec('ROLLBACK;'); } catch {}
        throw err;
      }
    },
  };
}

// =========================================================================
// 1. P0 Equivalence test: main baseline vs scripts/lib/sqlite-adapter.mjs
// =========================================================================
{
  const rawBase = new DatabaseSync(':memory:');
  const rawNew = new DatabaseSync(':memory:');
  const ddl = 'CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, qty INTEGER NOT NULL);';
  rawBase.exec(ddl);
  rawNew.exec(ddl);

  const aBase = createMainBaselineAdapter(rawBase);
  const aNew = createSqliteD1Adapter(rawNew);

  async function runSequence(adapter) {
    const out = {};
    out.ins1 = await adapter.prepare('INSERT INTO items (code, qty) VALUES (?, ?)').bind('A1', 10).run();
    out.ins2 = await adapter.prepare('INSERT INTO items (code, qty) VALUES (?, ?)').bind('A2', 20).run();
    out.upd0 = await adapter.prepare('UPDATE items SET qty = ? WHERE code = ?').bind(99, 'NOPE').run();
    out.upd1 = await adapter.prepare('UPDATE items SET qty = ? WHERE code = ?').bind(15, 'A1').run();
    out.del1 = await adapter.prepare('DELETE FROM items WHERE code = ?').bind('A2').run();
    out.selFirst = await adapter.prepare('SELECT id, code, qty FROM items WHERE code = ?').bind('A1').first();
    out.selFirstMiss = await adapter.prepare('SELECT id, code, qty FROM items WHERE code = ?').bind('ZZ').first();
    out.selAll = await adapter.prepare('SELECT id, code, qty FROM items ORDER BY id').all();
    out.selRun = await adapter.prepare('SELECT id, code, qty FROM items WHERE code = ?').bind('A1').run();
    out.batchMixed = await adapter.batch([
      adapter.prepare('INSERT INTO items (code, qty) VALUES (?, ?)').bind('B1', 5),
      adapter.prepare('UPDATE items SET qty = qty + 1 WHERE code = ?').bind('A1'),
      adapter.prepare('SELECT id, code, qty FROM items ORDER BY id'),
    ]);

    // Batch failing mid-way must roll back with identical error code AND message
    let batchErr = null;
    let batchErrMsg = null;
    try {
      await adapter.batch([
        adapter.prepare('INSERT INTO items (code, qty) VALUES (?, ?)').bind('C1', 1),
        adapter.prepare('INSERT INTO items (code, qty) VALUES (?, ?)').bind('B1', 2), // UNIQUE violation
      ]);
    } catch (e) {
      batchErr = e.code || e.name;
      batchErrMsg = e.message;
    }
    out.batchErr = batchErr;
    out.batchErrMsg = batchErrMsg;
    out.afterFailAll = await adapter.prepare('SELECT id, code, qty FROM items ORDER BY id').all();

    // Syntax error timing: must throw synchronously at prepare()
    let syntaxPhase = 'none';
    try {
      const s = adapter.prepare('SELEC BROKEN SQL');
      syntaxPhase = 'deferred';
      await s.all();
    } catch {
      if (syntaxPhase === 'none') syntaxPhase = 'prepare';
    }
    out.syntaxPhase = syntaxPhase;
    return out;
  }

  const resBase = await runSequence(aBase);
  const resNew = await runSequence(aNew);

  assert.equal(JSON.stringify(resNew), JSON.stringify(resBase), 'Adapter output JSON must match main baseline byte-for-byte');
  assert.equal(resNew.upd0.changes, 0, 'Top-level .changes must be present on run()');
  assert.equal(resNew.ins1.lastInsertRowid, 1, 'Top-level .lastInsertRowid must be present on run()');
  assert.equal(resNew.syntaxPhase, 'prepare', 'Syntax error must throw at prepare() time like main baseline');
  assert.deepEqual(
    rawNew.prepare('SELECT id, code, qty FROM items ORDER BY id').all(),
    rawBase.prepare('SELECT id, code, qty FROM items ORDER BY id').all(),
    'Final DB state must match baseline identically'
  );
}

// =========================================================================
// 2. P1.1: Runtime check, BEGIN/COMMIT failures, ROLLBACK failure -> poisoned + onFatal
// =========================================================================
{
  // 2.0 Runtime without boolean db.isTransaction throws at startup
  assert.throws(() => createSqliteD1Adapter({}), /isTransaction/i);
  assert.throws(() => createSqliteD1Adapter({ isTransaction: 'yes' }), /isTransaction/i);

  const raw = new DatabaseSync(':memory:');
  raw.exec('CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT);');
  let normalFatalCalls = 0;
  const adapter = createSqliteD1Adapter(raw, { onFatal: () => { normalFatalCalls++; } });

  // 2a. BEGIN throws SQLITE_BUSY -> onFatal NOT called, subsequent transactionSync AND batch MUST succeed
  const origExec = raw.exec.bind(raw);
  let failOnce = true;
  raw.exec = (sql) => {
    if (failOnce && /BEGIN/i.test(sql)) {
      failOnce = false;
      const e = new Error('SQLITE_BUSY');
      e.code = 'SQLITE_BUSY';
      throw e;
    }
    return origExec(sql);
  };
  assert.throws(() => adapter.transactionSync(() => 'never'), /SQLITE_BUSY/);
  assert.equal(raw.isTransaction, false);
  assert.equal(normalFatalCalls, 0);

  const txOk = adapter.transactionSync((tx) => {
    const r = tx.prepare('INSERT INTO t (v) VALUES (?)').bind('after-busy').run();
    assert.equal(r.changes, 1);
    return 'ok';
  });
  assert.equal(txOk, 'ok');
  const batchOk = await adapter.batch([adapter.prepare('INSERT INTO t (v) VALUES (?)').bind('after-busy-batch')]);
  assert.equal(batchOk[0].changes, 1);

  // 2b. COMMIT throws -> rolled back cleanly, onFatal NOT called, subsequent calls succeed
  let failCommitOnce = true;
  raw.exec = (sql) => {
    if (failCommitOnce && /^COMMIT/i.test(sql.trim())) {
      failCommitOnce = false;
      throw new Error('COMMIT_IO_ERR');
    }
    return origExec(sql);
  };
  assert.throws(() => {
    adapter.transactionSync((tx) => {
      tx.prepare('INSERT INTO t (v) VALUES (?)').bind('should-rollback').run();
    });
  }, /COMMIT_IO_ERR/);
  assert.equal(raw.isTransaction, false);
  assert.equal(normalFatalCalls, 0);
  assert.equal(raw.prepare("SELECT COUNT(*) AS c FROM t WHERE v = 'should-rollback'").get().c, 0);
  assert.equal(adapter.transactionSync(() => 'recovered'), 'recovered');
  await adapter.batch([adapter.prepare('INSERT INTO t (v) VALUES (?)').bind('after-commit-err')]);
  assert.equal(normalFatalCalls, 0);

  // 2c. ROLLBACK fails in transactionSync while db.isTransaction remains true
  {
    const pRaw = new DatabaseSync(':memory:');
    pRaw.exec('CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT);');
    let fatalCount = 0;
    let fatalErr = null;
    const pAdapter = createSqliteD1Adapter(pRaw, {
      onFatal(err) { fatalCount++; fatalErr = err; },
    });
    const prePreparedRead = pAdapter.prepare('SELECT COUNT(*) AS c FROM t');
    const prePreparedWrite = pAdapter.prepare('INSERT INTO t (v) VALUES (?)').bind('after-poison');

    const pOrigExec = pRaw.exec.bind(pRaw);
    pRaw.exec = (sql) => {
      if (/^ROLLBACK/i.test(sql.trim())) throw new Error('SIMULATED_ROLLBACK_ERR');
      return pOrigExec(sql);
    };

    // Original error is rethrown (NOT replaced by rollback error)
    assert.throws(() => {
      pAdapter.transactionSync((tx) => {
        tx.prepare('INSERT INTO t (v) VALUES (?)').bind('uncommitted').run();
        throw new Error('TX_ORIGINAL_ERR');
      });
    }, /TX_ORIGINAL_ERR/);

    assert.equal(fatalCount, 1, 'onFatal must be called exactly once');
    assert.match(fatalErr.message, /SIMULATED_ROLLBACK_ERR/);

    // Every subsequent operation (including pre-prepared statements!) throws DB_CONNECTION_UNUSABLE
    await assert.rejects(() => prePreparedRead.first(), /DB_CONNECTION_UNUSABLE/);
    await assert.rejects(() => prePreparedWrite.run(), /DB_CONNECTION_UNUSABLE/);
    assert.throws(() => pAdapter.prepare('SELECT 1'), /DB_CONNECTION_UNUSABLE/);
    assert.throws(() => pAdapter.batch([]), /DB_CONNECTION_UNUSABLE/);
    assert.throws(() => pAdapter.transactionSync(() => 1), /DB_CONNECTION_UNUSABLE/);
    assert.equal(fatalCount, 1, 'onFatal must stay called only once');

    // Verify no extra row was written after poison (restore exec and rollback to inspect clean DB)
    pOrigExec('ROLLBACK');
    assert.equal(pRaw.prepare('SELECT COUNT(*) AS c FROM t').get().c, 0);
  }

  // 2d. ROLLBACK fails in batch() while db.isTransaction remains true
  {
    const bRaw = new DatabaseSync(':memory:');
    bRaw.exec('CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT UNIQUE);');
    let fatalCount = 0;
    const bAdapter = createSqliteD1Adapter(bRaw, {
      onFatal() { fatalCount++; },
    });
    const preStmtRead = bAdapter.prepare('SELECT COUNT(*) AS c FROM t');
    const preStmtWrite = bAdapter.prepare('INSERT INTO t (v) VALUES (?)').bind('nope');

    const bOrigExec = bRaw.exec.bind(bRaw);
    bRaw.exec = (sql) => {
      if (/^ROLLBACK/i.test(sql.trim())) throw new Error('BATCH_ROLLBACK_ERR');
      return bOrigExec(sql);
    };

    await assert.rejects(() => bAdapter.batch([
      bAdapter.prepare('INSERT INTO t (v) VALUES (?)').bind('dup'),
      bAdapter.prepare('INSERT INTO t (v) VALUES (?)').bind('dup'), // UNIQUE violation (original error)
    ]), /UNIQUE constraint failed/i);

    assert.equal(fatalCount, 1);
    await assert.rejects(() => preStmtRead.first(), /DB_CONNECTION_UNUSABLE/);
    await assert.rejects(() => preStmtWrite.run(), /DB_CONNECTION_UNUSABLE/);
    assert.throws(() => bAdapter.prepare('SELECT 1'), /DB_CONNECTION_UNUSABLE/);
    assert.throws(() => bAdapter.batch([]), /DB_CONNECTION_UNUSABLE/);
    assert.throws(() => bAdapter.transactionSync(() => 1), /DB_CONNECTION_UNUSABLE/);

    bOrigExec('ROLLBACK');
    assert.equal(bRaw.prepare('SELECT COUNT(*) AS c FROM t').get().c, 0);
  }
}

// =========================================================================
// 3. P0 Billing /api/billing/invoices/:id/report-paid regression via shared adapter
// =========================================================================
{
  const raw = new DatabaseSync(':memory:');
  for (const { tag } of journal.entries) {
    raw.exec(readFileSync(join(drizzleDir, `${tag}.sql`), 'utf8'));
  }
  const d1 = createSqliteD1Adapter(raw);
  const env = { DB: d1, CSP_MODE: 'enforce' };
  const now = new Date().toISOString();

  function seedSession(storeId, email) {
    const uid = randomUUID();
    const rawTok = `tok_${randomUUID().replace(/-/g, '')}`;
    const hash = createHash('sha256').update(rawTok).digest('hex');
    raw.prepare(
      `INSERT INTO users (id, email, alias, password_hash, platform_role, status, created_at, updated_at)
       VALUES (?, ?, ?, 'h', 'user', 'active', ?, ?)`
    ).run(uid, email, email.split('@')[0], now, now);
    raw.prepare(
      `INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, created_at)
       VALUES (?, ?, ?, ?, 'tenant_owner', 'active', ?)`
    ).run(randomUUID(), uid, storeId, storeId, now);
    raw.prepare(
      `INSERT INTO staging_sessions (token, user_id, email, name, role, store_id, store_name, created_at, expires_at)
       VALUES (?, ?, ?, ?, 'tenant_owner', ?, ?, ?, '2099-01-01T00:00:00.000Z')`
    ).run(hash, uid, email, email.split('@')[0], storeId, storeId, now);
    return { uid, cookie: `bs_staging_sid=${rawTok}` };
  }

  const sA = seedSession('tenant-a', 'a@example.com');
  const sB = seedSession('tenant-b', 'b@example.com');

  raw.prepare(
    `INSERT INTO billing_invoices (id, tenant_id, user_id, user_email, invoice_type, plan_tier, amount_vnd, credits_grant, wallet_target, duration_months, transfer_code, qr_url, status, created_at, updated_at)
     VALUES ('inv-a-1', 'tenant-a', ?, 'a@example.com', 'topup', NULL, 10000, 100, 'topup', 0, 'BS100A', 'https://qr.test', 'pending', ?, ?)`
  ).run(sA.uid, now, now);
  raw.prepare(
    `INSERT INTO billing_invoices (id, tenant_id, user_id, user_email, invoice_type, plan_tier, amount_vnd, credits_grant, wallet_target, duration_months, transfer_code, qr_url, status, created_at, updated_at)
     VALUES ('inv-b-1', 'tenant-b', ?, 'b@example.com', 'topup', NULL, 199000, 500, 'topup', 0, 'BS500B', 'https://qr.test', 'pending', ?, ?)`
  ).run(sB.uid, now, now);

  async function reportPaid(cookie, invoiceId, customEnv = env) {
    const res = await worker.fetch(new Request(`https://bestsell.vn/api/billing/invoices/${invoiceId}/report-paid`, {
      method: 'POST',
      headers: { Host: 'bestsell.vn', Origin: 'https://bestsell.vn', Cookie: cookie },
    }), customEnv);
    return { status: res.status, json: await res.json().catch(() => null) };
  }

  // 3a. Owner reports own pending invoice -> 200 & status updated
  const r1 = await reportPaid(sA.cookie, 'inv-a-1');
  assert.equal(r1.status, 200);
  assert.equal(r1.json.invoice.id, 'inv-a-1');
  assert.equal(r1.json.invoice.status, 'customer_reported');

  // 3b. Owner repeats on already-reported invoice -> 200 idempotent message
  const r2 = await reportPaid(sA.cookie, 'inv-a-1');
  assert.equal(r2.status, 200);
  assert.equal(r2.json.invoice.id, 'inv-a-1');
  assert.match(r2.json.message, /tiếp nhận/i);

  // 3c. Non-existent invoice -> 404, no invoice returned
  const r3 = await reportPaid(sA.cookie, 'inv-missing');
  assert.equal(r3.status, 404);
  assert.equal(r3.json.invoice, undefined);

  // 3d. Cross-tenant invoice -> 404, no invoice leaked, tenant B row untouched!
  const r4 = await reportPaid(sA.cookie, 'inv-b-1');
  assert.equal(r4.status, 404);
  assert.equal(r4.json.invoice, undefined);
  assert.equal(raw.prepare("SELECT status FROM billing_invoices WHERE id = 'inv-b-1'").get().status, 'pending');

  // 3e. Unverifiable run() result (missing changes) -> 503 fail-closed, no invoice leaked
  const brokenDb = {
    prepare(sql) {
      if (/UPDATE\s+billing_invoices/i.test(sql)) {
        return { bind() { return { run: async () => ({}) }; } };
      }
      return d1.prepare(sql);
    },
    batch: (s) => d1.batch(s),
  };
  const r5 = await reportPaid(sB.cookie, 'inv-b-1', { ...env, DB: brokenDb });
  assert.equal(r5.status, 503);
  assert.equal(r5.json.code, 'BILLING_UPDATE_UNVERIFIABLE');
  assert.equal(r5.json.invoice, undefined);
}

console.log('ALL SQLITE ADAPTER COMPAT & BILLING REPORT-PAID TESTS PASSED');
