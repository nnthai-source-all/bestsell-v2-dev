// BestSell V2 — Phase 1 Host-Resolves-Store Routing & Gating
// Single source of truth for host classification, site_id target resolution,
// compatibility mapping, transactional write guards, strict Origin verification,
// and target-scoped static asset / route allowlists.

export const MAIN_PUBLIC_ORIGIN = "https://bestsell.vn";
export const MANAGED_SUBDOMAIN_TOKEN = "bestsell-managed-subdomain";

// Exact-match compatibility mapping while site_domains does not yet have rows
// for these two existing live shops (no startsWith!).
export const LEGACY_COMPAT_SHOP_HOSTS = Object.freeze({
  "shophongto.bestsell.vn": "shophongto",
  "thao-rita.bestsell.vn": "thao-rita",
});

export const PROTECTED_LEGACY_HOSTS = new Set(
  Object.keys(LEGACY_COMPAT_SHOP_HOSTS).map((h) => h.toLowerCase())
);

export function isProtectedLegacyHost(host) {
  const clean = String(host || "").trim().toLowerCase().replace(/:\d+$/, "").replace(/\.+$/, "");
  return Boolean(clean && PROTECTED_LEGACY_HOSTS.has(clean));
}

export function getLegacyHostForTenant(tenantId) {
  const clean = String(tenantId || "").trim().toLowerCase();
  if (!clean) return null;
  for (const [host, tid] of Object.entries(LEGACY_COMPAT_SHOP_HOSTS)) {
    if (String(tid).toLowerCase() === clean) return host.toLowerCase();
  }
  return null;
}

// Must match saas-ui/js/shop-page.js bindCanonicalStoreId() regex verbatim
export const SHOP_PAGE_STORE_ID_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;

export function isSupportedShopStoreId(storeId) {
  const clean = String(storeId || "").trim().toLowerCase();
  return SHOP_PAGE_STORE_ID_RE.test(clean);
}

// Only explicitly configured system subdomains pass through as system hosts;
// all other reserved/system subdomains (admin, api, app, mail, ...) return 404.
export const ALLOWED_SYSTEM_SUBDOMAINS = new Set(["www1", "staging"]);

const SINGLE_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const SDVICO_IMAGE_RE = /^\/saas-ui\/demos\/sdvico\/images\/[a-z0-9._-]+\.(?:png|jpe?g|webp|svg)$/;
const STUDIO_DEMO_IMAGE_RE = /^\/saas-ui\/demos\/[a-z0-9-]+\/images\/[a-z0-9._-]+\.(?:png|jpe?g|webp|svg)$/;
const RESERVED_SINGLE_SLUGS = new Set(
  "admin api assets auth bds builder commerce docs favicon js mocvi orders pricing prototype quote saas-ui sites templates v2".split(" ")
);

export const TENANT_CSS_ALLOWED_EXTS = new Set([".css"]);
export const TENANT_ASSET_ALLOWED_EXTS = new Set([
  ".css",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".svg",
  ".ico",
  ".woff2",
  ".woff",
  ".ttf",
]);
export const TENANT_ALLOWED_EXACT_ASSETS = new Set([
  "assets/docs/bestsell-brochure-sample.pdf",
]);
const VALID_STATIC_TARGET_KINDS = new Set(["shop", "re_project", "studio", "builder_site"]);
const SAFE_TENANT_REL_PATH_RE = /^[a-z0-9._/-]+$/;

const SHOP_ALLOWED_SCRIPTS = new Set([
  "/saas-ui/js/shop-page.js",
  "/saas-ui/js/public-write.js",
]);
const RE_ALLOWED_SCRIPTS = new Set([
  "/saas-ui/js/re-master-store.js",
  "/saas-ui/js/public-write.js",
  "/saas-ui/demos/re-master/re-master-page.js",
]);
const STUDIO_ALLOWED_SCRIPTS = new Set([
  "/saas-ui/js/public-write.js",
  "/saas-ui/js/published-site.js",
]);

function cleanHostname(raw) {
  return String(raw || "").trim().toLowerCase().replace(/:\d+$/, "").replace(/\.+$/, "");
}

