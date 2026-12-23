import {createSqliteD1Adapter} from './sqlite-d1-adapter.mjs';
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import vm from "node:vm";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(process.argv[2] || process.cwd());
const workerMod = await import(pathToFileURL(join(ROOT, "worker/index.js")));
const worker = workerMod.default;
const { OWNED_STORE_ID_TABLES, EXCLUDED_STORE_ID_TABLES, createSelfServeWithAutoRetry } = await import(
  pathToFileURL(join(ROOT, "worker/shared/register-store-guard.js"))
);

const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys = ON;");
const drizzleDir = join(ROOT, "drizzle");
const journal = JSON.parse(readFileSync(join(drizzleDir, "meta/_journal.json"), "utf8"));
for (const { tag } of journal.entries) {
  db.exec(readFileSync(join(drizzleDir, tag + ".sql"), "utf8"));
}

const env = {
  DB: createSqliteD1Adapter(db),
  BESTSELL_OWNER_MOCVI_PASSWORD: "OwnerMocVi!AuthTest2026",
  BESTSELL_OWNER_AURASLEEP_PASSWORD: "OwnerAura!AuthTest2026",
  BESTSELL_EDITOR_MOCVI_PASSWORD: "EditorMocVi!AuthTest2026",
  BESTSELL_SALE1_MOCVI_PASSWORD: "Sale1MocVi!AuthTest2026",
  BESTSELL_SALE2_MOCVI_PASSWORD: "Sale2MocVi!AuthTest2026",
  BESTSELL_PLATFORM_ADMIN_PASSWORD: "PlatformAdmin!AuthTest2026",
};

const ORIGIN = "https://staging.bestsell.vn";

async function req(path, { method = "GET", cookie = null, body = null, ua = "Chrome-Desktop-Test/125", ip = "203.0.113.10", extraHeaders = {}, envOverride = null } = {}) {
  const headers = {
    Origin: ORIGIN,
    "User-Agent": ua,
    ...extraHeaders,
  };
  if (cookie) headers.Cookie = cookie;
  if (body !== null) headers["Content-Type"] = "application/json";
  const reqEnv = {
    ...env,
    __LOCAL_TEST_CLIENT_IP_RESOLVER: () => ip,
    ...(envOverride || {}),
  };
  return await worker.fetch(
    new Request(ORIGIN + path, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
    }),
    reqEnv,
    {}
  );
}

// Helper to compute real RFC 6238 TOTP code in tests (mirrors Google Authenticator)
async function generateTestTotp(base32Secret, nowMs = Date.now()) {
  const alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = base32Secret.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | alpha.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  const keyBytes = new Uint8Array(out);
  const counter = Math.floor(nowMs / 1000 / 30);
  const msg = new Uint8Array(8);
  let c = counter;
  for (let i = 7; i >= 0; i--) { msg[i] = c & 0xff; c = Math.floor(c / 256); }
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const hmac = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin = ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);
  return String(bin % 1000000).padStart(6, "0");
}

function cookieFrom(res) {
  const raw = res.headers.get("set-cookie") || "";
  return raw.split(";")[0];
}

function tokenFromUrl(urlStr) {
  const u = new URL(urlStr);
  return u.searchParams.get("token");
}

// 1. Register User A & User B with DUPLICATE Vietnamese Alias (allowed!)
const regA = await req("/api/auth/register", {
  method: "POST",
  body: {
    email: "minh.anh@example.test",
    password: "StrongPass2026",
    alias: "Nguyễn Minh Anh",
    storeName: "Minh Anh Land",
    phone: "0909 111 222",
  },
});
assert.equal(regA.status, 201);
const outboxCookieA = cookieFrom(regA);
assert.match(outboxCookieA, /^bs_staging_outbox_scope=/, "Register must issue signed HttpOnly staging outbox scope cookie");
const regAData = await regA.json();
assert.equal(regAData.requiresEmailVerification, true);
const userAId = regAData.userId;

const regB = await req("/api/auth/register", {
  method: "POST",
  body: {
    email: "minh.anh.2@example.test",
    password: "StrongPass2026",
    alias: "Nguyễn Minh Anh", // Duplicate Vietnamese alias MUST be allowed
    storeName: "Minh Anh Decor",
  },
});
assert.equal(regB.status, 201, "Duplicate Vietnamese alias across distinct emails must be allowed");
const outboxCookieB = cookieFrom(regB);
assert.match(outboxCookieB, /^bs_staging_outbox_scope=/, "Register B must issue its own isolated outbox scope cookie");

// Verify PBKDF2-SHA256 hash stored (never plaintext)
const dbRowA = db.prepare("SELECT password_hash, email_verified_at FROM users WHERE id = ?").get(userAId);
assert.match(dbRowA.password_hash, /^pbkdf2_sha256\$100000\$[a-f0-9]{32}\$[a-f0-9]{64}$/);
assert.equal(dbRowA.email_verified_at, null);

// Login BEFORE email verification MUST be blocked (403)
const unverifiedLogin = await req("/api/auth/login", {
  method: "POST",
  body: { email: "minh.anh@example.test", password: "StrongPass2026" },
});
assert.equal(unverifiedLogin.status, 403);
assert.equal((await unverifiedLogin.json()).code, "EMAIL_NOT_VERIFIED");

// Inspect Email #1 (verify_email) in outbox & verify DB only stores hashed token
const outboxA = (await (await req("/api/auth/staging-outbox?email=minh.anh@example.test", { cookie: outboxCookieA })).json()).emails;
const verifyMail = outboxA.find(e => e.templateKey === "verify_email");
assert.ok(verifyMail && verifyMail.actionUrl, "Email #1 (verify_email) must be queued");
const rawVerifyToken = tokenFromUrl(verifyMail.actionUrl);
assert.match(rawVerifyToken, /^[a-f0-9]{64}$/);
const tokenRow = db.prepare("SELECT token_hash FROM auth_tokens WHERE email = ? AND purpose = 'verify_email'").get("minh.anh@example.test");
assert.notEqual(tokenRow.token_hash, rawVerifyToken, "Raw token must NEVER be stored in DB");

// Redeem verify token -> activates account & sends Email #2 (welcome)
const verRes = await req("/api/auth/verify-email", { method: "POST", body: { token: rawVerifyToken } });
assert.equal(verRes.status, 200);
// Single-use check: second redeem MUST fail
assert.equal((await req("/api/auth/verify-email", { method: "POST", body: { token: rawVerifyToken } })).status, 400);
const outboxAfterVer = (await (await req("/api/auth/staging-outbox?email=minh.anh@example.test", { cookie: outboxCookieA })).json()).emails;
assert.ok(outboxAfterVer.some(e => e.templateKey === "welcome"), "Email #2 (welcome) must be queued after verification");

// 2. Alias login MUST be rejected; Email login MUST succeed
const aliasLogin = await req("/api/auth/login", {
  method: "POST",
  body: { email: "Nguyễn Minh Anh", password: "StrongPass2026" },
});
assert.equal(aliasLogin.status, 400);
assert.equal((await aliasLogin.json()).code, "EMAIL_REQUIRED_FOR_LOGIN");

const loginA1 = await req("/api/auth/login", {
  method: "POST",
  body: { email: "minh.anh@example.test", password: "StrongPass2026" },
  ua: "Desktop-Chrome-1",
  ip: "203.0.113.10",
});
assert.equal(loginA1.status, 200);
const cookieA1 = cookieFrom(loginA1);
const loginA1Json = await loginA1.json();
assert.equal(loginA1Json.user.id, userAId);
assert.equal(loginA1Json.user.alias, "Nguyễn Minh Anh");

// Edit Vietnamese Alias without changing immutable user_id or login email
const patchProf = await req("/api/account/profile", {
  method: "PATCH",
  cookie: cookieA1,
  body: { alias: "Trần Minh Anh – BĐS", phone: "0909 888 777" },
});
assert.equal(patchProf.status, 200);
const profAfter = (await (await req("/api/account/profile", { cookie: cookieA1 })).json()).profile;
assert.equal(profAfter.id, userAId, "User ID must be immutable");
assert.equal(profAfter.email, "minh.anh@example.test");
assert.equal(profAfter.alias, "Trần Minh Anh – BĐS");

// 3. Multi-Store Membership: Owner MocVi invites User A -> Email #5 -> Accept -> Switch Store -> Block Cross-Tenant
const ownerLogin = await req("/api/auth/login", {
  method: "POST",
  body: { email: "owner.mocvi@staging.local", password: env.BESTSELL_OWNER_MOCVI_PASSWORD },
});
assert.equal(ownerLogin.status, 200);
const ownerCookie = cookieFrom(ownerLogin);

const invRes = await req("/api/account/invites", {
  method: "POST",
  cookie: ownerCookie,
  body: { email: "minh.anh@example.test", role: "sales_agent" },
});
assert.equal(invRes.status, 201);
const outboxInv = (await (await req("/api/auth/staging-outbox?email=minh.anh@example.test", { cookie: cookieA1 })).json()).emails;
const inviteMail = outboxInv.find(e => e.templateKey === "staff_invite");
assert.ok(inviteMail && inviteMail.actionUrl, "Email #5 (staff_invite) must be queued");

const acceptRes = await req("/api/auth/accept-invite", {
  method: "POST",
  body: { token: tokenFromUrl(inviteMail.actionUrl) },
});
assert.equal(acceptRes.status, 200);

// User A switches active store to mocvi-farm (authorized) & fails on aurasleep-demo (cross-tenant blocked!)
const swOk = await req("/api/auth/switch-store", { method: "POST", cookie: cookieA1, body: { storeId: "mocvi-farm" } });
assert.equal(swOk.status, 200);
assert.equal((await swOk.json()).activeStore.role, "sales_agent");

const swDeny = await req("/api/auth/switch-store", { method: "POST", cookie: cookieA1, body: { storeId: "aurasleep-demo" } });
assert.equal(swDeny.status, 403);

// 4. Unusual Login Alert (Email #6) + Session Management
const loginA2 = await req("/api/auth/login", {
  method: "POST",
  body: { email: "minh.anh@example.test", password: "StrongPass2026" },
  ua: "iPhone-Safari-18/Mobile",
  ip: "198.51.100.77",
});
assert.equal(loginA2.status, 200);
const cookieA2 = cookieFrom(loginA2);
const outboxUnusual = (await (await req("/api/auth/staging-outbox?email=minh.anh@example.test", { cookie: cookieA2 })).json()).emails;
assert.ok(outboxUnusual.some(e => e.templateKey === "unusual_login"), "Email #6 (unusual_login) must fire on new device/IP");

const sessionsBefore = (await (await req("/api/account/sessions", { cookie: cookieA2 })).json()).sessions;
assert.equal(sessionsBefore.length, 2);

// 5. Forgot Password (Anti-Enumeration) + Reset Password (Single-Use + Revokes ALL Old Sessions + Email #3 & #4)
const fpKnown = await req("/api/auth/forgot-password", { method: "POST", body: { email: "minh.anh@example.test" } });
const fpUnknown = await req("/api/auth/forgot-password", { method: "POST", body: { email: "nobody-here@example.test" } });
assert.equal(fpKnown.status, 200);
assert.equal(fpUnknown.status, 200);
assert.equal((await fpKnown.json()).message, (await fpUnknown.json()).message, "Forgot-password response must be identical to prevent account enumeration");

const outboxReset = (await (await req("/api/auth/staging-outbox?email=minh.anh@example.test", { cookie: outboxCookieA })).json()).emails;
const resetMail = outboxReset.find(e => e.templateKey === "password_reset");
assert.ok(resetMail && resetMail.actionUrl, "Email #3 (password_reset) must be queued");
const rawResetToken = tokenFromUrl(resetMail.actionUrl);

const resetRes = await req("/api/auth/reset-password", {
  method: "POST",
  body: { token: rawResetToken, newPassword: "NewSecurePass2027" },
});
assert.equal(resetRes.status, 200);
// Replay reset token MUST fail
assert.equal((await req("/api/auth/reset-password", { method: "POST", body: { token: rawResetToken, newPassword: "AnotherPass2028" } })).status, 400);

// ALL old sessions (cookieA1 & cookieA2) MUST be immediately invalidated!
assert.equal((await req("/api/auth/me", { cookie: cookieA1 })).status, 401, "Old session 1 must be revoked after password reset");
assert.equal((await req("/api/auth/me", { cookie: cookieA2 })).status, 401, "Old session 2 must be revoked after password reset");

// Email #4 (security_changed) must be queued
const outboxSec = (await (await req("/api/auth/staging-outbox?email=minh.anh@example.test", { cookie: outboxCookieA })).json()).emails;
assert.ok(outboxSec.some(e => e.templateKey === "security_changed"), "Email #4 (security_changed) must be queued");

// Old password fails; New password succeeds
assert.equal((await req("/api/auth/login", { method: "POST", body: { email: "minh.anh@example.test", password: "StrongPass2026" } })).status, 401);
const loginNew = await req("/api/auth/login", { method: "POST", body: { email: "minh.anh@example.test", password: "NewSecurePass2027" } });
assert.equal(loginNew.status, 200);
const cookieNew = cookieFrom(loginNew);

// 6. Forgot Email Anti-Enumeration
const feKnown = await req("/api/auth/forgot-email", { method: "POST", body: { phone: "0909 888 777" }, ip: "203.0.113.55" });
const feUnknown = await req("/api/auth/forgot-email", { method: "POST", body: { phone: "0999 000 999" }, ip: "203.0.113.56" });
assert.equal(feKnown.status, 200);
assert.equal(feUnknown.status, 200);
assert.equal((await feKnown.json()).message, (await feUnknown.json()).message, "Forgot-email must never leak account existence");

// 7. MFA Toggle & Audit Logs
const mfaRes = await req("/api/account/security", { method: "PATCH", cookie: cookieNew, body: { mfaEnabled: true } });
assert.equal(mfaRes.status, 200);
assert.equal((await mfaRes.json()).mfaEnabled, true);
const logs = (await (await req("/api/account/audit-logs", { cookie: cookieNew })).json()).logs;
const types = new Set(logs.map(l => l.eventType));
for (const expected of ["REGISTER", "VERIFY_EMAIL", "LOGIN_SUCCESS", "PROFILE_ALIAS_UPDATED", "STORE_SWITCHED", "CROSS_TENANT_SWITCH_DENIED", "UNUSUAL_LOGIN_ALERT", "PASSWORD_RESET_SUCCESS", "MFA_TOGGLED"]) {
  assert.ok(types.has(expected), `Audit log must record ${expected}`);
}

// 8. Login Rate Limiting (5 failed attempts -> 6th returns 429 RATE_LIMITED)
for (let i = 0; i < 5; i++) {
  const r = await req("/api/auth/login", {
    method: "POST",
    body: { email: "minh.anh@example.test", password: "WrongPassword999" },
    ip: "198.51.100.200",
  });
  assert.equal(r.status, 401);
}
const r6 = await req("/api/auth/login", {
  method: "POST",
  body: { email: "minh.anh@example.test", password: "WrongPassword999" },
  ip: "198.51.100.200",
});
assert.equal(r6.status, 429, "6th consecutive failed login must return 429 RATE_LIMITED");
assert.equal((await r6.json()).code, "RATE_LIMITED");

// Verify all 6 required transactional email templates were exercised!
const allTemplates = new Set(db.prepare("SELECT DISTINCT template_key FROM auth_email_outbox").all().map(r => r.template_key));
for (const tpl of ["verify_email", "welcome", "password_reset", "security_changed", "staff_invite", "unusual_login"]) {
  assert.ok(allTemplates.has(tpl), `All 6 transactional email templates must exist in outbox: missing ${tpl}`);
}

// ============================================================================
// 9. P0.2: REAL RFC 6238 TOTP MFA (SETUP -> VERIFY -> 2-STEP LOGIN -> RECOVERY -> DISABLE)
// ============================================================================
// Reset Section 8 brute-force lockout window so User A can exercise P0.2 flows
db.prepare("DELETE FROM auth_rate_limits").run();

const mfaSetupRes = await req("/api/account/mfa/setup", { method: "POST", cookie: cookieNew, body: {} });
assert.equal(mfaSetupRes.status, 200);
const mfaSetup = await mfaSetupRes.json();
assert.ok(mfaSetup.secret && mfaSetup.secret.length >= 24, "Base32 TOTP secret must be returned");
assert.ok(mfaSetup.otpauthUri.startsWith("otpauth://totp/BestSell:"), "otpauth:// URI must be valid");
assert.equal(mfaSetup.recoveryCodes.length, 6, "6 single-use recovery codes must be generated");

// Invalid 6-digit code MUST be rejected
const badEnable = await req("/api/account/mfa/verify-enable", { method: "POST", cookie: cookieNew, body: { code: "000000" } });
assert.equal(badEnable.status, 400);

// Real RFC 6238 TOTP code activates MFA
const liveTotp1 = await generateTestTotp(mfaSetup.secret);
const goodEnable = await req("/api/account/mfa/verify-enable", { method: "POST", cookie: cookieNew, body: { code: liveTotp1 } });
assert.equal(goodEnable.status, 200);
assert.equal((await goodEnable.json()).mfaEnabled, true);

// Red-Team Bypass Prevention: PATCH /api/account/security cannot silently disable active TOTP MFA,
// and POST /api/account/mfa/setup cannot overwrite an already-active TOTP secret!
const bypassDisable = await req("/api/account/security", { method: "PATCH", cookie: cookieNew, body: { mfaEnabled: false } });
assert.equal(bypassDisable.status, 403, "PATCH /api/account/security MUST NOT bypass TOTP disable verification");
const overwriteSetup = await req("/api/account/mfa/setup", { method: "POST", cookie: cookieNew, body: {} });
assert.equal(overwriteSetup.status, 409, "POST /api/account/mfa/setup MUST NOT overwrite active TOTP secret");

// 2-Step Login Challenge: password alone returns mfaRequired=true & NO session cookie
const step1Login = await req("/api/auth/login", {
  method: "POST",
  body: { email: "minh.anh@example.test", password: "NewSecurePass2027" },
  ip: "203.0.113.81",
});
assert.equal(step1Login.status, 200);
assert.equal(step1Login.headers.get("set-cookie"), null, "Step 1 MFA login MUST NOT issue session cookie");
const step1Data = await step1Login.json();
assert.equal(step1Data.mfaRequired, true);
assert.match(step1Data.challengeToken, /^[a-f0-9]{64}$/);

// Wrong MFA code rejected (401)
const mfaBad = await req("/api/auth/mfa-verify", {
  method: "POST",
  body: { challengeToken: step1Data.challengeToken, code: "999999" },
  ip: "203.0.113.81",
});
assert.equal(mfaBad.status, 401);

// Valid TOTP code completes login & issues HttpOnly session cookie
const liveTotp2 = await generateTestTotp(mfaSetup.secret);
const mfaGood = await req("/api/auth/mfa-verify", {
  method: "POST",
  body: { challengeToken: step1Data.challengeToken, code: liveTotp2 },
  ip: "203.0.113.81",
});
assert.equal(mfaGood.status, 200);
const cookieMfa = cookieFrom(mfaGood);
assert.ok(cookieMfa.startsWith("bs_staging_sid="));

// Replaying same challenge token MUST fail
assert.equal(
  (await req("/api/auth/mfa-verify", { method: "POST", body: { challengeToken: step1Data.challengeToken, code: liveTotp2 }, ip: "203.0.113.81" })).status,
  400
);

// 2nd Login using ONE-TIME Recovery Code succeeds, and reusing that same recovery code fails!
const step1Rec = await (await req("/api/auth/login", {
  method: "POST",
  body: { email: "minh.anh@example.test", password: "NewSecurePass2027" },
  ip: "203.0.113.82",
})).json();
const recCode0 = mfaSetup.recoveryCodes[0];
const mfaRecOk = await req("/api/auth/mfa-verify", {
  method: "POST",
  body: { challengeToken: step1Rec.challengeToken, code: recCode0 },
  ip: "203.0.113.82",
});
assert.equal(mfaRecOk.status, 200);
assert.equal((await mfaRecOk.json()).usedRecoveryCode, true);

const step1RecReplay = await (await req("/api/auth/login", {
  method: "POST",
  body: { email: "minh.anh@example.test", password: "NewSecurePass2027" },
  ip: "203.0.113.83",
})).json();
const mfaRecReplay = await req("/api/auth/mfa-verify", {
  method: "POST",
  body: { challengeToken: step1RecReplay.challengeToken, code: recCode0 },
  ip: "203.0.113.83",
});
assert.equal(mfaRecReplay.status, 401, "Used single-use recovery code MUST NOT work twice");

// Disable MFA requires BOTH current password AND valid TOTP / recovery code
assert.equal(
  (await req("/api/account/mfa/disable", { method: "POST", cookie: cookieMfa, body: { currentPassword: "WrongPassword", code: liveTotp2 } })).status,
  401
);
assert.equal(
  (await req("/api/account/mfa/disable", { method: "POST", cookie: cookieMfa, body: { currentPassword: "NewSecurePass2027", code: "000000" } })).status,
  400
);
const mfaDisableOk = await req("/api/account/mfa/disable", {
  method: "POST",
  cookie: cookieMfa,
  body: { currentPassword: "NewSecurePass2027", code: mfaSetup.recoveryCodes[1] },
});
assert.equal(mfaDisableOk.status, 200);
assert.equal((await mfaDisableOk.json()).mfaEnabled, false);

// ============================================================================
// 10. P0.2: SECURE 2-STEP EMAIL CHANGE + OLD-EMAIL ALERT + FULL SESSION REVOCATION
// ============================================================================
// Wrong password rejected (401); duplicate existing email rejected (409)
assert.equal(
  (await req("/api/account/request-email-change", { method: "POST", cookie: cookieMfa, body: { newEmail: "minh.anh.new@example.test", currentPassword: "WrongPassword" } })).status,
  401
);
assert.equal(
  (await req("/api/account/request-email-change", { method: "POST", cookie: cookieMfa, body: { newEmail: "minh.anh.2@example.test", currentPassword: "NewSecurePass2027" } })).status,
  409
);

const chgReq = await req("/api/account/request-email-change", {
  method: "POST",
  cookie: cookieMfa,
  body: { newEmail: "minh.anh.new@example.test", currentPassword: "NewSecurePass2027" },
});
assert.equal(chgReq.status, 200);
const chgOutboxCookie = cookieFrom(chgReq);

// Verify email queued to NEW email AND security alert queued to OLD email
const outboxNewEmail = (await (await req("/api/auth/staging-outbox?email=minh.anh.new@example.test", { cookie: chgOutboxCookie })).json()).emails;
const emailChgLinkMail = outboxNewEmail.find(e => e.templateKey === "verify_email" && e.actionUrl && e.actionUrl.includes("/confirm-email-change"));
assert.ok(emailChgLinkMail, "Confirmation link must be sent to NEW email");
const outboxOldAlert = (await (await req("/api/auth/staging-outbox?email=minh.anh@example.test", { cookie: chgOutboxCookie })).json()).emails;
assert.ok(outboxOldAlert.some(e => e.templateKey === "security_changed" && e.textBody.includes("minh.anh.new@example.test")), "Security alert must be sent to OLD email");

const chgToken = tokenFromUrl(emailChgLinkMail.actionUrl);
const chgConfirm = await req("/api/auth/confirm-email-change", { method: "POST", body: { token: chgToken } });
assert.equal(chgConfirm.status, 200);
// Replay MUST fail
assert.equal((await req("/api/auth/confirm-email-change", { method: "POST", body: { token: chgToken } })).status, 400);

// ALL previous sessions MUST be immediately revoked upon Login ID change!
assert.equal((await req("/api/auth/me", { cookie: cookieMfa })).status, 401, "Existing session MUST be revoked after email change");
// Old email login fails; New email login succeeds with SAME immutable user_id!
assert.equal((await req("/api/auth/login", { method: "POST", body: { email: "minh.anh@example.test", password: "NewSecurePass2027" }, ip: "203.0.113.91" })).status, 401);
const loginRenamed = await req("/api/auth/login", { method: "POST", body: { email: "minh.anh.new@example.test", password: "NewSecurePass2027" }, ip: "203.0.113.92" });
assert.equal(loginRenamed.status, 200);
assert.equal((await loginRenamed.json()).user.id, userAId, "Immutable User ID must survive email change");

// ============================================================================
// 11. INDEPENDENT RED-TEAM SECURITY AUDIT CHECKS
// ============================================================================
// 11a. Staging outbox MUST be completely blocked when ALLOW_STAGING_EMAIL_OUTBOX="0" (production mode)
const outboxBlocked = await req("/api/auth/staging-outbox", { envOverride: { ALLOW_STAGING_EMAIL_OUTBOX: "0" } });
assert.equal(outboxBlocked.status, 403);
assert.equal((await outboxBlocked.json()).code, "OUTBOX_DISABLED");

// 11b. Cross-site CSRF protection on /api/auth/logout and /api/account/request-email-change
const csrfLogout = await req("/api/auth/logout", {
  method: "POST",
  cookie: cookieFrom(loginRenamed),
  extraHeaders: { Origin: "https://evil.attacker.test", "Sec-Fetch-Site": "cross-site" },
});
assert.equal(csrfLogout.status, 403, "Cross-site logout CSRF must be rejected");

