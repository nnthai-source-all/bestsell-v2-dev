import {sha256Hex} from './crypto.js';
import {isHostMappingGuardError} from './host-routing.js';

const KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
const ENDPOINTS = new Set(['public:orders', 'public:re_leads', 'public:re_bookings']);

export function canonicalJsonStringify(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJsonStringify).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ':' + canonicalJsonStringify(value[key])
    ).join(',') + '}';
  }
  const encoded = JSON.stringify(value);
  if (encoded === undefined || (typeof value === 'number' && !Number.isFinite(value))) {
    throw new TypeError('Idempotency payload must contain JSON values.');
  }
  return encoded;
}

export async function prepareIdempotency(request, env, tenant, endpoint, resource, payload, now = new Date()) {
  const raw = request.headers.get('Idempotency-Key');
  if (raw === null) {
    return env.REQUIRE_PUBLIC_IDEMPOTENCY_KEY === '1'
      ? {error: 'MISSING_IDEMPOTENCY_KEY', status: 400} : {context: null};
  }
  if (!KEY_PATTERN.test(raw)) return {error: 'INVALID_IDEMPOTENCY_KEY', status: 400};
  if (!ENDPOINTS.has(endpoint)) throw new TypeError('Unsupported idempotency endpoint.');
  const keyHash = await sha256Hex('idem-key:v1:' + raw);
  const scopeKey = await sha256Hex('idem-scope:v1:' + tenant + '|' + endpoint + '|' + resource + '|' + keyHash);
  const requestHash = await sha256Hex('idem-req:v1:' + canonicalJsonStringify(payload));
  const requestedTtl = Number(env.IDEMPOTENCY_TTL_SECONDS ?? 86400);
  const ttl = Number.isFinite(requestedTtl) ? Math.max(300, Math.min(604800, requestedTtl)) : 86400;
  return {context: {
    scopeKey, requestHash, tenant, endpoint, resource,
    now: now.toISOString(), expiresAt: new Date(now.getTime() + ttl * 1000).toISOString()
  }};
}

export async function lookupIdempotency(db, context) {
  if (!context) return null;
  const row = await db.prepare(
    'SELECT * FROM idempotency_keys WHERE scope_key = ? AND tenant_id = ? AND endpoint = ?'
  ).bind(context.scopeKey, context.tenant, context.endpoint).first();
  if (!row) return null;
  // Future in-progress leases must be reconciled before any expired-key takeover.
  if (row.status === 'in_progress') return {error: 'IDEMPOTENCY_IN_PROGRESS', status: 409};
  if (row.expires_at <= context.now) return null;
  if (row.request_hash !== context.requestHash) return {error: 'IDEMPOTENCY_KEY_CONFLICT', status: 409};
  return {record: row};
}

export async function commitIdempotency(db, context, resource, statements) {
  const batch = [...statements];
  if (context) {
    batch.unshift(
      db.prepare("DELETE FROM idempotency_keys WHERE scope_key = ? AND status = 'completed' AND expires_at <= ?")
        .bind(context.scopeKey, context.now),
      db.prepare(
        "INSERT INTO idempotency_keys (scope_key, tenant_id, endpoint, resource_scope, request_hash, status, " +
        "resource_type, resource_id, deal_id, response_meta_json, created_at, updated_at, expires_at) " +
        "VALUES (?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?, ?)"
      ).bind(context.scopeKey, context.tenant, context.endpoint, context.resource, context.requestHash,
        resource.type, resource.id, resource.dealId ?? null, JSON.stringify(resource.meta ?? {}),
        context.now, context.now, context.expiresAt)
    );
  }
  try {
    await db.batch(batch);
    if (Math.random() < 0.05) {
      try { await cleanupIdempotency(db); } catch {}
    }
    return {created: true};
  } catch (error) {
    if (isHostMappingGuardError(error)) {
      throw error;
    }
    if (context) {
      const existing = await lookupIdempotency(db, context);
      if (existing) return existing;
      if (/SQLITE_BUSY|database is locked/i.test(String(error?.message || ''))) {
        return {error: 'IDEMPOTENCY_IN_PROGRESS', status: 409};
      }
    }
    throw error;
  }
}

export async function cleanupIdempotency(db, now = new Date()) {
  await db.prepare(
    "DELETE FROM idempotency_keys WHERE scope_key IN (" +
    "SELECT scope_key FROM idempotency_keys WHERE status = 'completed' AND expires_at <= ? LIMIT 50)"
  ).bind(now.toISOString()).run();
}
