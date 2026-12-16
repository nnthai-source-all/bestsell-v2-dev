import assert from "node:assert/strict";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createSqliteD1Adapter } from "./sqlite-d1-adapter.mjs";

const ROOT = resolve(process.argv[2] || process.cwd());
const drizzleDir = join(ROOT, "drizzle");
const journal = JSON.parse(readFileSync(join(drizzleDir, "meta/_journal.json"), "utf8"));
const worker = (await import(pathToFileURL(join(ROOT, "worker/index.js")))).default;

const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys = ON;");
for (const { tag } of journal.entries) {
  db.exec(readFileSync(join(drizzleDir, tag + ".sql"), "utf8"));
}

// Local mock Google OAuth token + userinfo endpoints
let mockProfile = { email: "new.google.user@gmail.com", email_verified: true, name: "Nguyễn Thái" };
const mockServer = http.createServer((req, res) => {
  if (req.url === "/token" && req.method === "POST") {
    let body = "";
    req.on("data", c => { body += c; });
    req.on("end", () => {
      const params = new URLSearchParams(body);
      if (params.get("code") !== "valid_code" || !params.get("code_verifier")) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_grant" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ access_token: "mock_google_access_token", token_type: "Bearer" }));
    });
    return;
  }
  if (req.url === "/userinfo" && req.method === "GET") {
    if (req.headers.authorization !== "Bearer mock_google_access_token") {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(mockProfile));
    return;
  }
  res.writeHead(404);
  res.end();
});

await new Promise(resolveListen => mockServer.listen(0, "127.0.0.1", resolveListen));
const mockPort = mockServer.address().port;
const mockBase = `http://127.0.0.1:${mockPort}`;

const ORIGIN = "https://bestsell.vn";
const baseEnv = {
  DB: createSqliteD1Adapter(db),
  BESTSELL_OWNER_MOCVI_PASSWORD: "OwnerMocVi!GTest2026",
  BESTSELL_OWNER_AURASLEEP_PASSWORD: "OwnerAura!GTest2026",
  BESTSELL_EDITOR_MOCVI_PASSWORD: "EditorMocVi!GTest2026",
  BESTSELL_SALE1_MOCVI_PASSWORD: "Sale1MocVi!GTest2026",
  BESTSELL_SALE2_MOCVI_PASSWORD: "Sale2MocVi!GTest2026",
  BESTSELL_PLATFORM_ADMIN_PASSWORD: "PlatformAdmin!GTest2026",
};
const googleEnv = {
  ...baseEnv,
  GOOGLE_CLIENT_ID: "test-client-id.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "test-google-client-secret-32chars!",
  GOOGLE_OAUTH_TOKEN_URL: `${mockBase}/token`,
  GOOGLE_OAUTH_USERINFO_URL: `${mockBase}/userinfo`,
};

function getSetCookies(res) {
  if (typeof res.headers.getSetCookie === "function") return res.headers.getSetCookie();
  const single = res.headers.get("set-cookie");
  return single ? [single] : [];
}

