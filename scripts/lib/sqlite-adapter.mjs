// Shared SQLite adapter for scripts/serve-vps.mjs and transactional tests.
// Preserves exact main:scripts/serve-vps.mjs return shapes for prepare/bind/first/all/run/batch,
// and adds synchronous transactionSync(fn) with fail-closed lock/rollback semantics.

export function createSqliteD1Adapter(db) {
  let inSyncTx = false;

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
    batch(stmts) {
      if (inSyncTx) {
        throw new Error('Cannot nest batch() inside transactionSync().');
      }
      return (async () => {
        db.exec('BEGIN IMMEDIATE;');
        try {
          const results = [];
          for (const s of stmts) {
            results.push(s._execInBatch ? s._execInBatch() : await s.run());
          }
          db.exec('COMMIT;');
          return results;
        } catch (err) {
          if (db.isTransaction) {
            try {
              db.exec('ROLLBACK;');
            } catch (rbErr) {
              if (db.isTransaction) {
                throw new Error(`Batch rollback failed; connection still in transaction: ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`);
              }
            }
          }
          throw err;
        }
      })();
    },
    transactionSync(fn) {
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
        if (db.isTransaction) {
          try {
            db.exec('ROLLBACK');
          } catch (rbErr) {
            if (db.isTransaction) {
              throw new Error(`Transaction rollback failed; connection still in transaction: ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`);
            }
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
