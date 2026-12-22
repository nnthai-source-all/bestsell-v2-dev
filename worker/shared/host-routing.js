// BestSell V2 — Phase 1 Host-Resolves-Store Routing & Gating
// Single source of truth for host classification, site_id target resolution,
// compatibility mapping, strict Origin verification, and tenant-host allowlists.

export const MAIN_PUBLIC_ORIGIN = "https://bestsell.vn";
export const MANAGED_SUBDOMAIN_TOKEN = "bestsell-managed-subdomain";

// Exact-match compatibility mapping while site_domains does not yet have rows
// for these two existing live shops (no startsWith!).
export const LEGACY_COMPAT_SHOP_HOSTS = Object.freeze({
  "shophongto.bestsell.vn": "shophongto",
  "thao-rita.bestsell.vn": "thao-rita",
});

const SINGLE_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function cleanHostname(raw) {
  return String(raw || "").trim().toLowerCase().replace(/:\d+$/, "").replace(/\.+$/, "");
}

function isCloudflareRequest(request) {
  return Boolean(request && typeof request.cf === "object" && request.cf !== null);
}

/**
 * Resolve target kind strictly by full-string site_id convention (never splitting on '-'):
 * - `shop-${tenantId}` -> shop
 * - `studio-${tenantId}` -> studio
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
 * Returns:
 *   - { kind: "main", host }
 *   - { kind: "system", host, label }
 *   - { kind: "tenant_host", host, domain, label, tenantId, targetKind, siteId, projectId, projectSlug, source }
 *   - { kind: "custom_domain", host, domain }
 *   - { kind: "unassigned", host, reason }
 *   - { kind: "db_error", host, reason }
 */
