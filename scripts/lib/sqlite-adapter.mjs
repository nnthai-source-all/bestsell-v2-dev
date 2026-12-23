// Shared SQLite adapter for scripts/serve-vps.mjs and transactional tests.
// Preserves exact main:scripts/serve-vps.mjs return shapes for prepare/bind/first/all/run/batch,
// adds synchronous transactionSync(fn), and poisons the connection if a ROLLBACK fails
// while a transaction remains open.

export function createSqliteD1Adapter(db, options = {}) {
  if (!db || typeof db.isTransaction !== 'boolean') {
    throw new TypeError('SQLite runtime must expose boolean db.isTransaction.');
  }
  const onFatal = typeof options?.onFatal === 'function' ? options.onFatal : null;
  let inSyncTx = false;
  let poisoned = false;

  const assertUsable = () => {
    if (poisoned) {
      const err = new Error('DB_CONNECTION_UNUSABLE');
      err.code = 'DB_CONNECTION_UNUSABLE';
      throw err;
    }
  };

  const markPoisoned = (rbErr) => {
    if (poisoned) return;
    poisoned = true;
    if (onFatal) {
      try {
        onFatal(rbErr);
      } catch {}
    }
  };

  return {
    prepare(sql) {
      assertUsable();
      const wrap = (args = []) => {
        assertUsable();
        const stmt = db.prepare(sql);
        return {
          bind(...nextArgs) {
            assertUsable();
            return wrap(nextArgs);
          },
          _execInBatch: () => {
            assertUsable();
            return stmt.run(...args);
          },
          first: async () => {
            assertUsable();
            return stmt.get(...args) ?? null;
          },
          all: async () => {
            assertUsable();
            return { results: stmt.all(...args) };
          },
          run: async () => {
            assertUsable();
            return stmt.run(...args);
          },
        };
      };
      return wrap([]);
    },
    batch(stmts) {
      assertUsable();
      if (inSyncTx) {
        throw new Error('Cannot nest batch() inside transactionSync().');
      }
      return (async () => {
        assertUsable();
        db.exec('BEGIN IMMEDIATE;');
        try {
          const results = [];
          for (const s of stmts) {
            assertUsable();
            results.push(s._execInBatch ? s._execInBatch() : await s.run());
          }
          db.exec('COMMIT;');
          return results;
        } catch (err) {
          try {
            db.exec('ROLLBACK;');
          } catch (rbErr) {
            if (db.isTransaction) {
              markPoisoned(rbErr);
            }
          }
          throw err;
        }
      })();
    },
    transactionSync(fn) {
      assertUsable();
      if (typeof fn !== 'function') {
        throw new TypeError('transactionSync requires a synchronous callback function.');
      }
      if (inSyncTx || db.isTransaction) {
        throw new Error('Nested transactionSync() is not allowed.');
      }
      // Execute BEGIN IMMEDIATE BEFORE setting inSyncTx so a BEGIN failure (e.g. SQLITE_BUSY)
      // never leaves inSyncTx stuck as true.
      db.exec('BEGIN IMMEDIATE');
      inSyncTx = true;
      let active = true;
      const assertActive = () => {
        assertUsable();
        if (!active) {
          throw new Error('Transaction handle is no longer active.');
        }
      };
      function syncStatement(sql, parameters = []) {
        return {
          bind(...args) {
            assertActive();
            return syncStatement(sql, args);
          },
          first(column) {
            assertActive();
            const row = db.prepare(sql).get(...parameters) ?? null;
            return column && row ? row[column] : row;
          },
          all() {
            assertActive();
            return { results: db.prepare(sql).all(...parameters) };
          },
          run() {
            assertActive();
            return db.prepare(sql).run(...parameters);
          },
        };
      }
      const tx = {
        prepare(sql) {
          assertActive();
          return syncStatement(sql);
        },
        get(sql, ...args) {
          assertActive();
          return db.prepare(sql).get(...args) ?? null;
        },
        all(sql, ...args) {
          assertActive();
          return db.prepare(sql).all(...args);
        },
        run(sql, ...args) {
          assertActive();
          return db.prepare(sql).run(...args);
        },
      };

      try {
        const result = fn(tx);
        if (result && typeof result.then === 'function') {
          throw new Error('transactionSync callback must be synchronous (Promise is not allowed).');
        }
        db.exec('COMMIT');
        return result;
      } catch (error) {
        try {
          db.exec('ROLLBACK');
        } catch (rbErr) {
          if (db.isTransaction) {
            markPoisoned(rbErr);
          }
        }
        throw error;
      } finally {
        active = false;
        inSyncTx = false;
      }
    },
  };
}
