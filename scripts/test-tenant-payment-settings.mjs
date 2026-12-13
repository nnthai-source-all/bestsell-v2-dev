import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createSqliteD1Adapter } from "./sqlite-d1-adapter.mjs";
import { migrateLegacyTenantPayment, getEffectiveTenantPaymentSettings } from "../worker/shared/tenant-payment.js";

const ROOT = resolve(process.argv[2] || process.cwd());
const worker = (await import(pathToFileURL(join(ROOT, "worker/index.js")))).default;
const drizzleDir = join(ROOT, "drizzle");
const journal = JSON.parse(readFileSync(join(drizzleDir, "meta/_journal.json"), "utf8"));

function createMigratedDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const { tag } of journal.entries) {
    db.exec(readFileSync(join(drizzleDir, tag + ".sql"), "utf8"));
  }
  return db;
}

// 1. Old DB missing bank_bin column (0017 schema only) -> PRAGMA-checked migration is safe & idempotent
{
  const oldDb = new DatabaseSync(":memory:");
  oldDb.exec(readFileSync(join(drizzleDir, "0017_add_commerce_catalog.sql"), "utf8"));
  oldDb.exec(readFileSync(join(drizzleDir, "0020_tenant_payment_settings.sql"), "utf8"));
  oldDb.prepare(
    "INSERT INTO tenant_store_settings (store_id, store_name, updated_at) VALUES ('old-shop', 'Old Shop', '2026-01-01T00:00:00Z')"
  ).run();
  const adapter = createSqliteD1Adapter(oldDb);
  const res = await migrateLegacyTenantPayment(adapter);
  assert.equal(res.migrated, 0);
  const eff = await getEffectiveTenantPaymentSettings(adapter, "old-shop");
  assert.equal(eff.codEnabled, true);
  assert.equal(eff.vietqrEnabled, false);
  console.log("PASS [1]: Old DB without bank_* columns migrates safely with default COD-on / VietQR-off.");
}

