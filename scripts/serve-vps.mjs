import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(process.argv[2] || process.cwd());
const PORT = Number(process.env.PORT || 8100);
const HOST = process.env.HOST || '127.0.0.1';
const DB_PATH = resolve(process.env.BESTSELL_DB_PATH || join(ROOT, '.bestsell-data', 'bestsell.sqlite'));
const SAAS_ROOT = join(ROOT, 'saas-ui');

mkdirSync(dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = NORMAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec(`
  CREATE TABLE IF NOT EXISTS staging_studio_backups (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    page_key TEXT NOT NULL,
    trigger_type TEXT NOT NULL,
    label TEXT NOT NULL,
    blocks_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_studio_backups_store ON staging_studio_backups(store_id, page_key, created_at DESC);

  CREATE TABLE IF NOT EXISTS b2b_quote_requests (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    product_id TEXT,
    product_name TEXT NOT NULL,
    sku TEXT DEFAULT '',
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    customer_email TEXT DEFAULT '',
    organization_name TEXT DEFAULT '',
    quantity INTEGER DEFAULT 1,
    need_vat INTEGER DEFAULT 0,
    notes TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'NEW',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_b2b_quotes_store ON b2b_quote_requests (store_id, status, created_at DESC);
`);

try {
  const prodCols = db.prepare('PRAGMA table_info(tenant_products)').all().map(c => c.name);
  if (prodCols.length > 0) {
    if (!prodCols.includes('product_type')) db.exec("ALTER TABLE tenant_products ADD COLUMN product_type TEXT DEFAULT 'general';");
    if (!prodCols.includes('selling_mode')) db.exec("ALTER TABLE tenant_products ADD COLUMN selling_mode TEXT DEFAULT 'listed';");
    if (!prodCols.includes('price_display_text')) db.exec("ALTER TABLE tenant_products ADD COLUMN price_display_text TEXT DEFAULT '';");
    if (!prodCols.includes('attributes_json')) db.exec("ALTER TABLE tenant_products ADD COLUMN attributes_json TEXT DEFAULT '[]';");
    if (!prodCols.includes('b2b_quote_enabled')) db.exec("ALTER TABLE tenant_products ADD COLUMN b2b_quote_enabled INTEGER DEFAULT 0;");
    if (!prodCols.includes('b2b_quote_note')) db.exec("ALTER TABLE tenant_products ADD COLUMN b2b_quote_note TEXT DEFAULT '';");
  }
} catch {}

try {
  const memberCols = db.prepare('PRAGMA table_info(store_memberships)').all().map(c => c.name);
  if (memberCols.length > 0 && !memberCols.includes('notes')) {
    db.exec("ALTER TABLE store_memberships ADD COLUMN notes TEXT DEFAULT '';");
  }
} catch {}

// Idempotently apply all Drizzle migrations 0000..0014
const drizzleDir = join(ROOT, 'drizzle');
const journal = JSON.parse(readFileSync(join(drizzleDir, 'meta/_journal.json'), 'utf8'));
const existingTables = new Set(
  db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name)
);