export async function classifyRequestHost(request, env, url, deps) {
  const { resolveTrustedHost, isSystemSubdomain, normalizeCustomDomain } = deps;
  const host = cleanHostname(resolveTrustedHost(request, env, url));
  if (!host) {
    return { kind: "unassigned", host: "", reason: "EMPTY_HOST" };
  }

  // 1. Main host (production main domain + non-Cloudflare local dev/test hosts)
  if (
    host === "bestsell.vn" ||
    host === "www.bestsell.vn" ||
    (!isCloudflareRequest(request) && (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]" ||
      host === "bestsell.local" ||
      host === "dev.bestsell.local"
    ))
  ) {
    return { kind: "main", host };
  }

  // 2/3/4. Any *.bestsell.vn (or *.localhost in non-CF local/test harness)
  const isBestSellSub = host.endsWith(".bestsell.vn");
  const isLocalSub = !isCloudflareRequest(request) && host.endsWith(".localhost");
  if (isBestSellSub || isLocalSub) {
    const suffix = isBestSellSub ? ".bestsell.vn" : ".localhost";
    const prefix = host.slice(0, -suffix.length);
    // Reject multi-label (contains '.') or invalid label format
    if (!prefix || prefix.includes(".") || !SINGLE_LABEL_RE.test(prefix)) {
      return { kind: "unassigned", host, reason: "INVALID_OR_MULTILABEL_SUBDOMAIN" };
    }
    const label = prefix;
    if (isSystemSubdomain(label)) {
      return { kind: "system", host, label };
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
      // Row exists in site_domains: must be managed, verified, active, and valid target.
      // Never fall back to compat when a row exists (so revoking/disabling takes effect).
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

  // 5. Custom domain outside bestsell.vn
  const customDomain = normalizeCustomDomain(host);
  if (customDomain) {
    return { kind: "custom_domain", host, domain: customDomain };
  }

  return { kind: "unassigned", host, reason: "UNCLASSIFIED_HOST" };
}

/**
 * Re-verify immediately before any write (order, quote, lead, booking) that the host
 * still maps to the exact same tenantId and targetKind/siteId.
 */
export async function verifyTenantHostMappingAtWrite(db, hostCtx) {
  if (!hostCtx || hostCtx.kind !== "tenant_host") return { ok: true };
  if (!db) return { ok: false, status: 503, code: "DB_UNAVAILABLE", error: "Không thể xác minh ánh xạ tên miền." };
  let row;
  try {
    row = await db.prepare(
      "SELECT domain, site_id, tenant_id, verification_token, dns_status, ssl_status " +
      "FROM site_domains WHERE domain = ? LIMIT 1"
    ).bind(hostCtx.domain).first();
  } catch {
    return { ok: false, status: 503, code: "DOMAIN_REGISTRY_UNAVAILABLE", error: "Không thể xác minh ánh xạ tên miền." };
  }

  if (row) {
    if (
      row.verification_token !== MANAGED_SUBDOMAIN_TOKEN ||
      row.dns_status !== "verified" ||
      row.ssl_status !== "active" ||
      String(row.tenant_id || "").trim().toLowerCase() !== hostCtx.tenantId ||
      String(row.site_id || "").trim() !== hostCtx.siteId
    ) {
      return { ok: false, status: 409, code: "HOST_MAPPING_CHANGED", error: "Địa chỉ cửa hàng vừa thay đổi. Vui lòng tải lại trang." };
    }
    return { ok: true };
  }

  // No row in site_domains: valid only if still a compat host for the same tenant
  const compatTenant = Object.prototype.hasOwnProperty.call(LEGACY_COMPAT_SHOP_HOSTS, hostCtx.domain)
    ? LEGACY_COMPAT_SHOP_HOSTS[hostCtx.domain]
    : null;
  if (compatTenant && compatTenant === hostCtx.tenantId && hostCtx.targetKind === "shop") {
    return { ok: true };
  }
  return { ok: false, status: 409, code: "HOST_MAPPING_CHANGED", error: "Địa chỉ cửa hàng không còn hiệu lực. Vui lòng tải lại trang." };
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
 * Validate expectedStoreId (from JSON body or header `X-BestSell-Expected-Store`)
 * on tenant-host writes to prevent stale tabs from writing after host reassignment.
 */
export function verifyExpectedStoreId(request, body, hostCtx) {
  if (!hostCtx || hostCtx.kind !== "tenant_host") return { ok: true };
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
 * Shared static asset allowlist on tenant hosts (no HTML, no admin scripts/pages).
 */
export function isAllowedTenantSharedAsset(pathname) {
  if (pathname === "/favicon.ico" || pathname === "/robots.txt") return true;
  if (pathname === "/saas-ui/demos/re-master/re-master-page.js") return true;
  if (
    pathname.startsWith("/saas-ui/css/") ||
    pathname.startsWith("/saas-ui/js/") ||
    pathname.startsWith("/saas-ui/assets/") ||
    pathname.startsWith("/assets/")
  ) {
    return !pathname.toLowerCase().endsWith(".html");
  }
  return false;
}

/**
 * Check whether a request path/method is allowed on a `tenant_host` before dispatching.
 * Returns { allowed: true } or { allowed: false, status: 404|405, code, error }.
 */
export function checkTenantHostRoutePolicy(pathname, method, hostCtx, pageLabels) {
  const m = String(method || "GET").toUpperCase();
  const isRead = m === "GET" || m === "HEAD";

  // 1. Shared static assets (CSS, JS, fonts, images, favicon, robots)
  if (isAllowedTenantSharedAsset(pathname)) {
    return isRead
      ? { allowed: true }
      : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
  }

  // 2. Scoped media & GLP & quote routes (tenant ownership verified inside handlers)
  if (pathname.startsWith("/api/public/media/")) {
    return isRead ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
  }
  if (pathname.startsWith("/api/public/glp/")) {
    return m === "GET" ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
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
    return { allowed: false, status: 404, code: "NOT_FOUND", error: "Không tìm thấy trang trên cửa hàng này." };
  }

  if (hostCtx.targetKind === "studio") {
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
    // Single-segment project slug (checked against exact project site_id in handler)
    if (/^\/[a-z0-9]+(?:-[a-z0-9]+)*\/?$/.test(pathname)) {
      return isRead ? { allowed: true } : { allowed: false, status: 405, code: "METHOD_NOT_ALLOWED", error: "Phương thức HTTP không được hỗ trợ." };
    }
    return { allowed: false, status: 404, code: "NOT_FOUND", error: "Không tìm thấy trang dự án." };
  }

  return { allowed: false, status: 404, code: "NOT_FOUND", error: "Không tìm thấy tài nguyên." };
}