const csrfEmailChg = await req("/api/account/request-email-change", {
  method: "POST",
  cookie: cookieFrom(loginRenamed),
  body: { newEmail: "hijack@evil.test", currentPassword: "NewSecurePass2027" },
  extraHeaders: { Origin: "https://evil.attacker.test", "Sec-Fetch-Site": "cross-site" },
});
assert.equal(csrfEmailChg.status, 403, "Cross-site email-change CSRF must be rejected");

// 11c. Stolen staff invite token redeemed while logged in as unrelated user NEVER escalates attacker's account
const invVictimRes = await req("/api/account/invites", {
  method: "POST",
  cookie: ownerCookie,
  body: { email: "victim.staff@example.test", role: "store_manager" },
});
assert.equal(invVictimRes.status, 201);
const victimInvOutboxCookie = cookieFrom(invVictimRes);
const victimMail = (await (await req("/api/auth/staging-outbox?email=victim.staff@example.test", { cookie: victimInvOutboxCookie })).json()).emails.find(e => e.templateKey === "staff_invite");
const victimTok = tokenFromUrl(victimMail.actionUrl);

// Verify & log in as User B (attacker)
// 11a-bis. Red-team server-side isolation on /api/auth/staging-outbox:
// Unauthenticated requests MUST NEVER see any email or verification token!
const unauthOutboxList = await req("/api/auth/staging-outbox");
assert.equal(unauthOutboxList.status, 401, "Unauthenticated outbox list must return 401");
assert.equal((await unauthOutboxList.json()).code, "OUTBOX_AUTH_REQUIRED");

const unauthOutboxFilter = await req("/api/auth/staging-outbox?email=minh.anh@example.test");
assert.equal(unauthOutboxFilter.status, 401, "Unauthenticated outbox email query must return 401");

const forgedScope = await req("/api/auth/staging-outbox?email=minh.anh@example.test", {
  cookie: "bs_staging_outbox_scope=eyJlbWFpbHMiOlsibWluaC5hbmg@example.testIl0sImV4cCI6OTk5OTk5OTk5OX0.0000000000000000000000000000000000000000000000000000000000000000",
});
assert.equal(forgedScope.status, 401, "Forged outbox scope cookie must be rejected with 401");

// Cross-account read MUST be blocked with 403!
const crossAccountOutbox = await req("/api/auth/staging-outbox?email=minh.anh@example.test", { cookie: outboxCookieB });
assert.equal(crossAccountOutbox.status, 403, "User B must NEVER read User A staging outbox emails");
assert.equal((await crossAccountOutbox.json()).code, "OUTBOX_FORBIDDEN");

// Unfiltered read with User B scope cookie MUST contain ONLY User B emails!
const ownUnfilteredB = (await (await req("/api/auth/staging-outbox", { cookie: outboxCookieB })).json()).emails;
assert.ok(ownUnfilteredB.length >= 1 && ownUnfilteredB.every(e => e.toEmail === "minh.anh.2@example.test"), "Scoped outbox must only return caller's own emails");

const outboxB = (await (await req("/api/auth/staging-outbox?email=minh.anh.2@example.test", { cookie: outboxCookieB })).json()).emails;
await req("/api/auth/verify-email", { method: "POST", body: { token: tokenFromUrl(outboxB.find(e => e.templateKey === "verify_email").actionUrl) } });
const attackerLogin = await req("/api/auth/login", { method: "POST", body: { email: "minh.anh.2@example.test", password: "StrongPass2026" }, ip: "203.0.113.99" });
const attackerCookie = cookieFrom(attackerLogin);

// Even if attacker posts victim's invite token with attacker's cookie, membership binds ONLY to victim.staff@example.test!
const hijackAttempt = await req("/api/auth/accept-invite", {
  method: "POST",
  cookie: attackerCookie,
  body: { token: victimTok, password: "VictimNewPass2026", alias: "Victim Staff" },
});
assert.equal(hijackAttempt.status, 200);
assert.equal((await hijackAttempt.json()).email, "victim.staff@example.test");
const attackerSwitch = await req("/api/auth/switch-store", { method: "POST", cookie: attackerCookie, body: { storeId: "mocvi-farm" } });
assert.equal(attackerSwitch.status, 403, "Attacker redeeming another email's invite MUST NEVER gain membership to mocvi-farm");

// ============================================================================
// 12. PLATFORM ADMIN CONSOLE RBAC, LIVE GOVERNANCE & PRODUCTION OUTBOX REDACTION
// ============================================================================
// Unauthenticated -> 401; Regular tenant_owner -> 403 FORBIDDEN_PLATFORM_ADMIN
assert.equal((await req("/api/platform/overview")).status, 401);
const ownerDenied = await req("/api/platform/overview", { cookie: ownerCookie });
assert.equal(ownerDenied.status, 403);
assert.equal((await ownerDenied.json()).code, "FORBIDDEN_PLATFORM_ADMIN");

// Platform Admin login succeeds
const platLogin = await req("/api/auth/login", {
  method: "POST",
  body: { email: "admin@bestsell.local", password: env.BESTSELL_PLATFORM_ADMIN_PASSWORD },
  ip: "203.0.113.250",
});
assert.equal(platLogin.status, 200);
const platCookie = cookieFrom(platLogin);
assert.equal((await platLogin.json()).user.role, "platform_admin");

// Overview, Users (zero secret leakage), Tenants, Audit Logs
const platOv = await (await req("/api/platform/overview", { cookie: platCookie })).json();
assert.ok(platOv.overview.totalUsers >= 4 && platOv.overview.totalStores >= 2);

const platUsers = await (await req("/api/platform/users", { cookie: platCookie })).json();
assert.ok(platUsers.count >= 4);
const rawUsersStr = JSON.stringify(platUsers.users);
assert.ok(!rawUsersStr.includes("pbkdf2_sha256") && !rawUsersStr.includes("mfa_secret"), "Platform users endpoint must NEVER expose password hashes or MFA secrets");

const platTenants = await (await req("/api/platform/tenants", { cookie: platCookie })).json();
assert.ok(platTenants.tenants.some(t => t.storeId === "mocvi-farm"));

const platAudit = await (await req("/api/platform/audit-logs?event=PLATFORM_ACCESS_DENIED", { cookie: platCookie })).json();
assert.ok(platAudit.logs.length >= 1, "Unauthorized tenant_owner platform access attempt must be audited");

// Production mode email outbox redaction check
const prodEmails = await (await req("/api/platform/email-outbox", { cookie: platCookie, envOverride: { ALLOW_STAGING_EMAIL_OUTBOX: "0" } })).json();
assert.equal(prodEmails.stagingOutboxEnabled, false);
assert.ok(prodEmails.emails.every(m => m.actionUrl === null), "In production mode, Platform Admin outbox must redact all actionUrl tokens");

// Self-suspend blocked (400)
const selfSuspend = await req("/api/platform/users/usr-platform-admin/status", {
  method: "PATCH",
  cookie: platCookie,
  body: { status: "suspended" },
});
assert.equal(selfSuspend.status, 400);

// Suspend User A -> revokes active session immediately & blocks login -> Reactivate restores login
const renamedCookie = cookieFrom(loginRenamed);
const suspRes = await req(`/api/platform/users/${userAId}/status`, {
  method: "PATCH",
  cookie: platCookie,
  body: { status: "suspended" },
});
assert.equal(suspRes.status, 200);
assert.equal((await req("/api/auth/me", { cookie: renamedCookie })).status, 401, "Suspended user session must be revoked immediately");
const blockedLogin = await req("/api/auth/login", {
  method: "POST",
  body: { email: "minh.anh.new@example.test", password: "NewSecurePass2027" },
  ip: "203.0.113.251",
});
assert.equal(blockedLogin.status, 403);
assert.equal((await blockedLogin.json()).code, "ACCOUNT_SUSPENDED");

// Reactivate User A -> login succeeds -> force revoke sessions works
assert.equal((await req(`/api/platform/users/${userAId}/status`, { method: "PATCH", cookie: platCookie, body: { status: "active" } })).status, 200);
const restoredLogin = await req("/api/auth/login", {
  method: "POST",
  body: { email: "minh.anh.new@example.test", password: "NewSecurePass2027" },
  ip: "203.0.113.252",
});
assert.equal(restoredLogin.status, 200);
const restoredCookie = cookieFrom(restoredLogin);
assert.equal((await req(`/api/platform/users/${userAId}/revoke-sessions`, { method: "POST", cookie: platCookie, body: {} })).status, 200);
assert.equal((await req("/api/auth/me", { cookie: restoredCookie })).status, 401, "Force-revoked session must be immediately invalidated");

// ============================================================================
// 13. LIVE STORE STAFF MANAGEMENT (/api/account/store-members) & RBAC REVOCATION
// ============================================================================
// Re-login User A and switch active store to mocvi-farm
const loginAStaff = await req("/api/auth/login", {
  method: "POST",
  body: { email: "minh.anh.new@example.test", password: "NewSecurePass2027" },
  ip: "203.0.113.253",
});
const cookieAStaff = cookieFrom(loginAStaff);
assert.equal((await req("/api/auth/switch-store", { method: "POST", cookie: cookieAStaff, body: { storeId: "mocvi-farm" } })).status, 200);

// Sales agent CANNOT edit other store members (403)
assert.equal(
  (await req("/api/account/store-members/usr-mocvi-owner", { method: "PATCH", cookie: cookieAStaff, body: { role: "content_editor" } })).status,
  403
);

// Owner lists store members of mocvi-farm
const membersRes = await req("/api/account/store-members", { cookie: ownerCookie });
assert.equal(membersRes.status, 200);
const membersData = await membersRes.json();
assert.equal(membersData.canManage, true);
assert.ok(membersData.members.some(m => m.userId === userAId), "Owner must see User A in mocvi-farm members");

// Self-modification blocked (400)
assert.equal(
  (await req("/api/account/store-members/usr-mocvi-owner", { method: "PATCH", cookie: ownerCookie, body: { role: "sales_agent" } })).status,
  400
);

// Owner updates User A role to content_editor -> live session immediately updates
const patchRole = await req(`/api/account/store-members/${userAId}`, {
  method: "PATCH",
  cookie: ownerCookie,
  body: { role: "content_editor" },
});
assert.equal(patchRole.status, 200);
const meAfterRole = await (await req("/api/auth/me", { cookie: cookieAStaff })).json();
assert.equal(meAfterRole.user.role, "content_editor", "Active session role must update immediately upon role change");

// Owner removes User A from mocvi-farm -> mocvi-farm session immediately revoked (401)
const delMember = await req(`/api/account/store-members/${userAId}`, { method: "DELETE", cookie: ownerCookie });
assert.equal(delMember.status, 200);
assert.equal((await req("/api/auth/me", { cookie: cookieAStaff })).status, 401, "Removed staff member's store session must be immediately revoked");

// ============================================================================
// 14. PREMIUM VERTICAL ENTITLEMENTS (1-SITE BASIC RESTRICTED VS PRO/AGENCY UNLOCK)
// ============================================================================
// User B (self-registered new tenant) defaults strictly to basic_1site (max 1 project, max 6 pricing rows, advanced features locked)
const entBRes = await req("/api/account/entitlements", { cookie: attackerCookie });
assert.equal(entBRes.status, 200);
const entB = await entBRes.json();
assert.equal(entB.entitlements.planTier, "basic_1site");
assert.equal(entB.entitlements.maxPremiumProjects, 1);
assert.equal(entB.entitlements.features.customDomain, false);

// 1st RE Project succeeds (201)
const p1Res = await req("/api/re-projects", {
  method: "POST",
  cookie: attackerCookie,
  body: { project: { slug: "du-an-co-ban-1", projectName: "Dự án Cơ bản 1", pricing: [{ id: "u1" }, { id: "u2" }] } },
});
assert.equal(p1Res.status, 201);
const p1 = await p1Res.json();

// 2nd RE Project MUST be blocked (403 PLAN_LIMIT_REACHED)
const p2Blocked = await req("/api/re-projects", {
  method: "POST",
  cookie: attackerCookie,
  body: { project: { slug: "du-an-co-ban-2", projectName: "Dự án Cơ bản 2" } },
});
assert.equal(p2Blocked.status, 403);
assert.equal((await p2Blocked.json()).code, "PLAN_LIMIT_REACHED");

// > 6 pricing rows blocked (403)
const tooManyRows = await req(`/api/re-projects/${p1.projectId}/draft`, {
  method: "PUT",
  cookie: attackerCookie,
  body: { project: { slug: "du-an-co-ban-1", projectName: "Dự án Cơ bản 1", pricing: [1, 2, 3, 4, 5, 6, 7].map(i => ({ id: "u" + i })) } },
});
assert.equal(tooManyRows.status, 403);
assert.equal((await tooManyRows.json()).feature, "max_pricing_rows");

// EN locale blocked (403), Ads Pixel blocked (403), Custom Domain blocked (403), Round-Robin blocked (403)
assert.equal((await req(`/api/re-projects/${p1.projectId}/draft`, { method: "PUT", cookie: attackerCookie, body: { project: { slug: "du-an-co-ban-1", projectName: "P1", locale: "en" } } })).status, 403);
assert.equal((await req(`/api/re-projects/${p1.projectId}/draft`, { method: "PUT", cookie: attackerCookie, body: { project: { slug: "du-an-co-ban-1", projectName: "P1", tracking: { fbPixelId: "123456789012" } } } })).status, 403);
assert.equal((await req(`/api/re-projects/${p1.projectId}/domains`, { method: "POST", cookie: attackerCookie, body: { domain: "my-basic-project.vn" } })).status, 403);
assert.equal((await req("/api/deals/routing", { method: "PATCH", cookie: attackerCookie, body: { mode: "round_robin", slaMinutes: 15 } })).status, 403);

// Tenant Owner CANNOT self-upgrade via Platform Admin API (403)
assert.equal(
  (await req(`/api/platform/tenants/${entB.storeId}/entitlements`, { method: "PATCH", cookie: attackerCookie, body: { planTier: "pro_agency", applyPreset: true } })).status,
  403
);

// Platform Admin upgrades tenant to pro_agency -> 2nd project, Custom Domain, EN locale, and Round-Robin ALL unlock!
const upgradeRes = await req(`/api/platform/tenants/${entB.storeId}/entitlements`, {
  method: "PATCH",
  cookie: platCookie,
  body: { planTier: "pro_agency", applyPreset: true },
});
assert.equal(upgradeRes.status, 200);
assert.equal((await upgradeRes.json()).entitlements.maxPremiumProjects, 5);

assert.equal((await req("/api/re-projects", { method: "POST", cookie: attackerCookie, body: { project: { slug: "du-an-co-ban-2", projectName: "Dự án Pro 2" } } })).status, 201);
assert.equal((await req(`/api/re-projects/${p1.projectId}/domains`, { method: "POST", cookie: attackerCookie, body: { domain: "my-pro-project.vn" } })).status, 201);
assert.equal((await req(`/api/re-projects/${p1.projectId}/draft`, { method: "PUT", cookie: attackerCookie, body: { project: { slug: "du-an-co-ban-1", projectName: "P1 EN", locale: "en" } } })).status, 200);
assert.equal((await req("/api/deals/routing", { method: "PATCH", cookie: attackerCookie, body: { mode: "round_robin", slaMinutes: 15 } })).status, 200);

// =========================================================================
// 16. GROWTH PACK: 6 PHOTO PACKS + PURE-JS QR ENCODER + ?ref= SALE ATTRIBUTION + PREFLIGHT & SEO SPLIT
// =========================================================================

// 16A. Verify all 6 Photo Packs & every image asset path exists on disk
{
  const storeSandbox = { window: {}, localStorage: { getItem: () => null, setItem: () => {} } };
  vm.runInNewContext(readFileSync(join(ROOT, "saas-ui/js/re-master-store.js"), "utf8"), storeSandbox);
  const RMS = storeSandbox.window.ReMasterStore;
  assert.ok(Array.isArray(RMS.PHOTO_PACKS) && RMS.PHOTO_PACKS.length === 6, "Must have 6 curated Photo Packs");
  for (const pack of RMS.PHOTO_PACKS) {
    const allUrls = [
      pack.hero,
      pack.location,
      pack.ogImage,
      ...(pack.layouts || []),
      ...(pack.gallery || []).map(g => g.url),
      ...(pack.news || []),
      ...(pack.legal || []),
    ].filter(Boolean);
    assert.ok(allUrls.length >= 10, `Pack ${pack.key} should contain >=10 cohesive slot assets`);
    for (const rel of allUrls) {
      assert.ok(existsSync(join(ROOT, "saas-ui", rel)), `Missing pack image asset on disk: saas-ui/${rel}`);
    }
  }
  const sampleProj = RMS.buildDraftPreset({ presetKey: "condo", projectName: "Test Pack Proj" });
  const applied = RMS.applyPhotoPack(sampleProj, "resort-ocean", { applyTheme: true });
  assert.equal(applied.key, "resort-ocean");
  assert.equal(sampleProj.hero.coverImage, applied.hero);
  assert.equal(sampleProj.themeKey, "ocean-teal");
}

// 16B. Verify Pure-JS ISO/IEC 18004 QR Code Generator (short & long ?ref= URLs)
{
  const qrSandbox = { globalThis: {}, TextEncoder };
  qrSandbox.globalThis = qrSandbox;
  vm.runInNewContext(readFileSync(join(ROOT, "saas-ui/js/poster-qr-kit.js"), "utf8"), qrSandbox);
  const { generateQrMatrix } = qrSandbox.BestSellQrEncoder;
  for (const sampleUrl of [
    "https://bestsell.vn",
    "http://127.0.0.1:8103/the-solaris-tower?ref=sale.realty",
    "https://solaris.bestsell.vn/the-solaris-tower?ref=tran-gia-bao&utm_source=zalo&utm_campaign=mo-ban-dot-1",
  ]) {
    const qr = generateQrMatrix(sampleUrl);
    assert.ok(qr.version >= 1 && qr.version <= 10, `Valid QR version for ${sampleUrl}`);
    assert.equal(qr.size, qr.version * 4 + 17);
    assert.equal(qr.matrix.length, qr.size);
    // Verify all 3 finder pattern centers (3,3), (3, size-4), (size-4, 3) are dark
    assert.equal(qr.matrix[3][3], 1);
    assert.equal(qr.matrix[3][qr.size - 4], 1);
    assert.equal(qr.matrix[qr.size - 4][3], 1);
    // Verify timing line alternates at row 6
    assert.equal(qr.matrix[6][8], 1);
    assert.equal(qr.matrix[6][9], 0);
  }
}

// 16C. Per-Sale Referral Links (?ref=) lookup + direct CRM Deal assignment
// Publish p1 first on upgraded pro_agency tenant entB.storeId
const pubP1Res = await req(`/api/re-projects/${p1.projectId}/publish`, { method: "POST", cookie: attackerCookie });
assert.equal(pubP1Res.status, 200);
const teamForEntB = await (await req("/api/re-team", { cookie: attackerCookie })).json();
assert.ok(teamForEntB.members.length >= 1 && teamForEntB.members[0].refCode, "Team members expose canonical refCode");
const refOwner = teamForEntB.members[0];

const publicRefRes = await req(`/api/public/re-projects/${entB.storeId}/${p1.projectId}?ref=${encodeURIComponent(refOwner.refCode)}`);
assert.equal(publicRefRes.status, 200);
const publicRefData = await publicRefRes.json();
assert.equal(publicRefData.referralAgent?.id, refOwner.id);
assert.equal(publicRefData.referralAgent?.refCode, refOwner.refCode);
assert.equal(publicRefData.referralAgent?.email, undefined, "Public referral response must NEVER leak private email");

const refLeadRes = await req(`/api/public/re-projects/${entB.storeId}/${p1.projectId}/leads`, {
  method: "POST",
  body: {
    name: "Khách từ QR Sale",
    phone: "0909888777",
    interest: "Căn hộ 2PN",
    source: "Poster QR",
    ref: refOwner.refCode,
  },
});
assert.equal(refLeadRes.status, 201);
const refLeadData = await refLeadRes.json();
assert.equal(refLeadData.assignedUserId, refOwner.id, "Lead with ?ref= must be assigned directly to that exact Sale");
const assignedDealRow = db.prepare("SELECT assigned_user_id FROM deals WHERE id = ?").get(refLeadData.id);
assert.equal(assignedDealRow?.assigned_user_id, refOwner.id);
const leadSourceRow = db.prepare("SELECT source FROM re_leads WHERE id = ?").get(refLeadData.id);
assert.ok(String(leadSourceRow?.source || "").includes(`ref=${refOwner.refCode}`));

// 16D. Pre-Flight Go-Live Security & SEO Check + ALLOW_PUBLIC_SEO_INDEX header split
assert.equal((await req("/api/platform/preflight", { cookie: attackerCookie })).status, 403);
const preflightRes = await req("/api/platform/preflight", { cookie: platCookie });
assert.equal(preflightRes.status, 200);
const preflightData = await preflightRes.json();
assert.equal(preflightData.ok, true);
assert.equal(preflightData.checks.length, 8);
assert.equal(preflightData.checks.find(c => c.id === "db_migrations")?.status, "pass");
assert.equal(preflightData.checks.find(c => c.id === "csp_header_policy")?.status, "warn", "CSP preflight check must warn when CSP_MODE is off");
// Case 1: Admin chưa bật MFA -> warn
assert.equal(preflightData.checks.find(c => c.id === "admin_totp_mfa")?.status, "warn", "Admin MFA check must warn before platform_admin enables TOTP");

// Case 2: Admin bật MFA và có mfa_secret -> pass (không lộ secret trong phản hồi)
db.prepare("UPDATE users SET mfa_enabled = 1, mfa_secret = 'JBSWY3DPEHPK3PXP' WHERE platform_role = 'platform_admin' AND status = 'active'").run();
const preflightAfterMfa = await (await req("/api/platform/preflight", { cookie: platCookie })).json();
assert.equal(preflightAfterMfa.checks.find(c => c.id === "admin_totp_mfa")?.status, "pass", "Admin MFA preflight check must pass when mfa_enabled=1 and mfa_secret IS NOT NULL");
assert.ok(!JSON.stringify(preflightAfterMfa).includes("JBSWY3DPEHPK3PXP"), "Preflight must NEVER expose mfa_secret");

// Case 3: Admin bật MFA nhưng không có mfa_secret -> không được pass (phải là warn)
db.prepare("UPDATE users SET mfa_enabled = 1, mfa_secret = NULL WHERE platform_role = 'platform_admin' AND status = 'active'").run();
const preflightNoSecret = await (await req("/api/platform/preflight", { cookie: platCookie })).json();
assert.notEqual(preflightNoSecret.checks.find(c => c.id === "admin_totp_mfa")?.status, "pass", "Admin with mfa_enabled=1 but NULL mfa_secret must NOT pass");
assert.equal(preflightNoSecret.checks.find(c => c.id === "admin_totp_mfa")?.status, "warn");
db.prepare("UPDATE users SET mfa_enabled = 0, mfa_secret = NULL WHERE platform_role = 'platform_admin'").run();

// Case 4: Truy vấn SQL MFA bị lỗi -> phải báo fail với mã lỗi kỹ thuật, không nuốt lỗi, không lộ thông tin nhạy cảm
const failingMfaDb = {
  prepare(sql) {
    if (sql.includes("platform_role = 'platform_admin'") && sql.includes("mfa_enabled")) {
      return {
        bind() {
          return {
            first: async () => {
              throw new Error("SQLITE_ERROR: simulated failure mfa_secret=LEAK_GUARD_SECRET");
            },
          };
        },
      };
    }
    return env.DB.prepare(sql);
  },
};
const preflightSqlFail = await (await req("/api/platform/preflight", { cookie: platCookie, envOverride: { DB: failingMfaDb } })).json();
const mfaFailCheck = preflightSqlFail.checks.find(c => c.id === "admin_totp_mfa");
assert.equal(mfaFailCheck?.status, "fail", "SQL failure in admin MFA preflight must report fail, never warn/pass");
assert.equal(mfaFailCheck?.errorCode, "PREFLIGHT_ADMIN_MFA_QUERY_FAILED");
assert.equal(preflightSqlFail.summary.readyForGoLive, false);
assert.ok(preflightSqlFail.summary.fail >= 1);
const failPayloadStr = JSON.stringify(preflightSqlFail);
assert.ok(!failPayloadStr.includes("LEAK_GUARD_SECRET") && !failPayloadStr.includes("SQLITE_ERROR"), "Preflight error response must not leak raw SQL error or secrets");