async function req(envObj, path, { method = "GET", cookie = null, body = null } = {}) {
  const headers = { Origin: ORIGIN, "User-Agent": "GoogleOAuthTest/1.0" };
  if (cookie) headers.Cookie = cookie;
  if (body !== null) headers["Content-Type"] = "application/json";
  const r = new Request(ORIGIN + path, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  return worker.fetch(r, envObj);
}

try {
  // 1. Disabled when env vars are missing
  {
    const st = await req(baseEnv, "/api/auth/google/status");
    assert.equal(st.status, 200);
    assert.equal((await st.json()).enabled, false);
    const start = await req(baseEnv, "/api/auth/google/start");
    assert.equal(start.status, 302);
    assert.ok(start.headers.get("location").includes("google_error=not_configured"));
    console.log("PASS [1]: Google OAuth reports disabled cleanly when env vars are absent.");
  }

  // 2. Enabled + start generates PKCE & signed HttpOnly state cookie
  let oauthCookiePair = "";
  let stateVal = "";
  {
    const st = await req(googleEnv, "/api/auth/google/status");
    assert.equal((await st.json()).enabled, true);

    const start = await req(googleEnv, "/api/auth/google/start?next=%2Fsaas-ui%2Fbuilder.html");
    assert.equal(start.status, 302);
    const loc = new URL(start.headers.get("location"));
    assert.equal(loc.origin, "https://accounts.google.com");
    assert.equal(loc.searchParams.get("client_id"), googleEnv.GOOGLE_CLIENT_ID);
    assert.equal(loc.searchParams.get("code_challenge_method"), "S256");
    assert.ok(loc.searchParams.get("code_challenge").length >= 40);
    stateVal = loc.searchParams.get("state");
    assert.ok(/^[a-f0-9]{64}$/.test(stateVal));
    const cookies = getSetCookies(start);
    const gCookie = cookies.find(c => c.startsWith("bestsell_google_oauth="));
    assert.ok(gCookie && gCookie.includes("HttpOnly") && gCookie.includes("SameSite=Lax"));
    oauthCookiePair = gCookie.split(";")[0];
    console.log("PASS [2]: /api/auth/google/start builds PKCE S256 URL + signed HttpOnly cookie.");
  }

  // 3. Reject mismatched state
  {
    const bad = await req(googleEnv, `/api/auth/google/callback?code=valid_code&state=deadbeef`, { cookie: oauthCookiePair });
    assert.equal(bad.status, 302);
    assert.ok(bad.headers.get("location").includes("google_error=state_mismatch"));
    console.log("PASS [3]: Mismatched OAuth state rejected with state_mismatch.");
  }

  // 4. Reject unverified Google email
  {
    mockProfile = { email: "unverified@gmail.com", email_verified: false, name: "Unverified" };
    const unv = await req(googleEnv, `/api/auth/google/callback?code=valid_code&state=${stateVal}`, { cookie: oauthCookiePair });
    assert.equal(unv.status, 302);
    assert.ok(unv.headers.get("location").includes("google_error=email_unverified"));
    console.log("PASS [4]: Unverified Google email rejected.");
  }

  // 5. Valid new user registration + login + safe next redirect + /api/auth/me works
  {
    mockProfile = { email: "new.google.user@gmail.com", email_verified: true, name: "Nguyễn Thái" };
    const cb = await req(googleEnv, `/api/auth/google/callback?code=valid_code&state=${stateVal}`, { cookie: oauthCookiePair });
    assert.equal(cb.status, 302);
    assert.equal(cb.headers.get("location"), `${ORIGIN}/saas-ui/builder.html`);
    const cookies = getSetCookies(cb);
    const sessCookie = cookies.find(c => c.startsWith("bs_staging_sid="));
    assert.ok(sessCookie && sessCookie.includes("HttpOnly"));
    const me = await req(googleEnv, "/api/auth/me", { cookie: sessCookie.split(";")[0] });
    assert.equal(me.status, 200);
    const meData = await me.json();
    assert.equal(meData.user.email, "new.google.user@gmail.com");
    assert.equal(meData.user.role, "tenant_owner");

    // Password login against google_oauth_only account must fail cleanly
    const pwdLogin = await req(googleEnv, "/api/auth/login", {
      method: "POST",
      body: { email: "new.google.user@gmail.com", password: "google_oauth_only" },
    });
    assert.equal(pwdLogin.status, 401);
    console.log("PASS [5]: New Google user auto-provisioned, logged in, redirected safely, password login blocked.");
  }

  // 6. Existing platform_admin with MFA enabled MUST still go through MFA challenge (never bypassed)
  {
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO users (id,email,alias,phone,organization_name,password_hash,platform_role,email_verified_at,mfa_enabled,mfa_secret,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)"
    ).run("usr-g-admin", "admin.bestsell.vn@gmail.com", "Admin BestSell", "", "BestSell HQ", "google_oauth_only", "platform_admin", now, 1, "JBSWY3DPEHPK3PXP", "active", now, now);

    const start2 = await req(googleEnv, "/api/auth/google/start");
    const loc2 = new URL(start2.headers.get("location"));
    const state2 = loc2.searchParams.get("state");
    const cookie2 = getSetCookies(start2).find(c => c.startsWith("bestsell_google_oauth=")).split(";")[0];

    mockProfile = { email: "admin.bestsell.vn@gmail.com", email_verified: true, name: "Admin BestSell" };
    const cb2 = await req(googleEnv, `/api/auth/google/callback?code=valid_code&state=${state2}`, { cookie: cookie2 });
    assert.equal(cb2.status, 302);
    const mfaLoc = new URL(cb2.headers.get("location"));
    assert.equal(mfaLoc.pathname, "/saas-ui/auth.html");
    assert.ok(/^[a-f0-9]{64}$/.test(mfaLoc.searchParams.get("mfa_challenge") || ""));
    assert.ok(!getSetCookies(cb2).some(c => c.startsWith("bs_staging_sid=")));
    console.log("PASS [6]: Existing platform_admin with MFA still requires 2FA challenge after Google OAuth.");
  }

  console.log("ALL GOOGLE OAUTH TESTS PASSED!");
} finally {
  mockServer.close();
}