function isCloudflareRequest(request) {
  return Boolean(request && typeof request.cf === "object" && request.cf !== null);
}

function allowLocalTestHosts(request, env) {
  if (isCloudflareRequest(request)) return false;
  return String(env?.BESTSELL_ALLOW_LOCAL_TEST_HOSTS || "").trim() === "1";
}

function allowLoopbackMainHost(request, env, url) {
  if (isCloudflareRequest(request)) return false;
  if (env && Object.prototype.hasOwnProperty.call(env, "__LOCAL_PEER_IS_LOOPBACK")) {
    if (env.__LOCAL_PEER_IS_LOOPBACK !== true) return false;
    // On serve-vps.mjs without explicit local-test flag, restrict loopback strictly to /api/health
    if (!allowLocalTestHosts(request, env)) {
      return url?.pathname === "/api/health";
    }
    return true;
  }
  return true;
}

/**
 * Resolve target kind strictly by full-string site_id convention (never splitting on '-'):
 * - `shop-${tenantId}` -> shop
 * - `studio-${tenantId}` -> studio
 * - `site-${tenantId}` with published row in `staging_studio_pages` -> builder_site (production Studio site convention)
 * - otherwise must match a published row in `re_projects` for `(site_id, store_id)` -> re_project
 */
export async function resolveDomainTarget(db, row) {
  if (!row || !row.tenant_id || !row.site_id) return null;
  const tenantId = String(row.tenant_id).trim().toLowerCase();
  const siteId = String(row.site_id).trim();
  if (!tenantId || !siteId) return null;

  if (siteId === `shop-${tenantId}`) {
    return { targetKind: "shop", tenantId, siteId, projectId: null, projectSlug: null };
  }
  if (siteId === `studio-${tenantId}`) {
    return { targetKind: "studio", tenantId, siteId, projectId: null, projectSlug: null };
  }
  if (siteId === `site-${tenantId}`) {
    const pub = await db.prepare(
      "SELECT 1 FROM staging_studio_pages WHERE store_id = ? AND revision_kind = 'published' LIMIT 1"
    ).bind(tenantId).first();
    if (!pub) return null;
    return { targetKind: "builder_site", tenantId, siteId, projectId: null, projectSlug: null };
  }

  const proj = await db.prepare(
    "SELECT project_id, site_id, store_id, slug FROM re_projects " +
    "WHERE site_id = ? AND store_id = ? AND published_json IS NOT NULL LIMIT 1"
  ).bind(siteId, tenantId).first();
  if (!proj) return null;

  return {
    targetKind: "re_project",
    tenantId,
    siteId,
    projectId: proj.project_id,
    projectSlug: proj.slug,
  };
}

/**
 * Five-way host classifier executed BEFORE every route handler.
 * Never treats unclassified/unknown hosts as `main`.
 */