// Verify ALLOW_PUBLIC_SEO_INDEX="1" strips X-Robots-Tag ONLY on public pages, NOT on /api/*
const seoEnv = {
  ...env,
  ALLOW_PUBLIC_SEO_INDEX: "1",
  ASSETS: {
    async fetch() {
      return new Response("<!doctype html><html><head></head><body><h1>Project</h1></body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    },
  },
};
const pubHtmlStaging = await worker.fetch(new Request("https://staging.bestsell.vn/du-an-co-ban-1"), { ...seoEnv, ALLOW_PUBLIC_SEO_INDEX: "0" });
assert.equal(pubHtmlStaging.headers.get("X-Robots-Tag"), "noindex, nofollow");
const pubHtmlProd = await worker.fetch(new Request("https://bestsell.vn/du-an-co-ban-1"), seoEnv);
assert.equal(pubHtmlProd.status, 200);
assert.equal(pubHtmlProd.headers.get("X-Robots-Tag"), null, "Public page must allow Google indexing when ALLOW_PUBLIC_SEO_INDEX=1");
const apiRespProd = await worker.fetch(new Request("https://bestsell.vn/api/auth/me"), seoEnv);
assert.equal(apiRespProd.headers.get("X-Robots-Tag"), "noindex, nofollow", "API endpoints must ALWAYS keep noindex, nofollow");

// 17. AUDIT V1 REMEDIATION: P1-1 SESSION TOKEN SHA-256 HASHING + ORPHAN CLEANUP
{
  const rawPlatToken = platCookie.split("=")[1];
  const expectedHash = createHash("sha256").update(rawPlatToken).digest("hex");
  assert.notEqual(rawPlatToken, expectedHash);

  // DB MUST store SHA-256 hash, NEVER raw cookie token!
  const rawHit = db.prepare("SELECT token FROM staging_sessions WHERE token = ?").get(rawPlatToken);
  assert.equal(rawHit, undefined, "P1-1: staging_sessions MUST NEVER store raw session tokens");
  const hashHit = db.prepare("SELECT token FROM staging_sessions WHERE token = ?").get(expectedHash);
  assert.ok(hashHit, "P1-1: staging_sessions must store SHA-256 hash of session token");
  const metaHashHit = db.prepare("SELECT token FROM auth_session_meta WHERE token = ?").get(expectedHash);
  assert.ok(metaHashHit, "P1-1: auth_session_meta must store SHA-256 hash of session token");

  // Replaying stolen DB hash directly in Cookie MUST be rejected with 401!
  const replayRes = await req("/api/auth/me", { cookie: `bs_staging_sid=${expectedHash}` });
  assert.equal(replayRes.status, 401, "P1-1: Stolen DB token hash MUST NOT authenticate when sent as cookie");

  // Missing auth_session_meta row must NEVER leak prefix of token in /api/account/sessions
  db.prepare("DELETE FROM auth_session_meta WHERE token = ?").run(expectedHash);
  const sessListRes = await (await req("/api/account/sessions", { cookie: platCookie })).json();
  assert.equal(sessListRes.ok, true);
  assert.ok(sessListRes.sessions.some(s => s.sessionId === "legacy-session"), "P1-1: Missing meta must return safe fallback");
  assert.ok(!JSON.stringify(sessListRes).includes(rawPlatToken.slice(0, 8)) && !JSON.stringify(sessListRes).includes(expectedHash.slice(0, 8)),
    "P1-1: /api/account/sessions must NEVER expose raw or hashed token prefix");

  // Expired session cleanup MUST remove BOTH staging_sessions and auth_session_meta rows (zero orphans)
  const freshLogin = await req("/api/auth/login", { method: "POST", body: { email: "owner.mocvi@staging.local", password: env.BESTSELL_OWNER_MOCVI_PASSWORD } });
  const freshCookie = freshLogin.headers.get("Set-Cookie").split(";")[0];
  const freshHash = createHash("sha256").update(freshCookie.split("=")[1]).digest("hex");
  assert.ok(db.prepare("SELECT 1 FROM auth_session_meta WHERE token = ?").get(freshHash));
  db.prepare("UPDATE staging_sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE token = ?").run(freshHash);
  assert.equal((await req("/api/auth/me", { cookie: freshCookie })).status, 401);
  assert.equal(db.prepare("SELECT 1 FROM staging_sessions WHERE token = ?").get(freshHash), undefined);
  assert.equal(db.prepare("SELECT 1 FROM auth_session_meta WHERE token = ?").get(freshHash), undefined, "P1-1: Expired session cleanup must delete auth_session_meta too");
}

// 18. AUDIT V1 REMEDIATION: P2-4 ORDER-01 (CSPRNG ORDER CODES, >9999 OVERFLOW & 10-WAY CONCURRENCY)
{
  const ymd = (() => { const d = new Date(); return `${d.getUTCFullYear()}${String(d.getUTCMonth()+1).padStart(2,"0")}${String(d.getUTCDate()).padStart(2,"0")}`; })();
  const prefix = `MV-${ymd}-`;
  for (const num of ["9999", "10000", "10001", "10002", "10003"]) {
    db.prepare(
      "INSERT INTO staging_orders (order_code, store_id, store_name, status, payment_method, subtotal_vnd, shipping_fee_vnd, total_vnd, total_qty, fulfillment_method, pickup_point_id, pickup_point_label, delivery_address, items_json, customer_name, customer_phone, customer_note, created_at, is_test_order) VALUES (?, 'mocvi-farm', 'Mộc Vị', 'NEW_TEST_ORDER', 'COD_MOCK', 95000, 0, 95000, 1, 'PICKUP', 'p1', 'P1', '', '[]', 'A', '0900', '', ?, 1)"
    ).run(prefix + num, new Date().toISOString());
  }
  const over9999 = await req("/api/public/stores/mocvi-farm/orders", {
    method: "POST",
    body: { items: [{ sku: "MV-GT-250", qty: 1 }], fulfillmentMethod: "DELIVERY", deliveryAddress: "123 Lê Lợi, Q1, TP.HCM" },
  });
  assert.equal(over9999.status, 201, "ORDER-01: Must never break past order #9999/day");

  const concurrent = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      req("/api/public/stores/mocvi-farm/orders", {
        method: "POST",
        body: { items: [{ sku: "MV-GT-250", qty: 1 }], fulfillmentMethod: "DELIVERY", deliveryAddress: `Addr ${i}, Q1, TP.HCM`, customerName: `Buyer ${i}` },
      })
    )
  );
  const codes = new Set();
  for (const r of concurrent) {
    assert.equal(r.status, 201, "ORDER-01: All 10 concurrent order requests must succeed with 201");
    const j = await r.json();
    assert.match(j.order.orderCode, new RegExp(`^MV-${ymd}-[0-9A-F]{8}$`));
    codes.add(j.order.orderCode);
  }
  assert.equal(codes.size, 10, "ORDER-01: All 10 concurrent order codes must be unique");
}

