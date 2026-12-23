// Re-export shared SQLite D1 adapter (single source of truth with scripts/serve-vps.mjs).
export { createSqliteD1Adapter } from './lib/sqlite-adapter.mjs';