export async function classifyRequestHost(request, env, url, deps) {
  const { resolveTrustedHost, isSystemSubdomain, normalizeCustomDomain } = deps;
  const host = cleanHostname(resolveTrustedHost(request, env, url));
  if (!host) {
    return { kind: "unassigned", host: "", reason: "EMPTY_HOST" };
  }

  const localAllowed = allowLocalTestHosts(request, env);
  const loopbackAllowed = allowLoopbackMainHost(request, env, url);

  // 1. Main host (production main domain; loopback separated from test hosts)
  if (
    host === "bestsell.vn" ||
    host === "www.bestsell.vn" ||
    (loopbackAllowed && (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]"
    )) ||
    (localAllowed && (
      host === "bestsell.local" ||
      host === "dev.bestsell.local"
    ))
  ) {
    return { kind: "main", host };
  }

  // 2/3/4. Any *.bestsell.vn (or *.localhost in local/test harness)
  const isBestSellSub = host.endsWith(".bestsell.vn");
  const isLocalSub = localAllowed && host.endsWith(".localhost");
  if (isBestSellSub || isLocalSub) {
    const suffix = isBestSellSub ? ".bestsell.vn" : ".localhost";
    const prefix = host.slice(0, -suffix.length);
    if (!prefix || prefix.includes(".") || !SINGLE_LABEL_RE.test(prefix)) {
      return { kind: "unassigned", host, reason: "INVALID_OR_MULTILABEL_SUBDOMAIN" };
    }
    const label = prefix;
    if (isSystemSubdomain(label)) {
      if (ALLOWED_SYSTEM_SUBDOMAINS.has(label)) {
        return { kind: "system", host, label };
      }
      return { kind: "unassigned", host, reason: "SYSTEM_SUBDOMAIN_BLOCKED" };
    }

    const canonicalDomain = `${label}.bestsell.vn`;
    if (!env?.DB) {
      return { kind: "db_error", host, domain: canonicalDomain, reason: "DB_UNAVAILABLE" };
    }

    let domainRow;
    try {
      domainRow = await env.DB.prepare(
        "SELECT domain, site_id, tenant_id, verification_token, dns_status, ssl_status, updated_at " +
        "FROM site_domains WHERE domain = ? LIMIT 1"
      ).bind(canonicalDomain).first();
    } catch {
      return { kind: "db_error", host, domain: canonicalDomain, reason: "DOMAIN_LOOKUP_FAILED" };
    }

    if (domainRow) {
      if (
        domainRow.verification_token !== MANAGED_SUBDOMAIN_TOKEN ||
        domainRow.dns_status !== "verified" ||
        domainRow.ssl_status !== "active"
      ) {
        return { kind: "unassigned", host, domain: canonicalDomain, reason: "DOMAIN_INACTIVE" };
      }
      let target;
      try {
        target = await resolveDomainTarget(env.DB, domainRow);
      } catch {
        return { kind: "db_error", host, domain: canonicalDomain, reason: "TARGET_LOOKUP_FAILED" };
      }
      if (!target) {
        return { kind: "unassigned", host, domain: canonicalDomain, reason: "INVALID_TARGET" };
      }
      return {
        kind: "tenant_host",
        host,
        domain: canonicalDomain,
        label,
        tenantId: target.tenantId,
        targetKind: target.targetKind,
        siteId: target.siteId,
        projectId: target.projectId,
        projectSlug: target.projectSlug,
        source: "site_domains",
      };
    }

    // No row in site_domains: exact-match compatibility mapping for the two existing live shops
    const compatTenant = Object.prototype.hasOwnProperty.call(LEGACY_COMPAT_SHOP_HOSTS, canonicalDomain)
      ? LEGACY_COMPAT_SHOP_HOSTS[canonicalDomain]
      : null;
    if (compatTenant) {
      return {
        kind: "tenant_host",
        host,
        domain: canonicalDomain,
        label,
        tenantId: compatTenant,
        targetKind: "shop",
        siteId: `shop-${compatTenant}`,
        projectId: null,
        projectSlug: null,
        source: "compat",
      };
    }

    return { kind: "unassigned", host, domain: canonicalDomain, reason: "UNASSIGNED_SUBDOMAIN" };
  }

  // 5. Custom domain outside bestsell.vn: require active verified row in site_domains; fail closed (404 / 503)
  const customDomain = normalizeCustomDomain(host);
  if (customDomain) {
    if (!env?.DB) {
      return { kind: "db_error", host, domain: customDomain, reason: "DB_UNAVAILABLE" };
    }
    let domainRow;
    try {
      domainRow = await env.DB.prepare(
        "SELECT domain, site_id, tenant_id, verification_token, dns_status, ssl_status, updated_at " +
        "FROM site_domains WHERE domain = ? AND dns_status = 'verified' AND ssl_status = 'active' LIMIT 1"
      ).bind(customDomain).first();
    } catch {
      return { kind: "db_error", host, domain: customDomain, reason: "DOMAIN_LOOKUP_FAILED" };
    }
    if (!domainRow) {
      return { kind: "unassigned", host, domain: customDomain, reason: "UNASSIGNED_CUSTOM_DOMAIN" };
    }
    let resolved = null;
    try {
      resolved = await resolveDomainTarget(env.DB, domainRow);
    } catch {
      return { kind: "db_error", host, domain: customDomain, reason: "TARGET_RESOLUTION_FAILED" };
    }
    return {
      kind: "custom_domain",
      host,
      domain: customDomain,
      tenantId: resolved?.tenantId || String(domainRow.tenant_id || "").trim().toLowerCase() || null,
      targetKind: resolved?.targetKind || null,
      siteId: resolved?.siteId || String(domainRow.site_id || "").trim() || null,
      projectId: resolved?.projectId || null,
      projectSlug: resolved?.projectSlug || null,
      source: "site_domains",
    };
  }

  return { kind: "unassigned", host, reason: "UNCLASSIFIED_HOST" };
}