// 19. AUDIT V1 REMEDIATION: P2-5 CSP REPORT-ONLY / ENFORCE & PREFLIGHT CHECK
{
  const cspAssets = {
    async fetch() {
      return new Response("<!doctype html><html><body>ok</body></html>", { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
    },
  };
  // Default CSP_MODE=off -> no CSP header
  const offResp = await worker.fetch(new Request("https://bestsell.vn/saas-ui/platform-admin.html"), { ...env, ASSETS: cspAssets });
  assert.equal(offResp.headers.get("Content-Security-Policy"), null);
  assert.equal(offResp.headers.get("Content-Security-Policy-Report-Only"), null);

  // CSP_MODE=report-only -> distinct Report-Only policies per profile, zero unsafe-eval
  const roEnv = { ...env, CSP_MODE: "report-only", ASSETS: cspAssets };
  const roAdmin = await worker.fetch(new Request("https://bestsell.vn/saas-ui/platform-admin.html"), roEnv);
  const roAdminCsp = roAdmin.headers.get("Content-Security-Policy-Report-Only") || "";
  assert.ok(roAdminCsp.includes("frame-ancestors 'none'") && roAdminCsp.includes("script-src 'self'") && !roAdminCsp.includes("unsafe-eval"));
  assert.equal(roAdmin.headers.get("Content-Security-Policy"), null);

  const roGlp = await worker.fetch(new Request("https://bestsell.vn/saas-ui/demos/glp/lp01-vietnam-commerce.html"), roEnv);
  const roGlpCsp = roGlp.headers.get("Content-Security-Policy-Report-Only") || "";
  assert.ok(roGlpCsp.includes("style-src-elem 'self'") && !roGlpCsp.includes("unsafe-eval"));

  const roApi = await worker.fetch(new Request("https://bestsell.vn/api/auth/me"), roEnv);
  assert.ok((roApi.headers.get("Content-Security-Policy-Report-Only") || "").includes("default-src 'none'"));

  const roPreflight = await (await req("/api/platform/preflight", { cookie: platCookie, envOverride: { CSP_MODE: "report-only" } })).json();
  assert.equal(roPreflight.checks.find(c => c.id === "csp_header_policy")?.status, "warn");

  // CSP_MODE=enforce -> enforces header & Preflight reports pass
  const enfAdmin = await worker.fetch(new Request("https://bestsell.vn/saas-ui/platform-admin.html"), { ...env, CSP_MODE: "enforce", ASSETS: cspAssets });
  assert.ok((enfAdmin.headers.get("Content-Security-Policy") || "").includes("frame-ancestors 'none'"));
  const enfPreflight = await (await req("/api/platform/preflight", { cookie: platCookie, envOverride: { CSP_MODE: "enforce" } })).json();
  assert.equal(enfPreflight.checks.find(c => c.id === "csp_header_policy")?.status, "pass");
}

// 20. AUD-002 REGRESSION SUITE: LIVE ACCOUNT STATUS & LIVE TENANT MEMBERSHIP ENFORCEMENT
{
  const loginFresh = async (email, password) => {
    const r = await req("/api/auth/login", { method: "POST", body: { email, password } });
    assert.equal(r.status, 200, `Login failed for ${email}`);
    return r.headers.get("Set-Cookie").split(";")[0];
  };

  const liveOwnerCk = await loginFresh("owner.mocvi@staging.local", env.BESTSELL_OWNER_MOCVI_PASSWORD);
  const liveAdminCk = await loginFresh("admin@bestsell.local", env.BESTSELL_PLATFORM_ADMIN_PASSWORD);

  // 20A. Active account + active membership -> full authorized access
  assert.equal((await req("/api/orders", { cookie: liveOwnerCk })).status, 200);
  assert.equal((await req("/api/re-projects", { cookie: liveOwnerCk })).status, 200);
  assert.equal((await req("/api/deals", { cookie: liveOwnerCk })).status, 200);
  assert.equal((await req("/api/glp/pages", { cookie: liveOwnerCk })).status, 200);
  assert.equal((await req("/api/platform/overview", { cookie: liveAdminCk })).status, 200);

  // 20B. Platform Admin suspended while session still valid in DB -> MUST be denied (401)
  db.prepare("UPDATE users SET status = 'suspended' WHERE email = 'admin@bestsell.local'").run();
  assert.equal((await req("/api/platform/overview", { cookie: liveAdminCk })).status, 401, "AUD-002: Suspended platform_admin must be blocked immediately");
  assert.equal((await req("/api/platform/preflight", { cookie: liveAdminCk })).status, 401, "AUD-002: Suspended platform_admin must be blocked on preflight");
  // Restore active, then demote platform_role -> 'user' while session still has role='platform_admin' -> MUST be 403!
  db.prepare("UPDATE users SET status = 'active', platform_role = 'user' WHERE email = 'admin@bestsell.local'").run();
  assert.equal((await req("/api/platform/overview", { cookie: liveAdminCk })).status, 403, "AUD-002: Demoted platform_admin must be blocked despite stale session role");
  db.prepare("UPDATE users SET platform_role = 'platform_admin' WHERE email = 'admin@bestsell.local'").run();
  assert.equal((await req("/api/platform/overview", { cookie: liveAdminCk })).status, 200);

  // 20C. Membership revoked while session still valid -> MUST be blocked (403 MEMBERSHIP_INACTIVE) across ALL store APIs!
  const ownerRow = db.prepare("SELECT id FROM users WHERE email = 'owner.mocvi@staging.local'").get();
  db.prepare("UPDATE store_memberships SET status = 'revoked' WHERE user_id = ? AND store_id = 'mocvi-farm'").run(ownerRow.id);
  for (const ep of ["/api/orders", "/api/re-projects", "/api/deals", "/api/media", "/api/glp/pages", "/api/account/store-members", "/api/account/entitlements"]) {
    const r = await req(ep, { cookie: liveOwnerCk });
    assert.equal(r.status, 403, `AUD-002: Revoked membership must be blocked with 403 on ${ep}`);
    assert.equal((await r.json()).code, "MEMBERSHIP_INACTIVE");
  }
  // /api/auth/me must NOT synthesize a fake active fallback membership when revoked!
  const meRevoked = await (await req("/api/auth/me", { cookie: liveOwnerCk })).json();
  assert.equal(meRevoked.memberships.some(m => m.storeId === "mocvi-farm" && m.status === "active"), false);

  // 20D. Membership demoted (tenant_owner -> sales_agent) while session still says tenant_owner -> live role enforced!
  db.prepare("UPDATE store_memberships SET status = 'active', role = 'sales_agent' WHERE user_id = ? AND store_id = 'mocvi-farm'").run(ownerRow.id);
  assert.equal((await req("/api/orders", { cookie: liveOwnerCk })).status, 403, "AUD-002: Demoted owner must lose tenant_owner access to /api/orders");
  assert.equal((await req("/api/media", { cookie: liveOwnerCk })).status, 403, "AUD-002: Demoted owner must lose manager access to /api/media");
  assert.equal((await req("/api/glp/pages", { cookie: liveOwnerCk })).status, 403, "AUD-002: Demoted owner must lose manager access to /api/glp/pages");
  const dealsDemoted = await (await req("/api/deals", { cookie: liveOwnerCk })).json();
  assert.equal(dealsDemoted.viewerRole, "sales_agent", "AUD-002: /api/deals must reflect live demoted role sales_agent");

  // Restore tenant_owner on mocvi-farm
  db.prepare("UPDATE store_memberships SET role = 'tenant_owner', status = 'active' WHERE user_id = ? AND store_id = 'mocvi-farm'").run(ownerRow.id);

  // 20E. Shop A accessing Shop B data -> blocked (403 CROSS_TENANT_FORBIDDEN)
  assert.equal((await req("/api/stores/aurasleep-demo/orders", { cookie: liveOwnerCk })).status, 403);
  assert.equal((await req("/api/glp/pages?store_id=aurasleep-demo", { cookie: liveOwnerCk })).status, 403);

  // 20F. Multi-membership account: exact per-tenant role & independent revocation
  db.prepare(
    "INSERT OR REPLACE INTO store_memberships (id, user_id, store_id, store_name, role, status, invited_by, created_at) " +
    "VALUES ('mem-multi-aud002', ?, 'aurasleep-demo', 'AuraSleep Demo Store', 'sales_agent', 'active', 'test', ?)"
  ).run(ownerRow.id, new Date().toISOString());
  assert.equal((await req("/api/orders", { cookie: liveOwnerCk })).status, 200); // owner on mocvi-farm
  assert.equal((await req("/api/auth/switch-store", { method: "POST", cookie: liveOwnerCk, body: { storeId: "aurasleep-demo" } })).status, 200);
  assert.equal((await req("/api/orders", { cookie: liveOwnerCk })).status, 403, "AUD-002: Only sales_agent on aurasleep-demo, cannot read orders");
  assert.equal((await (await req("/api/deals", { cookie: liveOwnerCk })).json()).viewerRole, "sales_agent");
  // Revoke aurasleep-demo membership -> immediately blocked on aurasleep-demo, still allowed to switch back to active mocvi-farm
  db.prepare("UPDATE store_memberships SET status = 'revoked' WHERE id = 'mem-multi-aud002'").run();
  assert.equal((await req("/api/deals", { cookie: liveOwnerCk })).status, 403);
  assert.equal((await req("/api/auth/switch-store", { method: "POST", cookie: liveOwnerCk, body: { storeId: "mocvi-farm" } })).status, 200);
  assert.equal((await req("/api/orders", { cookie: liveOwnerCk })).status, 200);
  assert.equal((await req("/api/auth/switch-store", { method: "POST", cookie: liveOwnerCk, body: { storeId: "aurasleep-demo" } })).status, 403);
  db.prepare("DELETE FROM store_memberships WHERE id = 'mem-multi-aud002'").run();

  // 20G. Fail-closed on DB verification failure (never silently trust stale session!)
  const failUsersDb = {
    prepare(sql) {
      if (sql.includes("FROM users WHERE id = ?")) {
        return { bind() { return { first: async () => { throw new Error("SIMULATED_DB_ERROR"); } }; } };
      }
      return env.DB.prepare(sql);
    },
  };
  assert.equal((await req("/api/orders", { cookie: liveOwnerCk, envOverride: { DB: failUsersDb } })).status, 401, "AUD-002: Must fail-closed when users status cannot be verified");

  // 20H. Expired session still rejected (401)
  const expHash = createHash("sha256").update(liveOwnerCk.split("=")[1]).digest("hex");
  db.prepare("UPDATE staging_sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE token = ?").run(expHash);
  assert.equal((await req("/api/orders", { cookie: liveOwnerCk })).status, 401);

  // 20I. AUD-002B RISK-01: sqlite_master transient DB error MUST fail-closed (NEVER bypass users/memberships!)
  const freshOwnerCk = await loginFresh("owner.mocvi@staging.local", env.BESTSELL_OWNER_MOCVI_PASSWORD);
  db.prepare("UPDATE users SET status = 'suspended' WHERE email = 'owner.mocvi@staging.local'").run();
  const failSqliteMasterDb = {
    prepare(sql) {
      if (sql.includes("sqlite_master")) {
        return { bind() { return { first: async () => { throw new Error("SIMULATED_SQLITE_MASTER_OUTAGE"); } }; } };
      }
      return env.DB.prepare(sql);
    },
  };
  for (const ep of ["/api/orders", "/api/re-projects", "/api/deals", "/api/media", "/api/glp/pages", "/api/auth/me"]) {
    assert.equal(
      (await req(ep, { cookie: freshOwnerCk, envOverride: { DB: failSqliteMasterDb } })).status,
      401,
      `RISK-01: Suspended user + sqlite_master DB error must fail-closed (401) on ${ep}`
    );
  }
  assert.equal(
    (await req("/api/auth/login", {
      method: "POST",
      body: { email: "owner.mocvi@staging.local", password: env.BESTSELL_OWNER_MOCVI_PASSWORD },
      envOverride: { DB: failSqliteMasterDb },
    })).status,
    503,
    "RISK-01: Login must fail-closed (503) when Auth V2 schema state is unverifiable"
  );

  // 20J. AUD-002B RISK-03: Suspended ENV-managed user MUST NOT receive HTTP 200, cookie, or LOGIN_SUCCESS!
  const beforeSuccessCnt = db.prepare("SELECT COUNT(*) AS c FROM auth_audit_logs WHERE email = 'owner.mocvi@staging.local' AND event_type = 'LOGIN_SUCCESS'").get().c;
  const suspEnvLogin = await req("/api/auth/login", {
    method: "POST",
    body: { email: "owner.mocvi@staging.local", password: env.BESTSELL_OWNER_MOCVI_PASSWORD },
    ip: "203.0.113.240",
  });
  assert.equal(suspEnvLogin.status, 403, "RISK-03: Suspended ENV-managed user must be rejected with 403 on login");
  assert.equal((await suspEnvLogin.json()).code, "ACCOUNT_SUSPENDED");
  assert.equal(suspEnvLogin.headers.get("Set-Cookie"), null, "RISK-03: Rejected login must NOT issue Set-Cookie");
  const afterSuccessCnt = db.prepare("SELECT COUNT(*) AS c FROM auth_audit_logs WHERE email = 'owner.mocvi@staging.local' AND event_type = 'LOGIN_SUCCESS'").get().c;
  assert.equal(afterSuccessCnt, beforeSuccessCnt, "RISK-03: Rejected login must NOT log LOGIN_SUCCESS");
  // Restore active & verify normal login works again
  db.prepare("UPDATE users SET status = 'active' WHERE email = 'owner.mocvi@staging.local'").run();
  const restoredOwnerCk = await loginFresh("owner.mocvi@staging.local", env.BESTSELL_OWNER_MOCVI_PASSWORD);
  assert.equal((await req("/api/orders", { cookie: restoredOwnerCk })).status, 200);

  // 20K. AUD-002B RISK-03 (MFA path): User suspended AFTER mfa_challenge issued MUST NOT receive session on /api/auth/mfa-verify!
  const mfaTargetReg = await req("/api/auth/register", {
    method: "POST",
    body: { email: "mfa.suspended@example.test", password: "MfaSusp!Pass2026", alias: "MFA Susp", storeName: "MFA Shop" },
    ip: "203.0.113.241",
  });
  assert.equal(mfaTargetReg.status, 201);
  const mfaTargetId = (await mfaTargetReg.json()).userId;
  db.prepare("UPDATE users SET email_verified_at = ?, status = 'active' WHERE id = ?").run(new Date().toISOString(), mfaTargetId);
  const mfaUserCk = await loginFresh("mfa.suspended@example.test", "MfaSusp!Pass2026");
  const mfaSetup2 = await (await req("/api/account/mfa/setup", { method: "POST", cookie: mfaUserCk, body: {} })).json();
  const mfaCode1 = await generateTestTotp(mfaSetup2.secret);
  assert.equal((await req("/api/account/mfa/verify-enable", { method: "POST", cookie: mfaUserCk, body: { code: mfaCode1 } })).status, 200);
  // Step 1 login issues mfa_challenge while active
  const mfaStep1 = await (await req("/api/auth/login", {
    method: "POST",
    body: { email: "mfa.suspended@example.test", password: "MfaSusp!Pass2026" },
    ip: "203.0.113.242",
  })).json();
  assert.equal(mfaStep1.mfaRequired, true);
  // Admin suspends user BEFORE user submits TOTP code
  db.prepare("UPDATE users SET status = 'suspended' WHERE id = ?").run(mfaTargetId);
  const mfaCode2 = await generateTestTotp(mfaSetup2.secret);
  const mfaVerifySusp = await req("/api/auth/mfa-verify", {
    method: "POST",
    body: { challengeToken: mfaStep1.challengeToken, code: mfaCode2 },
    ip: "203.0.113.242",
  });
  assert.equal(mfaVerifySusp.status, 403, "RISK-03: /api/auth/mfa-verify must reject suspended user with 403");
  assert.equal((await mfaVerifySusp.json()).code, "ACCOUNT_SUSPENDED");
  assert.equal(mfaVerifySusp.headers.get("Set-Cookie"), null, "RISK-03: Suspended MFA verify must NOT issue session cookie");

  // 20L. AUD-002B RISK-02: DB with Auth V2 tables where ALL users are deleted MUST NOT reactivate legacy fallback!
  {
    const isoDb = new DatabaseSync(":memory:");
    for (const { tag } of journal.entries) {
      isoDb.exec(readFileSync(join(drizzleDir, tag + ".sql"), "utf8"));
    }
    const isoD1 = {
      prepare(sql) {
        return {
          bind(...args) {
            const stmt = isoDb.prepare(sql);
            return {
              first: async () => stmt.get(...args) ?? null,
              all: async () => ({ results: stmt.all(...args) }),
              run: async () => stmt.run(...args),
            };
          },
        };
      },
    };
    const rawOld = "c".repeat(64);
    const hashOld = createHash("sha256").update(rawOld).digest("hex");
    isoDb.prepare(
      "INSERT INTO staging_sessions (token, user_id, email, name, role, store_id, store_name, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?)"
    ).run(hashOld, "usr-deleted-owner", "deleted@staging.local", "Old Owner", "tenant_owner", "mocvi-farm", "Moc Vi", "2026-11-20", "2099-01-01");
    // Ensure 0 rows in users (simulating empty or all-users-deleted Auth V2 DB)
    assert.equal(isoDb.prepare("SELECT COUNT(*) AS c FROM users").get().c, 0);
    for (const ep of ["/api/orders", "/api/re-projects", "/api/deals", "/api/media", "/api/glp/pages", "/api/platform/overview"]) {
      assert.equal(
        (await req(ep, { cookie: `bs_staging_sid=${rawOld}`, envOverride: { DB: isoD1 } })).status,
        401,
        `RISK-02: Auth V2 DB with 0 users must fail-closed (401) on ${ep}, NEVER reactivate legacy fallback`
      );
    }
  }
}

// 21. AUD-003 CSRF / ORIGIN SECURITY HARDENING SUITE
{
  const rawReq = (path, { method = "POST", cookie = null, headers = {}, body = undefined } = {}) => {
    const h = { "User-Agent": "CsrfSuite/1.0", "CF-Connecting-IP": "203.0.113.250", ...headers };
    if (cookie) h.Cookie = cookie;
    if (body !== undefined && !Object.keys(h).some(k => k.toLowerCase() === "content-type")) {
      h["Content-Type"] = "application/json";
    }
    return worker.fetch(
      new Request(ORIGIN + path, {
        method,
        headers: h,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      env,
      {}
    );
  };

  // Fresh active owner & platform admin sessions
  const loginRes = await rawReq("/api/auth/login", {
    method: "POST",
    headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" },
    body: { email: "owner.mocvi@staging.local", password: env.BESTSELL_OWNER_MOCVI_PASSWORD },
  });
  assert.equal(loginRes.status, 200, "AUD-003 21A: Same-origin login with Sec-Fetch-Site: same-origin must succeed");
  const ownerCk = loginRes.headers.get("Set-Cookie").split(";")[0];

  // 21A. Valid same-origin mutation succeeds (PATCH /api/account/profile)
  const okPatch = await rawReq("/api/account/profile", {
    method: "PATCH",
    cookie: ownerCk,
    headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" },
    body: { alias: "Owner AUD-003 OK" },
  });
  assert.equal(okPatch.status, 200, "AUD-003 21A: Valid same-origin PATCH must succeed");

  // 21B. Cross-origin cookie request -> 403 INVALID_ORIGIN
  const crossOrigin = await rawReq("/api/account/profile", {
    method: "PATCH",
    cookie: ownerCk,
    headers: { Origin: "https://evil.attacker.example" },
    body: { alias: "Hacked" },
  });
  assert.equal(crossOrigin.status, 403);
  assert.equal((await crossOrigin.json()).code, "INVALID_ORIGIN");

  // 21C. Missing Origin AND missing Referer -> 403 MISSING_ORIGIN across cookie-auth mutations
  for (const [m, p, b] of [
    ["PATCH", "/api/account/profile", { alias: "NoOrigin" }],
    ["POST", "/api/auth/switch-store", { storeId: "mocvi-farm" }],
    ["POST", "/api/auth/logout", undefined],
    ["POST", "/api/account/sessions/revoke-others", undefined],
    ["POST", "/api/auth/login", { email: "owner.mocvi@staging.local", password: env.BESTSELL_OWNER_MOCVI_PASSWORD }],
  ]) {
    const r = await rawReq(p, { method: m, cookie: ownerCk, body: b });
    assert.equal(r.status, 403, `AUD-003 21C: ${m} ${p} without Origin/Referer must be blocked (403)`);
    assert.equal((await r.json()).code, "MISSING_ORIGIN");
  }

  // 21D. Origin: null -> 403 INVALID_ORIGIN (even if Referer is same-origin!)
  const nullOrigin = await rawReq("/api/account/profile", {
    method: "PATCH",
    cookie: ownerCk,
    headers: { Origin: "null", Referer: ORIGIN + "/saas-ui/account.html" },
    body: { alias: "NullOrigin" },
  });
  assert.equal(nullOrigin.status, 403, "AUD-003 21D: Origin: null must be rejected");
  assert.equal((await nullOrigin.json()).code, "INVALID_ORIGIN");

  // 21E. Sec-Fetch-Site: cross-site and same-site -> 403
  const crossSite = await rawReq("/api/account/profile", {
    method: "PATCH",
    cookie: ownerCk,
    headers: { "Sec-Fetch-Site": "cross-site" },
    body: { alias: "CrossSite" },
  });
  assert.equal(crossSite.status, 403);
  assert.equal((await crossSite.json()).code, "CROSS_SITE_FORBIDDEN");

  const sameSiteSub = await rawReq("/api/account/profile", {
    method: "PATCH",
    cookie: ownerCk,
    headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-site" },
    body: { alias: "Subdomain" },
  });
  assert.equal(sameSiteSub.status, 403, "AUD-003 21E: Sec-Fetch-Site: same-site (sibling subdomain) must be rejected");
  assert.equal((await sameSiteSub.json()).code, "INVALID_FETCH_SITE");

  // 21F. Conflicting headers (Origin same-origin BUT Sec-Fetch-Site: cross-site) -> 403 CROSS_SITE_FORBIDDEN (incl. Studio PUT!)
  const conflictAcc = await rawReq("/api/account/profile", {
    method: "PATCH",
    cookie: ownerCk,
    headers: { Origin: ORIGIN, "Sec-Fetch-Site": "cross-site" },
    body: { alias: "Conflict" },
  });
  assert.equal(conflictAcc.status, 403);
  assert.equal((await conflictAcc.json()).code, "CROSS_SITE_FORBIDDEN");

  const conflictStudio = await rawReq("/api/studio/draft/home", {
    method: "PUT",
    cookie: ownerCk,
    headers: { Origin: ORIGIN, "Sec-Fetch-Site": "cross-site" },
    body: { blocks: [{ id: "b1", type: "hero", name: "H", heading: "X", subtitle: "", cta: "", bg: "#ffffff", pad: "24px" }] },
  });
  assert.equal(conflictStudio.status, 403, "AUD-003 21F: Studio PUT with conflicting Sec-Fetch-Site: cross-site must be rejected");
  assert.equal((await conflictStudio.json()).code, "CROSS_SITE_FORBIDDEN");

  // 21G. DELETE with cookie ONLY (no Origin, no Referer, no Content-Type) -> 403 MISSING_ORIGIN
  for (const delPath of [
    "/api/media/0123456789abcdef0123456789abcdef",
    "/api/account/sessions/11111111-1111-1111-1111-111111111111",
    "/api/account/store-members/usr-mocvi-editor",
  ]) {
    const rDel = await worker.fetch(new Request(ORIGIN + delPath, { method: "DELETE", headers: { Cookie: ownerCk } }), env, {});
    assert.equal(rDel.status, 403, `AUD-003 21G: DELETE ${delPath} with cookie-only must be rejected`);
    assert.equal((await rDel.json()).code, "MISSING_ORIGIN");
  }

  // 21H. Controlled fallback: missing Origin + exact same-origin Referer -> ALLOWED; spoofed Referer -> 403 INVALID_REFERER
  const validRef = await rawReq("/api/account/profile", {
    method: "PATCH",
    cookie: ownerCk,
    headers: { Referer: ORIGIN + "/saas-ui/account.html", "Sec-Fetch-Site": "same-origin" },
    body: { alias: "SameOrigin Referer Fallback" },
  });
  assert.equal(validRef.status, 200, "AUD-003 21H: Missing Origin with exact same-origin Referer must succeed");

  const spoofRef = await rawReq("/api/account/profile", {
    method: "PATCH",
    cookie: ownerCk,
    headers: { Referer: "https://evil.example/" + ORIGIN },
    body: { alias: "Spoofed Referer" },
  });
  assert.equal(spoofRef.status, 403, "AUD-003 21H: Cross-origin Referer containing target origin in path must be rejected");
  assert.equal((await spoofRef.json()).code, "INVALID_REFERER");

  // 21I. Public unauthenticated checkout (no cookie, no Origin) remains compatible -> 201
  const pubOrder = await rawReq("/api/public/stores/mocvi-farm/orders", {
    method: "POST",
    body: { items: [{ sku: "MV-GT-250", qty: 1 }], fulfillmentMethod: "pickup", pickupPointId: "mocvi-q1", customerName: "Guest Checkout" },
  });
  assert.equal(pubOrder.status, 201, "AUD-003 21I: Public unauthenticated guest checkout without Origin must stay compatible");
}

// 22. AUD-001 CUSTOM DOMAIN VERIFICATION HARDENING & PREFLIGHT ALIGNMENT SUITE
{
  // Ensure mocvi-farm & aurasleep-demo have Pro entitlements (customDomain=true) for AUD-001 domain security tests
  const platCkAud1 = (await req("/api/auth/login", {
    method: "POST",
    body: { email: "admin@bestsell.local", password: env.BESTSELL_PLATFORM_ADMIN_PASSWORD },
  })).headers.get("Set-Cookie").split(";")[0];
  const ownerCkAud1 = (await req("/api/auth/login", {
    method: "POST",
    body: { email: "owner.mocvi@staging.local", password: env.BESTSELL_OWNER_MOCVI_PASSWORD },
  })).headers.get("Set-Cookie").split(";")[0];
  const auraCkAud1 = (await req("/api/auth/login", {
    method: "POST",
    body: { email: "owner.aurasleep@staging.local", password: env.BESTSELL_OWNER_AURASLEEP_PASSWORD },
  })).headers.get("Set-Cookie").split(";")[0];
  const saleCkAud1 = (await req("/api/auth/login", {
    method: "POST",
    body: { email: "sale1.mocvi@staging.local", password: env.BESTSELL_SALE1_MOCVI_PASSWORD },
  })).headers.get("Set-Cookie").split(";")[0];

  assert.equal((await req("/api/platform/tenants/mocvi-farm/entitlements", { method: "PATCH", cookie: platCkAud1, body: { planTier: "pro_agency" } })).status, 200);
  assert.equal((await req("/api/platform/tenants/aurasleep-demo/entitlements", { method: "PATCH", cookie: platCkAud1, body: { planTier: "pro_agency" } })).status, 200);

  const pMv = await (await req("/api/re-projects", {
    method: "POST",
    cookie: ownerCkAud1,
    body: { project: { slug: "aud001-mv-site", projectName: "AUD-001 MV Site" } },
  })).json();
  const pAs = await (await req("/api/re-projects", {
    method: "POST",
    cookie: auraCkAud1,
    body: { project: { slug: "aud001-as-site", projectName: "AUD-001 AS Site" } },
  })).json();

  // Group B (9, 10, 11): New domain MUST start pending & ignore client-injected verified/active/primary fields
  const addDomRes = await req(`/api/re-projects/${pMv.projectId}/domains`, {
    method: "POST",
    cookie: ownerCkAud1,
    body: { domain: "aud001-secure.vn", dnsStatus: "verified", sslStatus: "active", isPrimary: true, isActive: true },
  });
  assert.equal(addDomRes.status, 201);
  const domObj = (await addDomRes.json()).domain;
  assert.equal(domObj.dnsStatus, "pending", "AUD-001 B9: New domain must start dnsStatus=pending");
  assert.equal(domObj.sslStatus, "pending", "AUD-001 B9: New domain must start sslStatus=pending");
  assert.equal(domObj.isPrimary, false, "AUD-001 B10: Client cannot force isPrimary=true");
  assert.equal(domObj.isActive, false, "AUD-001 B11: Client cannot force isActive=true");

  // Group B (12): Cross-tenant domain ownership conflict -> 409 DOMAIN_IN_USE
  const conflictDom = await req(`/api/re-projects/${pAs.projectId}/domains`, {
    method: "POST",
    cookie: auraCkAud1,
    body: { domain: "aud001-secure.vn" },
  });
  assert.equal(conflictDom.status, 409, "AUD-001 B12: Other tenant cannot hijack claimed domain");

  // Group A (1): Mock flag UNSET + client sends mockTxtMatched=true, mockSslReady=true -> 403 MOCK_VERIFICATION_DISABLED
  const vUnset = await req(`/api/re-projects/${pMv.projectId}/domains/aud001-secure.vn/verify`, {
    method: "POST",
    cookie: ownerCkAud1,
    body: { mockTxtMatched: true, mockSslReady: true },
  });
  assert.equal(vUnset.status, 403, "AUD-001 A1: Unset mock flag MUST reject client mock fields");
  assert.equal((await vUnset.json()).code, "MOCK_VERIFICATION_DISABLED");
  const rowAfterA1 = db.prepare("SELECT dns_status, ssl_status FROM site_domains WHERE domain = 'aud001-secure.vn'").get();
  assert.equal(rowAfterA1.dns_status, "pending");
  assert.equal(rowAfterA1.ssl_status, "pending");

  // Group A (2): Mock flag "0" + client sends mock=true -> 403 MOCK_VERIFICATION_DISABLED
  const vZero = await req(`/api/re-projects/${pMv.projectId}/domains/aud001-secure.vn/verify`, {
    method: "POST",
    cookie: ownerCkAud1,
    body: { mockTxtMatched: true, mockSslReady: true },
    envOverride: { ALLOW_LOCAL_MOCK_DOMAIN_VERIFY: "0", BESTSELL_RUNTIME_ENV: "test" },
  });
  assert.equal(vZero.status, 403, "AUD-001 A2: ALLOW_LOCAL_MOCK_DOMAIN_VERIFY=0 MUST reject mock fields");
  assert.equal((await vZero.json()).code, "MOCK_VERIFICATION_DISABLED");

  // Group A (3a): Misconfigured string env vars alone (even BESTSELL_RUNTIME_ENV=local/test + loopback/*.test/*.example/*.local + NO CF-Ray/request.cf + string-spoofed verifier) MUST ALL FAIL CLOSED (403)!
  for (const spoofOrigin of [
    "http://127.0.0.1:8103",
    "https://staging.bestsell.vn",
    "https://bestsell.local",
    "https://dev.bestsell.local",
    "https://www1.bestsell.vn",
  ]) {
    const misconfReq = await worker.fetch(
      new Request(`${spoofOrigin}/api/re-projects/${pMv.projectId}/domains/aud001-secure.vn/verify`, {
        method: "POST",
        headers: { Cookie: ownerCkAud1, Origin: spoofOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ mockTxtMatched: true, mockSslReady: true }),
      }),
      {
        ...env,
        ALLOW_LOCAL_MOCK_DOMAIN_VERIFY: "1",
        BESTSELL_ALLOW_LOCAL_TEST_HOSTS: "1",
        BESTSELL_RUNTIME_ENV: "local",
        __LOCAL_TEST_DOMAIN_VERIFIER: "function(){ return { txtMatched: true, sslReady: true }; }",
      }
    );
    assert.equal(misconfReq.status, 403, `AUD-001B RISK-01: String env vars + ${spoofOrigin} without programmatic harness callback MUST fail closed (403)`);
    assert.equal((await misconfReq.json()).code, "MOCK_VERIFICATION_DISABLED");
  }

  // Group A (3b): Even WITH programmatic harness callback, presence of Cloudflare request.cf MUST reject mock (403)!
  const harnessVerifier = ({ body }) => ({
    txtMatched: body?.mockTxtMatched === true,
    sslReady: body?.mockSslReady === true,
  });
  const cfEdgeReq = new Request(`${ORIGIN}/api/re-projects/${pMv.projectId}/domains/aud001-secure.vn/verify`, {
    method: "POST",
    headers: { Cookie: ownerCkAud1, Origin: ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ mockTxtMatched: true, mockSslReady: true }),
  });
  Object.defineProperty(cfEdgeReq, "cf", { value: { colo: "SGN", country: "VN" } });
  const cfBlocked = await worker.fetch(cfEdgeReq, {
    ...env,
    ALLOW_LOCAL_MOCK_DOMAIN_VERIFY: "1",
    __LOCAL_TEST_DOMAIN_VERIFIER: harnessVerifier,
  });
  assert.equal(cfBlocked.status, 403, "AUD-001B RISK-01: Cloudflare Edge request.cf must block mock even if callback exists");

  // Group A (3c): ALLOW_LOCAL_TRUSTED_HOST_HEADER="1" + BESTSELL_RUNTIME_ENV="local" on 127.0.0.1 WITHOUT programmatic resolver MUST ignore X-BestSell-Trusted-Host!
  const spoofHostNoHarness = await worker.fetch(
    new Request("http://127.0.0.1:8103/", {
      headers: { "X-BestSell-Trusted-Host": "aud001-secure.vn" },
    }),
    { ...env, ALLOW_LOCAL_TRUSTED_HOST_HEADER: "1", BESTSELL_RUNTIME_ENV: "local" }
  );
  assert.equal(spoofHostNoHarness.status, 302, "AUD-001B RISK-01: X-BestSell-Trusted-Host must remain ignored without programmatic local harness resolver");

  // Group A (6a): Request WITHOUT mock fields when mock is OFF -> 501 DOMAIN_VERIFICATION_NOT_IMPLEMENTED (stays pending!)
  const vNoFieldsOff = await req(`/api/re-projects/${pMv.projectId}/domains/aud001-secure.vn/verify`, {
    method: "POST",
    cookie: ownerCkAud1,
    body: {},
  });
  assert.equal(vNoFieldsOff.status, 501, "AUD-001 A6a: Verify without mock fields when mock disabled must return 501 not implemented");
  assert.equal((await vNoFieldsOff.json()).code, "DOMAIN_VERIFICATION_NOT_IMPLEMENTED");

  // Group A (6b): Request WITHOUT mock fields EVEN in isolated programmatic test harness -> 422 (NEVER auto-verifies!)
  const trustedTestEnv = {
    ALLOW_LOCAL_MOCK_DOMAIN_VERIFY: "1",
    __LOCAL_TEST_DOMAIN_VERIFIER: harnessVerifier,
  };
  const vNoFieldsOn = await req(`/api/re-projects/${pMv.projectId}/domains/aud001-secure.vn/verify`, {
    method: "POST",
    cookie: ownerCkAud1,
    body: {},
    envOverride: trustedTestEnv,
  });
  assert.equal(vNoFieldsOn.status, 422, "AUD-001 A6b: Empty body must NEVER auto-verify even in isolated test harness");

  // Group A (5): One true, one false -> exact intermediate state, NEVER promoted to active!
  const vPartial = await req(`/api/re-projects/${pMv.projectId}/domains/aud001-secure.vn/verify`, {
    method: "POST",
    cookie: ownerCkAud1,
    body: { mockTxtMatched: true, mockSslReady: false },
    envOverride: trustedTestEnv,
  });
  assert.equal(vPartial.status, 422);
  const partialJson = await vPartial.json();
  assert.equal(partialJson.domain.dnsStatus, "verified");
  assert.equal(partialJson.domain.sslStatus, "error");
  assert.equal(partialJson.domain.isActive, false);

  // Group A (7): Unauthorized role (sales_agent) & revoked membership -> blocked (403)
  assert.equal((await req(`/api/re-projects/${pMv.projectId}/domains/aud001-secure.vn/verify`, {
    method: "POST", cookie: saleCkAud1, body: { mockTxtMatched: true, mockSslReady: true }, envOverride: trustedTestEnv,
  })).status, 403, "AUD-001 A7a: sales_agent cannot verify domain");
  const mvUserId = db.prepare("SELECT id FROM users WHERE email = 'owner.mocvi@staging.local'").get().id;
  db.prepare("UPDATE store_memberships SET status = 'revoked' WHERE user_id = ? AND store_id = 'mocvi-farm'").run(mvUserId);
  assert.equal((await req(`/api/re-projects/${pMv.projectId}/domains/aud001-secure.vn/verify`, {
    method: "POST", cookie: ownerCkAud1, body: { mockTxtMatched: true, mockSslReady: true }, envOverride: trustedTestEnv,
  })).status, 403, "AUD-001 A7b: Revoked membership cannot verify domain");
  db.prepare("UPDATE store_memberships SET status = 'active' WHERE user_id = ? AND store_id = 'mocvi-farm'").run(mvUserId);

  // Group A (8): Cross-tenant domain verify -> 403 FORBIDDEN_PROJECT / 404 DOMAIN_NOT_FOUND
  assert.equal((await req(`/api/re-projects/${pMv.projectId}/domains/aud001-secure.vn/verify`, {
    method: "POST", cookie: auraCkAud1, body: { mockTxtMatched: true, mockSslReady: true }, envOverride: trustedTestEnv,
  })).status, 403, "AUD-001 A8a: Other tenant cannot verify another tenant's project domain");
  assert.equal((await req(`/api/re-projects/${pAs.projectId}/domains/aud001-secure.vn/verify`, {
    method: "POST", cookie: auraCkAud1, body: { mockTxtMatched: true, mockSslReady: true }, envOverride: trustedTestEnv,
  })).status, 404, "AUD-001 A8b: Other tenant cannot verify domain owned by another tenant");

  // Group A (4): Valid isolated test harness + explicit both true -> 200 verified & active
  const vLocalOk = await req(`/api/re-projects/${pMv.projectId}/domains/aud001-secure.vn/verify`, {
    method: "POST", cookie: ownerCkAud1, body: { mockTxtMatched: true, mockSslReady: true }, envOverride: trustedTestEnv,
  });
  assert.equal(vLocalOk.status, 200);
  const vLocalJson = await vLocalOk.json();
  assert.equal(vLocalJson.domain.dnsStatus, "verified");
  assert.equal(vLocalJson.domain.sslStatus, "active");
  assert.equal(vLocalJson.domain.isActive, true);
  assert.equal(vLocalJson.mockMode, true);

  // Group C (13-17 + AUD-001B RISK-02): Preflight accuracy & Go-Live readiness separation
  // C13: Mock switches OFF -> mock_switches_off=pass, custom_domain_verification=warn, readyForGoLive=false
  const pfOff = await (await req("/api/platform/preflight", { cookie: platCkAud1 })).json();
  assert.equal(pfOff.checks.length, 8);
  const chkMockOff = pfOff.checks.find(c => c.id === "mock_switches_off");
  assert.equal(chkMockOff.status, "pass");
  assert.equal(chkMockOff.mockSwitchesDisabled, true);
  assert.ok(chkMockOff.detail.includes("ALLOW_LOCAL_MOCK_DOMAIN_VERIFY") && chkMockOff.detail.includes("ALLOW_LOCAL_TRUSTED_HOST_HEADER"));
  const chkDomReal = pfOff.checks.find(c => c.id === "custom_domain_verification");
  assert.equal(chkDomReal.status, "warn");
  assert.equal(chkDomReal.realDomainVerificationSupported, false);
  assert.equal(chkDomReal.customDomainReadyForProduction, false);

  // C14a: Real mock switch ON without programmatic harness (even with BESTSELL_RUNTIME_ENV=local!) -> FAIL & readyForGoLive=false!
  const pfMockFail = await (await req("/api/platform/preflight", {
    cookie: platCkAud1,
    envOverride: { ALLOW_LOCAL_MOCK_DOMAIN_VERIFY: "1", BESTSELL_RUNTIME_ENV: "local", ALLOW_LOCAL_MOCK_DNS: "0", ALLOW_LOCAL_HOST_OVERRIDE: "0" },
  })).json();
  assert.equal(pfMockFail.checks.find(c => c.id === "mock_switches_off").status, "fail", "AUD-001B: Mock env flag ON without local harness MUST report fail");
  assert.equal(pfMockFail.summary.readyForGoLive, false);
  assert.equal(pfMockFail.summary.readiness.mockSwitchesDisabled, false);

  // C14b: Real mock switch ON with programmatic local harness -> WARN
  const pfMockLocal = await (await req("/api/platform/preflight", {
    cookie: platCkAud1,
    envOverride: trustedTestEnv,
  })).json();
  assert.equal(pfMockLocal.checks.find(c => c.id === "mock_switches_off").status, "warn");

  // C15/C16: Email provider http_relay with missing / http:// / localhost / old-var-name-only URL -> FAIL
  for (const badEnv of [
    { BESTSELL_EMAIL_PROVIDER: "http_relay", BESTSELL_EMAIL_WEBHOOK_URL: "https://relay.example.com/send" },
    { BESTSELL_EMAIL_PROVIDER: "http_relay", BESTSELL_EMAIL_RELAY_URL: "http://relay.example.com/send" },
    { BESTSELL_EMAIL_PROVIDER: "http_relay", BESTSELL_EMAIL_RELAY_URL: "https://localhost:8443/send" },
    { BESTSELL_EMAIL_PROVIDER: "http_relay", BESTSELL_EMAIL_RELAY_URL: "https://user:pass@relay.example.com/send" },
    { BESTSELL_EMAIL_PROVIDER: "unknown_smtp", BESTSELL_EMAIL_RELAY_URL: "https://relay.example.com/send" },
  ]) {
    const pfBadEmail = await (await req("/api/platform/preflight", { cookie: platCkAud1, envOverride: badEnv })).json();
    const emChk = pfBadEmail.checks.find(c => c.id === "email_provider");
    assert.equal(emChk.status, "fail", `AUD-001 C16: Invalid email config must FAIL: ${JSON.stringify(badEnv)}`);
    assert.equal(emChk.configurationValid, false);
    assert.equal(emChk.deliveryVerified, false);
  }

  // C17 + RISK-02: Even when ALL 7 other checks are PASS (admin MFA enabled + outbox=0 + valid HTTPS email relay + mock switches OFF + SEO=1 + CSP=enforce),
  // Preflight MUST STILL report readyForGoLive === false because real DNS/SSL verification is NOT yet implemented!
  db.prepare("UPDATE users SET mfa_enabled = 1, mfa_secret = 'JBSWY3DPEHPK3PXP' WHERE email = 'admin@bestsell.local'").run();
  const pfAllConfigGreen = await (await req("/api/platform/preflight", {
    cookie: platCkAud1,
    envOverride: {
      ALLOW_STAGING_EMAIL_OUTBOX: "0",
      BESTSELL_EMAIL_PROVIDER: "http_relay",
      BESTSELL_EMAIL_RELAY_URL: "https://mail-relay.example.com/v1/send",
      ALLOW_PUBLIC_SEO_INDEX: "1",
      CSP_MODE: "enforce",
    },
  })).json();
  db.prepare("UPDATE users SET mfa_enabled = 0, mfa_secret = NULL WHERE email = 'admin@bestsell.local'").run();

  const goodEmChk = pfAllConfigGreen.checks.find(c => c.id === "email_provider");
  assert.equal(goodEmChk.status, "pass");
  assert.equal(goodEmChk.configurationValid, true);
  assert.equal(goodEmChk.deliveryVerified, false, "AUD-001 C17: Preflight must distinguish configuration valid from delivery verified");
  assert.ok(goodEmChk.detail.includes("BESTSELL_EMAIL_RELAY_URL"));

  assert.equal(pfAllConfigGreen.summary.total, 8);
  assert.equal(pfAllConfigGreen.summary.pass, 7);
  assert.equal(pfAllConfigGreen.summary.warn, 1);
  assert.equal(pfAllConfigGreen.summary.fail, 0);
  assert.equal(pfAllConfigGreen.summary.readyForGoLive, false, "AUD-001B RISK-02: readyForGoLive MUST be false when real DNS/SSL verification is not implemented");
  assert.equal(pfAllConfigGreen.summary.readiness.mockSwitchesDisabled, true);
  assert.equal(pfAllConfigGreen.summary.readiness.realDomainVerificationSupported, false);
  assert.equal(pfAllConfigGreen.summary.readiness.customDomainReadyForProduction, false);
  assert.equal(pfAllConfigGreen.summary.readiness.coreConfigReady, true);
  assert.equal(pfAllConfigGreen.summary.readiness.emailConfigurationValid, true);
  assert.equal(pfAllConfigGreen.summary.readiness.emailDeliveryVerified, false);
  assert.equal(pfAllConfigGreen.summary.readiness.overallDeploymentReady, false);
}

// =========================================================================
// 23. AUD-004A SECURITY SUITE: Trusted Client IP, Atomic Fail-Closed Rate
//     Limiter & Auth Email Spam Hardening (12 Mandatory Cases)
// =========================================================================
{
  const httpHelpers = await import(pathToFileURL(join(ROOT, "worker/shared/http.js")));
  const { normalizeClientIp, requestClientIp, UNKNOWN_CLIENT_IP } = httpHelpers;

  // Helper that sends a raw Request WITHOUT injecting __LOCAL_TEST_CLIENT_IP_RESOLVER automatically
  async function rawAuthReq(path, { method = "POST", headers = {}, body = null, envOverride = null, cfEdge = null } = {}) {
    const h = {
      Origin: ORIGIN,
      "User-Agent": "AUD004A-Security-Test/1.0",
      ...headers,
    };
    if (body !== null) h["Content-Type"] = "application/json";
    const requestObj = new Request(ORIGIN + path, {
      method,
      headers: h,
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    if (cfEdge) {
      Object.defineProperty(requestObj, "cf", { value: cfEdge, enumerable: true, configurable: true });
    }
    return await worker.fetch(
      requestObj,
      envOverride ? { ...env, ...envOverride } : env,
      {}
    );
  }

  function assertValidRetryAfter(res, maxExpectedSec = 900) {
    const ra = res.headers.get("Retry-After");
    assert.ok(ra && /^\d+$/.test(ra), `Expected positive integer Retry-After header, got: ${ra}`);
    const sec = Number(ra);
    assert.ok(sec >= 1 && sec <= maxExpectedSec, `Retry-After ${sec} out of expected range 1..${maxExpectedSec}`);
  }

  // Case 3 (Unit + E2E): Consistent IPv4 & IPv6 canonicalization + RISK-01 default-OFF trust checks
  assert.equal(normalizeClientIp("203.0.113.77"), "203.0.113.77");
  assert.equal(normalizeClientIp("203.0.113.77:54321"), "203.0.113.77");
  assert.equal(normalizeClientIp("::ffff:203.0.113.77"), "203.0.113.77");
  assert.equal(normalizeClientIp("::FFFF:cb00:714d"), "203.0.113.77");
  assert.equal(normalizeClientIp("0:0:0:0:0:ffff:203.0.113.77"), "203.0.113.77");
  assert.equal(normalizeClientIp("2001:0DB8:0000:0000:0000:0000:0000:0001"), "2001:db8::1");
  assert.equal(normalizeClientIp("[2001:0db8::0001]:443"), "2001:db8::1");
  assert.equal(normalizeClientIp("fe80::1%eth0"), "fe80::1");
  assert.equal(normalizeClientIp("0000:0000:0000:0000:0000:0000:0000:0001"), "::1");
  assert.equal(normalizeClientIp("0:0:0:0:0:0:0:0"), "::");
  assert.equal(normalizeClientIp("2001:db8:0:1:1:1:1:1"), "2001:db8:0:1:1:1:1:1");
  for (const bad of ["", "010.0.0.1", "256.0.0.1", "1.2.3.4, 5.6.7.8", "1::2::3", "not-an-ip", "[203.0.113.1]:80", "203.0.113.1:99999"]) {
    assert.equal(normalizeClientIp(bad), null, `Malformed IP must be rejected: ${bad}`);
  }
  assert.equal(
    requestClientIp(new Request(ORIGIN, { headers: { "X-Forwarded-For": "198.51.100.1" } })),
    UNKNOWN_CLIENT_IP,
    "X-Forwarded-For alone must NEVER be trusted and must resolve to unknown (not 127.0.0.1)"
  );
  assert.equal(
    requestClientIp(new Request(ORIGIN, { headers: { "CF-Connecting-IP": "198.51.100.2" } }), {}),
    UNKNOWN_CLIENT_IP,
    "RISK-01: TRUST_CF_CONNECTING_IP unset MUST default OFF and ignore CF-Connecting-IP"
  );
  assert.equal(
    requestClientIp(new Request(ORIGIN, { headers: { "CF-Connecting-IP": "198.51.100.2" } }), { TRUST_CF_CONNECTING_IP: "0" }),
    UNKNOWN_CLIENT_IP,
    "RISK-01: TRUST_CF_CONNECTING_IP=0 must disable trusting CF-Connecting-IP"
  );
  assert.equal(
    requestClientIp(new Request(ORIGIN, { headers: { "CF-Connecting-IP": "198.51.100.2" } }), { TRUST_CF_CONNECTING_IP: "1" }),
    UNKNOWN_CLIENT_IP,
    "RISK-01: TRUST_CF_CONNECTING_IP=1 without Cloudflare runtime request.cf edge context MUST NOT trust CF-Connecting-IP"
  );
  const trustedCfReq = new Request(ORIGIN, { headers: { "CF-Connecting-IP": "::ffff:198.51.100.2" } });
  Object.defineProperty(trustedCfReq, "cf", { value: { colo: "SGN" }, enumerable: true });
  assert.equal(
    requestClientIp(trustedCfReq, { TRUST_CF_CONNECTING_IP: "1" }),
    "198.51.100.2",
    "RISK-01: TRUST_CF_CONNECTING_IP=1 with verified Cloudflare request.cf.colo must return canonical IP"
  );
  assert.equal(
    requestClientIp(new Request(ORIGIN), { __LOCAL_TEST_CLIENT_IP_RESOLVER: () => "::ffff:198.51.100.9" }),
    "198.51.100.9",
    "Programmatic local resolver must canonicalize IP"
  );

  const cfTrustedOpt = { envOverride: { TRUST_CF_CONNECTING_IP: "1" }, cfEdge: { colo: "SGN" } };

  // Case 1: X-Forwarded-For spoofing cannot bypass rate limits (even under trusted Cloudflare edge mode)
  for (let i = 1; i <= 5; i++) {
    const r = await rawAuthReq("/api/auth/register", {
      ...cfTrustedOpt,
      headers: {
        "CF-Connecting-IP": "198.51.100.41",
        "X-Forwarded-For": `10.10.0.${i}, 172.16.0.${i}`,
        "X-Real-IP": `10.20.0.${i}`,
        "True-Client-IP": `10.30.0.${i}`,
      },
      body: { email: `aud4a.xff.${i}@example.test`, password: "StrongPassword123!" },
    });
    assert.equal(r.status, 201, `XFF test attempt ${i} under limit should succeed`);
  }
  const xffBlocked = await rawAuthReq("/api/auth/register", {
    ...cfTrustedOpt,
    headers: {
      "CF-Connecting-IP": "198.51.100.41",
      "X-Forwarded-For": "10.99.99.99",
      "X-Real-IP": "10.88.88.88",
    },
    body: { email: "aud4a.xff.6@example.test", password: "StrongPassword123!" },
  });
  assert.equal(xffBlocked.status, 429, "Spoofing X-Forwarded-For must NOT bypass register rate limit");
  assert.equal((await xffBlocked.json()).code, "RATE_LIMITED");
  assertValidRetryAfter(xffBlocked, 900);
  const spoofedKey = db.prepare("SELECT scope_key FROM auth_rate_limits WHERE scope_key LIKE '%10.10.0.%' OR scope_key LIKE '%10.99.99.99%'").get();
  assert.equal(spoofedKey, undefined, "Spoofed XFF IPs must NEVER become rate-limit keys");

  // Case 2: Unknown IP policy (isolated from 127.0.0.1 and real Cloudflare IPs)
  for (let i = 1; i <= 3; i++) {
    const r = await rawAuthReq("/api/auth/register", {
      headers: { "X-Forwarded-For": `11.0.0.${i}` }, // No CF-Connecting-IP -> unknown
      body: { email: `aud4a.unk.${i}@example.test`, password: "StrongPassword123!" },
    });
    assert.equal(r.status, 201, `Unknown IP attempt ${i}/3 under dedicated unknown policy should succeed`);
  }
  const unkBlocked = await rawAuthReq("/api/auth/register", {
    headers: { "X-Forwarded-For": "11.0.0.99" },
    body: { email: "aud4a.unk.4@example.test", password: "StrongPassword123!" },
  });
  assert.equal(unkBlocked.status, 429, "Unknown IP 4th register must be rate-limited even when XFF rotates");
  assertValidRetryAfter(unkBlocked, 300);
  const unkRow = db.prepare("SELECT scope_key, attempts FROM auth_rate_limits WHERE scope_key = 'register:ip:unknown'").get();
  assert.ok(unkRow && unkRow.attempts > 3, "Unknown IP must be tracked under register:ip:unknown");
  const fakeLocalRow = db.prepare("SELECT scope_key FROM auth_rate_limits WHERE scope_key = 'register:ip:127.0.0.1'").get();
  assert.equal(fakeLocalRow, undefined, "Unknown IP must NEVER map to register:ip:127.0.0.1");
  const unkAuditRow = db.prepare("SELECT ip_address FROM auth_audit_logs WHERE email = 'aud4a.unk.1@example.test' AND event_type = 'REGISTER'").get();
  assert.equal(unkAuditRow?.ip_address, "unknown", "Audit log must record ip_address='unknown' (not 127.0.0.1) when no trusted IP header");
  const realIpUnaffected = await req("/api/auth/register", {
    method: "POST",
    ip: "203.0.113.88",
    body: { email: "aud4a.realip.ok@example.test", password: "StrongPassword123!" },
  });
  assert.equal(realIpUnaffected.status, 201, "Exhausting unknown IP bucket must NOT block real Cloudflare IPs");

  // Case 3 (E2E): Rotating IPv6 spelling variants & IPv4-mapped IPv6 share ONE canonical bucket
  const ipv6Variants = [
    "2001:0DB8:0000:0000:0000:0000:0000:0042",
    "2001:db8:0:0::42",
    "[2001:DB8::0042]:443",
    "2001:db8::42%eth0",
    "2001:0db8::42",
  ];
  for (let i = 0; i < ipv6Variants.length; i++) {
    const r = await rawAuthReq("/api/auth/register", {
      ...cfTrustedOpt,
      headers: { "CF-Connecting-IP": ipv6Variants[i] },
      body: { email: `aud4a.v6.${i}@example.test`, password: "StrongPassword123!" },
    });
    assert.equal(r.status, 201, `IPv6 variant ${i + 1}/5 should succeed`);
  }
  const v6Blocked = await rawAuthReq("/api/auth/register", {
    ...cfTrustedOpt,
    headers: { "CF-Connecting-IP": "2001:db8::42" },
    body: { email: "aud4a.v6.6@example.test", password: "StrongPassword123!" },
  });
  assert.equal(v6Blocked.status, 429, "IPv6 spelling variants must map to one canonical bucket and block 6th attempt");
  assertValidRetryAfter(v6Blocked, 900);

  const mappedVariants = [
    "::ffff:203.0.113.77",
    "::FFFF:cb00:714d",
    "0:0:0:0:0:ffff:203.0.113.77",
    "203.0.113.77:54321",
    "203.0.113.77",
  ];
  for (let i = 0; i < mappedVariants.length; i++) {
    const r = await rawAuthReq("/api/auth/register", {
      ...cfTrustedOpt,
      headers: { "CF-Connecting-IP": mappedVariants[i] },
      body: { email: `aud4a.v4m.${i}@example.test`, password: "StrongPassword123!" },
    });
    assert.equal(r.status, 201);
  }
  const v4mBlocked = await rawAuthReq("/api/auth/register", {
    ...cfTrustedOpt,
    headers: { "CF-Connecting-IP": "::ffff:203.0.113.77" },
    body: { email: "aud4a.v4m.6@example.test", password: "StrongPassword123!" },
  });
  assert.equal(v4mBlocked.status, 429, "IPv4 and IPv4-mapped IPv6 must share one canonical bucket");

  // Case 4: Consecutive 201 registrations count toward limit & 6th creates 0 users/emails
  const usersBeforeC4 = db.prepare("SELECT COUNT(*) AS c FROM users").get().c;
  const emailsBeforeC4 = db.prepare("SELECT COUNT(*) AS c FROM auth_email_outbox").get().c;
  for (let i = 1; i <= 5; i++) {
    const r = await req("/api/auth/register", {
      method: "POST",
      ip: "198.51.100.44",
      body: { email: `aud4a.c4.${i}@example.test`, password: "StrongPassword123!" },
    });
    assert.equal(r.status, 201);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM users").get().c, usersBeforeC4 + 5);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM auth_email_outbox").get().c, emailsBeforeC4 + 5);
  const reg6Blocked = await req("/api/auth/register", {
    method: "POST",
    ip: "198.51.100.44",
    body: { email: "aud4a.c4.6@example.test", password: "StrongPassword123!" },
  });
  assert.equal(reg6Blocked.status, 429, "6th consecutive registration from same IP must return 429");
  assertValidRetryAfter(reg6Blocked, 900);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM users").get().c, usersBeforeC4 + 5, "Blocked 6th register must create 0 users");
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM auth_email_outbox").get().c, emailsBeforeC4 + 5, "Blocked 6th register must send 0 emails");

  // Case 5: Duplicate 409 registrations consume quota and cannot bypass rate limit
  for (let i = 1; i <= 3; i++) {
    const r = await req("/api/auth/register", {
      method: "POST",
      ip: "198.51.100.45",
      body: { email: `aud4a.c5.${i}@example.test`, password: "StrongPassword123!" },
    });
    assert.equal(r.status, 201);
  }
  for (let i = 1; i <= 2; i++) {
    const dup = await req("/api/auth/register", {
      method: "POST",
      ip: "198.51.100.45",
      body: { email: "aud4a.c5.1@example.test", password: "StrongPassword123!" },
    });
    assert.equal(dup.status, 409);
  }
  const c5Blocked = await req("/api/auth/register", {
    method: "POST",
    ip: "198.51.100.45",
    body: { email: "aud4a.c5.fresh@example.test", password: "StrongPassword123!" },
  });
  assert.equal(c5Blocked.status, 429, "3x201 + 2x409 must exhaust 5/15m quota; 6th attempt must be 429");
  assertValidRetryAfter(c5Blocked, 900);

  // Case 6: /api/auth/resend-verification enforces BOTH per-IP and per-email limits
  // 6a. Rotating emails from 1 IP -> blocked on 6th attempt (verify_resend_ip = 5)
  for (let i = 1; i <= 5; i++) {
    const r = await req("/api/auth/resend-verification", {
      method: "POST",
      ip: "198.51.100.46",
      body: { email: `aud4a.resend.rot.${i}@example.test` },
    });
    assert.equal(r.status, 200);
  }
  const resendIpBlocked = await req("/api/auth/resend-verification", {
    method: "POST",
    ip: "198.51.100.46",
    body: { email: "aud4a.resend.rot.6@example.test" },
  });
  assert.equal(resendIpBlocked.status, 429, "Rotating emails from 1 IP must hit verify_resend:ip limit");
  assertValidRetryAfter(resendIpBlocked, 900);

  // 6b. Rotating IPs targeting 1 unverified email -> blocked on 4th attempt (verify_resend_email = 3)
  const targetEmailC6 = "aud4a.c4.1@example.test";
  const resendEmailsBefore = db.prepare("SELECT COUNT(*) AS c FROM auth_email_outbox WHERE to_email = ?").get(targetEmailC6).c;
  for (let i = 1; i <= 3; i++) {
    const r = await req("/api/auth/resend-verification", {
      method: "POST",
      ip: `198.51.100.${50 + i}`,
      body: { email: targetEmailC6 },
    });
    assert.equal(r.status, 200);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM auth_email_outbox WHERE to_email = ?").get(targetEmailC6).c, resendEmailsBefore + 3);
  const resendEmailBlocked = await req("/api/auth/resend-verification", {
    method: "POST",
    ip: "198.51.100.59",
    body: { email: targetEmailC6 },
  });
  assert.equal(resendEmailBlocked.status, 429, "Rotating IPs for 1 email must hit verify_resend:email limit");
  assertValidRetryAfter(resendEmailBlocked, 900);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM auth_email_outbox WHERE to_email = ?").get(targetEmailC6).c, resendEmailsBefore + 3, "Blocked resend must send 0 emails");

  // Case 7: /api/auth/mfa-verify per-challenge limit (rotating IPs), no raw token in DB/logs, no permanent lockout
  const mfaUserReg = await req("/api/auth/register", {
    method: "POST",
    ip: "198.51.100.60",
    body: { email: "aud4a.mfa@example.test", password: "StrongPassword123!" },
  });
  assert.equal(mfaUserReg.status, 201);
  const mfaSecretC7 = "JBSWY3DPEHPK3PXP";
  db.prepare("UPDATE users SET email_verified_at = ?, status = 'active', mfa_enabled = 1, mfa_secret = ? WHERE email = ?")
    .run(new Date().toISOString(), mfaSecretC7, "aud4a.mfa@example.test");

  const mfaStep1 = await (await req("/api/auth/login", {
    method: "POST",
    ip: "198.51.100.60",
    body: { email: "aud4a.mfa@example.test", password: "StrongPassword123!" },
  })).json();
  assert.equal(mfaStep1.mfaRequired, true);
  const ch1 = mfaStep1.challengeToken;
  const ch1Hash = createHash("sha256").update(ch1).digest("hex");

  for (let i = 1; i <= 5; i++) {
    const bad = await req("/api/auth/mfa-verify", {
      method: "POST",
      ip: `198.51.100.${60 + i}`, // Rotating IP on every single attempt!
      body: { challengeToken: ch1, code: "000000" },
    });
    assert.equal(bad.status, 401, `MFA bad attempt ${i}/5 should return 401`);
  }
  const validTotpNow = await generateTestTotp(mfaSecretC7);
  const mfaChBlocked = await req("/api/auth/mfa-verify", {
    method: "POST",
    ip: "198.51.100.66", // Yet another new IP + VALID code!
    body: { challengeToken: ch1, code: validTotpNow },
  });
  assert.equal(mfaChBlocked.status, 429, "6th attempt on same MFA challenge must return 429 even with rotating IP & valid code");
  assertValidRetryAfter(mfaChBlocked, 300);

  // Verify raw challenge token NEVER appears in auth_rate_limits or auth_audit_logs; only hash is keyed
  const chKeyRow = db.prepare("SELECT scope_key, attempts FROM auth_rate_limits WHERE scope_key = ?").get("mfa:challenge:" + ch1Hash);
  assert.ok(chKeyRow && chKeyRow.attempts > 5, "MFA challenge bucket must be keyed by SHA-256 token hash");
  const rawInRl = db.prepare("SELECT scope_key FROM auth_rate_limits WHERE scope_key LIKE ?").get(`%${ch1}%`);
  assert.equal(rawInRl, undefined, "Raw MFA challengeToken must NEVER be stored in auth_rate_limits");
  const rawInAudit = db.prepare("SELECT id FROM auth_audit_logs WHERE meta_json LIKE ? OR event_type LIKE ?").get(`%${ch1}%`, `%${ch1}%`);
  assert.equal(rawInAudit, undefined, "Raw MFA challengeToken must NEVER be stored in auth_audit_logs");

  // Verify legitimate user is NOT permanently locked: fresh login issues new challenge that succeeds
  const mfaStep1Fresh = await (await req("/api/auth/login", {
    method: "POST",
    ip: "198.51.100.69",
    body: { email: "aud4a.mfa@example.test", password: "StrongPassword123!" },
  })).json();
  assert.equal(mfaStep1Fresh.mfaRequired, true);
  assert.notEqual(mfaStep1Fresh.challengeToken, ch1);
  const mfaFreshOk = await req("/api/auth/mfa-verify", {
    method: "POST",
    ip: "198.51.100.69",
    body: { challengeToken: mfaStep1Fresh.challengeToken, code: await generateTestTotp(mfaSecretC7) },
  });
  assert.equal(mfaFreshOk.status, 200, "Legitimate user must succeed with fresh MFA challenge (no permanent lockout)");

  // Case 8: D1 error on auth_rate_limits fails closed (503 RATE_LIMIT_UNAVAILABLE + Retry-After), 0 users/emails
  const failingRlDb = {
    prepare(sql) {
      if (/auth_rate_limits/i.test(sql)) {
        return {
          bind() {
            const fail = async () => { throw new Error("D1_RATE_LIMIT_FAULT_SIMULATED"); };
            return { first: fail, all: fail, run: fail };
          },
        };
      }
      return env.DB.prepare(sql);
    },
  };
  const usersBeforeC8 = db.prepare("SELECT COUNT(*) AS c FROM users").get().c;
  const emailsBeforeC8 = db.prepare("SELECT COUNT(*) AS c FROM auth_email_outbox").get().c;

  const failChecks = [
    ["/api/auth/register", { email: "aud4a.failclosed@example.test", password: "StrongPassword123!" }],
    ["/api/auth/resend-verification", { email: targetEmailC6 }],
    ["/api/auth/forgot-password", { email: "aud4a.mfa@example.test" }],
    ["/api/auth/forgot-email", { phone: "0909888777" }],
    ["/api/auth/login", { email: "aud4a.mfa@example.test", password: "StrongPassword123!" }],
    ["/api/auth/mfa-verify", { challengeToken: ch1, code: "123456" }],
  ];
  for (const [ep, payload] of failChecks) {
    const r = await req(ep, {
      method: "POST",
      ip: "198.51.100.75",
      body: payload,
      envOverride: { DB: failingRlDb },
    });
    assert.equal(r.status, 503, `${ep} must fail-closed with 503 when auth_rate_limits D1 fails`);
    const j = await r.json();
    assert.equal(j.code, "RATE_LIMIT_UNAVAILABLE", `${ep} must return RATE_LIMIT_UNAVAILABLE`);
    assertValidRetryAfter(r, 120);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM users").get().c, usersBeforeC8, "Fail-closed register must create 0 users");
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM auth_email_outbox").get().c, emailsBeforeC8, "Fail-closed auth endpoints must send 0 emails");

  // Case 9: Concurrent requests have ZERO lost updates (atomic D1/SQLite upsert)
  const usersBeforeC9 = db.prepare("SELECT COUNT(*) AS c FROM users").get().c;
  const emailsBeforeC9 = db.prepare("SELECT COUNT(*) AS c FROM auth_email_outbox").get().c;
  const burstReg = await Promise.all(
    Array.from({ length: 8 }, (_, idx) =>
      req("/api/auth/register", {
        method: "POST",
        ip: "198.51.100.70",
        body: { email: `aud4a.burst.${idx}@example.test`, password: "StrongPassword123!" },
      })
    )
  );
  const reg201 = burstReg.filter(r => r.status === 201);
  const reg429 = burstReg.filter(r => r.status === 429);
  assert.equal(reg201.length, 5, `Concurrent burst register must allow exactly 5, got ${reg201.length}`);
  assert.equal(reg429.length, 3, `Concurrent burst register must reject exactly 3 with 429, got ${reg429.length}`);
  for (const r of reg429) assertValidRetryAfter(r, 900);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM users").get().c, usersBeforeC9 + 5, "Exactly 5 users created under concurrent burst");
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM auth_email_outbox").get().c, emailsBeforeC9 + 5, "Exactly 5 outbox emails under concurrent burst");

  // Concurrent burst on single MFA challenge with 8 rotating IPs -> exactly 5x401 and 3x429
  const mfaStep1Burst = await (await req("/api/auth/login", {
    method: "POST",
    ip: "198.51.100.71",
    body: { email: "aud4a.mfa@example.test", password: "StrongPassword123!" },
  })).json();
  const burstMfa = await Promise.all(
    Array.from({ length: 8 }, (_, idx) =>
      req("/api/auth/mfa-verify", {
        method: "POST",
        ip: `198.51.100.${80 + idx}`,
        body: { challengeToken: mfaStep1Burst.challengeToken, code: "111111" },
      })
    )
  );
  assert.equal(burstMfa.filter(r => r.status === 401).length, 5, "Concurrent MFA burst must allow at most 5 verification attempts");
  const burstMfa429 = burstMfa.filter(r => r.status === 429);
  assert.equal(burstMfa429.length, 3, "Concurrent MFA burst must reject excess 3 attempts with 429");
  for (const r of burstMfa429) assertValidRetryAfter(r, 300);

  // Case 10 & 11: Retry-After on forgot-password & forgot-email + normal under-threshold flows succeed
  for (let i = 1; i <= 3; i++) {
    const fp = await req("/api/auth/forgot-password", {
      method: "POST",
      ip: `198.51.100.${90 + i}`,
      body: { email: "aud4a.fp.normal@example.test" },
    });
    assert.equal(fp.status, 200);
  }
  const fpBlocked = await req("/api/auth/forgot-password", {
    method: "POST",
    ip: "198.51.100.99",
    body: { email: "aud4a.fp.normal@example.test" },
  });
  assert.equal(fpBlocked.status, 429);
  assertValidRetryAfter(fpBlocked, 900);

  for (let i = 1; i <= 5; i++) {
    const fe = await req("/api/auth/forgot-email", {
      method: "POST",
      ip: "198.51.100.101",
      body: { phone: "0909111222" },
    });
    assert.equal(fe.status, 200);
  }
  const feBlocked = await req("/api/auth/forgot-email", {
    method: "POST",
    ip: "198.51.100.101",
    body: { phone: "0909111222" },
  });
  assert.equal(feBlocked.status, 429);
  assertValidRetryAfter(feBlocked, 900);

  // Normal under-threshold login & register on clean IP succeed cleanly
  const cleanReg = await req("/api/auth/register", {
    method: "POST",
    ip: "203.0.113.199",
    body: { email: "aud4a.clean.normal@example.test", password: "StrongPassword123!" },
  });
  assert.equal(cleanReg.status, 201);
  const cleanLogin = await req("/api/auth/login", {
    method: "POST",
    ip: "203.0.113.199",
    body: { email: "owner.mocvi@staging.local", password: env.BESTSELL_OWNER_MOCVI_PASSWORD },
  });
  assert.equal(cleanLogin.status, 200);
}

// =========================================================================
// 24. AUD-004A SECURITY GATE REMEDIATION (RISK-01 & RISK-02: Groups A, B, C)
// =========================================================================
{
  async function rawGateReq(path, { method = "POST", headers = {}, body = null, envOverride = null, cfEdge = null } = {}) {
    const h = {
      Origin: ORIGIN,
      "User-Agent": "AUD004A-Gate-Test/1.0",
      ...headers,
    };
    if (body !== null) h["Content-Type"] = "application/json";
    const reqObj = new Request(ORIGIN + path, {
      method,
      headers: h,
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    if (cfEdge) {
      Object.defineProperty(reqObj, "cf", { value: cfEdge, enumerable: true, configurable: true });
    }
    return await worker.fetch(reqObj, envOverride ? { ...env, ...envOverride } : env, {});
  }

  function assertGateRetryAfter(res, maxSec = 900) {
    const ra = res.headers.get("Retry-After");
    assert.ok(ra && /^\d+$/.test(ra), `Expected numeric Retry-After header, got: ${ra}`);
    const sec = Number(ra);
    assert.ok(sec >= 1 && sec <= maxSec, `Retry-After ${sec} out of range 1..${maxSec}`);
  }

  // --- GROUP A: RISK-01 (CF-Connecting-IP Spoofing across unset / "0" / untrusted "1" / trusted CF edge) ---
  // A1: TRUST_CF_CONNECTING_IP unset (default OFF) -> 10 requests rotating CF-Connecting-IP MUST be capped at 3 under unknown
  db.prepare("DELETE FROM auth_rate_limits WHERE scope_key = 'register:ip:unknown'").run();
  const r1UnsetStatuses = [];
  for (let i = 1; i <= 10; i++) {
    const r = await rawGateReq("/api/auth/register", {
      headers: { "CF-Connecting-IP": `198.51.100.${110 + i}` },
      body: { email: `risk01.unset.${i}@example.test`, password: "StrongPassword123!" },
    });
    r1UnsetStatuses.push(r.status);
    if (r.status === 429) assertGateRetryAfter(r, 300);
  }
  assert.deepEqual(r1UnsetStatuses, [201, 201, 201, 429, 429, 429, 429, 429, 429, 429],
    "RISK-01 A1: Unset TRUST_CF_CONNECTING_IP must ignore rotating CF-Connecting-IP and cap at 3/5m under unknown");
  assert.equal(
    db.prepare("SELECT COUNT(*) AS c FROM auth_rate_limits WHERE scope_key LIKE 'register:ip:198.51.100.11%' OR scope_key LIKE 'register:ip:198.51.100.120'").get().c,
    0,
    "RISK-01 A1: Spoofed CF-Connecting-IP headers must create 0 per-IP buckets when TRUST_CF_CONNECTING_IP is unset"
  );

  // A2: TRUST_CF_CONNECTING_IP="0" -> rotating CF-Connecting-IP ignored and capped at 3 under unknown
  db.prepare("DELETE FROM auth_rate_limits WHERE scope_key = 'register:ip:unknown'").run();
  const r1OffStatuses = [];
  for (let i = 1; i <= 5; i++) {
    const r = await rawGateReq("/api/auth/register", {
      headers: { "CF-Connecting-IP": `198.51.100.${130 + i}` },
      body: { email: `risk01.off.${i}@example.test`, password: "StrongPassword123!" },
      envOverride: { TRUST_CF_CONNECTING_IP: "0" },
    });
    r1OffStatuses.push(r.status);
  }
  assert.deepEqual(r1OffStatuses, [201, 201, 201, 429, 429], "RISK-01 A2: TRUST_CF_CONNECTING_IP='0' must block rotating CF-Connecting-IP");

  // A3: TRUST_CF_CONNECTING_IP="1" WITHOUT Cloudflare runtime request.cf -> STILL untrusted, capped at 3 under unknown
  db.prepare("DELETE FROM auth_rate_limits WHERE scope_key = 'register:ip:unknown'").run();
  const r1UntrustedOnStatuses = [];
  for (let i = 1; i <= 5; i++) {
    const r = await rawGateReq("/api/auth/register", {
      headers: { "CF-Connecting-IP": `198.51.100.${140 + i}` },
      body: { email: `risk01.untrusted1.${i}@example.test`, password: "StrongPassword123!" },
      envOverride: { TRUST_CF_CONNECTING_IP: "1" }, // No cfEdge!
    });
    r1UntrustedOnStatuses.push(r.status);
  }
  assert.deepEqual(r1UntrustedOnStatuses, [201, 201, 201, 429, 429],
    "RISK-01 A3: TRUST_CF_CONNECTING_IP='1' without runtime request.cf edge context must NOT trust CF-Connecting-IP");

  // A4: TRUST_CF_CONNECTING_IP="1" WITH verified Cloudflare runtime request.cf.colo -> trusts canonical IPv4/IPv6
  const cfTrustedReg = await rawGateReq("/api/auth/register", {
    headers: { "CF-Connecting-IP": "2001:0DB8:0000::0099" },
    body: { email: "risk01.cftrusted.1@example.test", password: "StrongPassword123!" },
    envOverride: { TRUST_CF_CONNECTING_IP: "1" },
    cfEdge: { colo: "SGN" },
  });
  assert.equal(cfTrustedReg.status, 201);
  assert.ok(
    db.prepare("SELECT scope_key FROM auth_rate_limits WHERE scope_key = 'register:ip:2001:db8::99'").get(),
    "RISK-01 A4: Trusted Cloudflare edge request must record canonical IPv6 bucket"
  );

  // --- GROUP B: RISK-02 (Concurrent Login Bursts: 12 & 20, DB PBKDF2 & ENV-managed, same IP & rotating IPs, D1 503) ---
  let pbkdf2Calls = 0;
  const origDeriveBits = crypto.subtle.deriveBits.bind(crypto.subtle);
  crypto.subtle.deriveBits = async function (...args) {
    if (args[0]?.name === "PBKDF2") pbkdf2Calls++;
    return await origDeriveBits(...args);
  };
  try {
    // Prepare 2 active DB users with real PBKDF2 hashes
    for (const [uIdx, uIp] of [[1, "203.0.113.151"], [2, "203.0.113.152"]]) {
      const r = await req("/api/auth/register", {
        method: "POST",
        ip: uIp,
        body: { email: `risk02.db.${uIdx}@example.test`, password: "ValidPassword123!" },
      });
      assert.equal(r.status, 201);
      db.prepare("UPDATE users SET email_verified_at = ?, status = 'active' WHERE email = ?")
        .run(new Date().toISOString(), `risk02.db.${uIdx}@example.test`);
    }

    // B1: 12 concurrent wrong-password logins (DB PBKDF2, same email, same IP) -> exactly 5x401, 7x429, PBKDF2 === 5
    pbkdf2Calls = 0;
    const burst12 = await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        req("/api/auth/login", {
          method: "POST",
          ip: "203.0.113.160",
          body: { email: "risk02.db.1@example.test", password: `WrongBurst12!${idx}` },
        })
      )
    );
    assert.equal(burst12.filter(r => r.status === 401).length, 5, "RISK-02 B1: 12-burst DB login must allow exactly 5 attempts");
    const b12_429 = burst12.filter(r => r.status === 429);
    assert.equal(b12_429.length, 7, "RISK-02 B1: 12-burst DB login must reject 7 attempts with 429");
    for (const r of b12_429) assertGateRetryAfter(r, 900);
    assert.equal(pbkdf2Calls, 5, `RISK-02 B1: Actual PBKDF2 executions must be strictly 5, got ${pbkdf2Calls}`);

    // B2: 20 concurrent wrong-password logins (DB PBKDF2, same email, 20 rotating IPs) -> exactly 5x401, 15x429, PBKDF2 === 5
    pbkdf2Calls = 0;
    const burst20Rot = await Promise.all(
      Array.from({ length: 20 }, (_, idx) =>
        req("/api/auth/login", {
          method: "POST",
          ip: `198.51.100.${160 + idx}`,
          body: { email: "risk02.db.2@example.test", password: `WrongBurst20!${idx}` },
        })
      )
    );
    assert.equal(burst20Rot.filter(r => r.status === 401).length, 5, "RISK-02 B2: 20-burst rotating-IP DB login must allow exactly 5 attempts");
    const b20_429 = burst20Rot.filter(r => r.status === 429);
    assert.equal(b20_429.length, 15, "RISK-02 B2: 20-burst rotating-IP DB login must reject 15 attempts with 429");
    for (const r of b20_429) assertGateRetryAfter(r, 900);
    assert.equal(pbkdf2Calls, 5, `RISK-02 B2: Actual PBKDF2 executions under 20-burst rotating IPs must be strictly 5, got ${pbkdf2Calls}`);

    // B3: 20 concurrent wrong-password logins (ENV-managed account, same IP) -> exactly 5x401, 15x429
    db.prepare("DELETE FROM auth_rate_limits WHERE scope_key = 'login:email:editor.mocvi@staging.local'").run();
    const burst20EnvSame = await Promise.all(
      Array.from({ length: 20 }, (_, idx) =>
        req("/api/auth/login", {
          method: "POST",
          ip: "203.0.113.165",
          body: { email: "editor.mocvi@staging.local", password: `WrongEnvSame!${idx}` },
        })
      )
    );
    assert.equal(burst20EnvSame.filter(r => r.status === 401).length, 5, "RISK-02 B3: 20-burst ENV login (same IP) must allow exactly 5");
    const b20EnvSame429 = burst20EnvSame.filter(r => r.status === 429);
    assert.equal(b20EnvSame429.length, 15, "RISK-02 B3: 20-burst ENV login (same IP) must reject 15 with 429");
    for (const r of b20EnvSame429) assertGateRetryAfter(r, 900);

    // B4: 20 concurrent wrong-password logins (ENV-managed account, 20 rotating IPs) -> exactly 5x401, 15x429
    db.prepare("DELETE FROM auth_rate_limits WHERE scope_key = 'login:email:sale2.mocvi@staging.local'").run();
    const burst20EnvRot = await Promise.all(
      Array.from({ length: 20 }, (_, idx) =>
        req("/api/auth/login", {
          method: "POST",
          ip: `198.51.100.${190 + idx}`,
          body: { email: "sale2.mocvi@staging.local", password: `WrongEnvRot!${idx}` },
        })
      )
    );
    assert.equal(burst20EnvRot.filter(r => r.status === 401).length, 5, "RISK-02 B4: 20-burst ENV login (rotating IPs) must allow exactly 5");
    const b20EnvRot429 = burst20EnvRot.filter(r => r.status === 429);
    assert.equal(b20EnvRot429.length, 15, "RISK-02 B4: 20-burst ENV login (rotating IPs) must reject 15 with 429");
    for (const r of b20EnvRot429) assertGateRetryAfter(r, 900);

    // B5: D1 error on auth_rate_limits during concurrent 10-request login burst -> all 503 + Retry-After, 0 PBKDF2 calls
    const failingLoginDb = {
      prepare(sql) {
        if (/auth_rate_limits/i.test(sql)) {
          return {
            bind() {
              const fail = async () => { throw new Error("D1_LOGIN_RL_FAULT"); };
              return { first: fail, all: fail, run: fail };
            },
          };
        }
        return env.DB.prepare(sql);
      },
    };
    pbkdf2Calls = 0;
    const burst503 = await Promise.all(
      Array.from({ length: 10 }, () =>
        req("/api/auth/login", {
          method: "POST",
          ip: "203.0.113.168",
          body: { email: "risk02.db.1@example.test", password: "ValidPassword123!" },
          envOverride: { DB: failingLoginDb },
        })
      )
    );
    for (const r of burst503) {
      assert.equal(r.status, 503, "RISK-02 B5: Login must fail-closed with 503 on D1 rate-limit error");
      assert.equal((await r.json()).code, "RATE_LIMIT_UNAVAILABLE");
      assertGateRetryAfter(r, 120);
    }
    assert.equal(pbkdf2Calls, 0, "RISK-02 B5: Fail-closed 503 must execute 0 PBKDF2 calls");
  } finally {
    crypto.subtle.deriveBits = origDeriveBits;
  }

  // --- GROUP C: Legitimate Login, Shared NAT IP, Partial MFA Policy, No Interleaving Release Bypass ---
  // C1: Normal valid user repeated logins succeed cleanly (completed non-MFA login clears login:email)
  db.prepare("DELETE FROM auth_rate_limits WHERE scope_key = 'login:email:owner.aurasleep@staging.local'").run();
  for (let i = 1; i <= 7; i++) {
    const ok = await req("/api/auth/login", {
      method: "POST",
      ip: "203.0.113.175",
      body: { email: "owner.aurasleep@staging.local", password: env.BESTSELL_OWNER_AURASLEEP_PASSWORD },
    });
    assert.equal(ok.status, 200, `RISK-02 C1: Legitimate completed login #${i} should succeed`);
  }

  // C2: Multiple legitimate clients sharing 1 NAT IP (10 logins on distinct accounts from 1 IP) all succeed
  const sharedAccounts = [
    ["owner.mocvi@staging.local", env.BESTSELL_OWNER_MOCVI_PASSWORD],
    ["owner.aurasleep@staging.local", env.BESTSELL_OWNER_AURASLEEP_PASSWORD],
    ["editor.mocvi@staging.local", env.BESTSELL_EDITOR_MOCVI_PASSWORD],
    ["sale1.mocvi@staging.local", env.BESTSELL_SALE1_MOCVI_PASSWORD],
    ["admin@bestsell.local", env.BESTSELL_PLATFORM_ADMIN_PASSWORD],
  ];
  for (const [em] of sharedAccounts) {
    db.prepare("DELETE FROM auth_rate_limits WHERE scope_key = ?").run("login:email:" + em);
  }
  const sharedBatch1 = await Promise.all(
    sharedAccounts.map(([email, password]) =>
      req("/api/auth/login", { method: "POST", ip: "203.0.113.180", body: { email, password } })
    )
  );
  const sharedBatch2 = await Promise.all(
    sharedAccounts.map(([email, password]) =>
      req("/api/auth/login", { method: "POST", ip: "203.0.113.180", body: { email, password } })
    )
  );
  for (const r of [...sharedBatch1, ...sharedBatch2]) {
    assert.equal(r.status, 200, "RISK-02 C2: Legitimate users sharing one office/NAT IP must succeed");
  }

  // C3: Partial MFA login (valid password, MFA NOT completed) must NOT clear login:email; completing MFA DOES clear it
  const mfaPartialReg = await req("/api/auth/register", {
    method: "POST",
    ip: "203.0.113.181",
    body: { email: "risk02.mfa.partial@example.test", password: "ValidPassword123!" },
  });
  assert.equal(mfaPartialReg.status, 201);
  const mfaPartialSecret = "JBSWY3DPEHPK3PXP";
  db.prepare("UPDATE users SET email_verified_at = ?, status = 'active', mfa_enabled = 1, mfa_secret = ? WHERE email = ?")
    .run(new Date().toISOString(), mfaPartialSecret, "risk02.mfa.partial@example.test");

  let lastChallenge = null;
  for (let i = 1; i <= 5; i++) {
    const s1 = await req("/api/auth/login", {
      method: "POST",
      ip: "203.0.113.182",
      body: { email: "risk02.mfa.partial@example.test", password: "ValidPassword123!" },
    });
    assert.equal(s1.status, 200);
    const j = await s1.json();
    assert.equal(j.mfaRequired, true);
    lastChallenge = j.challengeToken;
  }
  const s1Blocked = await req("/api/auth/login", {
    method: "POST",
    ip: "203.0.113.182",
    body: { email: "risk02.mfa.partial@example.test", password: "ValidPassword123!" },
  });
  assert.equal(s1Blocked.status, 429, "RISK-02 C3: Uncompleted MFA step-1 logins must NOT clear login:email; 6th must hit 429");
  assertGateRetryAfter(s1Blocked, 900);

  // Completing MFA with valid TOTP on the issued challenge clears login:email so legitimate user is not permanently locked
  const mfaCompleteOk = await req("/api/auth/mfa-verify", {
    method: "POST",
    ip: "203.0.113.182",
    body: { challengeToken: lastChallenge, code: await generateTestTotp(mfaPartialSecret) },
  });
  assert.equal(mfaCompleteOk.status, 200, "RISK-02 C3: Completing MFA must succeed");
  const afterMfaLogin = await req("/api/auth/login", {
    method: "POST",
    ip: "203.0.113.182",
    body: { email: "risk02.mfa.partial@example.test", password: "ValidPassword123!" },
  });
  assert.equal(afterMfaLogin.status, 200, "RISK-02 C3: After completing MFA, login:email is cleared (no permanent lockout)");

  // C4: Interleaving valid login + wrong logins on same IP CANNOT decrement or clear login:ip
  const interleaveIp = "203.0.113.185";
  await req("/api/auth/login", { method: "POST", ip: interleaveIp, body: { email: "nonexistent.v1@example.test", password: "WrongPassword1!" } });
  const validInterleave = await req("/api/auth/login", {
    method: "POST",
    ip: interleaveIp,
    body: { email: "owner.mocvi@staging.local", password: env.BESTSELL_OWNER_MOCVI_PASSWORD },
  });
  assert.equal(validInterleave.status, 200);
  await req("/api/auth/login", { method: "POST", ip: interleaveIp, body: { email: "nonexistent.v2@example.test", password: "WrongPassword1!" } });
  const ipRowAfterInterleave = db.prepare("SELECT attempts FROM auth_rate_limits WHERE scope_key = ?").get("login:ip:" + interleaveIp);
  assert.equal(ipRowAfterInterleave?.attempts, 3, "RISK-02 C4: Valid login must NEVER decrement or clear login:ip counter");
}

// =========================================================================
// 25. AUD-004B SECURITY SUITE: Public API Tiered Rate Limiting
//     (Orders, Real Estate Leads & Bookings — 13 Mandatory Cases)
// =========================================================================
{
  function assertPubRetryAfter(res, maxSec = 900) {
    const ra = res.headers.get("Retry-After");
    assert.ok(ra && /^\d+$/.test(ra), `Expected positive integer Retry-After header, got: ${ra}`);
    const sec = Number(ra);
    assert.ok(sec >= 1 && sec <= maxSec, `Retry-After ${sec} out of expected range 1..${maxSec}`);
  }

  async function rawPubReq(path, { headers = {}, body = null, envOverride = null } = {}) {
    const h = {
      Origin: ORIGIN,
      "Content-Type": "application/json",
      "User-Agent": "AUD004B-Public-Test/1.0",
      ...headers,
    };
    return await worker.fetch(
      new Request(ORIGIN + path, {
        method: "POST",
        headers: h,
        body: JSON.stringify(body),
      }),
      envOverride ? { ...env, ...envOverride } : env,
      {}
    );
  }

  // Prepare published RE projects on Tenant A (mocvi-farm) & Tenant B (aurasleep-demo) + Round-Robin SLA on Tenant A
  db.prepare("DELETE FROM auth_rate_limits WHERE scope_key LIKE 'login:%' OR scope_key LIKE 'pub_%'").run();
  const ownerALogin = await req("/api/auth/login", {
    method: "POST",
    ip: "203.0.113.201",
    body: { email: "owner.mocvi@staging.local", password: env.BESTSELL_OWNER_MOCVI_PASSWORD },
  });
  assert.equal(ownerALogin.status, 200);
  const ownerACk = ownerALogin.headers.get("Set-Cookie").split(";")[0];

  const ownerBLogin = await req("/api/auth/login", {
    method: "POST",
    ip: "203.0.113.202",
    body: { email: "owner.aurasleep@staging.local", password: env.BESTSELL_OWNER_AURASLEEP_PASSWORD },
  });
  assert.equal(ownerBLogin.status, 200);
  const ownerBCk = ownerBLogin.headers.get("Set-Cookie").split(";")[0];

  // Ensure mocvi-farm & aurasleep-demo entitlements allow creating fresh test projects + CRM routing
  for (const tid of ["mocvi-farm", "aurasleep-demo"]) {
    db.prepare(
      "INSERT INTO tenant_entitlements (tenant_id, plan_tier, max_premium_projects, allow_crm_routing, updated_at) VALUES (?, 'pro_agency', 20, 1, ?) " +
      "ON CONFLICT (tenant_id) DO UPDATE SET plan_tier = 'pro_agency', max_premium_projects = 20, allow_crm_routing = 1"
    ).run(tid, new Date().toISOString());
  }

  const projARes = await req("/api/re-projects", {
    method: "POST",
    cookie: ownerACk,
    ip: "203.0.113.201",
    body: { project: { slug: "aud4b-proj-a", projectName: "AUD4B Project A" } },
  });
  assert.equal(projARes.status, 201);
  const projAId = (await projARes.json()).projectId;
  assert.equal((await req(`/api/re-projects/${projAId}/publish`, { method: "POST", cookie: ownerACk, ip: "203.0.113.201" })).status, 200);

  const projBookARes = await req("/api/re-projects", {
    method: "POST",
    cookie: ownerACk,
    ip: "203.0.113.201",
    body: { project: { slug: "aud4b-book-a", projectName: "AUD4B Booking Project A" } },
  });
  assert.equal(projBookARes.status, 201);
  const projBookAId = (await projBookARes.json()).projectId;
  assert.equal((await req(`/api/re-projects/${projBookAId}/publish`, { method: "POST", cookie: ownerACk, ip: "203.0.113.201" })).status, 200);

  const projBRes = await req("/api/re-projects", {
    method: "POST",
    cookie: ownerBCk,
    ip: "203.0.113.202",
    body: { project: { slug: "aud4b-proj-b", projectName: "AUD4B Project B" } },
  });
  assert.equal(projBRes.status, 201);
  const projBId = (await projBRes.json()).projectId;
  assert.equal((await req(`/api/re-projects/${projBId}/publish`, { method: "POST", cookie: ownerBCk, ip: "203.0.113.202" })).status, 200);

  // Sync sale1 & sale2 on mocvi-farm and enable Round-Robin SLA so we can verify blocked requests do NOT mutate Round-Robin
  for (const [em, pw] of [
    ["sale1.mocvi@staging.local", env.BESTSELL_SALE1_MOCVI_PASSWORD],
    ["sale2.mocvi@staging.local", env.BESTSELL_SALE2_MOCVI_PASSWORD],
  ]) {
    const lr = await req("/api/auth/login", { method: "POST", ip: "203.0.113.201", body: { email: em, password: pw } });
    assert.equal(lr.status, 200);
  }
  db.prepare(
    "INSERT INTO tenant_routing_settings (tenant_id, auto_assign_mode, sla_minutes, last_assigned_user_id, updated_at) VALUES ('mocvi-farm', 'round_robin', 15, NULL, ?) " +
    "ON CONFLICT (tenant_id) DO UPDATE SET auto_assign_mode = 'round_robin', sla_minutes = 15"
  ).run(new Date().toISOString());

  // --- CASE 1 & 4: Flood Public Orders (per-IP 20/15m, per-phone 5/15m with +84/0 normalization, per-store 200/15m) ---
  const ordersBeforeIpFlood = db.prepare("SELECT COUNT(*) AS c FROM staging_orders WHERE store_id = 'mocvi-farm'").get().c;
  for (let i = 1; i <= 20; i++) {
    const r = await req("/api/public/stores/mocvi-farm/orders", {
      method: "POST",
      ip: "198.51.100.210",
      body: {
        items: [{ sku: "MV-GT-250", qty: 1 }],
        fulfillmentMethod: "pickup",
        customerName: `Buyer IP ${i}`,
        customerPhone: `0911000${String(100 + i)}`,
      },
    });
    assert.equal(r.status, 201, `AUD-004B Order IP #${i}/20 should succeed`);
  }
  const orderIp21 = await req("/api/public/stores/mocvi-farm/orders", {
    method: "POST",
    ip: "198.51.100.210",
    body: {
      items: [{ sku: "MV-GT-250", qty: 1 }],
      fulfillmentMethod: "pickup",
      customerName: "Buyer IP 21 Blocked",
      customerPhone: "0911000999",
    },
  });
  assert.equal(orderIp21.status, 429, "AUD-004B: 21st public order from same IP must return 429");
  assert.equal((await orderIp21.json()).code, "RATE_LIMITED");
  assertPubRetryAfter(orderIp21, 900);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS c FROM staging_orders WHERE store_id = 'mocvi-farm'").get().c,
    ordersBeforeIpFlood + 20,
    "Blocked 21st order must NOT insert into staging_orders"
  );

  // Per-phone tier (5/15m) with rotating IPs & rotating phone formats (+84 vs 0, spaces/dashes) + NO raw PII in scope_key
  const phoneVariants = ["0901 222 333", "+84 901 222 333", "84901222333", "0901-222-333", "0901.222.333"];
  for (let i = 0; i < 5; i++) {
    const r = await req("/api/public/stores/mocvi-farm/orders", {
      method: "POST",
      ip: `198.51.100.${211 + i}`,
      body: {
        items: [{ sku: "MV-GT-250", qty: 1 }],
        fulfillmentMethod: "pickup",
        customerName: `PhoneFmt ${i}`,
        customerPhone: phoneVariants[i],
      },
    });
    assert.equal(r.status, 201, `AUD-004B Order phone variant #${i + 1}/5 should succeed`);
  }
  const orderPhone6 = await req("/api/public/stores/mocvi-farm/orders", {
    method: "POST",
    ip: "198.51.100.219",
    body: {
      items: [{ sku: "MV-GT-250", qty: 1 }],
      fulfillmentMethod: "pickup",
      customerName: "PhoneFmt 6 Blocked",
      customerPhone: "0901222333",
    },
  });
  assert.equal(orderPhone6.status, 429, "AUD-004B: 6th order for same normalized phone across rotating IPs must return 429");
  assertPubRetryAfter(orderPhone6, 900);
  assert.equal(
    db.prepare("SELECT scope_key FROM auth_rate_limits WHERE scope_key LIKE '%0901222333%' OR scope_key LIKE '%901222333%'").get(),
    undefined,
    "AUD-004B: Raw phone PII must NEVER appear in auth_rate_limits.scope_key"
  );

  // --- CASE 6 & 7 (Orders): Tenant isolation on IP, phone, and store ceiling (200/15m) ---
  // Exhaust Tenant A (mocvi-farm) store ceiling at boundary 199 -> 200th 201, 201st 429
  db.prepare("UPDATE auth_rate_limits SET attempts = 199, blocked_until = NULL WHERE scope_key = 'pub_order:store:mocvi-farm'").run();
  const orderStore200 = await req("/api/public/stores/mocvi-farm/orders", {
    method: "POST",
    ip: "198.51.100.220",
    body: { items: [{ sku: "MV-GT-250", qty: 1 }], fulfillmentMethod: "pickup", customerPhone: "0902000200" },
  });
  assert.equal(orderStore200.status, 201, "200th order for mocvi-farm should succeed");
  const orderStore201 = await req("/api/public/stores/mocvi-farm/orders", {
    method: "POST",
    ip: "198.51.100.221",
    body: { items: [{ sku: "MV-GT-250", qty: 1 }], fulfillmentMethod: "pickup", customerPhone: "0902000201" },
  });
  assert.equal(orderStore201.status, 429, "201st order for mocvi-farm must hit store ceiling 429");
  assertPubRetryAfter(orderStore201, 900);

  // Tenant B (aurasleep-demo) MUST remain 100% unaffected from SAME blocked IP (198.51.100.210) AND SAME blocked phone (0901222333)!
  const tenantBOrderOk = await req("/api/public/stores/aurasleep-demo/orders", {
    method: "POST",
    ip: "198.51.100.210", // Blocked on mocvi-farm!
    body: {
      items: [{ sku: "AS-GOI-STD", qty: 1 }],
      fulfillmentMethod: "pickup",
      customerName: "Tenant B Buyer",
      customerPhone: "0901222333", // Blocked on mocvi-farm!
    },
  });
  assert.equal(tenantBOrderOk.status, 201, "AUD-004B Case 6/7: Tenant A IP+phone+store lockout must NEVER block Tenant B orders");

  // --- CASE 2, 4, 9: Flood Public Leads (per-IP 15/15m incl. slug/projectId aliasing, per-phone 5/15m, per-store 150/15m, Round-Robin untouched) ---
  for (let i = 1; i <= 15; i++) {
    // Alternate slug vs projectId to verify canonical key prevents doubling quota!
    const targetPath = i % 2 === 0
      ? `/api/public/re-projects/mocvi-farm/${projAId}/leads`
      : "/api/public/re-projects/mocvi-farm/aud4b-proj-a/leads";
    const r = await req(targetPath, {
      method: "POST",
      ip: "198.51.100.225",
      body: { name: `Lead IP ${i}`, phone: `0922000${String(100 + i)}`, interest: "2PN" },
    });
    assert.equal(r.status, 201, `AUD-004B Lead IP #${i}/15 should succeed`);
  }
  const leadsCountBeforeBlock = db.prepare("SELECT COUNT(*) AS c FROM re_leads WHERE store_id = 'mocvi-farm'").get().c;
  const dealsCountBeforeBlock = db.prepare("SELECT COUNT(*) AS c FROM deals WHERE tenant_id = 'mocvi-farm'").get().c;
  const rrPtrBeforeBlock = db.prepare("SELECT last_assigned_user_id, updated_at FROM tenant_routing_settings WHERE tenant_id = 'mocvi-farm'").get();
  assert.ok(rrPtrBeforeBlock?.last_assigned_user_id, "Round-Robin must have assigned an agent before rate-limit block");

  const leadIp16 = await req("/api/public/re-projects/mocvi-farm/aud4b-proj-a/leads", {
    method: "POST",
    ip: "198.51.100.225",
    body: { name: "Lead IP 16 Blocked", phone: "0922000999", interest: "2PN" },
  });
  assert.equal(leadIp16.status, 429, "AUD-004B: 16th public lead from same IP (even mixing slug & projectId) must return 429");
  assertPubRetryAfter(leadIp16, 900);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM re_leads WHERE store_id = 'mocvi-farm'").get().c, leadsCountBeforeBlock, "Blocked lead must create 0 re_leads");
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM deals WHERE tenant_id = 'mocvi-farm'").get().c, dealsCountBeforeBlock, "Blocked lead must create 0 deals");
  assert.deepEqual(
    db.prepare("SELECT last_assigned_user_id, updated_at FROM tenant_routing_settings WHERE tenant_id = 'mocvi-farm'").get(),
    rrPtrBeforeBlock,
    "AUD-004B Case 9: Blocked lead must NOT mutate Round-Robin SLA pointer or updated_at"
  );

  // Per-phone tier on Leads (5/15m across rotating IPs) + Tenant B isolation for same phone & IP
  for (let i = 1; i <= 5; i++) {
    const r = await req("/api/public/re-projects/mocvi-farm/aud4b-proj-a/leads", {
      method: "POST",
      ip: `198.51.100.${230 + i}`,
      body: { name: `Lead Phone ${i}`, phone: i % 2 === 0 ? "+84 933 444 555" : "0933 444 555" },
    });
    assert.equal(r.status, 201);
  }
  const leadPhone6 = await req("/api/public/re-projects/mocvi-farm/aud4b-proj-a/leads", {
    method: "POST",
    ip: "198.51.100.239",
    body: { name: "Lead Phone 6 Blocked", phone: "0933444555" },
  });
  assert.equal(leadPhone6.status, 429, "AUD-004B: 6th lead for same phone must return 429");
  assertPubRetryAfter(leadPhone6, 900);
  assert.equal(
    db.prepare("SELECT scope_key FROM auth_rate_limits WHERE scope_key LIKE '%0933444555%' OR scope_key LIKE '%933444555%'").get(),
    undefined,
    "Raw lead phone PII must NEVER appear in auth_rate_limits"
  );

  // Exhaust Tenant A store ceiling (150/15m) -> 150th 201, 151st 429; Tenant B STILL succeeds with SAME IP & SAME phone!
  db.prepare("UPDATE auth_rate_limits SET attempts = 149, blocked_until = NULL WHERE scope_key = 'pub_re:store:mocvi-farm'").run();
  const leadStore150 = await req("/api/public/re-projects/mocvi-farm/aud4b-proj-a/leads", {
    method: "POST",
    ip: "198.51.100.240",
    body: { name: "Lead Store 150", phone: "0944000150" },
  });
  assert.equal(leadStore150.status, 201);
  const leadStore151 = await req("/api/public/re-projects/mocvi-farm/aud4b-proj-a/leads", {
    method: "POST",
    ip: "198.51.100.241",
    body: { name: "Lead Store 151 Blocked", phone: "0944000151" },
  });
  assert.equal(leadStore151.status, 429, "151st lead/booking for mocvi-farm must hit store ceiling 429");
  assertPubRetryAfter(leadStore151, 900);

  const tenantBLeadOk = await req("/api/public/re-projects/aurasleep-demo/aud4b-proj-b/leads", {
    method: "POST",
    ip: "198.51.100.225", // Blocked on mocvi-farm!
    body: { name: "Tenant B Lead", phone: "0933444555" }, // Blocked on mocvi-farm!
  });
  assert.equal(tenantBLeadOk.status, 201, "AUD-004B Case 6/7: Tenant A lead lockout must NEVER block Tenant B leads");

  // --- CASE 3 & 9: Flood Public Bookings (per-phone 5/15m, zero bookings/leads/deals/RR created on block) ---
  db.prepare("DELETE FROM auth_rate_limits WHERE scope_key = 'pub_re:store:mocvi-farm'").run();
  for (let i = 1; i <= 5; i++) {
    const r = await req("/api/public/re-projects/mocvi-farm/aud4b-book-a/bookings", {
      method: "POST",
      ip: `198.51.100.${242 + i}`,
      body: {
        name: `Booker ${i}`,
        phone: "0955 666 777",
        scheduled_at: "2026-12-01T09:30:00+07:00",
      },
    });
    assert.equal(r.status, 201, `AUD-004B Booking #${i}/5 should succeed`);
  }
  const bookingsBeforeBlock = db.prepare("SELECT COUNT(*) AS c FROM bookings WHERE tenant_id = 'mocvi-farm'").get().c;
  const leadsBeforeBookBlock = db.prepare("SELECT COUNT(*) AS c FROM re_leads WHERE store_id = 'mocvi-farm'").get().c;
  const dealsBeforeBookBlock = db.prepare("SELECT COUNT(*) AS c FROM deals WHERE tenant_id = 'mocvi-farm'").get().c;
  const rrBeforeBookBlock = db.prepare("SELECT last_assigned_user_id, updated_at FROM tenant_routing_settings WHERE tenant_id = 'mocvi-farm'").get();

  const bookingPhone6 = await req("/api/public/re-projects/mocvi-farm/aud4b-book-a/bookings", {
    method: "POST",
    ip: "198.51.100.249",
    body: {
      name: "Booker 6 Blocked",
      phone: "+84 955 666 777",
      scheduled_at: "2026-12-01T10:30:00+07:00",
    },
  });
  assert.equal(bookingPhone6.status, 429, "AUD-004B Case 3: 6th booking for same normalized phone must return 429");
  assertPubRetryAfter(bookingPhone6, 900);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM bookings WHERE tenant_id = 'mocvi-farm'").get().c, bookingsBeforeBlock, "Blocked booking must create 0 bookings");
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM re_leads WHERE store_id = 'mocvi-farm'").get().c, leadsBeforeBookBlock, "Blocked booking must create 0 re_leads");
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM deals WHERE tenant_id = 'mocvi-farm'").get().c, dealsBeforeBookBlock, "Blocked booking must create 0 deals");
  assert.deepEqual(
    db.prepare("SELECT last_assigned_user_id, updated_at FROM tenant_routing_settings WHERE tenant_id = 'mocvi-farm'").get(),
    rrBeforeBookBlock,
    "Blocked booking must NOT mutate Round-Robin SLA pointer or updated_at"
  );

  // --- CASE 5: D1 error on auth_rate_limits -> 503 RATE_LIMIT_UNAVAILABLE + Retry-After, 0 writes across all 3 endpoints ---
  const failingPubDb = {
    prepare(sql) {
      if (/auth_rate_limits/i.test(sql)) {
        return {
          bind() {
            const fail = async () => { throw new Error("D1_PUBLIC_RL_FAULT"); };
            return { first: fail, all: fail, run: fail };
          },
        };
      }
      return env.DB.prepare(sql);
    },
  };
  const ordCnt503 = db.prepare("SELECT COUNT(*) AS c FROM staging_orders").get().c;
  const leadCnt503 = db.prepare("SELECT COUNT(*) AS c FROM re_leads").get().c;
  const dealCnt503 = db.prepare("SELECT COUNT(*) AS c FROM deals").get().c;
  const bookCnt503 = db.prepare("SELECT COUNT(*) AS c FROM bookings").get().c;

  for (const [ep, payload] of [
    ["/api/public/stores/aurasleep-demo/orders", { items: [{ sku: "AS-GOI-STD", qty: 1 }], fulfillmentMethod: "pickup", customerPhone: "0966000111" }],
    ["/api/public/re-projects/aurasleep-demo/aud4b-proj-b/leads", { name: "Fail503 Lead", phone: "0966000222" }],
    ["/api/public/re-projects/aurasleep-demo/aud4b-proj-b/bookings", { name: "Fail503 Book", phone: "0966000333", scheduled_at: "2026-12-02T09:00:00+07:00" }],
  ]) {
    const r = await req(ep, { method: "POST", ip: "203.0.113.215", body: payload, envOverride: { DB: failingPubDb } });
    assert.equal(r.status, 503, `AUD-004B Case 5: ${ep} must fail-closed with 503 when D1 rate-limit table errors`);
    assert.equal((await r.json()).code, "RATE_LIMIT_UNAVAILABLE");
    assertPubRetryAfter(r, 120);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM staging_orders").get().c, ordCnt503);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM re_leads").get().c, leadCnt503);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM deals").get().c, dealCnt503);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM bookings").get().c, bookCnt503);

  // --- CASE 8: Spoofing X-Forwarded-For & CF-Connecting-IP (untrusted) CANNOT bypass public rate limits; logs warning ---
  db.prepare("DELETE FROM auth_rate_limits WHERE scope_key LIKE 'pub_order:ip:aurasleep-demo:%'").run();
  const spoofPubStatuses = [];
  for (let i = 1; i <= 12; i++) {
    const r = await rawPubReq("/api/public/stores/aurasleep-demo/orders", {
      headers: {
        "X-Forwarded-For": `10.50.0.${i}`,
        "CF-Connecting-IP": `198.51.100.${10 + i}`, // TRUST_CF_CONNECTING_IP is unset -> MUST be ignored!
      },
      body: {
        items: [{ sku: "AS-GOI-STD", qty: 1 }],
        fulfillmentMethod: "pickup",
        customerName: `Spoof ${i}`,
        customerPhone: `0977000${String(100 + i)}`,
      },
    });
    spoofPubStatuses.push(r.status);
    if (r.status === 429) assertPubRetryAfter(r, 300);
  }
  assert.deepEqual(
    spoofPubStatuses,
    [201, 201, 201, 201, 201, 201, 201, 201, 201, 201, 429, 429],
    "AUD-004B Case 8: Spoofing XFF & CF-Connecting-IP without trust must cap at 10/5m under unknown"
  );
  assert.equal(
    db.prepare("SELECT scope_key FROM auth_rate_limits WHERE scope_key LIKE 'pub_order:ip:aurasleep-demo:127.0.0.1%' OR scope_key LIKE 'pub_order:ip:aurasleep-demo:10.50.%'").get(),
    undefined,
    "Spoofed IPs and 127.0.0.1 must NEVER appear in public order rate-limit keys"
  );
  assert.ok(
    db.prepare("SELECT id FROM auth_audit_logs WHERE event_type = 'PUBLIC_UNKNOWN_IP_RATE_LIMITED' AND store_id = 'aurasleep-demo'").get(),
    "AUD-004B Section III: Unknown IP public rate-limit hit must emit operational warning audit event"
  );

  // --- CASE 10: Shared NAT IP allows multiple legitimate buyers under threshold ---
  const natOrders = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      req("/api/public/stores/aurasleep-demo/orders", {
        method: "POST",
        ip: "203.0.113.220", // Shared office/4G NAT IP
        body: {
          items: [{ sku: "AS-GOI-STD", qty: 1 }],
          fulfillmentMethod: "pickup",
          customerName: `NAT Buyer ${i}`,
          customerPhone: `0981000${String(200 + i)}`,
        },
      })
    )
  );
  assert.equal(natOrders.filter(r => r.status === 201).length, 10, "AUD-004B Case 10: 10 legitimate buyers sharing 1 NAT IP must all succeed");

  const natLeads = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      req("/api/public/re-projects/aurasleep-demo/aud4b-proj-b/leads", {
        method: "POST",
        ip: "203.0.113.221",
        body: { name: `NAT Lead ${i}`, phone: `0982000${String(200 + i)}` },
      })
    )
  );
  assert.equal(natLeads.filter(r => r.status === 201).length, 8, "AUD-004B Case 10: 8 legitimate leads sharing 1 NAT IP must all succeed");

  // --- CASE 11: Concurrent bursts NEVER exceed threshold (zero lost updates on Orders & Bookings) ---
  const ordCntBurst = db.prepare("SELECT COUNT(*) AS c FROM staging_orders WHERE store_id = 'aurasleep-demo'").get().c;
  const orderBurst = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      req("/api/public/stores/aurasleep-demo/orders", {
        method: "POST",
        ip: `203.0.113.${230 + i}`, // 10 distinct IPs, SAME phone!
        body: {
          items: [{ sku: "AS-GOI-STD", qty: 1 }],
          fulfillmentMethod: "pickup",
          customerName: `BurstOrd ${i}`,
          customerPhone: "0988 111 222",
        },
      })
    )
  );
  assert.equal(orderBurst.filter(r => r.status === 201).length, 5, "AUD-004B Case 11: Concurrent 10-order phone burst must allow exactly 5");
  const orderBurst429 = orderBurst.filter(r => r.status === 429);
  assert.equal(orderBurst429.length, 5, "AUD-004B Case 11: Concurrent 10-order phone burst must reject exactly 5 with 429");
  for (const r of orderBurst429) assertPubRetryAfter(r, 900);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM staging_orders WHERE store_id = 'aurasleep-demo'").get().c, ordCntBurst + 5);

  const bookCntBurst = db.prepare("SELECT COUNT(*) AS c FROM bookings WHERE tenant_id = 'aurasleep-demo'").get().c;
  const dealCntBurst = db.prepare("SELECT COUNT(*) AS c FROM deals WHERE tenant_id = 'aurasleep-demo'").get().c;
  const bookBurst = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      req("/api/public/re-projects/aurasleep-demo/aud4b-proj-b/bookings", {
        method: "POST",
        ip: `203.0.113.${240 + i}`, // 10 distinct IPs, SAME phone!
        body: {
          name: `BurstBook ${i}`,
          phone: "0989 333 444",
          scheduled_at: "2026-12-03T14:00:00+07:00",
        },
      })
    )
  );
  assert.equal(bookBurst.filter(r => r.status === 201).length, 5, "AUD-004B Case 11: Concurrent 10-booking phone burst must allow exactly 5");
  const bookBurst429 = bookBurst.filter(r => r.status === 429);
  assert.equal(bookBurst429.length, 5, "AUD-004B Case 11: Concurrent 10-booking phone burst must reject exactly 5 with 429");
  for (const r of bookBurst429) assertPubRetryAfter(r, 900);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM bookings WHERE tenant_id = 'aurasleep-demo'").get().c, bookCntBurst + 5);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM deals WHERE tenant_id = 'aurasleep-demo'").get().c, dealCntBurst + 5);
}