// 2. Old DB WITH legacy bank_* columns: verified shophongto vs unconfirmed thao-rita vs cloned Hồng Tỏ + idempotency
{
  const legacyDb = createMigratedDb();
  const adapter = createSqliteD1Adapter(legacyDb);
  for (const col of ["bank_name", "bank_account_no", "bank_account_name", "bank_bin"]) {
    try { legacyDb.exec(`ALTER TABLE tenant_store_settings ADD COLUMN ${col} TEXT DEFAULT ''`); } catch {}
  }
  legacyDb.prepare(
    "INSERT INTO tenant_store_settings (store_id, store_name, bank_name, bank_account_no, bank_account_name, bank_bin, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run("shophongto", "Shop Hồng Tỏ", "VietinBank", "0903178339", "HỒNG TỎ", "970436", "2026-01-01T00:00:00Z");
  legacyDb.prepare(
    "INSERT INTO tenant_store_settings (store_id, store_name, bank_name, bank_account_no, bank_account_name, bank_bin, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run("thao-rita", "SDVICO – Thảo Rita", "VietinBank", "0903178339", "THẢO RITA", "970436", "2026-01-01T00:00:00Z");
  legacyDb.prepare(
    "INSERT INTO tenant_store_settings (store_id, store_name, bank_name, bank_account_no, bank_account_name, bank_bin, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run("cloned-shop", "Cloned Shop", "Vietcombank", "0903178339", "HỒNG TỎ", "970436", "2026-01-01T00:00:00Z");

  const firstRun = await migrateLegacyTenantPayment(adapter);
  assert.equal(firstRun.migrated, 2); // shophongto + thao-rita; cloned-shop ignored

  // Even shophongto legacy row stays COD-only / VietQR-off until owner explicitly confirms,
  // and contradictory bank_name ('VietinBank') is canonicalized from BIN 970436 -> 'Vietcombank'.
  const ht = await getEffectiveTenantPaymentSettings(adapter, "shophongto");
  assert.equal(ht.codEnabled, true);
  assert.equal(ht.vietqrEnabled, false, "Legacy shophongto row without owner confirmation must NOT auto-enable VietQR");
  assert.equal(ht.legacyNeedsConfirmation, true);
  assert.equal(ht.bankAccountNo, "0903178339");
  assert.equal(ht.bankName, "Vietcombank", "Contradictory legacy bank_name must resolve canonically from BIN 970436");

  const tr = await getEffectiveTenantPaymentSettings(adapter, "thao-rita");
  assert.equal(tr.codEnabled, true);
  assert.equal(tr.vietqrEnabled, false, "Suspected copied legacy row must NOT auto-enable VietQR");
  assert.equal(tr.legacyNeedsConfirmation, true);
  assert.equal(tr.bankName, "Vietcombank", "Contradictory thao-rita bank_name must resolve canonically from BIN 970436");

  const cl = await getEffectiveTenantPaymentSettings(adapter, "cloned-shop");
  assert.equal(cl.vietqrEnabled, false);
  assert.equal(cl.bankAccountNo, "");

  // Update shophongto directly, then re-run migration -> must NOT overwrite
  legacyDb.prepare("UPDATE tenant_payment_settings SET bank_account_no='7777888899', updated_by='owner' WHERE store_id='shophongto'").run();
  const secondRun = await migrateLegacyTenantPayment(adapter);
  assert.equal(secondRun.migrated, 0);
  const htAfter = await getEffectiveTenantPaymentSettings(adapter, "shophongto");
  assert.equal(htAfter.bankAccountNo, "7777888899");
  console.log("PASS [2]: Legacy migration keeps unconfirmed rows COD-only, resolves BIN-canonical bankName, and is idempotent.");
}

// 3. Full Worker E2E API matrix: RBAC, tenant isolation, validation, audit log, order enforcement, snapshots, reset safety
const db = createMigratedDb();
const env = {
  DB: createSqliteD1Adapter(db),
  BESTSELL_OWNER_MOCVI_PASSWORD: "OwnerMocVi!PayTest2026",
  BESTSELL_OWNER_AURASLEEP_PASSWORD: "OwnerAura!PayTest2026",
  BESTSELL_EDITOR_MOCVI_PASSWORD: "EditorMocVi!PayTest2026",
  BESTSELL_SALE1_MOCVI_PASSWORD: "Sale1MocVi!PayTest2026",
  BESTSELL_SALE2_MOCVI_PASSWORD: "Sale2MocVi!PayTest2026",
  BESTSELL_PLATFORM_ADMIN_PASSWORD: "PlatformAdmin!PayTest2026",
};
const ORIGIN = "https://staging.bestsell.test";

async function req(path, { method = "GET", cookie = null, body = null, ip = "203.0.113.21", extraHeaders = {} } = {}) {
  const headers = { Origin: ORIGIN, "User-Agent": "PayTest/1.0", ...extraHeaders };
  if (cookie) headers.Cookie = cookie;
  if (body !== null) headers["Content-Type"] = "application/json";
  return await worker.fetch(
    new Request(ORIGIN + path, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
    }),
    { ...env, __LOCAL_TEST_CLIENT_IP_RESOLVER: () => ip },
    {}
  );
}

async function login(email, password) {
  const res = await req("/api/auth/login", { method: "POST", body: { email, password } });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  return (res.headers.get("set-cookie") || "").split(";")[0];
}

const mocviOwner = await login("owner.mocvi@staging.local", env.BESTSELL_OWNER_MOCVI_PASSWORD);
const mocviEditor = await login("editor.mocvi@staging.local", env.BESTSELL_EDITOR_MOCVI_PASSWORD);
const mocviSale = await login("sale1.mocvi@staging.local", env.BESTSELL_SALE1_MOCVI_PASSWORD);
const auraOwner = await login("owner.aurasleep@staging.local", env.BESTSELL_OWNER_AURASLEEP_PASSWORD);
const adminCookie = await login("admin@bestsell.local", env.BESTSELL_PLATFORM_ADMIN_PASSWORD);

// Unauthenticated blocked
assert.equal((await req("/api/tenant/payment-settings")).status, 401);
assert.equal((await req("/api/tenant/payment-settings", { method: "PUT", body: { codEnabled: true, vietqrEnabled: false } })).status, 401);

// Default state for mocvi-farm: COD on, VietQR off
const initialGet = await (await req("/api/tenant/payment-settings", { cookie: mocviOwner })).json();
assert.equal(initialGet.ok, true);
assert.equal(initialGet.storeId, "mocvi-farm");
assert.equal(initialGet.canEditPayment, true);
assert.equal(initialGet.settings.codEnabled, true);
assert.equal(initialGet.settings.vietqrEnabled, false);
assert.ok(Array.isArray(initialGet.banks) && initialGet.banks.length >= 35);

// Old /api/tenant/settings blocks bank fields & preserves store profile
await req("/api/tenant/settings", {
  method: "PUT",
  cookie: mocviOwner,
  body: { storeName: "Mộc Vị Farm Chính Hãng", hotline: "0912345678", themeColor: "#047857" },
});
const blockedOldPath = await req("/api/tenant/settings", {
  method: "PUT",
  cookie: mocviOwner,
  body: { bankBin: "970436", bankAccountNo: "1234567890", bankAccountName: "MOC VI" },
});
assert.equal(blockedOldPath.status, 400);
assert.equal((await blockedOldPath.json()).code, "PAYMENT_SETTINGS_SEPARATE_ENDPOINT");

// Partial update to /api/tenant/settings preserves existing fields and does NOT fall back to Hồng Tỏ
await req("/api/tenant/settings", { method: "PUT", cookie: mocviOwner, body: { zalo: "0912345678" } });
const savedProfile = await (await req("/api/tenant/settings", { cookie: mocviOwner })).json();
assert.equal(savedProfile.settings.store_name, "Mộc Vị Farm Chính Hãng");
assert.equal(savedProfile.settings.hotline, "0912345678");
assert.equal(savedProfile.settings.zalo, "0912345678");

// Validation: disabling both methods -> 400; invalid BIN -> 400; short account -> 400
const bothOff = await req("/api/tenant/payment-settings", {
  method: "PUT",
  cookie: mocviOwner,
  body: { codEnabled: false, vietqrEnabled: false },
});
assert.equal(bothOff.status, 400);
assert.equal((await bothOff.json()).code, "NO_PAYMENT_METHOD_ENABLED");

assert.equal(
  (await req("/api/tenant/payment-settings", {
    method: "PUT",
    cookie: mocviOwner,
    body: { codEnabled: true, vietqrEnabled: true, bankBin: "000000", bankAccountNo: "12345678", bankAccountName: "MOC VI" },
  })).status,
  400
);
assert.equal(
  (await req("/api/tenant/payment-settings", {
    method: "PUT",
    cookie: mocviOwner,
    body: { codEnabled: true, vietqrEnabled: true, bankBin: "970436", bankAccountNo: "123", bankAccountName: "MOC VI" },
  })).status,
  400
);

// COD-only order enforcement: COD passes (201), VIETQR rejected (400)
const codOnlyOrder = await req("/api/public/stores/mocvi-farm/orders", {
  method: "POST",
  body: { items: [{ sku: "MV-GT-250", qty: 1 }], fulfillmentMethod: "pickup", customerName: "Khách A", customerPhone: "0901111111", paymentMethod: "COD" },
});
assert.equal(codOnlyOrder.status, 201);
const qrWhileOff = await req("/api/public/stores/mocvi-farm/orders", {
  method: "POST",
  body: { items: [{ sku: "MV-GT-250", qty: 1 }], fulfillmentMethod: "pickup", customerName: "Khách A", customerPhone: "0901111111", paymentMethod: "VIETQR" },
});
assert.equal(qrWhileOff.status, 400);
assert.equal((await qrWhileOff.json()).code, "PAYMENT_METHOD_UNAVAILABLE");

// Owner enables VietQR-only with Bank A (Vietcombank 1111222233)
const saveBankA = await req("/api/tenant/payment-settings", {
  method: "PUT",
  cookie: mocviOwner,
  body: {
    codEnabled: false,
    vietqrEnabled: true,
    showBankInFooter: true,
    bankBin: "970436",
    bankAccountNo: "1111 2222 33",
    bankAccountName: "CONG TY MOC VI A",
  },
});
assert.equal(saveBankA.status, 200);
const bankAData = await saveBankA.json();
assert.equal(bankAData.settings.bankAccountNo, "1111222233");
assert.equal(bankAData.settings.bankName, "Vietcombank");

// Audit log written atomically, NEVER stores full account number
const auditRow = db.prepare(
  "SELECT * FROM auth_audit_logs WHERE store_id='mocvi-farm' AND event_type='TENANT_PAYMENT_SETTINGS_UPDATED' ORDER BY created_at DESC LIMIT 1"
).get();
assert.ok(auditRow, "Audit log must be recorded on payment settings update");
assert.ok(!auditRow.meta_json.includes("1111222233"), "Full bank account number MUST NOT appear in audit log");
assert.equal(JSON.parse(auditRow.meta_json).bankAccountLast4, "2233");

// Staff (editor & sales_agent): read-only masked account, PUT forbidden (403)
for (const staffCookie of [mocviEditor, mocviSale]) {
  const staffGet = await (await req("/api/tenant/payment-settings", { cookie: staffCookie })).json();
  assert.equal(staffGet.canEditPayment, false);
  assert.equal(staffGet.settings.bankAccountNo, "");
  assert.equal(staffGet.settings.bankAccountNoMasked, "•••• 2233");
  const staffPut = await req("/api/tenant/payment-settings", {
    method: "PUT",
    cookie: staffCookie,
    body: { codEnabled: true, vietqrEnabled: false },
  });
  assert.equal(staffPut.status, 403);
  assert.equal((await staffPut.json()).code, "FORBIDDEN_ROLE");
}

// Cross-tenant isolation: mocvi owner cannot read or edit aurasleep-demo
assert.equal((await req("/api/tenant/payment-settings?storeId=aurasleep-demo", { cookie: mocviOwner })).status, 403);
assert.equal((await req("/api/tenant/payment-settings", {
  method: "PUT",
  cookie: mocviOwner,
  body: { storeId: "aurasleep-demo", codEnabled: true, vietqrEnabled: false },
})).status, 403);

// Configure AuraSleep with Bank C (ACB) -> does not affect MocVi
assert.equal((await req("/api/tenant/payment-settings", {
  method: "PUT",
  cookie: auraOwner,
  body: { codEnabled: true, vietqrEnabled: true, showBankInFooter: false, bankBin: "970416", bankAccountNo: "8888777766", bankAccountName: "AURA SLEEP" },
})).status, 200);
const auraPub = await (await req("/api/public/catalog?storeId=aurasleep-demo")).json();
assert.equal(auraPub.payment.bankName, "ACB");
assert.equal(auraPub.payment.showBankInFooter, false);
const mocviPub = await (await req("/api/public/catalog?storeId=mocvi-farm")).json();
assert.equal(mocviPub.payment.bankName, "Vietcombank");
assert.equal(mocviPub.payment.bankAccountNo, "1111222233");
assert.equal(mocviPub.payment.codEnabled, false);

// VietQR-only enforcement on mocvi-farm: COD rejected (400), VIETQR creates Order #1 with immutable Bank A snapshot
assert.equal((await req("/api/public/stores/mocvi-farm/orders", {
  method: "POST",
  body: { items: [{ sku: "MV-GT-250", qty: 1 }], fulfillmentMethod: "pickup", customerName: "Khách QR", customerPhone: "0902222222", paymentMethod: "COD" },
})).status, 400);

const order1Res = await req("/api/public/stores/mocvi-farm/orders", {
  method: "POST",
  body: { items: [{ sku: "MV-GT-250", qty: 1 }], fulfillmentMethod: "pickup", customerName: "Khách QR 1", customerPhone: "0902222222", paymentMethod: "VIETQR" },
});
assert.equal(order1Res.status, 201);
const order1 = (await order1Res.json()).order;
assert.equal(order1.paymentInstructions.bankAccountNo, "1111222233");
assert.equal(order1.paymentInstructions.bankName, "Vietcombank");

// Owner switches mocvi-farm to Bank B (MBBank 9999888877) and enables both COD + VietQR
assert.equal((await req("/api/tenant/payment-settings", {
  method: "PUT",
  cookie: mocviOwner,
  body: { codEnabled: true, vietqrEnabled: true, showBankInFooter: true, bankBin: "970422", bankAccountNo: "9999888877", bankAccountName: "CONG TY MOC VI B" },
})).status, 200);

// Order #2 gets Bank B, while Order #1 STILL preserves Bank A snapshot!
const order2Res = await req("/api/public/stores/mocvi-farm/orders", {
  method: "POST",
  body: { items: [{ sku: "MV-GT-250", qty: 1 }], fulfillmentMethod: "pickup", customerName: "Khách QR 2", customerPhone: "0903333333", paymentMethod: "VIETQR" },
});
assert.equal(order2Res.status, 201);
const order2 = (await order2Res.json()).order;
assert.equal(order2.paymentInstructions.bankAccountNo, "9999888877");
assert.equal(order2.paymentInstructions.bankName, "MBBank");

const fetchedOrder1 = await (await req(`/api/orders/${order1.orderCode}`, { cookie: mocviOwner })).json();
assert.equal(fetchedOrder1.order.paymentInstructions.bankAccountNo, "1111222233", "Historical order snapshot MUST NOT change after owner updates bank");
assert.equal(fetchedOrder1.order.paymentInstructions.bankName, "Vietcombank");

// Verify store profile was completely preserved through all payment updates
const profileAfter = await (await req("/api/tenant/settings", { cookie: mocviOwner })).json();
assert.equal(profileAfter.settings.store_name, "Mộc Vị Farm Chính Hãng");
assert.equal(profileAfter.settings.hotline, "0912345678");
assert.equal(profileAfter.settings.theme_color, "#047857");

// Clear bank -> disables VietQR, enables COD, blocks subsequent VIETQR order
const cleared = await req("/api/tenant/payment-settings", {
  method: "PUT",
  cookie: mocviOwner,
  body: { clearBank: true, codEnabled: true, vietqrEnabled: false },
});
assert.equal(cleared.status, 200);
const clearedData = await cleared.json();
assert.equal(clearedData.settings.vietqrEnabled, false);
assert.equal(clearedData.settings.codEnabled, true);
assert.equal(clearedData.settings.bankAccountNo, "");
assert.equal((await req("/api/public/stores/mocvi-farm/orders", {
  method: "POST",
  body: { items: [{ sku: "MV-GT-250", qty: 1 }], fulfillmentMethod: "pickup", customerName: "Khách Sau Xóa", customerPhone: "0904444444", paymentMethod: "VIETQR" },
})).status, 400);

// Legacy shophongto row with valid BIN (970436) but DIFFERENT account number & contradictory bank_name ('VietinBank'):
// Must keep COD-only before confirmation, canonicalize bankName to 'Vietcombank', and enable QR only after owner saves.
{
  for (const col of ["bank_name", "bank_account_no", "bank_account_name", "bank_bin"]) {
    try { db.exec(`ALTER TABLE tenant_store_settings ADD COLUMN ${col} TEXT DEFAULT ''`); } catch {}
  }
  db.prepare("DELETE FROM tenant_payment_settings WHERE store_id='shophongto'").run();
  db.prepare(
    "INSERT OR REPLACE INTO tenant_store_settings (store_id, store_name, bank_name, bank_account_no, bank_account_name, bank_bin, updated_at) VALUES ('shophongto', 'Shop Hồng Tỏ', 'VietinBank', '8888999900', 'HONG TO KHAC', '970436', datetime('now'))"
  ).run();
  db.prepare(
    "INSERT OR REPLACE INTO tenant_products (id, store_id, name, slug, price, stock, sku, status, variants_json, created_at, updated_at) VALUES ('PRD-HT-PAYQA', 'shophongto', 'Nước Hoa QA', 'nuoc-hoa-qa', 500000, 10, 'SKU-HT-PAYQA', 'active', ?, datetime('now'), datetime('now'))"
  ).run(JSON.stringify([{ sku: "SKU-HT-PAYQA", label: "100ml", price: 500000, stock: 10 }]));

  // Before owner confirms: public catalog hides bank, COD order succeeds, VIETQR order rejected
  const htPubBefore = await (await req("/api/public/catalog?storeId=shophongto")).json();
  assert.equal(htPubBefore.payment.codEnabled, true);
  assert.equal(htPubBefore.payment.vietqrEnabled, false);
  assert.equal(htPubBefore.payment.bankAccountNo, "");
  assert.equal(htPubBefore.settings.bank_account_no, "");

  const htCodBefore = await req("/api/public/stores/shophongto/orders", {
    method: "POST",
    body: { items: [{ sku: "SKU-HT-PAYQA", qty: 1 }], fulfillmentMethod: "delivery", deliveryAddress: "12 Le Loi, Q1", customerName: "Khách HT COD", customerPhone: "0905555551", paymentMethod: "COD" },
  });
  assert.equal(htCodBefore.status, 201);

  const htQrBefore = await req("/api/public/stores/shophongto/orders", {
    method: "POST",
    body: { items: [{ sku: "SKU-HT-PAYQA", qty: 1 }], fulfillmentMethod: "delivery", deliveryAddress: "12 Le Loi, Q1", customerName: "Khách HT QR", customerPhone: "0905555552", paymentMethod: "VIETQR" },
  });
  assert.equal(htQrBefore.status, 400);
  assert.equal((await htQrBefore.json()).code, "PAYMENT_METHOD_UNAVAILABLE");

  // Admin/owner GET sees legacy_needs_confirmation = true & canonical bankName 'Vietcombank' (from BIN 970436)
  const htAdminBefore = await (await req("/api/tenant/payment-settings?storeId=shophongto", { cookie: adminCookie })).json();
  assert.equal(htAdminBefore.settings.legacyNeedsConfirmation, true);
  assert.equal(htAdminBefore.settings.vietqrEnabled, false);
  assert.equal(htAdminBefore.settings.bankName, "Vietcombank");

  // Owner confirms & saves (even sending contradictory bankName 'VietinBank' with BIN 970436) -> canonicalizes to 'Vietcombank'
  const htConfirm = await req("/api/tenant/payment-settings", {
    method: "PUT",
    cookie: adminCookie,
    body: { storeId: "shophongto", codEnabled: true, vietqrEnabled: true, showBankInFooter: true, bankBin: "970436", bankName: "VietinBank", bankAccountNo: "8888999900", bankAccountName: "HONG TO XAC NHAN" },
  });
  assert.equal(htConfirm.status, 200);
  const htConfirmed = (await htConfirm.json()).settings;
  assert.equal(htConfirmed.vietqrEnabled, true);
  assert.equal(htConfirmed.legacyNeedsConfirmation, false);
  assert.equal(htConfirmed.bankName, "Vietcombank");

  // After owner saves: public catalog & public VIETQR order both use BIN-canonical 'Vietcombank'
  const htPubAfter = await (await req("/api/public/catalog?storeId=shophongto")).json();
  assert.equal(htPubAfter.payment.vietqrEnabled, true);
  assert.equal(htPubAfter.payment.bankName, "Vietcombank");
  assert.equal(htPubAfter.payment.bankAccountNo, "8888999900");

  const htQrAfter = await req("/api/public/stores/shophongto/orders", {
    method: "POST",
    body: { items: [{ sku: "SKU-HT-PAYQA", qty: 1 }], fulfillmentMethod: "delivery", deliveryAddress: "12 Le Loi, Q1", customerName: "Khách HT QR Sau", customerPhone: "0905555553", paymentMethod: "VIETQR" },
  });
  assert.equal(htQrAfter.status, 201);
  const htQrOrder = (await htQrAfter.json()).order;
  assert.equal(htQrOrder.paymentInstructions.bankBin, "970436");
  assert.equal(htQrOrder.paymentInstructions.bankName, "Vietcombank");
  assert.equal(htQrOrder.paymentInstructions.bankAccountNo, "8888999900");
}

// Catalog reset on shophongto MUST NOT wipe saved tenant_payment_settings or inject default bank into tenant_store_settings
assert.equal((await req("/api/tenant/payment-settings", {
  method: "PUT",
  cookie: adminCookie,
  body: { storeId: "shophongto", codEnabled: true, vietqrEnabled: true, showBankInFooter: true, bankBin: "970407", bankAccountNo: "5555666677", bankAccountName: "HONG TO TCB" },
})).status, 200);
assert.equal((await req("/api/tenant/catalog/reset", {
  method: "POST",
  cookie: adminCookie,
  body: { storeId: "shophongto" },
})).status, 200);
const htAfterReset = await (await req("/api/tenant/payment-settings?storeId=shophongto", { cookie: adminCookie })).json();
assert.equal(htAfterReset.settings.bankAccountNo, "5555666677", "Catalog reset must preserve saved payment settings");
assert.equal(htAfterReset.settings.bankName, "Techcombank");
const htStoreRowAfterReset = db.prepare("SELECT bank_account_no, bank_bin FROM tenant_store_settings WHERE store_id='shophongto'").get();
assert.notEqual(htStoreRowAfterReset.bank_account_no || "", "0903178339", "Catalog reset must not seed default bank into tenant_store_settings");

// Platform billing invoice remains completely independent of merchant payment account
const saasInvRes = await req("/api/billing/invoices/create", { method: "POST", cookie: mocviOwner, body: { sku: "plan-starter-12m-v2" } });
assert.equal(saasInvRes.status, 201);
const saasInv = (await saasInvRes.json()).invoice;
assert.equal(saasInv.bank_account, "0819005040", "SaaS billing must always use BestSell platform bank account");

console.log("PASS [3]: Full Worker payment-settings E2E matrix passed (RBAC, isolation, audit, snapshots, reset safety, billing separation).");
