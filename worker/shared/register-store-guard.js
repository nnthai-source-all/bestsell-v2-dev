// BestSell V2 — Atomic Self-Serve Registration Store-Claim Guard
// Single source of truth for durable business tables and atomic user + tenant_owner creation.

// All durable business tables in drizzle/*.sql that prove a store_id/tenant_id is already in use.
export const OWNED_STORE_ID_TABLES = Object.freeze([
  ["store_memberships", "store_id"],
  ["site_domains", "tenant_id"],
  ["reserved_subdomains", "assigned_tenant_id"],
  ["tenant_entitlements", "tenant_id"],
  ["plan_credit_periods", "tenant_id"],
  ["billing_invoices", "tenant_id"],
  ["tenant_credit_balances", "tenant_id"],
  ["tenant_store_settings", "store_id"],
  ["tenant_categories", "store_id"],
  ["tenant_products", "store_id"],
  ["inventory_ledgers", "store_id"],
  ["tenant_payment_settings", "store_id"],
  ["staging_orders", "store_id"],
  ["staging_order_payment_snapshots", "store_id"],
  ["staging_studio_pages", "store_id"],
  ["staging_studio_backups", "store_id"],
  ["re_projects", "store_id"],
  ["re_leads", "store_id"],
  ["deals", "tenant_id"],
  ["quotes", "tenant_id"],
  ["bookings", "tenant_id"],
  ["media_assets", "tenant_id"],
  ["media_asset_rights", "store_id"],
  ["tenant_routing_settings", "tenant_id"],
  ["glp_pages", "store_id"],
  ["glp_page_locales", "store_id"],
  ["glp_page_versions", "store_id"],
]);

// Explicitly excluded ephemeral/log tables (not proof of durable store ownership).
export const EXCLUDED_STORE_ID_TABLES = Object.freeze([
  ["staging_sessions", "store_id", "Phiên đăng nhập tạm thời (TTL), không phải bằng chứng sở hữu."],
  ["auth_audit_logs", "store_id", "Nhật ký kiểm toán, không phải bằng chứng sở hữu."],
  ["idempotency_keys", "tenant_id", "Khóa chống lặp yêu cầu tạm thời (TTL), không phải bằng chứng sở hữu."],
]);

// 27 durable business tables only (used by shop-subdomain step 8 so existing site_domains rows proceed to step 9 SUBDOMAIN_IN_USE).
export const OWNED_STORE_ID_ONLY_EXISTS_SQL = OWNED_STORE_ID_TABLES
  .map(([tbl, col]) => `EXISTS (SELECT 1 FROM ${tbl} WHERE ${col} IS NOT NULL AND LOWER(${col}) = LOWER(?))`)
  .join(" OR ");

export function bindOwnedStoreIdOnlyArgs(storeId) {
  return Array(OWNED_STORE_ID_TABLES.length).fill(storeId);
}

// Full self-serve registration conflict predicate: 27 durable business tables OR managed subdomain label already claimed in site_domains.
export const STORE_ID_IN_USE_EXISTS_SQL =
  OWNED_STORE_ID_ONLY_EXISTS_SQL +
  " OR EXISTS (SELECT 1 FROM site_domains WHERE verification_token = 'bestsell-managed-subdomain' AND LOWER(domain) = LOWER(?) || '.bestsell.vn')";

export function bindStoreIdInUseArgs(storeId) {
  return Array(OWNED_STORE_ID_TABLES.length + 1).fill(storeId);
}

export async function isStoreIdInUseInDb(db, storeId) {
  try {
    const row = await db.prepare(`SELECT 1 AS hit WHERE (${STORE_ID_IN_USE_EXISTS_SQL})`)
      .bind(...bindStoreIdInUseArgs(storeId))
      .first();
    return { ok: true, inUse: Boolean(row) };
  } catch {
    return { ok: false, status: 503, code: "STORE_CLAIM_CHECK_UNAVAILABLE", error: "Hệ thống đang bận, vui lòng thử lại sau." };
  }
}

function isStoreSlugClaimGuardError(err) {
  const msg = String(err?.message || err || "");
  return msg.includes("NOT NULL constraint failed: store_memberships.");
}

