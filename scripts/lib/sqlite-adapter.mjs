// Shared SQLite D1-compatible adapter for both scripts/serve-vps.mjs and test suites.
// Supports prepare/bind/first/all/run, atomic batch(), and synchronous transactionSync(fn).

export function createSqliteD1Adapter(db) {
  db.exec('PRAGMA foreign_keys = ON');
  const statements = new WeakMap();
  let inSyncTx = false;

  function statement(sql, parameters = []) {
    const value = {
      bind(...args) { return statement(sql, args); },
      async first(column) {
        const row = db.prepare(sql).get(...parameters) ?? null;
        return column && row ? row[column] : row;
      },
      async all() { return { results: db.prepare(sql).all(...parameters) }; },
      async run() { return { success: true, meta: db.prepare(sql).run(...parameters) }; },
    };
    statements.set(value, { sql, parameters });
    return value;
  }

  return {
    prepare: statement,
    batch(batch) {
      if (inSyncTx) {
        throw new Error('Cannot nest batch() inside transactionSync().');
      }
      return (async () => {
        const queries = batch.map(value => {
          const query = statements.get(value);
          if (!query) throw new TypeError('Batch statement belongs to another adapter.');
          return query;
        });
        const nested = Boolean(db.isTransaction);
        const sp = nested ? 'd1_batch_' + Math.random().toString(36).slice(2, 10) : null;
        db.exec(nested ? `SAVEPOINT ${sp}` : 'BEGIN IMMEDIATE');
        try {
          const results = queries.map(({ sql, parameters }) => {
            const query = db.prepare(sql);
            if (query.columns().length) return { success: true, results: query.all(...parameters) };
            return { success: true, results: [], meta: query.run(...parameters) };
          });
          db.exec(nested ? `RELEASE SAVEPOINT ${sp}` : 'COMMIT');
          return results;
        } catch (error) {
          try {
            db.exec(nested ? `ROLLBACK TO SAVEPOINT ${sp}; RELEASE SAVEPOINT ${sp}` : 'ROLLBACK');
          } catch {}
          throw error;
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
            return { success: true, meta: db.prepare(sql).run(...parameters) };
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

      db.exec('BEGIN IMMEDIATE');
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
        } catch {}
        throw error;
      } finally {
        active = false;
        inSyncTx = false;
      }
    },
  };
}