/**
 * Whether static file responses on this host are governed by the final-path
 * allowlist and require a trusted resolved asset path from env.ASSETS.
 */
export function isPolicyScopedStaticHost(hostCtx) {
  return hostCtx?.kind === "tenant_host" || hostCtx?.kind === "custom_domain";
}

/**
 * Build an atomic SQLite assertion statement to include INSIDE db.batch([...])
 * for every tenant-host write (orders, b2b-quotes, leads, bookings).
 *
 * When the mapping is still valid, `WHERE NOT (...)` evaluates to false and inserts 0 rows.
 * When the mapping has changed/been revoked/unpublished, it attempts to insert NULL into
 * NOT NULL column `site_domains.site_id`, forcing SQLite/D1 to abort and roll back the
 * ENTIRE transaction (including primary rows, snapshots, assignments, and idempotency keys).
 */
export function buildHostMappingGuardStatement(db, hostCtx) {
  if (!hostCtx || hostCtx.kind !== "tenant_host" || !db) return null;

  if (hostCtx.source === "site_domains") {
    if (hostCtx.targetKind === "re_project") {
      return db.prepare(
        "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
        "SELECT NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL " +
        "WHERE NOT EXISTS (" +
          "SELECT 1 FROM site_domains d " +
          "JOIN re_projects p ON p.site_id = d.site_id AND p.store_id = d.tenant_id " +
          "WHERE d.domain = ? AND d.site_id = ? AND d.tenant_id = ? " +
          "AND d.verification_token = ? AND d.dns_status = 'verified' AND d.ssl_status = 'active' " +
          "AND p.project_id = ? AND p.published_json IS NOT NULL" +
        ")"
      ).bind(hostCtx.domain, hostCtx.siteId, hostCtx.tenantId, MANAGED_SUBDOMAIN_TOKEN, hostCtx.projectId);
    }
    return db.prepare(
      "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
      "SELECT NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL " +
      "WHERE NOT EXISTS (" +
        "SELECT 1 FROM site_domains " +
        "WHERE domain = ? AND site_id = ? AND tenant_id = ? " +
        "AND verification_token = ? AND dns_status = 'verified' AND ssl_status = 'active'" +
      ")"
    ).bind(hostCtx.domain, hostCtx.siteId, hostCtx.tenantId, MANAGED_SUBDOMAIN_TOKEN);
  }

  // Compat source: valid only if exact compat pair AND (no row exists OR newly migrated row matches completely)
  const compatTenant = Object.prototype.hasOwnProperty.call(LEGACY_COMPAT_SHOP_HOSTS, hostCtx.domain)
    ? LEGACY_COMPAT_SHOP_HOSTS[hostCtx.domain]
    : null;
  if (!compatTenant || compatTenant !== hostCtx.tenantId || hostCtx.targetKind !== "shop") {
    // Always fail closed
    return db.prepare(
      "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
      "SELECT NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL"
    );
  }
  return db.prepare(
    "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
    "SELECT NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL " +
    "WHERE NOT (" +
      "NOT EXISTS (SELECT 1 FROM site_domains WHERE domain = ?) " +
      "OR EXISTS (" +
        "SELECT 1 FROM site_domains " +
        "WHERE domain = ? AND site_id = ? AND tenant_id = ? " +
        "AND verification_token = ? AND dns_status = 'verified' AND ssl_status = 'active'" +
      ")" +
    ")"
  ).bind(hostCtx.domain, hostCtx.domain, hostCtx.siteId, hostCtx.tenantId, MANAGED_SUBDOMAIN_TOKEN);
}

