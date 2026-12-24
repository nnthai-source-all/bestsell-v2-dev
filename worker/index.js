import { evaluateBillingExpiry, monthlyGrantStatements, paidTermStatus } from "./shared/billing-reconciliation.js";
import {
  LEGACY_COMPAT_SHOP_HOSTS,
  MANAGED_SUBDOMAIN_TOKEN,
  PROTECTED_LEGACY_HOSTS,
  buildHostMappingGuardStatement,
  canonicalizeTenantStaticRelPath,
  classifyRequestHost,
  checkTenantHostRoutePolicy,
  getLegacyHostForTenant,
  isAllowedTenantFinalStaticPath,
  isHostMappingGuardError,
  isPolicyScopedStaticHost,
  isProtectedLegacyHost,
  isSupportedShopStoreId,
  requireStrictSameOrigin,
  verifyExpectedStoreId,
  verifyNoConflictingStoreParams,
} from "./shared/host-routing.js";
import {
  OWNED_STORE_ID_ONLY_EXISTS_SQL,
  bindOwnedStoreIdOnlyArgs,
  createSelfServeUserAndOwnerStoreAtomic,
  createSelfServeWithAutoRetry,
  isStoreIdInUseInDb,
} from "./shared/register-store-guard.js";
import { PLAN_CATALOG } from "./shared/plan-catalog.js";
import { isSubdomainClaimsOpen, isReSubdomainChangesOpen } from "./shared/release-switches.js";
import { billingOffer, reconcileBillingInvoice, settlePlanSubscription, subscriptionTerms } from "./shared/billing-reconciliation.js";
import {
  VN_BANKS,
  buildOrderPaymentSnapshot,
  ensureTenantPaymentTables,
  getEffectiveTenantPaymentSettings,
  last4BankAccount,
  normalizeOrderPaymentKind,
  snapshotRowToInstructions,
  toPublicPaymentSettings,
  toRoleScopedAdminPaymentSettings,
  validatePaymentSettingsInput,
} from "./shared/tenant-payment.js";
// BestSell V2 — iPhone Staging Cloudflare Worker (ESM + D1 + Assets)
// 100% fake staging data only; zero production secrets, DNS, or real payments.

import {
  isManagerRole,
  isDealRole,
  toHex,
  constantTimeEqualBytes,
  fromHex,
  trimMax,
  formatDateYmd,
  escapeHtml,
  sanitizeLocale,
} from "./shared/utils.js";
import {
  generateTokenHex,
  sha256Bytes,
  sha256Hex,
  constantTimeEqualText,
} from "./shared/crypto.js";
import {prepareIdempotency, lookupIdempotency, commitIdempotency} from "./shared/idempotency.js";
import {
  MAX_BODY_BYTES,
  UNKNOWN_CLIENT_IP,
  requestClientIp,
  requestUserAgent,
  readJsonBody,
} from "./shared/http.js";
import {
  baseSecurityHeaders,
  publicPageSecurityHeaders,
  staticAssetSecurityHeaders,
  ADMIN_HTML_PATHS,
  buildCspPolicy,
  resolveStaticCspProfile,
  applyCspHeader,
  jsonResponse,
  errorResponse,
} from "./security/headers.js";
import {
  DEFAULT_HONGTO_PRODUCTS, DEFAULT_SDVICO_PRODUCTS, handleCommerceCatalogApi, variantDisplayLabel
} from "./shared/commerce-catalog.js";

const COOKIE_NAME = "bs_staging_sid";
const SESSION_TTL_SECONDS = 43200; // 12 hours
const OUTBOX_SCOPE_COOKIE_NAME = "bs_staging_outbox_scope";
const OUTBOX_SCOPE_TTL_SECONDS = 3600; // 1 hour
const RUNTIME_OUTBOX_SIGNING_SECRET = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
const DELIVERY_FEE_VND = 30000;
const ALLOWED_ORDER_STATUSES = new Set([
  "NEW_TEST_ORDER",
  "CONFIRMED",
  "PACKING",
  "SHIPPING",
  "COMPLETED",
  "CANCELLED",
]);

const PICKUP_POINTS = {
  "mocvi-farm": [
    {
      id: "mocvi-q1",
      label: "Mộc Vị Farm – Điểm bán Quận 1 (128 Đường Lá Xanh, P. Bến Thành, TP.HCM [Giả lập])",
    },
    {
      id: "mocvi-q3",
      label: "Mộc Vị Farm – Kho vườn Thảo Mộc (45 Đường Hoa Nhãn, P. Võ Thị Sáu, TP.HCM [Giả lập])",
    },
  ],
  "aurasleep-demo": [
    {
      id: "aura-showroom",
      label: "AuraSleep Demo – Showroom Mẫu (88 Đường Mây Trắng, TP.HCM [Giả lập])",
    },
  ],
  "shophongto": [
    {
      id: "hongto-store",
      label: "Shop Hồng Tỏ Thân Thiện – Cửa hàng chính (TP. Hồ Chí Minh)",
    },
  ],
};

const LOCAL_DEFAULT_PASSWORDS = new Set([
  "MocVi@Staging2026",
  "Aura@Staging2026",
  "Editor@Staging2026",
]);

const STORE_META = {
  "mocvi-farm": {
    storeId: "mocvi-farm",
    storeName: "Mộc Vị Farm & Pantry",
    prefix: "MV",
  },
  "aurasleep-demo": {
    storeId: "aurasleep-demo",
    storeName: "AuraSleep Demo Store",
    prefix: "AS",
  },
  "shophongto": {
    storeId: "shophongto",
    storeName: "Shop Hồng Tỏ Thân Thiện",
    prefix: "HT",
  },
};

const CATALOGS = {
  "mocvi-farm": {
    "MV-GT-250": { sku: "MV-GT-250", productName: "Giấm táo mèo lên men tự nhiên", variantLabel: "250ml", priceVnd: 95000 },
    "MV-GT-500": { sku: "MV-GT-500", productName: "Giấm táo mèo lên men tự nhiên", variantLabel: "500ml", priceVnd: 165000 },
    "MV-GT-1L":  { sku: "MV-GT-1L",  productName: "Giấm táo mèo lên men tự nhiên", variantLabel: "1 Lít", priceVnd: 290000 },
    "MV-MO-500": { sku: "MV-MO-500", productName: "Mật ong hoa nhãn rừng nguyên chất", variantLabel: "Hũ 500ml", priceVnd: 240000 },
    "MV-MO-1L":  { sku: "MV-MO-1L",  productName: "Mật ong hoa nhãn rừng nguyên chất", variantLabel: "Chai 1 Lít", priceVnd: 430000 },
    "MV-MC-250": { sku: "MV-MC-250", productName: "Mãng cầu xiêm sấy dẻo tách hạt", variantLabel: "Túi 250g", priceVnd: 120000 },
    "MV-MC-500": { sku: "MV-MC-500", productName: "Mãng cầu xiêm sấy dẻo tách hạt", variantLabel: "Hộp 500g", priceVnd: 225000 },
    "MV-CB-3":   { sku: "MV-CB-3",   productName: "Hộp quà nông sản Gia đình Xanh", variantLabel: "Set 3 món", priceVnd: 490000 },
    "MV-CB-5":   { sku: "MV-CB-5",   productName: "Hộp quà nông sản Gia đình Xanh", variantLabel: "Set 5 món VIP", priceVnd: 790000 },
  },
  "aurasleep-demo": {
    "AS-GOI-STD": { sku: "AS-GOI-STD", productName: "Gối công thái học AuraSleep", variantLabel: "Tiêu chuẩn", priceVnd: 690000 },
  },
  "shophongto": {
    "SKU-LANCOME-TRE":  { sku: "SKU-LANCOME-TRE",  productName: "Lancôme Trésor Eau de Parfum", variantLabel: "Chai 100ml", priceVnd: 1140000 },
    "SKU-EA-WHITE-TEA": { sku: "SKU-EA-WHITE-TEA", productName: "Elizabeth Arden White Tea", variantLabel: "Chai 100ml", priceVnd: 950000 },
    "SKU-TET-YEN-DO":   { sku: "SKU-TET-YEN-DO",   productName: "Hộp quà Tết yến sào đỏ ánh kim", variantLabel: "Hộp thượng hạng", priceVnd: 1850000 },
    "SKU-TET-HOA-XANH": { sku: "SKU-TET-HOA-XANH", productName: "Hộp quà Tết tròn hoa xanh", variantLabel: "Hộp quai tre", priceVnd: 1650000 },
    "SKU-TET-HOA-DO":   { sku: "SKU-TET-HOA-DO",   productName: "Hộp quà Tết tròn hoa đỏ", variantLabel: "Hộp quai tre", priceVnd: 1650000 },
    "SKU-TET-SUM-VAY":  { sku: "SKU-TET-SUM-VAY",  productName: "Bộ sưu tập Quà Tết Sum Vầy 2026", variantLabel: "Set VIP", priceVnd: 2450000 },
    "COMBO-SUM-VAY":    { sku: "COMBO-SUM-VAY",    productName: "Combo 1: Sum Vầy Đoàn Viên", variantLabel: "Bộ quà Tết 2026", priceVnd: 490000 },
    "COMBO-TAI-LOC":    { sku: "COMBO-TAI-LOC",    productName: "Combo 2: Khởi Sắc Tài Lộc", variantLabel: "Bộ quà Tết 2026", priceVnd: 1250000 },
    "COMBO-PHU-QUY":    { sku: "COMBO-PHU-QUY",    productName: "Combo 3: Vạn Sự Phú Quý", variantLabel: "Bộ quà Tết 2026", priceVnd: 2450000 },
  },
};

const ACCOUNT_DEFS = [
  {
    id: "usr-mocvi-owner",
    email: "owner.mocvi@staging.local",
    name: "Chủ shop Mộc Vị (Staging)",
    role: "tenant_owner",
    storeId: "mocvi-farm",
    storeName: "Mộc Vị Farm & Pantry",
    envKey: "BESTSELL_OWNER_MOCVI_PASSWORD",
  },
  {
    id: "usr-aura-owner",
    email: "owner.aurasleep@staging.local",
    name: "Chủ shop AuraSleep (Staging)",
    role: "tenant_owner",
    storeId: "aurasleep-demo",
    storeName: "AuraSleep Demo Store",
    envKey: "BESTSELL_OWNER_AURASLEEP_PASSWORD",
  },
  {
    id: "usr-mocvi-editor",
    email: "editor.mocvi@staging.local",
    name: "Biên tập viên Mộc Vị (Staging)",
    role: "content_editor",
    storeId: "mocvi-farm",
    storeName: "Mộc Vị Farm & Pantry",
    envKey: "BESTSELL_EDITOR_MOCVI_PASSWORD",
  },
  {
    id: "usr-mocvi-sale-1",
    email: "sale1.mocvi@staging.local",
    name: "Chuyên viên Sale 1 – Mộc Vị (Staging)",
    role: "sales_agent",
    storeId: "mocvi-farm",
    storeName: "Mộc Vị Farm & Pantry",
    envKey: "BESTSELL_SALE1_MOCVI_PASSWORD",
    optional: true,
  },
  {
    id: "usr-mocvi-sale-2",
    email: "sale2.mocvi@staging.local",
    name: "Chuyên viên Sale 2 – Mộc Vị (Staging)",
    role: "sales_agent",
    storeId: "mocvi-farm",
    storeName: "Mộc Vị Farm & Pantry",
    envKey: "BESTSELL_SALE2_MOCVI_PASSWORD",
    optional: true,
  },
  {
    id: "usr-aura-sale-1",
    email: "sale1.aurasleep@staging.local",
    name: "Chuyên viên Sale 1 – AuraSleep (Staging)",
    role: "sales_agent",
    storeId: "aurasleep-demo",
    storeName: "AuraSleep Demo Store",
    envKey: "BESTSELL_SALE1_AURASLEEP_PASSWORD",
    optional: true,
  },
  {
    id: "usr-platform-admin",
    email: "admin@bestsell.local",
    name: "Quản trị Nền tảng BestSell (Platform Admin)",
    role: "platform_admin",
    storeId: "bestsell-platform",
    storeName: "BestSell Platform HQ",
    envKey: "BESTSELL_PLATFORM_ADMIN_PASSWORD",
    optional: true,
  },
];

const ENTITLEMENT_PRESETS = {
  basic_1site: {
    planTier: "basic_1site",
    planLabel: PLAN_CATALOG.basic_1site.label,
    maxPremiumProjects: 1,
    maxPricingRows: 6,
    features: {
      customDomain: false,
      stackingPlan: false,
      crmRouting: false,
      bilingualEn: false,
      adsTracking: false,
      quotes: false,
    },
  },
  starter: {
    planTier: "starter",
    planLabel: PLAN_CATALOG.starter.label,
    maxPremiumProjects: PLAN_CATALOG.starter.sites,
    maxPricingRows: 6,
    features: { customDomain: false, stackingPlan: false, crmRouting: false, bilingualEn: false, adsTracking: false, quotes: true },
  },
  pro_agency: {
    planTier: "pro_agency",
    planLabel: PLAN_CATALOG.pro_agency.label,
    maxPremiumProjects: PLAN_CATALOG.pro_agency.sites,
    maxPricingRows: 60,
    features: {
      customDomain: true,
      stackingPlan: true,
      crmRouting: true,
      bilingualEn: true,
      adsTracking: true,
      quotes: true,
    },
  },
  enterprise: {
    planTier: "enterprise",
    planLabel: PLAN_CATALOG.enterprise.label,
    maxPremiumProjects: PLAN_CATALOG.enterprise.sites,
    maxPricingRows: 200,
    features: {
      customDomain: true,
      stackingPlan: true,
      crmRouting: true,
      bilingualEn: true,
      adsTracking: true,
      quotes: true,
    },
  },
};

const LEGACY_PRO_FIXTURE_TENANTS = new Set(["mocvi-farm", "aurasleep-demo", "lan-anh-realty"]);

function formatEntitlementRow(tenantId, row) {
  const tier = row && ENTITLEMENT_PRESETS[row.plan_tier] ? row.plan_tier : (LEGACY_PRO_FIXTURE_TENANTS.has(tenantId) ? "pro_agency" : "basic_1site");
  const preset = ENTITLEMENT_PRESETS[tier];
  const plan = PLAN_CATALOG[tier];
  const quotas = {
    maxSubdomains: row?.max_subdomains ?? plan.subdomains,
    maxCustomDomains: row?.max_custom_domains ?? plan.customDomains,
    maxStaff: row?.max_staff ?? plan.staff,
    maxMediaImages: row?.max_media_images ?? plan.images,
    monthlyAiCredits: row?.monthly_ai_credits ?? plan.monthlyCredits,
  };
  if (!row) {
    return { tenantId, ...preset, ...quotas, features: { ...preset.features }, source: "default" };
  }
  return {
    tenantId,
    planTier: tier,
    planLabel: preset.planLabel,
    ...quotas,
    maxPremiumProjects: Math.max(1, Number(row.max_premium_projects ?? preset.maxPremiumProjects)),
    maxPricingRows: Math.max(1, Number(row.max_pricing_rows ?? preset.maxPricingRows)),
    features: {
      customDomain: Boolean(row.allow_custom_domain),
      stackingPlan: Boolean(row.allow_stacking_plan),
      crmRouting: Boolean(row.allow_crm_routing),
      bilingualEn: Boolean(row.allow_bilingual_en),
      adsTracking: Boolean(row.allow_ads_tracking),
      quotes: Boolean(row.allow_quotes),
    },
    updatedBy: row.updated_by || null,
    updatedAt: row.updated_at || null,
    source: "database",
  };
}

async function getTenantEntitlements(db, tenantId) {
  try {
    const row = await db.prepare("SELECT * FROM tenant_entitlements WHERE tenant_id = ? LIMIT 1").bind(tenantId).first();
    return formatEntitlementRow(tenantId, row);
  } catch {
    return formatEntitlementRow(tenantId, null);
  }
}

async function upsertTenantEntitlements(db, tenantId, input, updatedBy = "system", forPaymentBatch = false) {
  const current = await getTenantEntitlements(db, tenantId);
  const nextTier = typeof input?.planTier === "string" && ENTITLEMENT_PRESETS[input.planTier] ? input.planTier : current.planTier;
  const presetChanged = Boolean(input?.applyPreset || (input?.planTier && input.planTier !== current.planTier && !input.features));
  const base = presetChanged ? ENTITLEMENT_PRESETS[nextTier] : current;
  const fIn = input?.features && typeof input.features === "object" ? input.features : {};
  const maxProjects = Number.isInteger(Number(input?.maxPremiumProjects)) && Number(input.maxPremiumProjects) >= 1 && Number(input.maxPremiumProjects) <= 500
    ? Number(input.maxPremiumProjects)
    : base.maxPremiumProjects;
  const maxPricingRows = Number.isInteger(Number(input?.maxPricingRows)) && Number(input.maxPricingRows) >= 1 && Number(input.maxPricingRows) <= 500
    ? Number(input.maxPricingRows)
    : base.maxPricingRows;
  const features = {
    customDomain: Object.hasOwn(fIn, "customDomain") ? Boolean(fIn.customDomain) : base.features.customDomain,
    stackingPlan: Object.hasOwn(fIn, "stackingPlan") ? Boolean(fIn.stackingPlan) : base.features.stackingPlan,
    crmRouting: Object.hasOwn(fIn, "crmRouting") ? Boolean(fIn.crmRouting) : base.features.crmRouting,
    bilingualEn: Object.hasOwn(fIn, "bilingualEn") ? Boolean(fIn.bilingualEn) : base.features.bilingualEn,
    adsTracking: Object.hasOwn(fIn, "adsTracking") ? Boolean(fIn.adsTracking) : base.features.adsTracking,
    quotes: Object.hasOwn(fIn, "quotes") ? Boolean(fIn.quotes) : base.features.quotes,
  };
  const now = new Date().toISOString();
  const flagColumns = ["allow_custom_domain", "allow_stacking_plan", "allow_crm_routing", "allow_bilingual_en", "allow_ads_tracking", "allow_quotes"];
  const flagUpdates = flagColumns.map(column => {
    if (!forPaymentBatch) return column + " = excluded." + column;
    return column + " = CASE WHEN excluded.max_premium_projects >= " +
      "CASE tenant_entitlements.plan_tier WHEN 'enterprise' THEN 10 WHEN 'pro_agency' THEN 5 WHEN 'starter' THEN 3 ELSE 1 END " +
      "THEN MAX(tenant_entitlements." + column + ", excluded." + column + ") ELSE excluded." + column + " END";
  }).join(", ");
  const statement = db.prepare(
    "INSERT INTO tenant_entitlements (tenant_id, plan_tier, max_premium_projects, max_pricing_rows, allow_custom_domain, allow_stacking_plan, allow_crm_routing, allow_bilingual_en, allow_ads_tracking, allow_quotes, updated_by, updated_at) " +
    (forPaymentBatch ? "SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes()=1 " : "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ") +
    "ON CONFLICT (tenant_id) DO UPDATE SET plan_tier = excluded.plan_tier, max_premium_projects = excluded.max_premium_projects, max_pricing_rows = excluded.max_pricing_rows, " +
    flagUpdates + ", updated_by = excluded.updated_by, updated_at = excluded.updated_at"
  ).bind(
    tenantId,
    nextTier,
    maxProjects,
    maxPricingRows,
    features.customDomain ? 1 : 0,
    features.stackingPlan ? 1 : 0,
    features.crmRouting ? 1 : 0,
    features.bilingualEn ? 1 : 0,
    features.adsTracking ? 1 : 0,
    features.quotes ? 1 : 0,
    updatedBy,
    now
  );
  if (forPaymentBatch) return statement;
  await statement.run();
  return await getTenantEntitlements(db, tenantId);
}

function planLimitResponse(feature, message, entitlements) {
  return jsonResponse(403, {
    ok: false,
    code: "PLAN_LIMIT_REACHED",
    feature,
    planTier: entitlements?.planTier || "basic_1site",
    error: message,
  });
}

async function expiredPlanWriteError(db, tenantId, planTier) {
  let trial;
  try {
    trial = await loadBillingTrial(db, tenantId, planTier);
  } catch (err) {
    // Legacy local stores may not have initialized billing until their first checkout.
    if (!/no such table: (?:main\.)?billing_invoices\b/i.test(String(err))) throw err;
    return null;
  }
  if (trial.paidTerm?.status === "expired") {
    return errorResponse(403, "PLAN_EXPIRED", "Gói đã hết thời gian gia hạn. Vui lòng gia hạn để tiếp tục chỉnh sửa.");
  }
  return trial.expired
    ? errorResponse(403, "TRIAL_EXPIRED", "Gói trải nghiệm đã hết hạn. Vui lòng gia hạn để tiếp tục chỉnh sửa nội dung.")
    : null;
}

function publishAddressLimit(rawMode, entitlements) {
  const mode = sanitizePublishAddressMode(rawMode);
  if (mode === "subdomain" && entitlements.maxSubdomains <= 0) {
    return planLimitResponse("subdomain", "Subdomain riêng chỉ áp dụng từ gói trả phí. Vui lòng nâng cấp gói để kích hoạt.", entitlements);
  }
  if (mode === "custom_domain" && !entitlements.features.customDomain) {
    return planLimitResponse("customDomain", "Gói hiện tại chưa hỗ trợ tên miền riêng. Vui lòng nâng cấp gói để kích hoạt.", entitlements);
  }
  return null;
}

function checkProjectPayloadEntitlements(project, entitlements) {
  if (!project || typeof project !== "object") return null;
  const addressError = publishAddressLimit(project.publishAddressMode, entitlements);
  if (addressError) return addressError;
  if (Array.isArray(project.pricing) && project.pricing.length > entitlements.maxPricingRows) {
    return planLimitResponse(
      "max_pricing_rows",
      `Gói ${entitlements.planLabel} giới hạn tối đa ${entitlements.maxPricingRows} dòng khung giá sản phẩm. Vui lòng nâng cấp lên gói Pro / Sàn BĐS để mở không giới hạn.`,
      entitlements
    );
  }
  if (!entitlements.features.bilingualEn && String(project.locale || "").toLowerCase() === "en") {
    return planLimitResponse(
      "bilingualEn",
      "Chế độ song ngữ quốc tế (Tiếng Anh / USD) chỉ mở từ gói Pro / Sàn BĐS.",
      entitlements
    );
  }
  const trk = project.tracking || {};
  const hasAdsIds = Boolean(
    (typeof trk.fbPixelId === "string" && trk.fbPixelId.trim()) ||
    (typeof trk.gtagId === "string" && trk.gtagId.trim()) ||
    (typeof trk.zaloPixelId === "string" && trk.zaloPixelId.trim()) ||
    (typeof project.virtualTourUrl === "string" && project.virtualTourUrl.trim())
  );
  if (!entitlements.features.adsTracking && hasAdsIds) {
    return planLimitResponse(
      "adsTracking",
      "Gắn mã đo lường quảng cáo (FB/Google/Zalo Pixel) & Virtual Tour 360° chỉ mở từ gói Pro / Sàn BĐS.",
      entitlements
    );
  }
  return null;
}

function accountNameById(userId) {
  if (!userId) return null;
  const found = ACCOUNT_DEFS.find((a) => a.id === userId);
  return found ? found.name : null;
}

const PBKDF2_ITERATIONS = 100000;

async function hashPasswordPbkdf2(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMat = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(password)),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
    keyMat,
    256
  );
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(new Uint8Array(bits))}`;
}

async function verifyPasswordPbkdf2(password, storedHash) {
  const parts = String(storedHash || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") return false;
  const iterations = Number.parseInt(parts[1], 10);
  const salt = fromHex(parts[2]);
  const expected = fromHex(parts[3]);
  if (!Number.isInteger(iterations) || iterations < 10000 || iterations > 500000 || !salt || !expected) return false;
  const keyMat = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(password)),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    keyMat,
    expected.length * 8
  );
  return constantTimeEqualBytes(new Uint8Array(bits), expected);
}

const EMAIL_LOGIN_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AUTH_ALLOWED_ROLES = new Set(["platform_admin", "tenant_owner", "store_manager", "content_editor", "sales_agent"]);
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 5;
const RATE_LIMIT_POLICIES = Object.freeze({
  login_email: Object.freeze({ maxAttempts: 5, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),
  login_ip: Object.freeze({ maxAttempts: 30, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),
  login_ip_unknown: Object.freeze({ maxAttempts: 10, windowMs: 5 * 60 * 1000, blockMs: 5 * 60 * 1000 }),

  register_ip: Object.freeze({ maxAttempts: 5, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),
  register_ip_unknown: Object.freeze({ maxAttempts: 3, windowMs: 5 * 60 * 1000, blockMs: 5 * 60 * 1000 }),

  verify_resend_ip: Object.freeze({ maxAttempts: 5, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),
  verify_resend_ip_unknown: Object.freeze({ maxAttempts: 3, windowMs: 5 * 60 * 1000, blockMs: 5 * 60 * 1000 }),
  verify_resend_email: Object.freeze({ maxAttempts: 3, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),

  recovery_ip: Object.freeze({ maxAttempts: 5, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),
  recovery_ip_unknown: Object.freeze({ maxAttempts: 3, windowMs: 5 * 60 * 1000, blockMs: 5 * 60 * 1000 }),
  recovery_email: Object.freeze({ maxAttempts: 3, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),

  forgot_email_ip: Object.freeze({ maxAttempts: 5, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),
  forgot_email_ip_unknown: Object.freeze({ maxAttempts: 3, windowMs: 5 * 60 * 1000, blockMs: 5 * 60 * 1000 }),

  mfa_ip: Object.freeze({ maxAttempts: 20, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),
  mfa_ip_unknown: Object.freeze({ maxAttempts: 10, windowMs: 5 * 60 * 1000, blockMs: 5 * 60 * 1000 }),
  mfa_challenge: Object.freeze({ maxAttempts: 5, windowMs: 5 * 60 * 1000, blockMs: 5 * 60 * 1000 }),

  email_change_user: Object.freeze({ maxAttempts: 5, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),

  // AUD-004B: Public API tiered rate-limit policies (initial pre-production calibration)
  pub_order_ip: Object.freeze({ maxAttempts: 20, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),
  pub_order_ip_unknown: Object.freeze({ maxAttempts: 10, windowMs: 5 * 60 * 1000, blockMs: 5 * 60 * 1000 }),
  pub_order_phone: Object.freeze({ maxAttempts: 5, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),
  pub_order_store: Object.freeze({ maxAttempts: 200, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),

  pub_re_ip: Object.freeze({ maxAttempts: 15, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),
  pub_re_ip_unknown: Object.freeze({ maxAttempts: 10, windowMs: 5 * 60 * 1000, blockMs: 5 * 60 * 1000 }),
  pub_re_phone: Object.freeze({ maxAttempts: 5, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),
  pub_re_store: Object.freeze({ maxAttempts: 150, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 }),
});

function ipRateLimitPolicy(baseKey, ip) {
  if (ip === UNKNOWN_CLIENT_IP) {
    const unknownKey = baseKey + "_unknown";
    if (RATE_LIMIT_POLICIES[unknownKey]) return RATE_LIMIT_POLICIES[unknownKey];
  }
  return RATE_LIMIT_POLICIES[baseKey] || {
    maxAttempts: RATE_LIMIT_MAX_ATTEMPTS,
    windowMs: RATE_LIMIT_WINDOW_MS,
    blockMs: RATE_LIMIT_WINDOW_MS,
  };
}

function rateLimitResponse(rl, message) {
  const retryAfterSec = Math.max(1, Math.ceil(Number(rl?.retryAfterSec) || 60));
  if (rl?.unavailable) {
    return jsonResponse(
      503,
      {
        ok: false,
        code: "RATE_LIMIT_UNAVAILABLE",
        error: "Hệ thống kiểm soát lưu lượng tạm thời không khả dụng. Vui lòng thử lại sau.",
        retryAfterSec,
      },
      { "Retry-After": String(retryAfterSec) }
    );
  }
  return jsonResponse(
    429,
    {
      ok: false,
      code: "RATE_LIMITED",
      error: message,
      retryAfterSec,
    },
    { "Retry-After": String(retryAfterSec) }
  );
}

function normalizeLoginEmail(raw) {
  const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!email || email.length > 254 || !EMAIL_LOGIN_RE.test(email)) return null;
  return email;
}

function validateStrongPassword(raw) {
  const pwd = typeof raw === "string" ? raw : "";
  if (pwd.length < 8 || pwd.length > 128) {
    return { ok: false, error: "Mật khẩu phải từ 8 đến 128 ký tự." };
  }
  if (!/[A-Za-z]/.test(pwd) || !/\d/.test(pwd)) {
    return { ok: false, error: "Mật khẩu phải có ít nhất 1 chữ cái và 1 chữ số." };
  }
  return { ok: true, value: pwd };
}

const AUTH_V2_STATE = Object.freeze({
  PRESENT: "AUTH_V2_PRESENT",
  ABSENT: "AUTH_V2_ABSENT",
  UNVERIFIABLE: "AUTH_V2_UNVERIFIABLE",
});

async function detectAuthV2State(db) {
  if (!db) return AUTH_V2_STATE.UNVERIFIABLE;
  try {
    const row = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").bind().first();
    return row?.name === "users" ? AUTH_V2_STATE.PRESENT : AUTH_V2_STATE.ABSENT;
  } catch {
    return AUTH_V2_STATE.UNVERIFIABLE;
  }
}

async function logAuthEvent(db, { userId = null, email = null, storeId = null, eventType, ip = "", ua = "", meta = {} }) {
  try {
    await db.prepare(
      "INSERT INTO auth_audit_logs (id, user_id, email, store_id, event_type, ip_address, user_agent, meta_json, created_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      crypto.randomUUID(),
      userId,
      email,
      storeId,
      eventType,
      trimMax(ip, 64),
      trimMax(ua, 200),
      JSON.stringify(meta || {}),
      new Date().toISOString()
    ).run();
  } catch {
    // Graceful no-op on legacy unit-test mock D1
  }
}

async function consumeRateLimit(db, scopeKey, policy = null) {
  const maxAttempts = Math.max(1, Number(policy?.maxAttempts) || RATE_LIMIT_MAX_ATTEMPTS);
  const windowMs = Math.max(1000, Number(policy?.windowMs) || RATE_LIMIT_WINDOW_MS);
  const blockMs = Math.max(1000, Number(policy?.blockMs) || windowMs);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const windowCutoffIso = new Date(nowMs - windowMs).toISOString();
  const blockUntilIso = new Date(nowMs + blockMs).toISOString();

  try {
    const row = await db.prepare(
      "INSERT INTO auth_rate_limits (scope_key, attempts, window_started_at, blocked_until) " +
      "VALUES (?, 1, ?, NULL) " +
      "ON CONFLICT (scope_key) DO UPDATE SET " +
      "  attempts = CASE " +
      "    WHEN auth_rate_limits.blocked_until IS NOT NULL AND auth_rate_limits.blocked_until > ? THEN " +
      "      CASE WHEN auth_rate_limits.attempts > ? THEN auth_rate_limits.attempts ELSE ? END " +
      "    WHEN (auth_rate_limits.blocked_until IS NOT NULL AND auth_rate_limits.blocked_until <= ?) " +
      "      OR auth_rate_limits.window_started_at < ? THEN 1 " +
      "    ELSE auth_rate_limits.attempts + 1 " +
      "  END, " +
      "  window_started_at = CASE " +
      "    WHEN auth_rate_limits.blocked_until IS NOT NULL AND auth_rate_limits.blocked_until > ? THEN auth_rate_limits.window_started_at " +
      "    WHEN (auth_rate_limits.blocked_until IS NOT NULL AND auth_rate_limits.blocked_until <= ?) " +
      "      OR auth_rate_limits.window_started_at < ? THEN ? " +
      "    ELSE auth_rate_limits.window_started_at " +
      "  END, " +
      "  blocked_until = CASE " +
      "    WHEN auth_rate_limits.blocked_until IS NOT NULL AND auth_rate_limits.blocked_until > ? THEN auth_rate_limits.blocked_until " +
      "    WHEN (auth_rate_limits.blocked_until IS NOT NULL AND auth_rate_limits.blocked_until <= ?) " +
      "      OR auth_rate_limits.window_started_at < ? THEN NULL " +
      "    WHEN auth_rate_limits.attempts + 1 > ? THEN ? " +
      "    ELSE NULL " +
      "  END " +
      "RETURNING attempts, window_started_at, blocked_until"
    ).bind(
      scopeKey, nowIso,
      nowIso, maxAttempts, maxAttempts + 1, nowIso, windowCutoffIso,
      nowIso, nowIso, windowCutoffIso, nowIso,
      nowIso, nowIso, windowCutoffIso, maxAttempts, blockUntilIso
    ).first();

    if (!row) {
      return { allowed: false, unavailable: true, retryAfterSec: 60 };
    }
    const attempts = Number(row.attempts || 0);
    const blockedMs = row.blocked_until ? Date.parse(row.blocked_until) : NaN;
    if (attempts > maxAttempts || (Number.isFinite(blockedMs) && blockedMs > nowMs)) {
      const retryAfterSec = Number.isFinite(blockedMs) && blockedMs > nowMs
        ? Math.max(1, Math.ceil((blockedMs - nowMs) / 1000))
        : Math.max(1, Math.ceil(blockMs / 1000));
      return { allowed: false, attempts, retryAfterSec };
    }
    return { allowed: true, attempts, remaining: Math.max(0, maxAttempts - attempts) };
  } catch {
    return { allowed: false, unavailable: true, retryAfterSec: 60 };
  }
}

async function clearRateLimit(db, scopeKey) {
  try {
    await db.prepare("DELETE FROM auth_rate_limits WHERE scope_key = ?").bind(scopeKey).run();
  } catch {}
}

function normalizePhoneForRateLimit(raw) {
  if (typeof raw !== "string") return null;
  let digits = raw.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  if (digits.startsWith("84") && digits.length === 11) {
    digits = "0" + digits.slice(2);
  }
  return digits;
}

async function hashPhoneForScope(domainPrefix, tenantId, normalizedPhone) {
  return (await sha256Hex(`${domainPrefix}:${tenantId}:${normalizedPhone}`)).slice(0, 32);
}

async function consumeMultiTierRateLimits(db, checks) {
  for (const { scopeKey, policy, tier } of checks) {
    const rl = await consumeRateLimit(db, scopeKey, policy);
    if (!rl.allowed) {
      return { ...rl, tier, scopeKey };
    }
  }
  return { allowed: true };
}

async function recordPublicUnknownIpWarning(db, { endpoint, storeId, ip, ua, retryAfterSec }) {
  console.warn("[rate-limit] PUBLIC_UNKNOWN_IP_RATE_LIMITED", {
    endpoint,
    storeId,
    retryAfterSec,
    hint: "Verify TRUST_CF_CONNECTING_IP and Cloudflare Edge proxy configuration",
  });
  await logAuthEvent(db, {
    storeId,
    eventType: "PUBLIC_UNKNOWN_IP_RATE_LIMITED",
    ip,
    ua,
    meta: { endpoint, retryAfterSec },
  });
}

// Provider-agnostic Transactional Email Layer (zero paid APIs / real credentials; pluggable adapter)
function buildTransactionalEmail(templateKey, ctx = {}) {
  const display = ctx.alias || ctx.email || "bạn";
  const actionUrl = ctx.actionUrl || "";
  switch (templateKey) {
    case "verify_email":
      return {
        subject: "[BestSell] Xác minh địa chỉ email đăng ký tài khoản",
        textBody: `Xin chào ${display},\n\nVui lòng xác minh địa chỉ email đăng nhập (${ctx.email}) để kích hoạt tài khoản BestSell.\nLiên kết xác minh (hiệu lực 24 giờ, dùng 1 lần): ${actionUrl}\n\nNếu bạn không thực hiện yêu cầu này, hãy bỏ qua email.`,
      };
    case "welcome":
      return {
        subject: "[BestSell] Chào mừng bạn gia nhập BestSell Workspace",
        textBody: `Xin chào ${display},\n\nTài khoản BestSell (${ctx.email}) đã được kích hoạt thành công. Bạn có thể quản lý nhiều cửa hàng, tùy chỉnh tên hiển thị (Alias) và thiết lập bảo mật tại trang Tài khoản.\nTruy cập ngay: ${actionUrl}`,
      };
    case "password_reset":
      return {
        subject: "[BestSell] Yêu cầu đặt lại mật khẩu (liên kết 1 lần)",
        textBody: `Xin chào ${display},\n\nChúng tôi nhận được yêu cầu đặt lại mật khẩu cho email ${ctx.email}.\nBấm liên kết sau để đặt mật khẩu mới (hiệu lực 30 phút, sử dụng 1 lần): ${actionUrl}\n\nSau khi đổi mật khẩu thành công, toàn bộ phiên đăng nhập cũ sẽ tự động đăng xuất để đảm bảo an toàn.`,
      };
    case "security_changed":
      return {
        subject: "[BestSell] Thông báo thay đổi mật khẩu / bảo mật tài khoản",
        textBody: `Xin chào ${display},\n\nThông tin bảo mật của tài khoản ${ctx.email} vừa được cập nhật (${ctx.changeLabel || "Đổi mật khẩu"}) lúc ${ctx.at || new Date().toISOString()}.\nCác phiên đăng nhập cũ đã được thu hồi. Nếu không phải bạn thực hiện, vui lòng đặt lại mật khẩu ngay.`,
      };
    case "staff_invite":
      return {
        subject: `[BestSell] Lời mời tham gia quản trị cửa hàng ${ctx.storeName || ""}`,
        textBody: `Xin chào,\n\n${ctx.inviterName || "Quản trị viên"} mời bạn tham gia cửa hàng "${ctx.storeName || ctx.storeId}" với vai trò ${ctx.role || "sales_agent"}.\nLiên kết chấp nhận lời mời (hiệu lực 72 giờ, dùng 1 lần): ${actionUrl}`,
      };
    case "unusual_login":
      return {
        subject: "[BestSell] Cảnh báo hoạt động đăng nhập từ thiết bị mới",
        textBody: `Xin chào ${display},\n\nHệ thống ghi nhận lần đăng nhập mới vào tài khoản ${ctx.email} lúc ${ctx.at || new Date().toISOString()}.\n- Thiết bị / Trình duyệt: ${ctx.ua || "Không xác định"}\n- Địa chỉ IP: ${ctx.ip || "Không xác định"}\n\nNếu không phải bạn, hãy đổi mật khẩu và thu hồi phiên đăng nhập ngay tại trang Quản lý bảo mật.`,
      };
    case "startup_trial_confirmation": {
      const receipt = ctx.receipt;
      const expiry = new Date(receipt.expiresAt).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
      return {
        subject: "[BestSell] Chúc mừng bạn đã kích hoạt thành công Gói khởi nghiệp (3 tháng 0 đồng)!",
        textBody: [
          `Xin chào ${display},`,
          `Chúc mừng cửa hàng ${ctx.shopName} đã kích hoạt Gói khởi nghiệp miễn phí trong 3 tháng đầu. Hạn sử dụng của gói là ngày ${expiry}.`,
          `Phiếu xác nhận ${receipt.code}\nĐơn giá: 0 ₫\nƯu đãi: 100%\nThành tiền: 0 ₫`,
          "Bạn có thể đăng sản phẩm, mở giỏ hàng và nhận đơn trên một cửa hàng dùng đường dẫn mặc định của BestSell. Tiền bán hàng chuyển thẳng vào tài khoản của cửa hàng. Công cụ tạo ảnh quảng cáo và mã QR giúp bạn chia sẻ sản phẩm lên Zalo và Facebook.",
          "Gói khởi nghiệp dùng đường dẫn mặc định. Gói Starter cho phép dùng tối đa 3 tên miền phụ. Bạn có thể xem lại phiếu và thời hạn trong mục Gói và thanh toán.",
          "Trân trọng,\nĐội ngũ BestSell",
        ].join("\n\n"),
      };
    }
    case "reconciliation_receipt":
      return {
        subject: `[BestSell] Biên nhận thanh toán & Kích hoạt quyền lợi (${ctx.transferCode || ""})`,
        textBody: `Xin chào ${display},\n\nBestSell xác nhận đã nhận thành công khoản thanh toán cho cửa hàng/tài khoản của bạn:\n- Mã chuyển khoản: ${ctx.transferCode || "—"}\n- Số tiền: ${Number(ctx.amountVnd || 0).toLocaleString("vi-VN")} ₫\n- Quyền lợi đã kích hoạt: ${ctx.entitlementDesc || "AI Credits / Gói dịch vụ"}\n- Mã tham chiếu ngân hàng: ${ctx.bankRefCode || "MBBank"}\n- Thời điểm xác nhận: ${ctx.approvedAt || new Date().toISOString()}\n- Người duyệt: ${ctx.approvedBy || "Platform Admin"}\n\nBạn có thể kiểm tra số dư AI Credits và thời hạn dịch vụ ngay tại: ${actionUrl || "https://bestsell.vn/billing"}\n\nCảm ơn bạn đã tin tưởng sử dụng giải pháp BestSell!`,
      };
    default:
      return {
        subject: "[BestSell] Thông báo tài khoản",
        textBody: ctx.textBody || "Thông báo từ hệ thống BestSell.",
      };
  }
}

async function sendTransactionalEmail(db, env, { templateKey, toEmail, actionUrl = "", context = {} }) {
  const provider = (env?.BESTSELL_EMAIL_PROVIDER || "local_outbox").trim().toLowerCase();
  const rendered = buildTransactionalEmail(templateKey, { ...context, email: toEmail, actionUrl });
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  let deliveryStatus = provider === "local_outbox" ? "queued_local" : "provider_unconfigured";
  let deliveryNote = "local_outbox";

  // Provider-agnostic adapter: supports HTTPS webhook/SMTP relay (including Resend API) strictly via runtime env secrets (zero credentials in code)
  if (provider === "http_relay" && typeof env?.BESTSELL_EMAIL_RELAY_URL === "string" && env.BESTSELL_EMAIL_RELAY_URL.startsWith("https://")) {
    try {
      const relayHeaders = { "Content-Type": "application/json" };
      if (env.BESTSELL_EMAIL_RELAY_TOKEN) {
        relayHeaders.Authorization = "Bearer " + env.BESTSELL_EMAIL_RELAY_TOKEN;
      }
      const isResend = /^https:\/\/api\.resend\.com\//i.test(env.BESTSELL_EMAIL_RELAY_URL.trim());
      const fromAddr = env.BESTSELL_EMAIL_FROM || "BestSell <admin@bestsell.vn>";
      const replyTo = env.BESTSELL_EMAIL_REPLY_TO || "admin@bestsell.vn";
      let relayPayload;
      if (isResend) {
        const escHtml = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
        const bodyHtml = escHtml(rendered.textBody).replace(/\n/g, "<br>");
        const safeBtn = actionUrl && /^https?:\/\//i.test(actionUrl)
          ? `<p style="margin:24px 0;"><a href="${escHtml(actionUrl)}" style="display:inline-block;background:#284E7D;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px;font-size:15px;">Xác nhận ngay →</a></p>`
          : "";
        relayPayload = {
          from: fromAddr,
          to: [toEmail.toLowerCase()],
          reply_to: replyTo,
          subject: rendered.subject,
          text: rendered.textBody,
          html: `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;line-height:1.6;border:1px solid #e2e8f0;border-radius:14px;">` +
            `<div style="display:flex;align-items:center;gap:10px;padding-bottom:14px;border-bottom:1px solid #e2e8f0;margin-bottom:18px;">` +
            `<img src="https://bestsell.vn/saas-ui/assets/bestsell-icon.png" alt="BestSell" width="32" height="32" style="display:block;">` +
            `<strong style="font-size:18px;color:#284E7D;">BestSell</strong>` +
            `</div>` +
            `<div style="font-size:14px;color:#1e293b;">${bodyHtml}</div>` +
            safeBtn +
            `<p style="margin-top:24px;padding-top:14px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">Email được gửi từ <strong>admin@bestsell.vn</strong>. Bạn có thể trả lời trực tiếp email này nếu cần hỗ trợ.</p>` +
            `</div>`,
        };
      } else {
        relayPayload = {
          from: fromAddr,
          to: toEmail.toLowerCase(),
          subject: rendered.subject,
          text: rendered.textBody,
          templateKey,
          actionUrl: actionUrl || null,
        };
      }
      const res = await fetch(env.BESTSELL_EMAIL_RELAY_URL, {
        method: "POST",
        headers: relayHeaders,
        body: JSON.stringify(relayPayload),
      });
      deliveryStatus = res.ok ? "sent_relay" : "relay_http_" + res.status;
      deliveryNote = isResend ? "resend_http_relay" : "http_relay";
    } catch {
      deliveryStatus = "relay_network_error";
      deliveryNote = "http_relay";
    }
  }

  // Persist audit record in outbox table (strip raw actionUrl when staging outbox is disabled for production hardening)
  const storeActionUrl = env?.ALLOW_STAGING_EMAIL_OUTBOX === "0" ? null : (actionUrl || null);
  try {
    await db.prepare(
      "INSERT INTO auth_email_outbox (id, provider, template_key, to_email, subject, text_body, action_url, meta_json, status, created_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      id,
      provider,
      templateKey,
      toEmail.toLowerCase(),
      rendered.subject,
      env?.ALLOW_STAGING_EMAIL_OUTBOX === "0" ? `[Redacted in production mode: ${templateKey}]` : rendered.textBody,
      storeActionUrl,
      JSON.stringify({ providerAdapter: deliveryNote, deliveryStatus }),
      deliveryStatus,
      now
    ).run();
  } catch {
    if (deliveryStatus === "queued_local") deliveryStatus = "outbox_write_failed";
  }
  return { id, provider, deliveryStatus, templateKey, toEmail: toEmail.toLowerCase(), subject: rendered.subject, actionUrl };
}

async function issueAuthToken(db, { purpose, userId = null, email, payload = {}, ttlMinutes = 30 }) {
  const rawToken = generateTokenHex(32);
  const tokenHash = await sha256Hex(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000).toISOString();
  await db.prepare(
    "INSERT INTO auth_tokens (id, token_hash, purpose, user_id, email, payload_json, expires_at, used_at, created_at) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)"
  ).bind(
    crypto.randomUUID(),
    tokenHash,
    purpose,
    userId,
    email.toLowerCase(),
    JSON.stringify(payload || {}),
    expiresAt,
    now.toISOString()
  ).run();
  return { rawToken, expiresAt };
}

async function consumeAuthToken(db, rawToken, expectedPurpose) {
  const clean = typeof rawToken === "string" ? rawToken.trim() : "";
  if (!/^[a-f0-9]{64}$/i.test(clean)) return null;
  const tokenHash = await sha256Hex(clean);
  const now = new Date().toISOString();
  return await db.prepare(
    "UPDATE auth_tokens SET used_at = ? WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ? RETURNING *"
  ).bind(now, tokenHash, expectedPurpose, now).first();
}

async function ensureEnvAccountSyncedToDb(db, account) {
  try {
    const now = new Date().toISOString();
    const existing = await db.prepare("SELECT * FROM users WHERE id = ? OR email = ?").bind(account.id, account.email.toLowerCase()).first();
    if (existing) {
      // Do not re-seed memberships or mutate state for already-synced accounts (preserves suspension, demotion & membership revocation/removal)
      return existing;
    }
    await db.prepare(
      "INSERT OR IGNORE INTO users (id, email, alias, phone, organization_name, password_hash, platform_role, email_verified_at, mfa_enabled, status, created_at, updated_at) " +
      "VALUES (?, ?, ?, '', ?, 'env_managed', ?, ?, 0, 'active', ?, ?)"
    ).bind(
      account.id,
      account.email.toLowerCase(),
      account.name,
      account.storeName,
      account.role === "platform_admin" ? "platform_admin" : "user",
      now,
      now,
      now
    ).run();
    await db.prepare(
      "INSERT OR IGNORE INTO store_memberships (id, user_id, store_id, store_name, role, status, invited_by, created_at) " +
      "VALUES (?, ?, ?, ?, ?, 'active', 'system_seed', ?)"
    ).bind(
      "mem-" + account.id + "-" + account.storeId,
      account.id,
      account.storeId,
      account.storeName,
      account.role,
      now
    ).run();
    return await db.prepare("SELECT * FROM users WHERE id = ? OR email = ?").bind(account.id, account.email.toLowerCase()).first();
  } catch {
    return null;
  }
}

const RESERVED_REGISTER_STORE_IDS = new Set([
  ...Object.values(LEGACY_COMPAT_SHOP_HOSTS).map((s) => String(s || "").trim().toLowerCase()),
  ...ACCOUNT_DEFS.map((a) => String(a.storeId || "").trim().toLowerCase()),
  ...Array.from(LEGACY_PRO_FIXTURE_TENANTS).map((s) => String(s || "").trim().toLowerCase()),
].filter(Boolean));

function isReservedRegisterStoreId(storeId) {
  const normalized = String(storeId || "").trim().toLowerCase();
  return !normalized || RESERVED_REGISTER_STORE_IDS.has(normalized);
}

async function getUserMemberships(db, userId, fallbackSession = null) {
  try {
    const { results } = await db.prepare(
      "SELECT id, store_id AS storeId, store_name AS storeName, role, status, created_at AS createdAt " +
      "FROM store_memberships WHERE user_id = ? AND status = 'active' ORDER BY created_at ASC"
    ).bind(userId).all();
    if (results.length) return results;
  } catch {}
  if (fallbackSession?.store_id && fallbackSession._membershipActive !== false && fallbackSession.role) {
    return [{
      id: "fallback",
      storeId: fallbackSession.store_id,
      storeName: fallbackSession.store_name || fallbackSession.store_id,
      role: fallbackSession.role,
      status: "active",
    }];
  }
  return [];
}

async function createSessionWithMeta(db, request, { userId, email, displayName, role, storeId, storeName }, env = null) {
  const rawToken = generateTokenHex(32);
  const tokenHash = await sha256Hex(rawToken);
  const sessionId = crypto.randomUUID();
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000).toISOString();
  await db.prepare(
    "INSERT INTO staging_sessions (token, user_id, email, name, role, store_id, store_name, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(tokenHash, userId, email, displayName, role, storeId, storeName, createdAt, expiresAt).run();
  try {
    await db.prepare(
      "INSERT INTO auth_session_meta (token, session_id, user_id, user_agent, ip_address, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(tokenHash, sessionId, userId, requestUserAgent(request), requestClientIp(request, env), createdAt).run();
  } catch {}
  return { token: rawToken, tokenHash, sessionId, createdAt, expiresAt };
}

async function revokeAllUserSessions(db, userId, keepToken = null) {
  if (keepToken) {
    await db.prepare("DELETE FROM staging_sessions WHERE user_id = ? AND token <> ?").bind(userId, keepToken).run();
    try {
      await db.prepare("DELETE FROM auth_session_meta WHERE user_id = ? AND token <> ?").bind(userId, keepToken).run();
    } catch {}
  } else {
    await db.prepare("DELETE FROM staging_sessions WHERE user_id = ?").bind(userId).run();
    try {
      await db.prepare("DELETE FROM auth_session_meta WHERE user_id = ?").bind(userId).run();
    } catch {}
  }
}

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(bytes) {
  let bits = 0;
  let value = 0;
  let output = "";
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(str) {
  const clean = String(str || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

function generateTotpSecret() {
  const buf = new Uint8Array(20);
  crypto.getRandomValues(buf);
  return base32Encode(buf);
}

async function computeTotpCode(secretBase32, counter) {
  const keyBytes = base32Decode(secretBase32);
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new Uint8Array(8);
  let c = Math.floor(counter);
  for (let i = 7; i >= 0; i--) {
    msg[i] = c & 0xff;
    c = Math.floor(c / 256);
  }
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const offset = sig[sig.length - 1] & 0x0f;
  const binCode =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);
  return String(binCode % 1000000).padStart(6, "0");
}

async function verifyTotpCode(secretBase32, rawCode, windowSteps = 1) {
  const code = String(rawCode || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code) || !secretBase32) return false;
  const nowStep = Math.floor(Date.now() / 30000);
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const expected = await computeTotpCode(secretBase32, nowStep + delta);
    if (await constantTimeEqualText(code, expected)) return true;
  }
  return false;
}

async function generateRecoveryCodes(count = 6) {
  const plain = [];
  const hashes = [];
  for (let i = 0; i < count; i++) {
    const raw = generateTokenHex(4).toUpperCase();
    const formatted = raw.slice(0, 4) + "-" + raw.slice(4, 8);
    plain.push(formatted);
    hashes.push(await sha256Hex(formatted.replaceAll("-", "")));
  }
  return { plain, hashes };
}

async function verifyOrConsumeRecoveryCode(db, userId, storedHashesJson, rawCode) {
  const normalized = String(rawCode || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (normalized.length < 6) return false;
  let hashes = [];
  try { hashes = JSON.parse(storedHashesJson || "[]"); } catch { hashes = []; }
  if (!Array.isArray(hashes) || !hashes.length) return false;
  const candidateHash = await sha256Hex(normalized);
  const idx = hashes.indexOf(candidateHash);
  if (idx < 0) return false;
  hashes.splice(idx, 1);
  await db.prepare("UPDATE users SET mfa_recovery_hashes = ?, updated_at = ? WHERE id = ?")
    .bind(JSON.stringify(hashes), new Date().toISOString(), userId).run();
  return true;
}

async function issueSecurityToken(db, { purpose, userId, email, payload = {}, ttlMinutes = 30 }) {
  const rawToken = generateTokenHex(32);
  const tokenHash = await sha256Hex(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000).toISOString();
  await db.prepare(
    "INSERT INTO auth_security_tokens (id, token_hash, purpose, user_id, email, payload_json, expires_at, used_at, created_at) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)"
  ).bind(crypto.randomUUID(), tokenHash, purpose, userId, email.toLowerCase(), JSON.stringify(payload || {}), expiresAt, now.toISOString()).run();
  return { rawToken, expiresAt };
}

async function consumeSecurityToken(db, rawToken, expectedPurpose) {
  const clean = typeof rawToken === "string" ? rawToken.trim() : "";
  if (!/^[a-f0-9]{64}$/i.test(clean)) return null;
  const tokenHash = await sha256Hex(clean);
  const now = new Date().toISOString();
  return await db.prepare(
    "UPDATE auth_security_tokens SET used_at = ? WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ? RETURNING *"
  ).bind(now, tokenHash, expectedPurpose, now).first();
}

async function verifyUserCurrentPassword(env, dbUser, sessionEmail, currentPassword) {
  if (!currentPassword) return false;
  if (dbUser && dbUser.password_hash && dbUser.password_hash !== "env_managed") {
    return await verifyPasswordPbkdf2(currentPassword, dbUser.password_hash);
  }
  const envCheck = validateEnvPasswords(env);
  const envAcc = envCheck.ok ? envCheck.accounts.get(sessionEmail.toLowerCase()) : null;
  if (envAcc) return await constantTimeEqualText(currentPassword, envAcc.password);
  return false;
}

function validateEnvPasswords(env) {
  const resolved = new Map();
  const seenValues = new Set();

  for (const acc of ACCOUNT_DEFS) {
    const raw = env?.[acc.envKey];
    const val = typeof raw === "string" ? raw.trim() : "";
    if (!val && acc.optional) {
      continue;
    }
    if (!val || val.length < 12) {
      return {
        ok: false,
        error: `Thiếu hoặc không đạt độ dài tối thiểu (>= 12 ký tự) cho biến môi trường ${acc.envKey}.`,
      };
    }
    if (LOCAL_DEFAULT_PASSWORDS.has(val)) {
      return {
        ok: false,
        error: `Biến môi trường ${acc.envKey} không được dùng lại mật khẩu mặc định của bản local 8095.`,
      };
    }
    if (seenValues.has(val)) {
      return {
        ok: false,
        error: "Các tài khoản demo trên HTTPS phải có mật khẩu riêng biệt khác nhau.",
      };
    }
    seenValues.add(val);
    resolved.set(acc.email.toLowerCase(), { ...acc, password: val });
  }

  return { ok: true, accounts: resolved };
}

function extractCookieByName(request, targetName) {
  const cookieHeader = request.headers.get("Cookie") || "";
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    if (name === targetName) {
      return trimmed.slice(eq + 1).trim();
    }
  }
  return null;
}

function extractSessionToken(request) {
  return extractCookieByName(request, COOKIE_NAME);
}

function getOutboxSigningSecret(env) {
  const configured = String(env?.STAGING_OUTBOX_SIGNING_KEY || env?.ADMIN_SESSION_SECRET || "").trim();
  return configured.length >= 16 ? configured : RUNTIME_OUTBOX_SIGNING_SECRET;
}

function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(b64u) {
  const b64 = String(b64u || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function hmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
  return Array.from(sig, b => b.toString(16).padStart(2, "0")).join("");
}

async function readOutboxScopeEmails(request, env) {
  const out = new Set();
  const raw = extractCookieByName(request, OUTBOX_SCOPE_COOKIE_NAME);
  if (!raw) return out;
  const dot = raw.indexOf(".");
  if (dot <= 0 || dot >= raw.length - 1) return out;
  const payloadB64 = raw.slice(0, dot);
  const sigHex = raw.slice(dot + 1);
  if (!/^[a-f0-9]{64}$/i.test(sigHex)) return out;
  const expected = await hmacSha256Hex(getOutboxSigningSecret(env), payloadB64);
  if (!(await constantTimeEqualText(sigHex.toLowerCase(), expected.toLowerCase()))) return out;
  try {
    const parsed = JSON.parse(fromBase64Url(payloadB64));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed || typeof parsed.exp !== "number" || parsed.exp <= nowSec) return out;
    if (Array.isArray(parsed.emails)) {
      for (const em of parsed.emails.slice(0, 6)) {
        const clean = normalizeLoginEmail(em);
        if (clean) out.add(clean);
      }
    }
  } catch {}
  return out;
}

async function buildMergedOutboxScopeHeaders(request, env, addEmails) {
  if (env?.ALLOW_STAGING_EMAIL_OUTBOX === "0") return {};
  const existing = await readOutboxScopeEmails(request, env);
  const merged = [];
  for (const em of [...addEmails, ...existing]) {
    const clean = normalizeLoginEmail(em);
    if (clean && !merged.includes(clean)) merged.push(clean);
    if (merged.length >= 6) break;
  }
  if (!merged.length) return {};
  const payloadB64 = toBase64Url(JSON.stringify({
    emails: merged,
    exp: Math.floor(Date.now() / 1000) + OUTBOX_SCOPE_TTL_SECONDS,
  }));
  const sigHex = await hmacSha256Hex(getOutboxSigningSecret(env), payloadB64);
  const cookie = `${OUTBOX_SCOPE_COOKIE_NAME}=${payloadB64}.${sigHex}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${OUTBOX_SCOPE_TTL_SECONDS}`;
  return { "Set-Cookie": cookie };
}

function clearOutboxScopeCookie() {
  return `${OUTBOX_SCOPE_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0`;
}

function rowToOrder(row) {
  let items = [];
  try {
    items = JSON.parse(row.items_json || "[]");
  } catch {
    items = [];
  }
  const totalVnd = Number(row.total_vnd || 0);
  const shippingFeeVnd = Number(row.shipping_fee_vnd || 0);
  const rawSubtotal = Number(row.subtotal_vnd || 0);
  const subtotalVnd = rawSubtotal > 0 ? rawSubtotal : Math.max(0, totalVnd - shippingFeeVnd);
  const fulfillmentMethod = row.fulfillment_method === "delivery" ? "delivery" : "pickup";
  const pickupPointId = row.pickup_point_id || "";
  const pickupPointLabel = row.pickup_point_label || "";
  const deliveryAddress = row.delivery_address || "";

  return {
    orderCode: row.order_code,
    storeId: row.store_id,
    storeName: row.store_name,
    status: row.status,
    paymentMethod: row.payment_method,
    subtotalVnd,
    shippingFeeVnd,
    totalVnd,
    totalQty: Number(row.total_qty),
    fulfillmentMethod,
    pickupPointId,
    pickupPointLabel,
    deliveryAddress,
    items,
    customer: {
      name: row.customer_name,
      phone: row.customer_phone,
      note: row.customer_note || "",
    },
    createdAt: row.created_at,
    isTestOrder: Boolean(row.is_test_order),
  };
}

function sessionUserView(s) {
  return {
    id: s.user_id,
    email: s.email,
    name: s.name,
    role: s.role,
    storeId: s.store_id,
    storeName: s.store_name,
  };
}

async function getAuthenticatedSession(request, env) {
  const rawToken = extractSessionToken(request);
  if (!rawToken || !env?.DB) return null;

  const tokenHash = await sha256Hex(rawToken);
  const row = await env.DB
    .prepare("SELECT token, user_id, email, name, role, store_id, store_name, created_at, expires_at FROM staging_sessions WHERE token = ?")
    .bind(tokenHash)
    .first();

  if (!row) return null;

  const expMs = Date.parse(row.expires_at);
  if (Number.isFinite(expMs) && expMs < Date.now()) {
    await env.DB.prepare("DELETE FROM staging_sessions WHERE token = ?").bind(tokenHash).run();
    try {
      await env.DB.prepare("DELETE FROM auth_session_meta WHERE token = ?").bind(tokenHash).run();
    } catch {}
    return null;
  }

  // Live Auth V2 enforcement: verify account status & store membership status/role on every request
  const authV2State = await detectAuthV2State(env.DB);
  if (authV2State === AUTH_V2_STATE.UNVERIFIABLE) {
    // Fail-closed: DB error checking Auth V2 presence must NEVER fall back to legacy session trust
    return null;
  }
  if (authV2State === AUTH_V2_STATE.ABSENT) {
    return { ...row, _authV2: false, _membershipActive: true };
  }

  let dbUser = null;
  try {
    dbUser = await env.DB.prepare(
      "SELECT id, email, alias, platform_role, status FROM users WHERE id = ? OR LOWER(email) = ? LIMIT 1"
    ).bind(row.user_id, String(row.email || "").toLowerCase()).first();
  } catch {
    // Fail-closed: never trust stale session when Auth V2 user state cannot be verified
    return null;
  }

  // Once Auth V2 schema is present, never fall back to legacy even if users table has 0 rows
  if (!dbUser || dbUser.status !== "active") {
    return null;
  }

  let dbMember = null;
  try {
    dbMember = await env.DB.prepare(
      "SELECT role, status, store_name FROM store_memberships WHERE user_id = ? AND LOWER(store_id) = LOWER(?) LIMIT 1"
    ).bind(dbUser.id, row.store_id || "").first();
  } catch {
    // Fail-closed: cannot verify live tenant membership
    return null;
  }

  if (dbMember && dbMember.status === "active") {
    return {
      ...row,
      user_id: dbUser.id,
      role: dbMember.role,
      store_name: dbMember.store_name || row.store_name,
      platform_role: dbUser.platform_role,
      _authV2: true,
      _userStatus: dbUser.status,
      _membershipActive: true,
      _membershipStatus: "active",
    };
  }

  return {
    ...row,
    user_id: dbUser.id,
    role: "",
    platform_role: dbUser.platform_role,
    _authV2: true,
    _userStatus: dbUser.status,
    _membershipActive: false,
    _membershipStatus: dbMember ? dbMember.status : "missing",
  };
}

function requireActiveStoreMembership(session) {
  if (session?._membershipActive === false) {
    return errorResponse(403, "MEMBERSHIP_INACTIVE", "Quyền thành viên cửa hàng không còn hiệu lực.");
  }
  return null;
}

async function requireOwnerSession(request, env) {
  const session = await getAuthenticatedSession(request, env);
  if (!session) {
    return { error: errorResponse(401, "UNAUTHENTICATED", "Cần đăng nhập tài khoản Chủ shop để xem đơn hàng.") };
  }
  const memErr = requireActiveStoreMembership(session);
  if (memErr) return { error: memErr };
  if (session.role !== "tenant_owner") {
    return {
      error: errorResponse(
        403,
        "FORBIDDEN_ROLE",
        "Tài khoản không có vai trò Chủ shop (tenant_owner), không được phép xem đơn hàng."
      ),
    };
  }
  return { session };
}

async function attachOrderPaymentSnapshots(db, orders) {
  if (!db || !Array.isArray(orders) || orders.length === 0) return orders;
  try {
    const codes = orders.map((o) => o?.orderCode).filter(Boolean);
    if (!codes.length) return orders;
    const placeholders = codes.map(() => "?").join(", ");
    const res = await db
      .prepare(`SELECT * FROM staging_order_payment_snapshots WHERE order_code IN (${placeholders})`)
      .bind(...codes)
      .all();
    const byCode = new Map((res?.results || []).map((r) => [r.order_code, snapshotRowToInstructions(r)]));
    return orders.map((o) => {
      const snap = byCode.get(o.orderCode);
      return snap ? { ...o, paymentInstructions: snap } : o;
    });
  } catch {
    return orders;
  }
}

async function handleTenantPaymentSettings(request, env, url) {
  if (!env?.DB) {
    return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu.");
  }
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "PUT") {
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  }
  if (method === "PUT") {
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
  }
  const session = await getAuthenticatedSession(request, env);
  if (!session) {
    return errorResponse(401, "UNAUTHORIZED", "Vui lòng đăng nhập để quản lý cấu hình nhận tiền.");
  }
  const role = String(session.role || "").toLowerCase();
  const isPlatformAdmin = role === "platform_admin";
  const isOwner = role === "tenant_owner";
  const canEditPayment = isOwner || isPlatformAdmin;
  const sessionStoreId = String(session.store_id || "").trim().toLowerCase();

  if (method === "GET") {
    const requestedStore = (url.searchParams.get("storeId") || "").trim().toLowerCase();
    if (requestedStore && requestedStore !== sessionStoreId && !isPlatformAdmin) {
      return errorResponse(403, "CROSS_TENANT_FORBIDDEN", "Không được xem cấu hình nhận tiền của cửa hàng khác.");
    }
    const targetStore = (requestedStore && isPlatformAdmin) ? requestedStore : sessionStoreId;
    if (!targetStore) {
      return errorResponse(400, "STORE_REQUIRED", "Tài khoản chưa gắn cửa hàng.");
    }
    const effective = await getEffectiveTenantPaymentSettings(env.DB, targetStore);
    return jsonResponse(200, {
      ok: true,
      storeId: targetStore,
      storeName: targetStore === sessionStoreId ? (session.store_name || targetStore) : targetStore,
      role,
      canEditPayment,
      settings: toRoleScopedAdminPaymentSettings(effective, canEditPayment),
      banks: VN_BANKS,
    });
  }

  // PUT /api/tenant/payment-settings
  if (!canEditPayment) {
    return errorResponse(403, "FORBIDDEN_ROLE", "Chỉ chủ cửa hàng mới có quyền thay đổi cấu hình nhận tiền.");
  }
  const { body, error } = await readJsonBody(request);
  if (error) return error;

  const requestedStore = String(body.storeId || url.searchParams.get("storeId") || "").trim().toLowerCase();
  if (requestedStore && requestedStore !== sessionStoreId && !isPlatformAdmin) {
    return errorResponse(403, "CROSS_TENANT_FORBIDDEN", "Không được thay đổi cấu hình nhận tiền của cửa hàng khác.");
  }
  const targetStore = (requestedStore && isPlatformAdmin) ? requestedStore : sessionStoreId;
  if (!targetStore) {
    return errorResponse(400, "STORE_REQUIRED", "Tài khoản chưa gắn cửa hàng.");
  }

  const writeDenied = await expiredPlanWriteError(env.DB, targetStore);
  if (writeDenied) return writeDenied;

  const parsed = validatePaymentSettingsInput(body);
  if (!parsed.ok) {
    return errorResponse(parsed.status, parsed.code, parsed.error);
  }

  const ready = await ensureTenantPaymentTables(env.DB);
  if (!ready) {
    return errorResponse(503, "PAYMENT_STORAGE_UNAVAILABLE", "Không thể khởi tạo bảng cấu hình nhận tiền.");
  }

  const v = parsed.value;
  const now = new Date().toISOString();
  const actor = session.email || session.user_id || "owner";
  const ip = requestClientIp(request, env);
  const ua = requestUserAgent(request);

  const upsertStmt = env.DB.prepare(`
    INSERT INTO tenant_payment_settings (
      store_id, cod_enabled, vietqr_enabled, show_bank_in_footer,
      bank_bin, bank_name, bank_account_no, bank_account_name,
      legacy_needs_confirmation, updated_by, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    ON CONFLICT(store_id) DO UPDATE SET
      cod_enabled = excluded.cod_enabled,
      vietqr_enabled = excluded.vietqr_enabled,
      show_bank_in_footer = excluded.show_bank_in_footer,
      bank_bin = excluded.bank_bin,
      bank_name = excluded.bank_name,
      bank_account_no = excluded.bank_account_no,
      bank_account_name = excluded.bank_account_name,
      legacy_needs_confirmation = 0,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `).bind(
    targetStore,
    v.codEnabled ? 1 : 0,
    v.vietqrEnabled ? 1 : 0,
    v.showBankInFooter ? 1 : 0,
    v.bankBin,
    v.bankName,
    v.bankAccountNo,
    v.bankAccountName,
    actor,
    now
  );

  // Never log full bank account number — last 4 digits only.
  const auditMeta = {
    storeId: targetStore,
    codEnabled: v.codEnabled,
    vietqrEnabled: v.vietqrEnabled,
    showBankInFooter: v.showBankInFooter,
    bankBin: v.bankBin || "",
    bankName: v.bankName || "",
    bankAccountLast4: last4BankAccount(v.bankAccountNo),
    clearedBank: Boolean(v.clearedBank),
  };
  const auditStmt = env.DB.prepare(
    "INSERT INTO auth_audit_logs (id, user_id, email, store_id, event_type, ip_address, user_agent, meta_json, created_at) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(
    crypto.randomUUID(),
    session.user_id || null,
    session.email || null,
    targetStore,
    "TENANT_PAYMENT_SETTINGS_UPDATED",
    trimMax(ip, 64),
    trimMax(ua, 200),
    JSON.stringify(auditMeta),
    now
  );

  if (typeof env.DB.batch === "function") {
    await env.DB.batch([upsertStmt, auditStmt]);
  } else {
    await upsertStmt.run();
    try { await auditStmt.run(); } catch {}
  }

  const effective = await getEffectiveTenantPaymentSettings(env.DB, targetStore);
  return jsonResponse(200, {
    ok: true,
    storeId: targetStore,
    canEditPayment: true,
    settings: toRoleScopedAdminPaymentSettings(effective, true),
    message: v.clearedBank
      ? "Đã xóa tài khoản ngân hàng và tắt chuyển khoản VietQR."
      : "Đã lưu cấu hình nhận tiền của cửa hàng.",
  });
}

async function replayPublicWrite(db, result) {
  if (result.error) return jsonResponse(result.status,
    {ok: false, code: result.error, error: "Yêu cầu gửi lại xung đột hoặc đang được xử lý."},
    result.error === "IDEMPOTENCY_IN_PROGRESS" ? {"Retry-After": "2"} : {});
  const row = result.record;
  const headers = {"Idempotent-Replayed": "true"};
  if (row.resource_type === "order") {
    const order = await db.prepare("SELECT * FROM staging_orders WHERE order_code = ? AND store_id = ?")
      .bind(row.resource_id, row.tenant_id).first();
    if (!order) return errorResponse(409, "IDEMPOTENCY_RESOURCE_MISSING", "Bản ghi gốc không còn.");
    const [enriched] = await attachOrderPaymentSnapshots(db, [rowToOrder(order)]);
    return jsonResponse(201, {ok: true, message: "Đã tạo đơn thử thành công và lưu trên D1 staging.", order: enriched}, headers);
  }
  const lead = await db.prepare("SELECT id FROM re_leads WHERE id = ? AND store_id = ?")
    .bind(row.deal_id, row.tenant_id).first();
  if (!lead) return errorResponse(409, "IDEMPOTENCY_RESOURCE_MISSING", "Bản ghi gốc không còn.");
  const storedMeta = JSON.parse(row.response_meta_json);
  const meta = {
    assignedUserId: storedMeta.assignedUserId ?? null,
    referralAgent: storedMeta.referralAgentId
      ? await resolveProjectReferralAgent(db, row.tenant_id, storedMeta.referralAgentId) : null
  };
  if (row.resource_type === "booking") {
    const booking = await db.prepare("SELECT * FROM bookings WHERE id = ? AND tenant_id = ? AND deal_id = ?")
      .bind(row.resource_id, row.tenant_id, row.deal_id).first();
    if (!booking) return errorResponse(409, "IDEMPOTENCY_RESOURCE_MISSING", "Lịch hẹn gốc không còn.");
    return jsonResponse(201, {ok: true, dealId: lead.id, bookingId: booking.id,
      scheduledAt: booking.scheduled_at, location: booking.location, status: booking.status, ...meta}, headers);
  }
  return jsonResponse(201, {id: lead.id, ...meta}, headers);
}

// The two legacy demos can run without tenant inventory. Real stores use their own rows only.
async function loadOrderCatalog(db, storeId) {
  const legacyDemo = storeId === "mocvi-farm" || storeId === "aurasleep-demo";
  const catalog = new Map(legacyDemo ? Object.entries(CATALOGS[storeId]) : []);
  let rows;
  try {
    rows = (await db.prepare("SELECT * FROM tenant_products WHERE store_id = ?").bind(storeId).all()).results;
  } catch (error) {
    if (legacyDemo) return catalog;
    throw error;
  }
  for (const product of rows) {
    const variants = JSON.parse(product.variants_json || "[]");
    const options = variants.length ? variants : [product];
    for (const option of options) {
      const sku = String(option.sku || (options.length === 1 ? product.sku : "") || "").trim().toUpperCase();
      if (!sku) continue;
      if (catalog.get(sku)?.product || catalog.get(sku)?.ambiguous) {
        catalog.set(sku, { ambiguous: true });
        continue;
      }
      catalog.set(sku, {
        sku, productName: product.name, variantLabel: variantDisplayLabel(option),
        priceVnd: Number(option.price ?? product.price), stock: Number(option.stock ?? 0),
        product, variants, option
      });
    }
  }
  return catalog;
}

async function handleCreateOrder(request, env, storeId, hostCtx = null, url = null) {
  if (!env?.DB) {
    return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu D1 (DB).");
  }
  const isTenantHost = Boolean(hostCtx && hostCtx.kind === "tenant_host");
  if (isTenantHost && typeof env.DB.batch !== "function") {
    return errorResponse(503, "TRANSACTIONAL_WRITE_UNAVAILABLE", "Cơ sở dữ liệu không hỗ trợ giao dịch ghi nguyên tử.");
  }
  let preParsedBody = null;
  if (isTenantHost) {
    const parsed = await readJsonBody(request);
    if (parsed.error) return parsed.error;
    preParsedBody = parsed.body;
    const conflictCheck = verifyNoConflictingStoreParams(url, preParsedBody, hostCtx);
    if (!conflictCheck.ok) return errorResponse(conflictCheck.status, conflictCheck.code, conflictCheck.error);
    const expCheck = verifyExpectedStoreId(request, preParsedBody, hostCtx);
    if (!expCheck.ok) return errorResponse(expCheck.status, expCheck.code, expCheck.error);
    if (!Array.isArray(preParsedBody?.items) || preParsedBody.items.length === 0 || preParsedBody.items.length > 50) {
      return errorResponse(400, "INVALID_ITEMS", "Giỏ hàng phải có từ 1 đến 50 dòng sản phẩm hợp lệ.");
    }
  }
  let meta = STORE_META[storeId];
  if (!meta && storeId) {
    meta = { storeId, storeName: storeId === "shophongto" ? "Shop Hồng Tỏ Thân Thiện" : storeId, prefix: storeId.slice(0, 2).toUpperCase() };
  }
  const catalog = await loadOrderCatalog(env.DB, storeId);
  if (!meta) return errorResponse(404, "STORE_NOT_FOUND", "Không tìm thấy cửa hàng.");

  const ip = requestClientIp(request, env);
  const ua = requestUserAgent(request);
  const ipRl = await consumeRateLimit(env.DB, `pub_order:ip:${storeId}:${ip}`, ipRateLimitPolicy("pub_order_ip", ip));
  if (!ipRl.allowed) {
    if (!ipRl.unavailable && ip === UNKNOWN_CLIENT_IP) {
      await recordPublicUnknownIpWarning(env.DB, {
        endpoint: "/api/public/stores/:storeId/orders",
        storeId,
        ip,
        ua,
        retryAfterSec: ipRl.retryAfterSec,
      });
    }
    return rateLimitResponse(ipRl, "Bạn gửi quá nhiều yêu cầu đặt hàng. Vui lòng thử lại sau ít phút.");
  }

  let body = preParsedBody;
  if (!body) {
    const parsed = await readJsonBody(request);
    if (parsed.error) return parsed.error;
    body = parsed.body;
  }

  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 50) {
    return errorResponse(400, "INVALID_ITEMS", "Giỏ hàng phải có từ 1 đến 50 dòng sản phẩm hợp lệ.");
  }

  const requestedItems = [];
  for (const rawItem of body.items) {
    const sku = typeof rawItem?.sku === "string" ? rawItem.sku.trim().toUpperCase() : "";
    const qty = Number(rawItem?.qty);
    if (!sku) return errorResponse(400, "UNKNOWN_SKU", "Thiếu mã SKU.");
    if (!Number.isInteger(qty) || qty < 1 || qty > 99 || typeof rawItem.qty === "boolean") {
      return errorResponse(400, "INVALID_QTY", "Số lượng sản phẩm phải từ 1 đến 99.");
    }
    requestedItems.push({sku, qty});
  }

  // Validate fulfillment method & compute shipping fee server-side (backward compatible with legacy clients)
  const rawMethod = body.fulfillmentMethod == null ? "" : String(body.fulfillmentMethod).trim().toLowerCase();
  const fulfillmentMethod = rawMethod === "" ? "pickup" : rawMethod;
  if (fulfillmentMethod !== "pickup" && fulfillmentMethod !== "delivery") {
    return errorResponse(400, "INVALID_FULFILLMENT_METHOD", "Phương thức nhận hàng chỉ chấp nhận 'pickup' hoặc 'delivery'.");
  }

  const storePickupPoints = PICKUP_POINTS[storeId] || [];
  let shippingFeeVnd = 0;
  let pickupPointId = "";
  let pickupPointLabel = "";
  let deliveryAddress = "";

  if (fulfillmentMethod === "pickup") {
    const requestedPointId = typeof body.pickupPointId === "string" ? body.pickupPointId.trim() : "";
    const chosenPoint = requestedPointId
      ? storePickupPoints.find((pt) => pt.id === requestedPointId)
      : storePickupPoints[0];
    if (!chosenPoint) {
      return errorResponse(400, "INVALID_PICKUP_POINT", "Điểm nhận hàng không hợp lệ cho cửa hàng này.");
    }
    shippingFeeVnd = 0;
    pickupPointId = chosenPoint.id;
    pickupPointLabel = chosenPoint.label;
    deliveryAddress = "";
  } else {
    const addr = trimMax(body.deliveryAddress, 240);
    if (!addr || addr.length < 6) {
      return errorResponse(
        400,
        "MISSING_DELIVERY_ADDRESS",
        "Vui lòng nhập địa chỉ giao hàng đầy đủ (tối thiểu 6 ký tự) khi chọn Giao tận nơi."
      );
    }
    shippingFeeVnd = DELIVERY_FEE_VND;
    pickupPointId = "";
    pickupPointLabel = "";
    deliveryAddress = addr;
  }


  const customerName = trimMax(body.customerName, 120) || "Khách thử nghiệm Mộc Vị";
  const customerPhone = trimMax(body.customerPhone, 30) || "0900 111 222";
  const customerNote = trimMax(body.customerNote, 240);
  const paymentMethod = trimMax(body.paymentMethod, 40) || "COD_MOCK";
  const paymentKind = normalizeOrderPaymentKind(paymentMethod);
  if (!paymentKind) {
    return errorResponse(400, "INVALID_PAYMENT_METHOD", "Phương thức thanh toán không hợp lệ.");
  }

  const effectivePayment = await getEffectiveTenantPaymentSettings(env.DB, storeId);
  if (paymentKind === "VIETQR" && !effectivePayment.vietqrEnabled) {
    return errorResponse(
      400,
      "PAYMENT_METHOD_UNAVAILABLE",
      "Cửa hàng hiện chưa bật thanh toán chuyển khoản VietQR. Vui lòng chọn phương thức khả dụng khác."
    );
  }
  if (paymentKind === "COD" && !effectivePayment.codEnabled) {
    return errorResponse(
      400,
      "PAYMENT_METHOD_UNAVAILABLE",
      "Cửa hàng hiện không áp dụng thanh toán khi nhận hàng (COD). Vui lòng chọn chuyển khoản VietQR."
    );
  }
  const paymentSnapshot = buildOrderPaymentSnapshot(effectivePayment, paymentKind);
  const paymentInstructions = snapshotRowToInstructions({
    payment_method: paymentSnapshot.paymentMethod,
    bank_bin: paymentSnapshot.bankBin,
    bank_name: paymentSnapshot.bankName,
    bank_account_no: paymentSnapshot.bankAccountNo,
    bank_account_name: paymentSnapshot.bankAccountName,
  });

  const idempotency = await prepareIdempotency(request, env, storeId, "public:orders", storeId, {
    storeId, items: requestedItems,
    fulfillmentMethod, pickupPointId, deliveryAddress, customerName, customerPhone, customerNote, paymentMethod
  });
  if (idempotency.error) return errorResponse(idempotency.status, idempotency.error, "Khóa gửi lại không hợp lệ.");
  const replay = await lookupIdempotency(env.DB, idempotency.context);
  if (replay) return replayPublicWrite(env.DB, replay);

  const normalizedItems = [];
  const orderedQty = new Map();
  let subtotalVnd = 0;
  let totalQty = 0;
  for (const {sku, qty} of requestedItems) {
    const item = catalog.get(sku);
    if (!item || item.ambiguous || (item.product && item.product.status !== "active")) {
      return errorResponse(400, "UNKNOWN_SKU", `SKU không khả dụng: ${sku}`);
    }
    if (item.product?.selling_mode === "quote" || !Number.isSafeInteger(item.priceVnd) || item.priceVnd <= 0) {
      return errorResponse(400, "QUOTE_ONLY_PRODUCT", `Vui lòng yêu cầu báo giá cho ${sku}.`);
    }
    const cumulativeQty = (orderedQty.get(sku) || 0) + qty;
    if (item.product && (!Number.isSafeInteger(item.stock) || cumulativeQty > item.stock)) {
      return errorResponse(409, "INSUFFICIENT_STOCK", `Không đủ tồn kho cho ${sku}.`);
    }
    orderedQty.set(sku, cumulativeQty);
    const lineTotalVnd = item.priceVnd * qty;
    normalizedItems.push({sku, name: item.productName, label: item.variantLabel,
      unitPriceVnd: item.priceVnd, qty, lineTotalVnd});
    subtotalVnd += lineTotalVnd;
    totalQty += qty;
  }
  const totalVnd = subtotalVnd + shippingFeeVnd;

  // Remaining public order rate-limit tiers (per normalized phone hash + per storeId) BEFORE order insertion
  const normalizedPhone = normalizePhoneForRateLimit(typeof body.customerPhone === "string" ? body.customerPhone : "");
  const orderChecks = [];
  if (normalizedPhone) {
    const phoneHash = await hashPhoneForScope("pub_order_phone", storeId, normalizedPhone);
    orderChecks.push({
      tier: "phone",
      scopeKey: `pub_order:phone:${storeId}:${phoneHash}`,
      policy: RATE_LIMIT_POLICIES.pub_order_phone,
    });
  }
  orderChecks.push({
    tier: "store",
    scopeKey: `pub_order:store:${storeId}`,
    policy: RATE_LIMIT_POLICIES.pub_order_store,
  });
  const tierRl = await consumeMultiTierRateLimits(env.DB, orderChecks);
  if (!tierRl.allowed) {
    return rateLimitResponse(tierRl, "Bạn gửi quá nhiều yêu cầu đặt hàng. Vui lòng thử lại sau ít phút.");
  }

  const now = new Date();
  const createdAt = now.toISOString();
  const codePrefix = `${meta.prefix}-${formatDateYmd(now)}-`;
  const itemsJson = JSON.stringify(normalizedItems);

  let orderCode = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    // Cryptographically random 8-hex suffix (32-bit entropy per store/day)
    // Prevents SELECT-MAX race conditions, >9999 TEXT sort lockouts, sequence gaps & volume enumeration.
    const candidate = `${codePrefix}${generateTokenHex(4).toUpperCase()}`;

    try {
      const guardStatement = isTenantHost ? buildHostMappingGuardStatement(env.DB, hostCtx) : null;
      const orderStatement = env.DB
        .prepare(
          "INSERT INTO staging_orders (order_code, store_id, store_name, status, payment_method, subtotal_vnd, shipping_fee_vnd, total_vnd, total_qty, fulfillment_method, pickup_point_id, pickup_point_label, delivery_address, items_json, customer_name, customer_phone, customer_note, created_at, is_test_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)"
        )
        .bind(
          candidate,
          storeId,
          meta.storeName,
          "NEW_TEST_ORDER",
          paymentMethod,
          subtotalVnd,
          shippingFeeVnd,
          totalVnd,
          totalQty,
          fulfillmentMethod,
          pickupPointId,
          pickupPointLabel,
          deliveryAddress,
          itemsJson,
          customerName,
          customerPhone,
          customerNote,
          createdAt
        );
      const snapshotStatement = typeof env.DB.batch === "function"
        ? env.DB
            .prepare(
              "INSERT INTO staging_order_payment_snapshots (order_code, store_id, payment_method, bank_bin, bank_name, bank_account_no, bank_account_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
            )
            .bind(
              candidate,
              storeId,
              paymentSnapshot.paymentMethod,
              paymentSnapshot.bankBin,
              paymentSnapshot.bankName,
              paymentSnapshot.bankAccountNo,
              paymentSnapshot.bankAccountName,
              createdAt
            )
        : null;
      if (idempotency.context) {
        const writeBatch = [
          ...(guardStatement ? [guardStatement] : []),
          orderStatement,
          ...(snapshotStatement ? [snapshotStatement] : []),
        ];
        const saved = await commitIdempotency(env.DB, idempotency.context, {type: "order", id: candidate}, writeBatch);
        if (!saved.created) return replayPublicWrite(env.DB, saved);
      } else if (typeof env.DB.batch === "function") {
        const writeBatch = [
          ...(guardStatement ? [guardStatement] : []),
          orderStatement,
          ...(snapshotStatement ? [snapshotStatement] : []),
        ];
        await env.DB.batch(writeBatch);
      } else if (isTenantHost) {
        return errorResponse(503, "TRANSACTIONAL_WRITE_UNAVAILABLE", "Cơ sở dữ liệu không hỗ trợ giao dịch ghi nguyên tử.");
      } else {
        await orderStatement.run();
      }
      orderCode = candidate;
      break;
    } catch (err) {
      if (isHostMappingGuardError(err)) {
        return errorResponse(409, "HOST_MAPPING_CHANGED", "Địa chỉ cửa hàng vừa thay đổi. Vui lòng tải lại trang.");
      }
      const msg = String(err?.message || "");
      if (msg.toLowerCase().includes("unique")) {
        continue;
      }
      throw err;
    }
  }

  if (!orderCode) {
    return errorResponse(500, "ORDER_CODE_CONFLICT", "Không thể tạo mã đơn hàng duy nhất.");
  }

  const created = {
    orderCode,
    storeId,
    storeName: meta.storeName,
    status: "NEW_TEST_ORDER",
    paymentMethod,
    paymentInstructions,
    subtotalVnd,
    shippingFeeVnd,
    totalVnd,
    totalQty,
    fulfillmentMethod,
    pickupPointId,
    pickupPointLabel,
    deliveryAddress,
    items: normalizedItems,
    customer: {
      name: customerName,
      phone: customerPhone,
      note: customerNote,
    },
    createdAt,
    isTestOrder: true,
  };

  return jsonResponse(201, {
    ok: true,
    message: "Đã tạo đơn thử thành công và lưu trên D1 staging.",
    order: created,
  });
}

async function handleLogin(request, env, url = null) {
  if (url) {
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
  }
  if (!env?.DB) {
    return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu D1 (DB).");
  }
  const authV2State = await detectAuthV2State(env.DB);
  if (authV2State === AUTH_V2_STATE.UNVERIFIABLE) {
    return errorResponse(503, "AUTH_STATE_UNVERIFIABLE", "Không thể xác minh trạng thái cơ sở dữ liệu xác thực.");
  }
  const hasV2 = authV2State === AUTH_V2_STATE.PRESENT;
  const envCheck = validateEnvPasswords(env);
  if (!hasV2 && !envCheck.ok) {
    return errorResponse(503, "ENV_NOT_CONFIGURED", envCheck.error);
  }

  const { body, error } = await readJsonBody(request);
  if (error) return error;

  const rawEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!rawEmail || !password) {
    return errorResponse(400, "MISSING_CREDENTIALS", "Vui lòng nhập đầy đủ email và mật khẩu.");
  }
  if (!EMAIL_LOGIN_RE.test(rawEmail)) {
    return errorResponse(400, "EMAIL_REQUIRED_FOR_LOGIN", "Chỉ sử dụng địa chỉ email hợp lệ để đăng nhập (không dùng tên hiển thị / Alias).");
  }

  const ip = requestClientIp(request, env);
  const ua = requestUserAgent(request);
  const loginIpPolicy = ipRateLimitPolicy("login_ip", ip);

  if (hasV2) {
    // Upfront atomic rate-limit consumption BEFORE any user lookup or password verification (eliminates login TOCTOU).
    // IP bucket counts all login attempts without slot release to prevent concurrent-release or valid/invalid interleaving bypass.
    const ipRl = await consumeRateLimit(env.DB, "login:ip:" + ip, loginIpPolicy);
    if (!ipRl.allowed) {
      if (!ipRl.unavailable) {
        await logAuthEvent(env.DB, { email: rawEmail, eventType: "LOGIN_RATE_LIMITED", ip, ua });
      }
      return rateLimitResponse(ipRl, "Bạn đã thử đăng nhập quá nhiều lần. Vui lòng thử lại sau 15 phút.");
    }
    const emailRl = await consumeRateLimit(env.DB, "login:email:" + rawEmail, RATE_LIMIT_POLICIES.login_email);
    if (!emailRl.allowed) {
      if (!emailRl.unavailable) {
        await logAuthEvent(env.DB, { email: rawEmail, eventType: "LOGIN_RATE_LIMITED", ip, ua });
      }
      return rateLimitResponse(emailRl, "Bạn đã thử đăng nhập quá nhiều lần. Vui lòng thử lại sau 15 phút.");
    }

    const dbUser = await env.DB.prepare("SELECT * FROM users WHERE email = ? LIMIT 1").bind(rawEmail).first();
    if (dbUser && dbUser.password_hash && dbUser.password_hash !== "env_managed") {
      const okPwd = await verifyPasswordPbkdf2(password, dbUser.password_hash);
      if (!okPwd) {
        await logAuthEvent(env.DB, { userId: dbUser.id, email: rawEmail, eventType: "LOGIN_FAILED", ip, ua });
        return errorResponse(401, "INVALID_CREDENTIALS", "Email hoặc mật khẩu không đúng.");
      }
      if (!dbUser.email_verified_at || dbUser.status === "pending_verification") {
        await logAuthEvent(env.DB, { userId: dbUser.id, email: rawEmail, eventType: "LOGIN_UNVERIFIED_BLOCKED", ip, ua });
        return errorResponse(403, "EMAIL_NOT_VERIFIED", "Email chưa được xác minh. Vui lòng kiểm tra hộp thư và bấm liên kết kích hoạt tài khoản.");
      }
      if (dbUser.status === "suspended") {
        await logAuthEvent(env.DB, { userId: dbUser.id, email: rawEmail, eventType: "LOGIN_SUSPENDED_BLOCKED", ip, ua });
        return errorResponse(403, "ACCOUNT_SUSPENDED", "Tài khoản tạm thời bị khóa. Vui lòng liên hệ quản trị viên.");
      }
      if (dbUser.status !== "active") {
        await logAuthEvent(env.DB, { userId: dbUser.id, email: rawEmail, eventType: "LOGIN_INACTIVE_BLOCKED", ip, ua, meta: { status: dbUser.status } });
        return errorResponse(403, "ACCOUNT_INACTIVE", "Tài khoản hiện không ở trạng thái hoạt động.");
      }
      // 2-Step MFA Challenge: do NOT clear login:email rate limit until MFA actually completes
      if (dbUser.mfa_enabled && dbUser.mfa_secret) {
        const { rawToken: challengeToken, expiresAt } = await issueSecurityToken(env.DB, {
          purpose: "mfa_challenge",
          userId: dbUser.id,
          email: dbUser.email,
          payload: { ip, ua },
          ttlMinutes: 5,
        });
        await logAuthEvent(env.DB, { userId: dbUser.id, email: dbUser.email, eventType: "MFA_CHALLENGE_ISSUED", ip, ua });
        return jsonResponse(200, {
          ok: true,
          mfaRequired: true,
          challengeToken,
          challengeExpiresAt: expiresAt,
          email: dbUser.email,
          message: "Vui lòng nhập mã xác thực 6 số từ ứng dụng Authenticator (hoặc mã dự phòng 1 lần).",
        });
      }
      await clearRateLimit(env.DB, "login:email:" + rawEmail);
      const memberships = await getUserMemberships(env.DB, dbUser.id);
      const activeMem = memberships[0] || {
        storeId: "personal-" + dbUser.id.slice(0, 8),
        storeName: dbUser.organization_name || "Cửa hàng của tôi",
        role: dbUser.platform_role === "platform_admin" ? "platform_admin" : "tenant_owner",
      };
      const displayName = dbUser.alias || dbUser.email;
      const nowIso = new Date().toISOString();
      const unusual = Boolean(dbUser.last_login_ua && (dbUser.last_login_ua !== ua || (dbUser.last_login_ip && dbUser.last_login_ip !== ip)));
      await env.DB.prepare(
        "UPDATE users SET last_login_at = ?, last_login_ua = ?, last_login_ip = ?, updated_at = ? WHERE id = ?"
      ).bind(nowIso, ua, ip, nowIso, dbUser.id).run();
      if (unusual) {
        await sendTransactionalEmail(env.DB, env, {
          templateKey: "unusual_login",
          toEmail: dbUser.email,
          context: { alias: displayName, ua, ip, at: nowIso },
        });
        await logAuthEvent(env.DB, { userId: dbUser.id, email: dbUser.email, storeId: activeMem.storeId, eventType: "UNUSUAL_LOGIN_ALERT", ip, ua });
      }
      const { token, sessionId } = await createSessionWithMeta(env.DB, request, {
        userId: dbUser.id,
        email: dbUser.email,
        displayName,
        role: activeMem.role,
        storeId: activeMem.storeId,
        storeName: activeMem.storeName,
      }, env);
      await logAuthEvent(env.DB, { userId: dbUser.id, email: dbUser.email, storeId: activeMem.storeId, eventType: "LOGIN_SUCCESS", ip, ua, meta: { sessionId } });
      const cookie = `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${SESSION_TTL_SECONDS}`;
      return jsonResponse(200, {
        ok: true,
        user: {
          id: dbUser.id,
          email: dbUser.email,
          alias: dbUser.alias || "",
          name: displayName,
          role: activeMem.role,
          platformRole: dbUser.platform_role,
          storeId: activeMem.storeId,
          storeName: activeMem.storeName,
          emailVerified: true,
          mfaEnabled: Boolean(dbUser.mfa_enabled),
        },
        memberships,
      }, { "Set-Cookie": cookie });
    }
  }

  if (!envCheck.ok) {
    return errorResponse(503, "ENV_NOT_CONFIGURED", envCheck.error);
  }
  const account = envCheck.accounts.get(rawEmail);
  if (!account) {
    if (hasV2) {
      await logAuthEvent(env.DB, { email: rawEmail, eventType: "LOGIN_FAILED", ip, ua });
    }
    return errorResponse(401, "INVALID_CREDENTIALS", "Email hoặc mật khẩu staging không đúng.");
  }

  const matched = await constantTimeEqualText(password, account.password);
  if (!matched) {
    if (hasV2) {
      await logAuthEvent(env.DB, { userId: account.id, email: rawEmail, eventType: "LOGIN_FAILED", ip, ua });
    }
    return errorResponse(401, "INVALID_CREDENTIALS", "Email hoặc mật khẩu staging không đúng.");
  }

  let displayName = account.name;
  let syncedUser = null;
  let memberships = [{ id: "env", storeId: account.storeId, storeName: account.storeName, role: account.role, status: "active" }];
  let sessionUserId = account.id;
  let sessionRole = account.role;
  let sessionStoreId = account.storeId;
  let sessionStoreName = account.storeName;
  if (hasV2) {
    syncedUser = await ensureEnvAccountSyncedToDb(env.DB, account);
    if (!syncedUser) {
      return errorResponse(503, "AUTH_STATE_UNVERIFIABLE", "Không thể xác minh trạng thái tài khoản.");
    }
    if (syncedUser.status === "suspended") {
      await logAuthEvent(env.DB, { userId: syncedUser.id, email: rawEmail, eventType: "LOGIN_SUSPENDED_BLOCKED", ip, ua });
      return errorResponse(403, "ACCOUNT_SUSPENDED", "Tài khoản tạm thời bị khóa. Vui lòng liên hệ quản trị viên.");
    }
    if (!syncedUser.email_verified_at || syncedUser.status === "pending_verification") {
      await logAuthEvent(env.DB, { userId: syncedUser.id, email: rawEmail, eventType: "LOGIN_UNVERIFIED_BLOCKED", ip, ua });
      return errorResponse(403, "EMAIL_NOT_VERIFIED", "Email chưa được xác minh. Vui lòng kiểm tra hộp thư và bấm liên kết kích hoạt tài khoản.");
    }
    if (syncedUser.status !== "active") {
      await logAuthEvent(env.DB, { userId: syncedUser.id, email: rawEmail, eventType: "LOGIN_INACTIVE_BLOCKED", ip, ua, meta: { status: syncedUser.status } });
      return errorResponse(403, "ACCOUNT_INACTIVE", "Tài khoản hiện không ở trạng thái hoạt động.");
    }
    if (syncedUser.mfa_enabled && syncedUser.mfa_secret) {
      const { rawToken: challengeToken, expiresAt } = await issueSecurityToken(env.DB, {
        purpose: "mfa_challenge",
        userId: syncedUser.id,
        email: syncedUser.email,
        payload: { ip, ua },
        ttlMinutes: 5,
      });
      await logAuthEvent(env.DB, { userId: syncedUser.id, email: syncedUser.email, eventType: "MFA_CHALLENGE_ISSUED", ip, ua });
      return jsonResponse(200, {
        ok: true,
        mfaRequired: true,
        challengeToken,
        challengeExpiresAt: expiresAt,
        email: syncedUser.email,
        message: "Vui lòng nhập mã xác thực 6 số từ ứng dụng Authenticator (hoặc mã dự phòng 1 lần).",
      });
    }
    await clearRateLimit(env.DB, "login:email:" + rawEmail);
    sessionUserId = syncedUser.id;
    if (syncedUser.alias) displayName = syncedUser.alias;
    memberships = await getUserMemberships(env.DB, syncedUser.id);
    const preferredMem = memberships.find(m => String(m.storeId || "").toLowerCase() === account.storeId.toLowerCase()) || memberships[0] || null;
    if (preferredMem) {
      sessionStoreId = preferredMem.storeId;
      sessionStoreName = preferredMem.storeName || account.storeName;
      sessionRole = preferredMem.role;
    } else {
      sessionRole = syncedUser.platform_role === "platform_admin" ? "platform_admin" : "";
    }
    const nowIso = new Date().toISOString();
    if (syncedUser.last_login_ua && (syncedUser.last_login_ua !== ua || (syncedUser.last_login_ip && syncedUser.last_login_ip !== ip))) {
      await sendTransactionalEmail(env.DB, env, {
        templateKey: "unusual_login",
        toEmail: account.email,
        context: { alias: displayName, ua, ip, at: nowIso },
      });
      await logAuthEvent(env.DB, { userId: syncedUser.id, email: account.email, storeId: sessionStoreId, eventType: "UNUSUAL_LOGIN_ALERT", ip, ua });
    }
    try {
      await env.DB.prepare("UPDATE users SET last_login_at = ?, last_login_ua = ?, last_login_ip = ?, updated_at = ? WHERE id = ?")
        .bind(nowIso, ua, ip, nowIso, syncedUser.id).run();
    } catch {}
  }

  const { token, sessionId } = await createSessionWithMeta(env.DB, request, {
    userId: sessionUserId,
    email: account.email,
    displayName,
    role: sessionRole,
    storeId: sessionStoreId,
    storeName: sessionStoreName,
  }, env);
  if (hasV2) {
    await logAuthEvent(env.DB, { userId: sessionUserId, email: account.email, storeId: sessionStoreId, eventType: "LOGIN_SUCCESS", ip, ua, meta: { sessionId } });
  }

  const cookie = `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${SESSION_TTL_SECONDS}`;
  return jsonResponse(
    200,
    {
      ok: true,
      user: {
        id: sessionUserId,
        email: account.email,
        alias: syncedUser?.alias || account.name,
        name: displayName,
        role: sessionRole,
        storeId: sessionStoreId,
        storeName: sessionStoreName,
        emailVerified: true,
        mfaEnabled: Boolean(syncedUser?.mfa_enabled),
      },
      memberships,
    },
    { "Set-Cookie": cookie }
  );
}

async function handleLogout(request, env, url = null) {
  if (url) {
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
  }
  const rawToken = extractSessionToken(request);
  if (rawToken && env?.DB) {
    const tokenHash = await sha256Hex(rawToken);
    const existing = await getAuthenticatedSession(request, env);
    await env.DB.prepare("DELETE FROM staging_sessions WHERE token = ?").bind(tokenHash).run();
    try {
      await env.DB.prepare("DELETE FROM auth_session_meta WHERE token = ?").bind(tokenHash).run();
    } catch {}
    if (existing) {
      await logAuthEvent(env.DB, {
        userId: existing.user_id,
        email: existing.email,
        storeId: existing.store_id,
        eventType: "LOGOUT",
        ip: requestClientIp(request, env),
        ua: requestUserAgent(request),
      });
    }
  }
  const clearCookie = `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0`;
  const resp = jsonResponse(200, { ok: true }, { "Set-Cookie": clearCookie });
  resp.headers.append("Set-Cookie", clearOutboxScopeCookie());
  return resp;
}

const GOOGLE_OAUTH_COOKIE_NAME = "bestsell_google_oauth";

function googleOAuthToBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function googleOAuthFromBase64Url(b64u) {
  const padded = String(b64u || "").replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(b64u || "").length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function hmacSha256Base64Url(secret, data) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return googleOAuthToBase64Url(new Uint8Array(sig));
}

function resolveSafeAuthNextPath(raw, origin) {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s || !s.startsWith("/") || s.startsWith("//")) return "";
  try {
    const parsed = new URL(s, origin);
    if (parsed.origin !== origin) return "";
    if (!parsed.pathname.startsWith("/saas-ui/")) return "";
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return "";
  }
}

function getGoogleOAuthConfig(env, url) {
  const clientId = String(env?.GOOGLE_CLIENT_ID || "").trim();
  const clientSecret = String(env?.GOOGLE_CLIENT_SECRET || "").trim();
  const redirectUri = String(env?.GOOGLE_OAUTH_REDIRECT_URI || "").trim() || `${url.origin}/api/auth/google/callback`;
  const tokenUrl = String(env?.GOOGLE_OAUTH_TOKEN_URL || "").trim() || "https://oauth2.googleapis.com/token";
  const userInfoUrl = String(env?.GOOGLE_OAUTH_USERINFO_URL || "").trim() || "https://openidconnect.googleapis.com/v1/userinfo";
  return {
    enabled: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    redirectUri,
    tokenUrl,
    userInfoUrl,
  };
}

function redirectWithCookies(location, cookies = []) {
  const headers = new Headers({
    Location: location,
    "Cache-Control": "no-store",
  });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}

async function handleAuthV2Routes(request, env, url) {
  if (!env?.DB) return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu.");
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const db = env.DB;
  const ip = requestClientIp(request, env);
  const ua = requestUserAgent(request);

  if (path === "/api/auth/google/status") {
    if (method !== "GET" && method !== "HEAD") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const gcfg = getGoogleOAuthConfig(env, url);
    return jsonResponse(200, { ok: true, enabled: gcfg.enabled });
  }

  if (path === "/api/auth/google/start") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const gcfg = getGoogleOAuthConfig(env, url);
    if (!gcfg.enabled) {
      return redirectWithCookies(`${url.origin}/saas-ui/auth.html?google_error=not_configured`);
    }
    const safeNext = resolveSafeAuthNextPath(url.searchParams.get("next") || "", url.origin);
    const state = generateTokenHex(32);
    const verifierBytes = new Uint8Array(32);
    crypto.getRandomValues(verifierBytes);
    const codeVerifier = googleOAuthToBase64Url(verifierBytes);
    const challengeDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
    const codeChallenge = googleOAuthToBase64Url(new Uint8Array(challengeDigest));
    const payloadObj = {
      state,
      codeVerifier,
      next: safeNext,
      exp: Date.now() + 10 * 60 * 1000,
    };
    const payloadB64 = googleOAuthToBase64Url(new TextEncoder().encode(JSON.stringify(payloadObj)));
    const sig = await hmacSha256Base64Url(gcfg.clientSecret, payloadB64);
    const secureFlag = url.protocol === "https:" ? "; Secure" : "";
    const oauthCookie = `${GOOGLE_OAUTH_COOKIE_NAME}=${payloadB64}.${sig}; Path=/api/auth/google; HttpOnly; SameSite=Lax${secureFlag}; Max-Age=600`;

    const googleAuthUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    googleAuthUrl.searchParams.set("client_id", gcfg.clientId);
    googleAuthUrl.searchParams.set("redirect_uri", gcfg.redirectUri);
    googleAuthUrl.searchParams.set("response_type", "code");
    googleAuthUrl.searchParams.set("scope", "openid email profile");
    googleAuthUrl.searchParams.set("state", state);
    googleAuthUrl.searchParams.set("code_challenge", codeChallenge);
    googleAuthUrl.searchParams.set("code_challenge_method", "S256");
    googleAuthUrl.searchParams.set("prompt", "select_account");
    return redirectWithCookies(googleAuthUrl.toString(), [oauthCookie]);
  }

  if (path === "/api/auth/google/callback") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const gcfg = getGoogleOAuthConfig(env, url);
    const secureFlag = url.protocol === "https:" ? "; Secure" : "";
    const clearOauthCookie = `${GOOGLE_OAUTH_COOKIE_NAME}=; Path=/api/auth/google; HttpOnly; SameSite=Lax${secureFlag}; Max-Age=0`;
    const failRedirect = (code) => redirectWithCookies(`${url.origin}/saas-ui/auth.html?google_error=${encodeURIComponent(code)}`, [clearOauthCookie]);

    if (!gcfg.enabled) return failRedirect("not_configured");
    if (url.searchParams.get("error")) return failRedirect("cancelled");

    const code = (url.searchParams.get("code") || "").trim();
    const returnedState = (url.searchParams.get("state") || "").trim();
    if (!code || !returnedState) return failRedirect("invalid_callback");

    const rawCookie = extractCookieByName(request, GOOGLE_OAUTH_COOKIE_NAME);
    if (!rawCookie || !rawCookie.includes(".")) return failRedirect("state_missing");
    const dotIdx = rawCookie.lastIndexOf(".");
    const payloadB64 = rawCookie.slice(0, dotIdx);
    const sig = rawCookie.slice(dotIdx + 1);
    const expectedSig = await hmacSha256Base64Url(gcfg.clientSecret, payloadB64);
    if (!await constantTimeEqualText(sig, expectedSig)) return failRedirect("state_mismatch");

    let oauthPayload = null;
    try {
      oauthPayload = JSON.parse(googleOAuthFromBase64Url(payloadB64));
    } catch {
      return failRedirect("state_mismatch");
    }
    if (!oauthPayload || !oauthPayload.state || !oauthPayload.codeVerifier || Date.now() > Number(oauthPayload.exp || 0)) {
      return failRedirect("state_expired");
    }
    if (!await constantTimeEqualText(returnedState, String(oauthPayload.state))) {
      return failRedirect("state_mismatch");
    }

    // Exchange authorization code for tokens
    let tokenData = null;
    try {
      const tokenBody = new URLSearchParams({
        code,
        client_id: gcfg.clientId,
        client_secret: gcfg.clientSecret,
        redirect_uri: gcfg.redirectUri,
        grant_type: "authorization_code",
        code_verifier: oauthPayload.codeVerifier,
      });
      const tokenRes = await fetch(gcfg.tokenUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: tokenBody.toString(),
      });
      if (!tokenRes.ok) return failRedirect("token_exchange_failed");
      tokenData = await tokenRes.json();
    } catch {
      return failRedirect("token_exchange_failed");
    }
    if (!tokenData?.access_token) return failRedirect("token_exchange_failed");

    // Fetch verified profile from Google OIDC userinfo endpoint
    let profile = null;
    try {
      const userRes = await fetch(gcfg.userInfoUrl, {
        headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: "application/json" },
      });
      if (!userRes.ok) return failRedirect("userinfo_failed");
      profile = await userRes.json();
    } catch {
      return failRedirect("userinfo_failed");
    }

    const email = normalizeLoginEmail(profile?.email);
    const emailVerified = profile?.email_verified === true || profile?.email_verified === "true";
    if (!email || !emailVerified) return failRedirect("email_unverified");

    const googleAlias = trimMax(profile?.name || "", 80);
    const nowIso = new Date().toISOString();
    const safeNext = resolveSafeAuthNextPath(oauthPayload.next || "", url.origin);

    let dbUser = await db.prepare("SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1").bind(email).first();
    if (dbUser) {
      if (dbUser.status !== "active" && dbUser.status !== "pending_verification") {
        await logAuthEvent(db, { userId: dbUser.id, email, eventType: "LOGIN_GOOGLE_INACTIVE_BLOCKED", ip, ua, meta: { status: dbUser.status } });
        return failRedirect("account_inactive");
      }
      if (dbUser.status === "pending_verification" || !dbUser.email_verified_at) {
        await db.prepare(
          "UPDATE users SET status = 'active', email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?"
        ).bind(nowIso, nowIso, dbUser.id).run();
        dbUser = { ...dbUser, status: "active", email_verified_at: dbUser.email_verified_at || nowIso };
      }
      if (dbUser.mfa_enabled && dbUser.mfa_secret) {
        const { rawToken: challengeToken } = await issueSecurityToken(db, {
          purpose: "mfa_challenge",
          userId: dbUser.id,
          email: dbUser.email,
          payload: { ip, ua, provider: "google" },
          ttlMinutes: 5,
        });
        await logAuthEvent(db, { userId: dbUser.id, email: dbUser.email, eventType: "MFA_CHALLENGE_ISSUED", ip, ua, meta: { provider: "google" } });
        const mfaUrl = new URL(`${url.origin}/saas-ui/auth.html`);
        mfaUrl.searchParams.set("mfa_challenge", challengeToken);
        if (safeNext) mfaUrl.searchParams.set("next", safeNext);
        return redirectWithCookies(mfaUrl.toString(), [clearOauthCookie]);
      }
    } else {
      const userId = "usr-" + crypto.randomUUID().replaceAll("-", "").slice(0, 16);
      const storeName = googleAlias ? `Cửa hàng ${googleAlias}` : "Cửa hàng BestSell";
      const created = await createSelfServeWithAutoRetry(db, {
        userId,
        email,
        alias: googleAlias,
        phone: "",
        storeName,
        passwordHash: "google_oauth_only",
        emailVerifiedAt: nowIso,
        status: "active",
        invitedBy: "google_oauth",
        now: nowIso,
      }, RESERVED_REGISTER_STORE_IDS);
      if (!created?.ok) {
        return failRedirect(
          created?.code === "STORE_SLUG_TAKEN"
            ? "store_slug_taken"
            : (created?.status === 503 ? "service_unavailable" : "register_failed")
        );
      }
      const storeId = created.storeId;
      await logAuthEvent(db, { userId, email, storeId, eventType: "REGISTER_GOOGLE", ip, ua, meta: { storeName } });
      dbUser = await db.prepare("SELECT * FROM users WHERE id = ? LIMIT 1").bind(userId).first();
    }

    const memberships = await getUserMemberships(db, dbUser.id);
    const activeMem = memberships[0] || {
      storeId: "personal-" + dbUser.id.slice(0, 8),
      storeName: dbUser.organization_name || "Cửa hàng của tôi",
      role: dbUser.platform_role === "platform_admin" ? "platform_admin" : "tenant_owner",
    };
    const displayName = dbUser.alias || googleAlias || dbUser.email;
    await db.prepare(
      "UPDATE users SET last_login_at = ?, last_login_ua = ?, last_login_ip = ?, updated_at = ? WHERE id = ?"
    ).bind(nowIso, ua, ip, nowIso, dbUser.id).run();

    const { token, sessionId } = await createSessionWithMeta(db, request, {
      userId: dbUser.id,
      email: dbUser.email,
      displayName,
      role: activeMem.role,
      storeId: activeMem.storeId,
      storeName: activeMem.storeName,
    }, env);
    await logAuthEvent(db, { userId: dbUser.id, email: dbUser.email, storeId: activeMem.storeId, eventType: "LOGIN_GOOGLE_SUCCESS", ip, ua, meta: { sessionId } });
    const sessionCookie = `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax${secureFlag}; Max-Age=${SESSION_TTL_SECONDS}`;
    const isPlatformAdmin = dbUser.platform_role === "platform_admin" || activeMem.role === "platform_admin";
    const dest = safeNext || (isPlatformAdmin ? "/saas-ui/platform-admin.html" : "/saas-ui/account.html");
    return redirectWithCookies(`${url.origin}${dest}`, [clearOauthCookie, sessionCookie]);
  }

  if (path === "/api/auth/register") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const rl = await consumeRateLimit(db, "register:ip:" + ip, ipRateLimitPolicy("register_ip", ip));
    if (!rl.allowed) {
      if (!rl.unavailable) {
        await logAuthEvent(db, { eventType: "REGISTER_RATE_LIMITED", ip, ua });
      }
      return rateLimitResponse(rl, "Bạn gửi quá nhiều yêu cầu đăng ký. Vui lòng thử lại sau.");
    }

    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const email = normalizeLoginEmail(body.email);
    if (!email) return errorResponse(400, "INVALID_EMAIL", "Vui lòng nhập địa chỉ email hợp lệ.");
    const pwdCheck = validateStrongPassword(body.password);
    if (!pwdCheck.ok) return errorResponse(400, "WEAK_PASSWORD", pwdCheck.error);

    const alias = trimMax(body.alias, 80); // Optional Vietnamese display name, duplicates allowed, never used for login
    const phone = trimMax(body.phone, 30);
    const storeName = trimMax(body.storeName || body.organizationName, 120) || (alias ? `Cửa hàng ${alias}` : "Cửa hàng BestSell");
    const rawSlug = trimMax(body.storeSlug, 50).toLowerCase().replace(/[^a-z0-9-]/g, "");

    const existing = await db.prepare("SELECT id, email_verified_at FROM users WHERE email = ?").bind(email).first();
    if (existing || ACCOUNT_DEFS.some(a => a.email.toLowerCase() === email)) {
      return errorResponse(409, "EMAIL_ALREADY_REGISTERED", "Email này đã được đăng ký. Vui lòng đăng nhập hoặc dùng chức năng Quên mật khẩu.");
    }

    const userId = "usr-" + crypto.randomUUID().replaceAll("-", "").slice(0, 16);
    const hasExplicitSlug = Boolean(rawSlug && rawSlug.length >= 3 && !RESERVED_RE_SLUGS.has(rawSlug));
    if (rawSlug && isReservedRegisterStoreId(rawSlug)) {
      return errorResponse(409, "STORE_SLUG_TAKEN", "Mã cửa hàng này đã có người dùng. Vui lòng chọn mã khác.");
    }
    if (hasExplicitSlug) {
      const inUseCheck = await isStoreIdInUseInDb(db, rawSlug);
      if (!inUseCheck.ok) {
        return errorResponse(inUseCheck.status, inUseCheck.code, inUseCheck.error);
      }
      if (inUseCheck.inUse) {
        return errorResponse(409, "STORE_SLUG_TAKEN", "Mã cửa hàng này đã có người dùng. Vui lòng chọn mã khác.");
      }
    }

    const passwordHash = await hashPasswordPbkdf2(pwdCheck.value);
    const now = new Date().toISOString();
    const baseRegParams = {
      userId,
      email,
      alias,
      phone,
      storeName,
      passwordHash,
      emailVerifiedAt: null,
      status: "pending_verification",
      invitedBy: "self_register",
      now,
    };
    const created = hasExplicitSlug
      ? await createSelfServeUserAndOwnerStoreAtomic(db, { ...baseRegParams, storeId: rawSlug }, RESERVED_REGISTER_STORE_IDS)
      : await createSelfServeWithAutoRetry(db, baseRegParams, RESERVED_REGISTER_STORE_IDS);
    if (!created?.ok) {
      return errorResponse(
        created?.status || 409,
        created?.code || "STORE_SLUG_TAKEN",
        created?.error || "Mã cửa hàng này đã có người dùng. Vui lòng chọn mã khác."
      );
    }
    const storeId = created.storeId;

    const { rawToken, expiresAt } = await issueAuthToken(db, {
      purpose: "verify_email",
      userId,
      email,
      payload: { storeId, storeName },
      ttlMinutes: 24 * 60,
    });
    const verifyUrl = `${url.origin}/verify-email?token=${rawToken}`;
    await sendTransactionalEmail(db, env, {
      templateKey: "verify_email",
      toEmail: email,
      actionUrl: verifyUrl,
      context: { alias: alias || email, storeName },
    });
    await logAuthEvent(db, { userId, email, storeId, eventType: "REGISTER", ip, ua, meta: { storeName } });

    const outboxHeaders = await buildMergedOutboxScopeHeaders(request, env, [email]);
    return jsonResponse(201, {
      ok: true,
      requiresEmailVerification: true,
      userId,
      email,
      alias,
      storeId,
      storeName,
      verificationExpiresAt: expiresAt,
      message: "Đăng ký thành công! Vui lòng mở email để xác minh tài khoản trước khi đăng nhập.",
    }, outboxHeaders);
  }

  if (path === "/api/auth/verify-email") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const consumed = await consumeAuthToken(db, body.token, "verify_email");
    if (!consumed || !consumed.user_id) {
      return errorResponse(400, "INVALID_OR_EXPIRED_TOKEN", "Liên kết xác minh không hợp lệ, đã được sử dụng hoặc đã hết hạn.");
    }
    const now = new Date().toISOString();
    const user = await db.prepare(
      "UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), status = 'active', updated_at = ? WHERE id = ? RETURNING id, email, alias"
    ).bind(now, now, consumed.user_id).first();
    if (!user) return errorResponse(404, "USER_NOT_FOUND", "Không tìm thấy tài khoản.");

    await sendTransactionalEmail(db, env, {
      templateKey: "welcome",
      toEmail: user.email,
      actionUrl: `${url.origin}/auth`,
      context: { alias: user.alias || user.email },
    });
    await logAuthEvent(db, { userId: user.id, email: user.email, eventType: "VERIFY_EMAIL", ip, ua });
    return jsonResponse(200, {
      ok: true,
      verified: true,
      email: user.email,
      message: "Xác minh email thành công! Bạn đã có thể đăng nhập bằng email và mật khẩu.",
    });
  }

  if (path === "/api/auth/resend-verification") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const rlIp = await consumeRateLimit(db, "verify_resend:ip:" + ip, ipRateLimitPolicy("verify_resend_ip", ip));
    if (!rlIp.allowed) {
      if (!rlIp.unavailable) {
        await logAuthEvent(db, { eventType: "RESEND_VERIFICATION_RATE_LIMITED", ip, ua });
      }
      return rateLimitResponse(rlIp, "Vui lòng chờ trước khi yêu cầu gửi lại email xác minh.");
    }
    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const email = normalizeLoginEmail(body.email);
    if (!email) return errorResponse(400, "INVALID_EMAIL", "Vui lòng nhập email hợp lệ.");
    const rlEmail = await consumeRateLimit(db, "verify_resend:email:" + email, RATE_LIMIT_POLICIES.verify_resend_email);
    if (!rlEmail.allowed) {
      if (!rlEmail.unavailable) {
        await logAuthEvent(db, { email, eventType: "RESEND_VERIFICATION_RATE_LIMITED", ip, ua });
      }
      return rateLimitResponse(rlEmail, "Vui lòng chờ 15 phút trước khi yêu cầu gửi lại email xác minh.");
    }

    const user = await db.prepare("SELECT id, email, alias, email_verified_at FROM users WHERE email = ?").bind(email).first();
    if (user && !user.email_verified_at) {
      const { rawToken } = await issueAuthToken(db, { purpose: "verify_email", userId: user.id, email: user.email, ttlMinutes: 24 * 60 });
      await sendTransactionalEmail(db, env, {
        templateKey: "verify_email",
        toEmail: user.email,
        actionUrl: `${url.origin}/verify-email?token=${rawToken}`,
        context: { alias: user.alias || user.email },
      });
      await logAuthEvent(db, { userId: user.id, email: user.email, eventType: "RESEND_VERIFICATION", ip, ua });
    }
    return jsonResponse(200, {
      ok: true,
      message: "Nếu email này tồn tại và chưa được xác minh, hệ thống đã gửi lại liên kết kích hoạt.",
    });
  }

  if (path === "/api/auth/forgot-password") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const rlIp = await consumeRateLimit(db, "recovery:ip:" + ip, ipRateLimitPolicy("recovery_ip", ip));
    if (!rlIp.allowed) {
      return rateLimitResponse(rlIp, "Bạn đã gửi quá nhiều yêu cầu đặt lại mật khẩu. Vui lòng thử lại sau 15 phút.");
    }
    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const email = normalizeLoginEmail(body.email);
    if (!email) return errorResponse(400, "INVALID_EMAIL", "Vui lòng nhập địa chỉ email hợp lệ.");
    const rlEmail = await consumeRateLimit(db, "recovery:email:" + email, RATE_LIMIT_POLICIES.recovery_email);
    if (!rlEmail.allowed) {
      return rateLimitResponse(rlEmail, "Bạn đã gửi quá nhiều yêu cầu đặt lại mật khẩu. Vui lòng thử lại sau 15 phút.");
    }

    let user = await db.prepare("SELECT id, email, alias, status FROM users WHERE email = ?").bind(email).first();
    if (!user) {
      const envDef = ACCOUNT_DEFS.find(a => a.email.toLowerCase() === email);
      if (envDef) user = await ensureEnvAccountSyncedToDb(db, envDef);
    }
    if (user && user.status !== "suspended") {
      const { rawToken } = await issueAuthToken(db, { purpose: "password_reset", userId: user.id, email: user.email, ttlMinutes: 30 });
      await sendTransactionalEmail(db, env, {
        templateKey: "password_reset",
        toEmail: user.email,
        actionUrl: `${url.origin}/reset-password?token=${rawToken}`,
        context: { alias: user.alias || user.email },
      });
      await logAuthEvent(db, { userId: user.id, email: user.email, eventType: "PASSWORD_RESET_REQUEST", ip, ua });
    } else {
      await logAuthEvent(db, { email, eventType: "PASSWORD_RESET_REQUEST_UNKNOWN", ip, ua });
    }
    // Anti-enumeration: ALWAYS return identical neutral 200 response
    return jsonResponse(200, {
      ok: true,
      message: "Nếu địa chỉ email hợp lệ và tồn tại trong hệ thống, liên kết đặt lại mật khẩu (hiệu lực 30 phút, dùng 1 lần) đã được gửi tới hộp thư của bạn.",
    });
  }

  if (path === "/api/auth/reset-password") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const pwdCheck = validateStrongPassword(body.newPassword);
    if (!pwdCheck.ok) return errorResponse(400, "WEAK_PASSWORD", pwdCheck.error);

    const consumed = await consumeAuthToken(db, body.token, "password_reset");
    if (!consumed || !consumed.user_id) {
      return errorResponse(400, "INVALID_OR_EXPIRED_TOKEN", "Liên kết đặt lại mật khẩu không hợp lệ, đã sử dụng hoặc đã hết hạn.");
    }
    const newHash = await hashPasswordPbkdf2(pwdCheck.value);
    const now = new Date().toISOString();
    const user = await db.prepare(
      "UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?), status = 'active', updated_at = ? WHERE id = ? RETURNING id, email, alias"
    ).bind(newHash, now, now, consumed.user_id).first();
    if (!user) return errorResponse(404, "USER_NOT_FOUND", "Không tìm thấy tài khoản.");

    // Security policy: revoke ALL old sessions immediately upon password reset
    await revokeAllUserSessions(db, user.id, null);
    await clearRateLimit(db, "login:email:" + user.email.toLowerCase());
    await sendTransactionalEmail(db, env, {
      templateKey: "security_changed",
      toEmail: user.email,
      context: { alias: user.alias || user.email, changeLabel: "Đặt lại mật khẩu thành công", at: now },
    });
    await logAuthEvent(db, { userId: user.id, email: user.email, eventType: "PASSWORD_RESET_SUCCESS", ip, ua, meta: { sessionsRevoked: "all" } });
    return jsonResponse(200, {
      ok: true,
      message: "Đã đặt lại mật khẩu thành công và đăng xuất toàn bộ phiên đăng nhập cũ. Vui lòng đăng nhập lại bằng mật khẩu mới.",
    });
  }

  if (path === "/api/auth/forgot-email") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const rl = await consumeRateLimit(db, "forgot_email:ip:" + ip, ipRateLimitPolicy("forgot_email_ip", ip));
    if (!rl.allowed) return rateLimitResponse(rl, "Bạn gửi quá nhiều yêu cầu hỗ trợ tìm email. Vui lòng thử lại sau 15 phút.");

    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const phone = trimMax(body.phone, 30).replace(/\D/g, "");
    const storeHint = trimMax(body.storeHint || body.storeName, 120);
    const aliasHint = trimMax(body.aliasHint || body.alias, 80);
    if (phone.length < 8 && storeHint.length < 2 && aliasHint.length < 2) {
      return errorResponse(400, "INSUFFICIENT_HINT", "Vui lòng nhập ít nhất số điện thoại liên hệ hoặc tên cửa hàng / tên hiển thị để hệ thống hỗ trợ.");
    }

    // Secure recovery: check quietly for a UNIQUE verified match without EVER leaking account existence in HTTP response
    let matchedUser = null;
    if (phone.length >= 8) {
      const { results } = await db.prepare(
        "SELECT id, email, alias, phone FROM users WHERE email_verified_at IS NOT NULL AND REPLACE(REPLACE(phone, ' ', ''), '-', '') LIKE ? LIMIT 2"
      ).bind("%" + phone.slice(-8)).all();
      if (results.length === 1) matchedUser = results[0];
    }
    if (!matchedUser && storeHint.length >= 3) {
      const { results } = await db.prepare(
        "SELECT DISTINCT u.id, u.email, u.alias FROM users u JOIN store_memberships m ON m.user_id = u.id " +
        "WHERE u.email_verified_at IS NOT NULL AND (LOWER(m.store_name) = LOWER(?) OR LOWER(m.store_id) = LOWER(?)) LIMIT 2"
      ).bind(storeHint, storeHint).all();
      if (results.length === 1) matchedUser = results[0];
    }
    if (matchedUser) {
      await sendTransactionalEmail(db, env, {
        templateKey: "welcome",
        toEmail: matchedUser.email,
        actionUrl: `${url.origin}/auth`,
        context: {
          alias: matchedUser.alias || matchedUser.email,
        },
      });
    }
    await logAuthEvent(db, {
      userId: matchedUser?.id || null,
      eventType: "FORGOT_EMAIL_RECOVERY_REQUEST",
      ip,
      ua,
      meta: { hasPhone: phone.length >= 8, hasStoreHint: storeHint.length >= 2, uniqueMatched: Boolean(matchedUser) },
    });
    // Strictly neutral response — NEVER discloses whether an email/account exists!
    return jsonResponse(200, {
      ok: true,
      message: "Yêu cầu hỗ trợ khôi phục email đã được ghi nhận an toàn. Nếu thông tin khớp duy nhất với tài khoản đã xác minh, hệ thống sẽ gửi thư nhắc tới hộp thư đăng nhập của bạn; hoặc bạn có thể liên hệ bộ phận hỗ trợ BestSell để xác minh danh tính chủ cửa hàng.",
    });
  }

  if (path === "/api/auth/switch-store") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const session = await getAuthenticatedSession(request, env);
    if (!session) return errorResponse(401, "UNAUTHENTICATED", "Vui lòng đăng nhập để chuyển cửa hàng.");
    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const targetStoreId = trimMax(body.storeId, 80).toLowerCase();
    if (!targetStoreId) return errorResponse(400, "INVALID_STORE_ID", "Thiếu mã cửa hàng cần chuyển.");

    const membership = await db.prepare(
      "SELECT store_id, store_name, role FROM store_memberships WHERE user_id = ? AND LOWER(store_id) = ? AND status = 'active' LIMIT 1"
    ).bind(session.user_id, targetStoreId).first();
    if (!membership) {
      await logAuthEvent(db, { userId: session.user_id, email: session.email, storeId: targetStoreId, eventType: "CROSS_TENANT_SWITCH_DENIED", ip, ua });
      return errorResponse(403, "FORBIDDEN_STORE", "Tài khoản không có quyền truy cập cửa hàng này.");
    }
    await db.prepare(
      "UPDATE staging_sessions SET store_id = ?, store_name = ?, role = ? WHERE token = ?"
    ).bind(membership.store_id, membership.store_name, membership.role, session.token).run();
    await logAuthEvent(db, {
      userId: session.user_id, email: session.email, storeId: membership.store_id, eventType: "STORE_SWITCHED", ip, ua,
      meta: { role: membership.role },
    });
    return jsonResponse(200, {
      ok: true,
      activeStore: { storeId: membership.store_id, storeName: membership.store_name, role: membership.role },
      message: `Đã chuyển sang cửa hàng ${membership.store_name} (${membership.role}).`,
    });
  }

  if (path === "/api/auth/accept-invite") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const consumed = await consumeAuthToken(db, body.token, "staff_invite");
    if (!consumed) {
      return errorResponse(400, "INVALID_OR_EXPIRED_INVITE", "Liên kết lời mời không hợp lệ, đã sử dụng hoặc đã hết hạn.");
    }
    let payload = {};
    try { payload = JSON.parse(consumed.payload_json || "{}"); } catch {}
    const storeId = payload.storeId;
    const storeName = payload.storeName || storeId;
    const role = AUTH_ALLOWED_ROLES.has(payload.role) ? payload.role : "sales_agent";
    const invitedEmail = consumed.email.toLowerCase();
    const fullName = payload.fullName || "";
    const phone = payload.phone || "";
    const notes = payload.notes || "";
    const now = new Date().toISOString();

    let user = await db.prepare("SELECT * FROM users WHERE email = ?").bind(invitedEmail).first();
    if (!user) {
      const pwdCheck = validateStrongPassword(body.password);
      if (!pwdCheck.ok) {
        // Restore token unused so user can retry with valid password
        await db.prepare("UPDATE auth_tokens SET used_at = NULL WHERE id = ?").bind(consumed.id).run();
        return errorResponse(400, "PASSWORD_REQUIRED_FOR_NEW_STAFF", "Email chưa có tài khoản BestSell. Vui lòng đặt mật khẩu mạnh (>= 8 ký tự gồm chữ và số) để nhận lời mời.");
      }
      const userId = "usr-" + crypto.randomUUID().replaceAll("-", "").slice(0, 16);
      const alias = trimMax(body.alias || fullName, 80);
      const userPhone = trimMax(body.phone || phone, 30);
      const hash = await hashPasswordPbkdf2(pwdCheck.value);
      await db.prepare(
        "INSERT INTO users (id, email, alias, phone, organization_name, password_hash, platform_role, email_verified_at, mfa_enabled, status, created_at, updated_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, 'user', ?, 0, 'active', ?, ?)"
      ).bind(userId, invitedEmail, alias, userPhone, storeName, hash, now, now, now).run();
      user = await db.prepare("SELECT * FROM users WHERE id = ?").bind(userId).first();
    } else {
      if (!user.email_verified_at) {
        await db.prepare("UPDATE users SET email_verified_at = ?, status = 'active', updated_at = ? WHERE id = ?").bind(now, now, user.id).run();
      }
      if ((!user.alias || user.alias === "") && fullName) {
        await db.prepare("UPDATE users SET alias = ?, updated_at = ? WHERE id = ?").bind(fullName, now, user.id).run();
      }
      if ((!user.phone || user.phone === "") && phone) {
        await db.prepare("UPDATE users SET phone = ?, updated_at = ? WHERE id = ?").bind(phone, now, user.id).run();
      }
    }

    try {
      await db.prepare(
        "INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, notes, invited_by, created_at) " +
        "VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?) " +
        "ON CONFLICT (user_id, store_id) DO UPDATE SET role = excluded.role, status = 'active', store_name = excluded.store_name, notes = CASE WHEN excluded.notes != '' THEN excluded.notes ELSE store_memberships.notes END"
      ).bind(crypto.randomUUID(), user.id, storeId, storeName, role, notes, payload.invitedBy || null, now).run();
    } catch (e) {
      if (String(e.message || "").includes("column") || String(e.message || "").includes("notes")) {
        await db.prepare(
          "INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, invited_by, created_at) " +
          "VALUES (?, ?, ?, ?, ?, 'active', ?, ?) " +
          "ON CONFLICT (user_id, store_id) DO UPDATE SET role = excluded.role, status = 'active', store_name = excluded.store_name"
        ).bind(crypto.randomUUID(), user.id, storeId, storeName, role, payload.invitedBy || null, now).run();
      } else {
        throw e;
      }
    }

    await logAuthEvent(db, { userId: user.id, email: invitedEmail, storeId, eventType: "STAFF_INVITE_ACCEPTED", ip, ua, meta: { role } });
    return jsonResponse(200, {
      ok: true,
      email: invitedEmail,
      storeId,
      storeName,
      role,
      message: `Bạn đã tham gia cửa hàng ${storeName} với vai trò ${role}. Hãy đăng nhập hoặc chuyển cửa hàng trong mục Tài khoản.`,
    });
  }

  if (path === "/api/auth/mfa-verify") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const mfaIpPolicy = ipRateLimitPolicy("mfa_ip", ip);
    const rlIp = await consumeRateLimit(db, "mfa:ip:" + ip, mfaIpPolicy);
    if (!rlIp.allowed) {
      if (!rlIp.unavailable) {
        await logAuthEvent(db, { eventType: "MFA_RATE_LIMITED", ip, ua });
      }
      return rateLimitResponse(rlIp, "Thử mã MFA quá nhiều lần. Vui lòng thử lại sau 15 phút.");
    }

    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const challengeRaw = typeof body.challengeToken === "string" ? body.challengeToken.trim() : "";
    const code = typeof body.code === "string" ? body.code.trim() : "";
    if (!/^[a-f0-9]{64}$/i.test(challengeRaw) || !code) {
      return errorResponse(400, "INVALID_MFA_PAYLOAD", "Thiếu phiên xác thực hoặc mã MFA.");
    }
    const tokenHash = await sha256Hex(challengeRaw);
    const nowIso = new Date().toISOString();
    const challenge = await db.prepare(
      "SELECT * FROM auth_security_tokens WHERE token_hash = ? AND purpose = 'mfa_challenge' AND used_at IS NULL AND expires_at > ? LIMIT 1"
    ).bind(tokenHash, nowIso).first();
    if (!challenge) {
      return errorResponse(400, "EXPIRED_MFA_CHALLENGE", "Phiên xác thực MFA không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.");
    }
    const user = await db.prepare("SELECT * FROM users WHERE id = ? LIMIT 1").bind(challenge.user_id).first();
    if (!user) {
      return errorResponse(400, "MFA_NOT_ACTIVE", "Tài khoản chưa kích hoạt MFA.");
    }
    if (user.status !== "active") {
      await logAuthEvent(db, { userId: user.id, email: user.email, eventType: "MFA_LOGIN_BLOCKED_INACTIVE", ip, ua, meta: { status: user.status } });
      return errorResponse(
        403,
        user.status === "suspended" ? "ACCOUNT_SUSPENDED" : "ACCOUNT_INACTIVE",
        "Tài khoản tạm thời bị khóa hoặc không còn hoạt động."
      );
    }
    if (!user.mfa_enabled || !user.mfa_secret) {
      return errorResponse(400, "MFA_NOT_ACTIVE", "Tài khoản chưa kích hoạt MFA.");
    }

    const challengeScopeKey = "mfa:challenge:" + tokenHash;
    const rlChallenge = await consumeRateLimit(db, challengeScopeKey, RATE_LIMIT_POLICIES.mfa_challenge);
    if (!rlChallenge.allowed) {
      if (!rlChallenge.unavailable) {
        await logAuthEvent(db, {
          userId: user.id,
          email: user.email,
          eventType: "MFA_CHALLENGE_RATE_LIMITED",
          ip,
          ua,
          meta: { challengeHashPrefix: tokenHash.slice(0, 12) },
        });
      }
      return rateLimitResponse(rlChallenge, "Phiên xác thực MFA đã vượt quá số lần thử cho phép. Vui lòng đăng nhập lại để nhận phiên xác thực mới.");
    }

    let okCode = await verifyTotpCode(user.mfa_secret, code, 1);
    let usedRecovery = false;
    if (!okCode) {
      okCode = await verifyOrConsumeRecoveryCode(db, user.id, user.mfa_recovery_hashes, code);
      usedRecovery = okCode;
    }
    if (!okCode) {
      await logAuthEvent(db, { userId: user.id, email: user.email, eventType: "MFA_LOGIN_FAILED", ip, ua });
      return errorResponse(401, "INVALID_MFA_CODE", "Mã xác thực 6 số hoặc mã dự phòng không đúng.");
    }

    const redeemed = await consumeSecurityToken(db, challengeRaw, "mfa_challenge");
    if (!redeemed) return errorResponse(400, "EXPIRED_MFA_CHALLENGE", "Phiên xác thực MFA đã được sử dụng.");
    await clearRateLimit(db, challengeScopeKey);
    await clearRateLimit(db, "login:email:" + String(user.email || "").toLowerCase());

    const memberships = await getUserMemberships(db, user.id);
    const activeMem = memberships[0] || {
      storeId: "personal-" + user.id.slice(0, 8),
      storeName: user.organization_name || "Cửa hàng của tôi",
      role: user.platform_role === "platform_admin" ? "platform_admin" : "tenant_owner",
    };
    const displayName = user.alias || user.email;
    const unusual = Boolean(user.last_login_ua && (user.last_login_ua !== ua || (user.last_login_ip && user.last_login_ip !== ip)));
    await db.prepare("UPDATE users SET last_login_at = ?, last_login_ua = ?, last_login_ip = ?, updated_at = ? WHERE id = ?")
      .bind(nowIso, ua, ip, nowIso, user.id).run();
    if (unusual) {
      await sendTransactionalEmail(db, env, {
        templateKey: "unusual_login",
        toEmail: user.email,
        context: { alias: displayName, ua, ip, at: nowIso },
      });
      await logAuthEvent(db, { userId: user.id, email: user.email, storeId: activeMem.storeId, eventType: "UNUSUAL_LOGIN_ALERT", ip, ua });
    }
    const { token, sessionId } = await createSessionWithMeta(db, request, {
      userId: user.id,
      email: user.email,
      displayName,
      role: activeMem.role,
      storeId: activeMem.storeId,
      storeName: activeMem.storeName,
    }, env);
    await logAuthEvent(db, { userId: user.id, email: user.email, storeId: activeMem.storeId, eventType: "MFA_LOGIN_SUCCESS", ip, ua, meta: { sessionId, usedRecovery } });
    const cookie = `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${SESSION_TTL_SECONDS}`;
    return jsonResponse(200, {
      ok: true,
      usedRecoveryCode: usedRecovery,
      user: {
        id: user.id,
        email: user.email,
        alias: user.alias || "",
        name: displayName,
        role: activeMem.role,
        platformRole: user.platform_role,
        storeId: activeMem.storeId,
        storeName: activeMem.storeName,
        emailVerified: true,
        mfaEnabled: true,
      },
      memberships,
    }, { "Set-Cookie": cookie });
  }

  if (path === "/api/auth/confirm-email-change") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const consumed = await consumeSecurityToken(db, body.token, "email_change");
    if (!consumed) {
      return errorResponse(400, "INVALID_OR_EXPIRED_TOKEN", "Liên kết xác nhận đổi email không hợp lệ, đã sử dụng hoặc đã hết hạn.");
    }
    let payload = {};
    try { payload = JSON.parse(consumed.payload_json || "{}"); } catch {}
    const newEmail = normalizeLoginEmail(payload.newEmail);
    const oldEmail = String(payload.oldEmail || consumed.email || "").toLowerCase();
    if (!newEmail) return errorResponse(400, "INVALID_EMAIL", "Email mới không hợp lệ.");

    const conflict = await db.prepare("SELECT id FROM users WHERE email = ? AND id <> ?").bind(newEmail, consumed.user_id).first();
    if (conflict || ACCOUNT_DEFS.some(a => a.email.toLowerCase() === newEmail)) {
      return errorResponse(409, "EMAIL_IN_USE", "Email mới đã được tài khoản khác sử dụng.");
    }

    const now = new Date().toISOString();
    const updatedUser = await db.prepare(
      "UPDATE users SET email = ?, email_verified_at = ?, updated_at = ? WHERE id = ? RETURNING id, email, alias"
    ).bind(newEmail, now, now, consumed.user_id).first();
    if (!updatedUser) return errorResponse(404, "USER_NOT_FOUND", "Không tìm thấy tài khoản.");

    // Security policy: revoke ALL existing sessions when Login ID (email) changes
    await revokeAllUserSessions(db, updatedUser.id, null);
    await sendTransactionalEmail(db, env, {
      templateKey: "security_changed",
      toEmail: oldEmail,
      context: { alias: updatedUser.alias || oldEmail, changeLabel: `Email đăng nhập đã đổi sang ${newEmail}`, at: now },
    });
    await sendTransactionalEmail(db, env, {
      templateKey: "security_changed",
      toEmail: newEmail,
      context: { alias: updatedUser.alias || newEmail, changeLabel: "Xác nhận đổi email đăng nhập thành công", at: now },
    });
    await logAuthEvent(db, { userId: updatedUser.id, email: newEmail, eventType: "EMAIL_CHANGED", ip, ua, meta: { oldEmail, newEmail, sessionsRevoked: "all" } });
    return jsonResponse(200, {
      ok: true,
      newEmail,
      message: `Đã đổi email đăng nhập sang ${newEmail} và thu hồi toàn bộ phiên cũ. Vui lòng đăng nhập lại bằng email mới.`,
    });
  }

  if (path === "/api/auth/staging-outbox") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    if (env?.ALLOW_STAGING_EMAIL_OUTBOX === "0") {
      return errorResponse(403, "OUTBOX_DISABLED", "Hộp thư thử nghiệm đã tắt trên môi trường này.");
    }
    const filterEmail = (url.searchParams.get("email") || "").trim().toLowerCase();
    const session = await getAuthenticatedSession(request, env);
    const scopedEmails = await readOutboxScopeEmails(request, env);
    const configuredKey = String(env?.STAGING_OUTBOX_API_KEY || "").trim();
    const headerKey = String(request.headers.get("X-Staging-Outbox-Key") || "").trim();
    const hasAdminKey = configuredKey.length >= 16 && headerKey.length >= 16 && await constantTimeEqualText(headerKey, configuredKey);
    const isPlatformAdmin = Boolean(session && session.role === "platform_admin");

    if (isPlatformAdmin || hasAdminKey) {
      let rows = [];
      if (filterEmail) {
        const res = await db.prepare(
          "SELECT id, provider, template_key AS templateKey, to_email AS toEmail, subject, text_body AS textBody, action_url AS actionUrl, status, created_at AS createdAt " +
          "FROM auth_email_outbox WHERE to_email = ? ORDER BY created_at DESC LIMIT 20"
        ).bind(filterEmail).all();
        rows = res.results || [];
      } else {
        const res = await db.prepare(
          "SELECT id, provider, template_key AS templateKey, to_email AS toEmail, subject, text_body AS textBody, action_url AS actionUrl, status, created_at AS createdAt " +
          "FROM auth_email_outbox ORDER BY created_at DESC LIMIT 30"
        ).bind().all();
        rows = res.results || [];
      }
      return jsonResponse(200, { ok: true, scope: "admin", provider: env?.BESTSELL_EMAIL_PROVIDER || "local_outbox", emails: rows });
    }

    const allowedEmails = new Set(scopedEmails);
    if (session?.email) {
      const own = normalizeLoginEmail(session.email);
      if (own) allowedEmails.add(own);
    }

    if (allowedEmails.size === 0) {
      return errorResponse(
        401,
        "OUTBOX_AUTH_REQUIRED",
        "Hộp thư thử nghiệm được cô lập theo phiên. Hãy đăng ký tài khoản thử trên trình duyệt này hoặc đăng nhập để xem riêng email của chính tài khoản đó."
      );
    }

    if (filterEmail && !allowedEmails.has(filterEmail)) {
      return errorResponse(
        403,
        "OUTBOX_FORBIDDEN",
        "Bạn chỉ được phép xem email thử nghiệm thuộc tài khoản của phiên hiện tại."
      );
    }

    const targets = filterEmail ? [filterEmail] : Array.from(allowedEmails);
    const placeholders = targets.map(() => "?").join(", ");
    const res = await db.prepare(
      "SELECT id, provider, template_key AS templateKey, to_email AS toEmail, subject, text_body AS textBody, action_url AS actionUrl, status, created_at AS createdAt " +
      `FROM auth_email_outbox WHERE to_email IN (${placeholders}) ORDER BY created_at DESC LIMIT 20`
    ).bind(...targets).all();
    return jsonResponse(200, {
      ok: true,
      scope: "isolated_session",
      provider: env?.BESTSELL_EMAIL_PROVIDER || "local_outbox",
      emails: res.results || [],
    });
  }

  // --- AUTHENTICATED ACCOUNT & SECURITY APIs (/api/account/*) ---
  const session = await getAuthenticatedSession(request, env);
  if (!session) return errorResponse(401, "UNAUTHENTICATED", "Vui lòng đăng nhập để quản lý tài khoản.");

  let dbUser = await db.prepare("SELECT * FROM users WHERE id = ? OR email = ?").bind(session.user_id, session.email.toLowerCase()).first();
  if (!dbUser) {
    const envDef = ACCOUNT_DEFS.find(a => a.id === session.user_id || a.email.toLowerCase() === session.email.toLowerCase());
    if (envDef) dbUser = await ensureEnvAccountSyncedToDb(db, envDef);
  }
  const userId = dbUser ? dbUser.id : session.user_id;

  if (path === "/api/account/profile") {
    if (method === "GET") {
      const memberships = await getUserMemberships(db, userId, session);
      let salesPhone = "";
      if (session.store_id) {
        const ss = await db.prepare("SELECT hotline FROM tenant_store_settings WHERE store_id = ?").bind(session.store_id).first().catch(() => null);
        if (ss && ss.hotline) salesPhone = ss.hotline;
      }
      if (!salesPhone) salesPhone = dbUser ? (dbUser.phone || "") : "";
      return jsonResponse(200, {
        ok: true,
        profile: {
          id: userId,
          email: dbUser ? dbUser.email : session.email,
          alias: dbUser ? (dbUser.alias || "") : session.name,
          phone: dbUser ? (dbUser.phone || "") : "",
          salesPhone: salesPhone,
          organizationName: dbUser ? (dbUser.organization_name || session.store_name) : session.store_name,
          platformRole: dbUser ? dbUser.platform_role : "user",
          emailVerified: Boolean(dbUser?.email_verified_at || true),
          mfaEnabled: Boolean(dbUser?.mfa_enabled),
          mfaTotpConfigured: Boolean(dbUser?.mfa_secret),
          activeStore: { storeId: session.store_id, storeName: session.store_name, role: session.role },
          memberships,
          createdAt: dbUser?.created_at || session.created_at,
        },
      });
    }
    if (method === "PATCH") {
      const csrfErr = requireSameOrigin(request, url);
      if (csrfErr) return csrfErr;
      const { body, error } = await readJsonBody(request);
      if (error) return error;
      const alias = Object.hasOwn(body, "alias") ? trimMax(body.alias, 80) : (dbUser?.alias || "");
      const phone = Object.hasOwn(body, "phone") ? trimMax(body.phone, 30) : (dbUser?.phone || "");
      const salesPhone = Object.hasOwn(body, "salesPhone") ? trimMax(body.salesPhone, 30) : "";
      const organizationName = Object.hasOwn(body, "organizationName") ? trimMax(body.organizationName, 120) : (dbUser?.organization_name || "");
      const now = new Date().toISOString();
      if (dbUser) {
        await db.prepare(
          "UPDATE users SET alias = ?, phone = ?, organization_name = ?, updated_at = ? WHERE id = ?"
        ).bind(alias, phone, organizationName, now, dbUser.id).run();
      }
      if (session.store_id) {
        const finalSalesPhone = salesPhone || phone;
        await db.prepare(
          "UPDATE tenant_store_settings SET hotline = ?, updated_at = ? WHERE store_id = ?"
        ).bind(finalSalesPhone, now, session.store_id).run().catch(() => null);
      }
      const nextDisplay = alias || session.email;
      await db.prepare("UPDATE staging_sessions SET name = ? WHERE user_id = ?").bind(nextDisplay, userId).run();
      await logAuthEvent(db, { userId, email: session.email, storeId: session.store_id, eventType: "PROFILE_ALIAS_UPDATED", ip, ua, meta: { alias } });
      return jsonResponse(200, {
        ok: true,
        profile: { id: userId, email: session.email, alias, phone, organizationName },
        message: "Đã cập nhật hồ sơ & tên hiển thị (Alias). Email đăng nhập giữ nguyên.",
      });
    }
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  }

  if (path === "/api/account/change-password") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
    const pwdCheck = validateStrongPassword(body.newPassword);
    if (!currentPassword) return errorResponse(400, "CURRENT_PASSWORD_REQUIRED", "Vui lòng nhập mật khẩu hiện tại.");
    if (!pwdCheck.ok) return errorResponse(400, "WEAK_PASSWORD", pwdCheck.error);

    let currentOk = false;
    if (dbUser && dbUser.password_hash && dbUser.password_hash !== "env_managed") {
      currentOk = await verifyPasswordPbkdf2(currentPassword, dbUser.password_hash);
    } else {
      const envCheck = validateEnvPasswords(env);
      const envAcc = envCheck.ok ? envCheck.accounts.get(session.email.toLowerCase()) : null;
      if (envAcc) currentOk = await constantTimeEqualText(currentPassword, envAcc.password);
    }
    if (!currentOk) {
      await logAuthEvent(db, { userId, email: session.email, storeId: session.store_id, eventType: "PASSWORD_CHANGE_FAILED", ip, ua });
      return errorResponse(401, "INVALID_CURRENT_PASSWORD", "Mật khẩu hiện tại không đúng.");
    }

    const newHash = await hashPasswordPbkdf2(pwdCheck.value);
    const now = new Date().toISOString();
    await db.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").bind(newHash, now, userId).run();
    // Revoke all other sessions on other devices, keep current browser active
    await revokeAllUserSessions(db, userId, session.token);
    await sendTransactionalEmail(db, env, {
      templateKey: "security_changed",
      toEmail: session.email,
      context: { alias: dbUser?.alias || session.name, changeLabel: "Đổi mật khẩu từ trang Bảo mật tài khoản", at: now },
    });
    await logAuthEvent(db, { userId, email: session.email, storeId: session.store_id, eventType: "PASSWORD_CHANGED", ip, ua, meta: { otherSessionsRevoked: true } });
    return jsonResponse(200, {
      ok: true,
      message: "Đổi mật khẩu thành công! Các phiên đăng nhập trên thiết bị khác đã bị đăng xuất.",
    });
  }

  if (path === "/api/account/request-email-change") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const rl = await consumeRateLimit(db, "email_change:" + userId, RATE_LIMIT_POLICIES.email_change_user);
    if (!rl.allowed) return rateLimitResponse(rl, "Bạn gửi quá nhiều yêu cầu đổi email. Vui lòng thử lại sau 15 phút.");

    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const newEmail = normalizeLoginEmail(body.newEmail);
    if (!newEmail) return errorResponse(400, "INVALID_EMAIL", "Vui lòng nhập địa chỉ email mới hợp lệ.");
    if (newEmail === session.email.toLowerCase()) {
      return errorResponse(400, "SAME_EMAIL", "Email mới phải khác email đăng nhập hiện tại.");
    }
    const currentOk = await verifyUserCurrentPassword(env, dbUser, session.email, body.currentPassword);
    if (!currentOk) {
      await logAuthEvent(db, { userId, email: session.email, storeId: session.store_id, eventType: "EMAIL_CHANGE_AUTH_FAILED", ip, ua });
      return errorResponse(401, "INVALID_CURRENT_PASSWORD", "Mật khẩu hiện tại không đúng.");
    }
    const conflict = await db.prepare("SELECT id FROM users WHERE email = ?").bind(newEmail).first();
    if (conflict || ACCOUNT_DEFS.some(a => a.email.toLowerCase() === newEmail)) {
      return errorResponse(409, "EMAIL_IN_USE", "Địa chỉ email mới đã được đăng ký cho tài khoản khác.");
    }

    const { rawToken, expiresAt } = await issueSecurityToken(db, {
      purpose: "email_change",
      userId,
      email: session.email,
      payload: { oldEmail: session.email.toLowerCase(), newEmail },
      ttlMinutes: 30,
    });
    const confirmUrl = `${url.origin}/confirm-email-change?token=${rawToken}`;
    const now = new Date().toISOString();
    await sendTransactionalEmail(db, env, {
      templateKey: "verify_email",
      toEmail: newEmail,
      actionUrl: confirmUrl,
      context: { alias: dbUser?.alias || session.name },
    });
    await sendTransactionalEmail(db, env, {
      templateKey: "security_changed",
      toEmail: session.email,
      context: { alias: dbUser?.alias || session.name, changeLabel: `Yêu cầu đổi email đăng nhập sang ${newEmail} (đang chờ xác nhận)`, at: now },
    });
    await logAuthEvent(db, { userId, email: session.email, storeId: session.store_id, eventType: "EMAIL_CHANGE_REQUESTED", ip, ua, meta: { newEmail } });
    const outboxHeaders = await buildMergedOutboxScopeHeaders(request, env, [session.email, newEmail]);
    return jsonResponse(200, {
      ok: true,
      pendingEmail: newEmail,
      expiresAt,
      message: `Đã gửi liên kết xác minh (30 phút, 1 lần) tới ${newEmail} và thông báo cảnh báo tới email hiện tại.`,
    }, outboxHeaders);
  }

  if (path === "/api/account/mfa/setup") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    if (dbUser?.mfa_enabled && dbUser?.mfa_secret) {
      return errorResponse(409, "MFA_ALREADY_ENABLED", "TOTP MFA đang hoạt động. Vui lòng tắt MFA hiện tại (bằng mật khẩu và mã 6 số) trước khi tạo khóa mới.");
    }
    const secret = generateTotpSecret();
    const { plain: recoveryCodes, hashes } = await generateRecoveryCodes(6);
    const now = new Date().toISOString();
    await db.prepare(
      "UPDATE users SET mfa_secret = ?, mfa_recovery_hashes = ?, updated_at = ? WHERE id = ?"
    ).bind(secret, JSON.stringify(hashes), now, userId).run();
    const issuer = "BestSell";
    const otpauthUri = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(session.email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
    await logAuthEvent(db, { userId, email: session.email, storeId: session.store_id, eventType: "MFA_SETUP_INITIATED", ip, ua });
    return jsonResponse(200, {
      ok: true,
      secret,
      otpauthUri,
      recoveryCodes,
      message: "Hãy nhập mã khóa vào Google Authenticator / Apple Passwords rồi xác nhận mã 6 số để kích hoạt MFA.",
    });
  }

  if (path === "/api/account/mfa/verify-enable") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const freshUser = await db.prepare("SELECT mfa_secret, alias FROM users WHERE id = ?").bind(userId).first();
    if (!freshUser?.mfa_secret) {
      return errorResponse(400, "MFA_NOT_INITIALIZED", "Vui lòng khởi tạo khóa MFA trước khi xác minh.");
    }
    const okTotp = await verifyTotpCode(freshUser.mfa_secret, body.code, 1);
    if (!okTotp) {
      await logAuthEvent(db, { userId, email: session.email, storeId: session.store_id, eventType: "MFA_VERIFY_ENABLE_FAILED", ip, ua });
      return errorResponse(400, "INVALID_TOTP_CODE", "Mã xác thực 6 số không đúng hoặc đã hết hạn 30 giây.");
    }
    const now = new Date().toISOString();
    await db.prepare("UPDATE users SET mfa_enabled = 1, updated_at = ? WHERE id = ?").bind(now, userId).run();
    await sendTransactionalEmail(db, env, {
      templateKey: "security_changed",
      toEmail: session.email,
      context: { alias: freshUser.alias || session.name, changeLabel: "Đã kích hoạt xác thực 2 lớp TOTP MFA", at: now },
    });
    await logAuthEvent(db, { userId, email: session.email, storeId: session.store_id, eventType: "MFA_TOTP_ENABLED", ip, ua });
    return jsonResponse(200, { ok: true, mfaEnabled: true, message: "Đã kích hoạt xác thực 2 lớp (TOTP MFA) thành công!" });
  }

  if (path === "/api/account/mfa/disable") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const currentOk = await verifyUserCurrentPassword(env, dbUser, session.email, body.currentPassword);
    if (!currentOk) {
      return errorResponse(401, "INVALID_CURRENT_PASSWORD", "Mật khẩu hiện tại không đúng.");
    }
    const freshUser = await db.prepare("SELECT mfa_secret, mfa_recovery_hashes, alias FROM users WHERE id = ?").bind(userId).first();
    if (freshUser?.mfa_secret) {
      let codeOk = await verifyTotpCode(freshUser.mfa_secret, body.code, 1);
      if (!codeOk) codeOk = await verifyOrConsumeRecoveryCode(db, userId, freshUser.mfa_recovery_hashes, body.code);
      if (!codeOk) return errorResponse(400, "INVALID_MFA_CODE", "Vui lòng nhập đúng mã 6 số Authenticator hoặc mã dự phòng để tắt MFA.");
    }
    const now = new Date().toISOString();
    await db.prepare("UPDATE users SET mfa_enabled = 0, mfa_secret = NULL, mfa_recovery_hashes = NULL, updated_at = ? WHERE id = ?").bind(now, userId).run();
    await revokeAllUserSessions(db, userId, session.token);
    await sendTransactionalEmail(db, env, {
      templateKey: "security_changed",
      toEmail: session.email,
      context: { alias: freshUser?.alias || session.name, changeLabel: "Đã tắt xác thực 2 lớp TOTP MFA", at: now },
    });
    await logAuthEvent(db, { userId, email: session.email, storeId: session.store_id, eventType: "MFA_TOTP_DISABLED", ip, ua });
    return jsonResponse(200, { ok: true, mfaEnabled: false, message: "Đã tắt xác thực 2 lớp TOTP MFA." });
  }

  if (path === "/api/account/security") {
    if (method !== "PATCH") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const mfaEnabled = body.mfaEnabled ? 1 : 0;
    if (!mfaEnabled && dbUser?.mfa_secret && dbUser?.mfa_enabled) {
      return errorResponse(403, "MFA_DISABLE_REQUIRES_VERIFICATION", "Tài khoản đang bật TOTP MFA. Vui lòng tắt qua bước xác nhận mật khẩu và mã 6 số.");
    }
    const now = new Date().toISOString();
    if (dbUser) {
      await db.prepare("UPDATE users SET mfa_enabled = ?, updated_at = ? WHERE id = ?").bind(mfaEnabled, now, userId).run();
    }
    await logAuthEvent(db, { userId, email: session.email, storeId: session.store_id, eventType: "MFA_TOGGLED", ip, ua, meta: { mfaEnabled: Boolean(mfaEnabled) } });
    return jsonResponse(200, {
      ok: true,
      mfaEnabled: Boolean(mfaEnabled),
      message: mfaEnabled ? "Đã bật cờ bảo mật MFA theo lộ trình quản trị." : "Đã tắt cờ bảo mật MFA.",
    });
  }

  if (path === "/api/account/sessions") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const { results } = await db.prepare(
      "SELECT s.token, s.store_id AS storeId, s.store_name AS storeName, s.role, s.created_at AS createdAt, s.expires_at AS expiresAt, " +
      "m.session_id AS sessionId, m.user_agent AS userAgent, m.ip_address AS ipAddress, m.last_seen_at AS lastSeenAt " +
      "FROM staging_sessions s LEFT JOIN auth_session_meta m ON m.token = s.token " +
      "WHERE s.user_id = ? ORDER BY s.created_at DESC LIMIT 30"
    ).bind(userId).all();
    return jsonResponse(200, {
      ok: true,
      sessions: results.map(r => ({
        sessionId: r.sessionId || "legacy-session",
        isCurrent: r.token === session.token,
        storeId: r.storeId,
        storeName: r.storeName,
        role: r.role,
        userAgent: r.userAgent || "Trình duyệt web",
        ipAddress: r.ipAddress || "127.0.0.1",
        createdAt: r.createdAt,
        expiresAt: r.expiresAt,
      })),
    });
  }

  if (path === "/api/account/sessions/revoke-others") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    await revokeAllUserSessions(db, userId, session.token);
    await logAuthEvent(db, { userId, email: session.email, storeId: session.store_id, eventType: "SESSIONS_REVOKED_OTHERS", ip, ua });
    return jsonResponse(200, { ok: true, message: "Đã đăng xuất toàn bộ phiên trên các thiết bị khác." });
  }

  const sessDel = /^\/api\/account\/sessions\/([a-f0-9-]{8,64})$/i.exec(path);
  if (sessDel && method === "DELETE") {
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const metaRow = await db.prepare("SELECT token FROM auth_session_meta WHERE session_id = ? AND user_id = ?").bind(sessDel[1], userId).first();
    if (!metaRow) return errorResponse(404, "SESSION_NOT_FOUND", "Không tìm thấy phiên đăng nhập cần thu hồi.");
    await db.prepare("DELETE FROM staging_sessions WHERE token = ? AND user_id = ?").bind(metaRow.token, userId).run();
    await db.prepare("DELETE FROM auth_session_meta WHERE token = ? AND user_id = ?").bind(metaRow.token, userId).run();
    await logAuthEvent(db, { userId, email: session.email, storeId: session.store_id, eventType: "SESSION_REVOKED", ip, ua, meta: { sessionId: sessDel[1] } });
    return jsonResponse(200, { ok: true, revokedSessionId: sessDel[1] });
  }

  if (path === "/api/account/audit-logs") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const { results } = await db.prepare(
      "SELECT id, event_type AS eventType, email, store_id AS storeId, ip_address AS ipAddress, user_agent AS userAgent, meta_json AS metaJson, created_at AS createdAt " +
      "FROM auth_audit_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 40"
    ).bind(userId).all();
    return jsonResponse(200, { ok: true, logs: results });
  }

  if (path === "/api/account/invites") {
    const memErr = requireActiveStoreMembership(session);
    if (memErr) return memErr;
    if (!isManagerRole(session.role) && session.role !== "platform_admin") {
      return errorResponse(403, "FORBIDDEN_ROLE", "Chỉ Chủ shop, Quản lý hoặc Platform Admin được mời nhân viên.");
    }
    if (method === "GET") {
      const { results } = await db.prepare(
        "SELECT id, email, payload_json AS payloadJson, expires_at AS expiresAt, used_at AS usedAt, created_at AS createdAt " +
        "FROM auth_tokens WHERE purpose = 'staff_invite' AND json_extract(payload_json, '$.storeId') = ? ORDER BY created_at DESC LIMIT 30"
      ).bind(session.store_id).all();
      return jsonResponse(200, {
        ok: true,
        invites: results.map(r => {
          let p = {};
          try { p = JSON.parse(r.payloadJson || "{}"); } catch {}
          return {
            id: r.id,
            email: r.email,
            role: p.role || "sales_agent",
            fullName: p.fullName || "",
            phone: p.phone || "",
            notes: p.notes || "",
            storeId: p.storeId,
            storeName: p.storeName,
            usedAt: r.usedAt,
            expiresAt: r.expiresAt,
            createdAt: r.createdAt
          };
        }),
      });
    }
    if (method === "POST") {
      const csrfErr = requireSameOrigin(request, url);
      if (csrfErr) return csrfErr;
      const { body, error } = await readJsonBody(request);
      if (error) return error;
      const inviteEmail = normalizeLoginEmail(body.email);
      if (!inviteEmail) return errorResponse(400, "INVALID_EMAIL", "Vui lòng nhập email nhân viên hợp lệ.");
      const role = typeof body.role === "string" ? body.role.trim() : "sales_agent";
      if (!AUTH_ALLOWED_ROLES.has(role) || (role === "platform_admin" && session.role !== "platform_admin")) {
        return errorResponse(400, "INVALID_ROLE", "Vai trò nhân viên không hợp lệ.");
      }
      const fullName = trimMax(body.fullName || body.alias || "", 80);
      const phone = trimMax(body.phone || "", 30);
      const notes = trimMax(body.notes || body.internalNotes || "", 500);

      const { rawToken, expiresAt } = await issueAuthToken(db, {
        purpose: "staff_invite",
        userId: null,
        email: inviteEmail,
        payload: { storeId: session.store_id, storeName: session.store_name, role, fullName, phone, notes, invitedBy: userId },
        ttlMinutes: 72 * 60,
      });
      const inviteUrl = `${url.origin}/auth?tab=invite&token=${rawToken}`;
      await sendTransactionalEmail(db, env, {
        templateKey: "staff_invite",
        toEmail: inviteEmail,
        actionUrl: inviteUrl,
        context: { inviterName: dbUser?.alias || session.name, storeId: session.store_id, storeName: session.store_name, role },
      });
      await logAuthEvent(db, { userId, email: session.email, storeId: session.store_id, eventType: "STAFF_INVITED", ip, ua, meta: { inviteEmail, role, fullName } });
      const outboxHeaders = await buildMergedOutboxScopeHeaders(request, env, [inviteEmail]);
      return jsonResponse(201, {
        ok: true,
        inviteEmail,
        role,
        fullName,
        phone,
        notes,
        storeId: session.store_id,
        expiresAt,
        message: `Đã gửi email mời ${fullName ? fullName + ' (' + inviteEmail + ')' : inviteEmail} tham gia ${session.store_name} (${role}).`,
      }, outboxHeaders);
    }
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  }

  const inviteRevokeRoute = /^\/api\/account\/invites\/([^/]+)$/.exec(path);
  if (inviteRevokeRoute) {
    const memErr = requireActiveStoreMembership(session);
    if (memErr) return memErr;
    if (!isManagerRole(session.role) && session.role !== "platform_admin") {
      return errorResponse(403, "FORBIDDEN_ROLE", "Chỉ Chủ shop, Quản lý hoặc Platform Admin được hủy lời mời.");
    }
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const inviteId = decodeURIComponent(inviteRevokeRoute[1]).trim();
    if (method === "DELETE") {
      await db.prepare("DELETE FROM auth_tokens WHERE id = ? AND purpose = 'staff_invite' AND json_extract(payload_json, '$.storeId') = ?").bind(inviteId, session.store_id).run();
      await logAuthEvent(db, { userId, email: session.email, storeId: session.store_id, eventType: "STAFF_INVITE_REVOKED", ip, ua, meta: { inviteId } });
      return jsonResponse(200, { ok: true, message: "Đã thu hồi lời mời nhân viên." });
    }
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  }

  if (path === "/api/account/entitlements") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const memErr = requireActiveStoreMembership(session);
    if (memErr) return memErr;
    const entitlements = await getTenantEntitlements(db, session.store_id);
    const cntRow = await db.prepare("SELECT COUNT(*) AS cnt FROM re_projects WHERE store_id = ?").bind(session.store_id).first().catch(() => ({ cnt: 0 }));
    return jsonResponse(200, {
      ok: true,
      storeId: session.store_id,
      storeName: session.store_name,
      projectsUsed: Number(cntRow?.cnt || 0),
      entitlements,
    });
  }

  if (path === "/api/account/site-status") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const membershipError = requireActiveStoreMembership(session);
    if (membershipError) return membershipError;
    const store = session.store_id;
    const seeds = store === "shophongto" ? DEFAULT_HONGTO_PRODUCTS : store === "thao-rita" ? DEFAULT_SDVICO_PRODUCTS : [];
    const state = await db.prepare(`
      SELECT EXISTS(SELECT 1 FROM tenant_products WHERE store_id=?1
        AND (updated_at <> created_at OR id NOT IN (SELECT value FROM json_each(?2)))) AS customProducts,
        EXISTS(SELECT 1 FROM staging_studio_pages WHERE store_id=?1) AS studioContent,
        EXISTS(SELECT 1 FROM re_projects WHERE store_id=?1) AS projects,
        (SELECT page_key FROM staging_studio_pages WHERE store_id=?1 AND revision_kind='published' ORDER BY (page_key='home') DESC, page_key LIMIT 1) AS livePage,
        (SELECT slug FROM re_projects WHERE store_id=?1 AND published_json IS NOT NULL ORDER BY published_at DESC, slug LIMIT 1) AS liveProject,
        EXISTS(SELECT 1 FROM tenant_products WHERE store_id=?1 AND status='active') AS liveShop
    `).bind(store, JSON.stringify(seeds.map(product => product.id))).first();
    let subdomain = null;
    let customDomain = null;
    if (state.liveProject && !state.liveShop && !state.livePage) {
      const domains = await db.prepare(`
        SELECT d.domain, d.verification_token='bestsell-managed-subdomain' AS managed
        FROM site_domains d JOIN re_projects p ON p.site_id=d.site_id AND p.store_id=d.tenant_id
        WHERE p.store_id=? AND p.slug=? AND d.dns_status='verified' AND d.ssl_status='active'
        ORDER BY d.is_primary DESC, d.verified_at DESC, d.domain
      `).bind(store, state.liveProject).all();
      subdomain = domains.results.find(row => row.managed)?.domain || null;
      customDomain = domains.results.find(row => !row.managed)?.domain || null;
    }
    const publicDomain = customDomain || subdomain;
    return jsonResponse(200, {
      storeId: store, subdomain, customDomain,
      hasData: Boolean(state.customProducts || state.studioContent || state.projects),
      isLive: Boolean(state.livePage || state.liveProject || state.liveShop),
      publicUrl: state.liveShop ? "/saas-ui/shop.html?shop=" + encodeURIComponent(store)
        : state.livePage ? "/sites/" + encodeURIComponent(store) + "/" + encodeURIComponent(state.livePage)
        : publicDomain ? "https://" + publicDomain + "/" : state.liveProject ? "/" + encodeURIComponent(state.liveProject) : null,
    });
  }

  if (path === "/api/account/store-members") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const memErr = requireActiveStoreMembership(session);
    if (memErr) return memErr;
    const canManage = isManagerRole(session.role) || session.role === "platform_admin";
    const isOwner = session.role === "tenant_owner" || session.role === "platform_admin";
    let results = [];
    try {
      const q = await db.prepare(
        "SELECT m.user_id AS userId, m.role, m.status, m.created_at AS joinedAt, COALESCE(m.notes, '') AS notes, " +
        "u.email, u.alias, u.phone, u.mfa_enabled AS mfaEnabled, (CASE WHEN u.mfa_secret IS NOT NULL THEN 1 ELSE 0 END) AS mfaTotpConfigured " +
        "FROM store_memberships m LEFT JOIN users u ON u.id = m.user_id " +
        "WHERE m.store_id = ? AND m.status = 'active' ORDER BY m.created_at ASC"
      ).bind(session.store_id).all();
      results = q.results || [];
    } catch {
      const q = await db.prepare(
        "SELECT m.user_id AS userId, m.role, m.status, m.created_at AS joinedAt, " +
        "u.email, u.alias, u.phone, u.mfa_enabled AS mfaEnabled, (CASE WHEN u.mfa_secret IS NOT NULL THEN 1 ELSE 0 END) AS mfaTotpConfigured " +
        "FROM store_memberships m LEFT JOIN users u ON u.id = m.user_id " +
        "WHERE m.store_id = ? AND m.status = 'active' ORDER BY m.created_at ASC"
      ).bind(session.store_id).all();
      results = (q.results || []).map(r => ({ ...r, notes: "" }));
    }
    return jsonResponse(200, {
      ok: true,
      storeId: session.store_id,
      storeName: session.store_name,
      canManage,
      isOwner,
      members: results.map(r => ({
        userId: r.userId,
        email: r.email || "",
        alias: r.alias || "",
        phone: r.phone || "",
        role: r.role,
        status: r.status,
        notes: canManage ? (r.notes || "") : "", // RBAC: only owner/manager can view internal notes
        mfaEnabled: Boolean(r.mfaEnabled && r.mfaTotpConfigured),
        joinedAt: r.joinedAt,
        isSelf: r.userId === userId,
      })),
    });
  }

  const storeMemberRoute = /^\/api\/account\/store-members\/([^/]+)$/.exec(path);
  if (storeMemberRoute) {
    const memErr = requireActiveStoreMembership(session);
    if (memErr) return memErr;
    if (!isManagerRole(session.role) && session.role !== "platform_admin") {
      return errorResponse(403, "FORBIDDEN_ROLE", "Chỉ Chủ cửa hàng hoặc Quản lý mới có quyền điều chỉnh nhân sự.");
    }
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const targetUserId = decodeURIComponent(storeMemberRoute[1]).trim();
    if (targetUserId === userId) {
      return errorResponse(400, "CANNOT_MODIFY_SELF", "Không thể tự thay đổi vai trò hoặc tự gỡ chính mình khỏi cửa hàng.");
    }
    let existingMem = null;
    try {
      existingMem = await db.prepare(
        "SELECT m.id, m.user_id, m.role, COALESCE(m.notes, '') AS notes, u.email, u.alias FROM store_memberships m LEFT JOIN users u ON u.id = m.user_id " +
        "WHERE m.store_id = ? AND m.user_id = ? AND m.status = 'active' LIMIT 1"
      ).bind(session.store_id, targetUserId).first();
    } catch {
      existingMem = await db.prepare(
        "SELECT m.id, m.user_id, m.role, '' AS notes, u.email, u.alias FROM store_memberships m LEFT JOIN users u ON u.id = m.user_id " +
        "WHERE m.store_id = ? AND m.user_id = ? AND m.status = 'active' LIMIT 1"
      ).bind(session.store_id, targetUserId).first();
    }
    if (!existingMem) {
      return errorResponse(404, "MEMBER_NOT_FOUND", "Không tìm thấy thành viên này trong cửa hàng hiện tại.");
    }
    if (existingMem.role === "tenant_owner") {
      return errorResponse(403, "CANNOT_MODIFY_OWNER", "Không thể hạ quyền hoặc gỡ Chủ sở hữu cửa hàng (tenant_owner).");
    }

    if (method === "PATCH") {
      const { body, error } = await readJsonBody(request);
      if (error) return error;
      const nextRole = typeof body.role === "string" ? body.role.trim() : "";
      const editableRoles = new Set(["sales_agent", "content_editor", "store_manager"]);
      if (nextRole) {
        if (!editableRoles.has(nextRole)) {
          return errorResponse(400, "INVALID_ROLE", "Vai trò hợp lệ gồm: sales_agent, content_editor, store_manager.");
        }
        if (nextRole === "store_manager" && session.role !== "tenant_owner" && session.role !== "platform_admin") {
          return errorResponse(403, "OWNER_REQUIRED_FOR_MANAGER", "Chỉ Chủ cửa hàng mới được bổ nhiệm Quản lý cửa hàng (store_manager).");
        }
        await db.prepare(
          "UPDATE store_memberships SET role = ? WHERE store_id = ? AND user_id = ?"
        ).bind(nextRole, session.store_id, targetUserId).run();
        await db.prepare(
          "UPDATE staging_sessions SET role = ? WHERE store_id = ? AND user_id = ?"
        ).bind(nextRole, session.store_id, targetUserId).run();
      }

      let updatedNotes = existingMem.notes || "";
      if (Object.hasOwn(body, "notes")) {
        updatedNotes = trimMax(body.notes, 500);
        try {
          await db.prepare(
            "UPDATE store_memberships SET notes = ? WHERE store_id = ? AND user_id = ?"
          ).bind(updatedNotes, session.store_id, targetUserId).run();
        } catch {}
      }

      await logAuthEvent(db, {
        userId,
        email: session.email,
        storeId: session.store_id,
        eventType: "STORE_MEMBER_ROLE_UPDATED",
        ip,
        ua,
        meta: { targetUserId, targetEmail: existingMem.email, previousRole: existingMem.role, nextRole: nextRole || existingMem.role, notesUpdated: Object.hasOwn(body, "notes") },
      });
      return jsonResponse(200, {
        ok: true,
        userId: targetUserId,
        role: nextRole || existingMem.role,
        notes: updatedNotes,
        message: `Đã cập nhật thông tin nhân viên ${existingMem.email || targetUserId}.`,
      });
    }

    if (method === "DELETE") {
      await db.prepare(
        "DELETE FROM store_memberships WHERE store_id = ? AND user_id = ?"
      ).bind(session.store_id, targetUserId).run();
      try {
        await db.prepare(
          "DELETE FROM auth_session_meta WHERE token IN (SELECT token FROM staging_sessions WHERE store_id = ? AND user_id = ?)"
        ).bind(session.store_id, targetUserId).run();
      } catch {}
      await db.prepare(
        "DELETE FROM staging_sessions WHERE store_id = ? AND user_id = ?"
      ).bind(session.store_id, targetUserId).run();
      if (existingMem.email) {
        await sendTransactionalEmail(db, env, {
          templateKey: "security_changed",
          toEmail: existingMem.email,
          context: {
            alias: existingMem.alias || existingMem.email,
            changeLabel: `Quyền truy cập cửa hàng ${session.store_name} đã được gỡ bỏ`,
            at: new Date().toISOString(),
          },
        });
      }
      await logAuthEvent(db, {
        userId,
        email: session.email,
        storeId: session.store_id,
        eventType: "STORE_MEMBER_REMOVED",
        ip,
        ua,
        meta: { targetUserId, targetEmail: existingMem.email, previousRole: existingMem.role },
      });
      return jsonResponse(200, {
        ok: true,
        removed: true,
        userId: targetUserId,
        message: `Đã gỡ ${existingMem.email || targetUserId} khỏi ${session.store_name} và thu hồi phiên thuộc cửa hàng này.`,
      });
    }

    return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  }

  return errorResponse(404, "NOT_FOUND", "Endpoint tài khoản không tồn tại.");
}

const BANK_CONFIG_DEFAULT = {
  bankName: "MB",
  bankBin: "970422",
  accountNumber: "0819005040",
  accountHolder: "LE KIM PHUONG",
};

function generateVietQrUrl({ amountVnd, transferCode, bank = BANK_CONFIG_DEFAULT }) {
  const encHolder = encodeURIComponent(bank.accountHolder);
  const encCode = encodeURIComponent(transferCode);
  return `https://img.vietqr.io/image/${bank.bankName}-${bank.accountNumber}-compact2.png?amount=${amountVnd}&addInfo=${encCode}&accountName=${encHolder}`;
}

class BillingUnavailableError extends Error {
  constructor(operation, cause, tenantId = null) {
    super("BILLING_UNAVAILABLE");
    this.name = "BillingUnavailableError";
    this.operation = operation;
    this.tenantId = tenantId;
    this.cause = cause;
    this.logged = false;
  }
}

function billingUnavailableResponse(err, operation, tenantId = null) {
  if (!(err instanceof BillingUnavailableError) || !err.logged) {
    const op = (err instanceof BillingUnavailableError && err.operation) ? err.operation : operation;
    const tid = tenantId || (err instanceof BillingUnavailableError ? err.tenantId : null);
    const cause = (err instanceof BillingUnavailableError && err.cause !== undefined) ? err.cause : err;
    console.error(`[billing] ${op} failed` + (tid ? ` (tenant=${tid})` : ""), cause);
    if (err instanceof BillingUnavailableError) err.logged = true;
  }
  return errorResponse(503, "BILLING_UNAVAILABLE", "Hệ thống thanh toán tạm thời chưa sẵn sàng. Vui lòng thử lại sau.");
}

async function ensureBillingInvoicesTable(db, tenantId = null) {
  if (!db) return;
  try {
    await db.prepare(
      "CREATE TABLE IF NOT EXISTS billing_invoices (" +
      "id TEXT PRIMARY KEY, " +
      "tenant_id TEXT NOT NULL, " +
      "user_id TEXT, " +
      "user_email TEXT NOT NULL, " +
      "shop_name TEXT, " +
      "invoice_type TEXT NOT NULL DEFAULT 'topup' CHECK (invoice_type IN ('topup', 'plan_renewal', 'plan_upgrade', 'manual_adjustment')), " +
      "plan_tier TEXT, " +
      "credits_grant INTEGER NOT NULL DEFAULT 0, " +
      "wallet_target TEXT NOT NULL DEFAULT 'topup' CHECK (wallet_target IN ('plan', 'topup', 'both')), " +
      "duration_months INTEGER NOT NULL DEFAULT 0, " +
      "amount_vnd INTEGER NOT NULL, " +
      "transfer_code TEXT NOT NULL UNIQUE, " +
      "bank_name TEXT NOT NULL DEFAULT 'MB', " +
      "bank_account TEXT NOT NULL DEFAULT '0819005040', " +
      "account_holder TEXT NOT NULL DEFAULT 'LE KIM PHUONG', " +
      "qr_url TEXT NOT NULL, " +
      "status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'customer_reported', 'approved', 'rejected', 'manual_review')), " +
      "customer_reported_at TEXT, " +
      "customer_note TEXT, " +
      "approved_by TEXT, " +
      "approved_at TEXT, " +
      "bank_ref_code TEXT, " +
      "actual_amount_vnd INTEGER, " +
      "admin_note TEXT, " +
      "created_at TEXT NOT NULL, " +
      "updated_at TEXT NOT NULL" +
      ")"
    ).run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_billing_invoices_status ON billing_invoices (status, created_at DESC)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_billing_invoices_transfer_code ON billing_invoices (transfer_code)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_billing_invoices_tenant ON billing_invoices (tenant_id, created_at DESC)").run();
    await db.prepare(
      "CREATE TABLE IF NOT EXISTS tenant_credit_balances (" +
      "tenant_id TEXT PRIMARY KEY, " +
      "plan_credits_remaining INTEGER NOT NULL DEFAULT 500, " +
      "plan_credits_allowance INTEGER NOT NULL DEFAULT 500, " +
      "plan_reset_date TEXT, " +
      "topup_credits_remaining INTEGER NOT NULL DEFAULT 0, " +
      "updated_at TEXT NOT NULL" +
      ")"
    ).run();
  } catch (err) {
    console.error("[billing_invoices] Table auto-migration error" + (tenantId ? ` (tenant=${tenantId})` : "") + ":", err);
    const wrapped = new BillingUnavailableError("ensureBillingInvoicesTable", err, tenantId);
    wrapped.logged = true;
    throw wrapped;
  }
}

async function getTenantCreditBalances(db, tenantId) {
  if (!db || !tenantId) return { planCreditsRemaining: 0, planCreditsAllowance: 0, topupCreditsRemaining: 0, planResetDate: null };
  await ensureBillingInvoicesTable(db, tenantId);
  const entitlements = await getTenantEntitlements(db, tenantId);
  if (PLAN_CATALOG[entitlements.planTier]?.monthlyCredits) {
    const history = await db.prepare("SELECT tenant_id,approved_at,duration_months,plan_tier FROM billing_invoices " +
      "WHERE tenant_id=? AND status='approved' AND amount_vnd>0 AND plan_tier IS NOT NULL ORDER BY approved_at,id")
      .bind(tenantId).all();
    const paid = history.results || [];
    const now = new Date();
    if (paid.at(-1)?.duration_months === 12 && paidTermStatus(paid, tenantId, entitlements.planTier, now.getTime()).status === "active") {
      await db.batch(monthlyGrantStatements(db, tenantId, entitlements.planTier, now.toISOString()));
    }
  }
  const row = await db.prepare("SELECT * FROM tenant_credit_balances WHERE tenant_id = ? LIMIT 1").bind(tenantId).first();
  if (!row) {
    return { planCreditsRemaining: 0, planCreditsAllowance: 0, topupCreditsRemaining: 0, planResetDate: null };
  }
  return {
    planCreditsRemaining: Number(row.plan_credits_remaining || 0),
    planCreditsAllowance: Number(row.plan_credits_allowance ?? 0),
    topupCreditsRemaining: Number(row.topup_credits_remaining || 0),
    planResetDate: row.plan_reset_date || null,
  };
}

async function grantTenantCredits(db, tenantId, creditsGrant, walletTarget = "topup") {
  if (!db || !tenantId || !creditsGrant) return;
  await ensureBillingInvoicesTable(db, tenantId);
  const now = new Date().toISOString();
  if (walletTarget === "plan") {
    await db.prepare(
      "INSERT INTO tenant_credit_balances (tenant_id, plan_credits_remaining, plan_credits_allowance, topup_credits_remaining, updated_at) " +
      "VALUES (?, ?, ?, 0, ?) " +
      "ON CONFLICT (tenant_id) DO UPDATE SET plan_credits_remaining = plan_credits_remaining + excluded.plan_credits_remaining, " +
      "plan_credits_allowance = plan_credits_allowance + excluded.plan_credits_allowance, updated_at = excluded.updated_at"
    ).bind(tenantId, creditsGrant, creditsGrant, now).run();
  } else {
    await db.prepare(
      "INSERT INTO tenant_credit_balances (tenant_id, plan_credits_remaining, plan_credits_allowance, topup_credits_remaining, updated_at) " +
      "VALUES (?, 0, 0, ?, ?) " +
      "ON CONFLICT (tenant_id) DO UPDATE SET topup_credits_remaining = topup_credits_remaining + excluded.topup_credits_remaining, updated_at = excluded.updated_at"
    ).bind(tenantId, creditsGrant, now).run();
  }
}

async function loadSubscriptionTerms(db, tenantIds) {
  const ids = [...new Set(tenantIds)];
  if (!ids.length) return new Map();
  const query = "SELECT tenant_id, approved_at, duration_months, plan_tier FROM billing_invoices WHERE plan_tier IS NOT NULL AND status='approved' AND tenant_id IN (" + ids.map(() => "?").join(",") + ") ORDER BY approved_at, id";
  const rows = await db.prepare(query).bind(...ids).all();
  return subscriptionTerms(rows.results || []);
}

async function loadBillingTrial(db, tenantId, planTier) {
  const tier = planTier ?? (await getTenantEntitlements(db, tenantId)).planTier;
  const history = await db.prepare(
    "SELECT tenant_id, amount_vnd, approved_at, approved_by, duration_months, plan_tier, transfer_code FROM billing_invoices " +
    "WHERE tenant_id=? AND status='approved' AND duration_months>0 ORDER BY approved_at,id"
  ).bind(tenantId).all();
  const now = Date.now();
  const state = evaluateBillingExpiry(history.results || [], tenantId, tier, now);
  return {
    paidTerm: state.paidTerm,
    eligible: state.eligible, claimed: state.claimed, isCurrent: state.isCurrent,
    receipt: state.end ? {
      code: state.trial.transfer_code, planName: "Gói khởi nghiệp", issuedAt: state.trial.approved_at,
      expiresAt: new Date(state.end).toISOString(), unitPriceVnd: 0, discountPercent: 100, totalVnd: 0,
    } : null,
    expiresAt: state.end ? new Date(state.end).toISOString() : null,
    daysRemaining: state.isCurrent ? Math.max(0, Math.ceil((state.end - now) / 86400000)) : null,
    expired: state.expired,
  };
}

async function handlePlatformAdminRoutes(request, env, url) {
  if (!env?.DB) return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu.");
  const db = env.DB;
  const path = url.pathname;
  const method = request.method.toUpperCase();
  if (method === "POST" && (
    path === "/api/platform/reconciliation/approve" ||
    path === "/api/platform/reconciliation/manual-match" ||
    path === "/api/platform/reconciliation/flag-review"
  )) {
    const originError = requireSameOrigin(request, url);
    if (originError) return originError;
  }
  const ip = requestClientIp(request, env);
  const ua = requestUserAgent(request);

  const session = await getAuthenticatedSession(request, env);
  if (!session) return errorResponse(401, "UNAUTHENTICATED", "Vui lòng đăng nhập tài khoản Quản trị Nền tảng (Platform Admin).");

  let dbUser = null;
  try {
    dbUser = await db.prepare("SELECT id, email, alias, platform_role, status, mfa_enabled, mfa_secret FROM users WHERE id = ? OR LOWER(email) = ? LIMIT 1")
      .bind(session.user_id, String(session.email || "").toLowerCase()).first();
  } catch {
    return errorResponse(503, "AUTH_STATE_UNVERIFIABLE", "Không thể xác minh trạng thái tài khoản Quản trị Nền tảng.");
  }
  const isPlatformAdmin = Boolean(dbUser && dbUser.status === "active" && dbUser.platform_role === "platform_admin");
  if (!isPlatformAdmin) {
    await logAuthEvent(db, { userId: session.user_id, email: session.email, storeId: session.store_id, eventType: "PLATFORM_ACCESS_DENIED", ip, ua, meta: { path } });
    return errorResponse(403, "FORBIDDEN_PLATFORM_ADMIN", "Chỉ tài khoản Quản trị Nền tảng (platform_admin) đang hoạt động mới được phép truy cập khu vực này.");
  }
  const requireAdminMfa = String(env?.REQUIRE_PLATFORM_ADMIN_MFA || "").trim() === "1";
  const adminHasMfa = Boolean(dbUser.mfa_enabled && dbUser.mfa_secret);
  if (requireAdminMfa && !adminHasMfa && path !== "/api/platform/preflight") {
    await logAuthEvent(db, { userId: dbUser.id, email: dbUser.email, storeId: session.store_id, eventType: "PLATFORM_MFA_REQUIRED_DENIED", ip, ua, meta: { path } });
    return errorResponse(403, "ADMIN_MFA_REQUIRED", "Chế độ bảo mật Production yêu cầu tài khoản Platform Admin bật xác thực 2 lớp (TOTP MFA) tại /account trước khi thao tác quản trị.");
  }

  if (path === "/api/platform/reserved-subdomains") {
    if (method === "GET") {
      const { results } = await db.prepare("SELECT label,assigned_tenant_id,updated_at FROM reserved_subdomains ORDER BY label").all();
      return jsonResponse(200, { ok: true, items: results, defaultLabels: [...PREMIUM_SUBDOMAIN_LABELS] });
    }
    if (!["PUT", "DELETE"].includes(method)) return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức không phù hợp.");
    const { body, error } = await readRealEstateBody(request, url);
    if (error) return error;
    const parsed = normalizeBestSellSubdomain(body?.label);
    if (!parsed.ok) return errorResponse(400, parsed.code, parsed.error);
    if (isProtectedLegacyHost(parsed.host)) {
      return errorResponse(409, "RESERVED_SUBDOMAIN", "Không thể tạo, sửa hoặc xóa giữ chỗ cho tên miền phụ ngoại lệ đang được bảo vệ.");
    }
    if (method === "DELETE") {
      await db.prepare("DELETE FROM reserved_subdomains WHERE label=?").bind(parsed.label).run();
      return jsonResponse(200, { ok: true });
    }
    const tenant = String(body.tenantId || "").trim();
    if (tenant && !await db.prepare("SELECT 1 FROM store_memberships WHERE store_id=? AND status='active' LIMIT 1").bind(tenant).first()) {
      return errorResponse(404, "UNKNOWN_TENANT", "Không tìm thấy cửa hàng.");
    }
    const saved = await db.prepare(
      "INSERT INTO reserved_subdomains(label,category,assigned_tenant_id,updated_by,updated_at) " +
      "SELECT ?,'premium',?,?,? WHERE NOT EXISTS (SELECT 1 FROM site_domains WHERE domain=? AND tenant_id<>?) " +
      "ON CONFLICT(label) DO UPDATE SET assigned_tenant_id=excluded.assigned_tenant_id,updated_by=excluded.updated_by,updated_at=excluded.updated_at " +
      "RETURNING label"
    ).bind(parsed.label,tenant || null,dbUser.id,new Date().toISOString(),parsed.host,tenant).first();
    if (!saved) return errorResponse(409,"SUBDOMAIN_IN_USE","Tên đã gắn với cửa hàng khác.");
    return jsonResponse(200, { ok: true, label: saved.label });
  }

  if (path === "/api/platform/overview") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const uStats = await db.prepare(
      "SELECT COUNT(*) AS totalUsers, " +
      "SUM(CASE WHEN email_verified_at IS NOT NULL THEN 1 ELSE 0 END) AS verifiedUsers, " +
      "SUM(CASE WHEN mfa_enabled = 1 AND mfa_secret IS NOT NULL THEN 1 ELSE 0 END) AS mfaUsers, " +
      "SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) AS suspendedUsers " +
      "FROM users"
    ).bind().first();
    const sStats = await db.prepare("SELECT COUNT(DISTINCT store_id) AS totalStores, COUNT(*) AS totalMemberships FROM store_memberships WHERE status = 'active'").bind().first();
    const sessStats = await db.prepare("SELECT COUNT(*) AS activeSessions FROM staging_sessions WHERE expires_at > ?").bind(new Date().toISOString()).first();
    const auditStats = await db.prepare("SELECT COUNT(*) AS totalAuditEvents FROM auth_audit_logs").bind().first();
    const emailStats = await db.prepare("SELECT COUNT(*) AS totalEmails FROM auth_email_outbox").bind().first();
    return jsonResponse(200, {
      ok: true,
      overview: {
        totalUsers: Number(uStats?.totalUsers || 0),
        verifiedUsers: Number(uStats?.verifiedUsers || 0),
        mfaUsers: Number(uStats?.mfaUsers || 0),
        suspendedUsers: Number(uStats?.suspendedUsers || 0),
        totalStores: Number(sStats?.totalStores || 0),
        totalMemberships: Number(sStats?.totalMemberships || 0),
        activeSessions: Number(sessStats?.activeSessions || 0),
        totalAuditEvents: Number(auditStats?.totalAuditEvents || 0),
        totalEmails: Number(emailStats?.totalEmails || 0),
        emailProvider: (env?.BESTSELL_EMAIL_PROVIDER || "local_outbox").trim().toLowerCase(),
        stagingOutboxEnabled: env?.ALLOW_STAGING_EMAIL_OUTBOX !== "0",
      },
      admin: { id: session.user_id, email: session.email, alias: dbUser?.alias || session.name },
    });
  }

  if (path === "/api/platform/users") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const statusFilter = (url.searchParams.get("status") || "").trim().toLowerCase();
    const { results } = await db.prepare(
      "SELECT u.id, u.email, u.alias, u.phone, u.organization_name AS organizationName, u.platform_role AS platformRole, " +
      "u.email_verified_at AS emailVerifiedAt, u.mfa_enabled AS mfaEnabled, (CASE WHEN u.mfa_secret IS NOT NULL THEN 1 ELSE 0 END) AS mfaTotpConfigured, " +
      "u.status, u.last_login_at AS lastLoginAt, u.created_at AS createdAt, " +
      "(SELECT COUNT(*) FROM store_memberships m WHERE m.user_id = u.id AND m.status = 'active') AS storesCount, " +
      "(SELECT COUNT(*) FROM staging_sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS activeSessionsCount " +
      "FROM users u ORDER BY u.created_at DESC LIMIT 200"
    ).bind(new Date().toISOString()).all();
    const filtered = results.filter(u => {
      if (statusFilter && statusFilter !== "all" && u.status !== statusFilter) return false;
      if (q) {
        const hay = `${u.id} ${u.email} ${u.alias || ""} ${u.organizationName || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).map(u => ({
      id: u.id,
      email: u.email,
      alias: u.alias || "",
      phone: u.phone || "",
      organizationName: u.organizationName || "",
      platformRole: u.platformRole,
      emailVerified: Boolean(u.emailVerifiedAt),
      mfaEnabled: Boolean(u.mfaEnabled && u.mfaTotpConfigured),
      status: u.status,
      storesCount: Number(u.storesCount || 0),
      activeSessionsCount: Number(u.activeSessionsCount || 0),
      lastLoginAt: u.lastLoginAt || null,
      createdAt: u.createdAt,
    }));
    return jsonResponse(200, { ok: true, count: filtered.length, users: filtered });
  }

  const userStatusRoute = /^\/api\/platform\/users\/([^/]+)\/status$/.exec(path);
  if (userStatusRoute) {
    if (method !== "PATCH") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const targetUserId = decodeURIComponent(userStatusRoute[1]).trim();
    if (targetUserId === session.user_id) {
      return errorResponse(400, "CANNOT_SUSPEND_SELF", "Không thể tự tạm khóa chính tài khoản Platform Admin đang đăng nhập.");
    }
    const { body, error } = await readJsonBody(request);
    if (error) return error;
    const nextStatus = typeof body.status === "string" ? body.status.trim().toLowerCase() : "";
    if (nextStatus !== "active" && nextStatus !== "suspended") {
      return errorResponse(400, "INVALID_STATUS", "Trạng thái hợp lệ chỉ gồm active hoặc suspended.");
    }
    const now = new Date().toISOString();
    const target = await db.prepare(
      "UPDATE users SET status = ?, updated_at = ? WHERE id = ? RETURNING id, email, alias, status"
    ).bind(nextStatus, now, targetUserId).first();
    if (!target) return errorResponse(404, "USER_NOT_FOUND", "Không tìm thấy tài khoản người dùng.");
    if (nextStatus === "suspended") {
      await revokeAllUserSessions(db, target.id, null);
    }
    await sendTransactionalEmail(db, env, {
      templateKey: "security_changed",
      toEmail: target.email,
      context: {
        alias: target.alias || target.email,
        changeLabel: nextStatus === "suspended" ? "Tài khoản tạm thời bị khóa bởi Quản trị Nền tảng" : "Tài khoản đã được Quản trị Nền tảng mở khóa",
        at: now,
      },
    });
    await logAuthEvent(db, {
      userId: session.user_id,
      email: session.email,
      storeId: "bestsell-platform",
      eventType: "PLATFORM_USER_STATUS_CHANGED",
      ip,
      ua,
      meta: { targetUserId: target.id, targetEmail: target.email, nextStatus },
    });
    return jsonResponse(200, {
      ok: true,
      user: target,
      message: nextStatus === "suspended"
        ? `Đã tạm khóa ${target.email} và thu hồi toàn bộ phiên đăng nhập.`
        : `Đã mở khóa tài khoản ${target.email}.`,
    });
  }

  const userRevokeRoute = /^\/api\/platform\/users\/([^/]+)\/revoke-sessions$/.exec(path);
  if (userRevokeRoute) {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const targetUserId = decodeURIComponent(userRevokeRoute[1]).trim();
    const target = await db.prepare("SELECT id, email FROM users WHERE id = ?").bind(targetUserId).first();
    if (!target) return errorResponse(404, "USER_NOT_FOUND", "Không tìm thấy tài khoản.");
    await revokeAllUserSessions(db, target.id, target.id === session.user_id ? session.token : null);
    await logAuthEvent(db, {
      userId: session.user_id,
      email: session.email,
      storeId: "bestsell-platform",
      eventType: "PLATFORM_FORCE_REVOKE_SESSIONS",
      ip,
      ua,
      meta: { targetUserId: target.id, targetEmail: target.email },
    });
    return jsonResponse(200, { ok: true, message: `Đã thu hồi toàn bộ phiên đăng nhập của ${target.email}.` });
  }

  if (path === "/api/platform/tenants") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const { results } = await db.prepare(
      "SELECT m.store_id AS storeId, MAX(m.store_name) AS storeName, COUNT(DISTINCT m.user_id) AS memberCount, " +
      "GROUP_CONCAT(DISTINCT CASE WHEN m.role = 'tenant_owner' THEN u.email END) AS ownerEmails, " +
      "MIN(m.created_at) AS createdAt " +
      "FROM store_memberships m LEFT JOIN users u ON u.id = m.user_id " +
      "WHERE m.status = 'active' GROUP BY m.store_id ORDER BY memberCount DESC, storeId ASC LIMIT 100"
    ).bind().all();
    const reCounts = new Map();
    try {
      const rp = await db.prepare("SELECT store_id, COUNT(*) AS cnt FROM re_projects GROUP BY store_id").bind().all();
      for (const r of rp.results || []) reCounts.set(r.store_id, Number(r.cnt || 0));
    } catch {}
    const orderCounts = new Map();
    try {
      const oc = await db.prepare("SELECT store_id, COUNT(*) AS cnt FROM staging_orders GROUP BY store_id").bind().all();
      for (const r of oc.results || []) orderCounts.set(r.store_id, Number(r.cnt || 0));
    } catch {}
    if (!results.length) return jsonResponse(200, { ok: true, count: 0, tenants: [] });
    try {
      await ensureBillingInvoicesTable(db);
    } catch (err) {
      if (!(err instanceof BillingUnavailableError)) throw err;
    }
    const ids = results.map(row => row.storeId);
    const history = await db.prepare(
      "SELECT tenant_id,plan_tier,amount_vnd,duration_months,approved_at FROM billing_invoices " +
      "WHERE status='approved' AND duration_months>0 AND tenant_id IN (" + ids.map(() => "?").join(",") + ") ORDER BY approved_at,id"
    ).bind(...ids).all();
    const byStore = new Map();
    for (const invoice of history.results || []) {
      if (!byStore.has(invoice.tenant_id)) byStore.set(invoice.tenant_id, []);
      byStore.get(invoice.tenant_id).push(invoice);
    }
    const tenants = await Promise.all(results.map(async r => {
      const entitlements = await getTenantEntitlements(db, r.storeId);
      const invoices = byStore.get(r.storeId) || [];
      const paid = invoices.filter(row => row.amount_vnd > 0 && row.plan_tier);
      const term = !paid.length && invoices.some(row => row.plan_tier === "basic_1site") && entitlements.planTier === "basic_1site"
        ? { status: "trial" }
        : paidTermStatus(paid, r.storeId, entitlements.planTier, Date.now());
      return {
        storeId: r.storeId,
        storeName: r.storeName || r.storeId,
        memberCount: Number(r.memberCount || 0),
        ownerEmails: r.ownerEmails ? String(r.ownerEmails).split(",").filter(Boolean) : [],
        reProjectsCount: reCounts.get(r.storeId) || 0,
        ordersCount: orderCounts.get(r.storeId) || 0,
        entitlements, term,
        createdAt: r.createdAt,
      };
    }));
    return jsonResponse(200, { ok: true, count: tenants.length, tenants });
  }

  const tenantEntRoute = /^\/api\/platform\/tenants\/([^/]+)\/entitlements$/.exec(path);
  if (tenantEntRoute) {
    if (method !== "PATCH") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const csrfErr = requireSameOrigin(request, url);
    if (csrfErr) return csrfErr;
    const targetStoreId = decodeURIComponent(tenantEntRoute[1]).trim().toLowerCase();
    if (!targetStoreId || targetStoreId.length > 80) return errorResponse(400, "INVALID_STORE_ID", "Mã cửa hàng không hợp lệ.");
    const { body, error } = await readJsonBody(request);
    if (error) return error;
    if (body.planTier && !ENTITLEMENT_PRESETS[body.planTier]) {
      return errorResponse(400, "INVALID_PLAN_TIER", "Gói hợp lệ gồm: basic_1site, starter, pro_agency, enterprise.");
    }
    const updated = await upsertTenantEntitlements(db, targetStoreId, body, session.email);
    await logAuthEvent(db, {
      userId: session.user_id,
      email: session.email,
      storeId: targetStoreId,
      eventType: "PLATFORM_ENTITLEMENTS_UPDATED",
      ip,
      ua,
      meta: { planTier: updated.planTier, maxPremiumProjects: updated.maxPremiumProjects, features: updated.features },
    });
    return jsonResponse(200, {
      ok: true,
      entitlements: updated,
      message: `Đã cập nhật gói ${updated.planLabel} (${updated.maxPremiumProjects} dự án) cho cửa hàng ${targetStoreId}.`,
    });
  }

  if (path === "/api/platform/audit-logs") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const eventFilter = (url.searchParams.get("event") || "").trim().toUpperCase();
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const { results } = await db.prepare(
      "SELECT id, user_id AS userId, email, store_id AS storeId, event_type AS eventType, ip_address AS ipAddress, user_agent AS userAgent, meta_json AS metaJson, created_at AS createdAt " +
      "FROM auth_audit_logs ORDER BY created_at DESC LIMIT 150"
    ).bind().all();
    const logs = results.filter(r => {
      if (eventFilter && eventFilter !== "ALL" && r.eventType !== eventFilter) return false;
      if (q) {
        const hay = `${r.email || ""} ${r.storeId || ""} ${r.eventType} ${r.ipAddress || ""} ${r.metaJson || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).map(r => ({
      id: r.id,
      userId: r.userId,
      email: r.email || "",
      storeId: r.storeId || "",
      eventType: r.eventType,
      ipAddress: r.ipAddress || "",
      metaJson: r.metaJson || "{}",
      createdAt: r.createdAt,
    }));
    return jsonResponse(200, { ok: true, count: logs.length, logs });
  }

  if (path === "/api/platform/email-outbox") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const hideSecrets = env?.ALLOW_STAGING_EMAIL_OUTBOX === "0";
    const { results } = await db.prepare(
      "SELECT id, provider, template_key AS templateKey, to_email AS toEmail, subject, action_url AS actionUrl, status, created_at AS createdAt " +
      "FROM auth_email_outbox ORDER BY created_at DESC LIMIT 80"
    ).bind().all();
    return jsonResponse(200, {
      ok: true,
      provider: (env?.BESTSELL_EMAIL_PROVIDER || "local_outbox").trim().toLowerCase(),
      stagingOutboxEnabled: !hideSecrets,
      emails: results.map(m => ({
        ...m,
        actionUrl: hideSecrets ? null : m.actionUrl,
      })),
    });
  }

  if (path === "/api/platform/preflight") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const checks = [];

    // 1. Database schema & core tables
    const requiredTables = [
      "users", "staging_sessions", "auth_session_meta", "store_memberships", "auth_audit_logs",
      "re_projects", "deals", "tenant_entitlements", "media_assets",
    ];
    let presentTables = [];
    try {
      const { results } = await db.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table'"
      ).bind().all();
      const set = new Set((results || []).map(r => r.name));
      presentTables = requiredTables.filter(t => set.has(t));
    } catch {}
    const dbOk = presentTables.length === requiredTables.length;
    checks.push({
      id: "db_migrations",
      title: "Lược đồ D1 & 13 bản di trú (0000–0012)",
      status: dbOk ? "pass" : "fail",
      detail: dbOk
        ? `Đầy đủ ${presentTables.length}/${requiredTables.length} bảng lõi (Auth V2, Multi-Store, CRM, Entitlements, Media Hub).`
        : `Thiếu bảng lõi (${presentTables.length}/${requiredTables.length}). Hãy chạy toàn bộ migrations/*.sql.`,
      fixHint: dbOk ? null : "Chạy wrangler d1 migrations apply trước khi mở công khai.",
    });

    // 2. Staging email outbox leak guard
    const outboxDisabled = String(env?.ALLOW_STAGING_EMAIL_OUTBOX || "") === "0";
    checks.push({
      id: "staging_outbox_disabled",
      title: "Tắt hộp thư Outbox lộ liên kết staging",
      status: outboxDisabled ? "pass" : "warn",
      detail: outboxDisabled
        ? "ALLOW_STAGING_EMAIL_OUTBOX=0 — Đã khóa hiển thị token/link xác minh trong API & UI."
        : "Đang bật chế độ Staging Outbox (tiện kiểm thử cục bộ, PHẢI tắt trước khi Go-Live tên miền thật).",
      fixHint: outboxDisabled ? null : "Đặt biến môi trường ALLOW_STAGING_EMAIL_OUTBOX=0 trên môi trường Production.",
    });

    // 3. Real transactional email provider (must match sendTransactionalEmail runtime var: BESTSELL_EMAIL_RELAY_URL)
    const emailProv = (env?.BESTSELL_EMAIL_PROVIDER || "local_outbox").trim().toLowerCase();
    const rawRelayUrl = typeof env?.BESTSELL_EMAIL_RELAY_URL === "string" ? env.BESTSELL_EMAIL_RELAY_URL.trim() : "";
    const relayValidation = validateEmailRelayUrl(rawRelayUrl);
    let emailStatus = "warn";
    let emailDetail = "Đang dùng local_outbox (ghi DB cục bộ). Cần cấu hình BESTSELL_EMAIL_PROVIDER=http_relay và BESTSELL_EMAIL_RELAY_URL (HTTPS) khi lên Production.";
    let emailFixHint = "Cài đặt wrangler secret put BESTSELL_EMAIL_RELAY_URL và đặt BESTSELL_EMAIL_PROVIDER=http_relay.";
    if (emailProv === "http_relay") {
      if (relayValidation.ok) {
        emailStatus = "pass";
        emailDetail = "Cấu hình BESTSELL_EMAIL_PROVIDER=http_relay và BESTSELL_EMAIL_RELAY_URL (HTTPS) hợp lệ về cấu hình (configuration valid; chưa kiểm chứng gửi/nhận email thực tế — delivery not verified).";
        emailFixHint = null;
      } else {
        emailStatus = "fail";
        emailDetail = `BESTSELL_EMAIL_PROVIDER=http_relay nhưng BESTSELL_EMAIL_RELAY_URL không hợp lệ: ${relayValidation.reason}`;
        emailFixHint = "Cấu hình BESTSELL_EMAIL_RELAY_URL bằng địa chỉ HTTPS công khai hợp lệ (không dùng http://, localhost hoặc thông tin đăng nhập nhúng trong URL).";
      }
    } else if (emailProv !== "local_outbox") {
      emailStatus = "fail";
      emailDetail = `BESTSELL_EMAIL_PROVIDER="${emailProv}" chưa được runtime hỗ trợ (sendTransactionalEmail chỉ hỗ trợ local_outbox hoặc http_relay).`;
      emailFixHint = "Đặt BESTSELL_EMAIL_PROVIDER=http_relay cùng BESTSELL_EMAIL_RELAY_URL (HTTPS) hoặc dùng local_outbox ở môi trường local.";
    }
    checks.push({
      id: "email_provider",
      title: "Cổng gửi Email thật (Xác minh & Quên mật khẩu)",
      status: emailStatus,
      configurationValid: emailProv === "http_relay" && relayValidation.ok,
      deliveryVerified: false,
      detail: emailDetail,
      fixHint: emailFixHint,
    });

    // 4. Local mock switches disabled (must match real runtime vars: ALLOW_LOCAL_MOCK_DOMAIN_VERIFY & ALLOW_LOCAL_TRUSTED_HOST_HEADER)
    const mockDomainVerifyOn = String(env?.ALLOW_LOCAL_MOCK_DOMAIN_VERIFY || "").trim() === "1";
    const mockTrustedHostOn = String(env?.ALLOW_LOCAL_TRUSTED_HOST_HEADER || "").trim() === "1";
    const hasLocalHarnessCapability = Boolean(
      getLocalHarnessDomainVerifier(request, env) || getLocalHarnessHostResolver(request, env)
    );
    const mocksClean = !mockDomainVerifyOn && !mockTrustedHostOn;
    const activeMockFlags = [
      mockDomainVerifyOn ? "ALLOW_LOCAL_MOCK_DOMAIN_VERIFY=1" : "",
      mockTrustedHostOn ? "ALLOW_LOCAL_TRUSTED_HOST_HEADER=1" : "",
    ].filter(Boolean);
    const mockStatus = mocksClean ? "pass" : (hasLocalHarnessCapability ? "warn" : "fail");
    checks.push({
      id: "mock_switches_off",
      title: "Tắt công tắc giả lập xác minh tên miền / Host cục bộ",
      status: mockStatus,
      mockSwitchesDisabled: mocksClean,
      detail: mocksClean
        ? "ALLOW_LOCAL_MOCK_DOMAIN_VERIFY và ALLOW_LOCAL_TRUSTED_HOST_HEADER đều đang tắt (fail-closed)."
        : (hasLocalHarnessCapability
          ? `Đang bật công tắc giả lập trong test/local harness cô lập (${activeMockFlags.join(", ")}). PHẢI tắt trước khi triển khai Staging/Production.`
          : `NGUY HIỂM: Công tắc giả lập (${activeMockFlags.join(", ")}) đang bật trong cấu hình môi trường mà không có local harness. Runtime vẫn chặn mock fail-closed, cần xóa ngay khỏi cấu hình.`),
      fixHint: mocksClean ? null : "Xóa hoặc đặt bằng 0 cả hai biến ALLOW_LOCAL_MOCK_DOMAIN_VERIFY và ALLOW_LOCAL_TRUSTED_HOST_HEADER trên Staging/Production.",
    });

    // 5. Real Custom Domain DNS TXT / SSL Verification readiness (explicitly separate from mock switches!)
    const realDomainVerificationSupported = false;
    const customDomainReadyForProduction = mocksClean && realDomainVerificationSupported;
    checks.push({
      id: "custom_domain_verification",
      title: "Xác minh tên miền riêng thật (DNS TXT & SSL Production)",
      status: customDomainReadyForProduction ? "pass" : "warn",
      realDomainVerificationSupported,
      customDomainReadyForProduction,
      detail: "Hệ thống chưa tích hợp dịch vụ xác minh DNS TXT và cấp phát SSL thật (Cloudflare Custom Hostnames / DoH). Endpoint /verify trả 501 khi mock tắt; phạm vi Custom Domain chưa sẵn sàng Go-Live Production.",
      fixHint: "Hoàn tất thiết kế và tích hợp dịch vụ xác minh DNS TXT/SSL thật trước khi Go-Live tính năng Custom Domain.",
    });

    // 5. Platform Super Admin TOTP MFA enabled (canonical columns: mfa_enabled + mfa_secret)
    let adminMfaCount = 0;
    let adminMfaErrorCode = null;
    try {
      const mfaRow = await db.prepare(
        "SELECT COUNT(*) AS cnt FROM users WHERE platform_role = 'platform_admin' AND status = 'active' AND mfa_enabled = 1 AND mfa_secret IS NOT NULL"
      ).bind().first();
      adminMfaCount = Number(mfaRow?.cnt || 0);
    } catch {
      adminMfaErrorCode = "PREFLIGHT_ADMIN_MFA_QUERY_FAILED";
      console.error("[preflight] admin_totp_mfa check failed", { errorCode: adminMfaErrorCode });
    }
    checks.push({
      id: "admin_totp_mfa",
      title: "Bảo mật 2 lớp (TOTP MFA) cho Super Admin",
      status: adminMfaErrorCode ? "fail" : (adminMfaCount > 0 ? "pass" : "warn"),
      ...(adminMfaErrorCode ? { errorCode: adminMfaErrorCode } : {}),
      detail: adminMfaErrorCode
        ? `Không thể kiểm tra trạng thái MFA của Super Admin (mã lỗi: ${adminMfaErrorCode}).`
        : (adminMfaCount > 0
          ? `Có ${adminMfaCount} tài khoản Super Admin đã kích hoạt TOTP 2FA.`
          : "Chưa có tài khoản Super Admin nào bật TOTP 2FA. Nên bật tại trang /account trước khi Go-Live."),
      fixHint: adminMfaErrorCode
        ? "Kiểm tra kết nối D1 và schema bảng users (migration 0010/0011) trước khi Go-Live."
        : (adminMfaCount > 0 ? null : "Mở /account bằng tài khoản Platform Admin và bật Bảo mật 2 lớp (Google Authenticator / iCloud Keychain)."),
    });

    // 6. Public SEO index policy vs Private Admin noindex
    const seoOpen = String(env?.ALLOW_PUBLIC_SEO_INDEX || "").trim() === "1";
    checks.push({
      id: "public_seo_index",
      title: "Chính sách SEO Google Index (Trang Public vs Trang Quản trị)",
      status: seoOpen ? "pass" : "warn",
      detail: seoOpen
        ? "ALLOW_PUBLIC_SEO_INDEX=1 — Cho phép Google index các trang dự án Public (/slug, /bds); luôn giữ noindex, nofollow trên /auth, /account, /platform-admin và /api/*."
        : "Đang chặn toàn bộ Google Index (chế độ Staging an toàn). Khi lên tên miền thật, bật ALLOW_PUBLIC_SEO_INDEX=1 để trang dự án lên top tìm kiếm.",
      fixHint: seoOpen ? null : "Khi trỏ tên miền thật, đặt ALLOW_PUBLIC_SEO_INDEX=1 (các trang /auth, /platform-admin, /api/* vẫn tự động khóa noindex).",
    });

    // 7. Content-Security-Policy (CSP) mode check
    const cspMode = String(env?.CSP_MODE || "off").trim().toLowerCase();
    const cspStatus = cspMode === "enforce" ? "pass" : "warn";
    checks.push({
      id: "csp_header_policy",
      title: "Chính sách Content-Security-Policy (CSP)",
      status: cspStatus,
      detail: cspMode === "enforce"
        ? "CSP_MODE=enforce — Đang bật CSP thực thi phân tách theo nhóm trang (API/GLP/Admin/Public), cấm unsafe-eval."
        : (cspMode === "report-only"
          ? "CSP_MODE=report-only — Đang chạy chế độ giám sát vi phạm CSP (chưa chặn). Cần xác minh 0 violation rồi chuyển sang enforce."
          : "CSP_MODE=off — Chưa bật Content-Security-Policy. Nên bật report-only trên local/staging trước khi bật enforce."),
      fixHint: cspMode === "enforce"
        ? null
        : "Đặt CSP_MODE=report-only để kiểm thử không gián đoạn, sau đó chuyển CSP_MODE=enforce khi sẵn sàng Go-Live.",
    });

    const pass = checks.filter(c => c.status === "pass").length;
    const warn = checks.filter(c => c.status === "warn").length;
    const fail = checks.filter(c => c.status === "fail").length;
    const coreConfigReady = checks
      .filter(c => c.id !== "custom_domain_verification")
      .every(c => c.status === "pass");
    const readyForGoLive = fail === 0 && warn === 0 && customDomainReadyForProduction;
    return jsonResponse(200, {
      ok: true,
      summary: {
        total: checks.length,
        pass,
        warn,
        fail,
        readyForGoLive,
        readiness: {
          mockSwitchesDisabled: mocksClean,
          realDomainVerificationSupported,
          customDomainReadyForProduction,
          coreConfigReady,
          emailConfigurationValid: emailProv === "http_relay" && relayValidation.ok,
          emailDeliveryVerified: false,
          overallDeploymentReady: readyForGoLive,
        },
      },
      checks,
      checkedAt: new Date().toISOString(),
    });
  }

  if (path === "/api/platform/reconciliation/invoices") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    try {
      await ensureBillingInvoicesTable(db);
    } catch (err) {
      if (!(err instanceof BillingUnavailableError)) throw err;
    }
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const statusFilter = (url.searchParams.get("status") || "all").trim().toLowerCase();

    let sql = "SELECT * FROM billing_invoices WHERE 1=1";
    const params = [];
    if (statusFilter && statusFilter !== "all") {
      sql += " AND status = ?";
      params.push(statusFilter);
    }
    if (q) {
      sql += " AND (LOWER(transfer_code) LIKE ? OR LOWER(user_email) LIKE ? OR LOWER(shop_name) LIKE ? OR LOWER(tenant_id) LIKE ?)";
      const term = `%${q}%`;
      params.push(term, term, term, term);
    }
    sql += " ORDER BY created_at DESC LIMIT 100";

    const { results } = await db.prepare(sql).bind(...params).all();

    const terms = await loadSubscriptionTerms(db, (results || []).map(row => row.tenant_id));
    const stats = await db.prepare(
      "SELECT " +
      "SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pendingCount, " +
      "SUM(CASE WHEN status = 'customer_reported' THEN 1 ELSE 0 END) AS reportedCount, " +
      "SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approvedCount, " +
      "SUM(CASE WHEN status = 'manual_review' THEN 1 ELSE 0 END) AS reviewCount, " +
      "SUM(CASE WHEN status = 'approved' THEN actual_amount_vnd ELSE 0 END) AS totalApprovedVnd " +
      "FROM billing_invoices"
    ).bind().first().catch(() => ({}));

    return jsonResponse(200, {
      ok: true,
      invoices: (results || []).map(row => ({ ...row, shopExpiresAt: terms.has(row.tenant_id) ? new Date(terms.get(row.tenant_id)).toISOString() : null })),
      kpis: {
        pendingCount: Number(stats?.pendingCount || 0),
        reportedCount: Number(stats?.reportedCount || 0),
        approvedCount: Number(stats?.approvedCount || 0),
        reviewCount: Number(stats?.reviewCount || 0),
        totalApprovedVnd: Number(stats?.totalApprovedVnd || 0),
      },
      count: (results || []).length,
    });
  }

  if (path === "/api/platform/reconciliation/approve" || path === "/api/platform/reconciliation/manual-match") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    try {
      await ensureBillingInvoicesTable(db);
    } catch (err) {
      if (err instanceof BillingUnavailableError) return billingUnavailableResponse(err, "platformReconciliationWrite");
      throw err;
    }
    const body = await request.json().catch(() => ({}));
    const invoiceId = String(body.invoiceId || "").trim();
    const bankRefCode = String(body.bankRefCode || "").trim();
    const actualAmountVnd = Number(body.actualAmountVnd);
    const adminNote = String(body.note || "").trim();

    let existing;
    if (path.endsWith("/manual-match")) {
      const codes = String(body.transferCode || "").toUpperCase().match(/\bBS[A-Z0-9]{5,16}\b/g) || [];
      if (codes.length !== 1 || !body.tenantId) return errorResponse(400, "AMBIGUOUS_INVOICE", "Chọn shop và nhập nội dung chứa đúng một mã phiếu.");
      existing = await db.prepare("SELECT * FROM billing_invoices WHERE transfer_code=? AND tenant_id=?").bind(codes[0], body.tenantId).first();
    } else {
      existing = await db.prepare("SELECT * FROM billing_invoices WHERE id=?").bind(invoiceId).first();
    }
    if (!existing) {
      return errorResponse(404, "INVOICE_NOT_FOUND", "Không tìm thấy phiếu thanh toán này.");
    }

    const planSettlement = existing.plan_tier ? async ({ invoice: inv, payment }) => {
      return settlePlanSubscription(db, inv, payment, upsertTenantEntitlements);
    } : null;

    const result = await reconcileBillingInvoice(db, existing, { bankRefCode, actualAmountVnd, actor: session.email || dbUser.email, note: adminNote }, planSettlement);
    if (result.status !== 200) return errorResponse(result.status, "RECONCILIATION_FAILED", result.message);
    if (result.alreadyApproved) return jsonResponse(200, { ok: true, ...result, invoice: existing });
    const now = new Date().toISOString();
    const resolvedActualVnd = actualAmountVnd;
    const entitlementDesc = existing.credits_grant > 0
      ? `+${existing.credits_grant.toLocaleString("vi-VN")} AI Credits (${existing.wallet_target === "plan" ? "Ví theo gói" : "Ví Mua Thêm"})`
      : `Gói SaaS: ${(existing.plan_tier || "").toUpperCase()}`;

    await sendTransactionalEmail(db, env, {
      templateKey: "reconciliation_receipt",
      toEmail: existing.user_email,
      actionUrl: "https://bestsell.vn/billing",
      context: {
        alias: existing.shop_name,
        transferCode: existing.transfer_code,
        amountVnd: resolvedActualVnd,
        entitlementDesc,
        bankRefCode: bankRefCode || "MBBank",
        approvedAt: now,
        approvedBy: session.email || dbUser.email,
      },
    }).catch(e => console.error("[reconciliation] email send error:", e));

    await logAuthEvent(db, {
      userId: dbUser.id,
      email: dbUser.email,
      storeId: existing.tenant_id,
      eventType: "BILLING_INVOICE_APPROVED",
      ip,
      ua,
      meta: { invoiceId: existing.id, transferCode: existing.transfer_code, amountVnd: resolvedActualVnd, creditsGrant: existing.credits_grant, planTier: existing.plan_tier },
    });

    const finalInvoice = await db.prepare("SELECT * FROM billing_invoices WHERE id = ? LIMIT 1").bind(existing.id).first();
    return jsonResponse(200, {
      ok: true,
      alreadyApproved: false,
      invoice: finalInvoice,
      message: `Đã xác nhận tiền về (${resolvedActualVnd.toLocaleString("vi-VN")} ₫) và cấp ${entitlementDesc} cho shop ${existing.shop_name || existing.tenant_id} thành công!`,
    });
  }

  if (path === "/api/platform/reconciliation/flag-review") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    try {
      await ensureBillingInvoicesTable(db);
    } catch (err) {
      if (err instanceof BillingUnavailableError) return billingUnavailableResponse(err, "platformReconciliationFlagReview");
      throw err;
    }
    const body = await request.json().catch(() => ({}));
    const invoiceId = String(body.invoiceId || "").trim();
    const reason = String(body.reason || body.note || "").trim();
    if (!invoiceId) return errorResponse(400, "INVALID_INVOICE_ID", "Thiếu mã phiếu.");
    const now = new Date().toISOString();
    await db.prepare(
      "UPDATE billing_invoices SET status = 'manual_review', admin_note = ?, updated_at = ? WHERE id = ? AND status IN ('pending','customer_reported','manual_review')"
    ).bind(reason || "Cần đối chiếu số tiền hoặc nội dung chuyển khoản", now, invoiceId).run();
    return jsonResponse(200, { ok: true, message: "Đã đánh dấu phiếu cần kiểm tra thủ công." });
  }

  return errorResponse(404, "NOT_FOUND", "Endpoint Platform Admin không tồn tại.");
}

async function handleBillingRoutes(request, env, url) {
  if (!env?.DB) return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu.");
  const db = env.DB;
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const isWebhookPath = path === "/api/billing/webhook" || path === "/api/billing/webhook/sepay" || path === "/api/billing/webhook/casso";
  if (!isWebhookPath && method === "POST") {
    const originError = requireSameOrigin(request, url);
    if (originError) return originError;
  }
  try {
    await ensureBillingInvoicesTable(db);
  } catch (err) {
    if (err instanceof BillingUnavailableError) return billingUnavailableResponse(err, "handleBillingRoutes");
    throw err;
  }

  // Bank Webhook for SePay / Casso / MBBank integration (authenticated by API key / secret header)
  if (path === "/api/billing/webhook" || path === "/api/billing/webhook/sepay" || path === "/api/billing/webhook/casso") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");

    const configuredSecret = String(env.BANK_WEBHOOK_API_KEY || env.SEPAY_WEBHOOK_API_KEY || env.CASSO_WEBHOOK_KEY || "").trim();
    if (!configuredSecret) {
      return errorResponse(503, "WEBHOOK_NOT_CONFIGURED", "Cổng webhook ngân hàng chưa được kích hoạt khóa bảo mật.");
    }
    const authHeader = request.headers.get("Authorization") || "";
    const apiKeyHeader = request.headers.get("X-Api-Key") || request.headers.get("secure-token") || "";

    let providedKey = "";
    if (authHeader.startsWith("Apikey ") || authHeader.startsWith("Bearer ")) {
      providedKey = authHeader.split(" ")[1]?.trim() || "";
    } else if (authHeader) {
      providedKey = authHeader.trim();
    } else {
      providedKey = apiKeyHeader.trim();
    }

    if (!providedKey || providedKey !== configuredSecret) {
      return errorResponse(401, "UNAUTHORIZED_WEBHOOK", "Mã xác thực webhook ngân hàng không hợp lệ.");
    }

    const body = await request.json().catch(() => ({}));
    const rawList = Array.isArray(body?.data) ? body.data : [body];
    const results = [];

    for (const item of rawList) {
      if (!item || typeof item !== "object") continue;
      const transferType = String(item.transferType || "in").toLowerCase();
      if (transferType !== "in") continue;

      const content = String(item.content || item.description || "").trim();
      const amount = Number(item.transferAmount ?? item.amount ?? 0);
      const bankRef = String(item.referenceCode || item.code || item.tid || item.id || "").trim();

      const codes = content.toUpperCase().match(/\bBS[A-Z0-9]{5,16}\b/g) || [];
      if (codes.length !== 1 || !amount || amount <= 0 || !bankRef) {
        results.push({ bankRef, code: codes[0] || null, status: "SKIPPED_OR_AMBIGUOUS", content });
        continue;
      }

      const invoice = await db.prepare("SELECT * FROM billing_invoices WHERE transfer_code = ? LIMIT 1").bind(codes[0]).first();
      if (!invoice) {
        results.push({ bankRef, code: codes[0], status: "INVOICE_NOT_FOUND" });
        continue;
      }

      const planSettlement = invoice.plan_tier ? async ({ invoice: inv, payment }) => {
        return settlePlanSubscription(db, inv, payment, upsertTenantEntitlements);
      } : null;

      const reconcileRes = await reconcileBillingInvoice(db, invoice, {
        bankRefCode: bankRef,
        actualAmountVnd: amount,
        actor: "bank_webhook",
        note: content,
      }, planSettlement);

      if (reconcileRes.status === 200 && !reconcileRes.alreadyApproved) {
        const entitlementDesc = invoice.credits_grant > 0
          ? `+${invoice.credits_grant.toLocaleString("vi-VN")} AI Credits (${invoice.wallet_target === "plan" ? "Ví theo gói" : "Ví Mua Thêm"})`
          : `Gói SaaS: ${(invoice.plan_tier || "").toUpperCase()}`;

        await sendTransactionalEmail(db, env, {
          templateKey: "reconciliation_receipt",
          toEmail: invoice.user_email,
          actionUrl: "https://bestsell.vn/billing",
          context: {
            alias: invoice.shop_name || invoice.tenant_id,
            transferCode: invoice.transfer_code,
            amountVnd: amount,
            entitlementDesc,
            bankRefCode: bankRef,
            approvedAt: new Date().toISOString(),
            approvedBy: "Hệ thống Webhook MBBank",
          },
        }).catch(e => console.error("[webhook] email receipt error:", e));

        await logAuthEvent(db, {
          userId: invoice.user_id || "webhook_system",
          email: invoice.user_email,
          storeId: invoice.tenant_id,
          eventType: "BILLING_WEBHOOK_RECONCILED",
          ip: requestClientIp(request, env),
          ua: requestUserAgent(request) || "BankWebhook/1.0",
          meta: { transferCode: invoice.transfer_code, actualAmountVnd: amount, bankRefCode: bankRef },
        }).catch(() => {});
      }

      results.push({
        code: invoice.transfer_code,
        bankRef,
        status: reconcileRes.status,
        alreadyApproved: Boolean(reconcileRes.alreadyApproved),
        message: reconcileRes.message,
      });
    }

    return jsonResponse(200, {
      success: true,
      processed: results.length,
      results,
    });
  }

  const session = await getAuthenticatedSession(request, env);
  if (!session) {
    return errorResponse(401, "UNAUTHENTICATED", "Vui lòng đăng nhập để thao tác gói và thanh toán.");
  }

  const tenantId = session.store_id || "default";

  if (path === "/api/billing/activate-trial") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Hãy dùng POST để kích hoạt.");
    const originError = requireSameOrigin(request, url);
    if (originError) return originError;
    if (!session.store_id || session.role !== "tenant_owner") return errorResponse(403, "FORBIDDEN_ROLE", "Chỉ chủ cửa hàng có thể kích hoạt gói trải nghiệm.");
    const conflict = async () => {
      const state = await loadBillingTrial(db, tenantId);
      return state.claimed
        ? errorResponse(409, "TRIAL_ALREADY_CLAIMED", "Cửa hàng của bạn đã kích hoạt gói trải nghiệm 3 tháng trước đó.")
        : errorResponse(409, "TRIAL_NOT_ELIGIBLE", "Cửa hàng đã có gói dịch vụ, không thể chuyển sang gói trải nghiệm.");
    };
    if (!(await loadBillingTrial(db, tenantId)).eligible) return conflict();
    const now = new Date().toISOString();
    const trialId = "trial:" + tenantId;
    // Recheck eligibility inside the write so concurrent claims and payments are serialized.
    // Basic rights are already supplied by the default preset; do not overwrite a tenant's settings.
    const claimTrial = db.prepare(
      "INSERT INTO billing_invoices (id,tenant_id,user_id,user_email,shop_name,invoice_type,plan_tier,wallet_target,duration_months," +
      "amount_vnd,actual_amount_vnd,transfer_code,qr_url,status,approved_by,approved_at,admin_note,created_at,updated_at) " +
      "SELECT ?,?,?,?,?,'plan_renewal','basic_1site','plan',3,0,0,?,'','approved','system_trial',?,?,?,? " +
      "WHERE NOT EXISTS (SELECT 1 FROM billing_invoices WHERE tenant_id=? AND status='approved' AND duration_months>0 AND (amount_vnd=0 OR plan_tier IS NOT NULL)) " +
      "AND NOT EXISTS (SELECT 1 FROM tenant_entitlements WHERE tenant_id=? AND plan_tier<>'basic_1site') " +
      "ON CONFLICT(id) DO NOTHING"
    ).bind(trialId, tenantId, session.user_id, session.email, session.store_name || tenantId,
      "TRIAL-" + crypto.randomUUID(), now, "Kích hoạt gói khởi nghiệp (0 ₫)", now, now, tenantId, tenantId);
    const trialAllowance = PLAN_CATALOG.basic_1site.trialCredits;
    const [inserted] = await db.batch([
      claimTrial,
      db.prepare("INSERT INTO tenant_credit_balances (tenant_id,plan_credits_remaining,plan_credits_allowance,topup_credits_remaining,updated_at) " +
        "SELECT ?,?,?,0,? WHERE changes()=1 ON CONFLICT(tenant_id) DO UPDATE SET " +
        "plan_credits_remaining=excluded.plan_credits_remaining,plan_credits_allowance=excluded.plan_credits_allowance,updated_at=excluded.updated_at")
        .bind(tenantId, trialAllowance, trialAllowance, now)
    ]);
    if (Number(inserted.meta?.changes ?? inserted.changes) !== 1) return conflict();
    const trial = await loadBillingTrial(db, tenantId);
    const email = await sendTransactionalEmail(db, env, {
      templateKey: "startup_trial_confirmation", toEmail: session.email,
      context: { name: session.name, shopName: session.store_name || tenantId, receipt: trial.receipt },
    });
    return jsonResponse(201, { ok: true, trial, emailStatus: email.deliveryStatus, message: "Đã kích hoạt gói khởi nghiệp." });
  }

  if (path === "/api/billing/overview") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    let credits;
    try {
      credits = await getTenantCreditBalances(db, tenantId);
    } catch (err) {
      return billingUnavailableResponse(err, "getTenantCreditBalances", tenantId);
    }
    const entitlements = await getTenantEntitlements(db, tenantId);
    const trial = await loadBillingTrial(db, tenantId, entitlements.planTier);
    const term = trial.paidTerm;
    const expiry = trial.isCurrent ? trial.expiresAt : term?.expiresAt;
    const usage = await db.prepare(
      "SELECT (SELECT COUNT(*) FROM media_assets WHERE tenant_id=?1) AS images, " +
      "(SELECT COUNT(*) FROM re_projects WHERE store_id=?1) AS projects, " +
      "(SELECT COUNT(DISTINCT user_id) FROM store_memberships WHERE store_id=?1 AND status='active') AS members"
    ).bind(tenantId).first();
    const activeInvoice = await db.prepare(
      "SELECT * FROM billing_invoices WHERE tenant_id = ? AND status IN ('pending', 'customer_reported') ORDER BY created_at DESC LIMIT 1"
    ).bind(tenantId).first().catch(() => null);

    return jsonResponse(200, {
      ok: true,
      tenantId,
      shopName: session.store_name || tenantId,
      trial: { ...trial, canActivate: session.role === "tenant_owner" },
      credits: {
        planRemaining: credits.planCreditsRemaining,
        planAllowance: credits.planCreditsAllowance,
        planResetDate: credits.planResetDate || "Ngày 01 hàng tháng",
        topupRemaining: credits.topupCreditsRemaining,
      },
      subscription: {
        planTier: entitlements.planTier,
        planName: entitlements.planLabel,
        status: trial.isCurrent ? (trial.expired ? "EXPIRED" : "ACTIVE") : term.status.toUpperCase(),
        imagesUsed: Number(usage.images),
        projectsUsed: Number(usage.projects),
        maxProjects: entitlements.maxPremiumProjects,
        membersUsed: Number(usage.members),
        maxMembers: entitlements.maxStaff,
        maxMediaImages: entitlements.maxMediaImages,
        renewsAt: expiry ? new Date(expiry).toISOString() : null,
      },
      activeInvoice: activeInvoice || null,
      bankInfo: BANK_CONFIG_DEFAULT,
    });
  }

  if (path === "/api/billing/invoices/create") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const body = await request.json().catch(() => ({}));
    const offer = billingOffer(body, env.BILLING_TEST_OFFERS === "true");
    if (!offer) return errorResponse(400, "INVALID_OFFER", "Gói thanh toán chưa được hỗ trợ.");
    const { type, creditsGrant, walletTarget, planTier, durationMonths, amountVnd } = offer;

    const now = new Date().toISOString();
    const id = `inv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const randPart = Math.random().toString(36).substring(2, 8).toUpperCase();
    const transferCode = `BS${randPart}`;
    const qrUrl = generateVietQrUrl({ amountVnd, transferCode });

    await db.prepare(
      "INSERT INTO billing_invoices (id, tenant_id, user_id, user_email, shop_name, invoice_type, plan_tier, credits_grant, wallet_target, duration_months, amount_vnd, transfer_code, bank_name, bank_account, account_holder, qr_url, status, created_at, updated_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MB', '0819005040', 'LE KIM PHUONG', ?, 'pending', ?, ?)"
    ).bind(
      id,
      tenantId,
      session.user_id,
      session.email,
      session.store_name || tenantId,
      type,
      planTier,
      creditsGrant,
      walletTarget,
      durationMonths,
      amountVnd,
      transferCode,
      qrUrl,
      now,
      now
    ).run();

    const created = await db.prepare("SELECT * FROM billing_invoices WHERE id = ? LIMIT 1").bind(id).first();
    return jsonResponse(201, {
      ok: true,
      invoice: created,
      message: "Đã tạo phiếu thanh toán VietQR thành công.",
    });
  }

  if (path.startsWith("/api/billing/invoices/") && path.endsWith("/report-paid")) {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const id = path.slice("/api/billing/invoices/".length, -"/report-paid".length);
    const now = new Date().toISOString();
    const res = await db.prepare(
      "UPDATE billing_invoices SET status = 'customer_reported', customer_reported_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND status = 'pending'"
    ).bind(now, now, id, tenantId).run();

    const rawChanges = res?.meta?.changes ?? res?.changes;
    if (typeof rawChanges !== "number" || !Number.isFinite(rawChanges)) {
      return errorResponse(503, "BILLING_UPDATE_UNVERIFIABLE", "Không thể xác minh trạng thái cập nhật phiếu thanh toán.");
    }

    if (rawChanges === 0) {
      const inv = await db.prepare("SELECT * FROM billing_invoices WHERE id = ? AND tenant_id = ? LIMIT 1").bind(id, tenantId).first();
      if (!inv) return errorResponse(404, "NOT_FOUND", "Không tìm thấy phiếu.");
      return jsonResponse(200, { ok: true, invoice: inv, message: "Phiếu đã được tiếp nhận kiểm tra." });
    }

    const updated = await db.prepare("SELECT * FROM billing_invoices WHERE id = ? AND tenant_id = ? LIMIT 1").bind(id, tenantId).first();
    if (!updated) return errorResponse(404, "NOT_FOUND", "Không tìm thấy phiếu.");
    return jsonResponse(200, {
      ok: true,
      invoice: updated,
      message: "BestSell đã nhận thông báo bạn đã chuyển khoản. Ban quản trị đang đối soát tiền về tài khoản MB.",
    });
  }

  if (path.startsWith("/api/billing/invoices/") && path.endsWith("/status")) {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const id = path.slice("/api/billing/invoices/".length, -"/status".length);
    const invoice = await db.prepare("SELECT * FROM billing_invoices WHERE id = ? AND tenant_id = ? LIMIT 1").bind(id, tenantId).first();
    if (!invoice) return errorResponse(404, "NOT_FOUND", "Không tìm thấy phiếu thanh toán.");
    let credits;
    try {
      credits = await getTenantCreditBalances(db, tenantId);
    } catch (err) {
      return billingUnavailableResponse(err, "getTenantCreditBalances", tenantId);
    }
    return jsonResponse(200, {
      ok: true,
      status: invoice.status,
      invoice,
      credits,
    });
  }

  if (path === "/api/billing/invoices/history") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const { results } = await db.prepare(
      "SELECT * FROM billing_invoices WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 50"
    ).bind(tenantId).all();
    return jsonResponse(200, {
      ok: true,
      invoices: results || [],
    });
  }

  return errorResponse(404, "NOT_FOUND", "Endpoint Billing không tồn tại.");
}

function parseValidOrigin(raw) {
  const clean = typeof raw === "string" ? raw.trim() : "";
  if (!clean || clean.toLowerCase() === "null") return null;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function requirePublicFormOrigin(request, url) {
  // Public unauthenticated intake endpoints (no session cookie used):
  // block explicit cross-site / mismatched-Origin browser abuse while allowing non-browser/missing-Origin submissions.
  const secFetchSite = (request.headers.get("Sec-Fetch-Site") || "").trim().toLowerCase();
  if (secFetchSite === "cross-site") {
    return errorResponse(403, "CROSS_SITE_FORBIDDEN", "Yêu cầu cross-site không được phép.");
  }
  const rawOrigin = request.headers.get("Origin");
  if (rawOrigin !== null && rawOrigin.trim() !== "") {
    const parsedOrigin = parseValidOrigin(rawOrigin);
    if (!parsedOrigin || parsedOrigin !== url.origin) {
      return errorResponse(403, "INVALID_ORIGIN", "Origin không khớp với máy chủ.");
    }
  }
  return null;
}

function requireSameOrigin(request, url) {
  const secFetchSite = (request.headers.get("Sec-Fetch-Site") || "").trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin") {
    return errorResponse(
      403,
      secFetchSite === "cross-site" ? "CROSS_SITE_FORBIDDEN" : "INVALID_FETCH_SITE",
      "Yêu cầu không xuất phát từ cùng origin (Sec-Fetch-Site bị từ chối)."
    );
  }
  const rawOrigin = request.headers.get("Origin");
  if (rawOrigin !== null && rawOrigin.trim() !== "") {
    const parsedOrigin = parseValidOrigin(rawOrigin);
    if (!parsedOrigin || parsedOrigin !== url.origin) {
      return errorResponse(403, "INVALID_ORIGIN", "Origin không khớp với máy chủ.");
    }
    return null;
  }
  // Controlled fallback when Origin is absent: require exact same-origin Referer proof (Referrer-Policy: same-origin)
  const rawReferer = request.headers.get("Referer");
  if (rawReferer !== null && rawReferer.trim() !== "") {
    const refererOrigin = parseValidOrigin(rawReferer);
    if (refererOrigin && refererOrigin === url.origin) {
      return null;
    }
    return errorResponse(403, "INVALID_REFERER", "Referer không khớp với máy chủ.");
  }
  return errorResponse(403, "MISSING_ORIGIN", "Thiếu header Origin hoặc bằng chứng same-origin hợp lệ cho thao tác ghi.");
}

async function completeOrderInventory(db, row, statusUpdate) {
  const catalog = await loadOrderCatalog(db, row.store_id);
  const quantities = new Map();
  for (const line of JSON.parse(row.items_json)) {
    const sku = String(line.sku || "").trim().toUpperCase();
    const qty = Number(line.qty ?? line.quantity);
    if (!sku || !Number.isSafeInteger(qty) || qty < 1) {
      return errorResponse(409, "INVALID_ORDER_ITEM", "Dòng sản phẩm của đơn không hợp lệ.");
    }
    quantities.set(sku, (quantities.get(sku) || 0) + qty);
  }
  const now = new Date().toISOString();
  const mutations = [];
  const changedProducts = new Map();
  for (const [sku, qty] of quantities) {
    const entry = catalog.get(sku);
    if (entry && !entry.product && !entry.ambiguous) continue; // Legacy demo SKU without tracked stock.
    const key = `order:${row.order_code}:${sku}`;
    const recorded = await db.prepare("SELECT id FROM inventory_ledgers WHERE store_id = ? AND idempotency_key = ?")
      .bind(row.store_id, key).first();
    if (recorded) continue;
    if (!entry?.product || !Number.isSafeInteger(entry.stock) || entry.stock < qty) {
      return errorResponse(409, "INSUFFICIENT_STOCK", `Không thể xuất kho ${sku}. Vui lòng kiểm tra lại sản phẩm và tồn kho.`);
    }
    const {product, variants, option} = entry;
    const nextStock = entry.stock - qty;
    const cost = Number(product.weighted_avg_cost || product.cost_price) || 0;
    // The snapshot subquery returns NULL on a concurrent change or deletion. qty_change
    // is NOT NULL, so the entire batch rolls back instead of overwriting newer inventory.
    mutations.push(db.prepare(`
      INSERT INTO inventory_ledgers (id, store_id, sku, movement_type, qty_change, unit_cost_vnd,
        running_stock, weighted_avg_cost_vnd, idempotency_key, note, created_at)
      VALUES (?, ?, ?, 'outward', (SELECT ? FROM tenant_products WHERE id = ? AND store_id = ?
        AND stock IS ? AND variants_json IS ?), ?, ?, ?, ?, ?, ?)
    `).bind(crypto.randomUUID(), row.store_id, sku, -qty, product.id, row.store_id, product.stock,
      product.variants_json, cost, nextStock, cost, key, `Xuất kho đơn hàng ${row.order_code}`, now));
    if (variants.length) option.stock = nextStock;
    changedProducts.set(product.id, {product, variants, nextStock});
  }
  for (const {product, variants, nextStock} of changedProducts.values()) {
    const aggregate = variants.length ? variants.reduce((sum, v) => sum + Number(v.stock ?? 0), 0) : nextStock;
    mutations.push(db.prepare("UPDATE tenant_products SET stock = ?, variants_json = ?, updated_at = ? WHERE id = ? AND store_id = ?")
      .bind(aggregate, variants.length ? JSON.stringify(variants) : product.variants_json, now, product.id, row.store_id));
  }
  if (mutations.length) {
    try {
      await db.batch([...mutations, statusUpdate]);
    } catch (error) {
      const current = await db.prepare("SELECT * FROM staging_orders WHERE order_code = ? AND store_id = ?")
        .bind(row.order_code, row.store_id).first();
      if (current?.status === "COMPLETED") return null;
      if (/inventory_ledgers\.(qty_change|idempotency_key)/i.test(String(error?.message))) {
        return errorResponse(409, "INVENTORY_CHANGED", "Tồn kho vừa thay đổi. Vui lòng tải lại và thử lại.");
      }
      throw error;
    }
  } else {
    await statusUpdate.run();
  }
  return null;
}

async function handleUpdateOrderStatus(request, env, url, orderCode, requestedStoreId = null) {
  if (!env?.DB) {
    return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu D1 (DB).");
  }
  const csrfError = requireSameOrigin(request, url);
  if (csrfError) return csrfError;

  const contentType = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return errorResponse(415, "UNSUPPORTED_MEDIA_TYPE", "Yêu cầu phải gửi Content-Type: application/json.");
  }

  const { session, error } = await requireOwnerSession(request, env);
  if (error) return error;

  if (requestedStoreId && requestedStoreId !== session.store_id) {
    return errorResponse(
      403,
      "CROSS_TENANT_FORBIDDEN",
      "Truy cập bị chặn: tài khoản chủ shop chỉ được cập nhật đơn hàng thuộc cửa hàng của mình."
    );
  }

  const { body, error: bodyError } = await readJsonBody(request);
  if (bodyError) return bodyError;

  const nextStatus = typeof body.status === "string" ? body.status.trim().toUpperCase() : "";
  if (!ALLOWED_ORDER_STATUSES.has(nextStatus)) {
    return errorResponse(
      400,
      "INVALID_ORDER_STATUS",
      `Trạng thái đơn không hợp lệ. Chỉ chấp nhận: ${Array.from(ALLOWED_ORDER_STATUSES).join(", ")}.`
    );
  }

  const row = await env.DB
    .prepare("SELECT * FROM staging_orders WHERE order_code = ?")
    .bind(orderCode)
    .first();
  if (!row) {
    return errorResponse(404, "ORDER_NOT_FOUND", "Không tìm thấy mã đơn hàng.");
  }
  if (row.store_id !== session.store_id) {
    return errorResponse(
      403,
      "CROSS_TENANT_FORBIDDEN",
      "Truy cập bị chặn: không được cập nhật đơn hàng thuộc cửa hàng khác."
    );
  }

  const statusUpdate = env.DB.prepare("UPDATE staging_orders SET status = ? WHERE order_code = ? AND store_id = ?")
    .bind(nextStatus, orderCode, session.store_id);
  if (nextStatus === "COMPLETED" && row.status !== nextStatus) {
    const failure = await completeOrderInventory(env.DB, row, statusUpdate);
    if (failure) return failure;
  } else if (row.status !== nextStatus) {
    await statusUpdate.run();
  }

  const updatedRow = await env.DB
    .prepare("SELECT * FROM staging_orders WHERE order_code = ?")
    .bind(orderCode)
    .first();

  return jsonResponse(200, {
    ok: true,
    message: "Đã cập nhật trạng thái đơn thử.",
    order: rowToOrder(updatedRow || { ...row, status: nextStatus }),
  });
}

async function handleApi(request, env, url, hostCtx = null) {
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (path === "/api/health") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const envCheck = validateEnvPasswords(env);
    return jsonResponse(200, {
      ok: true,
      mode: "sites-worker-esm",
      httpsMode: true,
      secureCookie: true,
      d1Bound: Boolean(env?.DB),
      authEnvConfigured: envCheck.ok,
      emailProvider: (env?.BESTSELL_EMAIL_PROVIDER || "local_outbox").trim().toLowerCase(),
      stagingOutboxEnabled: env?.ALLOW_STAGING_EMAIL_OUTBOX !== "0",
      time: new Date().toISOString(),
    });
  }

  if (path === "/api/auth/login") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    return handleLogin(request, env, url);
  }

  if (path === "/api/auth/logout") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    return handleLogout(request, env, url);
  }

  if (path === "/api/auth/me") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const session = await getAuthenticatedSession(request, env);
    if (!session) {
      return errorResponse(401, "UNAUTHENTICATED", "Chưa đăng nhập phiên staging.");
    }
    const baseUser = sessionUserView(session);
    if (!session._authV2) {
      return jsonResponse(200, { ok: true, authenticated: true, user: baseUser });
    }
    const dbUser = await env.DB.prepare("SELECT id, email, alias, phone, organization_name, platform_role, email_verified_at, mfa_enabled FROM users WHERE id = ? OR email = ? LIMIT 1")
      .bind(session.user_id, session.email.toLowerCase()).first().catch(() => null);
    const memberships = await getUserMemberships(env.DB, dbUser?.id || session.user_id, session);
    let salesPhone = "";
    if (session.store_id) {
      const ss = await env.DB.prepare("SELECT hotline FROM tenant_store_settings WHERE store_id = ?").bind(session.store_id).first().catch(() => null);
      if (ss && ss.hotline) salesPhone = ss.hotline;
    }
    if (!salesPhone) salesPhone = dbUser?.phone || baseUser.phone || "";
    return jsonResponse(200, {
      ok: true,
      authenticated: true,
      user: {
        ...baseUser,
        alias: dbUser?.alias ?? baseUser.name,
        phone: dbUser?.phone || "",
        salesPhone: salesPhone,
        organizationName: dbUser?.organization_name || baseUser.storeName,
        platformRole: dbUser?.platform_role || "user",
        emailVerified: Boolean(dbUser?.email_verified_at || true),
        mfaEnabled: Boolean(dbUser?.mfa_enabled),
      },
      memberships,
    });
  }

  if (path.startsWith("/api/auth/") || path.startsWith("/api/account/")) {
    return handleAuthV2Routes(request, env, url);
  }

  if (path.startsWith("/api/platform/")) {
    return handlePlatformAdminRoutes(request, env, url);
  }

  if (path.startsWith("/api/billing/")) {
    return handleBillingRoutes(request, env, url);
  }

  if (path.startsWith("/api/public/stores/")) {
    const parts = path.slice("/api/public/stores/".length).split("/").filter(Boolean);
    if (parts.length === 2) {
      const storeId = decodeURIComponent(parts[0]).trim().toLowerCase();
      const sub = parts[1].toLowerCase();
      const isTenantHost = Boolean(hostCtx && hostCtx.kind === "tenant_host");
      if (isTenantHost) {
        if (storeId !== hostCtx.tenantId) {
          return errorResponse(404, "STORE_NOT_FOUND", "Cửa hàng không khớp với tên miền hiện tại.");
        }
        for (const k of ["shop", "storeId"]) {
          for (const v of url.searchParams.getAll(k)) {
            const clean = String(v || "").trim().toLowerCase();
            if (clean && clean !== hostCtx.tenantId) {
              return errorResponse(404, "STORE_MISMATCH", "Tham số cửa hàng không khớp với tên miền hiện tại.");
            }
          }
        }
      }
      if (sub === "catalog" && method === "GET") {
        const meta = STORE_META[storeId];
        const catalog = CATALOGS[storeId];
        if (!meta || !catalog) {
          return errorResponse(404, "STORE_NOT_FOUND", "Không tìm thấy cửa hàng staging.");
        }
        const effectivePayment = await getEffectiveTenantPaymentSettings(env.DB, storeId);
        return jsonResponse(200, {
          ok: true,
          storeId,
          storeName: meta.storeName,
          payment: toPublicPaymentSettings(effectivePayment),
          items: Object.values(catalog),
          fulfillmentOptions: {
            pickup: { feeVnd: 0, points: PICKUP_POINTS[storeId] || [] },
            delivery: { feeVnd: DELIVERY_FEE_VND, addressRequired: true },
          },
        });
      }
      if (sub === "orders" && method === "POST") {
        if (isTenantHost) {
          const originCheck = requireStrictSameOrigin(request, url);
          if (!originCheck.ok) {
            return errorResponse(originCheck.status, originCheck.code, originCheck.error);
          }
        }
        return handleCreateOrder(request, env, storeId, hostCtx, url);
      }
    }
    return errorResponse(404, "NOT_FOUND", "Không tìm thấy endpoint công khai.");
  }

  if (path.startsWith("/api/stores/")) {
    const parts = path.slice("/api/stores/".length).split("/").filter(Boolean);
    if (parts.length === 2 && parts[1].toLowerCase() === "orders") {
      if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
      const requestedStoreId = decodeURIComponent(parts[0]).trim().toLowerCase();
      const { session, error } = await requireOwnerSession(request, env);
      if (error) return error;
      if (session.store_id !== requestedStoreId) {
        return errorResponse(
          403,
          "CROSS_TENANT_FORBIDDEN",
          "Truy cập bị chặn: tài khoản chủ shop chỉ được xem đơn hàng thuộc cửa hàng của mình."
        );
      }
      const queryResult = await env.DB
        .prepare("SELECT * FROM staging_orders WHERE store_id = ? ORDER BY created_at DESC, id DESC")
        .bind(session.store_id)
        .all();
      const orders = await attachOrderPaymentSnapshots(env.DB, (queryResult?.results || []).map(rowToOrder));
      return jsonResponse(200, {
        ok: true,
        storeId: session.store_id,
        storeName: session.store_name,
        owner: sessionUserView(session),
        orders,
      });
    }
    if (parts.length === 4 && parts[1].toLowerCase() === "orders" && parts[3].toLowerCase() === "status") {
      if (method !== "PATCH") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
      const requestedStoreId = decodeURIComponent(parts[0]).trim().toLowerCase();
      const orderCode = decodeURIComponent(parts[2]).trim();
      return handleUpdateOrderStatus(request, env, url, orderCode, requestedStoreId);
    }
  }

  if (path === "/api/orders") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const { session, error } = await requireOwnerSession(request, env);
    if (error) return error;
    const requestedStore = (url.searchParams.get("storeId") || "").trim().toLowerCase();
    if (requestedStore && requestedStore !== session.store_id) {
      return errorResponse(
        403,
        "CROSS_TENANT_FORBIDDEN",
        "Truy cập bị chặn: không được truy vấn đơn hàng của cửa hàng khác."
      );
    }
    const queryResult = await env.DB
      .prepare("SELECT * FROM staging_orders WHERE store_id = ? ORDER BY created_at DESC, id DESC")
      .bind(session.store_id)
      .all();
    const orders = await attachOrderPaymentSnapshots(env.DB, (queryResult?.results || []).map(rowToOrder));
    return jsonResponse(200, {
      ok: true,
      storeId: session.store_id,
      storeName: session.store_name,
      owner: sessionUserView(session),
      orders,
    });
  }

  if (path.startsWith("/api/orders/")) {
    const parts = path.slice("/api/orders/".length).split("/").filter(Boolean);
    if (parts.length === 2 && parts[1].toLowerCase() === "status") {
      if (method !== "PATCH") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
      const orderCode = decodeURIComponent(parts[0]).trim();
      return handleUpdateOrderStatus(request, env, url, orderCode, null);
    }
    if (parts.length === 1) {
      if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
      const { session, error } = await requireOwnerSession(request, env);
      if (error) return error;
      const orderCode = decodeURIComponent(parts[0]).trim();
      const row = await env.DB
        .prepare("SELECT * FROM staging_orders WHERE order_code = ?")
        .bind(orderCode)
        .first();
      if (!row) {
        return errorResponse(404, "ORDER_NOT_FOUND", "Không tìm thấy mã đơn hàng.");
      }
      if (row.store_id !== session.store_id) {
        return errorResponse(403, "CROSS_TENANT_FORBIDDEN", "Truy cập bị chặn: mã đơn này thuộc cửa hàng khác.");
      }
      const [order] = await attachOrderPaymentSnapshots(env.DB, [rowToOrder(row)]);
      return jsonResponse(200, { ok: true, order });
    }
  }

  return errorResponse(404, "NOT_FOUND", "API endpoint không tồn tại.");
}

async function handleStatic(request, env, url, hostCtx = null) {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  }

  const p = url.pathname;
  if (isPolicyScopedStaticHost(hostCtx)) {
    const allowShopHtml = hostCtx.targetKind === "shop";
    const canonicalRel = canonicalizeTenantStaticRelPath(p);
    if (!canonicalRel || !isAllowedTenantFinalStaticPath(canonicalRel, hostCtx, { allowShopHtml })) {
      return errorResponse(404, "NOT_FOUND", "Không tìm thấy trang.");
    }
    if (!env?.ASSETS || typeof env.ASSETS.fetch !== "function") {
      return errorResponse(404, "NOT_FOUND", "Không tìm thấy trang.");
    }
    const canonicalUrl = new URL("/saas-ui/" + canonicalRel, url.origin);
    const assetResp = await env.ASSETS.fetch(new Request(canonicalUrl, { method }));
    if (!assetResp.ok) {
      return errorResponse(404, "NOT_FOUND", "Không tìm thấy trang.");
    }
    const resolvedAsset = assetResp.headers.get("X-BestSell-Resolved-Asset");
    if (
      !resolvedAsset ||
      resolvedAsset !== canonicalRel ||
      !isAllowedTenantFinalStaticPath(resolvedAsset, hostCtx, { allowShopHtml })
    ) {
      return errorResponse(404, "NOT_FOUND", "Không tìm thấy trang.");
    }
    const headers = new Headers(assetResp.headers);
    headers.delete("X-BestSell-Resolved-Asset");
    headers.delete("X-Robots-Tag");
    const canonicalPath = "/saas-ui/" + canonicalRel;
    for (const [k, v] of Object.entries(staticAssetSecurityHeaders(env, canonicalPath))) {
      headers.set(k, v);
    }
    const ct = (headers.get("Content-Type") || "").toLowerCase();
    if (ct.includes("text/html") || canonicalPath.endsWith(".html")) {
      applyCspHeader(headers, env, resolveStaticCspProfile(canonicalPath));
    }
    return new Response(method === "HEAD" ? null : assetResp.body, {
      status: assetResp.status,
      statusText: assetResp.statusText,
      headers,
    });
  }

  if (p === "/shop/shophongto" || p === "/shop/shophongto/" || p === "/shophongto" || p === "/shophongto/") {
    return Response.redirect(new URL("/saas-ui/shop.html?shop=shophongto", url.origin), 302);
  }
  if (p === "/" || p === "/saas-ui" || p === "/saas-ui/" || p === "/index.php") {
    return Response.redirect(new URL("/saas-ui/index.html", url.origin), 302);
  }
  if (p === "/mocvi" || p === "/mocvi/") {
    return Response.redirect(new URL("/saas-ui/demos/ecommerce/index.html", url.origin), 302);
  }
  if (p === "/admin" || p === "/admin/" || p === "/admin.php") {
    return Response.redirect(new URL("/saas-ui/tenant-admin.html?tab=orders", url.origin), 302);
  }
  if (p === "/media" || p === "/media/" || p === "/media.php") {
    return Response.redirect(new URL("/saas-ui/media.html" + url.search, url.origin), 302);
  }
  if (p === "/auth" || p === "/auth/" || p === "/login" || p === "/login/" || p === "/login.php" || p === "/signin" || p === "/signin.php") {
    return Response.redirect(new URL("/saas-ui/auth.html" + url.search, url.origin), 302);
  }
  if (p === "/register" || p === "/register/" || p === "/register.php" || p === "/signup" || p === "/signup.php") {
    const qs = new URLSearchParams(url.search);
    if (!qs.has("tab")) qs.set("tab", "register");
    return Response.redirect(new URL("/saas-ui/auth.html?" + qs.toString(), url.origin), 302);
  }
  if (p === "/pricing" || p === "/pricing/" || p === "/pricing.php") {
    return Response.redirect(new URL("/saas-ui/pricing.html" + url.search, url.origin), 302);
  }
  if (p === "/billing" || p === "/billing/" || p === "/billing.php") {
    return Response.redirect(new URL("/saas-ui/billing.html" + url.search, url.origin), 302);
  }
  if (p === "/verify-email" || p === "/verify-email/") {
    const qs = new URLSearchParams(url.search);
    qs.set("tab", "verify");
    return Response.redirect(new URL("/saas-ui/auth.html?" + qs.toString(), url.origin), 302);
  }
  if (p === "/forgot-password" || p === "/forgot-password/") {
    const qs = new URLSearchParams(url.search);
    qs.set("tab", "forgot");
    return Response.redirect(new URL("/saas-ui/auth.html?" + qs.toString(), url.origin), 302);
  }
  if (p === "/reset-password" || p === "/reset-password/") {
    const qs = new URLSearchParams(url.search);
    qs.set("tab", "reset");
    return Response.redirect(new URL("/saas-ui/auth.html?" + qs.toString(), url.origin), 302);
  }
  if (p === "/confirm-email-change" || p === "/confirm-email-change/") {
    const qs = new URLSearchParams(url.search);
    qs.set("tab", "email-change");
    return Response.redirect(new URL("/saas-ui/auth.html?" + qs.toString(), url.origin), 302);
  }
  if (p === "/account" || p === "/account/") {
    return Response.redirect(new URL("/saas-ui/account.html" + url.search, url.origin), 302);
  }
  if (p === "/platform-admin" || p === "/platform-admin/") {
    return Response.redirect(new URL("/saas-ui/platform-admin.html" + url.search, url.origin), 302);
  }
  if (p === "/billing" || p === "/billing/") {
    return Response.redirect(new URL("/saas-ui/billing.html" + url.search, url.origin), 302);
  }

  if (env?.ASSETS && typeof env.ASSETS.fetch === "function") {
    const assetResp = await env.ASSETS.fetch(request);
    const headers = new Headers(assetResp.headers);
    headers.delete("X-BestSell-Resolved-Asset");
    headers.delete("X-Robots-Tag");
    for (const [k, v] of Object.entries(staticAssetSecurityHeaders(env, p))) {
      headers.set(k, v);
    }
    const ct = (headers.get("Content-Type") || "").toLowerCase();
    if (ct.includes("text/html") || p.endsWith(".html") || p === "/") {
      applyCspHeader(headers, env, resolveStaticCspProfile(p));
    }
    return new Response(assetResp.body, {
      status: assetResp.status,
      statusText: assetResp.statusText,
      headers,
    });
  }

  return new Response("Not Found", {
    status: 404,
    headers: {
      ...baseSecurityHeaders(),
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

const pageLabels = new Map([
    ['home', 'Trang chủ'], ['products', 'Sản phẩm'], ['about', 'Giới thiệu'],
    ['landing', 'Ưu đãi'], ['contact', 'Liên hệ']
]);

function isSafeStudioImageUrl(val) {
    if (val === undefined || val === null || val === '') return true;
    if (typeof val !== 'string' || val.length > 500) return false;
    const trimmed = val.trim();
    if (!trimmed) return true;
    if (/^\/api\/public\/media\/[a-f0-9]{32}$/.test(trimmed)) return true;
    if (/^(?:\/)?assets\/[a-zA-Z0-9._/-]+$/.test(trimmed) && !trimmed.includes('..')) return true;
    if (/^(?:\/saas-ui\/|\/)?demos\/[a-zA-Z0-9._/-]+$/.test(trimmed) && !trimmed.includes('..')) return true;
    try {
        const u = new URL(trimmed);
        return u.protocol === 'https:';
    } catch {
        return false;
    }
}

function validateBlocks(blocks) {
    const textFields = ['type', 'name', 'heading', 'subtitle', 'cta'];
    if (!Array.isArray(blocks) || blocks.length > 200) return false;
    const ids = new Set();
    for (const block of blocks) {
        if (!block || typeof block.id !== 'string' || !/^[\w-]{1,80}$/.test(block.id) ||
            ids.has(block.id) || typeof block.bg !== 'string' || !/^#[a-f0-9]{6}$/i.test(block.bg) ||
            typeof block.pad !== 'string' || !/^\d{1,3}px$/.test(block.pad) ||
            !isSafeStudioImageUrl(block.image) ||
            !textFields.every(field => typeof block[field] === 'string' && block[field].length <= 5000)) {
            return false;
        }
        ids.add(block.id);
    }
    return true;
}

function isDarkStudioBg(hex) {
    const clean = String(hex || '').replace('#', '');
    if (!/^[a-f0-9]{6}$/i.test(clean)) return false;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) < 125;
}

function safeStudioAccent(val) {
    return typeof val === 'string' && /^#[a-f0-9]{6}$/i.test(val) ? val : '#2563eb';
}

function normalizeStudioImg(raw) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed || !isSafeStudioImageUrl(trimmed)) return '';
    if (trimmed.startsWith('assets/')) return '/' + trimmed;
    if (trimmed.startsWith('demos/')) return '/saas-ui/' + trimmed;
    if (trimmed.startsWith('/demos/')) return '/saas-ui' + trimmed;
    return trimmed;
}

const PUB_ALLOWED_VIDEO_HOSTS = new Set([
    'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be',
    'www.youtube-nocookie.com', 'vimeo.com', 'player.vimeo.com'
]);
const PUB_ALLOWED_TOUR_HOSTS = new Set([
    'my.matterport.com', 'kuula.co', 'www.google.com', 'maps.google.com'
]);

function normalizePubLocalAsset(raw) {
    const val = typeof raw === 'string' ? raw.trim() : '';
    if (!val || val.length > 500 || val.includes('..') || val.includes('\\')) return '';
    if (/^\/api\/public\/media\/[a-f0-9]{32}$/.test(val)) return val;
    if (/^assets\/[a-zA-Z0-9._/-]+$/.test(val)) return '/' + val;
    if (/^\/assets\/[a-zA-Z0-9._/-]+$/.test(val)) return val;
    if (/^demos\/[a-zA-Z0-9._/-]+$/.test(val)) return '/saas-ui/' + val;
    if (/^\/(?:saas-ui\/)?demos\/[a-zA-Z0-9._/-]+$/.test(val)) {
        return val.startsWith('/saas-ui/') ? val : '/saas-ui' + val;
    }
    return '';
}

function sanitizePublishedMediaUrl(raw, kind) {
    const val = typeof raw === 'string' ? raw.trim() : '';
    if (!val || val.length > 600) return { ok: false, safeUrl: '', host: '', mode: 'blocked', isExternal: false };
    if (/^(javascript|vbscript|file|data):/i.test(val)) {
        return { ok: false, safeUrl: '', host: '', mode: 'blocked', isExternal: false };
    }
    if (kind === 'link' && /^#[a-zA-Z0-9_-]+$/.test(val)) {
        return { ok: true, safeUrl: val === '#form' ? '#section-form' : val, host: 'local-anchor', mode: 'anchor', isExternal: false };
    }
    const localAsset = normalizePubLocalAsset(val);
    if (localAsset) {
        if (kind === 'video' || kind === 'mp4') {
            if (/\.(mp4|webm|ogg)$/i.test(localAsset) || /^\/api\/public\/media\//.test(localAsset)) {
                return { ok: true, safeUrl: localAsset, host: 'self', mode: 'mp4', isExternal: false };
            }
            return { ok: false, safeUrl: '', host: 'self', mode: 'blocked', isExternal: false };
        }
        if (kind === 'doc') {
            if (/\.(pdf|jpg|jpeg|png|webp|html?)$/i.test(localAsset) || /^\/api\/public\/media\//.test(localAsset)) {
                return { ok: true, safeUrl: localAsset, host: 'self', mode: 'local', isExternal: false };
            }
            return { ok: false, safeUrl: '', host: 'self', mode: 'blocked', isExternal: false };
        }
        return { ok: true, safeUrl: localAsset, host: 'self', mode: 'local', isExternal: false };
    }
    let parsed;
    try { parsed = new URL(val); } catch {
        return { ok: false, safeUrl: '', host: '', mode: 'blocked', isExternal: false };
    }
    if (parsed.protocol !== 'https:') {
        return { ok: false, safeUrl: '', host: parsed.hostname.toLowerCase(), mode: 'blocked', isExternal: true };
    }
    const host = parsed.hostname.toLowerCase();
    if (kind === 'doc' || kind === 'link') {
        return { ok: true, safeUrl: parsed.href, host, mode: 'external', isExternal: true };
    }
    if (kind === 'video') {
        if (!PUB_ALLOWED_VIDEO_HOSTS.has(host)) {
            return { ok: false, safeUrl: '', host, mode: 'blocked', isExternal: true };
        }
        return { ok: true, safeUrl: parsed.href, host, mode: 'external', isExternal: true };
    }
    if (kind === 'tour') {
        if (!PUB_ALLOWED_TOUR_HOSTS.has(host)) {
            return { ok: false, safeUrl: '', host, mode: 'blocked', isExternal: true };
        }
        if ((host === 'www.google.com' || host === 'maps.google.com') && !parsed.pathname.startsWith('/maps/embed')) {
            return { ok: false, safeUrl: '', host, mode: 'blocked', isExternal: true };
        }
        return { ok: true, safeUrl: parsed.href, host, mode: 'external', isExternal: true };
    }
    return { ok: false, safeUrl: '', host, mode: 'blocked', isExternal: true };
}

function detectPublishedDocFormat(url, declaredType) {
    const clean = String(url || '').trim().split(/[?#]/)[0].toLowerCase();
    if (/\.pdf$/.test(clean)) return { badge: 'PDF', fullLabel: 'Tài liệu PDF', isSampleImage: false, viewBtn: 'Xem PDF', dlBtn: 'Tải PDF' };
    if (/\.(jpg|jpeg)$/.test(clean)) return { badge: 'JPG', fullLabel: 'JPG · Ảnh minh họa', isSampleImage: true, viewBtn: 'Xem ảnh (JPG)', dlBtn: 'Tải JPG' };
    if (/\.png$/.test(clean)) return { badge: 'PNG', fullLabel: 'PNG · Ảnh minh họa', isSampleImage: true, viewBtn: 'Xem ảnh (PNG)', dlBtn: 'Tải PNG' };
    if (/\.webp$/.test(clean)) return { badge: 'WEBP', fullLabel: 'WEBP · Ảnh minh họa', isSampleImage: true, viewBtn: 'Xem ảnh (WEBP)', dlBtn: 'Tải WEBP' };
    if (/\.html?$/.test(clean)) return { badge: 'HTML', fullLabel: 'Tài liệu HTML', isSampleImage: false, viewBtn: 'Xem HTML', dlBtn: 'Tải HTML' };
    const fb = String(declaredType || 'LINK').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'LINK';
    return { badge: fb, fullLabel: fb === 'PDF' ? 'Tài liệu PDF' : `Tài liệu (${fb})`, isSampleImage: false, viewBtn: 'Xem tài liệu', dlBtn: `Tải (${fb})` };
}

function renderPage(blocks, activePage, publishedFiles, store) {
    const links = [];
    for (const [key, label] of pageLabels) {
        if (key === activePage || publishedFiles.has(key + '-published.json')) {
            const active = key === activePage ? ' aria-current="page"' : '';
            links.push('<a href="/sites/' + store + '/' + key + '"' + active + '>' + label + '</a>');
        }
    }
    const navigation = links.length > 1
        ? '<nav class="site-pages-nav"><div class="content">' + links.join('') + '</div></nav>'
        : '';
    const heroIndex = blocks.findIndex(block => block.type === 'hero');
    const mainHeading = heroIndex === -1 ? 0 : heroIndex;
    const title = blocks[mainHeading]?.heading || 'BestSell';

    const blockTypeToId = {
        header: 'section-header',
        hero: 'section-hero',
        ecommerce: 'section-listings',
        features: 'section-features',
        gallery: 'section-gallery',
        video_gallery: 'section-video-gallery',
        short_video: 'section-short-video',
        document_library: 'section-documents',
        virtual_tour_360: 'section-tour',
        before_after: 'section-before-after',
        stats: 'section-stats',
        pricing: 'section-pricing',
        testimonials: 'section-testimonials',
        faq: 'section-faq',
        loan: 'section-loan',
        floorplan: 'section-floorplan',
        location: 'section-location',
        api_code: 'section-api-code',
        booking: 'section-booking',
        case_study: 'section-case-study',
        workflow: 'section-workflow',
        form: 'section-form'
    };
    const availableSectionIds = new Set(blocks.map(b => blockTypeToId[b?.type]).filter(Boolean));

    function resolveNavHref(label) {
        const raw = String(label || '').toLowerCase().trim();
        if (!raw) return '#section-hero';
        if (raw.includes('tổng quan') || raw.includes('giới thiệu') || raw.includes('trang chủ')) {
            return availableSectionIds.has('section-hero') ? '#section-hero' : '#';
        }
        if (raw.includes('phân khu') || raw.includes('sản phẩm') || raw.includes('giỏ hàng') || raw.includes('căn hộ') || raw.includes('nhà phố') || raw.includes('biệt thự')) {
            if (availableSectionIds.has('section-listings')) return '#section-listings';
            if (availableSectionIds.has('section-floorplan')) return '#section-floorplan';
            if (availableSectionIds.has('section-features')) return '#section-features';
        }
        if (raw.includes('vị trí') || raw.includes('kết nối') || raw.includes('bản đồ') || raw.includes('địa chỉ')) {
            if (availableSectionIds.has('section-location')) return '#section-location';
        }
        if (raw.includes('mặt bằng') || raw.includes('bàn giao') || raw.includes('thiết kế')) {
            if (availableSectionIds.has('section-floorplan')) return '#section-floorplan';
            if (availableSectionIds.has('section-listings')) return '#section-listings';
        }
        if (raw.includes('giá') || raw.includes('bảng giá') || raw.includes('chính sách') || raw.includes('ưu đãi')) {
            if (availableSectionIds.has('section-pricing')) return '#section-pricing';
            if (availableSectionIds.has('section-form')) return '#section-form';
        }
        if (raw.includes('vay') || raw.includes('lãi suất') || raw.includes('ngân hàng') || raw.includes('tài chính')) {
            if (availableSectionIds.has('section-loan')) return '#section-loan';
        }
        if (raw.includes('ảnh') || raw.includes('thực tế') || raw.includes('tiến độ') || raw.includes('album')) {
            if (availableSectionIds.has('section-gallery')) return '#section-gallery';
            if (availableSectionIds.has('section-listings')) return '#section-listings';
        }
        if (raw.includes('tài liệu') || raw.includes('brochure') || raw.includes('hồ sơ') || raw.includes('tải về')) {
            if (availableSectionIds.has('section-documents')) return '#section-documents';
        }
        if (raw.includes('video') || raw.includes('clip') || raw.includes('phim')) {
            if (availableSectionIds.has('section-video-gallery')) return '#section-video-gallery';
        }
        if (raw.includes('tour') || raw.includes('360')) {
            if (availableSectionIds.has('section-tour')) return '#section-tour';
        }
        if (raw.includes('liên hệ') || raw.includes('tư vấn') || raw.includes('đăng ký')) {
            if (availableSectionIds.has('section-form')) return '#section-form';
        }
        if (availableSectionIds.has('section-form')) return '#section-form';
        return '#';
    }

    function resolveSecondaryCtaHref(label) {
        const raw = String(label || '').toLowerCase().trim();
        if (raw.includes('ảnh') || raw.includes('thực tế') || raw.includes('bàn giao') || raw.includes('tiến độ')) {
            if (availableSectionIds.has('section-gallery')) return '#section-gallery';
            if (availableSectionIds.has('section-listings')) return '#section-listings';
            if (availableSectionIds.has('section-floorplan')) return '#section-floorplan';
        }
        if (raw.includes('phân khu') || raw.includes('mặt bằng') || raw.includes('giỏ hàng') || raw.includes('thiết kế')) {
            if (availableSectionIds.has('section-floorplan')) return '#section-floorplan';
            if (availableSectionIds.has('section-listings')) return '#section-listings';
        }
        if (raw.includes('vị trí') || raw.includes('chỉ đường')) {
            if (availableSectionIds.has('section-location')) return '#section-location';
        }
        if (raw.includes('giá') || raw.includes('bảng giá')) {
            if (availableSectionIds.has('section-pricing')) return '#section-pricing';
            if (availableSectionIds.has('section-form')) return '#section-form';
        }
        if (raw.includes('vay') || raw.includes('lãi suất')) {
            if (availableSectionIds.has('section-loan')) return '#section-loan';
        }
        if (availableSectionIds.has('section-listings')) return '#section-listings';
        if (availableSectionIds.has('section-features')) return '#section-features';
        if (availableSectionIds.has('section-form')) return '#section-form';
        return '#section-form';
    }

    function resolvePhoneOrForm(ctaText) {
        const phoneDigits = String(ctaText || '').replace(/\D+/g, '');
        if (phoneDigits.length >= 9 && phoneDigits.length <= 12) {
            return `tel:${phoneDigits}`;
        }
        return '#section-form';
    }

    const sections = blocks.map((block, index) => {
        const dark = isDarkStudioBg(block.bg);
        const accent = safeStudioAccent(block.accent);
        const compactHeader = navigation && block.type === 'header';
        const heading = index === mainHeading ? 'h1' : compactHeader ? 'p' : 'h2';
        const imgSrc = normalizeStudioImg(block.image);
        const textColor = dark ? '#ffffff' : '#0f172a';
        const subColor = dark ? '#cbd5e1' : '#475569';
        const badgeHtml = typeof block.badge === 'string' && block.badge.trim()
            ? `<div class="eyebrow" style="${dark || (block.type === 'hero' && imgSrc) ? 'background:rgba(255,255,255,0.14);color:#fde68a;border-color:rgba(255,255,255,0.24)' : `background:${accent}18;color:${accent};border-color:${accent}33`}">${escapeHtml(block.badge)}</div>`
            : '';

        if (block.type === 'header') {
            const navItems = String(block.subtitle || '').split(/[•|,]/).map(s => s.trim()).filter(Boolean).slice(0, 6);
            const headerCtaHref = resolvePhoneOrForm(block.cta);
            return `<section id="section-header" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content nav-row">
                    <div class="brand-name"><span class="brand-dot" style="background:${accent}">${escapeHtml((block.heading || 'B').trim().charAt(0).toUpperCase())}</span>${escapeHtml(block.heading)}</div>
                    ${!compactHeader && navItems.length ? `<div class="nav-links">${navItems.map(n => `<a href="${resolveNavHref(n)}" class="nav-link">${escapeHtml(n)}</a>`).join('')}</div>` : ''}
                    ${!compactHeader && block.cta ? `<a href="${headerCtaHref}" class="cta-btn" style="background:${accent};text-decoration:none">${escapeHtml(block.cta)}</a>` : ''}
                </div>
            </section>`;
        }

        if (block.type === 'hero') {
            const metrics = Array.isArray(block.metrics) ? block.metrics.slice(0, 4) : [];
            const heroCtaHref = resolvePhoneOrForm(block.cta);
            const secHref = resolveSecondaryCtaHref(block.secondaryCta);
            return `<section id="section-hero" class="hero-sec" style="background:${block.bg};color:${imgSrc || dark ? '#ffffff' : '#0f172a'};padding-block:${block.pad}">
                ${imgSrc ? `<img class="hero-bg" src="${escapeHtml(imgSrc)}" alt="${escapeHtml(block.heading)}"><div class="hero-scrim"></div>` : ''}
                <div class="content hero-inner">
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p class="lead">${escapeHtml(block.subtitle)}</p>` : ''}
                    <div class="hero-actions">
                        ${block.cta ? `<a href="${heroCtaHref}" class="cta-btn" style="background:${accent};text-decoration:none">${escapeHtml(block.cta)}</a>` : ''}
                        ${typeof block.secondaryCta === 'string' && block.secondaryCta.trim() ? `<a href="${secHref}" class="cta-ghost" style="text-decoration:none">${escapeHtml(block.secondaryCta)}</a>` : ''}
                    </div>
                    ${metrics.length ? `<div class="metrics-strip">${metrics.map(m => `<div><strong>${escapeHtml(m?.v || '')}</strong><span>${escapeHtml(m?.l || '')}</span></div>`).join('')}</div>` : ''}
                </div>
            </section>`;
        }

        if (block.type === 'ecommerce' && Array.isArray(block.items) && block.items.length) {
            return `<section id="section-listings" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content">
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    <div class="card-grid-3">${block.items.slice(0, 6).map(it => {
                        const cardImg = normalizeStudioImg(it?.image);
                        return `<article class="listing-card">
                            ${cardImg ? `<div class="listing-img"><img src="${escapeHtml(cardImg)}" alt="${escapeHtml(it?.title || '')}">${it?.tag ? `<span class="listing-tag" style="background:${accent}">${escapeHtml(it.tag)}</span>` : ''}</div>` : ''}
                            <div class="listing-body">
                                <h3>${escapeHtml(it?.title || '')}</h3>
                                <div class="listing-price" style="color:${accent}">${escapeHtml(it?.price || '')}</div>
                                <p>${escapeHtml(it?.meta || '')}</p>
                            </div>
                        </article>`;
                    }).join('')}</div>
                </div>
            </section>`;
        }

        if (block.type === 'features' && Array.isArray(block.items) && block.items.length) {
            return `<section id="section-features" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content">
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    <div class="card-grid-4">${block.items.slice(0, 8).map(it => `<div class="feat-card"><h3>${escapeHtml(it?.title || '')}</h3><p>${escapeHtml(it?.desc || '')}</p></div>`).join('')}</div>
                </div>
            </section>`;
        }

        if (block.type === 'gallery' && Array.isArray(block.items) && block.items.length) {
            const layout = ['grid', 'masonry', 'carousel'].includes(block.layout) ? block.layout : 'grid';
            const items = block.items.slice(0, 30).map((it, idx) => {
                const gImg = normalizeStudioImg(it?.image);
                if (!gImg) return null;
                return {
                    image: gImg,
                    title: String(it?.title || `Ảnh #${idx + 1}`),
                    caption: String(it?.caption || it?.title || ''),
                    category: String(it?.category || '').trim()
                };
            }).filter(Boolean);
            const cats = Array.from(new Set(items.map(it => it.category).filter(Boolean)));
            const activeCat = (typeof block.activeCategory === 'string' && block.activeCategory !== 'all' && cats.includes(block.activeCategory))
                ? block.activeCategory
                : 'all';
            const cardsHtml = items.map(it => {
                const hidden = activeCat !== 'all' && it.category !== activeCat;
                return `<a class="pub-gal-card" href="${escapeHtml(it.image)}" target="_blank" rel="noopener noreferrer" data-pub-gal-item data-cat="${escapeHtml(it.category)}" data-title="${escapeHtml(it.title)}" data-caption="${escapeHtml(it.caption)}" data-src="${escapeHtml(it.image)}"${hidden ? ' hidden' : ''}>
                    <img src="${escapeHtml(it.image)}" alt="${escapeHtml(it.title)}" loading="lazy">
                    ${it.category ? `<span class="pub-gal-badge">${escapeHtml(it.category)}</span>` : ''}
                    <span class="pub-gal-zoom" aria-hidden="true">+</span>
                    <span class="pub-gal-cap">${escapeHtml(it.title)}</span>
                </a>`;
            }).join('');
            const bodyHtml = layout === 'masonry'
                ? `<div class="pub-gal-masonry">${cardsHtml}</div>`
                : (layout === 'carousel'
                    ? `<div class="pub-gal-carousel-wrap">
                           <div class="pub-carousel-nav">
                               <button type="button" class="pub-carousel-btn" data-pub-carousel-dir="-1" aria-label="Cuộn ảnh sang trái">‹</button>
                               <button type="button" class="pub-carousel-btn" data-pub-carousel-dir="1" aria-label="Cuộn ảnh sang phải">›</button>
                           </div>
                           <div class="pub-gal-carousel" data-pub-carousel>${cardsHtml}</div>
                       </div>`
                    : `<div class="pub-gal-grid">${cardsHtml}</div>`);
            return `<section id="section-gallery" data-block-type="gallery" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content" data-pub-gallery data-layout="${layout}">
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    ${cats.length > 1 ? `<div class="pub-chip-bar" role="tablist" aria-label="Lọc nhóm ảnh">
                        <button type="button" role="tab" aria-selected="${activeCat === 'all'}" class="pub-chip${activeCat === 'all' ? ' active' : ''}" data-pub-gal-cat="all">Tất cả (${items.length})</button>
                        ${cats.map(cat => `<button type="button" role="tab" aria-selected="${activeCat === cat}" class="pub-chip${activeCat === cat ? ' active' : ''}" data-pub-gal-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`).join('')}
                    </div>` : ''}
                    ${bodyHtml}
                    ${block.cta ? `<p style="margin-top:1rem"><a href="#section-form" class="cta-btn" style="background:${accent}">${escapeHtml(block.cta)}</a></p>` : ''}
                </div>
            </section>`;
        }

        if (block.type === 'video_gallery') {
            const layout = ['featured', 'grid'].includes(block.layout) ? block.layout : 'featured';
            const rawVids = Array.isArray(block.videos) && block.videos.length ? block.videos.slice(0, 12) : [];
            const vids = rawVids.map((v, i) => {
                const vc = sanitizePublishedMediaUrl(v?.url, 'video');
                return {
                    title: String(v?.title || `Video minh họa #${i + 1}`),
                    category: String(v?.category || 'Video minh họa'),
                    duration: String(v?.duration || '').trim(),
                    poster: normalizeStudioImg(v?.poster) || '/assets/images/re_en_emerald_marina_hero.jpg',
                    check: vc
                };
            });
            const activeIdx = Math.max(0, Math.min(Math.max(0, vids.length - 1), Number.isInteger(block.activeVideoIdx) ? block.activeVideoIdx : 0));
            const renderVideoCard = (v, isMain) => {
                const vc = v.check;
                const mediaSlot = (vc.ok && vc.mode === 'mp4')
                    ? `<div class="pub-video-poster" ${isMain ? 'data-pub-vid-stage' : ''}>
                           <img ${isMain ? 'data-pub-vid-poster' : ''} src="${escapeHtml(v.poster)}" alt="${escapeHtml(v.title)}" loading="lazy">
                           <button type="button" class="pub-play-btn" data-pub-mp4-trigger data-mp4-src="${escapeHtml(vc.safeUrl)}" data-mp4-poster="${escapeHtml(v.poster)}" aria-label="Phát video ${escapeHtml(v.title)}">▶</button>
                           ${v.duration || isMain ? `<span class="pub-dur" ${isMain ? 'data-pub-vid-dur' : ''}${v.duration ? '' : ' hidden'}>${escapeHtml(v.duration)}</span>` : ''}
                       </div>`
                    : `<div class="pub-video-poster" ${isMain ? 'data-pub-vid-stage' : ''}>
                           <img ${isMain ? 'data-pub-vid-poster' : ''} src="${escapeHtml(v.poster)}" alt="${escapeHtml(v.title)}" loading="lazy">
                           ${v.duration || isMain ? `<span class="pub-dur" ${isMain ? 'data-pub-vid-dur' : ''}${v.duration ? '' : ' hidden'}>${escapeHtml(v.duration)}</span>` : ''}
                       </div>`;
                const actionSlot = !vc.ok
                    ? `<span ${isMain ? 'data-pub-vid-action' : ''} class="pub-bad-note">Nguồn ngoài danh sách cho phép</span>`
                    : (vc.mode === 'mp4'
                        ? `<button type="button" ${isMain ? 'data-pub-vid-action' : ''} class="cta-btn pub-btn-sm" data-pub-mp4-trigger data-mp4-src="${escapeHtml(vc.safeUrl)}" data-mp4-poster="${escapeHtml(v.poster)}" style="background:${accent};border:none;cursor:pointer">▶ Phát MP4 nội bộ</button>`
                        : `<a ${isMain ? 'data-pub-vid-action' : ''} class="cta-btn pub-btn-sm" href="${escapeHtml(vc.safeUrl)}" target="_blank" rel="noopener noreferrer" style="background:${accent}">Mở ở trang nguồn (${escapeHtml(vc.host)}) →</a>`);
                return `<article class="pub-video-card">
                    ${mediaSlot}
                    <div class="pub-video-meta">
                        <span ${isMain ? 'data-pub-vid-meta' : ''} class="pub-meta-tag" style="color:${accent}">${escapeHtml(v.category)} · ${vc.ok ? escapeHtml(vc.host) : 'Cần kiểm tra URL'}</span>
                        <h3 ${isMain ? 'data-pub-vid-title' : ''}>${escapeHtml(v.title)}</h3>
                        <div class="pub-action-slot" ${isMain ? 'data-pub-vid-action-wrap' : ''}>${actionSlot}</div>
                    </div>
                </article>`;
            };
            const mainVid = vids[activeIdx];
            const innerHtml = !vids.length
                ? `<p style="color:${subColor}">Chưa có video trong khối này.</p>`
                : (layout === 'grid'
                    ? `<div class="pub-video-grid-2">${vids.map(v => renderVideoCard(v, false)).join('')}</div>`
                    : `<div class="pub-video-featured">
                           ${renderVideoCard(mainVid, true)}
                           <div class="pub-video-list">
                               ${vids.map((v, i) => `<button type="button" class="pub-video-item${i === activeIdx ? ' active' : ''}" data-pub-vid-select="${i}" data-title="${escapeHtml(v.title)}" data-cat="${escapeHtml(v.category)}" data-dur="${escapeHtml(v.duration)}" data-poster="${escapeHtml(v.poster)}" data-mode="${escapeHtml(v.check.mode)}" data-url="${escapeHtml(v.check.safeUrl)}" data-host="${escapeHtml(v.check.host)}">
                                   <span class="pub-video-thumb"><img src="${escapeHtml(v.poster)}" alt="${escapeHtml(v.title)}" loading="lazy"></span>
                                   <span class="pub-video-item-txt"><small style="color:${accent}">${escapeHtml(v.category)}</small><strong>${escapeHtml(v.title)}</strong></span>
                               </button>`).join('')}
                           </div>
                       </div>`);
            return `<section id="section-video-gallery" data-block-type="video_gallery" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content" data-pub-video-gallery data-accent="${escapeHtml(accent)}">
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    ${innerHtml}
                </div>
            </section>`;
        }

        if (block.type === 'short_video') {
            const rawShorts = Array.isArray(block.shorts) && block.shorts.length ? block.shorts.slice(0, 12) : [];
            const shortsHtml = rawShorts.map((s, i) => {
                const sc = sanitizePublishedMediaUrl(s?.url, 'video');
                const ctaCheck = sanitizePublishedMediaUrl(s?.ctaUrl || '#section-form', 'link');
                const ctaHref = ctaCheck.ok ? ctaCheck.safeUrl : '#section-form';
                const poster = normalizeStudioImg(s?.poster) || '/assets/images/re_mega_condo_balcony_view.jpg';
                const titleStr = String(s?.title || `Clip minh họa #${i + 1}`);
                const tagStr = String(s?.tag || 'Clip minh họa');
                const durStr = String(s?.duration || '').trim();
                const ctaText = String(s?.ctaText || 'Xem chi tiết');
                const posterBox = (sc.ok && sc.mode === 'mp4')
                    ? `<div class="pub-short-poster" data-pub-mp4-container>
                           <img src="${escapeHtml(poster)}" alt="${escapeHtml(titleStr)}" loading="lazy">
                           <span class="pub-gal-badge">${escapeHtml(tagStr)}</span>
                           ${durStr ? `<span class="pub-dur">${escapeHtml(durStr)}</span>` : ''}
                           <button type="button" class="pub-play-btn" data-pub-mp4-trigger data-mp4-src="${escapeHtml(sc.safeUrl)}" data-mp4-poster="${escapeHtml(poster)}" aria-label="Phát clip ${escapeHtml(titleStr)}">▶</button>
                           <div class="pub-short-overlay"><strong>${escapeHtml(titleStr)}</strong><span class="pub-short-pill">MP4 nội bộ · Bấm để phát</span></div>
                       </div>`
                    : (sc.ok
                        ? `<a class="pub-short-poster" href="${escapeHtml(sc.safeUrl)}" target="_blank" rel="noopener noreferrer">
                               <img src="${escapeHtml(poster)}" alt="${escapeHtml(titleStr)}" loading="lazy">
                               <span class="pub-gal-badge">${escapeHtml(tagStr)}</span>
                               ${durStr ? `<span class="pub-dur">${escapeHtml(durStr)}</span>` : ''}
                               <div class="pub-short-overlay"><strong>${escapeHtml(titleStr)}</strong><span class="pub-short-pill">Mở ở trang nguồn (${escapeHtml(sc.host)}) →</span></div>
                           </a>`
                        : `<div class="pub-short-poster"><img src="${escapeHtml(poster)}" alt="${escapeHtml(titleStr)}" loading="lazy"><div class="pub-short-overlay"><strong>${escapeHtml(titleStr)}</strong><span class="pub-bad-note">Nguồn ngoài allowlist</span></div></div>`);
                return `<article class="pub-short-card">
                    ${posterBox}
                    <a class="pub-short-cta" href="${escapeHtml(ctaHref)}"${ctaCheck.isExternal ? ' target="_blank" rel="noopener noreferrer"' : ''}><span>${escapeHtml(ctaText)}</span><span style="color:${accent}">→</span></a>
                </article>`;
            }).join('');
            return `<section id="section-short-video" data-block-type="short_video" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content" data-pub-short-video>
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    <div class="pub-shorts-rail" aria-label="Danh sách video ngắn 9:16">${shortsHtml}</div>
                </div>
            </section>`;
        }

        if (block.type === 'document_library') {
            const rawDocs = Array.isArray(block.documents) && block.documents.length ? block.documents.slice(0, 12) : [
                { title: 'Brochure tổng quan dự án (PDF mẫu thật)', fileType: 'PDF', fileSize: '5 KB', desc: 'Brochure định dạng PDF thật để thử Xem và Tải về.', url: 'assets/docs/bestsell-brochure-sample.pdf' }
            ];
            const docsHtml = rawDocs.map((d, i) => {
                const dc = sanitizePublishedMediaUrl(d?.url, 'doc');
                const fmt = detectPublishedDocFormat(d?.url, d?.fileType);
                const sizeStr = String(d?.fileSize || '').trim();
                const metaLine = sizeStr ? `${fmt.fullLabel} · ${sizeStr}` : fmt.fullLabel;
                return `<article class="pub-doc-card">
                    <div class="pub-doc-head">
                        <span class="pub-doc-badge${fmt.isSampleImage ? ' is-img' : ''}" aria-hidden="true">${escapeHtml(fmt.badge)}</span>
                        <div class="pub-doc-title-wrap">
                            <h3>${escapeHtml(d?.title || `Tài liệu #${i + 1}`)}</h3>
                            <span>${escapeHtml(metaLine)}</span>
                        </div>
                    </div>
                    ${d?.desc ? `<p class="pub-doc-desc">${escapeHtml(d.desc)}</p>` : ''}
                    <div class="pub-doc-actions">
                        ${dc.ok
                            ? `<a class="pub-btn-sec" href="${escapeHtml(dc.safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(fmt.viewBtn)}</a>
                               <a class="cta-btn pub-btn-sm" href="${escapeHtml(dc.safeUrl)}" target="_blank" rel="noopener noreferrer" download style="background:${accent}">${escapeHtml(fmt.dlBtn)}</a>`
                            : `<span class="pub-bad-note">Đã chặn URL tài liệu không hợp lệ</span>`}
                    </div>
                </article>`;
            }).join('');
            return `<section id="section-documents" data-block-type="document_library" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content" data-pub-doc-lib>
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    <div class="pub-doc-grid">${docsHtml}</div>
                    ${block.leadGateEnabled ? `<div class="pub-info-note"><strong>Lưu ý cổng nhận file:</strong> Cổng thu SĐT trước khi tải chỉ kích hoạt khi có backend hỗ trợ; tài liệu hiện mở trực tiếp bằng liên kết an toàn phía trên.</div>` : ''}
                </div>
            </section>`;
        }

        if (block.type === 'virtual_tour_360') {
            const rawScenes = Array.isArray(block.scenes) && block.scenes.length ? block.scenes.slice(0, 12) : [];
            const scenes = rawScenes.map((sc, i) => ({
                label: String(sc?.label || `Không gian #${i + 1}`),
                tag: String(sc?.tag || '360°'),
                previewImage: normalizeStudioImg(sc?.previewImage) || '/assets/images/re_en_emerald_interior.jpg',
                check: sanitizePublishedMediaUrl(sc?.embedUrl, 'tour')
            }));
            const activeIdx = Math.max(0, Math.min(Math.max(0, scenes.length - 1), Number.isInteger(block.activeSceneIdx) ? block.activeSceneIdx : 0));
            const cur = scenes[activeIdx];
            return `<section id="section-tour" data-block-type="virtual_tour_360" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content" data-pub-tour>
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    ${scenes.length > 1 ? `<div class="pub-chip-bar" role="tablist" aria-label="Chọn cảnh Tour 360">
                        ${scenes.map((sc, i) => `<button type="button" role="tab" aria-selected="${i === activeIdx}" class="pub-chip${i === activeIdx ? ' active' : ''}" data-pub-tour-scene="${i}" data-label="${escapeHtml(sc.label)}" data-tag="${escapeHtml(sc.tag)}" data-img="${escapeHtml(sc.previewImage)}" data-url="${escapeHtml(sc.check.safeUrl)}" data-host="${escapeHtml(sc.check.host)}" data-ok="${sc.check.ok ? '1' : '0'}">${escapeHtml(sc.label)}</button>`).join('')}
                    </div>` : ''}
                    ${cur ? `<div class="pub-tour-stage">
                        <img data-pub-tour-img src="${escapeHtml(cur.previewImage)}" alt="${escapeHtml(cur.label)}" loading="lazy">
                        <div class="pub-tour-hud">
                            <span class="pub-tour-badge" data-pub-tour-badge>${escapeHtml(cur.tag)} · ${cur.check.ok ? escapeHtml(cur.check.host) : 'Nguồn cần allowlist HTTPS'}</span>
                            <div class="pub-tour-foot">
                                <div>
                                    <strong data-pub-tour-title>${escapeHtml(cur.label)}</strong>
                                    <p>Tôn trọng CSP hiện hành (default-src 'self') — mở trực tiếp tại trang nguồn 360°.</p>
                                </div>
                                ${cur.check.ok
                                    ? `<a data-pub-tour-link class="cta-btn pub-btn-sm" href="${escapeHtml(cur.check.safeUrl)}" target="_blank" rel="noopener noreferrer" style="background:${accent}">Mở ở trang nguồn (${escapeHtml(cur.check.host)}) →</a>`
                                    : `<span data-pub-tour-link class="pub-bad-note">Nguồn ngoài allowlist</span>`}
                            </div>
                        </div>
                    </div>` : ''}
                </div>
            </section>`;
        }

        if (block.type === 'before_after') {
            const rawPairs = Array.isArray(block.pairs) && block.pairs.length ? block.pairs.slice(0, 10) : [];
            const pairs = rawPairs.map((pr, i) => ({
                title: String(pr?.title || `Cặp so sánh #${i + 1}`),
                beforeLabel: String(pr?.beforeLabel || 'Trước'),
                afterLabel: String(pr?.afterLabel || 'Sau'),
                beforeImage: normalizeStudioImg(pr?.beforeImage) || '/assets/images/re_ext_milestone_foundation_news.jpg',
                afterImage: normalizeStudioImg(pr?.afterImage) || '/assets/images/re_en_emerald_interior.jpg',
                split: Math.max(5, Math.min(95, Number(pr?.split) || 50))
            }));
            const activeIdx = Math.max(0, Math.min(Math.max(0, pairs.length - 1), Number.isInteger(block.activePairIdx) ? block.activePairIdx : 0));
            const cur = pairs[activeIdx];
            return `<section id="section-before-after" data-block-type="before_after" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content" data-pub-ba>
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    ${pairs.length > 1 ? `<div class="pub-chip-bar" role="tablist" aria-label="Chọn cặp so sánh Trước Sau">
                        ${pairs.map((pr, i) => `<button type="button" role="tab" aria-selected="${i === activeIdx}" class="pub-chip${i === activeIdx ? ' active' : ''}" data-pub-ba-pair="${i}" data-before-img="${escapeHtml(pr.beforeImage)}" data-after-img="${escapeHtml(pr.afterImage)}" data-before-lbl="${escapeHtml(pr.beforeLabel)}" data-after-lbl="${escapeHtml(pr.afterLabel)}" data-split="${pr.split}">${escapeHtml(pr.title)}</button>`).join('')}
                    </div>` : ''}
                    ${cur ? `<div class="pub-ba-stage" data-pub-ba-stage tabindex="0" role="group" aria-label="Kéo trực tiếp bằng cảm ứng, chuột hoặc phím mũi tên để so sánh Trước và Sau">
                        <img class="pub-ba-img" data-pub-ba-after-img src="${escapeHtml(cur.afterImage)}" alt="${escapeHtml(cur.afterLabel)}" loading="lazy" draggable="false">
                        <div class="pub-ba-before" data-pub-ba-before style="clip-path:inset(0 ${100 - cur.split}% 0 0)">
                            <img class="pub-ba-img" data-pub-ba-before-img src="${escapeHtml(cur.beforeLabel)}" alt="${escapeHtml(cur.beforeLabel)}" loading="lazy" draggable="false">
                        </div>
                        <div class="pub-ba-divider" data-pub-ba-divider style="left:${cur.split}%"><span class="pub-ba-knob" aria-hidden="true">↔</span></div>
                        <span class="pub-ba-tag left" data-pub-ba-before-lbl>${escapeHtml(cur.beforeLabel)}</span>
                        <span class="pub-ba-tag right" data-pub-ba-after-lbl>${escapeHtml(cur.afterLabel)}</span>
                    </div>
                    <div class="pub-ba-controls">
                        <label>Tỷ lệ so sánh (<strong data-pub-ba-pct>${cur.split}%</strong>):</label>
                        <input type="range" min="5" max="95" value="${cur.split}" data-pub-ba-range aria-label="Thanh trượt so sánh Trước và Sau" style="accent-color:${accent}">
                    </div>` : ''}
                </div>
            </section>`;
        }

        if (block.type === 'stats') {
            const metrics = Array.isArray(block.metrics) && block.metrics.length ? block.metrics.slice(0, 6) : [
                { v: '100%', l: 'Pháp lý & quy trình minh bạch' },
                { v: '24/7', l: 'Đội ngũ tư vấn đồng hành' },
                { v: '4.9 ★', l: 'Đánh giá từ khách hàng' },
                { v: '15 Phút', l: 'Phản hồi báo giá chi tiết' }
            ];
            return `<section id="section-stats" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content">
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    ${imgSrc ? `<img class="block-img" style="max-height:300px" src="${escapeHtml(imgSrc)}" alt="${escapeHtml(block.heading)}">` : ''}
                    <div class="card-grid-4">${metrics.map(m => `<div class="feat-card" style="text-align:center"><div class="listing-price" style="color:${accent};font-size:1.45rem">${escapeHtml(m?.v || '')}</div><p style="font-weight:600">${escapeHtml(m?.l || '')}</p></div>`).join('')}</div>
                </div>
            </section>`;
        }

        if (block.type === 'pricing') {
            const items = Array.isArray(block.items) && block.items.length ? block.items.slice(0, 6) : [
                { title: 'Gói Cơ bản', price: '990.000đ', meta: 'Đầy đủ tính năng khởi tạo nhanh', tag: 'Tiết kiệm', cta: 'Chọn gói' },
                { title: 'Gói Chuyên nghiệp', price: '2.490.000đ', meta: 'Ưu tiên hỗ trợ & tùy biến thương hiệu', tag: 'Khuyên dùng', cta: 'Đăng ký ngay' },
                { title: 'Gói Doanh nghiệp', price: 'Liên hệ', meta: 'Giải pháp may đo riêng theo quy mô', tag: 'Enterprise', cta: 'Nhận báo giá' }
            ];
            return `<section id="section-pricing" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content">
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    <div class="card-grid-3">${items.map((it, idx) => `<div class="feat-card" style="background:#fff;display:flex;flex-direction:column;gap:.55rem;${idx === 1 ? `border-color:${accent};box-shadow:0 10px 24px rgba(15,23,42,.1)` : ''}">
                        ${it?.tag ? `<span class="eyebrow" style="margin:0;align-self:flex-start;background:${accent}18;color:${accent};border-color:${accent}33">${escapeHtml(it.tag)}</span>` : ''}
                        <h3>${escapeHtml(it?.title || '')}</h3>
                        <div class="listing-price" style="color:${accent};font-size:1.3rem">${escapeHtml(it?.price || '')}</div>
                        <p style="flex:1">${escapeHtml(it?.meta || '')}</p>
                        <a href="#section-form" class="cta-btn" style="background:${idx === 1 ? accent : '#0f172a'};text-align:center">${escapeHtml(it?.cta || block.cta || 'Chọn gói')}</a>
                    </div>`).join('')}</div>
                </div>
            </section>`;
        }

        if (block.type === 'testimonials') {
            const items = Array.isArray(block.items) && block.items.length ? block.items.slice(0, 6) : [
                { name: 'Chị Minh Anh', role: 'Khách hàng xác thực', quote: 'Quy trình tư vấn minh bạch, hình ảnh thực tế và tiến độ đúng như cam kết.' },
                { name: 'Anh Quốc Bảo', role: 'Nhà đầu tư', quote: 'Thông tin bảng giá và phương án tài chính rõ ràng, giúp gia đình chốt quyết định rất nhanh.' },
                { name: 'Chị Thu Hằng', role: 'Cư dân', quote: 'Môi trường sống xanh, tiện ích đầy đủ và đội ngũ hỗ trợ tận tâm.' }
            ];
            return `<section id="section-testimonials" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content">
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    <div class="card-grid-3">${items.map(it => `<div class="feat-card" style="background:#fff">
                        <div style="color:${accent};font-size:.9rem;margin-bottom:.4rem">★★★★★</div>
                        <p style="font-style:italic;margin-bottom:.7rem">“${escapeHtml(it?.quote || it?.desc || '')}”</p>
                        <strong style="display:block;font-size:.92rem">${escapeHtml(it?.name || it?.title || '')}</strong>
                        ${it?.role ? `<span style="font-size:.78rem;color:#64748b">${escapeHtml(it.role)}</span>` : ''}
                    </div>`).join('')}</div>
                </div>
            </section>`;
        }

        if (block.type === 'faq') {
            const qs = String(block.subtitle || '').split('•').map(s => s.trim()).filter(Boolean);
            const list = qs.length >= 2 ? qs : [
                'Chính sách giá và ưu đãi thanh toán hiện tại áp dụng đến khi nào?',
                'Tôi có thể đặt lịch xem thực tế / nhận mẫu thử trước khi quyết định không?',
                'Quy trình hỗ trợ, bảo hành và xuất hóa đơn được thực hiện như thế nào?'
            ];
            return `<section id="section-faq" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content">
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    <div style="display:grid;gap:.65rem;margin-top:1rem">${list.map(q => `<details style="background:#f8fafc;color:#0f172a;border:1px solid #e2e8f0;border-radius:10px;padding:.85rem 1rem"><summary style="cursor:pointer;font-weight:700;font-size:.94rem">${escapeHtml(q)}</summary><p style="margin:.6rem 0 0;font-size:.88rem;color:#475569">Vui lòng để lại thông tin tại biểu mẫu bên dưới để chuyên viên phụ trách gửi tài liệu chi tiết trong 15 phút.</p></details>`).join('')}</div>
                </div>
            </section>`;
        }

        if (block.type === 'loan') {
            const def = block.loanDefaults || { priceBillion: 4.85, downPercent: 30, ratePercent: 7.5, years: 20 };
            const price = Math.max(1, Number(def.priceBillion) || 4.85);
            const downPct = Math.min(70, Math.max(20, Number(def.downPercent) || 30));
            const loanPct = Math.min(80, Math.max(30, 100 - downPct));
            const rateYr = Math.min(20, Math.max(0, Number(def.ratePercent) || 7.5));
            const yrs = Math.min(30, Math.max(5, Number(def.years) || 20));
            const loanAmt = price * (loanPct / 100);
            const ownAmt = price - loanAmt;
            const months = yrs * 12;
            const r = (rateYr / 100) / 12;
            const avgPrincipalM = (loanAmt * 1000) / months;
            const firstMonthM = avgPrincipalM + (loanAmt * 1000) * r;
            const lastMonthM = avgPrincipalM + avgPrincipalM * r;
            const totalInterestB = (loanAmt * r * (months + 1)) / 2;
            return `<section id="section-loan" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content" data-loan-calc>
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    <div class="loan-grid">
                        <div class="loan-controls-stack">
                            <div class="loan-slider-group">
                                <div class="loan-slider-head">
                                    <label>Giá trị bất động sản (tỷ VNĐ)</label>
                                    <strong data-loan-lbl="price" style="color:${accent}">${price.toFixed(1).replace('.', ',')} tỷ VNĐ</strong>
                                </div>
                                <input type="range" min="1" max="50" step="0.1" value="${price.toFixed(1)}" data-loan-field="price" style="accent-color:${accent}">
                                <div class="loan-range-scale"><span>1 tỷ</span><span>25 tỷ</span><span>50 tỷ</span></div>
                            </div>
                            <div class="loan-slider-group">
                                <div class="loan-slider-head">
                                    <label>Tỷ lệ vay ngân hàng (%)</label>
                                    <strong data-loan-lbl="ratio" style="color:${accent}">${loanPct}% (Trả trước ${100 - loanPct}%)</strong>
                                </div>
                                <input type="range" min="30" max="80" step="5" value="${loanPct}" data-loan-field="ratio" style="accent-color:${accent}">
                                <div class="loan-range-scale"><span>Vay 30%</span><span>55%</span><span>Vay 80%</span></div>
                            </div>
                            <div class="loan-subgrid">
                                <div class="loan-field">
                                    <label>Thời hạn vay (năm)</label>
                                    <select data-loan-field="years">
                                        ${[5, 10, 15, 20, 25, 30].map(y => `<option value="${y}"${y === yrs ? ' selected' : ''}>${y} năm</option>`).join('')}
                                    </select>
                                </div>
                                <div class="loan-field">
                                    <label>Lãi suất ước tính (%/năm)</label>
                                    <input type="number" step="0.1" min="0" max="20" value="${rateYr.toFixed(1)}" data-loan-field="rate">
                                </div>
                                <div class="loan-field loan-field-full">
                                    <label>Phương thức trả nợ</label>
                                    <select data-loan-field="method">
                                        <option value="reducing" selected>Dư nợ giảm dần (phổ biến nhất)</option>
                                        <option value="equal">Trả góp đều hàng tháng</option>
                                    </select>
                                </div>
                            </div>
                        </div>
                        <div class="loan-result" style="background:#0f2440;color:#fff">
                            <div>
                                <div style="font-size:.74rem;opacity:.8;text-transform:uppercase;letter-spacing:.06em">Kết quả dự tính hàng tháng</div>
                                <strong class="loan-monthly" data-loan-out="monthly" style="color:${accent}">${firstMonthM.toFixed(1).replace('.', ',')} triệu / tháng</strong>
                                <div data-loan-out="monthlySub" style="font-size:.8rem;color:rgba(255,255,255,.78);margin-top:.25rem">Tháng đầu • giảm dần còn ${lastMonthM.toFixed(1).replace('.', ',')} triệu ở tháng cuối</div>
                            </div>
                            <div class="loan-kpi-grid">
                                <div class="loan-kpi"><span>Vốn tự có ban đầu</span><strong data-loan-out="own">${ownAmt.toFixed(2).replace('.', ',')} tỷ</strong></div>
                                <div class="loan-kpi"><span>Số tiền ngân hàng vay</span><strong data-loan-out="loan">${loanAmt.toFixed(2).replace('.', ',')} tỷ</strong></div>
                                <div class="loan-kpi"><span>Gốc trả hàng tháng (TB)</span><strong data-loan-out="principal">${avgPrincipalM.toFixed(1).replace('.', ',')} tr</strong></div>
                                <div class="loan-kpi"><span>Tổng lãi dự kiến</span><strong data-loan-out="interest">${totalInterestB.toFixed(2).replace('.', ',')} tỷ</strong></div>
                            </div>
                            ${block.cta ? `<a href="#section-form" class="cta-btn" style="background:${accent};text-align:center">${escapeHtml(block.cta)}</a>` : ''}
                            <div style="font-size:.72rem;color:rgba(255,255,255,.68)">* Ước tính theo thông số đã kéo chọn; lịch trả gốc &amp; lãi thực tế theo thỏa thuận ngân hàng.</div>
                        </div>
                    </div>
                </div>
            </section>`;
        }

        if (block.type === 'floorplan' && Array.isArray(block.plans) && block.plans.length) {
            return `<section id="section-floorplan" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content">
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    <div class="card-grid-3">${block.plans.slice(0, 6).map(p => {
                        const pImg = normalizeStudioImg(p?.image);
                        return `<article class="listing-card">
                            ${pImg ? `<div class="listing-img"><img src="${escapeHtml(pImg)}" alt="${escapeHtml(p?.title || '')}"><span class="listing-tag" style="background:${accent}">${escapeHtml(p?.area || '')}</span></div>` : ''}
                            <div class="listing-body">
                                <h3>${escapeHtml(p?.title || '')}</h3>
                                <div class="listing-price" style="color:${accent}">${escapeHtml(p?.price || '')}</div>
                                <p>${escapeHtml(p?.specs || '')}</p>
                            </div>
                        </article>`;
                    }).join('')}</div>
                </div>
            </section>`;
        }

        if (block.type === 'location') {
            const distances = Array.isArray(block.distances) ? block.distances.slice(0, 6) : [];
            return `<section id="section-location" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content form-split">
                    ${imgSrc ? `<img class="block-img" style="margin:0;height:260px" src="${escapeHtml(imgSrc)}" alt="${escapeHtml(block.heading)}">` : ''}
                    <div>
                        ${badgeHtml}
                        <${heading}>${escapeHtml(block.heading)}</${heading}>
                        ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                        ${distances.length ? `<ul class="bullet-list">${distances.map(d => `<li><strong style="color:${accent}">${escapeHtml(d?.time || '')}</strong> — ${escapeHtml(d?.place || '')}</li>`).join('')}</ul>` : ''}
                        ${block.cta ? `<p style="margin-top:1.2rem"><a href="#section-form" class="cta-btn" style="background:${accent};text-decoration:none">${escapeHtml(block.cta)}</a></p>` : ''}
                    </div>
                </div>
            </section>`;
        }

        if (block.type === 'api_code' && Array.isArray(block.snippets) && block.snippets.length) {
            const first = block.snippets[0];
            return `<section id="section-api-code" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content">
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    <pre style="background:#020617;color:#e2e8f0;padding:1rem;border-radius:10px;overflow-x:auto;font-size:.86rem">${escapeHtml(first?.code || '')}</pre>
                </div>
            </section>`;
        }

        if (block.type === 'booking') {
            const slots = Array.isArray(block.slots) ? block.slots.slice(0, 8) : ['09:30', '11:00', '13:30', '15:00'];
            return `<section id="section-booking" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content" data-booking-group>
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    <div style="display:flex;gap:.6rem;flex-wrap:wrap;margin:1rem 0">${slots.map((s, idx) => `<button type="button" class="slot-btn${idx === 1 ? ' active' : ''}" data-slot-btn="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join('')}</div>
                    <div style="font-size:.86rem;margin-bottom:.8rem;color:${subColor}">Khung giờ đang chọn: <strong data-slot-selected style="color:${accent}">${escapeHtml(slots[1] || slots[0])}</strong></div>
                    ${block.cta ? `<a href="#section-form" class="cta-btn" style="background:${accent}">${escapeHtml(block.cta)}</a>` : ''}
                </div>
            </section>`;
        }

        if (block.type === 'case_study' && Array.isArray(block.cases) && block.cases.length) {
            return `<section id="section-case-study" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content">
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    <div class="card-grid-3">${block.cases.slice(0, 6).map(c => `<div class="feat-card"><div class="listing-price" style="color:${accent}">${escapeHtml(c?.metric || '')}</div><h3>${escapeHtml(c?.client || '')}</h3><p>${escapeHtml(c?.detail || '')}</p></div>`).join('')}</div>
                </div>
            </section>`;
        }

        if (block.type === 'workflow' && Array.isArray(block.steps) && block.steps.length) {
            return `<section id="section-workflow" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content">
                    ${badgeHtml}
                    <${heading}>${escapeHtml(block.heading)}</${heading}>
                    ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                    <div class="card-grid-4">${block.steps.slice(0, 6).map(s => `<div class="feat-card"><div class="listing-price" style="color:${accent}">${escapeHtml(s?.step || '')}</div><h3>${escapeHtml(s?.title || '')}</h3><p>${escapeHtml(s?.desc || '')}</p></div>`).join('')}</div>
                </div>
            </section>`;
        }

        if (block.type === 'form') {
            const bullets = Array.isArray(block.bullets) ? block.bullets.slice(0, 5) : [];
            const fields = Array.isArray(block.fields) && block.fields.length ? block.fields.slice(0, 4) : ['Họ và tên', 'Số điện thoại / Zalo', 'Nhu cầu quan tâm'];
            return `<section id="section-form" style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
                <div class="content form-split">
                    <div>
                        ${badgeHtml}
                        <${heading}>${escapeHtml(block.heading)}</${heading}>
                        ${block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                        ${bullets.length ? `<ul class="bullet-list">${bullets.map(bl => `<li>✓ ${escapeHtml(bl)}</li>`).join('')}</ul>` : ''}
                    </div>
                    <form class="form-card" data-published-form>
                        <strong>Đăng ký nhận tư vấn</strong>
                        ${fields.map((f, idx) => `<input class="real-input" type="${idx === 1 ? 'tel' : 'text'}" required placeholder="${escapeHtml(f)}" aria-label="${escapeHtml(f)}">`).join('')}
                        <button type="submit" class="cta-btn" style="background:${accent};border:none;cursor:pointer;text-align:center">${escapeHtml(block.cta || 'Gửi thông tin ngay')}</button>
                        <div class="form-status" data-form-status hidden></div>
                    </form>
                </div>
            </section>`;
        }

        return `<section style="background:${block.bg};color:${textColor};padding-block:${block.pad}">
            <div class="content">
                ${badgeHtml}
                <${heading}>${escapeHtml(block.heading)}</${heading}>
                ${!compactHeader && block.subtitle ? `<p style="color:${subColor}">${escapeHtml(block.subtitle)}</p>` : ''}
                ${!compactHeader && imgSrc ? `<img class="block-img" src="${escapeHtml(imgSrc)}" alt="${escapeHtml(block.heading)}">` : ''}
                ${!compactHeader && block.cta ? `<p class="cta-label"><a href="${resolvePhoneOrForm(block.cta)}" class="cta-btn" style="background:${accent};text-decoration:none">${escapeHtml(block.cta)}</a></p>` : ''}
            </div>
        </section>`;
    }).join('');
    return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title><style>
html{scroll-behavior:smooth}
*{box-sizing:border-box}body{margin:0;font:1rem/1.6 system-ui,-apple-system,sans-serif;color:#0f172a}section{border-bottom:1px solid rgba(148,163,184,0.22);scroll-margin-top:20px}
.content{max-width:72rem;margin:auto;padding-inline:clamp(1rem,5vw,3rem);overflow-wrap:anywhere}
h1,h2,h3,p{margin:0 0 .7rem}h1{font-size:clamp(1.9rem,4vw,3.1rem);line-height:1.15;font-weight:900}h2{font-size:clamp(1.35rem,2.6vw,2rem);font-weight:800;line-height:1.25}
.eyebrow{display:inline-block;font-size:.72rem;font-weight:800;letter-spacing:.08em;text-transform:uppercase;padding:.28rem .7rem;border-radius:999px;border:1px solid;margin-bottom:.75rem}
.nav-row{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap}.brand-name{display:inline-flex;align-items:center;gap:.55rem;font-weight:900;letter-spacing:.03em}.brand-dot{width:28px;height:28px;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;color:#fff;font-size:.82rem}.nav-links{display:flex;gap:1.1rem;flex-wrap:wrap;font-size:.88rem;opacity:.9}.nav-links a{color:inherit;text-decoration:none;transition:opacity .15s ease;cursor:pointer}.nav-links a:hover{opacity:1;text-decoration:underline}
.hero-sec{position:relative;overflow:hidden}.hero-bg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.hero-scrim{position:absolute;inset:0;background:linear-gradient(95deg,rgba(15,23,42,.88),rgba(15,23,42,.64) 60%,rgba(15,23,42,.36))}.hero-inner{position:relative;z-index:2}.lead{max-width:42rem;font-size:1.05rem;opacity:.92}
.hero-actions{display:flex;gap:.75rem;flex-wrap:wrap;margin-top:1.1rem}.cta-btn{display:inline-block;padding:.65rem 1.2rem;border-radius:8px;color:#fff;font-weight:700;font-size:.9rem;text-decoration:none;cursor:pointer;transition:transform .15s ease,opacity .15s ease}.cta-btn:hover{opacity:.92;transform:translateY(-1px)}.cta-ghost{display:inline-block;padding:.65rem 1.2rem;border-radius:8px;border:1.5px solid rgba(255,255,255,.45);color:#fff;font-weight:700;font-size:.9rem;background:rgba(255,255,255,.12);text-decoration:none;cursor:pointer;transition:background .15s ease,transform .15s ease}.cta-ghost:hover{background:rgba(255,255,255,.24);transform:translateY(-1px)}
.metrics-strip{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:.8rem;margin-top:1.6rem;padding:1rem 1.2rem;border-radius:12px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.22)}.metrics-strip strong{display:block;font-size:1.25rem;font-weight:900}.metrics-strip span{font-size:.8rem;opacity:.86}
.card-grid-3{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:1rem;margin-top:1.2rem}.card-grid-4{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:1rem;margin-top:1.2rem}
.listing-card{background:#fff;color:#0f172a;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;box-shadow:0 4px 14px rgba(15,23,42,.06)}.listing-img{position:relative;height:185px}.listing-img img{width:100%;height:100%;object-fit:cover;display:block}.listing-tag{position:absolute;top:10px;left:10px;color:#fff;font-size:.72rem;font-weight:800;padding:.2rem .6rem;border-radius:999px}.listing-body{padding:1rem}.listing-body h3{font-size:1rem;font-weight:800;margin-bottom:.3rem}.listing-price{font-size:1.1rem;font-weight:900;margin-bottom:.3rem}.listing-body p{font-size:.86rem;color:#64748b;margin:0}
.feat-card{background:#f8fafc;color:#0f172a;border:1px solid #e2e8f0;border-radius:12px;padding:1.1rem}.feat-card h3{font-size:.98rem;font-weight:800}.feat-card p{font-size:.86rem;color:#475569;margin:0}
.gal-card{margin:0;position:relative;height:210px;border-radius:12px;overflow:hidden}.gal-card img{width:100%;height:100%;object-fit:cover;display:block}.gal-card figcaption{position:absolute;inset:auto 0 0 0;padding:1.4rem .9rem .75rem;background:linear-gradient(180deg,transparent,rgba(15,23,42,.86));color:#fff;font-size:.86rem;font-weight:700}
.form-split{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:1.5rem;align-items:center}.bullet-list{list-style:none;padding:0;margin:1rem 0 0;display:grid;gap:.5rem;font-size:.92rem}.form-card{background:#fff;color:#0f172a;padding:1.25rem;border-radius:12px;display:grid;gap:.7rem;box-shadow:0 12px 28px rgba(15,23,42,.16)}.mock-input{background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:.65rem .8rem;font-size:.86rem;color:#64748b}
.block-img{width:100%;max-height:420px;object-fit:cover;border-radius:12px;margin:0 0 1rem;display:block}
.site-pages-nav{border-bottom:1px solid #e2e8f0;background:#fff}.site-pages-nav .content{display:flex;flex-wrap:wrap;gap:.25rem 1rem;padding-block:.6rem}
.site-pages-nav a{display:inline-flex;align-items:center;min-height:40px;color:#1d4ed8;padding:.25rem}.site-pages-nav a[aria-current=page]{color:#09090b;font-weight:700;text-decoration:none}
.cta-label{margin-top:.6rem}
.loan-grid{display:grid;grid-template-columns:1.1fr .9fr;gap:1.25rem;align-items:stretch;margin-top:1.2rem}
.loan-controls-stack{background:#fff;color:#0f172a;border:1px solid #e2e8f0;border-radius:14px;padding:1.25rem;display:flex;flex-direction:column;gap:1rem;box-shadow:0 4px 14px rgba(15,23,42,.05)}
.loan-slider-head{display:flex;justify-content:space-between;align-items:center;gap:.5rem;margin-bottom:.35rem;font-size:.84rem;font-weight:700;color:#334155}
.loan-slider-group input[type=range]{width:100%;height:6px;cursor:pointer}
.loan-range-scale{display:flex;justify-content:space-between;font-size:.72rem;color:#94a3b8;margin-top:.2rem}
.loan-subgrid{display:grid;grid-template-columns:1fr 1fr;gap:.85rem}
.loan-field-full{grid-column:1 / -1}
.loan-field label{display:block;font-size:.78rem;font-weight:700;color:#475569;margin-bottom:.35rem}
.loan-field input,.loan-field select{width:100%;padding:.6rem .75rem;border:1px solid #cbd5e1;border-radius:8px;font-size:.9rem;font-weight:700;color:#0f172a;background:#f8fafc;font-family:inherit}
.loan-result{border-radius:14px;padding:1.35rem;display:flex;flex-direction:column;justify-content:space-between;gap:1rem;box-shadow:0 14px 32px rgba(15,23,42,.18)}
.loan-monthly{display:block;font-size:1.85rem;font-weight:900;line-height:1.15;margin-top:.25rem}
.loan-kpi-grid{display:grid;grid-template-columns:1fr 1fr;gap:.7rem}
.loan-kpi{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.14);border-radius:10px;padding:.75rem .85rem}
.loan-kpi span{display:block;font-size:.72rem;color:rgba(255,255,255,.76);margin-bottom:.2rem}
.loan-kpi strong{font-size:1.02rem;font-weight:800;color:#fff}
.real-input{width:100%;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:.68rem .85rem;font-size:.9rem;color:#0f172a;font-family:inherit}
.form-status{padding:.65rem .8rem;border-radius:8px;background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;font-size:.84rem;font-weight:700}
.slot-btn{padding:.55rem 1rem;border-radius:8px;border:1.5px solid #cbd5e1;background:#fff;color:#0f172a;font-weight:700;cursor:pointer;font-family:inherit}
.slot-btn.active{background:#0f2440;color:#fff;border-color:#0f2440}
.pub-chip-bar{display:flex;gap:.5rem;flex-wrap:wrap;margin:.9rem 0 1rem}
.pub-chip{padding:.42rem .9rem;border-radius:999px;border:1px solid #cbd5e1;background:#fff;color:#0f172a;font-size:.82rem;font-weight:700;cursor:pointer;font-family:inherit;min-height:36px}
.pub-chip.active{background:#2563eb;border-color:#2563eb;color:#fff}
.pub-gal-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1rem;margin-top:1rem}
.pub-gal-masonry{column-count:3;column-gap:1rem;margin-top:1rem}
.pub-gal-masonry .pub-gal-card{display:block;break-inside:avoid;margin-bottom:1rem;height:auto}
.pub-gal-masonry .pub-gal-card img{height:auto;aspect-ratio:4/3}
.pub-gal-masonry .pub-gal-card:nth-child(2n) img{aspect-ratio:3/4}
.pub-gal-carousel-wrap{position:relative;margin-top:1rem}
.pub-carousel-nav{display:flex;justify-content:flex-end;gap:.45rem;margin-bottom:.65rem}
.pub-carousel-btn{width:36px;height:36px;border-radius:50%;border:1px solid #cbd5e1;background:#fff;color:#0f172a;font-size:1.15rem;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.pub-gal-carousel{display:flex;gap:.9rem;overflow-x:auto;scroll-snap-type:x mandatory;-webkit-overflow-scrolling:touch;padding-bottom:.5rem}
.pub-gal-carousel .pub-gal-card{flex:0 0 280px;scroll-snap-align:start;height:210px}
.pub-gal-card{position:relative;display:block;height:215px;border-radius:12px;overflow:hidden;text-decoration:none;color:#fff;background:#0f172a}
.pub-gal-card[hidden]{display:none}
.pub-gal-card img{width:100%;height:100%;object-fit:cover;display:block}
.pub-gal-badge{position:absolute;top:10px;left:10px;padding:.2rem .58rem;border-radius:999px;background:rgba(15,23,42,.78);color:#fff;font-size:.7rem;font-weight:700}
.pub-gal-zoom{position:absolute;top:10px;right:10px;width:28px;height:28px;border-radius:50%;background:rgba(15,23,42,.72);color:#fff;display:inline-flex;align-items:center;justify-content:center;font-weight:900;font-size:.95rem}
.pub-gal-cap{position:absolute;inset:auto 0 0 0;padding:1.4rem .85rem .7rem;background:linear-gradient(180deg,transparent,rgba(15,23,42,.88));font-size:.84rem;font-weight:700;line-height:1.35}
.pub-video-featured{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(0,1fr);gap:1rem;margin-top:1rem;align-items:start}
.pub-video-grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem;margin-top:1rem}
.pub-video-card{background:#fff;color:#0f172a;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;box-shadow:0 4px 14px rgba(15,23,42,.06)}
.pub-video-poster{position:relative;aspect-ratio:16/9;background:#020617;overflow:hidden}
.pub-video-poster img,.pub-video-poster video{width:100%;height:100%;object-fit:cover;display:block}
.pub-play-btn{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:54px;height:54px;border-radius:50%;border:2px solid rgba(255,255,255,.85);background:rgba(15,23,42,.78);color:#fff;font-size:1.15rem;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.pub-dur{position:absolute;right:10px;bottom:10px;padding:.18rem .5rem;border-radius:6px;background:rgba(2,6,23,.82);color:#fff;font-size:.72rem;font-weight:700}
.pub-video-meta{padding:1rem;display:flex;flex-direction:column;gap:.45rem}
.pub-video-meta h3{font-size:1rem;font-weight:800;line-height:1.35;margin:0}
.pub-meta-tag{font-size:.75rem;font-weight:700}
.pub-action-slot{margin-top:.25rem}
.pub-video-list{display:flex;flex-direction:column;gap:.65rem}
.pub-video-item{display:flex;gap:.75rem;align-items:center;text-align:left;padding:.55rem;border-radius:10px;border:1px solid #e2e8f0;background:#fff;color:#0f172a;cursor:pointer;font-family:inherit;width:100%}
.pub-video-item.active{border-color:#2563eb;background:#eff6ff}
.pub-video-thumb{flex:0 0 92px;height:58px;border-radius:7px;overflow:hidden;background:#0f172a;display:block}
.pub-video-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.pub-video-item-txt{min-width:0;display:flex;flex-direction:column;gap:.2rem}
.pub-video-item-txt small{font-size:.7rem;font-weight:700}
.pub-video-item-txt strong{font-size:.84rem;line-height:1.35}
.pub-shorts-rail{display:flex;gap:.9rem;overflow-x:auto;scroll-snap-type:x mandatory;-webkit-overflow-scrolling:touch;padding-bottom:.65rem;margin-top:1rem}
.pub-short-card{flex:0 0 210px;scroll-snap-align:start;background:#fff;color:#0f172a;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 6px 18px rgba(15,23,42,.08)}
.pub-short-poster{position:relative;aspect-ratio:9/16;background:#020617;overflow:hidden;display:block;text-decoration:none;color:#fff}
.pub-short-poster img,.pub-short-poster video{width:100%;height:100%;object-fit:cover;display:block}
.pub-short-overlay{position:absolute;inset:auto 0 0 0;padding:2rem .75rem .75rem;background:linear-gradient(180deg,transparent,rgba(2,6,23,.92));display:flex;flex-direction:column;gap:.4rem}
.pub-short-overlay strong{font-size:.84rem;line-height:1.3}
.pub-short-pill{display:inline-block;align-self:flex-start;padding:.24rem .6rem;border-radius:999px;background:rgba(37,99,235,.92);color:#fff;font-size:.7rem;font-weight:700}
.pub-short-cta{display:flex;justify-content:space-between;align-items:center;padding:.7rem .85rem;font-size:.82rem;font-weight:800;color:#0f172a;text-decoration:none;border-top:1px solid #e2e8f0;background:#f8fafc}
.pub-doc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:1rem;margin-top:1rem}
.pub-doc-card{background:#fff;color:#0f172a;border:1px solid #e2e8f0;border-radius:12px;padding:1.05rem;display:flex;flex-direction:column;gap:.65rem;box-shadow:0 4px 14px rgba(15,23,42,.05)}
.pub-doc-head{display:flex;gap:.75rem;align-items:flex-start}
.pub-doc-badge{flex:0 0 42px;height:42px;border-radius:10px;background:#fee2e2;color:#b91c1c;font-weight:900;font-size:.74rem;display:inline-flex;align-items:center;justify-content:center}
.pub-doc-badge.is-img{background:#dbeafe;color:#1d4ed8}
.pub-doc-title-wrap{min-width:0;flex:1}
.pub-doc-title-wrap h3{font-size:.94rem;font-weight:800;line-height:1.35;margin:0 0 .2rem}
.pub-doc-title-wrap span{font-size:.75rem;color:#64748b;font-weight:700}
.pub-doc-desc{font-size:.82rem;color:#475569;margin:0;line-height:1.5;flex:1}
.pub-doc-actions{display:flex;gap:.55rem;flex-wrap:wrap;margin-top:.2rem}
.pub-btn-sec{display:inline-flex;align-items:center;justify-content:center;padding:.45rem .85rem;border-radius:8px;border:1px solid #cbd5e1;background:#f8fafc;color:#0f172a;font-size:.82rem;font-weight:700;text-decoration:none}
.pub-btn-sm{padding:.48rem .9rem;font-size:.82rem}
.pub-info-note{margin-top:.9rem;padding:.75rem .95rem;border-radius:10px;background:#fef3c7;border:1px solid #fcd34d;color:#78350f;font-size:.82rem}
.pub-bad-note{display:inline-block;font-size:.78rem;font-weight:700;color:#dc2626}
.pub-tour-stage{position:relative;height:360px;border-radius:14px;overflow:hidden;background:#020617;margin-top:.85rem}
.pub-tour-stage img{width:100%;height:100%;object-fit:cover;display:block}
.pub-tour-hud{position:absolute;inset:0;padding:1.1rem;display:flex;flex-direction:column;justify-content:space-between;background:linear-gradient(180deg,rgba(2,6,23,.45),rgba(2,6,23,.18) 45%,rgba(2,6,23,.88));color:#fff}
.pub-tour-badge{align-self:flex-start;padding:.3rem .75rem;border-radius:999px;background:rgba(15,23,42,.82);border:1px solid rgba(255,255,255,.22);font-size:.76rem;font-weight:700}
.pub-tour-foot{display:flex;justify-content:space-between;align-items:flex-end;gap:1rem;flex-wrap:wrap}
.pub-tour-foot strong{display:block;font-size:1.1rem;font-weight:800;margin-bottom:.2rem}
.pub-tour-foot p{margin:0;font-size:.82rem;color:#cbd5e1}
.pub-ba-stage{position:relative;aspect-ratio:16/9;max-height:440px;width:100%;border-radius:14px;overflow:hidden;background:#0f172a;margin-top:.85rem;touch-action:pan-y;user-select:none;cursor:ew-resize}
.pub-ba-stage:focus-visible{outline:3px solid #2563eb;outline-offset:3px}
.pub-ba-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;pointer-events:none}
.pub-ba-before{position:absolute;inset:0;overflow:hidden;pointer-events:none}
.pub-ba-divider{position:absolute;top:0;bottom:0;width:3px;background:#fff;transform:translateX(-50%);box-shadow:0 0 12px rgba(0,0,0,.45);pointer-events:none}
.pub-ba-knob{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:38px;height:38px;border-radius:50%;background:#fff;color:#0f172a;font-weight:900;display:inline-flex;align-items:center;justify-content:center;box-shadow:0 4px 14px rgba(0,0,0,.35)}
.pub-ba-tag{position:absolute;top:12px;padding:.24rem .68rem;border-radius:999px;background:rgba(15,23,42,.8);color:#fff;font-size:.74rem;font-weight:700;pointer-events:none}
.pub-ba-tag.left{left:12px}.pub-ba-tag.right{right:12px}
.pub-ba-controls{display:flex;align-items:center;gap:.85rem;margin-top:.75rem;flex-wrap:wrap}
.pub-ba-controls label{font-size:.84rem;font-weight:700}
.pub-ba-controls input[type=range]{flex:1;min-width:180px;height:8px;cursor:pointer}
.pub-lb-bg{position:fixed;inset:0;z-index:9999;background:rgba(2,6,23,.86);display:none;align-items:center;justify-content:center;padding:1rem}
.pub-lb-bg.open{display:flex}
.pub-lb-box{width:100%;max-width:920px;background:#0f172a;color:#fff;border-radius:14px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,.5)}
.pub-lb-box img{width:100%;max-height:70vh;object-fit:contain;background:#020617;display:block}
.pub-lb-bar{display:flex;justify-content:space-between;align-items:center;gap:.85rem;flex-wrap:wrap;padding:.9rem 1.1rem}
.pub-lb-meta{font-size:.76rem;color:#93c5fd;font-weight:700;margin-bottom:.15rem}
.pub-lb-btns{display:flex;gap:.5rem;flex-wrap:wrap}
.pub-lb-btns button{padding:.45rem .85rem;border-radius:8px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.1);color:#fff;font-weight:700;cursor:pointer;font-family:inherit}
.pub-lb-btns button[data-pub-lb-close]{background:#2563eb;border-color:#2563eb}
@media(max-width:860px){.pub-gal-grid,.pub-video-featured,.pub-video-grid-2{grid-template-columns:repeat(2,minmax(0,1fr))}.pub-video-featured{grid-template-columns:1fr}.pub-gal-masonry{column-count:2}}
@media(max-width:760px){.loan-grid,.loan-subgrid,.loan-kpi-grid{grid-template-columns:1fr}}
@media(max-width:560px){.pub-gal-grid,.pub-video-grid-2{grid-template-columns:1fr}.pub-gal-masonry{column-count:1}.pub-gal-carousel .pub-gal-card{flex:0 0 82vw}.pub-short-card{flex:0 0 176px}.pub-tour-stage{height:290px}}
</style><link rel="icon" type="image/png" href="/assets/bestsell-favicon.png"></head><body>${navigation}<main>${sections}</main>${blocks.some(b => b.type === 'gallery') ? `<div class="pub-lb-bg" id="pubLightbox" role="dialog" aria-modal="true" aria-label="Xem ảnh phóng to"><div class="pub-lb-box"><img id="pubLbImg" src="" alt=""><div class="pub-lb-bar"><div><div class="pub-lb-meta" id="pubLbMeta"></div><strong id="pubLbCap"></strong></div><div class="pub-lb-btns"><button type="button" data-pub-lb-prev aria-label="Ảnh trước">‹ Trước</button><button type="button" data-pub-lb-next aria-label="Ảnh sau">Sau ›</button><button type="button" data-pub-lb-close aria-label="Đóng">✕ Đóng</button></div></div></div></div>` : ''}<script defer src="/saas-ui/js/published-site.js"></script></body></html>`;
}


async function handleStudioApi(request, env, url) {
  // Quản lý bản sao lưu và khôi phục khi đổi mẫu hoặc trước khi xuất bản
  if (url.pathname.startsWith("/api/studio/backups/")) {
    const backupMatch = /^\/api\/studio\/backups\/([a-z]+)(\/restore)?$/.exec(url.pathname);
    if (backupMatch && pageLabels.has(backupMatch[1])) {
      const pageKey = backupMatch[1];
      const isRestore = Boolean(backupMatch[2]);
      if (request.method === "POST") {
        const csrfErr = requireSameOrigin(request, url);
        if (csrfErr) return csrfErr;
      }
      const session = await getAuthenticatedSession(request, env);
      if (!session) return errorResponse(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
      const membershipError = requireActiveStoreMembership(session);
      if (membershipError) return membershipError;
      if (session.role !== "tenant_owner") return errorResponse(403, "FORBIDDEN_ROLE", "Chỉ chủ cửa hàng có quyền quản lý bản sao lưu.");
      const targetStoreId = session.store_id;

      // 1. GET: Lấy danh sách các bản sao lưu
      if (request.method === "GET") {
        const { results } = await env.DB.prepare(
          "SELECT id, store_id, page_key, trigger_type, label, length(blocks_json) as size, created_at FROM staging_studio_backups WHERE store_id = ? AND page_key = ? ORDER BY created_at DESC LIMIT 20"
        ).bind(targetStoreId, pageKey).all();
        return jsonResponse(200, { ok: true, storeId: targetStoreId, backups: results || [] });
      }

      // 2. POST /restore: Khôi phục bản sao lưu được chọn
      if (request.method === "POST" && isRestore) {
        const body = await request.json().catch(() => ({}));
        const backupId = body.backupId;
        if (!backupId) return errorResponse(400, "MISSING_BACKUP_ID", "Thiếu mã bản sao lưu cần khôi phục.");
        const row = await env.DB.prepare(
          "SELECT blocks_json FROM staging_studio_backups WHERE id = ? AND store_id = ? AND page_key = ?"
        ).bind(backupId, targetStoreId, pageKey).first();
        if (!row) return errorResponse(404, "BACKUP_NOT_FOUND", "Không tìm thấy bản sao lưu này.");
        const now = new Date().toISOString();
        await env.DB.prepare(
          "INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at) VALUES (?, ?, 'draft', ?, ?) " +
          "ON CONFLICT (store_id, page_key, revision_kind) DO UPDATE SET blocks_json = excluded.blocks_json, updated_at = excluded.updated_at"
        ).bind(targetStoreId, pageKey, row.blocks_json, now).run();
        return jsonResponse(200, { ok: true, message: "Đã khôi phục bản sao lưu thành công!", blocks: JSON.parse(row.blocks_json) });
      }

      // 3. POST: Tạo bản sao lưu mới (khi đổi mẫu, lưu nháp, xuất bản)
      if (request.method === "POST" && !isRestore) {
        const body = await request.json().catch(() => ({}));
        let blocks = body.blocks;
        if (!Array.isArray(blocks) || !blocks.length) {
          const cur = await env.DB.prepare("SELECT blocks_json FROM staging_studio_pages WHERE store_id = ? AND page_key = ? AND revision_kind = 'draft'").bind(targetStoreId, pageKey).first();
          if (cur) blocks = JSON.parse(cur.blocks_json);
        }
        if (!Array.isArray(blocks) || !blocks.length) {
          return errorResponse(400, "NO_BLOCKS_TO_BACKUP", "Không có nội dung để sao lưu.");
        }
        const backupId = "bk_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
        const triggerType = body.trigger_type || "manual_backup";
        const label = body.label || ("Bản sao lưu " + new Date().toLocaleString("vi-VN"));
        const now = new Date().toISOString();
        await env.DB.prepare(
          "INSERT INTO staging_studio_backups (id, store_id, page_key, trigger_type, label, blocks_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
        ).bind(backupId, targetStoreId, pageKey, triggerType, label, JSON.stringify(blocks), now).run();
        return jsonResponse(200, { ok: true, id: backupId, label, message: "Đã tạo bản sao lưu an toàn." });
      }

      return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức không được hỗ trợ.");
    }
  }

  const route = /^\/api\/studio\/(draft|published)\/([a-z]+)$/.exec(url.pathname);
  if (!route || !pageLabels.has(route[2])) return errorResponse(404, "STUDIO_PAGE_NOT_FOUND", "Không tìm thấy trang.");
  const [, kind, page] = route;
  let session = await getAuthenticatedSession(request, env);

  // If GET/HEAD: Cho phép đọc cấu hình các khối của cửa hàng để Builder luôn nạp đúng dữ liệu người dùng đã nhập
  if (request.method === "GET" || request.method === "HEAD") {
    if (!session) return errorResponse(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
    const membershipError = requireActiveStoreMembership(session);
    if (membershipError) return membershipError;
    const targetStoreId = session.store_id;
    // Ưu tiên đọc bản yêu cầu (draft hoặc published)
    let row = await env.DB.prepare(
      "SELECT blocks_json FROM staging_studio_pages WHERE store_id = ? AND page_key = ? AND revision_kind = ?"
    ).bind(targetStoreId, page, kind).first();

    const result = row ? jsonResponse(200, { ok: true, storeId: targetStoreId, blocks: JSON.parse(row.blocks_json) })
      : errorResponse(404, "STUDIO_REVISION_NOT_FOUND", "Trang này chưa có bản lưu.");
    return request.method === "HEAD" ? new Response(null, { status: result.status, headers: result.headers }) : result;
  }

  if (!session) return errorResponse(401, "UNAUTHENTICATED", "Hãy đăng nhập chủ cửa hàng ở trang quản trị.");
  const memErr = requireActiveStoreMembership(session);
  if (memErr) return memErr;
  if (session.role !== "tenant_owner") return errorResponse(403, "FORBIDDEN_ROLE", "Chỉ chủ cửa hàng có quyền dùng Builder staging.");

  if (request.method !== "PUT") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  const csrfErr = requireSameOrigin(request, url);
  if (csrfErr) return csrfErr;
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return errorResponse(415, "UNSUPPORTED_MEDIA_TYPE", "Yêu cầu phải gửi Content-Type: application/json.");
  }
  if (!request.body) return errorResponse(400, "INVALID_JSON", "Thiếu nội dung trang.");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 2 * 1024 * 1024) {
      await reader.cancel();
      return errorResponse(413, "BODY_TOO_LARGE", "Nội dung trang quá lớn.");
    }
    parts.push(decoder.decode(value, { stream: true }));
  }
  parts.push(decoder.decode());
  let blocks;
  try {
    blocks = JSON.parse(parts.join(""))?.blocks;
  } catch {
    return errorResponse(400, "INVALID_JSON", "Dữ liệu JSON không hợp lệ.");
  }
  if (!validateBlocks(blocks) || (kind === "published" && !blocks.length)) {
    return errorResponse(400, "INVALID_BLOCKS", "Các khối nội dung không hợp lệ hoặc trang xuất bản đang trống.");
  }
  const trialError = await expiredPlanWriteError(env.DB, session.store_id);
  if (trialError) return trialError;
  await env.DB.prepare(
    "INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at) VALUES (?, ?, ?, ?, ?) " +
    "ON CONFLICT (store_id, page_key, revision_kind) DO UPDATE SET blocks_json = excluded.blocks_json, updated_at = excluded.updated_at"
  ).bind(session.store_id, page, kind, JSON.stringify(blocks), new Date().toISOString()).run();
  return jsonResponse(200, kind === "draft" ? { saved: true } : { url: "/sites/" + session.store_id + "/" + page });
}

async function handlePublishedStudioPage(request, env, path) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  }
  const [, store, page] = /^\/sites\/([a-z0-9-]+)\/([a-z]+)$/.exec(path) || [];
  const headers = applyCspHeader({ ...publicPageSecurityHeaders(env), "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }, env, "public");
  if (store && pageLabels.has(page)) {
    const { results } = await env.DB.prepare(
      "SELECT page_key, blocks_json FROM staging_studio_pages WHERE store_id = ? AND revision_kind = 'published'"
    ).bind(store).all();
    const current = results.find(row => row.page_key === page);
    if (current) {
      const files = new Set(results.map(row => row.page_key + "-published.json"));
      const body = request.method === "HEAD" ? null : renderPage(JSON.parse(current.blocks_json), page, files, store);
      return new Response(body, { headers });
    }
  }
  const missing = '<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Không tìm thấy trang | BestSell</title><h1>Trang này chưa được xuất bản</h1><a href="/saas-ui/">Về trang chủ BestSell</a></html>';
  return new Response(request.method === "HEAD" ? null : missing, { status: 404, headers });
}


const RESERVED_RE_SLUGS = new Set("admin api assets auth bds builder commerce docs favicon js mocvi orders pricing prototype quote saas-ui sites templates v2".split(" "));
const PUBLISH_ADDRESS_MODES = new Set(["subdirectory", "subdomain", "custom_domain"]);
const RESERVED_BESTSELL_SUBDOMAINS = new Set([
  ...RESERVED_RE_SLUGS,
  "www", "www1", "app", "mail", "smtp", "cdn", "help", "support", "status", "staging", "dev", "test",
  "beta", "static", "media", "blog", "demo", "bestsell", "ns1", "ns2", "ftp", "portal", "dashboard", "localhost"
]);
const RE_ID = /^[a-f0-9]{32}$/;
const RE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RE_STATUS = new Set(["Mới đăng ký", "Đã liên hệ", "Đã hẹn xem nhà mẫu", "Đã giữ chỗ / Chốt"]);
const RE_PUBLIC_KEYS = new Set([
  "slug", "projectName", "presetKey", "themeKey", "sections", "hero", "quickFacts", "location",
  "layouts", "amenities", "pricing", "policies", "legal", "progress", "news", "gallery", "contact",
  "leadForm", "developer", "seo", "branding", "publishedAt", "tagline", "targetDomain", "legalSummary", "utilityGroups", "pricingNotice", "salesPolicy", "legalProgress", "tracking",
  "locale", "fxRateUsd", "virtualTourUrl", "completionPercent",
  "publishAddressMode", "publishSubdomain"
]);

function sanitizePublishAddressMode(raw) {
  const mode = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return PUBLISH_ADDRESS_MODES.has(mode) ? mode : "subdirectory";
}

function isSystemSubdomain(label) {
  return RESERVED_BESTSELL_SUBDOMAINS.has(label) || label === "administrator" ||
    /^(?:admin-|bestsell-|official-|xn--)|[-]admin$/.test(label);
}

function normalizeBestSellSubdomain(raw) {
  if (typeof raw !== "string") return { ok: false, code: "INVALID_SUBDOMAIN", error: "Subdomain chỉ gồm chữ thường a-z, số 0-9 và dấu gạch ngang (1–63 ký tự)." };
  let label = raw.trim().toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.(?:bestsell\.vn|localhost)$/, "")
    .replace(/\.+$/, "");
  if (!label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) {
    return { ok: false, code: "INVALID_SUBDOMAIN", error: "Subdomain chỉ gồm chữ thường a-z, số 0-9 và dấu gạch ngang (1–63 ký tự, không bắt đầu/kết thúc bằng dấu gạch ngang)." };
  }
  if (isSystemSubdomain(label)) {
    return { ok: false, code: "RESERVED_SUBDOMAIN", error: `Subdomain "${label}.bestsell.vn" dành riêng cho hệ thống. Vui lòng chọn tên khác.` };
  }
  return { ok: true, label, host: `${label}.bestsell.vn` };
}

const PREMIUM_SUBDOMAIN_LABELS = new Set(["shop", "live", "vip", "sale", "spa"]);

async function checkTenantSubdomain(db, tenantId, raw) {
  const result = normalizeBestSellSubdomain(raw);
  if (!result.ok) return result;
  if (isProtectedLegacyHost(result.host)) {
    return { ok: false, code: "RESERVED_SUBDOMAIN", error: "Tên miền phụ này đang được bảo vệ cho cửa hàng hiện hữu." };
  }
  const row = await db.prepare("SELECT assigned_tenant_id FROM reserved_subdomains WHERE label=?")
    .bind(result.label).first();
  if (row?.assigned_tenant_id === tenantId) return result;
  if (row || result.label.length <= 3 || PREMIUM_SUBDOMAIN_LABELS.has(result.label)) {
    return { ok: false, code: "RESERVED_SUBDOMAIN", error: "Tên miền con này cần được quản trị nền tảng cấp cho cửa hàng." };
  }
  return result;
}

function extractBestSellSubdomainHost(host, request) {
  const clean = String(host || "").trim().toLowerCase().replace(/:\d+$/, "").replace(/\.+$/, "");
  if (!clean) return null;
  let match = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.bestsell\.vn$/.exec(clean);
  if (!match && !(request && typeof request.cf === "object" && request.cf !== null)) {
    match = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.localhost$/.exec(clean);
  }
  if (!match) return null;
  const label = match[1];
  if (isSystemSubdomain(label)) return null;
  return { label, host: `${label}.bestsell.vn` };
}
const PUBLIC_QUOTE_TOKEN_RE = /^[a-f0-9]{64}$/;
const DOMAIN_CLAIM_TTL_MS = 72 * 60 * 60 * 1000;
const FB_PIXEL_RE = /^\d{8,20}$/;
const GTAG_ID_RE = /^(?:G|AW|GT|DC)-[A-Z0-9]{4,20}$/;
const ZALO_PIXEL_RE = /^[a-zA-Z0-9_-]{6,40}$/;
const ALLOWED_TOUR_HOSTS = new Set([
  "youtube.com", "www.youtube.com", "youtu.be", "my.matterport.com",
  "kuula.co", "vimeo.com", "player.vimeo.com", "www.google.com", "maps.google.com"
]);

function sanitizeVirtualTourUrl(raw) {
  if (raw == null || raw === "") return { ok: true, value: "" };
  if (typeof raw !== "string") return { ok: false, error: "Đường dẫn Virtual Tour 360° / Video không hợp lệ." };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: "" };
  if (trimmed.length > 500) return { ok: false, error: "Đường dẫn Virtual Tour vượt quá 500 ký tự." };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Đường dẫn Virtual Tour phải là URL https:// hợp lệ." };
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== "https:" || !ALLOWED_TOUR_HOSTS.has(host)) {
    return {
      ok: false,
      error: "Chỉ chấp nhận đường dẫn https:// từ nền tảng video/360° tin cậy (YouTube, Matterport, Kuula, Vimeo, Google Maps).",
    };
  }
  return { ok: true, value: parsed.toString() };
}

function formatAttributionSource(baseSource, body, matchedRefCode = "") {
  const cleanBase = trimMax(baseSource, 80) || "Trang dự án Public";
  const parts = [];
  for (const key of ["utm_source", "utm_medium", "utm_campaign"]) {
    const val = trimMax(body?.[key], 32).replace(/[^a-zA-Z0-9._-]/g, "");
    if (val) parts.push(`${key.slice(4)}=${val}`);
  }
  const refClean = trimMax(matchedRefCode || body?.ref, 40).replace(/[^a-zA-Z0-9._-]/g, "");
  if (refClean) parts.push(`ref=${refClean}`);
  if (!parts.length) return cleanBase;
  return trimMax(`${cleanBase} | ${parts.join("&")}`, 120);
}

function sanitizeTrackingConfig(raw) {
  if (raw == null) return { ok: true, value: undefined };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Cấu hình Ads Tracking không hợp lệ." };
  }
  const fb = typeof raw.fbPixelId === "string" ? raw.fbPixelId.trim() : "";
  const gt = typeof raw.gtagId === "string" ? raw.gtagId.trim().toUpperCase() : "";
  const zl = typeof raw.zaloPixelId === "string" ? raw.zaloPixelId.trim() : "";
  if (fb && !FB_PIXEL_RE.test(fb)) {
    return { ok: false, error: "Facebook Pixel ID chỉ nhận chuỗi số từ 8 đến 20 ký tự (VD: 123456789012345)." };
  }
  if (gt && !GTAG_ID_RE.test(gt)) {
    return { ok: false, error: "Google Tag ID phải có dạng G-..., AW-..., GT-... hoặc DC-... (không chứa mã HTML/JS)." };
  }
  if (zl && !ZALO_PIXEL_RE.test(zl)) {
    return { ok: false, error: "Zalo Pixel ID chỉ nhận chữ, số, dấu gạch ngang hoặc gạch dưới (6–40 ký tự)." };
  }
  return {
    ok: true,
    value: {
      fbPixelId: fb,
      gtagId: gt,
      zaloPixelId: zl,
    },
  };
}

function normalizeCustomDomain(raw) {
  if (typeof raw !== "string") return null;
  let host = raw.trim().toLowerCase();
  if (!host || host.includes("://") || host.includes("/") || host.includes(":") || /\s/.test(host)) {
    return null;
  }
  host = host.replace(/\.+$/, "");
  if (host.length < 4 || host.length > 253) return null;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "bestsell.vn" ||
    host.endsWith(".bestsell.vn")
  ) {
    return null;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes("[") || host.includes("]")) {
    return null;
  }
  const labels = host.split(".");
  if (labels.length < 2) return null;
  for (const label of labels) {
    if (!label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) {
      return null;
    }
  }
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,24}$/.test(tld)) return null;
  return host;
}

function validateEmailRelayUrl(rawUrl) {
  const clean = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!clean) return { ok: false, reason: "chưa thiết lập BESTSELL_EMAIL_RELAY_URL." };
  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    return { ok: false, reason: "URL không đúng định dạng." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "bắt buộc sử dụng giao thức https://." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "không được nhúng username/password trực tiếp trong URL." };
  }
  const host = (parsed.hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^0\./.test(host)
  ) {
    return { ok: false, reason: "host không được là localhost, mạng nội bộ hoặc địa chỉ loopback." };
  }
  return { ok: true, origin: parsed.origin };
}

function getLocalHarnessDomainVerifier(request, env) {
  // Strictly isolated to programmatic local/test harnesses (non-serializable JS function capability).
  // Cloudflare Workers env vars/secrets, hostnames (*.test/*.local/*.example/127.0.0.1), or missing CF headers
  // can NEVER activate mock verification on a deployed public Worker.
  if (String(env?.ALLOW_LOCAL_MOCK_DOMAIN_VERIFY || "").trim() !== "1") return null;
  if (request && typeof request.cf === "object" && request.cf !== null) return null;
  if (typeof env?.__LOCAL_TEST_DOMAIN_VERIFIER !== "function") return null;
  return env.__LOCAL_TEST_DOMAIN_VERIFIER;
}

function getLocalHarnessHostResolver(request, env) {
  // Strictly isolated to programmatic local/test harnesses (non-serializable JS function capability).
  if (String(env?.ALLOW_LOCAL_TRUSTED_HOST_HEADER || "").trim() !== "1") return null;
  if (request && typeof request.cf === "object" && request.cf !== null) return null;
  if (typeof env?.__LOCAL_TEST_TRUSTED_HOST_RESOLVER !== "function") return null;
  return env.__LOCAL_TEST_TRUSTED_HOST_RESOLVER;
}

function resolveTrustedHost(request, env, url) {
  let candidate = (url.hostname || "").trim().toLowerCase();
  const localHostResolver = getLocalHarnessHostResolver(request, env);
  if (localHostResolver) {
    const resolved = localHostResolver(request, url);
    const headerHost = typeof resolved === "string" ? resolved.trim().toLowerCase() : "";
    if (headerHost) {
      candidate = headerHost.replace(/:\d+$/, "").replace(/\.+$/, "");
    }
  }
  return candidate;
}

function formatSiteDomainRow(row) {
  const expMs = Date.parse(row.expires_at);
  const isExpired = row.dns_status !== "verified" && Number.isFinite(expMs) && expMs < Date.now();
  return {
    domain: row.domain,
    siteId: row.site_id,
    tenantId: row.tenant_id,
    verificationToken: row.verification_token,
    dnsStatus: row.dns_status,
    sslStatus: row.ssl_status,
    isPrimary: Boolean(row.is_primary),
    isManagedSubdomain: row.verification_token === "bestsell-managed-subdomain" || row.domain.endsWith(".bestsell.vn"),
    isActive: row.dns_status === "verified" && row.ssl_status === "active",
    isExpired,
    expiresAt: row.expires_at,
    verifiedAt: row.verified_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    instructions: {
      txtHost: `_bestsell-verify.${row.domain}`,
      txtValue: row.verification_token,
      cnameTarget: "sites.bestsell.vn (mô phỏng cục bộ)",
    },
  };
}

async function readRealEstateBody(request, url) {
  const originError = requireSameOrigin(request, url);
  if (originError) return { error: originError };
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return { error: errorResponse(415, "UNSUPPORTED_MEDIA_TYPE", "Cần gửi dữ liệu JSON.") };
  }
  return readJsonBody(request);
}

async function handleSiteDomainsApi(request, env, url, session, projectId, rawDomain = null, subAction = null) {
  const db = env.DB;
  const store = session.store_id;
  const method = request.method;
  const project = await db.prepare(
    "SELECT slug, project_id, site_id, published_at FROM re_projects WHERE project_id = ? AND store_id = ?"
  ).bind(projectId, store).first();
  if (!project) return errorResponse(403, "FORBIDDEN_PROJECT", "Không có quyền thao tác tên miền cho dự án này.");

  const nowDate = new Date();
  const now = nowDate.toISOString();

  if (!rawDomain) {
    if (method === "GET") {
      const { results } = await db.prepare(
        "SELECT * FROM site_domains WHERE site_id = ? AND tenant_id = ? ORDER BY created_at DESC, domain ASC"
      ).bind(project.site_id, store).all();
      const managedRow = results.find(r => r.verification_token === "bestsell-managed-subdomain" || r.domain.endsWith(".bestsell.vn"));
      const externalRows = results.filter(r => r.verification_token !== "bestsell-managed-subdomain" && !r.domain.endsWith(".bestsell.vn"));
      return jsonResponse(200, {
        projectId: project.project_id,
        siteId: project.site_id,
        activeSubdomain: managedRow && managedRow.dns_status === "verified" && managedRow.ssl_status === "active" ? managedRow.domain : null,
        domains: externalRows.map(formatSiteDomainRow),
      });
    }
    if (method === "POST") {
      const ent = await getTenantEntitlements(db, store);
      if (!ent.features.customDomain) {
        return planLimitResponse("customDomain", "Gắn tên miền internet riêng (Custom Domain) chỉ mở từ gói Pro / Sàn BĐS.", ent);
      }
      const { body, error } = await readRealEstateBody(request, url);
      if (error) return error;
      const domain = normalizeCustomDomain(body.domain);
      if (!domain) {
        return errorResponse(
          400,
          "INVALID_DOMAIN",
          "Tên miền không hợp lệ. Chỉ nhận tên miền FQDN công khai (không nhận bestsell.vn, localhost hoặc địa chỉ IP)."
        );
      }

      // Reclaim expired non-verified claims so abandoned pending domains cannot permanently squat
      await db.prepare(
        "DELETE FROM site_domains WHERE domain = ? AND dns_status <> 'verified' AND expires_at < ?"
      ).bind(domain, now).run();

      const existing = await db.prepare("SELECT * FROM site_domains WHERE domain = ?").bind(domain).first();
      if (existing) {
        if (existing.site_id !== project.site_id || existing.tenant_id !== store) {
          return errorResponse(409, "DOMAIN_IN_USE", "Tên miền này đang được gắn hoặc chờ xác minh bởi dự án khác.");
        }
        if (existing.dns_status === "failed") {
          const nextToken = "bestsell-verify=" + generateTokenHex(16);
          const nextExpires = new Date(nowDate.getTime() + DOMAIN_CLAIM_TTL_MS).toISOString();
          const refreshed = await db.prepare(
            "UPDATE site_domains SET verification_token = ?, dns_status = 'pending', ssl_status = 'pending', expires_at = ?, updated_at = ? " +
            "WHERE domain = ? AND site_id = ? AND tenant_id = ? RETURNING *"
          ).bind(nextToken, nextExpires, now, domain, project.site_id, store).first();
          return jsonResponse(200, { domain: formatSiteDomainRow(refreshed) });
        }
        return jsonResponse(200, { domain: formatSiteDomainRow(existing) });
      }

      const token = "bestsell-verify=" + generateTokenHex(16);
      const expiresAt = new Date(nowDate.getTime() + DOMAIN_CLAIM_TTL_MS).toISOString();
      const inserted = await db.prepare(
        "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, created_at, updated_at) " +
        "SELECT ?, ?, ?, ?, 'pending', 'pending', 0, ?, ?, ? WHERE " +
        "(SELECT COUNT(*) FROM site_domains WHERE tenant_id=? AND verification_token<>'bestsell-managed-subdomain' " +
        "AND (dns_status='verified' OR expires_at>=?)) < ? ON CONFLICT(domain) DO NOTHING RETURNING *"
      ).bind(domain, project.site_id, store, token, expiresAt, now, now, store, now, ent.maxCustomDomains).first();
      if (!inserted) {
        const raced = await db.prepare("SELECT * FROM site_domains WHERE domain=?").bind(domain).first();
        if (raced?.site_id === project.site_id && raced.tenant_id === store) return jsonResponse(200, {domain: formatSiteDomainRow(raced)});
        if (raced) return errorResponse(409, "DOMAIN_IN_USE", "Tên miền đang được dự án khác sử dụng.");
        return planLimitResponse("customDomain", "Đã đạt hạn mức tên miền riêng của gói.", ent);
      }
      return jsonResponse(201, { domain: formatSiteDomainRow(inserted) });
    }
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  }

  const domain = normalizeCustomDomain(decodeURIComponent(rawDomain));
  if (!domain) return errorResponse(400, "INVALID_DOMAIN", "Tên miền không hợp lệ.");

  if (subAction === "verify") {
    if (method !== "POST") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const originError = requireSameOrigin(request, url);
    if (originError) return originError;

    let body = {};
    const ct = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (ct === "application/json") {
      const parsed = await readJsonBody(request);
      if (parsed.error) return parsed.error;
      body = parsed.body;
    }

    const row = await db.prepare(
      "SELECT * FROM site_domains WHERE domain = ? AND site_id = ? AND tenant_id = ?"
    ).bind(domain, project.site_id, store).first();
    if (!row) return errorResponse(404, "DOMAIN_NOT_FOUND", "Không tìm thấy tên miền trên dự án này.");

    const expMs = Date.parse(row.expires_at);
    if (row.dns_status !== "verified" && Number.isFinite(expMs) && expMs < Date.now()) {
      await db.prepare(
        "UPDATE site_domains SET dns_status = 'failed', updated_at = ? WHERE domain = ? AND site_id = ?"
      ).bind(now, domain, project.site_id).run();
      return errorResponse(410, "DOMAIN_VERIFICATION_EXPIRED", "Mã xác minh tên miền đã hết hạn 72 giờ. Vui lòng tạo yêu cầu xác minh lại.");
    }

    const localVerifier = getLocalHarnessDomainVerifier(request, env);
    const hasMockFields = Object.hasOwn(body, "mockTxtMatched") || Object.hasOwn(body, "mockSslReady");

    if (!localVerifier) {
      if (hasMockFields) {
        return errorResponse(
          403,
          "MOCK_VERIFICATION_DISABLED",
          "Chế độ mô phỏng xác minh tên miền đang tắt. Không chấp nhận trường mockTxtMatched/mockSslReady từ client."
        );
      }
      return jsonResponse(501, {
        ok: false,
        verified: false,
        code: "DOMAIN_VERIFICATION_NOT_IMPLEMENTED",
        error: "Hệ thống chưa tích hợp dịch vụ xác minh DNS TXT/SSL thực tế. Tên miền vẫn ở trạng thái chưa xác minh.",
        domain: formatSiteDomainRow(row),
      });
    }

    // Isolated local/test harness callback only: require explicit boolean true (never auto-verify when fields omitted)
    const mockOutcome = await localVerifier({ domain, row, body });
    const txtOk = mockOutcome?.txtMatched === true;
    const sslOk = mockOutcome?.sslReady === true;

    if (!txtOk) {
      const failed = await db.prepare(
        "UPDATE site_domains SET dns_status = 'failed', ssl_status = 'pending', updated_at = ? WHERE domain = ? AND site_id = ? RETURNING *"
      ).bind(now, domain, project.site_id).first();
      return jsonResponse(422, {
        ok: false,
        code: "DNS_VERIFICATION_FAILED",
        error: "Chưa tìm thấy bản ghi TXT xác minh (mô phỏng cục bộ).",
        domain: formatSiteDomainRow(failed),
      });
    }

    if (!sslOk) {
      const sslErr = await db.prepare(
        "UPDATE site_domains SET dns_status = 'verified', ssl_status = 'error', updated_at = ? WHERE domain = ? AND site_id = ? RETURNING *"
      ).bind(now, domain, project.site_id).first();
      return jsonResponse(422, {
        ok: false,
        code: "SSL_PROVISIONING_FAILED",
        error: "DNS đã xác minh nhưng chứng chỉ SSL chưa sẵn sàng (mô phỏng cục bộ).",
        domain: formatSiteDomainRow(sslErr),
      });
    }

    const active = await db.prepare(
      "UPDATE site_domains SET dns_status = 'verified', ssl_status = 'active', verified_at = ?, updated_at = ? " +
      "WHERE domain = ? AND site_id = ? AND tenant_id = ? RETURNING *"
    ).bind(now, now, domain, project.site_id, store).first();
    return jsonResponse(200, {
      ok: true,
      verified: true,
      mockMode: true,
      domain: formatSiteDomainRow(active),
    });
  }

  if (method === "DELETE" && !subAction) {
    const originError = requireSameOrigin(request, url);
    if (originError) return originError;
    const deleted = await db.prepare(
      "DELETE FROM site_domains WHERE domain = ? AND site_id = ? AND tenant_id = ? RETURNING domain"
    ).bind(domain, project.site_id, store).first();
    if (!deleted) return errorResponse(404, "DOMAIN_NOT_FOUND", "Không tìm thấy tên miền để gỡ.");
    return jsonResponse(200, { ok: true, deleted: true, domain: deleted.domain });
  }

  return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
}

async function handleRealEstateSlug(request, env, url, session, projectId) {
  const db = env.DB;
  const store = session.store_id;
  let project = await db.prepare(
    "SELECT slug, project_id, site_id, published_at FROM re_projects WHERE project_id = ? AND store_id = ?"
  ).bind(projectId, store).first();
  if (!project) return errorResponse(403, "FORBIDDEN_PROJECT", "Không có quyền thao tác dự án này.");

  if (request.method === "PATCH") {
    const { body, error } = await readRealEstateBody(request, url);
    if (error) return error;
    const trialError = await expiredPlanWriteError(db, store);
    if (trialError) return trialError;
    const slug = trimMax(body.slug, 81).toLowerCase();
    if (slug.length > 80 || !RE_SLUG.test(slug) || RE_ID.test(slug) || RESERVED_RE_SLUGS.has(slug)) {
      return errorResponse(400, "INVALID_SLUG", "Dùng chữ thường, số và dấu gạch ngang. Đường dẫn hệ thống không được sử dụng.");
    }
    if (slug !== project.slug) {
      project = await db.prepare(
        "UPDATE re_projects SET slug = ?, updated_at = ?, draft_json = json_set(draft_json, '$.slug', ?), " +
        "published_json = json_set(published_json, '$.slug', ?) WHERE project_id = ? AND store_id = ? AND slug = ? " +
        "AND NOT EXISTS (SELECT 1 FROM re_projects WHERE slug = ? AND project_id <> ?) " +
        "AND NOT EXISTS (SELECT 1 FROM staging_site_routes WHERE slug = ? AND site_id <> re_projects.site_id) " +
        "AND NOT EXISTS (SELECT 1 FROM site_slug_redirects WHERE old_slug = ? AND site_id <> re_projects.site_id) " +
        "RETURNING slug, project_id, site_id, published_at"
      ).bind(slug, new Date().toISOString(), slug, slug, projectId, store, project.slug, slug, projectId, slug, slug).first();
      if (!project) return errorResponse(409, "SLUG_IN_USE", "Đường dẫn đã được dùng hoặc dự án vừa thay đổi. Hãy tải lại và thử lại.");
    }
  } else if (request.method !== "GET") {
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  }

  const { results } = await db.prepare(
    "SELECT old_slug FROM site_slug_redirects WHERE site_id = ? ORDER BY created_at, old_slug"
  ).bind(project.site_id).all();
  return jsonResponse(200, {
    slug: project.slug, projectId: project.project_id, siteId: project.site_id,
    publicUrl: project.published_at ? "/" + project.slug : null,
    oldSlugs: results.map(row => row.old_slug)
  });
}

async function handleRealEstateApi(request, env, url, hostCtx = null) {
  if (!env?.DB) return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu.");
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/public/re-directory") {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    const { results } = await env.DB.prepare(
      "SELECT p.slug, p.published_json, p.published_at, " +
      "(SELECT d.domain FROM site_domains d WHERE d.site_id = p.site_id AND d.tenant_id = p.store_id AND d.dns_status = 'verified' AND d.ssl_status = 'active' ORDER BY d.verified_at DESC LIMIT 1) AS active_domain " +
      "FROM re_projects p WHERE p.published_json IS NOT NULL ORDER BY p.published_at DESC LIMIT 60"
    ).bind().all();
    const items = results.map(row => {
      let proj = {};
      try { proj = JSON.parse(row.published_json || "{}"); } catch { proj = {}; }
      const rawCover = String(proj.hero?.coverImage || "assets/images/tpl_re_6_hero.jpg");
      const coverImage = rawCover.startsWith("http://") || rawCover.startsWith("https://") || rawCover.startsWith("/")
        ? rawCover
        : "/" + rawCover.replace(/^(\.\.\/)+/, "");
      return {
        slug: row.slug,
        publicUrl: "/" + row.slug,
        projectName: proj.projectName || row.slug,
        tagline: proj.tagline || "",
        developer: proj.developer || "",
        presetKey: proj.presetKey || "condo",
        themeKey: proj.themeKey || "navy-gold",
        targetDomain: proj.targetDomain || (row.slug + ".bestsell.vn"),
        customDomain: row.active_domain || null,
        hotlineDisplay: proj.contact?.hotlineDisplay || proj.contact?.hotline || "",
        locale: sanitizeLocale(proj.locale),
        virtualTourUrl: proj.virtualTourUrl || "",
        coverImage,
        publishedAt: row.published_at,
      };
    });
    return jsonResponse(200, { ok: true, count: items.length, projects: items });
  }

  const publicRoute = /^\/api\/public\/re-projects\/([^/]+)\/([^/]+)(\/leads|\/bookings)?$/.exec(path);
  if (publicRoute) {
    const [, store, slug, subPath] = publicRoute;
    const isTenantHost = Boolean(hostCtx && hostCtx.kind === "tenant_host");
    if (store.length > 80 || slug.length > 80 || !RE_SLUG.test(store) || !RE_SLUG.test(slug)) {
      return errorResponse(404, "PROJECT_NOT_FOUND", "Không tìm thấy dự án.");
    }
    if (isTenantHost) {
      if (hostCtx.targetKind !== "re_project" || store !== hostCtx.tenantId) {
        return errorResponse(404, "PROJECT_NOT_FOUND", "Không tìm thấy dự án trên tên miền này.");
      }
      const matchesProject = RE_ID.test(slug) ? slug === hostCtx.projectId : slug === hostCtx.projectSlug;
      if (!matchesProject) {
        return errorResponse(404, "PROJECT_NOT_FOUND", "Dự án không thuộc tên miền hiện tại.");
      }
    }
    if (method !== (subPath ? "POST" : "GET")) {
      return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    }
    const published = await env.DB.prepare(
      "SELECT project_id, slug, published_json, published_at FROM re_projects WHERE store_id = ? AND " +
      (RE_ID.test(slug) ? "project_id" : "slug") + " = ? AND published_json IS NOT NULL"
    ).bind(store, slug).first();
    if (!published) return errorResponse(404, "PROJECT_NOT_FOUND", "Dự án chưa xuất bản.");
    if (!subPath) {
      const refRaw = url.searchParams.get("ref") || "";
      const referralAgent = refRaw ? await resolveProjectReferralAgent(env.DB, store, refRaw) : null;
      return jsonResponse(200, {
        project: JSON.parse(published.published_json),
        publishedAt: published.published_at,
        referralAgent,
      });
    }
    if (!published.project_id) {
      return errorResponse(503, "PROJECT_IDENTITY_UNAVAILABLE", "Dự án cần cập nhật mã định danh trước khi nhận yêu cầu.");
    }

    if (isTenantHost) {
      if (typeof env.DB.batch !== "function") {
        return errorResponse(503, "TRANSACTIONAL_WRITE_UNAVAILABLE", "Cơ sở dữ liệu không hỗ trợ giao dịch ghi nguyên tử.");
      }
      const strictOrigin = requireStrictSameOrigin(request, url);
      if (!strictOrigin.ok) return errorResponse(strictOrigin.status, strictOrigin.code, strictOrigin.error);
    } else {
      const pubOriginErr = requirePublicFormOrigin(request, url);
      if (pubOriginErr) return pubOriginErr;
    }
    if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return errorResponse(415, "UNSUPPORTED_MEDIA_TYPE", "Cần gửi dữ liệu JSON.");
    }

    let preParsedReBody = null;
    if (isTenantHost) {
      const parsed = await readJsonBody(request);
      if (parsed.error) return parsed.error;
      preParsedReBody = parsed.body;
      const conflictCheck = verifyNoConflictingStoreParams(url, preParsedReBody, hostCtx);
      if (!conflictCheck.ok) return errorResponse(conflictCheck.status, conflictCheck.code, conflictCheck.error);
      const expCheck = verifyExpectedStoreId(request, preParsedReBody, hostCtx);
      if (!expCheck.ok) return errorResponse(expCheck.status, expCheck.code, expCheck.error);
    }

    const projectKey = published.slug || slug;
    const ip = requestClientIp(request, env);
    const ua = requestUserAgent(request);
    const reIpRl = await consumeRateLimit(
      env.DB,
      `pub_re:ip:${store}:${projectKey}:${ip}`,
      ipRateLimitPolicy("pub_re_ip", ip)
    );
    if (!reIpRl.allowed) {
      if (!reIpRl.unavailable && ip === UNKNOWN_CLIENT_IP) {
        await recordPublicUnknownIpWarning(env.DB, {
          endpoint: `/api/public/re-projects/:store/:slug${subPath}`,
          storeId: store,
          ip,
          ua,
          retryAfterSec: reIpRl.retryAfterSec,
        });
      }
      return rateLimitResponse(
        reIpRl,
        subPath === "/bookings"
          ? "Bạn gửi quá nhiều yêu cầu đặt lịch xem nhà mẫu. Vui lòng thử lại sau ít phút."
          : "Bạn gửi quá nhiều yêu cầu tư vấn. Vui lòng thử lại sau ít phút."
      );
    }

    let body = preParsedReBody;
    if (!body) {
      const parsed = await readJsonBody(request);
      if (parsed.error) return parsed.error;
      body = parsed.body;
    }
    const name = trimMax(body.name, 120);
    const phone = trimMax(body.phone, 30);
    const digits = phone.replace(/\D/g, "");
    const email = trimMax(body.email, 254);
    if (name.length < 2 || digits.length < 8 || digits.length > 15 ||
        (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      return errorResponse(400, "INVALID_LEAD", "Vui lòng nhập họ tên và thông tin liên hệ hợp lệ.");
    }

    let scheduled = null;
    if (subPath === "/bookings") {
      const start = body.scheduled_at;
      const time = typeof start === "string" && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(start) ? Date.parse(start) : NaN;
      if (!Number.isFinite(time)) {
        return errorResponse(400, "INVALID_BOOKING", "Vui lòng chọn thời gian xem nhà mẫu hợp lệ (có múi giờ).");
      }
      scheduled = new Date(time).toISOString();
    }


    const matchedRef = body.ref ? await resolveProjectReferralAgent(env.DB, store, body.ref) : null;
    const isBooking = subPath === "/bookings";
    let pubObj = {};
    if (isBooking) {
      try { pubObj = JSON.parse(published.published_json); } catch {}
    }
    const location = isBooking ? trimMax(body.location, 300) || trimMax(pubObj.contact?.salesOffice, 300) || "Nhà mẫu dự án" : "";
    const interest = trimMax(body.interest, 180) || (isBooking ? "Đặt lịch xem nhà mẫu" : "");
    const note = trimMax(body.note, 600);
    const source = formatAttributionSource(body.source || (isBooking ? "Đặt lịch nhà mẫu Public" : ""), body, matchedRef?.refCode || "");
    const idem = await prepareIdempotency(request, env, store, isBooking ? "public:re_bookings" : "public:re_leads", published.project_id, {
      store, projectId: published.project_id, name, phone, email, interest, source, note,
      ref: matchedRef?.id || "", ...(isBooking ? {scheduledAt: scheduled, location} : {})
    });
    if (idem.error) return errorResponse(idem.status, idem.error, "Khóa gửi lại không hợp lệ.");
    const previous = await lookupIdempotency(env.DB, idem.context);
    if (previous) return replayPublicWrite(env.DB, previous);
    // Remaining public leads/bookings rate-limit tiers (per normalized phone hash + per store)
    // BEFORE creating leads, deals, bookings, or advancing Round-Robin SLA pointers
    const normalizedRePhone = normalizePhoneForRateLimit(phone) || digits;
    const rePhoneHash = await hashPhoneForScope("pub_re_phone", `${store}:${projectKey}`, normalizedRePhone);
    const reTierRl = await consumeMultiTierRateLimits(env.DB, [
      {
        tier: "phone",
        scopeKey: `pub_re:phone:${store}:${projectKey}:${rePhoneHash}`,
        policy: RATE_LIMIT_POLICIES.pub_re_phone,
      },
      {
        tier: "store",
        scopeKey: `pub_re:store:${store}`,
        policy: RATE_LIMIT_POLICIES.pub_re_store,
      },
    ]);
    if (!reTierRl.allowed) {
      return rateLimitResponse(
        reTierRl,
        subPath === "/bookings"
          ? "Bạn gửi quá nhiều yêu cầu đặt lịch xem nhà mẫu. Vui lòng thử lại sau ít phút."
          : "Bạn gửi quá nhiều yêu cầu tư vấn. Vui lòng thử lại sau ít phút."
      );
    }


    const now = new Date().toISOString();
    const leadId = crypto.randomUUID();
    const bookingId = isBooking ? crypto.randomUUID() : null;
    const guardStatement = isTenantHost ? buildHostMappingGuardStatement(env.DB, hostCtx) : null;
    const statements = [
      ...(guardStatement ? [guardStatement] : []),
      isTenantHost
        ? env.DB.prepare(
            "INSERT INTO re_leads (id, store_id, slug, name, phone, email, interest, source, note, created_at) " +
            "SELECT ?, ?, p.slug, ?, ?, ?, ?, ?, ?, ? FROM re_projects p WHERE p.project_id = ? AND p.store_id = ? AND p.published_json IS NOT NULL"
          ).bind(leadId, store, name, phone, email, interest, source, note, now, published.project_id, store)
        : env.DB.prepare(
            "INSERT INTO re_leads (id, store_id, slug, name, phone, email, interest, source, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
          ).bind(leadId, store, published.slug, name, phone, email, interest, source, note, now),
    ];
    if (isBooking) {
      statements.push(env.DB.prepare(
        "INSERT INTO bookings (id, deal_id, tenant_id, project_id, scheduled_at, location, status, note, created_at, updated_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, 'BOOKED', ?, ?, ?)"
      ).bind(bookingId, leadId, store, published.project_id, scheduled, location, note, now, now));
    }
    const assignment = await preparePublicDealAssignment(env.DB, store, leadId, now, matchedRef);
    statements.push(...assignment.statements);
    const responseMeta = {assignedUserId: assignment.assignedTo, referralAgent: matchedRef};
    let committed;
    try {
      committed = await commitIdempotency(env.DB, idem.context, {
        type: isBooking ? "booking" : "lead", id: bookingId || leadId, dealId: leadId,
        meta: {assignedUserId: assignment.assignedTo, referralAgentId: matchedRef?.id ?? null}
      }, statements);
    } catch (err) {
      if (isHostMappingGuardError(err)) {
        return errorResponse(409, "HOST_MAPPING_CHANGED", "Địa chỉ dự án vừa thay đổi hoặc ngừng xuất bản. Vui lòng tải lại trang.");
      }
      throw err;
    }
    if (!committed.created) return replayPublicWrite(env.DB, committed);
    return jsonResponse(201, isBooking ? {
      ok: true, dealId: leadId, bookingId, scheduledAt: scheduled, location, status: "BOOKED", ...responseMeta
    } : {id: leadId, ...responseMeta});

  }
  const session = await getAuthenticatedSession(request, env);
  if (!session) return errorResponse(401, "UNAUTHENTICATED", "Hãy đăng nhập chủ cửa hàng.");
  const memErr = requireActiveStoreMembership(session);
  if (memErr) return memErr;
  const store = session.store_id;

  if (path === "/api/re-team" && method === "GET") {
    if (!isDealRole(session.role)) return errorResponse(403, "FORBIDDEN_ROLE", "Không có quyền xem danh sách nhân sự bán hàng.");
    const members = await getTenantDealMembers(env.DB, store);
    return jsonResponse(200, { members, currentUser: sessionUserView(session) });
  }

  if (path === "/api/re-projects" && method === "GET") {
    if (!isDealRole(session.role)) return errorResponse(403, "FORBIDDEN_ROLE", "Cần quyền chủ cửa hàng hoặc chuyên viên bán hàng.");
    const { results } = await env.DB.prepare(
      "SELECT p.slug, p.project_id, p.site_id, p.draft_json, p.updated_at, p.published_at, " +
      "(SELECT json_group_array(r.old_slug ORDER BY r.created_at, r.old_slug) FROM site_slug_redirects r WHERE r.site_id = p.site_id) AS old_slugs, " +
      "(SELECT d.domain FROM site_domains d WHERE d.site_id = p.site_id AND d.tenant_id = p.store_id AND d.verification_token = 'bestsell-managed-subdomain' AND d.dns_status = 'verified' AND d.ssl_status = 'active' ORDER BY d.verified_at DESC LIMIT 1) AS active_subdomain, " +
      "(SELECT d.domain FROM site_domains d WHERE d.site_id = p.site_id AND d.tenant_id = p.store_id AND d.verification_token <> 'bestsell-managed-subdomain' AND d.dns_status = 'verified' AND d.ssl_status = 'active' ORDER BY d.verified_at DESC LIMIT 1) AS active_custom_domain " +
      "FROM re_projects p WHERE p.store_id = ? ORDER BY p.updated_at DESC"
    ).bind(store).all();
    const entitlements = await getTenantEntitlements(env.DB, store);
    return jsonResponse(200, {
      userRole: session.role,
      entitlements,
      projectsUsed: results.length,
      projects: results.map(row => {
        const dj = JSON.parse(row.draft_json);
        return {
          slug: row.slug, projectId: row.project_id, siteId: row.site_id, projectName: dj.projectName,
          publishAddressMode: sanitizePublishAddressMode(dj.publishAddressMode),
          publishSubdomain: dj.publishSubdomain || row.slug,
          activeSubdomain: row.active_subdomain || null,
          activeCustomDomain: row.active_custom_domain || null,
          updatedAt: row.updated_at, publishedAt: row.published_at, oldSlugs: JSON.parse(row.old_slugs)
        };
      })
    });
  }

  if (!isManagerRole(session.role)) return errorResponse(403, "FORBIDDEN_ROLE", "Cần quyền chủ cửa hàng.");

  const domainRoute = /^\/api\/re-projects\/([a-f0-9]{32})\/domains(?:\/([^/]+)(?:\/(verify))?)?$/.exec(path);
  if (domainRoute) {
    return handleSiteDomainsApi(request, env, url, session, domainRoute[1], domainRoute[2] || null, domainRoute[3] || null);
  }

  if (path === "/api/re-leads" && method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT l.id, l.slug, l.name, l.phone, l.email, l.interest, l.source, l.note, l.status, l.created_at AS createdAt, " +
      "p.project_id AS projectId, json_extract(p.draft_json, '$.projectName') AS projectName FROM re_leads l JOIN re_projects p " +
      "ON p.store_id = l.store_id AND p.slug = l.slug WHERE l.store_id = ? ORDER BY l.created_at DESC, l.id DESC LIMIT 100"
    ).bind(store).all();
    return jsonResponse(200, { leads: results });
  }
  if (path === "/api/re-projects" && method === "POST") {
    const { body, error } = await readRealEstateBody(request, url);
    if (error) return error;
    const ent = await getTenantEntitlements(env.DB, store);
    const trialError = await expiredPlanWriteError(env.DB, store, ent.planTier);
    if (trialError) return trialError;
    const existingCnt = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM re_projects WHERE store_id = ?").bind(store).first();
    if (Number(existingCnt?.cnt || 0) >= ent.maxPremiumProjects) {
      return planLimitResponse(
        "max_premium_projects",
        `Gói ${ent.planLabel} chỉ cho phép tạo tối đa ${ent.maxPremiumProjects} website/dự án mẫu cao cấp. Vui lòng nâng cấp lên gói Pro / Sàn BĐS để tạo thêm dự án.`,
        ent
      );
    }
    const slug = trimMax(body.project?.slug, 81);
    const projectName = trimMax(body.project?.projectName, 160);
    if (!projectName || slug.length > 80 || !RE_SLUG.test(slug) || RE_ID.test(slug) || RESERVED_RE_SLUGS.has(slug)) {
      return errorResponse(400, "INVALID_PROJECT", "Tên hoặc đường dẫn dự án không hợp lệ.");
    }
    const trackingCheck = sanitizeTrackingConfig(body.project?.tracking);
    if (!trackingCheck.ok) return errorResponse(400, "INVALID_TRACKING_ID", trackingCheck.error);
    const tourCheck = sanitizeVirtualTourUrl(body.project?.virtualTourUrl);
    if (!tourCheck.ok) return errorResponse(400, "INVALID_TOUR_URL", tourCheck.error);
    const entErr = checkProjectPayloadEntitlements(body.project, ent);
    if (entErr) return entErr;
    const project = {
      ...body.project,
      slug,
      projectName,
      ...(body.project?.locale !== undefined ? { locale: sanitizeLocale(body.project.locale) } : {}),
      ...(body.project?.virtualTourUrl !== undefined ? { virtualTourUrl: tourCheck.value } : {}),
      ...(trackingCheck.value !== undefined ? { tracking: trackingCheck.value } : {}),
      publishedAt: null,
    };
    const identity = await env.DB.prepare(
      "INSERT INTO re_projects (store_id, slug, draft_json, updated_at, project_id, site_id) SELECT ?, ?, ?, ?, ?, ? " +
      "WHERE NOT EXISTS (SELECT 1 FROM site_slug_redirects WHERE old_slug = ?) " +
      "ON CONFLICT (store_id, slug) DO NOTHING RETURNING project_id, site_id"
    ).bind(store, slug, JSON.stringify(project), new Date().toISOString(),
      crypto.randomUUID().replaceAll("-", ""), crypto.randomUUID().replaceAll("-", ""), slug).first();
    if (!identity) return errorResponse(409, "SLUG_IN_USE", "Mã dự án đã được sử dụng trong cửa hàng.");
    return jsonResponse(201, { project, projectId: identity.project_id, siteId: identity.site_id });
  }
  const route = /^\/api\/re-projects\/([^/]+)\/(draft|publish|leads|slug)(?:\/([a-f0-9-]+))?$/.exec(path);
  if (!route || route[1].length > 80 || !RE_SLUG.test(route[1]) || (route[3] && route[2] !== "leads")) {
    return errorResponse(404, "PROJECT_NOT_FOUND", "Không tìm thấy dự án.");
  }
  const [, key, action, leadId] = route;
  const byId = RE_ID.test(key);
  if (action === "slug") {
    if (!byId) return errorResponse(400, "INVALID_PROJECT_ID", "Cần mã dự án máy chủ.");
    return handleRealEstateSlug(request, env, url, session, key);
  }
  const identity = await env.DB.prepare(
    "SELECT slug, project_id, site_id FROM re_projects WHERE store_id = ? AND " + (byId ? "project_id" : "slug") + " = ?"
  ).bind(store, key).first();
  if (!identity && byId) return errorResponse(404, "PROJECT_NOT_FOUND", "Không tìm thấy dự án.");
  const slug = identity?.slug || key;
  const now = new Date().toISOString();
  if (action === "draft" && method === "PUT") {
    const { body, error } = await readRealEstateBody(request, url);
    if (error) return error;
    const projectName = trimMax(body.project?.projectName, 160);
    if (!projectName || !body.project || Array.isArray(body.project) ||
        (body.project.slug && body.project.slug !== slug)) {
      return errorResponse(400, "INVALID_PROJECT", "Vui lòng cung cấp tên và mã dự án hợp lệ.");
    }
    const trackingCheck = sanitizeTrackingConfig(body.project?.tracking);
    if (!trackingCheck.ok) return errorResponse(400, "INVALID_TRACKING_ID", trackingCheck.error);
    const tourCheck = sanitizeVirtualTourUrl(body.project?.virtualTourUrl);
    if (!tourCheck.ok) return errorResponse(400, "INVALID_TOUR_URL", tourCheck.error);
    const ent = await getTenantEntitlements(env.DB, store);
    if (!identity) {
      const existingCnt = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM re_projects WHERE store_id = ?").bind(store).first();
      if (Number(existingCnt?.cnt || 0) >= ent.maxPremiumProjects) {
        return planLimitResponse(
          "max_premium_projects",
          `Gói ${ent.planLabel} chỉ cho phép tạo tối đa ${ent.maxPremiumProjects} website/dự án mẫu cao cấp. Vui lòng nâng cấp lên gói Pro / Sàn BĐS để tạo thêm dự án.`,
          ent
        );
      }
    }
    const trialError = await expiredPlanWriteError(env.DB, store, ent.planTier);
    if (trialError) return trialError;
    const entErr = checkProjectPayloadEntitlements(body.project, ent);
    if (entErr) return entErr;
    const publishAddressMode = sanitizePublishAddressMode(body.project?.publishAddressMode);
    let publishSubdomain = "";
    if (body.project?.publishSubdomain !== undefined && String(body.project.publishSubdomain).trim() !== "") {
      const subCheck = await checkTenantSubdomain(env.DB, store, String(body.project.publishSubdomain));
      if (!subCheck.ok) {
        return errorResponse(subCheck.code === "RESERVED_SUBDOMAIN" ? 409 : 400, subCheck.code, subCheck.error);
      }
      publishSubdomain = subCheck.label;
    } else if (publishAddressMode === "subdomain") {
      const fallbackSub = await checkTenantSubdomain(env.DB, store, slug);
      if (!fallbackSub.ok) {
        return errorResponse(fallbackSub.code === "RESERVED_SUBDOMAIN" ? 409 : 400, fallbackSub.code, fallbackSub.error);
      }
      publishSubdomain = fallbackSub.label;
    }
    const project = {
      ...body.project,
      slug,
      projectName,
      publishAddressMode,
      ...(publishSubdomain ? { publishSubdomain } : {}),
      ...(body.project?.locale !== undefined ? { locale: sanitizeLocale(body.project.locale) } : {}),
      ...(body.project?.virtualTourUrl !== undefined ? { virtualTourUrl: tourCheck.value } : {}),
      ...(trackingCheck.value !== undefined ? { tracking: trackingCheck.value } : {}),
    };
    const saved = identity
      ? await env.DB.prepare(
        "UPDATE re_projects SET draft_json = ?, updated_at = ? WHERE project_id = ? AND slug = ? RETURNING project_id, site_id"
      ).bind(JSON.stringify(project), now, identity.project_id, slug).first()
      : await env.DB.prepare(
        "INSERT INTO re_projects (store_id, slug, draft_json, updated_at, project_id, site_id) SELECT ?, ?, ?, ?, ?, ? " +
        "WHERE NOT EXISTS (SELECT 1 FROM site_slug_redirects WHERE old_slug = ?) " +
        "ON CONFLICT (store_id, slug) DO NOTHING RETURNING project_id, site_id"
      ).bind(store, slug, JSON.stringify(project), now, crypto.randomUUID().replaceAll("-", ""),
        crypto.randomUUID().replaceAll("-", ""), slug).first();
    if (!saved) return errorResponse(409, "SLUG_IN_USE", "Đường dẫn đã thay đổi hoặc đã được dùng.");
    return jsonResponse(200, { project, projectId: saved.project_id, siteId: saved.site_id });
  }
  if (action === "draft" && method === "GET") {
    const row = await env.DB.prepare("SELECT draft_json FROM re_projects WHERE store_id = ? AND slug = ?").bind(store, slug).first();
    if (!row) return errorResponse(404, "PROJECT_NOT_FOUND", "Không tìm thấy dự án.");
    return jsonResponse(200, { project: JSON.parse(row.draft_json), projectId: identity.project_id, siteId: identity.site_id });
  }
  if (action === "publish" && method === "POST") {
    const originError = requireSameOrigin(request, url);
    if (originError || request.headers.get("Origin") !== url.origin) {
      return originError || errorResponse(403, "INVALID_ORIGIN", "Yêu cầu cần đến từ Studio Bestsell.");
    }
    const row = await env.DB.prepare("SELECT draft_json FROM re_projects WHERE store_id = ? AND slug = ?").bind(store, slug).first();
    if (!row) return errorResponse(404, "PROJECT_NOT_FOUND", "Chưa có bản nháp để xuất bản.");
    const project = Object.fromEntries(Object.entries(JSON.parse(row.draft_json)).filter(([key]) => RE_PUBLIC_KEYS.has(key)));
    if (project.tracking !== undefined) {
      const safeTrack = sanitizeTrackingConfig(project.tracking);
      if (safeTrack.ok && safeTrack.value) project.tracking = safeTrack.value;
      else delete project.tracking;
    }
    if (project.virtualTourUrl !== undefined) {
      const safeTour = sanitizeVirtualTourUrl(project.virtualTourUrl);
      if (safeTour.ok) project.virtualTourUrl = safeTour.value;
      else delete project.virtualTourUrl;
    }
    if (project.locale !== undefined) project.locale = sanitizeLocale(project.locale);
    const publishAddressMode = sanitizePublishAddressMode(project.publishAddressMode);
    const ent = await getTenantEntitlements(env.DB, store);
    const trialError = await expiredPlanWriteError(env.DB, store, ent.planTier);
    if (trialError) return trialError;
    const addressError = publishAddressLimit(publishAddressMode, ent);
    if (addressError) return addressError;
    project.publishAddressMode = publishAddressMode;
    let activeSubdomain = null;
    if (publishAddressMode === "subdomain") {
      const subCheck = await checkTenantSubdomain(env.DB, store, String(project.publishSubdomain || slug));
      if (!subCheck.ok) {
        return errorResponse(subCheck.code === "RESERVED_SUBDOMAIN" ? 409 : 400, subCheck.code, subCheck.error);
      }
      project.publishSubdomain = subCheck.label;
      activeSubdomain = subCheck.host;
      const conflictSub = await env.DB.prepare(
        "SELECT site_id FROM site_domains WHERE domain = ? AND site_id <> ? LIMIT 1"
      ).bind(subCheck.host, identity.site_id).first();
      if (conflictSub) {
        return errorResponse(409, "SUBDOMAIN_IN_USE", `Subdomain "${subCheck.host}" đã được một dự án khác sử dụng.`);
      }
    }
    if (RESERVED_RE_SLUGS.has(slug)) return errorResponse(409, "RESERVED_SLUG", "Đường dẫn này dành cho hệ thống.");
    if (!isReSubdomainChangesOpen()) {
      const managedRows = (await env.DB.prepare(
        "SELECT LOWER(domain) AS domain FROM site_domains WHERE site_id = ? AND tenant_id = ? AND verification_token = 'bestsell-managed-subdomain' ORDER BY domain ASC"
      ).bind(identity.site_id, store).all()).results || [];
      const nextHost = activeSubdomain ? String(activeSubdomain).toLowerCase() : "";
      const unchanged = nextHost
        ? (managedRows.length === 1 && managedRows[0].domain === nextHost)
        : (managedRows.length === 0);
      if (!unchanged) {
        return errorResponse(
          409,
          "SUBDOMAIN_CHANGES_PAUSED",
          "Tạm thời chưa thể thay đổi tên miền phụ của dự án. Nội dung chưa được xuất bản."
        );
      }
    }
    const claimed = await env.DB.prepare(
      "INSERT INTO staging_site_routes (slug, site_id) SELECT p.slug, p.site_id FROM re_projects p WHERE p.project_id = ? " +
      "AND NOT EXISTS (SELECT 1 FROM site_slug_redirects WHERE old_slug = p.slug AND site_id <> p.site_id) " +
      "ON CONFLICT (slug) DO UPDATE SET site_id = excluded.site_id WHERE staging_site_routes.site_id = excluded.site_id RETURNING slug"
    ).bind(identity.project_id).first();
    if (!claimed) return errorResponse(409, "SLUG_IN_USE", "Đường dẫn công khai đã được dùng.");
    // Sync managed *.bestsell.vn subdomain in site_domains atomically
    if (activeSubdomain) {
      const label = project.publishSubdomain;
      const needsGrant = label.length <= 3 || PREMIUM_SUBDOMAIN_LABELS.has(label);
      const [claim] = await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
          "SELECT ?, ?, ?, 'bestsell-managed-subdomain', 'verified', 'active', 1, ?, ?, ?, ? " +
          "WHERE (EXISTS (SELECT 1 FROM reserved_subdomains WHERE label=? AND assigned_tenant_id=?) " +
          "OR (?=0 AND NOT EXISTS (SELECT 1 FROM reserved_subdomains WHERE label=?))) " +
          "AND (SELECT COUNT(*) FROM site_domains WHERE tenant_id=? AND site_id<>? AND verification_token='bestsell-managed-subdomain') < ? "  +
          "ON CONFLICT (domain) DO UPDATE SET dns_status='verified', ssl_status='active', is_primary=1, verified_at=excluded.verified_at, updated_at=excluded.updated_at " +
          "WHERE site_domains.site_id=excluded.site_id AND site_domains.tenant_id=excluded.tenant_id"
        ).bind(activeSubdomain, identity.site_id, store, "2099-12-31T23:59:59.000Z", now, now, now, label, store, Number(needsGrant), label, store, identity.site_id, ent.maxSubdomains),
        env.DB.prepare(
          "DELETE FROM site_domains WHERE changes()=1 AND site_id=? AND tenant_id=? AND verification_token='bestsell-managed-subdomain' AND domain<>?"
        ).bind(identity.site_id, store, activeSubdomain)
      ]);
      if (Number(claim.meta?.changes ?? claim.changes) !== 1) {
        return errorResponse(409, "SUBDOMAIN_UNAVAILABLE", "Đã chạm hạn mức tên miền con, tên đã được sử dụng hoặc quyền cấp tên vừa thay đổi.");
      }
    } else {
      await env.DB.prepare(
        "DELETE FROM site_domains WHERE site_id = ? AND tenant_id = ? AND verification_token = 'bestsell-managed-subdomain'"
      ).bind(identity.site_id, store).run();
    }
    const published = await env.DB.prepare(
      "UPDATE re_projects SET published_json = json_set(?, '$.slug', slug), published_at = ? WHERE project_id = ? RETURNING slug"
    ).bind(JSON.stringify(project), now, identity.project_id).first();
    const activeCustomRow = await env.DB.prepare(
      "SELECT domain FROM site_domains WHERE site_id = ? AND tenant_id = ? AND verification_token <> 'bestsell-managed-subdomain' AND dns_status = 'verified' AND ssl_status = 'active' ORDER BY verified_at DESC LIMIT 1"
    ).bind(identity.site_id, store).first();
    const activeCustomDomain = activeCustomRow?.domain || null;
    const isLocalOrigin = url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname.endsWith(".localhost");
    const localSubdomainUrl = activeSubdomain && isLocalOrigin
      ? `http://${project.publishSubdomain}.localhost${url.port ? ":" + url.port : ""}/`
      : null;
    const preferredPublicUrl = publishAddressMode === "custom_domain" && activeCustomDomain
      ? `https://${activeCustomDomain}/`
      : publishAddressMode === "subdomain" && activeSubdomain
        ? (localSubdomainUrl || `https://${activeSubdomain}/`)
        : "/" + published.slug;
    return jsonResponse(200, {
      project: { ...project, slug: published.slug },
      publishedAt: now,
      projectId: identity.project_id,
      siteId: identity.site_id,
      publicUrl: "/" + published.slug,
      publishAddressMode,
      publishSubdomain: project.publishSubdomain || published.slug,
      activeSubdomain,
      activeCustomDomain,
      preferredPublicUrl,
      publicUrls: {
        subdirectory: "/" + published.slug,
        subdomain: activeSubdomain ? `https://${activeSubdomain}/` : `https://${project.publishSubdomain || published.slug}.bestsell.vn/`,
        localSubdomain: localSubdomainUrl,
        customDomain: activeCustomDomain ? `https://${activeCustomDomain}/` : null,
      },
    });
  }
  if (action === "leads" && method === "GET" && !leadId) {
    const { results } = await env.DB.prepare(
      "SELECT l.id, l.slug, l.name, l.phone, l.email, l.interest, l.source, l.note, l.status, l.created_at AS createdAt, " +
      "p.project_id AS projectId, json_extract(p.draft_json, '$.projectName') AS projectName FROM re_leads l JOIN re_projects p " +
      "ON p.store_id = l.store_id AND p.slug = l.slug WHERE l.store_id = ? AND l.slug = ? ORDER BY l.created_at DESC, l.id DESC LIMIT 100"
    ).bind(store, slug).all();
    return jsonResponse(200, { leads: results });
  }
  if (action === "leads" && method === "PATCH" && leadId) {
    const { body, error } = await readRealEstateBody(request, url);
    if (error) return error;
    if (!RE_STATUS.has(body.status)) return errorResponse(400, "INVALID_STATUS", "Trạng thái khách quan tâm không hợp lệ.");
    const row = await env.DB.prepare(
      "UPDATE re_leads SET status = ? WHERE store_id = ? AND slug = ? AND id = ? RETURNING id, status"
    ).bind(body.status, store, slug, leadId).first();
    if (!row) return errorResponse(404, "LEAD_NOT_FOUND", "Không tìm thấy khách quan tâm.");
    return jsonResponse(200, { lead: row });
  }
  return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
}

async function renderRealEstateHtml(env, url, site, customDomain = null) {
  const template = await env.ASSETS.fetch(new Request(new URL("/saas-ui/demos/re-master/index.html", url.origin)));
  if (!template.ok) return errorResponse(503, "TEMPLATE_UNAVAILABLE", "Trang dự án chưa sẵn sàng.");
  const bootstrap = JSON.stringify({
    siteId: site.site_id,
    projectId: site.project_id,
    customDomain: customDomain || null,
    dataUrl: "/api/public/re-projects/" + encodeURIComponent(site.store_id) + "/" + encodeURIComponent(site.project_id)
  }).replace(/</g, "\\u003c");
  const source = await template.text();
  const html = source.replace("</head>", () => '<link rel="icon" type="image/png" href="/assets/bestsell-favicon.png"><script id="bestsell-site-context" type="application/json">' + bootstrap + '</script></head>')
    .replaceAll("../../assets/", "/assets/").replaceAll("../../js/", "/saas-ui/js/").replaceAll('src="re-master-page.js"', 'src="/saas-ui/demos/re-master/re-master-page.js"');
  const headers = applyCspHeader({ ...publicPageSecurityHeaders(env), "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }, env, "public");
  return new Response(html, { headers });
}

async function handleRealEstateSite(request, env, url, hostCtx = null) {
  if (!env?.DB || !env.ASSETS || (request.method !== "GET" && request.method !== "HEAD")) return null;

  if (hostCtx && hostCtx.kind === "tenant_host") {
    if (hostCtx.targetKind === "shop") {
      return null;
    }
    if (hostCtx.targetKind === "studio" || hostCtx.targetKind === "builder_site") {
      if (url.pathname === "/" || url.pathname === "") {
        return await handlePublishedStudioPage(request, env, "/sites/" + hostCtx.tenantId + "/home");
      }
      const pageSlug = url.pathname.slice(1).replace(/\/$/, "");
      if (pageLabels.has(pageSlug)) {
        return await handlePublishedStudioPage(request, env, "/sites/" + hostCtx.tenantId + "/" + pageSlug);
      }
      return errorResponse(404, "NOT_FOUND", "Không tìm thấy trang.");
    }
    if (hostCtx.targetKind === "re_project") {
      if (url.pathname === "/" || url.pathname === "") {
        const proj = await env.DB.prepare(
          "SELECT store_id, project_id, site_id, slug FROM re_projects WHERE site_id = ? AND store_id = ? AND published_json IS NOT NULL LIMIT 1"
        ).bind(hostCtx.siteId, hostCtx.tenantId).first();
        if (!proj) return errorResponse(404, "PROJECT_NOT_FOUND", "Dự án chưa xuất bản.");
        return renderRealEstateHtml(env, url, proj, hostCtx.domain);
      }
      const slug = url.pathname.slice(1).replace(/\/$/, "");
      if (!RE_SLUG.test(slug) || slug.length > 80 || RESERVED_RE_SLUGS.has(slug)) {
        return errorResponse(404, "PROJECT_NOT_FOUND", "Không tìm thấy dự án.");
      }
      const site = await env.DB.prepare(
        "SELECT p.store_id, p.project_id, p.site_id, p.slug FROM (" +
        "SELECT site_id FROM staging_site_routes WHERE slug = ? AND site_id = ? UNION ALL " +
        "SELECT site_id FROM site_slug_redirects WHERE old_slug = ? AND site_id = ?" +
        ") route JOIN re_projects p ON p.site_id = route.site_id WHERE p.store_id = ? AND p.published_json IS NOT NULL LIMIT 1"
      ).bind(slug, hostCtx.siteId, slug, hostCtx.siteId, hostCtx.tenantId).first();
      if (!site) return errorResponse(404, "PROJECT_NOT_FOUND", "Không tìm thấy dự án trên tên miền này.");
      if (slug !== site.slug) return new Response(null, {
        status: 302, headers: { ...baseSecurityHeaders(), Location: "/" + site.slug + url.search, "Cache-Control": "no-store" }
      });
      return renderRealEstateHtml(env, url, site, hostCtx.domain);
    }
    return errorResponse(404, "NOT_FOUND", "Không tìm thấy trang.");
  }

  const trustedHost = resolveTrustedHost(request, env, url);
  const normalizedHost = normalizeCustomDomain(trustedHost);
  const managedSub = extractBestSellSubdomainHost(trustedHost, request);
  const hostDomain = managedSub ? managedSub.host : normalizedHost;

  // Nhịp 3A + Managed *.bestsell.vn Subdomain routing at root path "/"
  if (url.pathname === "/" || url.pathname === "") {
    if (normalizedHost) {
      const domainSite = await env.DB.prepare(
        "SELECT p.store_id, p.project_id, p.site_id, p.slug, d.domain " +
        "FROM site_domains d JOIN re_projects p ON p.site_id = d.site_id AND p.store_id = d.tenant_id " +
        "WHERE d.domain = ? AND d.dns_status = 'verified' AND d.ssl_status = 'active' AND p.published_json IS NOT NULL LIMIT 1"
      ).bind(normalizedHost).first();
      if (domainSite) {
        return renderRealEstateHtml(env, url, domainSite, domainSite.domain);
      }
    }
    if (managedSub) {
      const subSite = await env.DB.prepare(
        "SELECT p.store_id, p.project_id, p.site_id, p.slug, d.domain " +
        "FROM site_domains d JOIN re_projects p ON p.site_id = d.site_id AND p.store_id = d.tenant_id " +
        "WHERE d.domain = ? AND d.dns_status = 'verified' AND d.ssl_status = 'active' AND p.published_json IS NOT NULL LIMIT 1"
      ).bind(managedSub.host).first();
      if (subSite) {
        return renderRealEstateHtml(env, url, subSite, subSite.domain);
      }
    }
    if (hostDomain) {
      const studioDomain = await env.DB.prepare(
        "SELECT tenant_id FROM site_domains WHERE domain = ? AND dns_status = 'verified' AND ssl_status = 'active' LIMIT 1"
      ).bind(hostDomain).first();
      if (studioDomain?.tenant_id) {
        return await handlePublishedStudioPage(request, env, "/sites/" + studioDomain.tenant_id + "/home");
      }
    }
    return null;
  }

  const slug = url.pathname.slice(1).replace(/\/$/, "");
  if (hostDomain && pageLabels.has(slug)) {
    const studioDomain = await env.DB.prepare(
      "SELECT tenant_id FROM site_domains WHERE domain = ? AND dns_status = 'verified' AND ssl_status = 'active' LIMIT 1"
    ).bind(hostDomain).first();
    if (studioDomain?.tenant_id) {
      return await handlePublishedStudioPage(request, env, "/sites/" + studioDomain.tenant_id + "/" + slug);
    }
  }
  if (!RE_SLUG.test(slug) || slug.length > 80 || RESERVED_RE_SLUGS.has(slug)) return null;
  const site = await env.DB.prepare(
    "SELECT p.store_id, p.project_id, p.site_id, p.slug FROM (" +
    "SELECT site_id FROM staging_site_routes WHERE slug = ? UNION ALL " +
    "SELECT site_id FROM site_slug_redirects WHERE old_slug = ?" +
    ") route JOIN re_projects p ON p.site_id = route.site_id WHERE p.published_json IS NOT NULL LIMIT 1"
  ).bind(slug, slug).first();
  if (!site) return null;
  if (slug !== site.slug) return new Response(null, {
    status: 302, headers: { ...baseSecurityHeaders(), Location: "/" + site.slug + url.search, "Cache-Control": "no-store" }
  });
  return renderRealEstateHtml(env, url, site, null);
}

const DEAL_STAGES = new Set(["NEW_LEAD", "QUOTED", "VISIT_BOOKED", "NEGOTIATING", "RESERVED", "CLOSED_WON", "CANCELLED"]);
const BOOKING_STATES = new Set(["BOOKED", "RESCHEDULED", "COMPLETED", "CANCELLED", "NO_SHOW"]);
const QUOTE_UPDATE_STATES = new Set(["SENT", "ACCEPTED"]);
const QUOTE_FIELDS = "id, deal_id, version, unit_code, price_vnd, discount_note, payment_plan, loan_summary, status, public_token, created_at";

function decorateQuote(row) {
  if (!row) return row;
  return {
    ...row,
    publicUrl: row.public_token ? "/quote/" + row.public_token : null,
  };
}

function deriveRefCode(email, fallbackId) {
  const prefix = String(email || "").split("@")[0].trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "");
  if (prefix && prefix.length >= 2) return prefix.slice(0, 36);
  return String(fallbackId || "").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "").slice(0, 36);
}

async function getTenantDealMembers(db, tenant) {
  const byId = new Map();
  for (const a of ACCOUNT_DEFS) {
    if (a.storeId === tenant && isDealRole(a.role)) {
      byId.set(a.id, {
        id: a.id,
        name: a.name,
        role: a.role,
        refCode: deriveRefCode(a.email, a.id),
        phone: a.phone || "",
      });
    }
  }
  try {
    const { results } = await db.prepare(
      "SELECT m.user_id AS id, COALESCE(NULLIF(u.alias, ''), u.email, m.user_id) AS name, u.email AS email, m.role " +
      "FROM store_memberships m LEFT JOIN users u ON u.id = m.user_id " +
      "WHERE m.store_id = ? AND m.status = 'active' ORDER BY m.created_at ASC"
    ).bind(tenant).all();
    for (const r of results || []) {
      if (isDealRole(r.role)) {
        const existing = byId.get(r.id);
        byId.set(r.id, {
          id: r.id,
          name: r.name,
          role: r.role,
          refCode: deriveRefCode(r.email, r.id),
          phone: existing?.phone || "",
        });
      }
    }
  } catch {}
  return Array.from(byId.values());
}

async function resolveProjectReferralAgent(db, tenant, rawRef) {
  const key = String(rawRef || "").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "").slice(0, 64);
  if (!key) return null;
  try {
    const ent = await getTenantEntitlements(db, tenant);
    if (!ent?.features?.crmRouting) return null;
  } catch {}
  const members = await getTenantDealMembers(db, tenant);
  const found = members.find(m =>
    String(m.refCode || "").toLowerCase() === key ||
    String(m.id || "").toLowerCase() === key
  );
  if (!found) return null;
  return {
    id: found.id,
    name: found.name,
    role: found.role,
    refCode: found.refCode,
    phone: found.phone || "",
  };
}

async function getEligibleSalesAgents(db, tenant) {
  const all = await getTenantDealMembers(db, tenant);
  const salesOnly = all.filter(a => a.role === "sales_agent");
  return salesOnly.length ? salesOnly : all;
}

function pickNextRoundRobinAgent(agents, lastAssignedUserId) {
  if (!agents.length) return null;
  if (!lastAssignedUserId) return agents[0];
  const idx = agents.findIndex(a => a.id === lastAssignedUserId);
  return agents[(idx + 1) % agents.length];
}

async function getTenantRoutingSettings(db, tenant) {
  try {
    const row = await db.prepare(
      "SELECT auto_assign_mode, sla_minutes, last_assigned_user_id, updated_at FROM tenant_routing_settings WHERE tenant_id = ? LIMIT 1"
    ).bind(tenant).first();
    if (row) {
      return {
        mode: row.auto_assign_mode === "round_robin" ? "round_robin" : "manual",
        slaMinutes: Math.max(1, Math.min(1440, Number(row.sla_minutes) || 15)),
        lastAssignedUserId: row.last_assigned_user_id || null,
        updatedAt: row.updated_at || null,
      };
    }
  } catch {
    // Graceful fallback if an isolated test DB has not applied 0009 yet
  }
  return { mode: "manual", slaMinutes: 15, lastAssignedUserId: null, updatedAt: null };
}

async function preparePublicDealAssignment(db, tenant, dealId, now, referral) {
  let assignedTo = referral?.id ?? null;
  let settings = null;
  if (!assignedTo) {
    settings = await getTenantRoutingSettings(db, tenant);
    if (settings.mode === "round_robin") {
      const agents = await getEligibleSalesAgents(db, tenant);
      assignedTo = pickNextRoundRobinAgent(agents, settings.lastAssignedUserId)?.id ?? null;
    }
  }
  const statements = [];
  if (assignedTo) {
    statements.push(db.prepare("UPDATE deals SET assigned_user_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ?")
      .bind(assignedTo, now, dealId, tenant));
    if (!referral) {
      statements.push(db.prepare(
        "INSERT INTO tenant_routing_settings (tenant_id, auto_assign_mode, sla_minutes, last_assigned_user_id, updated_at) " +
        "VALUES (?, 'round_robin', ?, ?, ?) ON CONFLICT (tenant_id) DO UPDATE " +
        "SET last_assigned_user_id = excluded.last_assigned_user_id, updated_at = excluded.updated_at"
      ).bind(tenant, settings.slaMinutes, assignedTo, now));
    }
  }
  return {assignedTo, statements};
}

async function maybeAutoAssignDeal(db, tenant, dealId, now) {
  const settings = await getTenantRoutingSettings(db, tenant);
  if (settings.mode !== "round_robin") return null;
  const agents = await getEligibleSalesAgents(db, tenant);
  const nextAgent = pickNextRoundRobinAgent(agents, settings.lastAssignedUserId);
  if (!nextAgent) return null;
  await db.prepare(
    "UPDATE deals SET assigned_user_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND assigned_user_id IS NULL"
  ).bind(nextAgent.id, now, dealId, tenant).run();
  await db.prepare(
    "INSERT INTO tenant_routing_settings (tenant_id, auto_assign_mode, sla_minutes, last_assigned_user_id, updated_at) " +
    "VALUES (?, 'round_robin', ?, ?, ?) " +
    "ON CONFLICT (tenant_id) DO UPDATE SET last_assigned_user_id = excluded.last_assigned_user_id, updated_at = excluded.updated_at"
  ).bind(tenant, settings.slaMinutes, nextAgent.id, now).run();
  return nextAgent.id;
}

function decorateDeal(row, slaMinutes = 15) {
  if (!row) return row;
  const createdMs = Date.parse(row.created_at || "");
  const ageMinutes = Number.isFinite(createdMs) ? Math.max(0, Math.floor((Date.now() - createdMs) / 60000)) : 0;
  const isSlaBreached = row.stage === "NEW_LEAD" && ageMinutes >= slaMinutes;
  return {
    ...row,
    assigned_user_name: accountNameById(row.assigned_user_id),
    sla_minutes: slaMinutes,
    age_minutes: ageMinutes,
    is_sla_breached: isSlaBreached,
  };
}

async function loadPublicQuoteView(db, token, scope = null) {
  if (!PUBLIC_QUOTE_TOKEN_RE.test(token)) return null;
  const row = scope
    ? await db.prepare(
        "SELECT q.version, q.unit_code, q.price_vnd, q.discount_note, q.payment_plan, q.loan_summary, q.status, q.created_at, " +
        "d.customer_name, p.slug, p.published_at, p.published_json, p.draft_json " +
        "FROM quotes q JOIN deals d ON d.id = q.deal_id AND d.tenant_id = q.tenant_id " +
        "JOIN re_projects p ON p.project_id = d.project_id AND p.store_id = d.tenant_id " +
        "WHERE q.public_token = ? AND d.tenant_id = ? AND p.project_id = ? LIMIT 1"
      ).bind(token, scope.tenantId, scope.projectId).first()
    : await db.prepare(
        "SELECT q.version, q.unit_code, q.price_vnd, q.discount_note, q.payment_plan, q.loan_summary, q.status, q.created_at, " +
        "d.customer_name, p.slug, p.published_at, p.published_json, p.draft_json " +
        "FROM quotes q JOIN deals d ON d.id = q.deal_id AND d.tenant_id = q.tenant_id " +
        "JOIN re_projects p ON p.project_id = d.project_id AND p.store_id = d.tenant_id " +
        "WHERE q.public_token = ? LIMIT 1"
      ).bind(token).first();
  if (!row) return null;
  let proj = {};
  try {
    proj = JSON.parse(row.published_json || row.draft_json || "{}");
  } catch {
    proj = {};
  }
  const contact = proj.contact && typeof proj.contact === "object" ? proj.contact : {};
  return {
    quote: {
      version: Number(row.version),
      unitCode: row.unit_code || "",
      priceVnd: Number(row.price_vnd),
      discountNote: row.discount_note || "",
      paymentPlan: row.payment_plan || "",
      loanSummary: row.loan_summary || "",
      status: row.status,
      isSuperseded: row.status === "SUPERSEDED",
      createdAt: row.created_at,
    },
    customer: {
      name: row.customer_name || "Quý khách hàng",
    },
    project: {
      projectName: proj.projectName || "Dự án Bất động sản",
      tagline: proj.tagline || "",
      developer: proj.developer || "",
      targetDomain: proj.targetDomain || "",
      publicUrl: row.published_at ? "/" + row.slug : null,
      hotline: contact.hotline || "",
      hotlineDisplay: contact.hotlineDisplay || contact.hotline || "",
      zalo: contact.zalo || contact.hotline || "",
      email: contact.email || "",
      salesOffice: contact.salesOffice || "",
    },
  };
}

async function handlePublicQuoteApi(request, env, url, hostCtx = null) {
  if (!env?.DB) return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu.");
  if (request.method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  const m = /^\/api\/public\/quotes\/([^/]+)$/.exec(url.pathname);
  if (!m) return errorResponse(404, "QUOTE_NOT_FOUND", "Không tìm thấy báo giá.");
  let scope = null;
  if (hostCtx && hostCtx.kind === "tenant_host") {
    if (hostCtx.targetKind !== "re_project") {
      return errorResponse(404, "QUOTE_NOT_FOUND", "Liên kết báo giá không thuộc tên miền này.");
    }
    scope = { tenantId: hostCtx.tenantId, projectId: hostCtx.projectId };
  }
  const view = await loadPublicQuoteView(env.DB, m[1], scope);
  if (!view) return errorResponse(404, "QUOTE_NOT_FOUND", "Liên kết báo giá không tồn tại hoặc không hợp lệ.");
  return jsonResponse(200, { ok: true, ...view });
}

async function handlePublicQuotePage(request, env, url, hostCtx = null) {
  if (!env?.DB) return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu.");
  if (request.method !== "GET" && request.method !== "HEAD") {
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  }
  const m = /^\/quote\/([^/]+)\/?$/.exec(url.pathname);
  const headers = applyCspHeader({ ...baseSecurityHeaders(), "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }, env, "public");
  let scope = null;
  let blockedByHost = false;
  if (hostCtx && hostCtx.kind === "tenant_host") {
    if (hostCtx.targetKind !== "re_project") blockedByHost = true;
    else scope = { tenantId: hostCtx.tenantId, projectId: hostCtx.projectId };
  }
  const view = !blockedByHost && m ? await loadPublicQuoteView(env.DB, m[1], scope) : null;
  if (!view) {
    const notFoundHtml = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Không tìm thấy báo giá | Bestsell</title><style>*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;padding:24px}.box{max-width:520px;margin:40px auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:24px}</style></head><body><main class="box"><h1>Không tìm thấy báo giá</h1><p>Liên kết báo giá không hợp lệ hoặc đã bị gỡ.</p></main></body></html>`;
    return new Response(request.method === "HEAD" ? null : notFoundHtml, { status: 404, headers });
  }

  const { quote, customer, project } = view;
  const isEn = (url.searchParams.get("lang") || "").trim().toLowerCase() === "en";
  const lang = isEn ? "en" : "vi";
  const priceText = new Intl.NumberFormat(isEn ? "en-US" : "vi-VN").format(quote.priceVnd) + (isEn ? " VND" : " ₫");
  const usdApprox = Math.round(quote.priceVnd / 25400);
  const usdText = "~USD " + new Intl.NumberFormat("en-US").format(usdApprox);
  const createdText = new Date(quote.createdAt).toLocaleString(isEn ? "en-US" : "vi-VN");
  const phoneDigits = String(project.hotline || "").replace(/\D/g, "");
  const zaloDigits = String(project.zalo || project.hotline || "").replace(/\D/g, "");
  const statusMap = isEn
    ? {
        DRAFT: "Reference Draft",
        SENT: "Issued",
        SUPERSEDED: "Outdated Version (Superseded)",
        ACCEPTED: "Acknowledged by Client",
      }
    : {
        DRAFT: "Bản nháp tham khảo",
        SENT: "Đã phát hành",
        SUPERSEDED: "Phiên bản cũ (đã thay thế)",
        ACCEPTED: "Khách đã xác nhận tham khảo",
      };
  const statusLabel = statusMap[quote.status] || quote.status;
  const supersededBanner = quote.isSuperseded
    ? (isEn
        ? `<div class="warn-banner" role="alert"><strong>Outdated Version Notice (SUPERSEDED):</strong> Quote v${quote.version} has been replaced by a newer revision. Please contact your advisor for the latest quotation.</div>`
        : `<div class="warn-banner" role="alert"><strong>Lưu ý phiên bản cũ (SUPERSEDED):</strong> Báo giá v${quote.version} này đã có phiên bản cập nhật mới hơn. Vui lòng liên hệ tư vấn viên để nhận bản mới nhất.</div>`)
    : "";
  const switchUrl = url.pathname + (isEn ? "?lang=vi" : "?lang=en");
  const switchLabel = isEn ? "Xem bản Tiếng Việt (VI)" : "English Version (EN)";

  const html = `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${isEn ? `Reference Quote v${quote.version}` : `Phiếu báo giá v${quote.version}`} – ${escapeHtml(project.projectName)}</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f1f5f9; color: #0f172a; line-height: 1.55; padding: 16px; }
    .sheet { max-width: 720px; width: 100%; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 18px; overflow: hidden; box-shadow: 0 12px 32px rgba(15, 23, 42, 0.08); }
    .hero { background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%); color: #f8fafc; padding: 24px 20px; }
    .hero-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 6px; }
    .eyebrow { display: inline-block; font-size: 0.76rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: #fbbf24; }
    .lang-pill { display: inline-flex; align-items: center; padding: 4px 10px; border-radius: 999px; background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.24); color: #f8fafc; font-size: 0.76rem; font-weight: 700; text-decoration: none; }
    .hero h1 { margin: 0 0 6px; font-size: clamp(1.35rem, 4.5vw, 1.85rem); line-height: 1.25; overflow-wrap: anywhere; }
    .hero p { margin: 0; color: #cbd5e1; font-size: 0.92rem; overflow-wrap: anywhere; }
    .body { padding: 20px; display: flex; flex-direction: column; gap: 16px; }
    .warn-banner { background: #fffbeb; border: 1px solid #f59e0b; color: #92400e; border-radius: 12px; padding: 12px 14px; font-size: 0.9rem; overflow-wrap: anywhere; }
    .price-card { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 14px; padding: 16px; display: grid; gap: 6px; }
    .price-label { font-size: 0.82rem; color: #475569; font-weight: 600; }
    .price-value { font-size: clamp(1.5rem, 5vw, 2rem); font-weight: 800; color: #0f172a; letter-spacing: -0.02em; overflow-wrap: anywhere; }
    .price-usd { font-size: 0.88rem; color: #475569; font-weight: 600; }
    .meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
    .meta-box { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px; min-width: 0; overflow-wrap: anywhere; }
    .meta-box span { display: block; font-size: 0.76rem; color: #64748b; margin-bottom: 3px; }
    .meta-box strong { font-size: 0.95rem; color: #0f172a; }
    .detail-block { border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; background: #fff; overflow-wrap: anywhere; }
    .detail-block h2 { margin: 0 0 6px; font-size: 0.95rem; color: #0f172a; }
    .detail-block p { margin: 0; color: #334155; font-size: 0.92rem; white-space: pre-wrap; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 10px 16px; border-radius: 10px; font-weight: 700; font-size: 0.9rem; text-decoration: none; border: 1px solid transparent; cursor: pointer; }
    .btn-primary { background: #0f172a; color: #ffffff; }
    .btn-zalo { background: #0284c7; color: #ffffff; }
    .btn-outline { background: #ffffff; color: #0f172a; border-color: #cbd5e1; }
    .disclaimer { background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 14px 20px; font-size: 0.8rem; color: #475569; }
    @media print { body { background: #fff; padding: 0; } .sheet { box-shadow: none; border: none; } .no-print { display: none !important; } }
  </style>
  <link rel="icon" type="image/png" href="/assets/bestsell-favicon.png">
</head>
<body>
  <article class="sheet">
    <header class="hero">
      <div class="hero-top">
        <div class="eyebrow">${isEn ? `Reference Quotation • Version v${quote.version}` : `Phiếu báo giá tham khảo • Phiên bản v${quote.version}`}</div>
        <a class="lang-pill no-print" href="${escapeHtml(switchUrl)}">${escapeHtml(switchLabel)}</a>
      </div>
      <h1>${escapeHtml(project.projectName)}</h1>
      ${project.developer ? `<p>${isEn ? "Developer:" : "Đơn vị phát triển:"} ${escapeHtml(project.developer)}</p>` : ""}
    </header>
    <div class="body">
      ${supersededBanner}
      <div class="meta-grid">
        <div class="meta-box"><span>${isEn ? "Prepared for" : "Kính gửi khách hàng"}</span><strong>${escapeHtml(customer.name)}</strong></div>
        <div class="meta-box"><span>${isEn ? "Unit / Residence Code" : "Mã căn / sản phẩm"}</span><strong>${escapeHtml(quote.unitCode || (isEn ? "Per advisor sheet" : "Theo tư vấn dự án"))}</strong></div>
        <div class="meta-box"><span>${isEn ? "Quotation Status" : "Trạng thái báo giá"}</span><strong>${escapeHtml(statusLabel)}</strong></div>
        <div class="meta-box"><span>${isEn ? "Issued Date" : "Ngày phát hành"}</span><strong>${escapeHtml(createdText)}</strong></div>
      </div>
      <div class="price-card">
        <div class="price-label">${isEn ? "Reference Quoted Price" : "Giá báo tham khảo (VND)"}</div>
        <div class="price-value">${escapeHtml(priceText)}</div>
        <div class="price-usd">${escapeHtml(isEn ? `Indicative equivalent: ${usdText}` : `Quy đổi tham khảo: ${usdText}`)}</div>
        ${quote.discountNote ? `<div style="font-size:0.9rem;color:#0f766e;font-weight:600;overflow-wrap:anywhere;">${isEn ? "Incentive / Discount:" : "Ưu đãi / chiết khấu:"} ${escapeHtml(quote.discountNote)}</div>` : ""}
      </div>
      ${quote.paymentPlan ? `<section class="detail-block"><h2>${isEn ? "Indicative Payment Schedule" : "Tiến độ thanh toán dự kiến"}</h2><p>${escapeHtml(quote.paymentPlan)}</p></section>` : ""}
      ${quote.loanSummary ? `<section class="detail-block"><h2>${isEn ? "Mortgage & Financing Overview" : "Phương án hỗ trợ vay ngân hàng"}</h2><p>${escapeHtml(quote.loanSummary)}</p></section>` : ""}
      ${project.salesOffice ? `<section class="detail-block"><h2>${isEn ? "Sales Gallery / Showflat" : "Văn phòng bán hàng / Nhà mẫu"}</h2><p>${escapeHtml(project.salesOffice)}</p></section>` : ""}
      <div class="actions no-print">
        ${phoneDigits ? `<a class="btn btn-primary" href="tel:${escapeHtml(phoneDigits)}">${isEn ? "Call Advisor" : "Gọi tư vấn"} ${escapeHtml(project.hotlineDisplay)}</a>` : ""}
        ${zaloDigits ? `<a class="btn btn-zalo" href="https://zalo.me/${escapeHtml(zaloDigits)}" target="_blank" rel="noopener">${isEn ? "Chat via Zalo" : "Nhắn Zalo tư vấn"}</a>` : ""}
        ${project.publicUrl ? `<a class="btn btn-outline" href="${escapeHtml(project.publicUrl + (isEn ? "?lang=en" : ""))}">${isEn ? "View Property Page" : "Xem trang dự án"}</a>` : ""}
        <button type="button" class="btn btn-outline" onclick="window.print()">${isEn ? "Print / Save PDF" : "In / Lưu PDF"}</button>
      </div>
    </div>
    <footer class="disclaimer">
      ${isEn
        ? `This indicative quotation is issued via Bestsell Real Estate Studio for informational purposes only. This page <strong>does not collect online property deposits or purchase payments</strong>.`
        : `Phiếu báo giá tham khảo được phát hành qua nền tảng Bestsell Real Estate Studio. Trang này chỉ phục vụ xem thông tin, <strong>không thu tiền đặt cọc hoặc giao dịch trực tuyến</strong>.`}
    </footer>
  </article>
</body>
</html>`;
  return new Response(request.method === "HEAD" ? null : html, { status: 200, headers });
}

async function handleDealApi(request, env, url) {
  const db = env?.DB;
  if (!db) return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu.");
  const session = await getAuthenticatedSession(request, env);
  if (!session) return errorResponse(401, "UNAUTHENTICATED", "Hãy đăng nhập để dùng Deal CRM.");
  const memErr = requireActiveStoreMembership(session);
  if (memErr) return memErr;
  if (!isDealRole(session.role)) return errorResponse(403, "FORBIDDEN_ROLE", "Tài khoản không có quyền truy cập Deal CRM.");
  const tenant = session.store_id;
  const isSale = session.role === "sales_agent";
  const path = url.pathname;
  const method = request.method;
  const denied = () => errorResponse(403, "FORBIDDEN_RESOURCE", "Không có quyền truy cập mục này.");
  const unsupported = () => errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");

  if (path === "/api/deals/routing") {
    const settings = await getTenantRoutingSettings(db, tenant);
    const agents = (await getEligibleSalesAgents(db, tenant)).map(a => ({ id: a.id, name: a.name, role: a.role }));
    const unassignedRow = await db.prepare(
      "SELECT COUNT(*) AS cnt FROM deals WHERE tenant_id = ? AND assigned_user_id IS NULL AND stage = 'NEW_LEAD'"
    ).bind(tenant).first();
    const unassignedCount = Number(unassignedRow?.cnt || 0);

    if (method === "GET") {
      return jsonResponse(200, {
        ok: true,
        ...settings,
        salesAgents: agents,
        unassignedCount,
      });
    }
    if (method === "PATCH") {
      if (!isManagerRole(session.role)) {
        return errorResponse(403, "FORBIDDEN_ROLE", "Chỉ Chủ shop hoặc Quản lý được đổi cấu hình chia Lead & SLA.");
      }
      const ent = await getTenantEntitlements(db, tenant);
      if (!ent.features.crmRouting) {
        return planLimitResponse("crmRouting", "Tự động chia Lead Round-Robin & cảnh báo SLA chỉ mở từ gói Pro / Sàn BĐS.", ent);
      }
      const { body, error } = await readRealEstateBody(request, url);
      if (error) return error;
      const nextMode = Object.hasOwn(body, "mode") ? String(body.mode || "").trim().toLowerCase() : settings.mode;
      if (nextMode !== "manual" && nextMode !== "round_robin") {
        return errorResponse(400, "INVALID_ROUTING_MODE", "Chế độ chia Lead chỉ chấp nhận manual hoặc round_robin.");
      }
      const rawSla = Object.hasOwn(body, "slaMinutes") ? Number(body.slaMinutes) : settings.slaMinutes;
      if (!Number.isInteger(rawSla) || rawSla < 1 || rawSla > 1440) {
        return errorResponse(400, "INVALID_SLA_MINUTES", "Thời gian SLA phải là số nguyên từ 1 đến 1440 phút.");
      }
      const now = new Date().toISOString();
      await db.prepare(
        "INSERT INTO tenant_routing_settings (tenant_id, auto_assign_mode, sla_minutes, last_assigned_user_id, updated_at) " +
        "VALUES (?, ?, ?, ?, ?) " +
        "ON CONFLICT (tenant_id) DO UPDATE SET auto_assign_mode = excluded.auto_assign_mode, sla_minutes = excluded.sla_minutes, updated_at = excluded.updated_at"
      ).bind(tenant, nextMode, rawSla, settings.lastAssignedUserId, now).run();
      return jsonResponse(200, {
        ok: true,
        mode: nextMode,
        slaMinutes: rawSla,
        lastAssignedUserId: settings.lastAssignedUserId,
        updatedAt: now,
        salesAgents: agents,
        unassignedCount,
      });
    }
    return unsupported();
  }

  if (path === "/api/deals/routing/distribute") {
    if (method !== "POST") return unsupported();
    if (!isManagerRole(session.role)) {
      return errorResponse(403, "FORBIDDEN_ROLE", "Chỉ Chủ shop hoặc Quản lý được chia Pool Lead chung.");
    }
    const originError = requireSameOrigin(request, url);
    if (originError) return originError;
    const settings = await getTenantRoutingSettings(db, tenant);
    const agents = await getEligibleSalesAgents(db, tenant);
    if (!agents.length) {
      return errorResponse(400, "NO_SALES_AGENTS", "Cửa hàng chưa có chuyên viên Sale để chia Lead.");
    }
    const { results: poolDeals } = await db.prepare(
      "SELECT id FROM deals WHERE tenant_id = ? AND assigned_user_id IS NULL AND stage = 'NEW_LEAD' ORDER BY created_at ASC, id ASC LIMIT 200"
    ).bind(tenant).all();
    const now = new Date().toISOString();
    let cursor = settings.lastAssignedUserId;
    const assignments = [];
    for (const row of poolDeals) {
      const nextAgent = pickNextRoundRobinAgent(agents, cursor);
      if (!nextAgent) break;
      await db.prepare(
        "UPDATE deals SET assigned_user_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND assigned_user_id IS NULL"
      ).bind(nextAgent.id, now, row.id, tenant).run();
      cursor = nextAgent.id;
      assignments.push({ dealId: row.id, assignedUserId: nextAgent.id, assignedUserName: nextAgent.name });
    }
    if (assignments.length) {
      await db.prepare(
        "INSERT INTO tenant_routing_settings (tenant_id, auto_assign_mode, sla_minutes, last_assigned_user_id, updated_at) " +
        "VALUES (?, ?, ?, ?, ?) " +
        "ON CONFLICT (tenant_id) DO UPDATE SET last_assigned_user_id = excluded.last_assigned_user_id, updated_at = excluded.updated_at"
      ).bind(tenant, settings.mode, settings.slaMinutes, cursor, now).run();
    }
    return jsonResponse(200, {
      ok: true,
      distributedCount: assignments.length,
      lastAssignedUserId: cursor,
      assignments,
    });
  }

  if (path === "/api/deals/analytics") {
    if (method !== "GET") return unsupported();
    const routingSettings = await getTenantRoutingSettings(db, tenant);
    const projectId = (url.searchParams.get("projectId") || "").trim() || null;
    if (projectId) {
      if (!RE_ID.test(projectId)) return errorResponse(400, "INVALID_PROJECT_ID", "Mã dự án không hợp lệ.");
      const owned = await db.prepare("SELECT 1 FROM re_projects WHERE project_id = ? AND store_id = ?").bind(projectId, tenant).first();
      if (!owned) return denied();
    }
    const params = [tenant];
    let whereExtra = "";
    if (projectId) {
      whereExtra += "AND d.project_id = ? ";
      params.push(projectId);
    }
    if (isSale) {
      whereExtra += "AND d.assigned_user_id = ? ";
      params.push(session.user_id);
    }
    const { results: dealRows } = await db.prepare(
      "SELECT d.id, d.stage, d.assigned_user_id, d.created_at, " +
      "(SELECT COUNT(*) FROM quotes q WHERE q.deal_id = d.id) AS quote_count, " +
      "(SELECT q.price_vnd FROM quotes q WHERE q.deal_id = d.id AND q.status <> 'SUPERSEDED' ORDER BY q.version DESC LIMIT 1) AS latest_quote_vnd, " +
      "(SELECT COUNT(*) FROM bookings b WHERE b.deal_id = d.id) AS booking_count, " +
      "(SELECT COUNT(*) FROM bookings b WHERE b.deal_id = d.id AND b.status IN ('BOOKED','RESCHEDULED')) AS active_booking_count " +
      "FROM deals d WHERE d.tenant_id = ? " + whereExtra
    ).bind(...params).all();

    const byStage = { NEW_LEAD: 0, QUOTED: 0, VISIT_BOOKED: 0, NEGOTIATING: 0, RESERVED: 0, CLOSED_WON: 0, CANCELLED: 0 };
    let totalQuotes = 0;
    let totalBookings = 0;
    let activeBookings = 0;
    let slaBreachedCount = 0;
    let unassignedCount = 0;
    let pipelineValueVnd = 0;
    let wonValueVnd = 0;
    let quotedDealsCount = 0;
    const assigneeMap = new Map();
    const nowMs = Date.now();

    for (const row of dealRows) {
      if (Object.hasOwn(byStage, row.stage)) byStage[row.stage] += 1;
      const qc = Number(row.quote_count || 0);
      const bc = Number(row.booking_count || 0);
      const abc = Number(row.active_booking_count || 0);
      const qVal = Number(row.latest_quote_vnd || 0);
      totalQuotes += qc;
      totalBookings += bc;
      activeBookings += abc;
      if (qVal > 0) {
        quotedDealsCount += 1;
        if (row.stage === "RESERVED" || row.stage === "CLOSED_WON") wonValueVnd += qVal;
        else if (row.stage !== "CANCELLED") pipelineValueVnd += qVal;
      }
      if (!row.assigned_user_id && row.stage === "NEW_LEAD") unassignedCount += 1;
      const createdMs = Date.parse(row.created_at || "");
      const ageMin = Number.isFinite(createdMs) ? Math.max(0, Math.floor((nowMs - createdMs) / 60000)) : 0;
      if (row.stage === "NEW_LEAD" && ageMin >= routingSettings.slaMinutes) slaBreachedCount += 1;

      if (!isSale) {
        const key = row.assigned_user_id || "__unassigned__";
        if (!assigneeMap.has(key)) {
          assigneeMap.set(key, {
            userId: row.assigned_user_id || null,
            name: row.assigned_user_id ? (accountNameById(row.assigned_user_id) || row.assigned_user_id) : "Chưa phân công (Pool chung)",
            totalDeals: 0,
            activePipeline: 0,
            reservedDeals: 0,
            closedWonDeals: 0,
            quoteCount: 0,
            bookingCount: 0,
          });
        }
        const stat = assigneeMap.get(key);
        stat.totalDeals += 1;
        if (row.stage === "QUOTED" || row.stage === "VISIT_BOOKED" || row.stage === "NEGOTIATING") stat.activePipeline += 1;
        if (row.stage === "RESERVED") stat.reservedDeals += 1;
        if (row.stage === "CLOSED_WON") stat.closedWonDeals += 1;
        stat.quoteCount += qc;
        stat.bookingCount += bc;
      }
    }

    const byAssignee = isSale
      ? []
      : Array.from(assigneeMap.values()).sort((a, b) => b.totalDeals - a.totalDeals || a.name.localeCompare(b.name, "vi"));

    return jsonResponse(200, {
      ok: true,
      viewerRole: session.role,
      scopedToUser: isSale ? session.user_id : null,
      projectId,
      summary: {
        totalDeals: dealRows.length,
        activePipeline: byStage.QUOTED + byStage.VISIT_BOOKED + byStage.NEGOTIATING,
        reservedAndWon: byStage.RESERVED + byStage.CLOSED_WON,
        totalQuotes,
        totalBookings,
        activeBookings,
        slaMinutes: routingSettings.slaMinutes,
        slaBreachedCount,
        unassignedCount,
        routingMode: routingSettings.mode,
        pipelineValueVnd,
        wonValueVnd,
        quotedDealsCount,
        byStage,
      },
      byAssignee,
    });
  }

  if (path === "/api/bookings") {
    if (method !== "GET") return unsupported();
    const projectId = (url.searchParams.get("projectId") || "").trim() || null;
    if (projectId) {
      if (!RE_ID.test(projectId)) return errorResponse(400, "INVALID_PROJECT_ID", "Mã dự án không hợp lệ.");
      const owned = await db.prepare("SELECT 1 FROM re_projects WHERE project_id = ? AND store_id = ?").bind(projectId, tenant).first();
      if (!owned) return denied();
    }
    const params = [tenant];
    let whereExtra = "";
    if (projectId) {
      whereExtra += "AND b.project_id = ? ";
      params.push(projectId);
    }
    if (isSale) {
      whereExtra += "AND d.assigned_user_id = ? ";
      params.push(session.user_id);
    }
    const { results } = await db.prepare(
      "SELECT b.id, b.deal_id, b.project_id, b.scheduled_at, b.location, b.status, b.note, b.created_at, " +
      "d.customer_name, d.phone, d.stage AS deal_stage, d.assigned_user_id, d.unit_code, " +
      "json_extract(p.draft_json, '$.projectName') AS project_name " +
      "FROM bookings b JOIN deals d ON b.deal_id = d.id AND b.tenant_id = d.tenant_id " +
      "JOIN re_projects p ON b.project_id = p.project_id AND b.tenant_id = p.store_id " +
      "WHERE b.tenant_id = ? " + whereExtra +
      "ORDER BY CASE WHEN b.status IN ('BOOKED','RESCHEDULED') THEN 0 ELSE 1 END, b.scheduled_at ASC LIMIT 100"
    ).bind(...params).all();
    return jsonResponse(200, {
      ok: true,
      viewerRole: session.role,
      bookings: results.map(r => ({
        ...r,
        assigned_user_name: accountNameById(r.assigned_user_id),
      })),
    });
  }

  const projectRoute = /^\/api\/re-projects\/([a-f0-9]{32})\/deals$/.exec(path);
  if (projectRoute || path === "/api/deals") {
    if (method !== "GET") return unsupported();
    const routingSettings = await getTenantRoutingSettings(db, tenant);
    const projectId = projectRoute?.[1] ?? null;
    if (projectId && !await db.prepare("SELECT 1 FROM re_projects WHERE project_id = ? AND store_id = ?").bind(projectId, tenant).first()) return denied();
    const params = [tenant];
    let whereExtra = "";
    if (projectId) {
      whereExtra += "AND d.project_id = ? ";
      params.push(projectId);
    }
    if (isSale) {
      whereExtra += "AND d.assigned_user_id = ? ";
      params.push(session.user_id);
    }
    const { results } = await db.prepare(
      "SELECT d.*, json_extract(p.draft_json, '$.projectName') AS project_name, l.interest, l.source, " +
      "(SELECT COUNT(*) FROM quotes q WHERE q.deal_id = d.id) AS quote_count, " +
      "(SELECT scheduled_at FROM bookings b WHERE b.deal_id = d.id ORDER BY b.created_at DESC, b.id DESC LIMIT 1) AS last_booking_at " +
      "FROM deals d JOIN re_projects p ON d.project_id = p.project_id AND d.tenant_id = p.store_id " +
      "LEFT JOIN re_leads l ON d.lead_id = l.id WHERE d.tenant_id = ? " +
      whereExtra + "ORDER BY d.created_at DESC, d.id DESC LIMIT 100"
    ).bind(...params).all();
    return jsonResponse(200, {
      deals: results.map(r => decorateDeal(r, routingSettings.slaMinutes)),
      viewerRole: session.role,
      routing: { mode: routingSettings.mode, slaMinutes: routingSettings.slaMinutes },
    });
  }

  const dealRoute = /^\/api\/deals\/([a-f0-9-]{36})(?:\/(quotes|bookings))?$/.exec(path);
  const bookingRoute = /^\/api\/bookings\/([a-f0-9-]{36})$/.exec(path);
  const quoteRoute = /^\/api\/quotes\/([a-f0-9-]{36})$/.exec(path);
  if (!dealRoute && !bookingRoute && !quoteRoute) return errorResponse(404, "NOT_FOUND", "Không tìm thấy mục này.");

  const booking = bookingRoute && await db.prepare("SELECT * FROM bookings WHERE id = ? AND tenant_id = ?").bind(bookingRoute[1], tenant).first();
  const quoteRow = quoteRoute && await db.prepare("SELECT * FROM quotes WHERE id = ? AND tenant_id = ?").bind(quoteRoute[1], tenant).first();
  const targetDealId = dealRoute ? dealRoute[1] : (booking?.deal_id || quoteRow?.deal_id || null);
  const deal = targetDealId && await db.prepare("SELECT * FROM deals WHERE id = ? AND tenant_id = ?").bind(targetDealId, tenant).first();

  if (!deal) return denied();
  if (isSale && deal.assigned_user_id !== session.user_id) return denied();

  const action = dealRoute?.[2];
  if (method === "GET" && action) {
    const sql = action === "quotes"
      ? "SELECT " + QUOTE_FIELDS + " FROM quotes WHERE deal_id = ? AND tenant_id = ? ORDER BY version DESC"
      : "SELECT * FROM bookings WHERE deal_id = ? AND tenant_id = ? ORDER BY scheduled_at DESC, id";
    const { results } = await db.prepare(sql).bind(deal.id, tenant).all();
    return jsonResponse(200, { [action]: action === "quotes" ? results.map(decorateQuote) : results });
  }
  if (method !== (action ? "POST" : "PATCH")) return unsupported();
  const { body, error } = await readRealEstateBody(request, url);
  if (error) return error;
  const now = new Date().toISOString();

  if (quoteRow) {
    const nextStatus = typeof body.status === "string" ? body.status.trim().toUpperCase() : "";
    if (!QUOTE_UPDATE_STATES.has(nextStatus)) {
      return errorResponse(400, "INVALID_QUOTE_STATUS", "Chỉ chấp nhận cập nhật trạng thái báo giá sang SENT hoặc ACCEPTED.");
    }
    if (quoteRow.status === "SUPERSEDED") {
      return errorResponse(409, "QUOTE_SUPERSEDED", "Phiên bản báo giá này đã bị thay thế bởi bản mới hơn.");
    }
    const updatedQuote = await db.prepare(
      "UPDATE quotes SET status = ? WHERE id = ? AND tenant_id = ? RETURNING " + QUOTE_FIELDS
    ).bind(nextStatus, quoteRow.id, tenant).first();
    return jsonResponse(200, { quote: decorateQuote(updatedQuote) });
  }

  if (action === "quotes") {
    const ent = await getTenantEntitlements(db, tenant);
    if (!ent.features.quotes) {
      return planLimitResponse("quotes", "Xuất link báo giá chính thức (/quote) chỉ mở từ gói Pro / Sàn BĐS.", ent);
    }
    if (!Number.isSafeInteger(body.price_vnd) || body.price_vnd <= 0) {
      return errorResponse(400, "INVALID_PRICE", "Giá báo phải là số nguyên dương (VND).");
    }
    const quote = await db.prepare(
      "INSERT INTO quotes (id, deal_id, tenant_id, version, unit_code, price_vnd, discount_note, payment_plan, loan_summary, public_token, created_at) " +
      "SELECT ?, ?, ?, COALESCE(MAX(version), 0) + 1, ?, ?, ?, ?, ?, ?, ? FROM quotes WHERE deal_id = ? RETURNING " + QUOTE_FIELDS
    ).bind(crypto.randomUUID(), deal.id, tenant, trimMax(body.unit_code ?? deal.unit_code, 80), body.price_vnd,
      trimMax(body.discount_note, 1000), trimMax(body.payment_plan, 3000), trimMax(body.loan_summary, 2000),
      crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", ""), now, deal.id).first();
    if (quote?.version > 1) {
      await db.prepare(
        "UPDATE quotes SET status = 'SUPERSEDED' WHERE deal_id = ? AND tenant_id = ? AND version < ? AND status IN ('DRAFT', 'SENT')"
      ).bind(deal.id, tenant, quote.version).run();
    }
    return jsonResponse(201, { quote: decorateQuote(quote) });
  }

  if (action === "bookings" || booking) {
    const status = booking ? (body.status ?? booking.status) : "BOOKED";
    const start = body.scheduled_at ?? booking?.scheduled_at;
    const time = typeof start === "string" && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(start) ? Date.parse(start) : NaN;
    const location = trimMax(body.location ?? booking?.location, 300);
    if (!BOOKING_STATES.has(status) || !Number.isFinite(time) || !location) {
      return errorResponse(400, "INVALID_BOOKING", "Cần thời gian có múi giờ, địa điểm và trạng thái lịch hẹn hợp lệ.");
    }
    const scheduled = new Date(time).toISOString();
    const note = trimMax(body.note ?? booking?.note, 1200);
    const saved = booking
      ? await db.prepare("UPDATE bookings SET scheduled_at = ?, location = ?, status = ?, note = ?, updated_at = ? WHERE id = ? AND tenant_id = ? RETURNING *")
        .bind(scheduled, location, status, note, now, booking.id, tenant).first()
      : await db.prepare("INSERT INTO bookings (id, deal_id, tenant_id, project_id, scheduled_at, location, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *")
        .bind(crypto.randomUUID(), deal.id, tenant, deal.project_id, scheduled, location, note, now, now).first();
    return jsonResponse(booking ? 200 : 201, { booking: saved });
  }

  if (Object.hasOwn(body, "stage") && !DEAL_STAGES.has(body.stage)) {
    return errorResponse(400, "INVALID_STAGE", "Giai đoạn Deal không hợp lệ.");
  }
  if (Object.hasOwn(body, "assigned_user_id")) {
    if (!isManagerRole(session.role)) {
      return errorResponse(403, "FORBIDDEN_ROLE", "Chỉ Chủ shop hoặc Quản lý mới được phân công nhân sự cho Deal.");
    }
    const validMembers = await getTenantDealMembers(db, tenant);
    if (body.assigned_user_id !== null &&
        !validMembers.some(account => account.id === body.assigned_user_id)) {
      return errorResponse(400, "INVALID_ASSIGNEE", "Tài khoản được giao không thuộc nhóm bán hàng của cửa hàng.");
    }
  }
  const fields = [];
  const values = [];
  for (const [key, length] of [["stage", 0], ["assigned_user_id", 0], ["unit_code", 80], ["note", 1200]]) {
    if (!Object.hasOwn(body, key)) continue;
    fields.push(key + " = ?");
    values.push(length ? trimMax(body[key], length) : body[key]);
  }
  if (!fields.length) return errorResponse(400, "EMPTY_UPDATE", "Chọn ít nhất một trường để cập nhật.");
  const updated = await db.prepare("UPDATE deals SET " + fields.join(", ") + ", updated_at = ? WHERE id = ? AND tenant_id = ? RETURNING *")
    .bind(...values, now, deal.id, tenant).first();
  return jsonResponse(200, { deal: decorateDeal(updated) });
}

const MEDIA_INDUSTRIES = new Set([
  "re-condo", "re-township", "re-resort", "re-land",
  "retail-fnb", "services-wellness", "general"
]);
const MEDIA_SLOTS = new Set(["hero", "location", "layout", "news", "gallery"]);
const MAX_MEDIA_BYTES = 3 * 1024 * 1024;
const MAX_MEDIA_JSON_BYTES = 4500000;

function mediaDimensions(bytes, type) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = bytes.length;
  const tag = i => String.fromCharCode(...bytes.subarray(i, i + 4));
  if (type === "image/png") {
    if (n < 57 || tag(12) !== "IHDR" || v.getUint32(8) !== 13) return null;
    let pixels = false;
    for (let i = 8; i + 12 <= n;) {
      const size = v.getUint32(i);
      const end = i + 12 + size;
      if (end > n) return null;
      if (tag(i + 4) === "IDAT" && size) pixels = true;
      if (tag(i + 4) === "IEND") return pixels && !size && end === n ? [v.getUint32(16), v.getUint32(20)] : null;
      i = end;
    }
  } else if (type === "image/webp") {
    if (v.getUint32(4,true) + 8 !== n) return null;
    for (let i = 12; i + 8 <= n;) {
      const size = v.getUint32(i + 4,true), p = i + 8;
      if (p + size > n) return null;
      if (tag(i) === "VP8 " && size > 10 && bytes[p+3] === 157 && bytes[p+4] === 1 && bytes[p+5] === 42)
        return [v.getUint16(p+6,true) & 16383,v.getUint16(p+8,true) & 16383];
      if (tag(i) === "VP8L" && size > 5 && bytes[p] === 47) {
        const bits = v.getUint32(p+1,true);
        return [(bits & 16383)+1,((bits >>> 14) & 16383)+1];
      }
      i = p + size + (size % 2);
    }
  } else if (type === "image/jpeg" && bytes[n-2] === 255 && bytes[n-1] === 217) {
    let dimensions = null;
    for (let i = 2; i + 4 <= n && bytes[i] === 255;) {
      if (bytes[i+1] === 255) { i++; continue; }
      const marker = bytes[i+1], size = v.getUint16(i+2);
      if (size < 2 || i+2+size > n) return null;
      if ([192,193,194].includes(marker) && size >= 8) dimensions = [v.getUint16(i+7),v.getUint16(i+5)];
      if (marker === 218) return i+2+size < n-2 ? dimensions : null;
      i += 2+size;
    }
  }
  return null;
}

function decodeAndDetectImage(rawInput) {
  if (typeof rawInput !== "string" || !rawInput.trim()) {
    return { ok: false, error: "Thiếu dữ liệu ảnh tải lên." };
  }
  let b64 = rawInput.trim();
  const dataUrlIdx = b64.indexOf(";base64,");
  if (b64.startsWith("data:") && dataUrlIdx > 0) {
    b64 = b64.slice(dataUrlIdx + 8);
  }
  b64 = b64.replace(/\s+/g, "");
  if (!b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) {
    return { ok: false, error: "Dữ liệu mã hóa ảnh (base64) không hợp lệ." };
  }
  let bin;
  try {
    bin = atob(b64);
  } catch {
    return { ok: false, error: "Không thể giải mã dữ liệu ảnh." };
  }
  const len = bin.length;
  if (len < 12 || len > MAX_MEDIA_BYTES) {
    return { ok: false, error: "Kích thước ảnh phải từ 12 byte đến tối đa 3 MB." };
  }
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);

  let mimeType = null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    mimeType = "image/jpeg";
  } else if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    mimeType = "image/png";
  } else if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    mimeType = "image/webp";
  }
  if (!mimeType) {
    return { ok: false, error: "Chỉ chấp nhận tệp ảnh thật định dạng JPG, PNG hoặc WebP (chặn SVG/HTML/tệp giả mạo)." };
  }
  const dimensions = mediaDimensions(bytes, mimeType);
  if (!dimensions || dimensions.some(value => value < 1 || value > 8192) || dimensions[0] * dimensions[1] > 32000000) {
    return { ok: false, error: "Ảnh bị lỗi hoặc có kích thước quá lớn. Hãy chọn lại ảnh chuẩn web." };
  }
  return { ok: true, mimeType, sizeBytes: len, cleanBase64: b64 };
}

function formatMediaItem(row) {
  return {
    id: row.id,
    projectId: row.project_id || null,
    industry: row.industry,
    slot: row.slot,
    title: row.title,
    altText: row.alt_text || "",
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    url: "/api/public/media/" + row.id,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

async function ensureShopContentTable(db) {
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS shop_site_content (" +
    "site_slug TEXT PRIMARY KEY, " +
    "owner_store_id TEXT NOT NULL, " +
    "owner_email TEXT NOT NULL DEFAULT '', " +
    "content_json TEXT NOT NULL, " +
    "updated_by TEXT NOT NULL DEFAULT '', " +
    "updated_at TEXT NOT NULL)"
  ).bind().run();
}

const SHOP_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const MAX_SHOP_CONTENT_BYTES = 512 * 1024;

function sanitizeShopUrl(val, allowRelative = true) {
  const s = trimMax(val, 500);
  if (!s) return "";
  if (allowRelative && (s.startsWith("/") || s.startsWith("images/") || s.startsWith("./") || s.startsWith("../"))) {
    if (s.includes("..") && !s.startsWith("../../assets/")) return "";
    return s;
  }
  try {
    const u = new URL(s);
    if (u.protocol === "https:" || u.protocol === "http:") return u.toString();
  } catch {}
  return "";
}

function sanitizeShopContentPayload(raw) {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Dữ liệu nội dung shop không hợp lệ." };
  const out = {};

  if (raw.contact && typeof raw.contact === "object") {
    out.contact = {
      ownerName: trimMax(raw.contact.ownerName, 100) || "Thảo Rita",
      shopTitle: trimMax(raw.contact.shopTitle, 140) || "SDVICO",
      phone: trimMax(raw.contact.phone, 40),
      zalo: trimMax(raw.contact.zalo, 120),
      email: trimMax(raw.contact.email, 120),
      hours: trimMax(raw.contact.hours, 100),
      address: trimMax(raw.contact.address, 240),
    };
  }

  if (Array.isArray(raw.equipment)) {
    if (raw.equipment.length > 50) {
      return { ok: false, error: "Tối đa 50 sản phẩm trong danh mục." };
    }
    const ALLOWED_CATS = new Set(["satellite-conn", "marine-comm", "vessel-tech"]);
    const CAT_LABELS = {
      "satellite-conn": "Kết nối vệ tinh",
      "marine-comm": "Liên lạc & giám sát",
      "vessel-tech": "Thiết bị kỹ thuật tàu biển",
    };
    const CAT_ICONS = {
      "satellite-conn": "fa-satellite-dish",
      "marine-comm": "fa-tower-broadcast",
      "vessel-tech": "fa-gears",
    };
    out.equipment = raw.equipment.map((item, idx) => {
      const cat = ALLOWED_CATS.has(item?.category) ? item.category : "vessel-tech";
      const id = trimMax(item?.id, 64).replace(/[^a-zA-Z0-9_-]/g, "") || ("prod-" + (idx + 1));
      const model = trimMax(item?.model, 48) || ("MODEL-" + (idx + 1));
      const name = trimMax(item?.name, 160) || model;
      const image = sanitizeShopUrl(item?.image, true);
      const specs = Array.isArray(item?.verifiedSpecs)
        ? item.verifiedSpecs.slice(0, 12).map(sp => ({
            label: trimMax(sp?.label, 80) || "Thông số",
            value: trimMax(sp?.value, 240),
          })).filter(sp => sp.value)
        : [];
      const docs = Array.isArray(item?.docs)
        ? item.docs.slice(0, 8).map(d => ({
            label: trimMax(d?.label, 140),
            url: sanitizeShopUrl(d?.url, false),
            kind: trimMax(d?.kind, 60) || "Tài liệu",
          })).filter(d => d.label && d.url)
        : [];
      const checklist = Array.isArray(item?.verifyChecklist)
        ? item.verifyChecklist.slice(0, 10).map(c => trimMax(c, 240)).filter(Boolean)
        : [];
      const priceDisplay = trimMax(item?.pricing?.display, 80) || "Yêu cầu báo giá";
      return {
        id,
        model,
        name,
        category: cat,
        categoryLabel: trimMax(item?.categoryLabel, 80) || CAT_LABELS[cat],
        icon: trimMax(item?.icon, 40) || CAT_ICONS[cat],
        image,
        imageAlt: trimMax(item?.imageAlt, 200) || name,
        imageStatus: image ? "available" : "missing",
        imageCaption: trimMax(item?.imageCaption, 200) || ("Ảnh sản phẩm " + name),
        summary: trimMax(item?.summary, 500),
        specsVerified: specs.length > 0,
        specsHeading: trimMax(item?.specsHeading, 100) || "Tính chất & thông số sản phẩm",
        verifiedSpecs: specs,
        specSourceLabel: trimMax(item?.specSourceLabel, 120) || "Thông tin từ Chủ shop",
        specSourceUrl: sanitizeShopUrl(item?.specSourceUrl, false) || "https://sdvico.vn/",
        sourceRef: trimMax(item?.sourceRef, 160) || "Danh mục sản phẩm chính thức",
        pricing: {
          display: priceDisplay,
          sourceStatus: trimMax(item?.pricing?.sourceStatus, 220) || "Liên hệ trực tiếp chủ shop để nhận báo giá theo cấu hình tàu.",
          sourceUrl: sanitizeShopUrl(item?.pricing?.sourceUrl, false) || "https://sdvico.vn/",
          publishedDate: null,
          vatAndFees: trimMax(item?.pricing?.vatAndFees, 240) || "Xác nhận chi tiết thiết bị, phụ kiện, VAT và chi phí lắp đặt khi báo giá.",
        },
        docStatus: docs.length ? "available" : "partial",
        docStatusLabel: trimMax(item?.docStatusLabel, 100) || (docs.length ? "Có tài liệu đối chiếu" : "Cập nhật trực tiếp bởi Chủ shop"),
        docs,
        datasheetNote: trimMax(item?.datasheetNote, 600),
        verifyChecklist: checklist,
      };
    });
  }

  if (Array.isArray(raw.articles)) {
    if (raw.articles.length > 50) {
      return { ok: false, error: "Tối đa 50 bài viết trên trang." };
    }
    out.articles = raw.articles.map((art, idx) => {
      const id = trimMax(art?.id, 64).replace(/[^a-zA-Z0-9_-]/g, "") || ("art-" + (idx + 1));
      const tag = trimMax(art?.tag, 100) || ("Bài " + (idx + 1));
      const title = trimMax(art?.title, 220) || "Bài viết sản phẩm";
      const paragraphs = Array.isArray(art?.paragraphs)
        ? art.paragraphs.slice(0, 20).map(p => ({
            lead: trimMax(p?.lead, 120),
            text: trimMax(p?.text, 1500),
          })).filter(p => p.lead || p.text)
        : [];
      const body = trimMax(art?.body, 600) || (paragraphs[0] ? (paragraphs[0].lead + paragraphs[0].text).slice(0, 400) : "");
      const references = Array.isArray(art?.references)
        ? art.references.slice(0, 6).map(r => ({
            label: trimMax(r?.label, 140),
            url: sanitizeShopUrl(r?.url, false),
          })).filter(r => r.label && r.url)
        : [];
      return {
        id,
        tag,
        title,
        body,
        paragraphs,
        ctaModelId: trimMax(art?.ctaModelId, 64).replace(/[^a-zA-Z0-9_-]/g, ""),
        ctaLabel: trimMax(art?.ctaLabel, 100) || "Đi tới yêu cầu báo giá",
        references,
      };
    });
  }

  return { ok: true, content: out };
}

async function handleShopContentApi(request, env, url, hostCtx = null) {
  if (!env?.DB) return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu.");
  await ensureShopContentTable(env.DB);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  const pubMatch = /^\/api\/public\/shop-content\/([a-z0-9-]+)$/.exec(path);
  if (pubMatch) {
    if (method !== "GET" && method !== "HEAD") {
      return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    }
    const siteSlug = pubMatch[1];
    if (hostCtx && hostCtx.kind === "tenant_host") {
      if (hostCtx.targetKind !== "shop" || siteSlug !== hostCtx.tenantId) {
        return errorResponse(404, "NOT_FOUND", "Nội dung không thuộc cửa hàng này.");
      }
    }
    if (!SHOP_SLUG_RE.test(siteSlug)) {
      return errorResponse(400, "INVALID_SITE_SLUG", "Mã trang shop không hợp lệ.");
    }
    const row = await env.DB.prepare(
      "SELECT site_slug, content_json, updated_at FROM shop_site_content WHERE site_slug = ? LIMIT 1"
    ).bind(siteSlug).first();
    if (!row) {
      return jsonResponse(200, { ok: true, siteSlug, hasCustomContent: false, content: null, updatedAt: null });
    }
    let parsed = null;
    try { parsed = JSON.parse(row.content_json); } catch {}
    return jsonResponse(200, {
      ok: true,
      siteSlug,
      hasCustomContent: Boolean(parsed),
      content: parsed,
      updatedAt: row.updated_at || null,
    });
  }

  const privMatch = /^\/api\/shop-content\/([a-z0-9-]+)$/.exec(path);
  if (!privMatch) return errorResponse(404, "NOT_FOUND", "Không tìm thấy endpoint nội dung shop.");
  const siteSlug = privMatch[1];
  if (!SHOP_SLUG_RE.test(siteSlug)) {
    return errorResponse(400, "INVALID_SITE_SLUG", "Mã trang shop không hợp lệ.");
  }

  const session = await getAuthenticatedSession(request, env);
  if (!session) {
    return errorResponse(401, "UNAUTHENTICATED", "Vui lòng đăng nhập Chủ shop để chỉnh sửa nội dung.");
  }

  const isPlatformAdmin = session.role === "platform_admin" || session.platform_role === "platform_admin";
  const existing = await env.DB.prepare(
    "SELECT site_slug, owner_store_id, owner_email, content_json, updated_by, updated_at FROM shop_site_content WHERE site_slug = ? LIMIT 1"
  ).bind(siteSlug).first();

  const isAuthorizedOwner = isPlatformAdmin || (
    isManagerRole(session.role) && (
      session.store_id === siteSlug ||
      (existing && (
        existing.owner_store_id === session.store_id ||
        (existing.owner_email && existing.owner_email.toLowerCase() === String(session.email || "").toLowerCase())
      ))
    )
  );

  if (!isAuthorizedOwner) {
    return errorResponse(403, "FORBIDDEN_SHOP_OWNER", "Tài khoản hiện tại không có quyền chỉnh sửa shop này.");
  }

  if (method === "GET") {
    let parsed = null;
    try { if (existing?.content_json) parsed = JSON.parse(existing.content_json); } catch {}
    return jsonResponse(200, {
      ok: true,
      siteSlug,
      canEdit: true,
      hasCustomContent: Boolean(parsed),
      content: parsed,
      updatedAt: existing?.updated_at || null,
      updatedBy: existing?.updated_by || null,
    });
  }

  if (method === "PUT") {
    const originError = requireSameOrigin(request, url);
    if (originError) return originError;
    const { body, error } = await readJsonBody(request, MAX_SHOP_CONTENT_BYTES);
    if (error) return error;
    const check = sanitizeShopContentPayload(body);
    if (!check.ok) return errorResponse(400, "INVALID_CONTENT", check.error);
    if (!isPlatformAdmin) {
      const trialError = await expiredPlanWriteError(env.DB, existing?.owner_store_id || siteSlug);
      if (trialError) return trialError;
    }

    let merged = {};
    if (existing?.content_json) {
      try { merged = JSON.parse(existing.content_json) || {}; } catch {}
    }
    if (check.content.contact) merged.contact = check.content.contact;
    if (check.content.equipment) merged.equipment = check.content.equipment;
    if (check.content.articles) merged.articles = check.content.articles;

    const now = new Date().toISOString();
    const ownerStoreId = existing?.owner_store_id || siteSlug;
    const ownerEmail = existing?.owner_email || (session.store_id === siteSlug ? String(session.email || "").toLowerCase() : "");
    const updatedBy = session.email || session.user_id || "owner";

    await env.DB.prepare(
      "INSERT INTO shop_site_content (site_slug, owner_store_id, owner_email, content_json, updated_by, updated_at) " +
      "VALUES (?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(site_slug) DO UPDATE SET content_json = excluded.content_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at"
    ).bind(siteSlug, ownerStoreId, ownerEmail, JSON.stringify(merged), updatedBy, now).run();

    return jsonResponse(200, {
      ok: true,
      siteSlug,
      content: merged,
      updatedAt: now,
      updatedBy,
    });
  }

  return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
}

async function handlePublicMedia(request, env, url, hostCtx = null) {
  if (!env?.DB) return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu.");
  if (request.method !== "GET" && request.method !== "HEAD") {
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  }
  const m = /^\/api\/public\/media\/([a-f0-9]{32})$/.exec(url.pathname);
  if (!m) return errorResponse(404, "MEDIA_NOT_FOUND", "Không tìm thấy tệp ảnh.");
  const isTenantHost = Boolean(hostCtx && hostCtx.kind === "tenant_host");
  const row = isTenantHost
    ? await env.DB.prepare(
        "SELECT mime_type, data_base64 FROM media_assets WHERE id = ? AND tenant_id = ? LIMIT 1"
      ).bind(m[1], hostCtx.tenantId).first()
    : await env.DB.prepare(
        "SELECT mime_type, data_base64 FROM media_assets WHERE id = ? LIMIT 1"
      ).bind(m[1]).first();
  if (!row) return errorResponse(404, "MEDIA_NOT_FOUND", "Không tìm thấy tệp ảnh.");
  const headers = {
    ...baseSecurityHeaders(),
    "Content-Type": row.mime_type,
    "Content-Disposition": "inline",
    "Cache-Control": isTenantHost ? "public, max-age=300" : "public, max-age=31536000, immutable",
  };
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  const bin = atob(row.data_base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { status: 200, headers });
}

async function handleMediaApi(request, env, url) {
  if (!env?.DB) return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu.");
  const session = await getAuthenticatedSession(request, env);
  if (!session) return errorResponse(401, "UNAUTHENTICATED", "Hãy đăng nhập Chủ shop để quản lý thư viện ảnh.");
  const memErr = requireActiveStoreMembership(session);
  if (memErr) return memErr;
  if (!isManagerRole(session.role)) {
    return errorResponse(403, "FORBIDDEN_ROLE", "Chỉ Chủ shop hoặc Quản lý được quản trị thư viện ảnh.");
  }
  const db = env.DB;
  const tenant = session.store_id;
  const path = url.pathname;
  const method = request.method;

  if (["POST", "PATCH", "DELETE"].includes(method)) {
    const denied = await expiredPlanWriteError(db, tenant);
    if (denied) return denied;
  }

  if (path === "/api/media") {
    if (method === "GET") {
      const industry = (url.searchParams.get("industry") || "").trim().toLowerCase();
      const slot = (url.searchParams.get("slot") || "").trim().toLowerCase();
      const projectId = (url.searchParams.get("projectId") || "").trim();
      const q = (url.searchParams.get("q") || "").trim().toLowerCase();
      const params = [tenant];
      let where = "WHERE tenant_id = ? ";
      if (industry && industry !== "all" && MEDIA_INDUSTRIES.has(industry)) {
        where += "AND industry = ? ";
        params.push(industry);
      }
      if (slot && slot !== "all" && MEDIA_SLOTS.has(slot)) {
        where += "AND slot = ? ";
        params.push(slot);
      }
      if (projectId && RE_ID.test(projectId)) {
        where += "AND (project_id = ? OR project_id IS NULL) ";
        params.push(projectId);
      }
      const { results } = await db.prepare(
        "SELECT id, project_id, industry, slot, title, alt_text, mime_type, size_bytes, created_by, created_at " +
        "FROM media_assets " + where + "ORDER BY created_at DESC LIMIT 200"
      ).bind(...params).all();
      let items = results.map(formatMediaItem);
      if (q) {
        items = items.filter(it => (it.title + " " + it.altText + " " + it.industry + " " + it.slot).toLowerCase().includes(q));
      }
      const used = await db.prepare("SELECT COUNT(*) AS n FROM media_assets WHERE tenant_id=?").bind(tenant).first();
      const entitlement = await getTenantEntitlements(db, tenant);
      return jsonResponse(200, { ok: true, count: items.length, items, quota: { used: used.n, limit: entitlement.maxMediaImages } });
    }

    if (method === "POST") {
      const originError = requireSameOrigin(request, url);
      if (originError) return originError;
      if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
        return errorResponse(415, "UNSUPPORTED_MEDIA_TYPE", "Cần gửi dữ liệu JSON.");
      }
      const { body, error } = await readJsonBody(request, MAX_MEDIA_JSON_BYTES);
      if (error) return error;

      const industry = String(body.industry || "general").trim().toLowerCase();
      const slot = String(body.slot || "gallery").trim().toLowerCase();
      if (!MEDIA_INDUSTRIES.has(industry)) {
        return errorResponse(400, "INVALID_INDUSTRY", "Lĩnh vực hình ảnh không hợp lệ.");
      }
      if (!MEDIA_SLOTS.has(slot)) {
        return errorResponse(400, "INVALID_SLOT", "Vùng hiển thị hình ảnh không hợp lệ.");
      }
      let projectId = body.projectId ? String(body.projectId).trim() : null;
      if (projectId) {
        if (!RE_ID.test(projectId)) return errorResponse(400, "INVALID_PROJECT_ID", "Mã dự án không hợp lệ.");
        const ownProj = await db.prepare("SELECT 1 FROM re_projects WHERE project_id = ? AND store_id = ?").bind(projectId, tenant).first();
        if (!ownProj) return errorResponse(403, "FORBIDDEN_PROJECT", "Không có quyền gắn ảnh cho dự án này.");
      }
      const title = trimMax(body.title, 140) || "Ảnh tải lên";
      const altText = trimMax(body.altText, 240);
      const decoded = decodeAndDetectImage(body.dataBase64);
      if (!decoded.ok) return errorResponse(400, "INVALID_IMAGE_FORMAT", decoded.error);

      const id = crypto.randomUUID().replaceAll("-", "");
      const now = new Date().toISOString();
      const inserted = await db.prepare(
        "INSERT INTO media_assets (id, tenant_id, project_id, industry, slot, title, alt_text, mime_type, size_bytes, data_base64, created_by, created_at) " +
        "SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM media_assets WHERE tenant_id=?) < ? " +
        "RETURNING id, project_id, industry, slot, title, alt_text, mime_type, size_bytes, created_by, created_at"
      ).bind(id, tenant, projectId, industry, slot, title, altText, decoded.mimeType, decoded.sizeBytes, decoded.cleanBase64, session.user_id, now,
        tenant, (await getTenantEntitlements(db, tenant)).maxMediaImages).first();
      if (!inserted) return errorResponse(409, "MEDIA_QUOTA_REACHED", "Kho ảnh đã đạt hạn mức của gói. Hãy xóa bớt ảnh hoặc nâng gói.");
      return jsonResponse(201, { ok: true, item: formatMediaItem(inserted) });
    }
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  }

  const itemRoute = /^\/api\/media\/([a-f0-9]{32})$/.exec(path);
  if (!itemRoute) return errorResponse(404, "MEDIA_NOT_FOUND", "Không tìm thấy tệp ảnh.");
  const mediaId = itemRoute[1];

  if (method === "PATCH") {
    const { body, error } = await readRealEstateBody(request, url);
    if (error) return error;
    const fields = [];
    const values = [];
    if (Object.hasOwn(body, "title")) {
      const t = trimMax(body.title, 140);
      if (!t) return errorResponse(400, "INVALID_TITLE", "Tiêu đề ảnh không được để trống.");
      fields.push("title = ?");
      values.push(t);
    }
    if (Object.hasOwn(body, "altText")) {
      fields.push("alt_text = ?");
      values.push(trimMax(body.altText, 240));
    }
    if (Object.hasOwn(body, "industry")) {
      const ind = String(body.industry || "").trim().toLowerCase();
      if (!MEDIA_INDUSTRIES.has(ind)) return errorResponse(400, "INVALID_INDUSTRY", "Lĩnh vực không hợp lệ.");
      fields.push("industry = ?");
      values.push(ind);
    }
    if (Object.hasOwn(body, "slot")) {
      const sl = String(body.slot || "").trim().toLowerCase();
      if (!MEDIA_SLOTS.has(sl)) return errorResponse(400, "INVALID_SLOT", "Vùng hiển thị không hợp lệ.");
      fields.push("slot = ?");
      values.push(sl);
    }
    if (!fields.length) return errorResponse(400, "EMPTY_UPDATE", "Chọn ít nhất một trường để cập nhật.");
    const updated = await db.prepare(
      "UPDATE media_assets SET " + fields.join(", ") + " WHERE id = ? AND tenant_id = ? " +
      "RETURNING id, project_id, industry, slot, title, alt_text, mime_type, size_bytes, created_by, created_at"
    ).bind(...values, mediaId, tenant).first();
    if (!updated) return errorResponse(404, "MEDIA_NOT_FOUND", "Không tìm thấy tệp ảnh thuộc cửa hàng này.");
    return jsonResponse(200, { ok: true, item: formatMediaItem(updated) });
  }

  if (method === "DELETE") {
    const originError = requireSameOrigin(request, url);
    if (originError) return originError;
    const deleted = await db.prepare(
      "DELETE FROM media_assets WHERE id = ? AND tenant_id = ? RETURNING id"
    ).bind(mediaId, tenant).first();
    if (!deleted) return errorResponse(404, "MEDIA_NOT_FOUND", "Không tìm thấy tệp ảnh để xóa.");
    return jsonResponse(200, { ok: true, deleted: true, id: deleted.id });
  }

  return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
}

// =========================================================================
// SPEC-GLP-ML-V1.1 — P1.1 SECURITY HARDENING & CORE MULTI-TENANT GLP APIs
// =========================================================================
const GLP_CONTROL_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\uFEFF]/;
const GLP_FORBIDDEN_SCHEME_RE = /^(?:javascript|vbscript|data|blob|file|filesystem):/i;
const GLP_HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const GLP_PX_LEN_RE = /^(?:0|[1-9]\d{0,2})px$/;
const GLP_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const GLP_LOCALE_RE = /^[a-z]{2,5}(?:-[a-zA-Z0-9]{2,4})?$/;
const GLP_SECTION_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const GLP_ALLOWED_GROUPS = new Set([
  "header", "hero", "trust-bar", "brand-story", "products", "features",
  "promo-combo", "gallery", "spotlight", "process", "case-studies",
  "pricing", "testimonials", "faq", "form-cta", "cta", "contact-map", "footer",
]);
const GLP_ALLOWED_THEMES = new Set([
  "lp01-vn-commerce", "lp03-seoul-minimal", "lp08-london-pro",
]);

function glpDecodeEntitiesOnce(str) {
  return str
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#(\d+);?/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : "";
    })
    .replace(/&colon;/gi, ":")
    .replace(/&tab;/gi, "\t")
    .replace(/&newline;/gi, "\n");
}

function glpHasEncodedForbiddenScheme(raw) {
  let cur = String(raw || "");
  for (let i = 0; i < 3; i++) {
    const collapsed = cur.replace(/[\s\u0000-\u001F\u007F]+/g, "");
    if (GLP_FORBIDDEN_SCHEME_RE.test(collapsed)) return true;
    let next = glpDecodeEntitiesOnce(cur);
    try { next = decodeURIComponent(next); } catch {}
    if (next === cur) break;
    cur = next;
  }
  return GLP_FORBIDDEN_SCHEME_RE.test(cur.replace(/[\s\u0000-\u001F\u007F]+/g, ""));
}

function glpValidateHrefStrict(raw) {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: "#" };
  if (typeof raw !== "string" || GLP_CONTROL_BIDI_RE.test(raw)) {
    return { ok: false, error: "Liên kết URL chứa ký tự điều khiển hoặc định dạng không hợp lệ." };
  }
  const val = raw.trim();
  if (!val) return { ok: true, value: "#" };
  if (val.length > 500) return { ok: false, error: "Liên kết URL vượt quá 500 ký tự." };
  if (val.includes("\\") || val.startsWith("//") || val.startsWith("/\\") || val.startsWith("\\/") || glpHasEncodedForbiddenScheme(val)) {
    return { ok: false, error: "Chặn liên kết không an toàn (protocol-relative hoặc scheme bị cấm)." };
  }
  if (/^#[a-zA-Z0-9_-]{1,80}$/.test(val)) return { ok: true, value: val };
  if (/^\/(?!\/|\\)[a-zA-Z0-9._~:/?#[\]@!$&'()*+,;=%-]*$/.test(val)) {
    if (val.includes("..")) return { ok: false, error: "Đường dẫn nội bộ không được chứa '..'." };
    return { ok: true, value: val };
  }
  try {
    const u = new URL(val);
    if (u.username || u.password) return { ok: false, error: "URL không được chứa thông tin đăng nhập." };
    if (u.protocol === "https:" || u.protocol === "mailto:" || u.protocol === "tel:") {
      return { ok: true, value: u.toString() };
    }
  } catch {}
  return { ok: false, error: "Chỉ chấp nhận liên kết #anchor, /đường-dẫn, https://, mailto: hoặc tel:." };
}

function glpValidateImgUrlStrict(raw) {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: "" };
  if (typeof raw !== "string" || GLP_CONTROL_BIDI_RE.test(raw)) {
    return { ok: false, error: "Đường dẫn ảnh chứa ký tự điều khiển không hợp lệ." };
  }
  const val = raw.trim();
  if (!val) return { ok: true, value: "" };
  if (val.length > 500 || val.includes("..") || val.includes("\\") || val.startsWith("//") || glpHasEncodedForbiddenScheme(val)) {
    return { ok: false, error: "Chặn đường dẫn ảnh không an toàn (traversal, protocol-relative hoặc scheme bị cấm)." };
  }
  const normalized = val.startsWith("assets/") ? "/" + val : val;
  if (/^\/assets\/[a-zA-Z0-9._/-]+\.(?:jpg|jpeg|png|webp|avif)$/i.test(normalized)) {
    return { ok: true, value: normalized };
  }
  if (/^\/api\/public\/media\/[a-f0-9]{32}$/.test(normalized)) {
    return { ok: true, value: normalized };
  }
  try {
    const u = new URL(normalized);
    if (u.protocol === "https:" && !u.username && !u.password && !/\.svg(?:$|\?)/i.test(u.pathname)) {
      return { ok: true, value: u.toString() };
    }
  } catch {}
  return { ok: false, error: "Chỉ chấp nhận ảnh nội bộ (/assets/..., /api/public/media/...) hoặc https:// (không SVG)." };
}

function glpValidateStyleOverridesStrict(overrides) {
  if (overrides === undefined || overrides === null) return { ok: true, value: {} };
  if (typeof overrides !== "object" || Array.isArray(overrides)) {
    return { ok: false, error: "styleOverrides phải là đối tượng JSON hợp lệ." };
  }
  const allowed = new Set(["bg", "ink", "accent", "py", "radius"]);
  const clean = {};
  for (const [k, v] of Object.entries(overrides)) {
    if (!allowed.has(k)) {
      return { ok: false, error: `Thuộc tính CSS override không được phép: ${k}` };
    }
    if (v === undefined || v === null || v === "") continue;
    if (typeof v !== "string" || GLP_CONTROL_BIDI_RE.test(v)) {
      return { ok: false, error: `Giá trị CSS override không hợp lệ cho ${k}.` };
    }
    const t = v.trim();
    if (k === "bg" || k === "ink" || k === "accent") {
      if (!GLP_HEX_COLOR_RE.test(t)) {
        return { ok: false, error: `Màu CSS cho ${k} chỉ chấp nhận mã hex thuần (#RGB hoặc #RRGGBB).` };
      }
      clean[k] = t;
    } else if (k === "py" || k === "radius") {
      if (!GLP_PX_LEN_RE.test(t)) {
        return { ok: false, error: `Kích thước CSS cho ${k} chỉ chấp nhận đơn vị px thuần.` };
      }
      const n = parseInt(t, 10);
      const max = k === "py" ? 160 : 999;
      if (n < 0 || n > max) {
        return { ok: false, error: `Kích thước ${k} vượt biên cho phép (0..${max}px).` };
      }
      clean[k] = `${n}px`;
    }
  }
  return { ok: true, value: clean };
}

function glpValidateContentObjectUrls(obj, depth = 0) {
  if (depth > 8) return { ok: false, error: "Cấu trúc nội dung lồng quá sâu." };
  if (obj === null || obj === undefined) return { ok: true };
  if (typeof obj === "string") {
    if (obj.length > 5000) return { ok: false, error: "Trường văn bản vượt quá 5000 ký tự." };
    return { ok: true };
  }
  if (Array.isArray(obj)) {
    if (obj.length > 60) return { ok: false, error: "Danh sách mục trong section vượt quá 60 phần tử." };
    for (const item of obj) {
      const r = glpValidateContentObjectUrls(item, depth + 1);
      if (!r.ok) return r;
    }
    return { ok: true };
  }
  if (typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) {
      if (k === "href" || k === "ctaHref" || k === "primaryHref" || k === "secondaryHref") {
        const chk = glpValidateHrefStrict(v);
        if (!chk.ok) return chk;
        obj[k] = chk.value;
      } else if (k === "image" || k === "hero") {
        const chk = glpValidateImgUrlStrict(v);
        if (!chk.ok) return chk;
        obj[k] = chk.value;
      } else {
        const r = glpValidateContentObjectUrls(v, depth + 1);
        if (!r.ok) return r;
      }
    }
  }
  return { ok: true };
}

function glpValidateSectionsPayload(sections) {
  if (!Array.isArray(sections) || sections.length === 0 || sections.length > 40) {
    return { ok: false, error: "Danh sách sections phải có từ 1 đến 40 phần tử." };
  }
  const seenIds = new Set();
  const cleanSections = [];
  for (const raw of sections) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, error: "Phần tử section không hợp lệ." };
    }
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    const group = typeof raw.group === "string" ? raw.group.trim() : "";
    if (!GLP_SECTION_ID_RE.test(id) || seenIds.has(id)) {
      return { ok: false, error: `Mã section không hợp lệ hoặc bị trùng: ${id}` };
    }
    if (!GLP_ALLOWED_GROUPS.has(group)) {
      return { ok: false, error: `Nhóm section không được hỗ trợ: ${group}` };
    }
    seenIds.add(id);

    const styleChk = glpValidateStyleOverridesStrict(raw.styleOverrides);
    if (!styleChk.ok) return styleChk;

    const mediaClean = {};
    if (raw.media && typeof raw.media === "object" && !Array.isArray(raw.media)) {
      for (const [mk, mv] of Object.entries(raw.media)) {
        const imgChk = glpValidateImgUrlStrict(mv);
        if (!imgChk.ok) return imgChk;
        if (imgChk.value) mediaClean[mk] = imgChk.value;
      }
    }

    const baseContent = raw.baseContent && typeof raw.baseContent === "object" && !Array.isArray(raw.baseContent)
      ? JSON.parse(JSON.stringify(raw.baseContent))
      : {};
    const contentChk = glpValidateContentObjectUrls(baseContent);
    if (!contentChk.ok) return contentChk;

    cleanSections.push({
      id,
      group,
      variant: typeof raw.variant === "string" ? trimMax(raw.variant, 40) : "default",
      tone: ["default", "alt", "tint", "dark"].includes(raw.tone) ? raw.tone : "default",
      visible: raw.visible !== false,
      media: mediaClean,
      styleOverrides: styleChk.value,
      baseContent,
    });
  }
  return { ok: true, sections: cleanSections };
}

function glpCanonicalJson(val) {
  if (val === null || typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return "[" + val.map(glpCanonicalJson).join(",") + "]";
  const keys = Object.keys(val).sort();
  return "{" + keys.map(k => JSON.stringify(k) + ":" + glpCanonicalJson(val[k])).join(",") + "}";
}

async function computeGlpSectionHashes(sections) {
  const out = {};
  for (const s of sections) {
    out[s.id] = await sha256Hex(glpCanonicalJson({ baseContent: s.baseContent || {}, media: s.media || {} }));
  }
  return out;
}

async function requireGlpManagerSession(request, env, url, body = null) {
  const session = await getAuthenticatedSession(request, env);
  if (!session) {
    return { session: null, error: errorResponse(401, "UNAUTHENTICATED", "Vui lòng đăng nhập để quản lý trang GLP.") };
  }
  const clientStore = (
    url.searchParams.get("store_id") ||
    url.searchParams.get("storeId") ||
    (body && typeof body.store_id === "string" ? body.store_id : "") ||
    (body && typeof body.storeId === "string" ? body.storeId : "")
  ).trim();
  if (clientStore && clientStore !== session.store_id) {
    await logAuthEvent(env.DB, {
      userId: session.user_id,
      email: session.email || "",
      storeId: session.store_id,
      eventType: "GLP_CROSS_TENANT_BLOCKED",
      ip: request.headers.get("CF-Connecting-IP") || "",
      ua: request.headers.get("User-Agent") || "",
      meta: { attemptedStore: clientStore, path: url.pathname },
    });
    return {
      session: null,
      error: errorResponse(403, "CROSS_TENANT_FORBIDDEN", "Truy cập bị chặn: không được phép thao tác ngoài phạm vi cửa hàng của phiên hiện tại."),
    };
  }
  // Live server-side membership already verified in getAuthenticatedSession (no stale role trust)
  const memErr = requireActiveStoreMembership(session);
  if (memErr) {
    return { session: null, error: memErr };
  }
  if (!isManagerRole(session.role)) {
    return { session: null, error: errorResponse(403, "FORBIDDEN_ROLE", "Chỉ Chủ cửa hàng hoặc Quản lý mới có quyền thao tác GLP Builder.") };
  }
  return { session, error: null };
}

async function appendGlpVersion(db, { pageId, storeId, actionType, locale, snapshot, createdBy, now }) {
  const row = await db.prepare(
    "SELECT COALESCE(MAX(version_num), 0) AS maxVer FROM glp_page_versions WHERE page_id = ? AND store_id = ?"
  ).bind(pageId, storeId).first();
  const nextVer = Number(row?.maxVer || 0) + 1;
  const verId = crypto.randomUUID().replaceAll("-", "");
  await db.prepare(
    "INSERT INTO glp_page_versions (id, page_id, store_id, version_num, action_type, locale, snapshot_json, created_by, created_at) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(verId, pageId, storeId, nextVer, actionType, locale || null, JSON.stringify(snapshot), createdBy || null, now).run();
  return { id: verId, versionNum: nextVer };
}

function requireStrictGlpOrigin(request, url) {
  const secFetchSite = (request.headers.get("Sec-Fetch-Site") || "").trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin") {
    return errorResponse(
      403,
      secFetchSite === "cross-site" ? "CROSS_SITE_FORBIDDEN" : "INVALID_FETCH_SITE",
      "Yêu cầu không xuất phát từ cùng origin (Sec-Fetch-Site bị từ chối)."
    );
  }
  const parsedOrigin = parseValidOrigin(request.headers.get("Origin"));
  if (!parsedOrigin || parsedOrigin !== url.origin) {
    return errorResponse(403, "INVALID_ORIGIN", "Thiếu hoặc sai Origin cho thao tác ghi GLP.");
  }
  return null;
}

async function markStaleGlpLocales(db, pageId, storeId, newHashes, now) {
  const { results } = await db.prepare(
    "SELECT locale, status, approved_section_hashes_json FROM glp_page_locales WHERE page_id = ? AND store_id = ?"
  ).bind(pageId, storeId).all();
  const affected = [];
  for (const row of results || []) {
    if (row.status !== "approved" && row.status !== "needs_update") continue;
    let approvedHashes = {};
    try { approvedHashes = JSON.parse(row.approved_section_hashes_json || "{}"); } catch {}
    // Detect ALL three base changes symmetrically: added, deleted, and modified sections
    const allSectionIds = new Set([...Object.keys(newHashes), ...Object.keys(approvedHashes)]);
    const staleIds = [];
    for (const secId of allSectionIds) {
      if (approvedHashes[secId] !== newHashes[secId]) {
        staleIds.push(secId);
      }
    }
    if (staleIds.length > 0) {
      await db.prepare(
        "UPDATE glp_page_locales SET status = 'needs_update', stale_section_ids_json = ?, updated_at = ? " +
        "WHERE page_id = ? AND store_id = ? AND locale = ?"
      ).bind(JSON.stringify(staleIds), now, pageId, storeId, row.locale).run();
      affected.push({ locale: row.locale, staleSectionIds: staleIds });
    } else if (row.status === "needs_update") {
      await db.prepare(
        "UPDATE glp_page_locales SET stale_section_ids_json = '[]', updated_at = ? " +
        "WHERE page_id = ? AND store_id = ? AND locale = ?"
      ).bind(now, pageId, storeId, row.locale).run();
    }
  }
  return affected;
}

async function handleGlpApi(request, env, url, hostCtx = null) {
  if (!env?.DB) return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu D1.");
  if (String(env?.ENABLE_GLP_P1 ?? "1").trim() === "0") {
    return errorResponse(503, "GLP_FEATURE_DISABLED", "Phân hệ GLP P1 đang tạm tắt theo cấu hình an toàn (ENABLE_GLP_P1=0).");
  }

  const path = url.pathname;
  const method = request.method;

  // 1. PUBLIC IMMUTABLE SNAPSHOT ENDPOINT: GET /api/public/glp/:store/:slug?lang=...
  const pubMatch = /^\/api\/public\/glp\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(path);
  if (pubMatch) {
    if (method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Chỉ hỗ trợ GET.");
    const [, store, slug] = pubMatch;
    if (hostCtx && hostCtx.kind === "tenant_host" && store !== hostCtx.tenantId) {
      return errorResponse(404, "GLP_PAGE_NOT_PUBLISHED", "Trang không thuộc cửa hàng này.");
    }
    const page = await env.DB.prepare(
      "SELECT id, store_id, slug, title, published_json, published_base_locale, published_theme_id, published_at " +
      "FROM glp_pages WHERE store_id = ? AND slug = ? AND published_json IS NOT NULL AND published_at IS NOT NULL LIMIT 1"
    ).bind(store, slug).first();
    if (!page) return errorResponse(404, "GLP_PAGE_NOT_PUBLISHED", "Trang chưa được xuất bản.");

    const { results: pubLocales } = await env.DB.prepare(
      "SELECT locale, published_overrides_json, published_seo_json, published_at " +
      "FROM glp_page_locales WHERE page_id = ? AND store_id = ? AND published_overrides_json IS NOT NULL AND published_at IS NOT NULL"
    ).bind(page.id, store).all();

    const baseLocale = page.published_base_locale || "vi";
    const availableLocales = [baseLocale, ...(pubLocales || []).map(l => l.locale).filter(l => l !== baseLocale)];
    const reqLang = (url.searchParams.get("lang") || "").trim().toLowerCase();
    const activeLocale = reqLang || baseLocale;

    let responseTitle = page.title;
    let responseThemeId = page.published_theme_id;
    let responseSections = JSON.parse(page.published_json);
    let responsePublishedAt = page.published_at;
    let localeOverrides = {};
    let seo = {};

    if (activeLocale !== baseLocale) {
      const found = (pubLocales || []).find(l => l.locale === activeLocale);
      if (!found) {
        return errorResponse(404, "LOCALE_NOT_PUBLISHED", "Ngôn ngữ này chưa được phê duyệt và xuất bản.");
      }
      let parsedSnap = {};
      try { parsedSnap = JSON.parse(found.published_overrides_json || "{}"); } catch {}
      if (parsedSnap && parsedSnap.__glpSnapshotV === 2 && Array.isArray(parsedSnap.sections)) {
        // Serve the locale's own self-contained immutable published snapshot (never mix newer base sections)
        responseSections = parsedSnap.sections;
        responseThemeId = parsedSnap.themeId || page.published_theme_id;
        responseTitle = parsedSnap.title || page.title;
        localeOverrides = parsedSnap.overrides && typeof parsedSnap.overrides === "object" ? parsedSnap.overrides : {};
        responsePublishedAt = found.published_at || page.published_at;
      } else {
        localeOverrides = parsedSnap && typeof parsedSnap === "object" ? parsedSnap : {};
      }
      try { seo = JSON.parse(found.published_seo_json || "{}"); } catch {}
    }

    return jsonResponse(200, {
      ok: true,
      page: {
        id: page.id,
        storeId: page.store_id,
        slug: page.slug,
        title: responseTitle,
        themeId: responseThemeId,
        baseLocale,
        activeLocale,
        availableLocales,
        sections: responseSections,
        localeOverrides,
        seo,
        publishedAt: responsePublishedAt,
      },
    });
  }

  // 2. AUTHENTICATED MULTI-TENANT MANAGEMENT ENDPOINTS (/api/glp/*)
  let body = null;
  if (method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE") {
    const csrfErr = requireStrictGlpOrigin(request, url);
    if (csrfErr) return csrfErr;
    if (method !== "DELETE") {
      const ct = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
      if (ct !== "application/json") {
        return errorResponse(415, "UNSUPPORTED_MEDIA_TYPE", "Yêu cầu phải gửi Content-Type: application/json.");
      }
      const parsed = await readJsonBody(request, 1024 * 1024);
      if (parsed.error) return parsed.error;
      body = parsed.body;
    }
  }

  const { session, error: authErr } = await requireGlpManagerSession(request, env, url, body);
  if (authErr) return authErr;
  const store = session.store_id;
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    const trialError = await expiredPlanWriteError(env.DB, store);
    if (trialError) return trialError;
  }
  const now = new Date().toISOString();

  if (path === "/api/glp/pages" && method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT id, slug, title, theme_id AS themeId, base_locale AS baseLocale, updated_at AS updatedAt, published_at AS publishedAt " +
      "FROM glp_pages WHERE store_id = ? ORDER BY updated_at DESC"
    ).bind(store).all();
    return jsonResponse(200, { ok: true, pages: results || [] });
  }

  if (path === "/api/glp/pages" && method === "POST") {
    const slug = trimMax(body?.slug, 80).toLowerCase();
    const title = trimMax(body?.title, 160);
    const themeId = typeof body?.themeId === "string" && GLP_ALLOWED_THEMES.has(body.themeId.trim())
      ? body.themeId.trim() : "lp01-vn-commerce";
    const baseLocale = typeof body?.baseLocale === "string" && GLP_LOCALE_RE.test(body.baseLocale.trim().toLowerCase())
      ? body.baseLocale.trim().toLowerCase() : "vi";
    if (!title || !GLP_SLUG_RE.test(slug)) {
      return errorResponse(400, "INVALID_GLP_PAGE", "Tiêu đề hoặc đường dẫn slug không hợp lệ.");
    }
    const secChk = glpValidateSectionsPayload(body?.sections);
    if (!secChk.ok) return errorResponse(400, "INVALID_GLP_SECTIONS", secChk.error);

    const hashes = await computeGlpSectionHashes(secChk.sections);
    const pageId = crypto.randomUUID().replaceAll("-", "");
    const inserted = await env.DB.prepare(
      "INSERT INTO glp_pages (id, store_id, slug, title, theme_id, base_locale, draft_json, base_section_hashes_json, updated_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (store_id, slug) DO NOTHING RETURNING id"
    ).bind(pageId, store, slug, title, themeId, baseLocale, JSON.stringify(secChk.sections), JSON.stringify(hashes), now).first();
    if (!inserted) return errorResponse(409, "GLP_SLUG_IN_USE", "Slug trang GLP đã tồn tại trong cửa hàng.");

    const ver = await appendGlpVersion(env.DB, {
      pageId, storeId: store, actionType: "create", locale: baseLocale,
      snapshot: { title, themeId, baseLocale, sections: secChk.sections },
      createdBy: session.user_id, now,
    });
    return jsonResponse(201, {
      ok: true,
      page: { id: pageId, storeId: store, slug, title, themeId, baseLocale, sections: secChk.sections, updatedAt: now },
      version: ver,
    });
  }

  const pageRoute = /^\/api\/glp\/pages\/([a-f0-9]{32})(?:\/(draft|publish|versions|restore|locales)(?:\/([^/]+)(?:\/(approve))?)?)?$/.exec(path);
  if (!pageRoute) return errorResponse(404, "NOT_FOUND", "Endpoint GLP không tồn tại.");
  const [, pageId, action, subKey, subAction] = pageRoute;

  const existing = await env.DB.prepare(
    "SELECT * FROM glp_pages WHERE id = ? AND store_id = ? LIMIT 1"
  ).bind(pageId, store).first();
  if (!existing) return errorResponse(404, "GLP_PAGE_NOT_FOUND", "Không tìm thấy trang GLP thuộc cửa hàng hiện tại.");

  if (!action && method === "GET") {
    const { results: locRows } = await env.DB.prepare(
      "SELECT locale, status, draft_overrides_json, draft_seo_json, stale_section_ids_json, published_at, approved_at, updated_at " +
      "FROM glp_page_locales WHERE page_id = ? AND store_id = ? ORDER BY locale ASC"
    ).bind(pageId, store).all();
    return jsonResponse(200, {
      ok: true,
      page: {
        id: existing.id,
        storeId: existing.store_id,
        slug: existing.slug,
        title: existing.title,
        themeId: existing.theme_id,
        baseLocale: existing.base_locale,
        sections: JSON.parse(existing.draft_json),
        publishedAt: existing.published_at,
        updatedAt: existing.updated_at,
        locales: (locRows || []).map(r => ({
          locale: r.locale,
          status: r.status,
          overrides: JSON.parse(r.draft_overrides_json || "{}"),
          seo: JSON.parse(r.draft_seo_json || "{}"),
          staleSectionIds: JSON.parse(r.stale_section_ids_json || "[]"),
          publishedAt: r.published_at,
          approvedAt: r.approved_at,
          updatedAt: r.updated_at,
        })),
      },
    });
  }

  if (action === "draft" && method === "PUT") {
    const title = trimMax(body?.title ?? existing.title, 160);
    const themeId = typeof body?.themeId === "string" && GLP_ALLOWED_THEMES.has(body.themeId.trim())
      ? body.themeId.trim() : existing.theme_id;
    const secChk = glpValidateSectionsPayload(body?.sections);
    if (!secChk.ok) return errorResponse(400, "INVALID_GLP_SECTIONS", secChk.error);

    const newHashes = await computeGlpSectionHashes(secChk.sections);
    await env.DB.prepare(
      "UPDATE glp_pages SET title = ?, theme_id = ?, draft_json = ?, base_section_hashes_json = ?, updated_at = ? " +
      "WHERE id = ? AND store_id = ?"
    ).bind(title, themeId, JSON.stringify(secChk.sections), JSON.stringify(newHashes), now, pageId, store).run();

    const staleLocales = await markStaleGlpLocales(env.DB, pageId, store, newHashes, now);
    const ver = await appendGlpVersion(env.DB, {
      pageId, storeId: store, actionType: "save_draft", locale: existing.base_locale,
      snapshot: { title, themeId, baseLocale: existing.base_locale, sections: secChk.sections },
      createdBy: session.user_id, now,
    });
    return jsonResponse(200, { ok: true, saved: true, version: ver, staleLocales });
  }

  if (action === "locales" && subKey && !subAction && method === "PUT") {
    const locale = subKey.trim().toLowerCase();
    if (!GLP_LOCALE_RE.test(locale) || locale === existing.base_locale) {
      return errorResponse(400, "INVALID_LOCALE", "Mã ngôn ngữ không hợp lệ hoặc trùng ngôn ngữ gốc.");
    }
    const overrides = body?.overrides && typeof body.overrides === "object" && !Array.isArray(body.overrides)
      ? JSON.parse(JSON.stringify(body.overrides)) : {};
    const ovChk = glpValidateContentObjectUrls(overrides);
    if (!ovChk.ok) return errorResponse(400, "INVALID_LOCALE_CONTENT", ovChk.error);
    const seo = body?.seo && typeof body.seo === "object" && !Array.isArray(body.seo)
      ? {
          title: trimMax(body.seo.title, 140),
          description: trimMax(body.seo.description, 280),
        }
      : {};
    await env.DB.prepare(
      "INSERT INTO glp_page_locales (page_id, store_id, locale, status, draft_overrides_json, draft_seo_json, stale_section_ids_json, updated_at) " +
      "VALUES (?, ?, ?, 'draft', ?, ?, '[]', ?) " +
      "ON CONFLICT (page_id, locale) DO UPDATE SET status = 'draft', draft_overrides_json = excluded.draft_overrides_json, " +
      "draft_seo_json = excluded.draft_seo_json, stale_section_ids_json = '[]', updated_at = excluded.updated_at"
    ).bind(pageId, store, locale, JSON.stringify(overrides), JSON.stringify(seo), now).run();
    return jsonResponse(200, { ok: true, locale, status: "draft", updatedAt: now });
  }

  if (action === "locales" && subKey && subAction === "approve" && method === "POST") {
    const locale = subKey.trim().toLowerCase();
    const locRow = await env.DB.prepare(
      "SELECT * FROM glp_page_locales WHERE page_id = ? AND store_id = ? AND locale = ? LIMIT 1"
    ).bind(pageId, store, locale).first();
    if (!locRow) return errorResponse(404, "LOCALE_NOT_FOUND", "Chưa có bản dịch nháp cho ngôn ngữ này.");
    await env.DB.prepare(
      "UPDATE glp_page_locales SET status = 'approved', approved_section_hashes_json = ?, stale_section_ids_json = '[]', " +
      "approved_by = ?, approved_at = ?, updated_at = ? WHERE page_id = ? AND store_id = ? AND locale = ?"
    ).bind(existing.base_section_hashes_json || "{}", session.user_id, now, now, pageId, store, locale).run();
    return jsonResponse(200, { ok: true, locale, status: "approved", approvedAt: now });
  }

  if (action === "publish" && method === "POST") {
    if (typeof env.DB.batch !== "function") {
      return errorResponse(500, "DB_BATCH_UNSUPPORTED", "Cơ sở dữ liệu không hỗ trợ giao dịch xuất bản nguyên tử (DB.batch).");
    }

    // Read-only pre-fetch before building atomic publish batch
    const draftSections = JSON.parse(existing.draft_json);
    const [{ results: locRows }, maxVerRow] = await Promise.all([
      env.DB.prepare(
        "SELECT locale, status, draft_overrides_json, draft_seo_json FROM glp_page_locales WHERE page_id = ? AND store_id = ?"
      ).bind(pageId, store).all(),
      env.DB.prepare(
        "SELECT COALESCE(MAX(version_num), 0) AS maxVer FROM glp_page_versions WHERE page_id = ? AND store_id = ?"
      ).bind(pageId, store).first(),
    ]);

    const nextVer = Number(maxVerRow?.maxVer || 0) + 1;
    const verId = crypto.randomUUID().replaceAll("-", "");
    const promotedLocales = [];
    const skippedLocales = [];

    const batchStmts = [
      env.DB.prepare(
        "UPDATE glp_pages SET published_json = ?, published_base_locale = ?, published_theme_id = ?, " +
        "published_at = ?, updated_at = ? WHERE id = ? AND store_id = ?"
      ).bind(existing.draft_json, existing.base_locale, existing.theme_id, now, now, pageId, store),
    ];

    // ONLY promote locales whose draft status is explicitly 'approved';
    // Each promoted locale stores its own self-contained immutable snapshot (__glpSnapshotV: 2)
    // so future base publishes NEVER mix new base sections into a 'needs_update' locale!
    for (const r of locRows || []) {
      if (r.status === "approved") {
        let draftOverrides = {};
        try { draftOverrides = JSON.parse(r.draft_overrides_json || "{}"); } catch {}
        const immutableLocaleSnapshot = {
          __glpSnapshotV: 2,
          title: existing.title,
          themeId: existing.theme_id,
          baseLocale: existing.base_locale,
          sections: draftSections,
          overrides: draftOverrides,
        };
        batchStmts.push(
          env.DB.prepare(
            "UPDATE glp_page_locales SET published_overrides_json = ?, published_seo_json = ?, " +
            "published_at = ?, updated_at = ? WHERE page_id = ? AND store_id = ? AND locale = ?"
          ).bind(JSON.stringify(immutableLocaleSnapshot), r.draft_seo_json || "{}", now, now, pageId, store, r.locale)
        );
        promotedLocales.push(r.locale);
      } else {
        skippedLocales.push({ locale: r.locale, status: r.status });
      }
    }

    const versionSnapshot = {
      title: existing.title,
      themeId: existing.theme_id,
      baseLocale: existing.base_locale,
      sections: draftSections,
      promotedLocales,
      skippedLocales,
    };
    batchStmts.push(
      env.DB.prepare(
        "INSERT INTO glp_page_versions (id, page_id, store_id, version_num, action_type, locale, snapshot_json, created_by, created_at) " +
        "VALUES (?, ?, ?, ?, 'publish', ?, ?, ?, ?)"
      ).bind(verId, pageId, store, nextVer, existing.base_locale, JSON.stringify(versionSnapshot), session.user_id || null, now)
    );

    try {
      await env.DB.batch(batchStmts);
    } catch (err) {
      return errorResponse(
        500,
        "GLP_PUBLISH_FAILED",
        `Xuất bản nguyên tử thất bại và đã được hoàn tác toàn bộ: ${err instanceof Error ? err.message : "unknown"}`
      );
    }

    return jsonResponse(200, {
      ok: true,
      publishedAt: now,
      publicUrl: `/api/public/glp/${encodeURIComponent(store)}/${encodeURIComponent(existing.slug)}`,
      promotedLocales,
      skippedLocales,
      version: { id: verId, versionNum: nextVer },
    });
  }

  if (action === "versions" && method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT id, version_num AS versionNum, action_type AS actionType, locale, created_by AS createdBy, created_at AS createdAt " +
      "FROM glp_page_versions WHERE page_id = ? AND store_id = ? ORDER BY version_num DESC LIMIT 50"
    ).bind(pageId, store).all();
    return jsonResponse(200, { ok: true, versions: results || [] });
  }

  if (action === "restore" && subKey && method === "POST") {
    const verRow = await env.DB.prepare(
      "SELECT * FROM glp_page_versions WHERE id = ? AND page_id = ? AND store_id = ? LIMIT 1"
    ).bind(subKey, pageId, store).first();
    if (!verRow) return errorResponse(404, "VERSION_NOT_FOUND", "Không tìm thấy phiên bản để khôi phục.");
    const snap = JSON.parse(verRow.snapshot_json || "{}");
    const targetSectionId = typeof body?.sectionId === "string" ? body.sectionId.trim() : "";
    let restoredSections = Array.isArray(snap.sections) ? snap.sections : JSON.parse(existing.draft_json);
    if (targetSectionId) {
      const snapSec = restoredSections.find(s => s.id === targetSectionId);
      if (!snapSec) return errorResponse(404, "SECTION_NOT_IN_VERSION", "Không tìm thấy section trong phiên bản này.");
      const curSections = JSON.parse(existing.draft_json);
      const idx = curSections.findIndex(s => s.id === targetSectionId);
      if (idx >= 0) curSections[idx] = snapSec;
      else curSections.push(snapSec);
      restoredSections = curSections;
    }
    const newHashes = await computeGlpSectionHashes(restoredSections);
    await env.DB.prepare(
      "UPDATE glp_pages SET title = ?, theme_id = ?, draft_json = ?, base_section_hashes_json = ?, updated_at = ? WHERE id = ? AND store_id = ?"
    ).bind(
      targetSectionId ? existing.title : (snap.title || existing.title),
      targetSectionId ? existing.theme_id : (snap.themeId || existing.theme_id),
      JSON.stringify(restoredSections),
      JSON.stringify(newHashes),
      now,
      pageId,
      store
    ).run();
    const staleLocales = await markStaleGlpLocales(env.DB, pageId, store, newHashes, now);
    const ver = await appendGlpVersion(env.DB, {
      pageId, storeId: store, actionType: targetSectionId ? "restore_section" : "restore",
      locale: existing.base_locale,
      snapshot: { title: existing.title, themeId: existing.theme_id, baseLocale: existing.base_locale, sections: restoredSections },
      createdBy: session.user_id, now,
    });
    return jsonResponse(200, { ok: true, restoredVersion: verRow.version_num, sectionId: targetSectionId || null, version: ver, staleLocales });
  }

  return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
}

function escapeXml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function handleRobotsTxt(request, env, url) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  }
  const seoOpen = String(env?.ALLOW_PUBLIC_SEO_INDEX || "").trim() === "1";
  const headers = {
    ...publicPageSecurityHeaders(env),
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": seoOpen ? "public, max-age=300" : "no-store",
  };
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  if (!seoOpen) {
    return new Response("User-agent: *\nDisallow: /\n", { status: 200, headers });
  }
  const disallowPaths = [
    "/api/",
    "/auth",
    "/account",
    "/platform-admin",
    "/quote/",
    ...Array.from(ADMIN_HTML_PATHS),
  ];
  const lines = [
    "User-agent: *",
    "Allow: /",
    ...disallowPaths.map(p => `Disallow: ${p}`),
    `Sitemap: ${url.origin}/sitemap.xml`,
    "",
  ];
  return new Response(lines.join("\n"), { status: 200, headers });
}

async function handleSitemapXml(request, env, url) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
  }
  const seoOpen = String(env?.ALLOW_PUBLIC_SEO_INDEX || "").trim() === "1";
  const headers = {
    ...publicPageSecurityHeaders(env),
    "Content-Type": "application/xml; charset=utf-8",
    "Cache-Control": seoOpen ? "public, max-age=300" : "no-store",
  };
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  if (!seoOpen) {
    return new Response(
      '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>\n',
      { status: 200, headers }
    );
  }
  const entries = [
    { loc: `${url.origin}/`, lastmod: null },
    { loc: `${url.origin}/bds`, lastmod: null },
    { loc: `${url.origin}/bds/en`, lastmod: null },
  ];
  if (env?.DB) {
    try {
      const reRows = await env.DB.prepare(
        "SELECT slug, updated_at FROM re_projects WHERE published_at IS NOT NULL ORDER BY updated_at DESC LIMIT 500"
      ).bind().all();
      for (const row of reRows?.results || []) {
        if (row?.slug) entries.push({ loc: `${url.origin}/${encodeURIComponent(row.slug)}`, lastmod: row.updated_at || null });
      }
    } catch {}
    try {
      const siteRows = await env.DB.prepare(
        "SELECT store_id, page_key, updated_at FROM staging_studio_pages WHERE revision_kind = 'published' ORDER BY updated_at DESC LIMIT 500"
      ).bind().all();
      for (const row of siteRows?.results || []) {
        if (row?.store_id && row?.page_key) {
          entries.push({
            loc: `${url.origin}/sites/${encodeURIComponent(row.store_id)}/${encodeURIComponent(row.page_key)}`,
            lastmod: row.updated_at || null,
          });
        }
      }
    } catch {}
  }
  const body =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    entries.map(e => {
      const lm = e.lastmod ? `<lastmod>${escapeXml(String(e.lastmod).slice(0, 10))}</lastmod>` : "";
      return `  <url><loc>${escapeXml(e.loc)}</loc>${lm}</url>`;
    }).join("\n") +
    "\n</urlset>\n";
  return new Response(body, { status: 200, headers });
}

const SHOP_SUBDOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const FORBIDDEN_SUBDOMAIN_QUERY_KEYS = new Set(["shop", "storeid", "store_id", "tenantid", "tenant_id"]);
const FORBIDDEN_BODY_IDENTITY_KEYS = new Set(["shop", "store_id", "tenantid", "tenant_id", "store", "tenant"]);
const MAX_SHOP_SUBDOMAIN_BODY_BYTES = 4096;

function validateShopSubdomainLabel(raw) {
  if (typeof raw !== "string") {
    return { ok: false, code: "INVALID_SUBDOMAIN", error: "Tên miền phụ không hợp lệ." };
  }
  const label = raw.trim().toLowerCase();
  if (!SHOP_SUBDOMAIN_LABEL_RE.test(label)) {
    return {
      ok: false,
      code: "INVALID_SUBDOMAIN",
      error: "Tên miền phụ chỉ gồm chữ thường a-z, số 0-9 và dấu gạch ngang ở giữa (1–63 ký tự).",
    };
  }
  return { ok: true, label, host: `${label}.bestsell.vn` };
}

function computeAllowedShopSubdomains(planTier) {
  const plan = PLAN_CATALOG[planTier] || PLAN_CATALOG.basic_1site;
  return Math.max(Number(plan.subdomains ?? 0), Number(plan.shopSubdomains ?? 1));
}

function detectDuplicateTopLevelJsonKey(rawText) {
  let i = 0;
  const n = rawText.length;
  const skipWs = () => {
    while (i < n && (rawText[i] === " " || rawText[i] === "\t" || rawText[i] === "\r" || rawText[i] === "\n")) i++;
  };
  const readString = () => {
    if (rawText[i] !== '"') return null;
    const start = i++;
    while (i < n) {
      const ch = rawText[i++];
      if (ch === "\\") {
        if (i >= n) return null;
        i++;
      } else if (ch === '"') {
        try {
          return JSON.parse(rawText.slice(start, i));
        } catch {
          return null;
        }
      }
    }
    return null;
  };
  const skipValue = () => {
    skipWs();
    if (i >= n) return false;
    const ch = rawText[i];
    if (ch === '"') return readString() !== null;
    if (ch === "{" || ch === "[") {
      let depth = 0;
      let inStr = false;
      while (i < n) {
        const c = rawText[i++];
        if (inStr) {
          if (c === "\\") i++;
          else if (c === '"') inStr = false;
        } else if (c === '"') {
          inStr = true;
        } else if (c === "{" || c === "[") {
          depth++;
        } else if (c === "}" || c === "]") {
          depth--;
          if (depth === 0) return true;
        }
      }
      return false;
    }
    while (i < n && !",}] \t\r\n".includes(rawText[i])) i++;
    return true;
  };

  skipWs();
  if (rawText[i] !== "{") return false;
  i++;
  const seen = new Set();
  skipWs();
  if (rawText[i] === "}") return false;
  while (i < n) {
    skipWs();
    const key = readString();
    if (key === null) return false;
    const lowerKey = key.toLowerCase();
    if (seen.has(key) || seen.has(lowerKey)) return true;
    seen.add(key);
    seen.add(lowerKey);
    skipWs();
    if (rawText[i] !== ":") return false;
    i++;
    if (!skipValue()) return false;
    skipWs();
    if (rawText[i] === ",") {
      i++;
      continue;
    }
    if (rawText[i] === "}") return false;
    return false;
  }
  return false;
}

function parseStrictShopSubdomainBody(rawText) {
  if (typeof rawText !== "string" || new TextEncoder().encode(rawText).byteLength > MAX_SHOP_SUBDOMAIN_BODY_BYTES) {
    return { ok: false, status: 400, code: "PAYLOAD_TOO_LARGE", error: "Dữ liệu gửi lên vượt quá giới hạn cho phép." };
  }
  if (detectDuplicateTopLevelJsonKey(rawText)) {
    return { ok: false, status: 403, code: "TENANT_OVERRIDE_FORBIDDEN", error: "Không cho phép khóa lặp trong dữ liệu xác nhận." };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, status: 400, code: "INVALID_JSON", error: "Dữ liệu gửi lên không hợp lệ." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, status: 400, code: "INVALID_JSON", error: "Dữ liệu gửi lên không hợp lệ." };
  }
  for (const key of Object.keys(parsed)) {
    if (key === "label" || key === "storeId") continue;
    if (FORBIDDEN_BODY_IDENTITY_KEYS.has(key.toLowerCase())) {
      return { ok: false, status: 403, code: "TENANT_OVERRIDE_FORBIDDEN", error: "Không cho phép truyền thêm trường định danh cửa hàng." };
    }
    return { ok: false, status: 400, code: "INVALID_PAYLOAD", error: "Dữ liệu gửi lên chứa trường không hợp lệ." };
  }
  if (typeof parsed.storeId !== "string" || !parsed.storeId.trim()) {
    return { ok: false, status: 400, code: "STORE_CONTEXT_REQUIRED", error: "Vui lòng tải lại trang." };
  }
  if (typeof parsed.label !== "string") {
    return { ok: false, status: 400, code: "INVALID_SUBDOMAIN", error: "Tên miền phụ không hợp lệ." };
  }
  return {
    ok: true,
    storeId: parsed.storeId.trim().toLowerCase(),
    rawLabel: parsed.label,
  };
}

function evaluateSubdomainEligibility({
  tenant,
  label,
  host,
  activeOwnerCount,
  billing,
  reservedRow,
  isSystem,
  isProtectedLegacy,
  isReservedRegisterId,
  ownedByOther,
  domainTaken,
  used,
  allowed,
}) {
  if (activeOwnerCount > 1) {
    return { ok: false, status: 409, code: "OWNERSHIP_AMBIGUOUS", error: "Cửa hàng có nhiều hơn một chủ sở hữu đang hoạt động. Vui lòng liên hệ hỗ trợ." };
  }
  if (billing.paidTerm?.status === "expired") {
    return { ok: false, status: 403, code: "PLAN_EXPIRED", error: "Gói đã hết thời gian gia hạn. Vui lòng gia hạn để chọn tên miền phụ." };
  }
  if (billing.expired) {
    return { ok: false, status: 403, code: "TRIAL_EXPIRED", error: "Gói trải nghiệm đã hết hạn. Vui lòng gia hạn để chọn tên miền phụ." };
  }
  if (isSystem) {
    return { ok: false, status: 409, code: "RESERVED_SUBDOMAIN", error: "Tên miền phụ này thuộc hệ thống." };
  }
  if (isProtectedLegacy) {
    return { ok: false, status: 409, code: "RESERVED_SUBDOMAIN", error: "Tên miền phụ này đang được bảo vệ cho cửa hàng hiện hữu." };
  }
  const assignedToCaller = Boolean(
    reservedRow?.assigned_tenant_id && String(reservedRow.assigned_tenant_id).trim().toLowerCase() === tenant
  );
  if (!assignedToCaller && (reservedRow || label.length <= 3 || PREMIUM_SUBDOMAIN_LABELS.has(label))) {
    return { ok: false, status: 409, code: "RESERVED_SUBDOMAIN", error: "Tên miền phụ này đang được giữ riêng cho hệ thống." };
  }
  if (label !== tenant) {
    if (isReservedRegisterId) {
      return { ok: false, status: 409, code: "SUBDOMAIN_UNAVAILABLE", error: "Tên miền phụ này không khả dụng." };
    }
    if (ownedByOther) {
      return { ok: false, status: 409, code: "SUBDOMAIN_UNAVAILABLE", error: "Tên miền phụ này trùng với mã của một cửa hàng khác." };
    }
  }
  if (domainTaken) {
    return { ok: false, status: 409, code: "SUBDOMAIN_IN_USE", error: "Tên miền phụ này đã có người sử dụng." };
  }
  if (used >= allowed) {
    return { ok: false, status: 409, code: "SUBDOMAIN_QUOTA", error: "Cửa hàng đã dùng hết số lượng tên miền phụ của gói hiện tại." };
  }
  return { ok: true };
}

function sanitizeSubdomainInfraCode(err) {
  const raw = typeof err?.code === "string" ? err.code : "";
  if (/^[A-Z0-9_]{2,40}$/.test(raw)) return raw;
  return "INFRA_ERROR";
}

function countManagedSubdomainsSync(tx, tenantId) {
  const rows = tx.prepare(
    "SELECT LOWER(domain) AS domain FROM site_domains WHERE LOWER(tenant_id) = LOWER(?) AND verification_token = ?"
  ).bind(tenantId, MANAGED_SUBDOMAIN_TOKEN).all().results || [];
  const hosts = new Set();
  for (const r of rows) {
    if (r?.domain) hosts.add(String(r.domain).trim().toLowerCase());
  }
  const legacyHost = getLegacyHostForTenant(tenantId);
  if (legacyHost) hosts.add(legacyHost.toLowerCase());
  return { used: hosts.size, legacyHost, hosts };
}

async function countManagedSubdomainsAsync(db, tenantId) {
  const res = await db.prepare(
    "SELECT LOWER(domain) AS domain FROM site_domains WHERE LOWER(tenant_id) = LOWER(?) AND verification_token = ?"
  ).bind(tenantId, MANAGED_SUBDOMAIN_TOKEN).all();
  const hosts = new Set();
  for (const r of (res?.results || [])) {
    if (r?.domain) hosts.add(String(r.domain).trim().toLowerCase());
  }
  const legacyHost = getLegacyHostForTenant(tenantId);
  if (legacyHost) hosts.add(legacyHost.toLowerCase());
  return { used: hosts.size, legacyHost, hosts };
}

async function getStrictShopSubdomainSession(request, env) {
  const rawToken = extractSessionToken(request);
  if (!rawToken || !env?.DB) return null;

  const tokenHash = await sha256Hex(rawToken);
  const row = await env.DB
    .prepare("SELECT token, user_id, email, name, role, store_id, store_name, created_at, expires_at FROM staging_sessions WHERE token = ?")
    .bind(tokenHash)
    .first();
  if (!row) return null;

  const expMs = Date.parse(row.expires_at);
  if (!Number.isFinite(expMs) || expMs <= Date.now()) {
    return null;
  }

  const authV2State = await detectAuthV2State(env.DB);
  if (authV2State === AUTH_V2_STATE.UNVERIFIABLE) {
    const err = new Error("AUTH_V2_STATE_UNVERIFIABLE");
    err.code = "AUTH_V2_UNVERIFIABLE";
    throw err;
  }
  if (authV2State === AUTH_V2_STATE.ABSENT) {
    return { ...row, _authV2: false, _membershipActive: true };
  }

  const dbUser = await env.DB.prepare(
    "SELECT id, email, alias, platform_role, status FROM users WHERE id = ? OR LOWER(email) = ? LIMIT 1"
  ).bind(row.user_id, String(row.email || "").toLowerCase()).first();
  if (!dbUser || dbUser.status !== "active") {
    return null;
  }

  const dbMember = await env.DB.prepare(
    "SELECT role, status, store_name FROM store_memberships WHERE user_id = ? AND LOWER(store_id) = LOWER(?) LIMIT 1"
  ).bind(dbUser.id, row.store_id || "").first();

  if (dbMember && dbMember.status === "active") {
    return {
      ...row,
      user_id: dbUser.id,
      role: dbMember.role,
      store_name: dbMember.store_name || row.store_name,
      platform_role: dbUser.platform_role,
      _authV2: true,
      _userStatus: dbUser.status,
      _membershipActive: true,
      _membershipStatus: "active",
    };
  }

  return {
    ...row,
    user_id: dbUser.id,
    role: "",
    platform_role: dbUser.platform_role,
    _authV2: true,
    _userStatus: dbUser.status,
    _membershipActive: false,
    _membershipStatus: dbMember ? dbMember.status : "missing",
  };
}

async function handleTenantShopSubdomainApi(request, env, url, hostCtx) {
  let stage = "init";
  try {
    if (!hostCtx || hostCtx.kind !== "main") {
      return errorResponse(404, "NOT_FOUND", "Không tìm thấy endpoint trên tên miền này.");
    }
    const method = request.method.toUpperCase();
    if (method !== "GET" && method !== "POST") {
      return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
    }
    if (!env?.DB) {
      return errorResponse(503, "DB_UNAVAILABLE", "Chưa kết nối cơ sở dữ liệu.");
    }
    for (const key of url.searchParams.keys()) {
      if (FORBIDDEN_SUBDOMAIN_QUERY_KEYS.has(String(key).trim().toLowerCase())) {
        return errorResponse(403, "TENANT_OVERRIDE_FORBIDDEN", "Không cho phép chỉ định cửa hàng qua tham số URL.");
      }
    }

    stage = "auth";
    const session = await getStrictShopSubdomainSession(request, env);
    if (!session) {
      return errorResponse(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
    }
    if (!session._membershipActive || session.role !== "tenant_owner") {
      return errorResponse(403, "OWNER_REQUIRED", "Chỉ chủ cửa hàng mới có quyền quản lý tên miền phụ.");
    }
    const tenant = String(session.store_id || "").trim().toLowerCase();
    if (!tenant) {
      return errorResponse(400, "STORE_CONTEXT_REQUIRED", "Không xác định được cửa hàng hiện tại. Vui lòng tải lại trang.");
    }

    if (method === "GET") {
      stage = "get_state";
      const legacyHost = getLegacyHostForTenant(tenant);
      const shopSiteId = `shop-${tenant}`;
      const shopRes = await env.DB.prepare(
        "SELECT LOWER(domain) AS domain FROM site_domains WHERE LOWER(tenant_id) = LOWER(?) AND site_id = ? AND verification_token = ?"
      ).bind(tenant, shopSiteId, MANAGED_SUBDOMAIN_TOKEN).all();
      const shopRows = shopRes?.results || [];
      if (shopRows.length > 1) {
        return errorResponse(409, "SUBDOMAIN_STATE_INVALID", "Trạng thái tên miền phụ của cửa hàng không hợp lệ. Vui lòng liên hệ hỗ trợ.");
      }
      const host = legacyHost || (shopRows.length === 1 ? String(shopRows[0].domain).trim().toLowerCase() : null);
      const legacy = Boolean(legacyHost);
      const locked = Boolean(host);
      const unsupported = !isSupportedShopStoreId(tenant);
      const claimsOpen = isSubdomainClaimsOpen();

      const entRow = await env.DB.prepare("SELECT * FROM tenant_entitlements WHERE tenant_id = ? LIMIT 1").bind(tenant).first();
      const entitlements = formatEntitlementRow(tenant, entRow);
      const allowed = computeAllowedShopSubdomains(entitlements.planTier);
      const { used } = await countManagedSubdomainsAsync(env.DB, tenant);

      let suggestion = null;
      if (!host && !unsupported && claimsOpen) {
        const candParsed = validateShopSubdomainLabel(tenant);
        if (candParsed.ok) {
          const ownerRes = await env.DB.prepare(
            "SELECT DISTINCT user_id FROM store_memberships WHERE LOWER(store_id) = LOWER(?) AND role = 'tenant_owner' AND status = 'active'"
          ).bind(tenant).all();
          const activeOwnerCount = new Set((ownerRes?.results || []).map(r => String(r.user_id))).size;
          const invRes = await env.DB.prepare(
            "SELECT tenant_id, amount_vnd, approved_at, approved_by, duration_months, plan_tier, transfer_code FROM billing_invoices " +
            "WHERE tenant_id = ? AND status = 'approved' AND duration_months > 0 ORDER BY approved_at, id"
          ).bind(tenant).all();
          const billing = evaluateBillingExpiry(invRes?.results || [], tenant, entitlements.planTier, Date.now());
          const reservedRow = await env.DB.prepare(
            "SELECT assigned_tenant_id FROM reserved_subdomains WHERE LOWER(label) = LOWER(?) LIMIT 1"
          ).bind(candParsed.label).first();
          const domainTaken = Boolean(await env.DB.prepare(
            "SELECT 1 FROM site_domains WHERE LOWER(domain) = LOWER(?) LIMIT 1"
          ).bind(candParsed.host).first());
          const elig = evaluateSubdomainEligibility({
            tenant,
            label: candParsed.label,
            host: candParsed.host,
            activeOwnerCount,
            billing,
            reservedRow,
            isSystem: isSystemSubdomain(candParsed.label),
            isProtectedLegacy: isProtectedLegacyHost(candParsed.host),
            isReservedRegisterId: false,
            ownedByOther: false,
            domainTaken,
            used,
            allowed,
          });
          if (elig.ok) {
            suggestion = candParsed.label;
          }
        }
      }

      return jsonResponse(200, {
        ok: true,
        storeId: tenant,
        storeName: session.store_name || tenant,
        host,
        locked,
        legacy,
        claimsOpen,
        used,
        allowed,
        unsupported,
        suggestion,
      });
    }

    // POST /api/tenant/shop-subdomain
    stage = "parse_body";
    const originCheck = requireStrictSameOrigin(request, url);
    if (!originCheck.ok) {
      return errorResponse(originCheck.status, originCheck.code, originCheck.error);
    }

    const rawBuf = await request.arrayBuffer();
    if (rawBuf.byteLength > MAX_SHOP_SUBDOMAIN_BODY_BYTES) {
      return errorResponse(400, "PAYLOAD_TOO_LARGE", "Dữ liệu gửi lên vượt quá giới hạn cho phép.");
    }
    let rawBodyText;
    try {
      rawBodyText = new TextDecoder("utf-8", { fatal: true }).decode(rawBuf);
    } catch {
      return errorResponse(400, "INVALID_JSON", "Dữ liệu gửi lên không hợp lệ.");
    }
    const strictBody = parseStrictShopSubdomainBody(rawBodyText);
    if (!strictBody.ok) {
      return errorResponse(strictBody.status, strictBody.code, strictBody.error);
    }
    const confirmedStoreId = strictBody.storeId;
    if (confirmedStoreId !== tenant) {
      return errorResponse(409, "STORE_CONTEXT_CHANGED", "Cửa hàng đang mở đã thay đổi. Vui lòng tải lại trang.");
    }

    const parsed = validateShopSubdomainLabel(strictBody.rawLabel);
    if (!parsed.ok) {
      return errorResponse(400, parsed.code, parsed.error);
    }
    const { label, host } = parsed;

    if (typeof env.DB.transactionSync !== "function") {
      return errorResponse(503, "TRANSACTIONAL_WRITE_UNAVAILABLE", "Hệ thống lưu trữ chưa hỗ trợ giao dịch đồng bộ.");
    }

    const rawToken = extractSessionToken(request);
    if (!rawToken) {
      return errorResponse(401, "UNAUTHENTICATED", "Vui lòng đăng nhập.");
    }
    const tokenHash = await sha256Hex(rawToken);
    const ip = requestClientIp(request, env);
    const ua = requestUserAgent(request);

    stage = "tx_claim";
    const txResult = env.DB.transactionSync((tx) => {
      // Take current timestamp AFTER BEGIN IMMEDIATE (P1.3)
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      // Pre-step 3 (P1.1): Re-read live session, user, store_id, and active tenant_owner membership inside transaction
      const liveSession = tx.prepare(
        "SELECT token, user_id, email, store_id, expires_at FROM staging_sessions WHERE token = ? LIMIT 1"
      ).bind(tokenHash).first();
      if (!liveSession) {
        return { status: 401, code: "UNAUTHENTICATED", error: "Phiên đăng nhập không còn hiệu lực. Vui lòng đăng nhập lại." };
      }
      const expMs = Date.parse(liveSession.expires_at);
      if (!Number.isFinite(expMs) || expMs <= nowMs) {
        return { status: 401, code: "UNAUTHENTICATED", error: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại." };
      }
      const liveUser = tx.prepare(
        "SELECT id, email, status FROM users WHERE id = ? OR LOWER(email) = ? LIMIT 1"
      ).bind(liveSession.user_id, String(liveSession.email || "").toLowerCase()).first();
      if (!liveUser || liveUser.status !== "active") {
        return { status: 401, code: "UNAUTHENTICATED", error: "Tài khoản không còn hoạt động." };
      }
      const liveTenant = String(liveSession.store_id || "").trim().toLowerCase();
      if (liveTenant !== confirmedStoreId) {
        return { status: 409, code: "STORE_CONTEXT_CHANGED", error: "Cửa hàng đang mở đã thay đổi. Vui lòng tải lại trang." };
      }
      const callerMember = tx.prepare(
        "SELECT role, status FROM store_memberships WHERE user_id = ? AND LOWER(store_id) = LOWER(?) LIMIT 1"
      ).bind(liveUser.id, liveTenant).first();
      if (!callerMember || callerMember.status !== "active" || callerMember.role !== "tenant_owner") {
        return { status: 403, code: "OWNER_REQUIRED", error: "Chỉ chủ cửa hàng đang hoạt động mới có quyền chọn tên miền phụ." };
      }

      // Step 3: Existing host check (idempotent on same host, locked on different host)
      const legacyHost = getLegacyHostForTenant(liveTenant);
      const shopSiteId = `shop-${liveTenant}`;
      const shopRows = tx.prepare(
        "SELECT LOWER(domain) AS domain FROM site_domains WHERE LOWER(tenant_id) = LOWER(?) AND site_id = ? AND verification_token = ?"
      ).bind(liveTenant, shopSiteId, MANAGED_SUBDOMAIN_TOKEN).all().results || [];
      if (shopRows.length > 1) {
        return { status: 409, code: "SUBDOMAIN_STATE_INVALID", error: "Trạng thái tên miền phụ của cửa hàng không hợp lệ. Vui lòng liên hệ hỗ trợ." };
      }
      const existingHost = legacyHost || (shopRows.length === 1 ? String(shopRows[0].domain).trim().toLowerCase() : null);
      if (existingHost) {
        if (existingHost === host) {
          return { status: 200, body: { ok: true, host: existingHost, locked: true, created: false } };
        }
        return { status: 409, code: "SUBDOMAIN_LOCKED", error: "Tên miền phụ không đổi được sau khi chọn." };
      }

      // P1.2: Verify store_id is supported by shop-page.js canonical store_id regex
      if (!isSupportedShopStoreId(liveTenant)) {
        return { status: 409, code: "STORE_ID_UNSUPPORTED", error: "Mã cửa hàng này chưa hỗ trợ tên miền phụ. Vui lòng liên hệ hỗ trợ." };
      }

      // Step 4: Release switch check
      if (!isSubdomainClaimsOpen()) {
        return { status: 503, code: "SUBDOMAIN_CLAIMS_PAUSED", error: "Tính năng chọn tên miền phụ tạm thời chưa mở." };
      }

      // Step 5: Single active tenant_owner check
      const ownerRows = tx.prepare(
        "SELECT DISTINCT user_id FROM store_memberships WHERE LOWER(store_id) = LOWER(?) AND role = 'tenant_owner' AND status = 'active'"
      ).bind(liveTenant).all().results || [];
      const ownerIds = new Set(ownerRows.map(r => String(r.user_id)));
      if (!ownerIds.has(String(liveUser.id))) {
        return { status: 403, code: "OWNER_REQUIRED", error: "Chỉ chủ cửa hàng đang hoạt động mới có quyền chọn tên miền phụ." };
      }

      // Step 6: Synchronous expiry check (fail-closed if billing_invoices missing or unreadable)
      const entRow = tx.prepare("SELECT * FROM tenant_entitlements WHERE tenant_id = ? LIMIT 1").bind(liveTenant).first();
      const entitlements = formatEntitlementRow(liveTenant, entRow);
      const invRows = tx.prepare(
        "SELECT tenant_id, amount_vnd, approved_at, approved_by, duration_months, plan_tier, transfer_code FROM billing_invoices " +
        "WHERE tenant_id = ? AND status = 'approved' AND duration_months > 0 ORDER BY approved_at, id"
      ).bind(liveTenant).all().results || [];
      const billing = evaluateBillingExpiry(invRows, liveTenant, entitlements.planTier, nowMs);

      // Step 7: Reservation lookup
      const reservedRow = tx.prepare(
        "SELECT assigned_tenant_id FROM reserved_subdomains WHERE LOWER(label) = LOWER(?) LIMIT 1"
      ).bind(label).first();

      // Step 8: Cross-tenant store_id conflict (27 business tables only; existing site_domains proceeds to Step 9)
      const ownedByOther = label !== liveTenant
        ? Boolean(tx.prepare(`SELECT 1 AS hit WHERE ${OWNED_STORE_ID_ONLY_EXISTS_SQL}`).bind(...bindOwnedStoreIdOnlyArgs(label)).first())
        : false;

      // Step 9: site_domains collision
      const domainTaken = Boolean(tx.prepare(
        "SELECT 1 FROM site_domains WHERE LOWER(domain) = LOWER(?) LIMIT 1"
      ).bind(host).first());

      // Step 10: Quota check (plan catalog directly; union of managed site_domains + legacy host, deduplicated)
      const allowed = computeAllowedShopSubdomains(entitlements.planTier);
      const { used } = countManagedSubdomainsSync(tx, liveTenant);

      // Shared eligibility evaluator for Steps 5-10
      const elig = evaluateSubdomainEligibility({
        tenant: liveTenant,
        label,
        host,
        activeOwnerCount: ownerIds.size,
        billing,
        reservedRow,
        isSystem: isSystemSubdomain(label),
        isProtectedLegacy: isProtectedLegacyHost(host),
        isReservedRegisterId: label !== liveTenant ? isReservedRegisterStoreId(label) : false,
        ownedByOther,
        domainTaken,
        used,
        allowed,
      });
      if (!elig.ok) {
        return { status: elig.status, code: elig.code, error: elig.error };
      }

      // Step 11: Atomic INSERT into site_domains + auth_audit_logs (both MUST report changes === 1)
      const insertDomain = tx.prepare(
        "INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, verified_at, created_at, updated_at) " +
        "VALUES (?, ?, ?, ?, 'verified', 'active', 1, ?, ?, ?, ?)"
      ).bind(host, shopSiteId, liveTenant, MANAGED_SUBDOMAIN_TOKEN, "2099-12-31T23:59:59.000Z", nowIso, nowIso, nowIso).run();
      if (Number(insertDomain?.meta?.changes ?? insertDomain?.changes ?? 0) !== 1) {
        throw new Error("SITE_DOMAIN_INSERT_FAILED");
      }

      const insertAudit = tx.prepare(
        "INSERT INTO auth_audit_logs (id, user_id, email, store_id, event_type, ip_address, user_agent, meta_json, created_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(
        crypto.randomUUID(),
        liveUser.id,
        liveUser.email,
        liveTenant,
        "SUBDOMAIN_CLAIMED",
        trimMax(ip, 64),
        trimMax(ua, 200),
        JSON.stringify({ host, siteId: shopSiteId }),
        nowIso
      ).run();
      if (Number(insertAudit?.meta?.changes ?? insertAudit?.changes ?? 0) !== 1) {
        throw new Error("AUDIT_LOG_INSERT_FAILED");
      }

      return { status: 201, body: { ok: true, host, locked: true, created: true } };
    });

    if (txResult.body) {
      return jsonResponse(txResult.status, txResult.body);
    }
    return errorResponse(txResult.status, txResult.code, txResult.error);
  } catch (err) {
    console.error("[shop-subdomain]", { stage, code: sanitizeSubdomainInfraCode(err) });
    return errorResponse(503, "SUBDOMAIN_SERVICE_UNAVAILABLE", "Hệ thống quản lý tên miền phụ tạm thời gián đoạn. Vui lòng thử lại sau.");
  }
}

export default {
  async fetch(request, env, ctx) {
    void ctx;
    const attachApiCsp = (url, resp) => {
      const mode = String(env?.CSP_MODE || "off").trim().toLowerCase();
      if ((mode !== "report-only" && mode !== "enforce") || !url.pathname.startsWith("/api/")) return resp;
      const headers = new Headers(resp.headers);
      applyCspHeader(headers, env, "api");
      return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers });
    };
    try {
      const url = new URL(request.url);
      const hostCtx = await classifyRequestHost(request, env, url, {
        resolveTrustedHost,
        isSystemSubdomain,
        normalizeCustomDomain,
      });
      if (hostCtx.kind === "unassigned") {
        return errorResponse(404, "HOST_NOT_FOUND", "Không tìm thấy cửa hàng hoặc tên miền chưa được cấp.");
      }
      if (hostCtx.kind === "db_error") {
        return errorResponse(503, "DOMAIN_REGISTRY_UNAVAILABLE", "Hệ thống định tuyến tên miền tạm thời gián đoạn.");
      }
      if (hostCtx.kind === "tenant_host") {
        const policy = checkTenantHostRoutePolicy(url.pathname, request.method, hostCtx, pageLabels);
        if (!policy.allowed) {
          return errorResponse(policy.status, policy.code, policy.error);
        }
        if (policy.directStatic) {
          return await handleStatic(request, env, url, hostCtx);
        }
        if (hostCtx.targetKind === "shop" && (url.pathname === "/" || url.pathname === "" || url.pathname === "/saas-ui/shop.html")) {
          const conflictCheck = verifyNoConflictingStoreParams(url, null, hostCtx);
          if (!conflictCheck.ok) {
            return errorResponse(conflictCheck.status, conflictCheck.code, conflictCheck.error);
          }
          if (url.pathname === "/" || url.pathname === "") {
            return Response.redirect(new URL("/saas-ui/shop.html", url.origin), 302);
          }
        } else if (hostCtx.targetKind === "studio" || hostCtx.targetKind === "builder_site") {
          const conflictCheck = verifyNoConflictingStoreParams(url, null, hostCtx);
          if (!conflictCheck.ok) {
            return errorResponse(conflictCheck.status, conflictCheck.code, conflictCheck.error);
          }
        }
      }
      if (url.pathname === "/robots.txt") {
        return handleRobotsTxt(request, env, url);
      }
      if (url.pathname === "/sitemap.xml") {
        return await handleSitemapXml(request, env, url);
      }
      if (url.pathname === "/favicon.ico" && env.ASSETS) {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
        }
        const favRel = "assets/bestsell-favicon.png";
        const favUrl = new URL("/saas-ui/" + favRel, url.origin);
        const favResp = await env.ASSETS.fetch(new Request(favUrl, { method: request.method }));
        if (favResp.ok) {
          if (isPolicyScopedStaticHost(hostCtx)) {
            const resolvedAsset = favResp.headers.get("X-BestSell-Resolved-Asset");
            if (
              !resolvedAsset ||
              resolvedAsset !== favRel ||
              !isAllowedTenantFinalStaticPath(resolvedAsset, hostCtx, { allowShopHtml: false })
            ) {
              return errorResponse(404, "NOT_FOUND", "Không tìm thấy trang.");
            }
          }
          const headers = new Headers(favResp.headers);
          headers.delete("X-BestSell-Resolved-Asset");
          for (const [k, v] of Object.entries(baseSecurityHeaders())) headers.set(k, v);
          headers.set("Content-Type", "image/png");
          headers.set("Cache-Control", "public, max-age=86400");
          return new Response(request.method === "HEAD" ? null : favResp.body, { status: 200, headers });
        }
        if (isPolicyScopedStaticHost(hostCtx)) {
          return errorResponse(404, "NOT_FOUND", "Không tìm thấy trang.");
        }
      }
      if (url.pathname === "/api/tenant/payment-settings") {
        return attachApiCsp(url, await handleTenantPaymentSettings(request, env, url));
      }
      if (url.pathname === "/api/tenant/shop-subdomain") {
        return attachApiCsp(url, await handleTenantShopSubdomainApi(request, env, url, hostCtx));
      }
      if (url.pathname.startsWith("/api/tenant/") || url.pathname === "/api/public/catalog" || url.pathname.startsWith("/api/public/b2b-quotes")) {
        return attachApiCsp(url, await handleCommerceCatalogApi(request, env, url, getAuthenticatedSession, expiredPlanWriteError, hostCtx, requireSameOrigin));
      }
      if (url.pathname === "/api/glp/pages" || url.pathname.startsWith("/api/glp/") || url.pathname.startsWith("/api/public/glp/")) {
        return attachApiCsp(url, await handleGlpApi(request, env, url, hostCtx));
      }
      if (url.pathname.startsWith("/api/public/shop-content/") || url.pathname.startsWith("/api/shop-content/")) {
        return attachApiCsp(url, await handleShopContentApi(request, env, url, hostCtx));
      }
      if (url.pathname.startsWith("/api/public/media/")) {
        return attachApiCsp(url, await handlePublicMedia(request, env, url, hostCtx));
      }
      if (url.pathname === "/api/media" || url.pathname.startsWith("/api/media/")) {
        return attachApiCsp(url, await handleMediaApi(request, env, url));
      }
      if (url.pathname.startsWith("/api/public/quotes/")) {
        return attachApiCsp(url, await handlePublicQuoteApi(request, env, url, hostCtx));
      }
      if (url.pathname.startsWith("/quote/")) {
        return await handlePublicQuotePage(request, env, url, hostCtx);
      }
      if (url.pathname === "/api/deals" || url.pathname.startsWith("/api/deals/") ||
          url.pathname === "/api/bookings" || url.pathname.startsWith("/api/bookings/") ||
          url.pathname.startsWith("/api/quotes/") ||
          /^\/api\/re-projects\/[^/]+\/deals$/.test(url.pathname)) {
        return attachApiCsp(url, await handleDealApi(request, env, url));
      }
      if (url.pathname === "/api/re-team" || url.pathname === "/api/re-projects" || url.pathname === "/api/re-leads" ||
          url.pathname === "/api/public/re-directory" ||
          url.pathname.startsWith("/api/re-projects/") || url.pathname.startsWith("/api/public/re-projects/")) {
        return attachApiCsp(url, await handleRealEstateApi(request, env, url, hostCtx));
      }
      if ((url.pathname === "/bds" || url.pathname === "/bds/" || url.pathname === "/bds/en" || url.pathname === "/bds/en/") && env.ASSETS) {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return errorResponse(405, "METHOD_NOT_ALLOWED", "Phương thức HTTP không được hỗ trợ.");
        }
        const isEnRoute = url.pathname === "/bds/en" || url.pathname === "/bds/en/";
        const bdsUrl = new URL("/saas-ui/bds.html", url.origin);
        const assetResp = await env.ASSETS.fetch(new Request(bdsUrl, { method: request.method }));
        if (!assetResp.ok) return errorResponse(503, "BDS_PORTAL_UNAVAILABLE", "Cổng Bất động sản chưa sẵn sàng.");
        const headers = applyCspHeader({ ...publicPageSecurityHeaders(env), "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }, env, "public");
        if (request.method === "HEAD") return new Response(null, { status: 200, headers });
        let html = (await assetResp.text())
          .replaceAll('href="assets/', 'href="/assets/')
          .replaceAll('src="assets/', 'src="/assets/')
          .replaceAll('href="css/', 'href="/saas-ui/css/')
          .replaceAll('src="js/', 'src="/saas-ui/js/');
        if (isEnRoute) {
          html = html.replace('<html lang="vi">', '<html lang="en" data-default-lang="en">');
        }
        return new Response(html, { status: 200, headers });
      }
      if (url.pathname.startsWith("/api/studio/")) return attachApiCsp(url, await handleStudioApi(request, env, url));
      if (url.pathname.startsWith("/sites/")) {
        const match = /^\/sites\/([a-z0-9-]+)(?:\/([a-z]+))?\/?$/.exec(url.pathname);
        if (!match || (match[2] && !pageLabels.has(match[2])) || !["GET","HEAD"].includes(request.method)) {
          return handlePublishedStudioPage(request, env, url.pathname);
        }
        const [, store, page] = match;
        if (hostCtx.kind === "tenant_host") {
          if ((hostCtx.targetKind !== "studio" && hostCtx.targetKind !== "builder_site") || store !== hostCtx.tenantId) {
            return errorResponse(404, "NOT_FOUND", "Không tìm thấy trang trên tên miền này.");
          }
          return handlePublishedStudioPage(request, env, "/sites/" + hostCtx.tenantId + "/" + (page || "home"));
        }
        const studioPath = "/sites/" + store + "/" + (page || "home");
        const studio = page ? await handlePublishedStudioPage(request, env, studioPath) : null;
        if (studio && studio.status !== 404) return studio;
        const product = await env.DB.prepare("SELECT 1 FROM tenant_products WHERE store_id=? AND status='active' LIMIT 1").bind(store).first();
        if (product) return Response.redirect(new URL("/saas-ui/shop.html?shop="+encodeURIComponent(store),url.origin),302);
        return studio || handlePublishedStudioPage(request, env, studioPath);
      }
      if (url.pathname.startsWith("/api/")) {
        return attachApiCsp(url, await handleApi(request, env, url, hostCtx));
      }
      if (url.pathname.startsWith("/assets/") && env.ASSETS) {
        return await handleStatic(new Request(new URL("/saas-ui" + url.pathname + url.search, url.origin), request), env,
          new URL("/saas-ui" + url.pathname + url.search, url.origin), hostCtx);
      }
      return await handleRealEstateSite(request, env, url, hostCtx) || await handleStatic(request, env, url, hostCtx);
    } catch (err) {
      return errorResponse(
        500,
        "INTERNAL_ERROR",
        `Lỗi xử lý Worker staging: ${err instanceof Error ? err.message : "unknown"}`
      );
    }
  },
};
