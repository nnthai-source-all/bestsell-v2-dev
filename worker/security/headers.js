export function baseSecurityHeaders() {
  return {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "same-origin",
    "X-Robots-Tag": "noindex, nofollow",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  };
}

export function publicPageSecurityHeaders(env) {
  const headers = baseSecurityHeaders();
  if (String(env?.ALLOW_PUBLIC_SEO_INDEX || "").trim() === "1") {
    delete headers["X-Robots-Tag"];
  }
  return headers;
}

export const ADMIN_HTML_PATHS = new Set([
  "/saas-ui/auth.html",
  "/saas-ui/account.html",
  "/saas-ui/platform-admin.html",
  "/saas-ui/tenant-admin.html",
  "/saas-ui/builder.html",
  "/saas-ui/media.html",
  "/saas-ui/re-master-admin.html",
  "/saas-ui/izumi-shop-admin.html",
  "/saas-ui/billing.html",
  "/saas-ui/commerce.html",
  "/saas-ui/platform.html",
  "/saas-ui/support.html",
]);

// Trang giới thiệu tĩnh được phép lên Google khi ALLOW_PUBLIC_SEO_INDEX=1.
// Mọi tệp tĩnh khác (trang quản trị, demo, css, js, ảnh) luôn giữ noindex.
export const PUBLIC_INDEXABLE_HTML_PATHS = new Set([
  "/saas-ui/index.html",
  "/saas-ui/pricing.html",
  "/saas-ui/templates.html",
  "/saas-ui/showcase.html",
]);

export function staticAssetSecurityHeaders(env, pathname) {
  const p = String(pathname || "").toLowerCase();
  if (PUBLIC_INDEXABLE_HTML_PATHS.has(p) && !ADMIN_HTML_PATHS.has(p)) {
    return publicPageSecurityHeaders(env);
  }
  return baseSecurityHeaders();
}

export function buildCspPolicy(profile) {
  if (profile === "api") {
    return "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
  }
  if (profile === "glp") {
    return "default-src 'self'; script-src 'self'; style-src-elem 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
  }
  if (profile === "admin") {
    return "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://img.vietqr.io; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
  }
  return "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
}

export function resolveStaticCspProfile(pathname) {
  const p = String(pathname || "").toLowerCase();
  if (p.includes("/demos/glp/")) return "glp";
  if (ADMIN_HTML_PATHS.has(p) || p.startsWith("/auth") || p.startsWith("/account") || p.startsWith("/platform-admin")) {
    return "admin";
  }
  return "public";
}

export function applyCspHeader(headersObjOrMap, env, profile) {
  const mode = String(env?.CSP_MODE || "off").trim().toLowerCase();
  if (mode !== "report-only" && mode !== "enforce") return headersObjOrMap;
  const headerName = mode === "enforce" ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only";
  const value = buildCspPolicy(profile);
  if (headersObjOrMap instanceof Headers) {
    headersObjOrMap.set(headerName, value);
  } else {
    headersObjOrMap[headerName] = value;
  }
  return headersObjOrMap;
}

export function jsonResponse(status, payload, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...baseSecurityHeaders(),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      ...extraHeaders,
    },
  });
}

export function errorResponse(status, code, message) {
  return jsonResponse(status, { ok: false, code, error: message });
}