export function isHostMappingGuardError(err) {
  const msg = String(err?.message || err || "");
  return /NOT NULL constraint failed:\s*site_domains\.site_id\b/i.test(msg);
}

/**
 * Strict Origin check for public write POSTs on tenant hosts:
 * - Rejects cross-site Sec-Fetch-Site
 * - Requires non-empty, non-"null" Origin header matching exact url.origin
 * - NEVER accepts Referer as a substitute for Origin
 */
export function requireStrictSameOrigin(request, url) {
  const secFetchSite = (request.headers.get("Sec-Fetch-Site") || "").trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin") {
    return {
      ok: false,
      status: 403,
      code: secFetchSite === "cross-site" ? "CROSS_SITE_FORBIDDEN" : "INVALID_FETCH_SITE",
      error: "Yêu cầu không xuất phát từ cùng origin.",
    };
  }
  const rawOrigin = request.headers.get("Origin");
  if (rawOrigin === null || rawOrigin.trim() === "") {
    return {
      ok: false,
      status: 403,
      code: "MISSING_ORIGIN",
      error: "Thiếu header Origin hợp lệ cho thao tác ghi.",
    };
  }
  const trimmed = rawOrigin.trim();
  if (trimmed.toLowerCase() === "null") {
    return {
      ok: false,
      status: 403,
      code: "INVALID_ORIGIN",
      error: "Origin null không được chấp nhận.",
    };
  }
  let parsedOrigin = null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      parsedOrigin = parsed.origin;
    }
  } catch {}
  if (!parsedOrigin || parsedOrigin !== url.origin) {
    return {
      ok: false,
      status: 403,
      code: "INVALID_ORIGIN",
      error: "Origin không khớp với máy chủ.",
    };
  }
  return { ok: true };
}

/**
 * Validate query/body storeId & shop parameters on tenant hosts (rejects non-string
 * types and any value that disagrees with hostCtx.tenantId).
 */
export function verifyNoConflictingStoreParams(url, body, hostCtx) {
  if (!hostCtx || hostCtx.kind !== "tenant_host") return { ok: true };
  if (url && url.searchParams) {
    for (const k of ["shop", "storeId"]) {
      for (const v of url.searchParams.getAll(k)) {
        const clean = String(v || "").trim().toLowerCase();
        if (clean && clean !== hostCtx.tenantId) {
          return { ok: false, status: 404, code: "STORE_MISMATCH", error: "Tham số cửa hàng không khớp với tên miền hiện tại." };
        }
      }
    }
  }
  if (body && typeof body === "object") {
    for (const k of ["storeId", "shop"]) {
      if (Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined) {
        if (typeof body[k] !== "string") {
          return { ok: false, status: 400, code: "INVALID_STORE_PARAM", error: "Tham số cửa hàng không hợp lệ." };
        }
        const clean = body[k].trim().toLowerCase();
        if (clean && clean !== hostCtx.tenantId) {
          return { ok: false, status: 404, code: "STORE_MISMATCH", error: "Cửa hàng không khớp với tên miền hiện tại." };
        }
      }
    }
  }
  return { ok: true };
}

/**
 * Validate expectedStoreId (from JSON body or header `X-BestSell-Expected-Store`)
 * on tenant-host writes to prevent stale tabs from writing after host reassignment.
 */
export function verifyExpectedStoreId(request, body, hostCtx) {
  if (!hostCtx || hostCtx.kind !== "tenant_host") return { ok: true };
  if (body && Object.prototype.hasOwnProperty.call(body, "expectedStoreId") && body.expectedStoreId !== undefined && typeof body.expectedStoreId !== "string") {
    return { ok: false, status: 400, code: "INVALID_EXPECTED_STORE", error: "Mã cửa hàng kỳ vọng không hợp lệ." };
  }
  const fromBody = typeof body?.expectedStoreId === "string" ? body.expectedStoreId.trim().toLowerCase() : "";
  const fromHeader = (request.headers.get("X-BestSell-Expected-Store") || "").trim().toLowerCase();
  if (fromBody && fromHeader && fromBody !== fromHeader) {
    return { ok: false, status: 409, code: "STORE_CONTEXT_MISMATCH", error: "Mã cửa hàng kỳ vọng không nhất quán. Vui lòng tải lại trang." };
  }
  const expected = fromBody || fromHeader;
  if (!expected) {
    return { ok: false, status: 409, code: "MISSING_EXPECTED_STORE", error: "Thiếu mã cửa hàng kỳ vọng từ phiên tải trang. Vui lòng tải lại trang." };
  }
  if (expected !== hostCtx.tenantId) {
    return { ok: false, status: 409, code: "STALE_STORE_CONTEXT", error: "Cửa hàng tại địa chỉ này vừa thay đổi. Vui lòng tải lại trang." };
  }
  return { ok: true };
}