for (const { tag } of journal.entries) {
  if (tag === '0000_init_staging_orders' && existingTables.has('staging_orders')) continue;
  if (tag === '0001_add_order_fulfillment') {
    const cols = db.prepare('PRAGMA table_info(staging_orders)').all().map(c => c.name);
    if (cols.includes('fulfillment_method')) continue;
  }
  if (tag === '0002_add_studio_pages' && existingTables.has('staging_studio_pages')) continue;
  if (tag === '0003_add_real_estate' && existingTables.has('re_projects')) continue;
  if (tag === '0004_add_project_site_ids') {
    const cols = db.prepare('PRAGMA table_info(re_projects)').all().map(c => c.name);
    if (cols.includes('project_id')) continue;
  }
  if (tag === '0005_add_site_slug_redirects' && existingTables.has('site_slug_redirects')) continue;
  if (tag === '0006_add_deal_engines' && existingTables.has('deals')) continue;
  if (tag === '0007_add_site_domains' && existingTables.has('site_domains')) continue;
  if (tag === '0008_add_media_assets' && existingTables.has('media_assets')) continue;
  if (tag === '0009_add_routing_settings' && existingTables.has('tenant_routing_settings')) continue;
  if (tag === '0010_add_auth_v2_core' && existingTables.has('users')) continue;
  if (tag === '0011_add_auth_v2_p02_mfa_email_change' && existingTables.has('auth_security_tokens')) continue;
  if (tag === '0012_add_tenant_entitlements' && existingTables.has('tenant_entitlements')) continue;
  if (tag === '0013_add_glp_pages_and_versions') {
    const inHist = existingTables.has('schema_migrations') && Boolean(db.prepare('SELECT 1 FROM schema_migrations WHERE tag = ?').get(tag));
    if (inHist || (existingTables.has('glp_pages') && existingTables.has('glp_page_locales') && existingTables.has('glp_page_versions'))) continue;
  }
  if (tag === '0014_add_idempotency_keys' && existingTables.has('idempotency_keys')) continue;
  if (tag === '0018_plans_entitlements_and_quotas') {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE tag = ?').get(tag)) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(readFileSync(join(drizzleDir, tag + '.sql'), 'utf8'));
      db.prepare('INSERT INTO schema_migrations (tag, applied_at) VALUES (?, ?)').run(tag, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    continue;
  }
  if (tag === '0021_tenant_store_industry') {
    const tssCols = db.prepare('PRAGMA table_info(tenant_store_settings)').all().map(c => c.name);
    if (tssCols.length === 0 || tssCols.includes('industry')) continue;
    db.exec(readFileSync(join(drizzleDir, tag + '.sql'), 'utf8'));
    continue;
  }
  db.exec(readFileSync(join(drizzleDir, tag + '.sql'), 'utf8'));
  if (tag === '0013_add_glp_pages_and_versions') {
    db.prepare('INSERT OR IGNORE INTO schema_migrations (tag, applied_at) VALUES (?, ?)').run(tag, new Date().toISOString());
  }
}

const worker = (await import(pathToFileURL(join(ROOT, 'worker/index.js')))).default;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

const IMMUTABLE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg', '.woff2', '.woff', '.ttf', '.ico', '.mp4', '.webm']);

const baseEnv = {
  DB: {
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
  },
  ASSETS: {
    async fetch(req) {
      const u = new URL(req.url);
      let rel = decodeURIComponent(u.pathname);
      if (rel.startsWith('/saas-ui/')) rel = rel.slice('/saas-ui/'.length);
      else if (rel.startsWith('/')) rel = rel.slice(1);
      if (!rel || rel.endsWith('/')) rel = rel + 'index.html';
      if (!extname(rel)) {
        if (existsSync(resolve(SAAS_ROOT, rel + '.html'))) rel = rel + '.html';
      } else if (rel.endsWith('.htm') && !existsSync(resolve(SAAS_ROOT, rel))) {
        if (existsSync(resolve(SAAS_ROOT, rel + 'l'))) rel = rel + 'l';
      }
      const target = resolve(SAAS_ROOT, normalize(rel));
      if (!target.startsWith(SAAS_ROOT) || !existsSync(target) || statSync(target).isDirectory()) {
        return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
      const data = readFileSync(target);
      const ext = extname(target).toLowerCase();
      const ct = MIME[ext] || 'application/octet-stream';
      const cacheControl = IMMUTABLE_EXTS.has(ext) ? 'public, max-age=3600' : 'no-cache';
      return new Response(req.method === 'HEAD' ? null : data, {
        status: 200,
        headers: { 'Content-Type': ct, 'Cache-Control': cacheControl },
      });
    },
  },
  BESTSELL_OWNER_MOCVI_PASSWORD: process.env.BESTSELL_OWNER_MOCVI_PASSWORD || '',
  BESTSELL_OWNER_AURASLEEP_PASSWORD: process.env.BESTSELL_OWNER_AURASLEEP_PASSWORD || '',
  BESTSELL_EDITOR_MOCVI_PASSWORD: process.env.BESTSELL_EDITOR_MOCVI_PASSWORD || '',
  BESTSELL_SALE1_MOCVI_PASSWORD: process.env.BESTSELL_SALE1_MOCVI_PASSWORD || '',
  BESTSELL_SALE2_MOCVI_PASSWORD: process.env.BESTSELL_SALE2_MOCVI_PASSWORD || '',
  BESTSELL_SALE1_AURASLEEP_PASSWORD: process.env.BESTSELL_SALE1_AURASLEEP_PASSWORD || '',
  BESTSELL_PLATFORM_ADMIN_PASSWORD: process.env.BESTSELL_PLATFORM_ADMIN_PASSWORD || '',
  ALLOW_LOCAL_TRUSTED_HOST_HEADER: '0',
  ALLOW_LOCAL_MOCK_DOMAIN_VERIFY: '0',
  ALLOW_STAGING_EMAIL_OUTBOX: process.env.ALLOW_STAGING_EMAIL_OUTBOX ?? '1',
  ALLOW_PUBLIC_SEO_INDEX: process.env.ALLOW_PUBLIC_SEO_INDEX ?? '1',
  REQUIRE_PLATFORM_ADMIN_MFA: process.env.REQUIRE_PLATFORM_ADMIN_MFA ?? '0',
  TRUST_CF_CONNECTING_IP: process.env.TRUST_CF_CONNECTING_IP ?? '0',
  CSP_MODE: process.env.CSP_MODE || 'enforce',
  BESTSELL_EMAIL_PROVIDER: process.env.BESTSELL_EMAIL_PROVIDER || 'local_outbox',
  BESTSELL_EMAIL_FROM: process.env.BESTSELL_EMAIL_FROM || 'no-reply@bestsell.vn',
  BESTSELL_EMAIL_RELAY_URL: process.env.BESTSELL_EMAIL_RELAY_URL || '',
  BESTSELL_EMAIL_RELAY_TOKEN: process.env.BESTSELL_EMAIL_RELAY_TOKEN || '',
  BANK_WEBHOOK_API_KEY: process.env.BANK_WEBHOOK_API_KEY || process.env.SEPAY_WEBHOOK_API_KEY || '',
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || '',
  GOOGLE_OAUTH_REDIRECT_URI: process.env.GOOGLE_OAUTH_REDIRECT_URI || '',
  BESTSELL_ALLOW_LOCAL_TEST_HOSTS: process.env.BESTSELL_ALLOW_LOCAL_TEST_HOSTS || '',
};

const SAFE_HOST_RE = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::(\d{1,5}))?$/;

function isValidHttpHostHeader(rawHost) {
  const m = SAFE_HOST_RE.exec(rawHost);
  if (!m) return false;
  if (m[1] !== undefined) {
    if (m[1].length > 1 && m[1].startsWith('0')) return false;
    const port = Number(m[1]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }
  return true;
}

const server = http.createServer(async (req, res) => {
  try {
    const chunks = [];
    let bodyBytes = 0;
    const maxBodyBytes = 12 * 1024 * 1024; // 12 MB cap for media uploads
    for await (const chunk of req) {
      bodyBytes += chunk.length;
      if (bodyBytes > maxBodyBytes) {
        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'PAYLOAD_TOO_LARGE' }));
        return;
      }
      chunks.push(chunk);
    }
    const bodyBuf = chunks.length ? Buffer.concat(chunks) : undefined;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined) continue;
      if (Array.isArray(v)) v.forEach(item => headers.append(k, item));
      else headers.set(k, v);
    }

    const rawHost = String(req.headers.host || '').trim().toLowerCase();
    if (!rawHost || !isValidHttpHostHeader(rawHost)) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, code: 'INVALID_HOST', error: 'Invalid or missing Host header.' }));
      return;
    }
    const safeHost = rawHost;
    const rawProto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim().toLowerCase();
    const proto = rawProto === 'https' ? 'https' : 'http';
    const url = `${proto}://${safeHost}${req.url || '/'}`;

    const peerIp = req.socket?.remoteAddress || '';
    const isLoopbackProxy = peerIp === '127.0.0.1' || peerIp === '::1' || peerIp === '::ffff:127.0.0.1';
    const xRealIp = isLoopbackProxy ? String(req.headers['x-real-ip'] || '').trim() : '';
    const clientIp = xRealIp || peerIp;

    const init = {
      method: req.method,
      headers,
      ...(req.method !== 'GET' && req.method !== 'HEAD' && bodyBuf ? { body: bodyBuf } : {}),
    };

    const reqEnv = {
      ...baseEnv,
      __LOCAL_PEER_IS_LOOPBACK: isLoopbackProxy,
      __LOCAL_TEST_CLIENT_IP_RESOLVER: () => clientIp,
    };

    const response = await worker.fetch(new Request(url, init), reqEnv, {});
    const outHeaders = {};
    response.headers.forEach((v, k) => {
      if (k.toLowerCase() === 'set-cookie') {
        if (!outHeaders['set-cookie']) outHeaders['set-cookie'] = [];
        outHeaders['set-cookie'].push(v);
      } else {
        outHeaders[k] = v;
      }
    });
    if (typeof response.headers.getSetCookie === 'function') {
      const cookies = response.headers.getSetCookie();
      if (cookies.length) outHeaders['set-cookie'] = cookies;
    }
    res.writeHead(response.status, outHeaders);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const ab = await response.arrayBuffer();
    res.end(Buffer.from(ab));
  } catch (err) {
    console.error('[bestsell-vps] unhandled error:', err);
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'INTERNAL_SERVER_ERROR' }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`BESTSELL_VPS_READY http://${HOST}:${PORT} db=${DB_PATH}`);
});