function isEmailUniqueConstraintError(err) {
  const msg = String(err?.message || err || "");
  return msg.includes("UNIQUE constraint failed: users.email");
}

export async function createSelfServeUserAndOwnerStoreAtomic(db, params, reservedStoreIds) {
  const {
    userId,
    email,
    alias,
    phone,
    storeName,
    passwordHash,
    emailVerifiedAt,
    status,
    storeId,
    invitedBy,
    now,
  } = params;
  if (typeof db?.batch !== "function") {
    return { ok: false, status: 503, code: "STORE_CLAIM_CHECK_UNAVAILABLE", error: "Hệ thống đang bận, vui lòng thử lại sau." };
  }
  const normalizedStoreId = String(storeId || "").trim().toLowerCase();
  if (!normalizedStoreId || (reservedStoreIds && reservedStoreIds.has(normalizedStoreId))) {
    return { ok: false, status: 409, code: "STORE_SLUG_TAKEN", error: "Mã cửa hàng này đã có người dùng. Vui lòng chọn mã khác." };
  }
  const membershipId = crypto.randomUUID();
  const inUseArgs = bindStoreIdInUseArgs(normalizedStoreId);
  try {
    const guardStmt = db.prepare(
      "INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, invited_by, created_at) " +
      "SELECT NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL " +
      `WHERE (${STORE_ID_IN_USE_EXISTS_SQL})`
    ).bind(...inUseArgs);
    const insertUserStmt = db.prepare(
      "INSERT INTO users (id, email, alias, phone, organization_name, password_hash, platform_role, email_verified_at, mfa_enabled, status, created_at, updated_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, 'user', ?, 0, ?, ?, ?)"
    ).bind(userId, email, alias, phone, storeName, passwordHash, emailVerifiedAt, status, now, now);
    const insertMemStmt = db.prepare(
      "INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, invited_by, created_at) " +
      "SELECT ?, ?, ?, ?, 'tenant_owner', 'active', ?, ? " +
      `WHERE NOT (${STORE_ID_IN_USE_EXISTS_SQL})`
    ).bind(membershipId, userId, normalizedStoreId, storeName, invitedBy, now, ...inUseArgs);
    const verifyInsertedStmt = db.prepare(
      "INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, invited_by, created_at) " +
      "SELECT NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL " +
      "WHERE NOT EXISTS (SELECT 1 FROM store_memberships WHERE id = ? AND user_id = ? AND store_id = ?)"
    ).bind(membershipId, userId, normalizedStoreId);

    await db.batch([guardStmt, insertUserStmt, insertMemStmt, verifyInsertedStmt]);
    return { ok: true, storeId: normalizedStoreId };
  } catch (err) {
    if (isStoreSlugClaimGuardError(err)) {
      return { ok: false, status: 409, code: "STORE_SLUG_TAKEN", error: "Mã cửa hàng này đã có người dùng. Vui lòng chọn mã khác." };
    }
    if (isEmailUniqueConstraintError(err)) {
      return { ok: false, status: 409, code: "EMAIL_ALREADY_REGISTERED", error: "Email này đã được đăng ký. Vui lòng đăng nhập hoặc dùng chức năng Quên mật khẩu." };
    }
    return { ok: false, status: 503, code: "STORE_CLAIM_CHECK_UNAVAILABLE", error: "Hệ thống đang bận, vui lòng thử lại sau." };
  }
}

export async function createSelfServeWithAutoRetry(db, baseParams, reservedStoreIds, candidateGenerator = null) {
  const gen = candidateGenerator || ((attempt) => (
    attempt === 0
      ? "store-" + baseParams.userId.slice(4, 12)
      : "store-" + crypto.randomUUID().replaceAll("-", "").slice(0, 8)
  ));
  let created = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    created = await createSelfServeUserAndOwnerStoreAtomic(db, {
      ...baseParams,
      storeId: gen(attempt),
    }, reservedStoreIds);
    if (created.ok || created.code !== "STORE_SLUG_TAKEN") break;
  }
  return created;
}