/**
 * Canonicalize a request pathname to its final `saas-ui/`-relative static path
 * for tenant-host static policy checks. Rejects malformed encoding, double encoding,
 * path traversal (`..`/`.`), double slashes (`//`), backslashes, null bytes,
 * and trailing slashes/dots.
 */
export function canonicalizeTenantStaticRelPath(rawPathname) {
  if (typeof rawPathname !== "string" || !rawPathname) return null;
  if (rawPathname.includes("//") || rawPathname.includes("\\") || rawPathname.includes("\0")) return null;
  if (/%(?:2f|5c|2e|00)/i.test(rawPathname)) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }
  if (!decoded || decoded.includes("//") || decoded.includes("\\") || decoded.includes("\0") || decoded.includes("%")) {
    return null;
  }
  if (decoded.endsWith("/") || decoded.endsWith(".")) return null;
  let rel;
  if (decoded.startsWith("/saas-ui/")) {
    rel = decoded.slice("/saas-ui/".length);
  } else if (decoded.startsWith("/assets/")) {
    rel = decoded.slice(1);
  } else {
    return null;
  }
  if (!rel || !SAFE_TENANT_REL_PATH_RE.test(rel)) return null;
  const parts = rel.split("/");
  for (const seg of parts) {
    if (!seg || seg === "." || seg === ".." || seg.endsWith(".")) return null;
  }
  return rel;
}

/**
 * Target-scoped static asset allowlist evaluated on the FINAL normalized
 * `saas-ui/`-relative path (never raw user input). Enforces strict directory +
 * lowercase extension allowlists; never permits admin HTML or unlisted scripts.
 */
export function isAllowedTenantFinalStaticPath(relPath, hostCtx, options = {}) {
  if (typeof relPath !== "string" || !relPath) return false;
  if (relPath !== relPath.toLowerCase()) return false;
  if (relPath.startsWith("/") || relPath.endsWith("/") || relPath.endsWith(".") || relPath.includes("//")) return false;
  if (!SAFE_TENANT_REL_PATH_RE.test(relPath)) return false;
  const parts = relPath.split("/");
  for (const seg of parts) {
    if (!seg || seg === "." || seg === ".." || seg.endsWith(".")) return false;
  }
  const base = parts[parts.length - 1];
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx <= 0) return false;
  const ext = base.slice(dotIdx);

  const target = hostCtx?.targetKind;
  if (!VALID_STATIC_TARGET_KINDS.has(target)) return false;
  if (options.allowShopHtml === true && target === "shop" && relPath === "shop.html") {
    return true;
  }
  if (TENANT_ALLOWED_EXACT_ASSETS.has(relPath)) {
    return true;
  }
  if (relPath.startsWith("css/")) {
    return TENANT_CSS_ALLOWED_EXTS.has(ext);
  }
  if (relPath.startsWith("assets/")) {
    return TENANT_ASSET_ALLOWED_EXTS.has(ext);
  }
  const fullPath = "/saas-ui/" + relPath;
  if (target === "shop") {
    if (SHOP_ALLOWED_SCRIPTS.has(fullPath)) return true;
    if (SDVICO_IMAGE_RE.test(fullPath)) return true;
    return false;
  }
  if (target === "re_project") {
    return RE_ALLOWED_SCRIPTS.has(fullPath);
  }
  if (target === "studio" || target === "builder_site") {
    if (STUDIO_ALLOWED_SCRIPTS.has(fullPath)) return true;
    if (STUDIO_DEMO_IMAGE_RE.test(fullPath)) return true;
    return false;
  }
  return false;
}

