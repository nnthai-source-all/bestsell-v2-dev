// Local D1 adapter. All batch statements execute synchronously in one transaction.
export function createSqliteD1Adapter(db) {
  db.exec('PRAGMA foreign_keys = ON');
  const statements = new WeakMap();

  function statement(sql, parameters = []) {
    const value = {
      bind(...args) { return statement(sql, args); },
      async first(column) {
        const row = db.prepare(sql).get(...parameters) ?? null;
        return column && row ? row[column] : row;
      },
      async all() { return {results: db.prepare(sql).all(...parameters)}; },
      async run() { return {success: true, meta: db.prepare(sql).run(...parameters)}; }
    };
    statements.set(value, {sql, parameters});
    return value;
  }

  return {
    prepare: statement,
    async batch(batch) {
      const queries = batch.map(value => {
        const query = statements.get(value);
        if (!query) throw new TypeError('Batch statement belongs to another adapter.');
        return query;
      });
      const nested = Boolean(db.isTransaction);
      const sp = nested ? 'd1_batch_' + Math.random().toString(36).slice(2, 10) : null;
      db.exec(nested ? `SAVEPOINT ${sp}` : 'BEGIN IMMEDIATE');
      try {
        const results = queries.map(({sql, parameters}) => {
          const query = db.prepare(sql);
          if (query.columns().length) return {success: true, results: query.all(...parameters)};
          return {success: true, results: [], meta: query.run(...parameters)};
        });
        db.exec(nested ? `RELEASE SAVEPOINT ${sp}` : 'COMMIT');
        return results;
      } catch (error) {
        db.exec(nested ? `ROLLBACK TO SAVEPOINT ${sp}; RELEASE SAVEPOINT ${sp}` : 'ROLLBACK');
        throw error;
      }
    }
  };
}