// =========================================================================
// REGISTER-STORE-CLAIM-GUARD: Prevent self-serve registration from hijacking
// existing / legacy / sample store_ids, with atomic db.batch rollback
// =========================================================================
{
  const regIp = (n) => `198.51.100.${n}`;
  const strongPwd = "GuardPass!2026";
  const countUsers = () => db.prepare("SELECT COUNT(*) AS c FROM users").get().c;
  const countMems = () => db.prepare("SELECT COUNT(*) AS c FROM store_memberships").get().c;
  const countOutbox = (toEmail) => db.prepare("SELECT COUNT(*) AS c FROM auth_email_outbox WHERE to_email = ?").get(toEmail).c;

  // 1. Fresh storeSlug registration succeeds (201)
  const rFresh = await req("/api/auth/register", {
    method: "POST",
    ip: regIp(10),
    body: {
      email: "owner1.guard@example.com",
      password: strongPwd,
      alias: "Owner One",
      storeName: "Guard Fresh Shop",
      storeSlug: "guard-fresh-shop",
    },
  });
  assert.equal(rFresh.status, 201, "Fresh storeSlug registration must return 201");
  const dFresh = await rFresh.json();
  assert.equal(dFresh.storeId, "guard-fresh-shop");
  assert.equal(countOutbox("owner1.guard@example.com"), 1);

  // 2. Duplicate exact storeSlug -> 409 STORE_SLUG_TAKEN, 0 new users, 0 new memberships, 0 email
  const uBeforeDup = countUsers();
  const mBeforeDup = countMems();
  const rDup = await req("/api/auth/register", {
    method: "POST",
    ip: regIp(11),
    body: {
      email: "attacker1.guard@example.com",
      password: strongPwd,
      alias: "Attacker One",
      storeName: "Hijack Shop",
      storeSlug: "guard-fresh-shop",
    },
  });
  assert.equal(rDup.status, 409, "Duplicate storeSlug must return 409");
  assert.equal((await rDup.json()).code, "STORE_SLUG_TAKEN");
  assert.equal(countUsers(), uBeforeDup, "Rejected duplicate storeSlug must not leave orphan user");
  assert.equal(countMems(), mBeforeDup, "Rejected duplicate storeSlug must not insert membership");
  assert.equal(countOutbox("attacker1.guard@example.com"), 0, "Rejected duplicate must not send verification email");

  // 3. Case-variant storeSlug -> 409 STORE_SLUG_TAKEN, 0 new users/memberships
  const rCase = await req("/api/auth/register", {
    method: "POST",
    ip: regIp(12),
    body: {
      email: "attacker2.guard@example.com",
      password: strongPwd,
      alias: "Attacker Two",
      storeName: "Hijack Case",
      storeSlug: "Guard-Fresh-Shop",
    },
  });
  assert.equal(rCase.status, 409, "Case-variant storeSlug must return 409");
  assert.equal((await rCase.json()).code, "STORE_SLUG_TAKEN");
  assert.equal(countUsers(), uBeforeDup);
  assert.equal(countMems(), mBeforeDup);

  // 4. Existing store_id with ANY role/status (e.g. revoked sales_agent) -> 409 STORE_SLUG_TAKEN
  db.prepare(
    "INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, invited_by, created_at) " +
    "VALUES ('mem-revoked-guard', 'usr-revoked-guard', 'Taken-Revoked-Shop', 'Revoked Shop', 'sales_agent', 'revoked', 'seed', '2026-12-23T00:00:00Z')"
  ).run();
  const uBeforeRev = countUsers();
  const mBeforeRev = countMems();
  const rRev = await req("/api/auth/register", {
    method: "POST",
    ip: regIp(13),
    body: {
      email: "attacker3.guard@example.com",
      password: strongPwd,
      alias: "Attacker Three",
      storeName: "Claim Revoked",
      storeSlug: "taken-revoked-shop",
    },
  });
  assert.equal(rRev.status, 409, "storeSlug matching revoked/non-owner membership must return 409");
  assert.equal((await rRev.json()).code, "STORE_SLUG_TAKEN");
  assert.equal(countUsers(), uBeforeRev);
  assert.equal(countMems(), mBeforeRev);

  // 5. Legacy compat, ACCOUNT_DEFS & LEGACY_PRO_FIXTURE_TENANTS reserved storeIds -> 409 STORE_SLUG_TAKEN (never silent fallback)
  for (const [idx, reservedSlug] of ["shophongto", "ShopHongTo", "thao-rita", "mocvi-farm", "aurasleep-demo", "bestsell-platform", "lan-anh-realty", "Lan-Anh-Realty"].entries()) {
    const uPre = countUsers();
    const mPre = countMems();
    const rRes = await req("/api/auth/register", {
      method: "POST",
      ip: regIp(20 + idx),
      body: {
        email: `attacker.res.${idx}@example.com`,
        password: strongPwd,
        alias: "Attacker Reserved",
        storeName: "Hijack Reserved",
        storeSlug: reservedSlug,
      },
    });
    assert.equal(rRes.status, 409, `Reserved/legacy storeSlug '${reservedSlug}' must return 409`);
    assert.equal((await rRes.json()).code, "STORE_SLUG_TAKEN");
    assert.equal(countUsers(), uPre);
    assert.equal(countMems(), mPre);
  }

  // 6a. Concurrent race (Promise.all) for same new storeSlug -> exactly one 201 and one 409, 1 user & 1 membership
  const uBeforeConc = countUsers();
  const mBeforeConc = countMems();
  const [c1, c2] = await Promise.all([
    req("/api/auth/register", {
      method: "POST",
      ip: regIp(30),
      body: { email: "race1.guard@example.com", password: strongPwd, alias: "Race 1", storeName: "Race Shop", storeSlug: "concurrent-race-shop" },
    }),
    req("/api/auth/register", {
      method: "POST",
      ip: regIp(31),
      body: { email: "race2.guard@example.com", password: strongPwd, alias: "Race 2", storeName: "Race Shop", storeSlug: "concurrent-race-shop" },
    }),
  ]);
  const concStatuses = [c1.status, c2.status].sort((a, b) => a - b);
  assert.deepEqual(concStatuses, [201, 409], "Concurrent register for same storeSlug must yield exactly one 201 and one 409");
  assert.equal(countUsers(), uBeforeConc + 1, "Concurrent register must create exactly 1 user");
  assert.equal(countMems(), mBeforeConc + 1, "Concurrent register must create exactly 1 membership");
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM store_memberships WHERE LOWER(store_id) = 'concurrent-race-shop'").get().c, 1);

  // 6b. Pre-batch TOCTOU race simulation: competing row inserted AFTER pre-check, right BEFORE db.batch -> atomic rollback (0 orphan users, 409)
  db.prepare(
    "INSERT INTO users (id, email, alias, phone, organization_name, password_hash, platform_role, email_verified_at, mfa_enabled, status, created_at, updated_at) " +
    "VALUES ('usr-toctou-winner', 'toctou.winner@example.com', 'Winner', '', 'Winner Shop', 'x', 'user', NULL, 0, 'pending_verification', '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z')"
  ).run();
  const uBeforeRace = countUsers();
  const mBeforeRace = countMems();
  let injectedRace = false;
  const raceDb = {
    prepare: (...args) => env.DB.prepare(...args),
    async batch(stmts) {
      if (!injectedRace && stmts.length === 4) {
        injectedRace = true;
        db.prepare(
          "INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, invited_by, created_at) " +
          "VALUES ('mem-toctou-winner', 'usr-toctou-winner', 'toctou-race-shop', 'Winner Shop', 'tenant_owner', 'active', 'self_register', '2026-12-23T00:00:00Z')"
        ).run();
      }
      return await env.DB.batch(stmts);
    },
  };
  const rToctou = await req("/api/auth/register", {
    method: "POST",
    ip: regIp(32),
    body: {
      email: "toctou.loser@example.com",
      password: strongPwd,
      alias: "Loser",
      storeName: "Loser Shop",
      storeSlug: "toctou-race-shop",
    },
    envOverride: { DB: raceDb },
  });
  assert.equal(rToctou.status, 409, "TOCTOU pre-batch race must roll back and return 409");
  assert.equal((await rToctou.json()).code, "STORE_SLUG_TAKEN");
  assert.equal(countUsers(), uBeforeRace, "TOCTOU race rollback must leave 0 orphan users");
  assert.equal(countMems(), mBeforeRace + 1, "TOCTOU race must contain only the winner membership");
  assert.equal(countOutbox("toctou.loser@example.com"), 0, "TOCTOU loser must not receive verification email");

  // 7. Auto-generated store-<8> (no storeSlug supplied) -> 201
  const rAuto = await req("/api/auth/register", {
    method: "POST",
    ip: regIp(33),
    body: { email: "autogen.guard@example.com", password: strongPwd, alias: "Auto Owner", storeName: "Auto Shop" },
  });
  assert.equal(rAuto.status, 201, "Auto-generated storeSlug registration must return 201");
  const dAuto = await rAuto.json();
  assert.match(dAuto.storeId, /^store-[a-f0-9]{8}$/);

  // 8. Round 2: Isolated empty DB checks — lan-anh-realty + EVERY SINGLE ONE of the 26 durable business tables + forced 0-row insert rollback
  {
    const mkIsoDb = () => {
      const d = new DatabaseSync(":memory:");
      d.exec("PRAGMA foreign_keys = ON;");
      for (const { tag } of journal.entries) {
        d.exec(readFileSync(join(drizzleDir, tag + ".sql"), "utf8"));
      }
      return d;
    };
    const isoReg = async (isoDb, ip, email, storeSlug, dbWrapper = null) => {
      const adapter = dbWrapper || createSqliteD1Adapter(isoDb);
      return await worker.fetch(new Request(`${ORIGIN}/api/auth/register`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Content-Type": "application/json", "User-Agent": "GuardR2/1.0" },
        body: JSON.stringify({ email, password: strongPwd, alias: "R2 Tester", storeName: "R2 Shop", storeSlug }),
      }), { ...env, DB: adapter, __LOCAL_TEST_CLIENT_IP_RESOLVER: () => ip }, {});
    };

    // 8a. lan-anh-realty on completely empty DB -> 409, 0 users, 0 memberships, 0 emails
    const emptyDb = mkIsoDb();
    const rLanAnh = await isoReg(emptyDb, regIp(40), "lananh.claim@example.com", "lan-anh-realty");
    assert.equal(rLanAnh.status, 409, "lan-anh-realty on empty DB must return 409");
    assert.equal((await rLanAnh.json()).code, "STORE_SLUG_TAKEN");
    assert.equal(emptyDb.prepare("SELECT COUNT(*) AS c FROM users").get().c, 0);
    assert.equal(emptyDb.prepare("SELECT COUNT(*) AS c FROM store_memberships").get().c, 0);
    assert.equal(emptyDb.prepare("SELECT COUNT(*) AS c FROM auth_email_outbox").get().c, 0);

    // 8b. Forced 0-row insert inside batch -> verifyInsertedStmt aborts transaction, 0 orphan users
    const baseAdapter = createSqliteD1Adapter(emptyDb);
    const forcedZeroDb = {
      prepare: (...args) => baseAdapter.prepare(...args),
      async batch(stmts) {
        if (stmts.length === 4) {
          const noopGuard = baseAdapter.prepare("SELECT 1");
          const zeroMemInsert = baseAdapter.prepare("INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, invited_by, created_at) SELECT 'x','x','x','x','tenant_owner','active','x','x' WHERE 1 = 0");
          return await baseAdapter.batch([noopGuard, stmts[1], zeroMemInsert, stmts[3]]);
        }
        return await baseAdapter.batch(stmts);
      },
    };
    const rForcedZero = await isoReg(emptyDb, regIp(41), "forced.zero@example.com", "forced-zero-shop", forcedZeroDb);
    assert.equal(rForcedZero.status, 409, "Forced 0-row membership insert must abort batch and return 409");
    assert.equal((await rForcedZero.json()).code, "STORE_SLUG_TAKEN");
    assert.equal(emptyDb.prepare("SELECT COUNT(*) AS c FROM users").get().c, 0, "Forced 0-row abort must leave 0 orphan users");
    assert.equal(emptyDb.prepare("SELECT COUNT(*) AS c FROM store_memberships").get().c, 0);
    assert.equal(emptyDb.prepare("SELECT COUNT(*) AS c FROM auth_email_outbox").get().c, 0);
    emptyDb.close();

    // 8c. Per-table isolation test for ALL 26 durable business tables (each tested with 0 store_memberships for the target slug)
    const ts = "2026-12-23T00:00:00.000Z";
    const seedFkParents = (d) => {
      d.prepare("INSERT INTO re_projects (store_id, slug, draft_json, updated_at, project_id, site_id) VALUES ('fk-parent-other', 'parent-slug', '{}', ?, 'pid-parent-01', 'sid-parent-01')").run(ts);
      d.prepare("INSERT INTO deals (id, tenant_id, project_id, customer_name, created_at, updated_at) VALUES ('deal-parent-01', 'fk-parent-other', 'pid-parent-01', 'Parent', ?, ?)").run(ts, ts);
      d.prepare("INSERT INTO media_assets (id, tenant_id, title, mime_type, size_bytes, data_base64, created_by, created_at) VALUES ('media-parent-01', 'fk-parent-other', 'Parent', 'image/png', 4, 'AAAA', 'sys', ?)").run(ts);
      d.prepare("INSERT INTO glp_pages (id, store_id, slug, title, theme_id, draft_json, updated_at) VALUES ('glp-parent-01', 'fk-parent-other', 'p-slug', 'Parent', 't1', '{}', ?)").run(ts);
    };
    const tableSeeders = [
      ["store_memberships", (d, sid) => d.prepare("INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, invited_by, created_at) VALUES ('m1','u-ext',?,'S','sales_agent','revoked','s',?)").run(sid, ts)],
      ["site_domains", (d, sid) => d.prepare("INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, created_at, updated_at) VALUES ('d1.bestsell.vn','site-1',?,'tok','pending','pending',0,?,?,?)").run(sid, ts, ts, ts)],
      ["reserved_subdomains", (d, sid) => d.prepare("INSERT INTO reserved_subdomains (label, category, assigned_tenant_id, updated_by, updated_at) VALUES ('res-lbl', 'premium', ?, 'sys', ?)").run(sid, ts)],
      ["tenant_entitlements", (d, sid) => d.prepare("INSERT INTO tenant_entitlements (tenant_id, updated_at) VALUES (?, ?)").run(sid, ts)],
      ["plan_credit_periods", (d, sid) => d.prepare("INSERT INTO plan_credit_periods (tenant_id, period_ym, granted_allowance) VALUES (?, '2026-12', 100)").run(sid)],
      ["billing_invoices", (d, sid) => d.prepare("INSERT INTO billing_invoices (id, tenant_id, user_email, amount_vnd, transfer_code, qr_url, created_at, updated_at) VALUES ('inv1',?,'a@b.vn',1000,'TC1','https://qr',?,?)").run(sid, ts, ts)],
      ["tenant_credit_balances", (d, sid) => d.prepare("INSERT INTO tenant_credit_balances (tenant_id, updated_at) VALUES (?, ?)").run(sid, ts)],
      ["tenant_store_settings", (d, sid) => d.prepare("INSERT INTO tenant_store_settings (store_id, store_name, updated_at) VALUES (?, 'S', ?)").run(sid, ts)],
      ["tenant_categories", (d, sid) => d.prepare("INSERT INTO tenant_categories (id, store_id, name, slug, created_at, updated_at) VALUES ('c1',?,'Cat','cat',?,?)").run(sid, ts, ts)],
      ["tenant_products", (d, sid) => d.prepare("INSERT INTO tenant_products (id, store_id, name, slug, created_at, updated_at) VALUES ('p1',?,'Prod','prod',?,?)").run(sid, ts, ts)],
      ["inventory_ledgers", (d, sid) => d.prepare("INSERT INTO inventory_ledgers (id, store_id, sku, qty_change, running_stock, created_at) VALUES ('il1',?,'SKU1',1,1,?)").run(sid, ts)],
      ["tenant_payment_settings", (d, sid) => d.prepare("INSERT INTO tenant_payment_settings (store_id, updated_at) VALUES (?, ?)").run(sid, ts)],
      ["staging_orders", (d, sid) => d.prepare("INSERT INTO staging_orders (id, order_code, store_id, store_name, total_vnd, total_qty, items_json, customer_name, customer_phone, created_at) VALUES (1,'OC1',?,'S',1000,1,'[]','C','090',?)").run(sid, ts)],
      ["staging_order_payment_snapshots", (d, sid) => d.prepare("INSERT INTO staging_order_payment_snapshots (order_code, store_id, payment_method, created_at) VALUES ('OC1',?,'COD',?)").run(sid, ts)],
      ["staging_studio_pages", (d, sid) => d.prepare("INSERT INTO staging_studio_pages (store_id, page_key, revision_kind, blocks_json, updated_at) VALUES (?,'home','draft','[]',?)").run(sid, ts)],
      ["staging_studio_backups", (d, sid) => d.prepare("INSERT INTO staging_studio_backups (id, store_id, page_key, trigger_type, label, blocks_json, created_at) VALUES ('bk1',?,'home','manual','L','[]',?)").run(sid, ts)],
      ["re_projects", (d, sid) => d.prepare("INSERT INTO re_projects (store_id, slug, draft_json, updated_at) VALUES (?,'re-s','{}',?)").run(sid, ts)],
      ["re_leads", (d, sid) => {
        // re_leads FK requires (store_id, slug) in re_projects; temporarily disable FK so ONLY re_leads owns sid!
        d.exec("PRAGMA foreign_keys = OFF;");
        d.prepare("INSERT INTO re_leads (id, store_id, slug, name, phone, created_at) VALUES ('rl1',?,'re-s','N','090',?)").run(sid, ts);
        d.exec("PRAGMA foreign_keys = ON;");
      }],
      ["deals", (d, sid) => { seedFkParents(d); d.prepare("INSERT INTO deals (id, tenant_id, project_id, customer_name, created_at, updated_at) VALUES ('d1',?,'pid-parent-01','C',?,?)").run(sid, ts, ts); }],
      ["quotes", (d, sid) => { seedFkParents(d); d.prepare("INSERT INTO quotes (id, deal_id, tenant_id, version, price_vnd, public_token, created_at) VALUES ('q1','deal-parent-01',?,1,1000,'tok1',?)").run(sid, ts); }],
      ["bookings", (d, sid) => { seedFkParents(d); d.prepare("INSERT INTO bookings (id, deal_id, tenant_id, project_id, scheduled_at, location, created_at, updated_at) VALUES ('b1','deal-parent-01',?,'pid-parent-01',?,'Loc',?,?)").run(sid, ts, ts, ts); }],
      ["media_assets", (d, sid) => d.prepare("INSERT INTO media_assets (id, tenant_id, title, mime_type, size_bytes, data_base64, created_by, created_at) VALUES ('m1',?,'T','image/png',4,'AAAA','sys',?)").run(sid, ts)],
      ["media_asset_rights", (d, sid) => { seedFkParents(d); d.prepare("INSERT INTO media_asset_rights (media_id, store_id, updated_at) VALUES ('media-parent-01',?,?)").run(sid, ts); }],
      ["tenant_routing_settings", (d, sid) => d.prepare("INSERT INTO tenant_routing_settings (tenant_id, updated_at) VALUES (?,?)").run(sid, ts)],
      ["glp_pages", (d, sid) => d.prepare("INSERT INTO glp_pages (id, store_id, slug, title, theme_id, draft_json, updated_at) VALUES ('gp1',?,'s','T','th','{}',?)").run(sid, ts)],
      ["glp_page_locales", (d, sid) => { seedFkParents(d); d.prepare("INSERT INTO glp_page_locales (page_id, store_id, locale, updated_at) VALUES ('glp-parent-01',?,'en',?)").run(sid, ts); }],
      ["glp_page_versions", (d, sid) => { seedFkParents(d); d.prepare("INSERT INTO glp_page_versions (id, page_id, store_id, version_num, action_type, snapshot_json, created_at) VALUES ('gv1','glp-parent-01',?,1,'save','{}',?)").run(sid, ts); }],
    ];
    for (let i = 0; i < tableSeeders.length; i++) {
      const [tblName, seedFn] = tableSeeders[i];
      const slug = `iso-tbl-${i}-shop`;
      const iso = mkIsoDb();
      seedFn(iso, slug.toUpperCase()); // seed uppercase to also prove case-insensitive matching
      const memBefore = iso.prepare("SELECT COUNT(*) AS c FROM store_memberships").get().c;
      const rTbl = await isoReg(iso, regIp(50 + i), `claim.${i}@example.com`, slug);
      assert.equal(rTbl.status, 409, `Table '${tblName}' row must block register with 409`);
      assert.equal((await rTbl.json()).code, "STORE_SLUG_TAKEN", `Table '${tblName}' must return STORE_SLUG_TAKEN`);
      assert.equal(iso.prepare("SELECT COUNT(*) AS c FROM users").get().c, 0, `Table '${tblName}' block must leave 0 users`);
      assert.equal(iso.prepare("SELECT COUNT(*) AS c FROM store_memberships").get().c, memBefore, `Table '${tblName}' block must add 0 memberships`);
      assert.equal(iso.prepare("SELECT COUNT(*) AS c FROM auth_email_outbox").get().c, 0, `Table '${tblName}' block must send 0 emails`);
      iso.close();
    }

    // 8d. Unassigned reserved_subdomains (assigned_tenant_id = NULL) must NOT block registration
    const unassDb = mkIsoDb();
    unassDb.prepare("INSERT INTO reserved_subdomains (label, category, assigned_tenant_id, updated_by, updated_at) VALUES ('unassigned-lbl', 'premium', NULL, 'sys', ?)").run(ts);
    const rUnass = await isoReg(unassDb, regIp(80), "unass.ok@example.com", "unassigned-lbl");
    assert.equal(rUnass.status, 201, "Unassigned reserved_subdomains (assigned_tenant_id IS NULL) must not block register");
    unassDb.close();

    // 8e. Forced auto-generated collision retry against reserved_subdomains.assigned_tenant_id (both email & Google via shared helper)
    const retryDb = mkIsoDb();
    retryDb.prepare("INSERT INTO reserved_subdomains (label, category, assigned_tenant_id, updated_by, updated_at) VALUES ('vip-lbl', 'premium', 'STORE-COLLID01', 'sys', ?)").run(ts);
    const retryAdapter = createSqliteD1Adapter(retryDb);
    const resEmailRetry = await createSelfServeWithAutoRetry(
      retryAdapter,
      { userId: "usr-retry-email-1", email: "retry.email@example.com", alias: "E", phone: "", storeName: "S", passwordHash: "h", emailVerifiedAt: null, status: "pending_verification", invitedBy: "self_register", now: ts },
      null,
      (attempt) => (attempt === 0 ? "store-collid01" : "store-emailok1")
    );
    assert.equal(resEmailRetry.ok, true);
    assert.equal(resEmailRetry.storeId, "store-emailok1");
    const resGoogleRetry = await createSelfServeWithAutoRetry(
      retryAdapter,
      { userId: "usr-retry-google-1", email: "retry.google@example.com", alias: "G", phone: "", storeName: "S", passwordHash: "google_oauth_only", emailVerifiedAt: ts, status: "active", invitedBy: "google_oauth", now: ts },
      null,
      (attempt) => (attempt === 0 ? "store-collid01" : "store-googlok1")
    );
    assert.equal(resGoogleRetry.ok, true);
    assert.equal(resGoogleRetry.storeId, "store-googlok1");
    assert.equal(retryDb.prepare("SELECT COUNT(*) AS c FROM store_memberships WHERE LOWER(store_id) = 'store-collid01'").get().c, 0);
    retryDb.close();

    // 8f. Missing table in guard list -> 503 generic message, no internal error leak, 0 users/memberships/emails
    const brokenTblDb = mkIsoDb();
    brokenTblDb.exec("DROP TABLE glp_page_versions; DROP TABLE glp_page_locales; DROP TABLE glp_pages;");
    const rBroken = await isoReg(brokenTblDb, regIp(81), "broken.tbl@example.com", "fresh-broken-shop");
    assert.equal(rBroken.status, 503, "Missing table in guard list must fail closed with 503");
    const dBroken = await rBroken.json();
    assert.equal(dBroken.code, "STORE_CLAIM_CHECK_UNAVAILABLE");
    assert.equal(dBroken.error, "Hệ thống đang bận, vui lòng thử lại sau.");
    assert.ok(!JSON.stringify(dBroken).includes("glp_pages") && !JSON.stringify(dBroken).includes("no such table"));
    assert.equal(brokenTblDb.prepare("SELECT COUNT(*) AS c FROM users").get().c, 0);
    assert.equal(brokenTblDb.prepare("SELECT COUNT(*) AS c FROM store_memberships").get().c, 0);
    assert.equal(brokenTblDb.prepare("SELECT COUNT(*) AS c FROM auth_email_outbox").get().c, 0);
    brokenTblDb.close();

    // 8g. Static schema-vs-list audit (all drizzle/*.sql) + negative case for unlisted fake table
    const auditSchemaCoverage = (extraSql = null) => {
      const sDb = mkIsoDb();
      if (extraSql) sDb.exec(extraSql);
      const ownedSet = new Set(OWNED_STORE_ID_TABLES.map(([t, c]) => `${t}.${c}`));
      const excludedSet = new Set(EXCLUDED_STORE_ID_TABLES.map(([t, c, reason]) => {
        assert.ok(reason && reason.length > 5, `Excluded entry ${t}.${c} must have a reason`);
        return `${t}.${c}`;
      }));
      const tables = sDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
      const unlisted = [];
      for (const t of tables) {
        for (const col of sDb.prepare(`PRAGMA table_info(${t})`).all()) {
          if (/^(store_id|tenant_id)$|_(store_id|tenant_id)$/i.test(col.name)) {
            const key = `${t}.${col.name}`;
            if (!ownedSet.has(key) && !excludedSet.has(key)) unlisted.push(key);
          }
        }
      }
      sDb.close();
      return unlisted;
    };
    assert.deepEqual(auditSchemaCoverage(), [], "Every store_id/tenant_id/*_store_id/*_tenant_id column in drizzle/*.sql must be in OWNED or EXCLUDED");
    assert.deepEqual(
      auditSchemaCoverage("CREATE TABLE fake_unlisted_biz (id TEXT PRIMARY KEY, custom_tenant_id TEXT NOT NULL);"),
      ["fake_unlisted_biz.custom_tenant_id"],
      "Negative schema audit must flag unlisted fake table column"
    );

    // 8h. Read-only preflight script test on fake SQLite file (aggregate counts only, zero PII/storeId leak)
    const tmpPreflightPath = join(tmpdir(), `bestsell-preflight-test-${Date.now()}.sqlite`);
    try {
      const pDb = new DatabaseSync(tmpPreflightPath);
      pDb.exec("PRAGMA foreign_keys = ON;");
      for (const { tag } of journal.entries) {
        pDb.exec(readFileSync(join(drizzleDir, tag + ".sql"), "utf8"));
      }
      pDb.prepare("INSERT INTO users (id, email, alias, phone, organization_name, password_hash, platform_role, status, created_at, updated_at) VALUES ('u1','secret1@example.com','A','','S','x','user','active',?,?), ('u2','secret2@example.com','B','','S','x','user','active',?,?)").run(ts, ts, ts, ts);
      pDb.prepare("INSERT INTO store_memberships (id, user_id, store_id, store_name, role, status, invited_by, created_at) VALUES ('m1','u1','secret-multi-shop','S','tenant_owner','active','s',?), ('m2','u2','SECRET-MULTI-SHOP','S','tenant_owner','active','s',?)").run(ts, ts);
      pDb.prepare("INSERT INTO tenant_products (id, store_id, name, slug, created_at, updated_at) VALUES ('p1','secret-orphan-shop','P','p',?,?)").run(ts, ts);
      pDb.prepare("INSERT INTO site_domains (domain, site_id, tenant_id, verification_token, dns_status, ssl_status, is_primary, expires_at, created_at, updated_at) VALUES ('shophongto.bestsell.vn','shop-shophongto','shophongto','bestsell-managed-subdomain','verified','active',1,?,?,?)").run(ts, ts, ts);
      pDb.close();
      const out = execFileSync(process.execPath, [join(ROOT, "scripts/preflight-register-guard.mjs"), tmpPreflightPath], { encoding: "utf8" });
      assert.ok(out.includes(`CHECK_A_SCHEMA_PAIRS=PASS (${OWNED_STORE_ID_TABLES.length}/${OWNED_STORE_ID_TABLES.length})`));
      assert.ok(out.includes("CHECK_B_COMBINED_PREPARE=PASS"));
      assert.ok(out.includes("CHECK_C_MULTI_ACTIVE_OWNER_STORES=1"));
      assert.ok(out.includes("CHECK_D_STORES_WITHOUT_ACTIVE_OWNER=2")); // secret-orphan-shop + shophongto
      assert.ok(out.includes("CHECK_E_LEGACY_SITE_DOMAINS_COUNT=1"));
      assert.ok(out.includes("CHECK_E_LEGACY_RESERVED_SUBDOMAINS_COUNT=0"));
      for (const secret of ["secret-multi-shop", "secret-orphan-shop", "secret1@example.com", "shophongto"]) {
        assert.ok(!out.toLowerCase().includes(secret), `Preflight output must never leak '${secret}'`);
      }
    } finally {
      try { unlinkSync(tmpPreflightPath); } catch {}
    }
  }
}

console.log("PASS: ALL BESTSELL V2 P0 + P0.2 + P1 + P2 + GROWTH PACK + AUDIT V1 + AUD-002/002B + AUD-003 + AUD-001/001B + AUD-004A + GATE + AUD-004B TESTS PASSED");