/**
 * Target-scoped static asset allowlist on tenant hosts (no HTML, no admin scripts).
 * Dispatched directly to static serving BEFORE handleRealEstateSite (fixes P0.1 & P1.4 & P2).
 */
export function isAllowedTenantStaticAsset(pathname, hostCtx) {
  if (pathname === "/favicon.ico" || pathname === "/robots.txt") return true;
  const rel = canonicalizeTenantStaticRelPath(pathname);
  if (!rel) return false;
  return isAllowedTenantFinalStaticPath(rel, hostCtx, { allowShopHtml: false });
}

/**
 * Check whether a request path/method is allowed on a `tenant_host` before dispatching.
 */
export function checkTenantHostRoutePolicy(pathname, method, hostCtx, pageLabels) {
  const m = String(method || "GET").toUpperCase();
  const isRead = m === "GET" || m === "HEAD";

  // 1. Target-scoped static assets
  if (isAllowedTenantStaticAsset(pathname, hostCtx)) {
    return isRead
      ? { allowed: true, directStatic: pathname !== "/favicon.ico" && pathname !== "/robots.txt" }
      : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
  }

  // 2. Scoped media (tenant ownership verified inside handler)
  if (pathname.startsWith("/api/public/media/")) {
    return isRead ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
  }

  // 3. Target-specific allowlists
  if (hostCtx.targetKind === "shop") {
    if (pathname === "/" || pathname === "" || pathname === "/saas-ui/shop.html") {
      return isRead ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
    }
    if (pathname === "/api/public/catalog") {
      return isRead ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
    }
    if (pathname === "/api/public/b2b-quotes") {
      return m === "POST" ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
    }
    if (/^\/api\/public\/stores\/[^/]+\/catalog$/.test(pathname)) {
      return m === "GET" ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
    }
    if (/^\/api\/public\/stores\/[^/]+\/orders$/.test(pathname)) {
      return m === "POST" ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
    }
    if (/^\/api\/public\/shop-content\/[a-z0-9-]+$/.test(pathname)) {
      return isRead ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
    }
    if (pathname.startsWith("/api/public/glp/")) {
      return m === "GET" ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
    }
    return { allowed: false, status: 404, code: "NOT_FOUND", error: "Không tìm thấy trang trên cửa hàng này." };
  }

  if (hostCtx.targetKind === "studio" || hostCtx.targetKind === "builder_site") {
    if (pathname === "/" || pathname === "") {
      return isRead ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
    }
    const slug = pathname.slice(1).replace(/\/$/, "");
    if (pageLabels && pageLabels.has(slug)) {
      return isRead ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
    }
    if (pathname.startsWith("/sites/")) {
      return isRead ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
    }
    if (hostCtx.targetKind === "studio" && pathname.startsWith("/api/public/glp/")) {
      return m === "GET" ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
    }
    return { allowed: false, status: 404, code: "NOT_FOUND", error: "Không tìm thấy trang." };
  }

  if (hostCtx.targetKind === "re_project") {
    if (pathname === "/" || pathname === "") {
      return isRead ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
    }
    if (/^\/api\/public\/re-projects\/[^/]+\/[^/]+(\/leads|\/bookings)?$/.test(pathname)) {
      return { allowed: true };
    }
    if (pathname.startsWith("/api/public/quotes/") || pathname.startsWith("/quote/")) {
      return isRead ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
    }
    // Single-segment project slug — block system/reserved paths like /bds and /bds/ BEFORE slug check!
    const singleMatch = /^\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/.exec(pathname);
    if (singleMatch && !RESERVED_SINGLE_SLUGS.has(singleMatch[1])) {
      return isRead ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
    }
    return { allowed: false, status: 404, code: "NOT_FOUND", error: "Không tìm thấy trang dự án." };
  }

  return { allowed: false, status: 404, code: "NOT_FOUND", error: "Không tìm thấy tài nguyên." };
}
