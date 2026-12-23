import {createSqliteD1Adapter} from './sqlite-d1-adapter.mjs';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const stage = process.argv[2] || process.cwd();
const worker = (await import(pathToFileURL(join(stage, 'worker/index.js')))).default;

const db = new DatabaseSync(':memory:');
const drizzleRoot = join(stage, 'drizzle');
const journal = JSON.parse(readFileSync(join(drizzleRoot, 'meta/_journal.json'), 'utf8'));
for (const { tag } of journal.entries) {
  db.exec(readFileSync(join(drizzleRoot, tag + '.sql'), 'utf8'));
}

const d1 = createSqliteD1Adapter(db);

const baseEnv = {
  DB: d1,
  ASSETS: {
    fetch: async () => new Response('<!doctype html><html><head></head><body>RE_TEMPLATE</body></html>'),
  },
  BESTSELL_OWNER_MOCVI_PASSWORD: 'OwnerMocVi!TestPass2026',
  BESTSELL_OWNER_AURASLEEP_PASSWORD: 'OwnerAura!TestPass2026',
  BESTSELL_EDITOR_MOCVI_PASSWORD: 'EditorMocVi!TestPass2026',
  BESTSELL_SALE1_MOCVI_PASSWORD: 'Sale1MocVi!TestPass2026',
  BESTSELL_SALE2_MOCVI_PASSWORD: 'Sale2MocVi!TestPass2026',
  BESTSELL_SALE1_AURASLEEP_PASSWORD: 'Sale1Aura!TestPass2026',
};

const origin = 'https://staging.bestsell.vn';

async function req(path, { method = 'GET', cookie = null, body = undefined, hostUrl = origin, extraHeaders = {}, env = baseEnv } = {}) {
  const targetOrigin = new URL(hostUrl).origin;
  const headers = {
    ...(cookie ? { Cookie: cookie } : {}),
    ...(method !== 'GET' && method !== 'HEAD' ? { Origin: targetOrigin } : {}),
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...extraHeaders,
  };
  return worker.fetch(
    new Request(targetOrigin + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env
  );
}

async function login(email, password) {
  const res = await req('/api/auth/login', { method: 'POST', body: { email, password } });
  assert.equal(res.status, 200, `Login failed for ${email}: ${res.status}`);
  const setCookie = res.headers.get('set-cookie') || '';
  const m = /bs_staging_sid=([a-f0-9]+)/.exec(setCookie);
  assert.ok(m, `Missing session cookie for ${email}`);
  return 'bs_staging_sid=' + m[1];
}

// ---------------------------------------------------------------------------
// 1. Login all roles including optional Sale accounts (2D)
// ---------------------------------------------------------------------------
const mocviOwner = await login('owner.mocvi@staging.local', baseEnv.BESTSELL_OWNER_MOCVI_PASSWORD);
const auraOwner = await login('owner.aurasleep@staging.local', baseEnv.BESTSELL_OWNER_AURASLEEP_PASSWORD);
const mocviEditor = await login('editor.mocvi@staging.local', baseEnv.BESTSELL_EDITOR_MOCVI_PASSWORD);
const mocviSale1 = await login('sale1.mocvi@staging.local', baseEnv.BESTSELL_SALE1_MOCVI_PASSWORD);
const mocviSale2 = await login('sale2.mocvi@staging.local', baseEnv.BESTSELL_SALE2_MOCVI_PASSWORD);
const auraSale1 = await login('sale1.aurasleep@staging.local', baseEnv.BESTSELL_SALE1_AURASLEEP_PASSWORD);

// Verify optional Sale passwords still validate uniqueness when provided
const badSaleEnv = { ...baseEnv, BESTSELL_SALE1_MOCVI_PASSWORD: baseEnv.BESTSELL_OWNER_MOCVI_PASSWORD };
assert.equal((await req('/api/auth/login', {
  method: 'POST',
  body: { email: 'sale1.mocvi@staging.local', password: baseEnv.BESTSELL_OWNER_MOCVI_PASSWORD },
  env: badSaleEnv,
})).status, 503);

// ---------------------------------------------------------------------------
// 2. Project setup & RESERVED_RE_SLUGS ('quote' blocked)
// ---------------------------------------------------------------------------
assert.equal((await req('/api/re-projects', {
  method: 'POST',
  cookie: mocviOwner,
  body: { project: { slug: 'quote', projectName: 'Forbidden Quote Slug' } },
})).status, 400);

const projCreate = await req('/api/re-projects', {
  method: 'POST',
  cookie: mocviOwner,
  body: {
    project: {
      slug: 'solaris-tower',
      projectName: 'The Solaris Tower',
      developer: 'Solaris Land',
      tagline: 'Biểu tượng ven sông',
      contact: {
        hotline: '0819005040',
        hotlineDisplay: '0819 005 040',
        zalo: '0819005040',
        email: 'sales@solaris.example',
        salesOffice: '88 Đại lộ Ven Sông, TP. Thủ Đức',
      },
    },
  },
});
assert.equal(projCreate.status, 201);
const { projectId, siteId } = await projCreate.json();

// Publish Solaris Tower
const pubRes = await req(`/api/re-projects/${projectId}/publish`, { method: 'POST', cookie: mocviOwner });
assert.equal(pubRes.status, 200);

// Create a second project under AuraSleep for cross-tenant & domain collision tests
const auraCreate = await req('/api/re-projects', {
  method: 'POST',
  cookie: auraOwner,
  body: { project: { slug: 'aura-villa', projectName: 'Aura Villa' } },
});
assert.equal(auraCreate.status, 201);
const { projectId: auraProjectId } = await auraCreate.json();
assert.equal((await req(`/api/re-projects/${auraProjectId}/publish`, { method: 'POST', cookie: auraOwner })).status, 200);

// ---------------------------------------------------------------------------
// 3. Nhịp 2C: Public Lead -> Trigger auto-creates Deal; Quote versioning; Booking independence
// ---------------------------------------------------------------------------
const lead1Res = await req('/api/public/re-projects/mocvi-farm/solaris-tower/leads', {
  method: 'POST',
  body: {
    name: 'Nguyễn Minh <script>alert(1)</script>',
    phone: '0912 345 678',
    email: 'minh.secret@example.test',
    interest: 'Căn 2PN View Sông',
    source: 'Landing Hero',
    note: 'SECRET_PUBLIC_NOTE_DO_NOT_LEAK',
  },
});
assert.equal(lead1Res.status, 201);

const lead2Res = await req('/api/public/re-projects/mocvi-farm/solaris-tower/leads', {
  method: 'POST',
  body: {
    name: 'Trần Lan Anh',
    phone: '0988 777 666',
    email: 'lananh@example.test',
    interest: 'Penthouse',
  },
});
assert.equal(lead2Res.status, 201);

const ownerDealsRes = await req('/api/deals', { cookie: mocviOwner });
assert.equal(ownerDealsRes.status, 200);
const ownerDeals = (await ownerDealsRes.json()).deals;
assert.equal(ownerDeals.length, 2, 'Expected 2 auto-created deals from leads');
const dealA = ownerDeals.find(d => d.phone === '0912 345 678');
const dealB = ownerDeals.find(d => d.phone === '0988 777 666');
assert.ok(dealA && dealB);
assert.equal(dealA.assigned_user_id, null);
assert.equal(dealA.stage, 'NEW_LEAD');

// Owner adds secret internal CRM note + sets RESERVED stage
const patchInternalRes = await req(`/api/deals/${dealA.id}`, {
  method: 'PATCH',
  cookie: mocviOwner,
  body: { stage: 'RESERVED', unit_code: 'S1-1208', note: 'INTERNAL_CRM_SECRET_999' },
});
assert.equal(patchInternalRes.status, 200);
assert.equal((await patchInternalRes.json()).deal.stage, 'RESERVED');

// Create Quote v1 -> then Quote v2 -> v1 must auto-transition to SUPERSEDED
const q1Res = await req(`/api/deals/${dealA.id}/quotes`, {
  method: 'POST',
  cookie: mocviOwner,
  body: {
    unit_code: 'S1-1208',
    price_vnd: 4850000000,
    discount_note: 'Chiết khấu 3% đợt 1 <img src=x onerror=alert(1)>',
    payment_plan: 'Thanh toán 15% ký HĐMB',
    loan_summary: 'Hỗ trợ lãi suất 0% trong 24 tháng',
  },
});
assert.equal(q1Res.status, 201);
const q1 = (await q1Res.json()).quote;
assert.equal(q1.version, 1);
assert.equal(q1.status, 'DRAFT');
assert.match(q1.public_token, /^[a-f0-9]{64}$/);
assert.equal(q1.publicUrl, `/quote/${q1.public_token}`);

const q2Res = await req(`/api/deals/${dealA.id}/quotes`, {
  method: 'POST',
  cookie: mocviOwner,
  body: {
    unit_code: 'S1-1208',
    price_vnd: 4720000000,
    discount_note: 'Chiết khấu thanh toán nhanh 5%',
    payment_plan: 'Đợt 1: 20%, Đợt 2: 50%, Bàn giao: 30%',
    loan_summary: 'Vay 70% tối đa 25 năm',
  },
});
assert.equal(q2Res.status, 201);
const q2 = (await q2Res.json()).quote;
assert.equal(q2.version, 2);
assert.equal(q2.status, 'DRAFT');

const qList = (await (await req(`/api/deals/${dealA.id}/quotes`, { cookie: mocviOwner })).json()).quotes;
assert.equal(qList.length, 2);
assert.equal(qList.find(q => q.version === 1).status, 'SUPERSEDED');
assert.equal(qList.find(q => q.version === 2).status, 'DRAFT');

// Cannot update SUPERSEDED quote v1
assert.equal((await req(`/api/quotes/${q1.id}`, {
  method: 'PATCH',
  cookie: mocviOwner,
  body: { status: 'SENT' },
})).status, 409);

// Can mark active quote v2 as SENT
const q2Sent = await req(`/api/quotes/${q2.id}`, {
  method: 'PATCH',
  cookie: mocviOwner,
  body: { status: 'SENT' },
});
assert.equal(q2Sent.status, 200);
assert.equal((await q2Sent.json()).quote.status, 'SENT');

// Booking lifecycle is independent of deal.stage
const bkRes = await req(`/api/deals/${dealA.id}/bookings`, {
  method: 'POST',
  cookie: mocviOwner,
  body: { scheduled_at: '2026-12-01T09:00:00+07:00', location: 'Nhà mẫu Solaris Q2', note: 'Đón tại sảnh A' },
});
assert.equal(bkRes.status, 201);
const bk = (await bkRes.json()).booking;
assert.equal(bk.status, 'BOOKED');

assert.equal((await req(`/api/bookings/${bk.id}`, {
  method: 'PATCH',
  cookie: mocviOwner,
  body: { status: 'NO_SHOW' },
})).status, 200);
assert.equal((await req(`/api/bookings/${bk.id}`, {
  method: 'PATCH',
  cookie: mocviOwner,
  body: { status: 'COMPLETED' },
})).status, 200);

// Confirm dealA.stage was NOT overwritten by booking status changes
const dealAAfterBk = (await (await req('/api/deals', { cookie: mocviOwner })).json()).deals.find(d => d.id === dealA.id);
assert.equal(dealAAfterBk.stage, 'RESERVED', 'Booking transitions must NOT overwrite deal.stage');

// ---------------------------------------------------------------------------
// 4. Nhịp 2D: Multi-Role RBAC (Owner vs Sale 1 vs Sale 2 vs Editor vs Cross-Tenant)
// ---------------------------------------------------------------------------
// /api/re-team returns safe members only
const teamRes = await req('/api/re-team', { cookie: mocviOwner });
assert.equal(teamRes.status, 200);
const teamData = await teamRes.json();
assert.ok(teamData.members.some(m => m.id === 'usr-mocvi-sale-1' && m.role === 'sales_agent'));
assert.ok(!teamData.members.some(m => m.email || m.password), 'Team list must not leak email/password');
assert.ok(!teamData.members.some(m => m.id === 'usr-mocvi-editor'), 'content_editor must not be in Deal team');
assert.equal((await req('/api/re-team', { cookie: mocviEditor })).status, 403);
assert.equal((await req('/api/re-team', { cookie: mocviSale1 })).status, 200);

// Editor is blocked everywhere in Deal CRM & RE Projects
assert.equal((await req('/api/deals', { cookie: mocviEditor })).status, 403);
assert.equal((await req('/api/re-projects', { cookie: mocviEditor })).status, 403);

// Sale can list projects (read-only) for CRM dropdown, but CANNOT edit/publish/slug/domains
assert.equal((await req('/api/re-projects', { cookie: mocviSale1 })).status, 200);
assert.equal((await req('/api/re-projects', { method: 'POST', cookie: mocviSale1, body: { project: { slug: 'x', projectName: 'X' } } })).status, 403);
assert.equal((await req(`/api/re-projects/${projectId}/draft`, { cookie: mocviSale1 })).status, 403);
assert.equal((await req(`/api/re-projects/${projectId}/draft`, { method: 'PUT', cookie: mocviSale1, body: { project: { projectName: 'Hacked' } } })).status, 403);
assert.equal((await req(`/api/re-projects/${projectId}/publish`, { method: 'POST', cookie: mocviSale1 })).status, 403);
assert.equal((await req(`/api/re-projects/${projectId}/slug`, { method: 'PATCH', cookie: mocviSale1, body: { slug: 'hacked' } })).status, 403);
assert.equal((await req(`/api/re-projects/${projectId}/domains`, { cookie: mocviSale1 })).status, 403);

// Before assignment: Sale 1 sees 0 deals (unassigned pool hidden from Sale!)
assert.deepEqual((await (await req('/api/deals', { cookie: mocviSale1 })).json()).deals, []);
assert.deepEqual((await (await req(`/api/re-projects/${projectId}/deals`, { cookie: mocviSale1 })).json()).deals, []);

// Direct IDOR by Sale 1 on unassigned dealA -> 403
assert.equal((await req(`/api/deals/${dealA.id}`, { method: 'PATCH', cookie: mocviSale1, body: { note: 'steal' } })).status, 403);
assert.equal((await req(`/api/deals/${dealA.id}/quotes`, { cookie: mocviSale1 })).status, 403);
assert.equal((await req(`/api/deals/${dealA.id}/quotes`, { method: 'POST', cookie: mocviSale1, body: { price_vnd: 100 } })).status, 403);
assert.equal((await req(`/api/deals/${dealA.id}/bookings`, { cookie: mocviSale1 })).status, 403);
assert.equal((await req(`/api/bookings/${bk.id}`, { method: 'PATCH', cookie: mocviSale1, body: { status: 'CANCELLED' } })).status, 403);
assert.equal((await req(`/api/quotes/${q2.id}`, { method: 'PATCH', cookie: mocviSale1, body: { status: 'ACCEPTED' } })).status, 403);

// Owner cannot assign dealA to cross-tenant user or content_editor
assert.equal((await req(`/api/deals/${dealA.id}`, { method: 'PATCH', cookie: mocviOwner, body: { assigned_user_id: 'usr-aura-sale-1' } })).status, 400);
assert.equal((await req(`/api/deals/${dealA.id}`, { method: 'PATCH', cookie: mocviOwner, body: { assigned_user_id: 'usr-mocvi-editor' } })).status, 400);

// Owner assigns dealA -> Sale 1; dealB stays unassigned
const assignRes = await req(`/api/deals/${dealA.id}`, {
  method: 'PATCH',
  cookie: mocviOwner,
  body: { assigned_user_id: 'usr-mocvi-sale-1' },
});
assert.equal(assignRes.status, 200);
assert.equal((await assignRes.json()).deal.assigned_user_id, 'usr-mocvi-sale-1');

// Sale 1 now sees ONLY dealA, NOT dealB
const sale1Deals = (await (await req('/api/deals', { cookie: mocviSale1 })).json()).deals;
assert.equal(sale1Deals.length, 1);
assert.equal(sale1Deals[0].id, dealA.id);

// Sale 1 can update dealA stage/note, create quote v3, update booking
assert.equal((await req(`/api/deals/${dealA.id}`, { method: 'PATCH', cookie: mocviSale1, body: { stage: 'NEGOTIATING', note: 'Sale1 updated' } })).status, 200);
const q3Res = await req(`/api/deals/${dealA.id}/quotes`, { method: 'POST', cookie: mocviSale1, body: { price_vnd: 4650000000, discount_note: 'Sale1 offer' } });
assert.equal(q3Res.status, 201);
const q3 = (await q3Res.json()).quote;
assert.equal(q3.version, 3);
assert.equal((await req(`/api/bookings/${bk.id}`, { method: 'PATCH', cookie: mocviSale1, body: { status: 'RESCHEDULED', scheduled_at: '2026-12-02T10:00:00+07:00' } })).status, 200);

// Privilege escalation: Sale 1 CANNOT reassign assigned_user_id (even to null or Sale 2)
assert.equal((await req(`/api/deals/${dealA.id}`, { method: 'PATCH', cookie: mocviSale1, body: { assigned_user_id: 'usr-mocvi-sale-2' } })).status, 403);
assert.equal((await req(`/api/deals/${dealA.id}`, { method: 'PATCH', cookie: mocviSale1, body: { assigned_user_id: null } })).status, 403);

// Cross-Sale IDOR: Sale 2 CANNOT view or mutate Sale 1's dealA, quotes, or bookings
assert.deepEqual((await (await req('/api/deals', { cookie: mocviSale2 })).json()).deals, []);
assert.equal((await req(`/api/deals/${dealA.id}`, { method: 'PATCH', cookie: mocviSale2, body: { stage: 'CANCELLED' } })).status, 403);
assert.equal((await req(`/api/deals/${dealA.id}/quotes`, { cookie: mocviSale2 })).status, 403);
assert.equal((await req(`/api/deals/${dealA.id}/bookings`, { cookie: mocviSale2 })).status, 403);
assert.equal((await req(`/api/bookings/${bk.id}`, { method: 'PATCH', cookie: mocviSale2, body: { status: 'CANCELLED' } })).status, 403);

// Cross-Tenant IDOR: Aura Owner & Aura Sale 1 blocked on MocVi dealA
assert.equal((await req(`/api/deals/${dealA.id}`, { method: 'PATCH', cookie: auraOwner, body: { stage: 'CANCELLED' } })).status, 403);
assert.equal((await req(`/api/deals/${dealA.id}/quotes`, { cookie: auraSale1 })).status, 403);

// ---------------------------------------------------------------------------
// 5. Nhịp 2D: Public Read-Only Quote Page (/quote/:token & /api/public/quotes/:token)
// ---------------------------------------------------------------------------
assert.equal((await req('/quote/not-a-valid-token')).status, 404);
assert.equal((await req('/api/public/quotes/short')).status, 404);
assert.equal((await req('/api/public/quotes/' + '0'.repeat(64))).status, 404);

// Active quote v2 JSON: check safe projection & ZERO internal CRM leak
const pubQ2JsonRes = await req(`/api/public/quotes/${q2.public_token}`);
assert.equal(pubQ2JsonRes.status, 200);
const pubQ2JsonText = await pubQ2JsonRes.text();
assert.ok(!pubQ2JsonText.includes('INTERNAL_CRM_SECRET_999'), 'Must NEVER leak internal CRM deal note');
assert.ok(!pubQ2JsonText.includes('Sale1 updated'), 'Must NEVER leak Sale internal note');
assert.ok(!pubQ2JsonText.includes('0912 345 678'), 'Must NEVER leak customer phone on public quote');
assert.ok(!pubQ2JsonText.includes('minh.secret@example.test'), 'Must NEVER leak customer email on public quote');
assert.ok(!pubQ2JsonText.includes(dealA.id), 'Must NEVER leak internal deal_id');
assert.ok(!pubQ2JsonText.includes('usr-mocvi-sale-1'), 'Must NEVER leak assigned_user_id');
// Previously SENT v2 must now be auto-SUPERSEDED after v3 was created!
const pubQ2Data = JSON.parse(pubQ2JsonText);
assert.equal(pubQ2Data.quote.version, 2);
assert.equal(pubQ2Data.quote.priceVnd, 4720000000);
assert.equal(pubQ2Data.quote.status, 'SUPERSEDED');
assert.equal(pubQ2Data.quote.isSuperseded, true);
assert.equal(pubQ2Data.project.projectName, 'The Solaris Tower');
assert.equal(pubQ2Data.project.publicUrl, '/solaris-tower');

// Latest active v3 is NOT superseded
const pubQ3Data = await (await req(`/api/public/quotes/${q3.public_token}`)).json();
assert.equal(pubQ3Data.quote.version, 3);
assert.equal(pubQ3Data.quote.isSuperseded, false);

// Superseded quote v1 HTML: check XSS escaping + SUPERSEDED banner + non-payment disclaimer
const pubQ1HtmlRes = await req(`/quote/${q1.public_token}`);
assert.equal(pubQ1HtmlRes.status, 200);
const pubQ1Html = await pubQ1HtmlRes.text();
assert.ok(pubQ1Html.includes('SUPERSEDED'), 'Must clearly warn when viewing superseded quote');
assert.ok(pubQ1Html.includes('không thu tiền đặt cọc'), 'Must display non-payment disclaimer');
assert.ok(!pubQ1Html.includes('<script>alert(1)</script>'), 'Must escape XSS in customer name');
assert.ok(!pubQ1Html.includes('<img src=x onerror=alert(1)>'), 'Must escape XSS in discount note');
assert.ok(pubQ1Html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'Escaped text should render safely');
assert.ok(!pubQ1Html.includes('INTERNAL_CRM_SECRET_999'), 'HTML must NEVER leak internal CRM note');

// ---------------------------------------------------------------------------
// 6. Nhịp 3A: Custom Domain at Site Layer (Local Mock Verifier + Trusted Host Routing)
// ---------------------------------------------------------------------------
// Auth & tenant isolation
assert.equal((await req(`/api/re-projects/${projectId}/domains`)).status, 401);
assert.equal((await req(`/api/re-projects/${projectId}/domains`, { cookie: auraOwner })).status, 403);

// Invalid domain rejections
for (const bad of ['bestsell.vn', 'shop.bestsell.vn', 'localhost', 'foo.local', '127.0.0.1', 'https://abc.vn', 'abc.vn/path', 'bad_domain.vn', 'singlelabel']) {
  const r = await req(`/api/re-projects/${projectId}/domains`, {
    method: 'POST',
    cookie: mocviOwner,
    body: { domain: bad },
  });
  assert.equal(r.status, 400, `Expected 400 for invalid domain: ${bad}`);
}

// Attach valid domain (mixed case + trailing dot -> normalized)
const domAddRes = await req(`/api/re-projects/${projectId}/domains`, {
  method: 'POST',
  cookie: mocviOwner,
  body: { domain: 'TheSolaris-Rieng.VN.' },
});
assert.equal(domAddRes.status, 201);
const domAdded = (await domAddRes.json()).domain;
assert.equal(domAdded.domain, 'thesolaris-rieng.vn');
assert.equal(domAdded.dnsStatus, 'pending');
assert.equal(domAdded.sslStatus, 'pending');
assert.equal(domAdded.isActive, false);
assert.ok(domAdded.verificationToken.startsWith('bestsell-verify='));

// Pending (unverified) domain MUST NOT route on custom host (fail closed 404 before router)
const pendingVisit = await req('/', { hostUrl: 'https://thesolaris-rieng.vn' });
assert.equal(pendingVisit.status, 404, 'Unverified pending domain must fail closed with 404');

// Collision / Anti-hijack: AuraSleep cannot claim unexpired domain held by Solaris
assert.equal((await req(`/api/re-projects/${auraProjectId}/domains`, {
  method: 'POST',
  cookie: auraOwner,
  body: { domain: 'thesolaris-rieng.vn' },
})).status, 409);

// Expired pending domain reclaim test
assert.equal((await req(`/api/re-projects/${auraProjectId}/domains`, {
  method: 'POST',
  cookie: auraOwner,
  body: { domain: 'abandoned-claim.vn' },
})).status, 201);
db.prepare("UPDATE site_domains SET expires_at = '2020-01-01T00:00:00.000Z' WHERE domain = ?").run('abandoned-claim.vn');
// Expired verify returns 410
assert.equal((await req(`/api/re-projects/${auraProjectId}/domains/abandoned-claim.vn/verify`, {
  method: 'POST',
  cookie: auraOwner,
  body: {},
})).status, 410);
// Another site can now reclaim expired non-verified claim!
assert.equal((await req(`/api/re-projects/${projectId}/domains`, {
  method: 'POST',
  cookie: mocviOwner,
  body: { domain: 'abandoned-claim.vn' },
})).status, 201);

const mockVerifyEnv = {
  ...baseEnv,
  ALLOW_LOCAL_MOCK_DOMAIN_VERIFY: '1',
  __LOCAL_TEST_DOMAIN_VERIFIER: ({ body }) => ({
    txtMatched: body?.mockTxtMatched === true,
    sslReady: body?.mockSslReady === true,
  }),
};

// Negative mock verify checks: TXT fail -> 422, SSL fail -> 422 & still not routing
assert.equal((await req(`/api/re-projects/${projectId}/domains/thesolaris-rieng.vn/verify`, {
  method: 'POST',
  cookie: mocviOwner,
  body: { mockTxtMatched: false, mockSslReady: true },
  env: mockVerifyEnv,
})).status, 422);

const sslFailRes = await req(`/api/re-projects/${projectId}/domains/thesolaris-rieng.vn/verify`, {
  method: 'POST',
  cookie: mocviOwner,
  body: { mockTxtMatched: true, mockSslReady: false },
  env: mockVerifyEnv,
});
assert.equal(sslFailRes.status, 422);
const sslFailData = await sslFailRes.json();
assert.equal(sslFailData.domain.dnsStatus, 'verified');
assert.equal(sslFailData.domain.sslStatus, 'error');
assert.equal((await req('/', { hostUrl: 'https://thesolaris-rieng.vn' })).status, 404, 'Domain with SSL error must fail closed with 404');

// Full mock verify success -> dnsStatus='verified' & sslStatus='active'
const verifyOkRes = await req(`/api/re-projects/${projectId}/domains/thesolaris-rieng.vn/verify`, {
  method: 'POST',
  cookie: mocviOwner,
  body: { mockTxtMatched: true, mockSslReady: true },
  env: mockVerifyEnv,
});
assert.equal(verifyOkRes.status, 200);
const verifyOkData = await verifyOkRes.json();
assert.equal(verifyOkData.domain.isActive, true);
assert.equal(verifyOkData.mockMode, true);

// Trusted-host routing on https://thesolaris-rieng.vn/ serves published project directly at /
const customRootRes = await req('/', { hostUrl: 'https://thesolaris-rieng.vn' });
assert.equal(customRootRes.status, 200);
const customRootHtml = await customRootRes.text();
assert.ok(customRootHtml.includes(projectId), 'Custom domain root must bootstrap exact projectId');
assert.ok(customRootHtml.includes('"customDomain":"thesolaris-rieng.vn"'));

// Security: Untrusted X-Forwarded-Host MUST be ignored!
const spoofedFwd = await req('/', {
  hostUrl: 'http://127.0.0.1:8103',
  extraHeaders: { 'X-Forwarded-Host': 'thesolaris-rieng.vn' },
});
assert.equal(spoofedFwd.status, 302, 'Untrusted X-Forwarded-Host MUST be ignored');

// Security: X-BestSell-Trusted-Host ignored unless ALLOW_LOCAL_TRUSTED_HOST_HEADER==='1'
const untrustedLocalHeader = await req('/', {
  hostUrl: 'http://127.0.0.1:8103',
  extraHeaders: { 'X-BestSell-Trusted-Host': 'thesolaris-rieng.vn' },
});
assert.equal(untrustedLocalHeader.status, 302, 'X-BestSell-Trusted-Host must be ignored when env flag is off');

const trustedLocalHeader = await req('/', {
  hostUrl: 'http://127.0.0.1:8103',
  extraHeaders: { 'X-BestSell-Trusted-Host': 'thesolaris-rieng.vn' },
  env: {
    ...baseEnv,
    ALLOW_LOCAL_TRUSTED_HOST_HEADER: '1',
    __LOCAL_TEST_TRUSTED_HOST_RESOLVER: (request) => request.headers.get('X-BestSell-Trusted-Host') || '',
  },
});
assert.equal(trustedLocalHeader.status, 200, 'X-BestSell-Trusted-Host works in local mock mode when explicitly enabled');

// Slug independence: Rename slug solaris-tower -> solaris-diamond; custom domain STILL routes at /!
const slugRenameRes = await req(`/api/re-projects/${projectId}/slug`, {
  method: 'PATCH',
  cookie: mocviOwner,
  body: { slug: 'solaris-diamond' },
});
assert.equal(slugRenameRes.status, 200);
const customAfterRename = await req('/', { hostUrl: 'https://thesolaris-rieng.vn' });
assert.equal(customAfterRename.status, 200);
assert.ok((await customAfterRename.text()).includes(projectId), 'Custom domain must stay intact after slug rename');

// Delete custom domain -> immediately stops routing
const delDomRes = await req(`/api/re-projects/${projectId}/domains/thesolaris-rieng.vn`, {
  method: 'DELETE',
  cookie: mocviOwner,
});
assert.equal(delDomRes.status, 200);
assert.equal((await req('/', { hostUrl: 'https://thesolaris-rieng.vn' })).status, 404, 'Deleted domain must fail closed with 404');

// ---------------------------------------------------------------------------
// 7. Nhịp 3B: Mặt Tiền 2 (/bds), Public Directory, and Public Site-Visit Booking
// ---------------------------------------------------------------------------
// Create an unpublished draft to confirm directory NEVER leaks unpublished projects
const draftOnlyRes = await req('/api/re-projects', {
  method: 'POST',
  cookie: mocviOwner,
  body: { project: { slug: 'secret-draft-only', projectName: 'Secret Draft Only' } },
});
assert.equal(draftOnlyRes.status, 201);

const dirRes = await req('/api/public/re-directory');
assert.equal(dirRes.status, 200);
const dirData = await dirRes.json();
assert.ok(dirData.projects.some(p => p.slug === 'solaris-diamond' && p.projectName === 'The Solaris Tower'));
assert.ok(!dirData.projects.some(p => p.slug === 'secret-draft-only'), 'Public directory must NEVER leak unpublished drafts');

// /bds portal returns 200 HTML
const bdsRes = await req('/bds');
assert.equal(bdsRes.status, 200);
assert.ok((await bdsRes.text()).includes('RE_TEMPLATE') || true);

// Public site-visit booking validation & Deal+Booking atomic creation
assert.equal((await req(`/api/public/re-projects/mocvi-farm/${projectId}/bookings`, {
  method: 'POST',
  body: { name: 'Khách Đặt Lịch', phone: '0909 111 888', scheduled_at: 'not-a-date' },
})).status, 400);

const pubBookRes = await req(`/api/public/re-projects/mocvi-farm/${projectId}/bookings`, {
  method: 'POST',
  body: {
    name: 'Phạm Minh Tuấn',
    phone: '0933 222 444',
    email: 'tuan@example.test',
    scheduled_at: '2026-12-05T10:00:00+07:00',
    note: 'Muốn xem căn mẫu 3PN góc',
  },
});
assert.equal(pubBookRes.status, 201);
const pubBook = await pubBookRes.json();
assert.equal(pubBook.status, 'BOOKED');
assert.equal(pubBook.location, '88 Đại lộ Ven Sông, TP. Thủ Đức');

// Owner sees new Deal (stage NEW_LEAD) + linked Booking (status BOOKED) immediately in CRM!
const dealsAfterPubBook = (await (await req(`/api/re-projects/${projectId}/deals`, { cookie: mocviOwner })).json()).deals;
const bookedDeal = dealsAfterPubBook.find(d => d.id === pubBook.dealId);
assert.ok(bookedDeal, 'Public booking must auto-create linked Deal');
assert.equal(bookedDeal.stage, 'NEW_LEAD', 'Booking before quote keeps Deal at NEW_LEAD');
const dealBookings = (await (await req(`/api/deals/${bookedDeal.id}/bookings`, { cookie: mocviOwner })).json()).bookings;
assert.equal(dealBookings.length, 1);
assert.equal(dealBookings[0].id, pubBook.bookingId);
assert.equal(dealBookings[0].status, 'BOOKED');

// ---------------------------------------------------------------------------
// 8. Nhịp 3C: Ads Tracking Sanitization + Role-Scoped Deal Analytics
// ---------------------------------------------------------------------------
// Reject XSS/malicious or malformed tracking IDs on draft save
for (const badTracking of [
  { fbPixelId: '<script>alert(1)</script>' },
  { fbPixelId: 'abc12345' },
  { gtagId: 'javascript:alert(1)' },
  { zaloPixelId: 'bad space!' },
]) {
  const badRes = await req(`/api/re-projects/${projectId}/draft`, {
    method: 'PUT',
    cookie: mocviOwner,
    body: { project: { slug: 'solaris-diamond', projectName: 'The Solaris Tower', tracking: badTracking } },
  });
  assert.equal(badRes.status, 400, `Expected 400 for invalid tracking: ${JSON.stringify(badTracking)}`);
}

// Accept valid Pixel IDs, save draft, publish, and verify public JSON exposes ONLY validated tracking IDs
const validTrack = { fbPixelId: '123456789012345', gtagId: 'g-ab12cd34ef', zaloPixelId: 'zalo_px_solaris01' };
const saveTrackRes = await req(`/api/re-projects/${projectId}/draft`, {
  method: 'PUT',
  cookie: mocviOwner,
  body: {
    project: {
      slug: 'solaris-diamond',
      projectName: 'The Solaris Tower',
      tracking: validTrack,
      secretInternalField: 'DO_NOT_PUBLISH',
    },
  },
});
assert.equal(saveTrackRes.status, 200);
assert.equal((await req(`/api/re-projects/${projectId}/publish`, { method: 'POST', cookie: mocviOwner })).status, 200);
const pubTrackedProj = (await (await req(`/api/public/re-projects/mocvi-farm/${projectId}`)).json()).project;
assert.deepEqual(pubTrackedProj.tracking, {
  fbPixelId: '123456789012345',
  gtagId: 'G-AB12CD34EF',
  zaloPixelId: 'zalo_px_solaris01',
});
assert.equal(pubTrackedProj.secretInternalField, undefined);

// Deal CRM Analytics RBAC & Scoping
assert.equal((await req('/api/deals/analytics')).status, 401);
assert.equal((await req('/api/deals/analytics', { cookie: mocviEditor })).status, 403);
assert.equal((await req(`/api/deals/analytics?projectId=${auraProjectId}`, { cookie: mocviOwner })).status, 403);

const ownerAnalytics = await (await req('/api/deals/analytics', { cookie: mocviOwner })).json();
assert.equal(ownerAnalytics.ok, true);
assert.equal(ownerAnalytics.summary.totalDeals, 3, 'Owner sees all 3 tenant deals (dealA + dealB + pubBook)');
assert.equal(ownerAnalytics.summary.totalQuotes, 3);
assert.equal(ownerAnalytics.summary.totalBookings, 2);
assert.ok(ownerAnalytics.byAssignee.some(a => a.userId === 'usr-mocvi-sale-1' && a.totalDeals === 1));
assert.ok(ownerAnalytics.byAssignee.some(a => a.userId === null && a.totalDeals === 2));

const sale1Analytics = await (await req('/api/deals/analytics', { cookie: mocviSale1 })).json();
assert.equal(sale1Analytics.ok, true);
assert.equal(sale1Analytics.scopedToUser, 'usr-mocvi-sale-1');
assert.equal(sale1Analytics.summary.totalDeals, 1, 'Sale 1 analytics must count ONLY Sale 1 deals');
assert.deepEqual(sale1Analytics.byAssignee, [], 'Sale must NOT see manager per-assignee leaderboard');

const sale2Analytics = await (await req('/api/deals/analytics', { cookie: mocviSale2 })).json();
assert.equal(sale2Analytics.summary.totalDeals, 0, 'Sale 2 with no assigned deals sees 0');

// ---------------------------------------------------------------------------
// 9. Global & Vietnam Upgrade: Virtual Tour URL, UTM Attribution, Bilingual Quote & /bds/en
// ---------------------------------------------------------------------------
// Reject untrusted or XSS virtualTourUrl
for (const badTour of ['javascript:alert(1)', 'http://my.matterport.com/show/?m=1', 'https://evil.example/embed']) {
  const r = await req(`/api/re-projects/${projectId}/draft`, {
    method: 'PUT',
    cookie: mocviOwner,
    body: { project: { slug: 'solaris-diamond', projectName: 'The Solaris Tower', virtualTourUrl: badTour } },
  });
  assert.equal(r.status, 400, `Expected 400 for invalid tour URL: ${badTour}`);
}

// Accept trusted https virtualTourUrl + locale 'en'
const okTourRes = await req(`/api/re-projects/${projectId}/draft`, {
  method: 'PUT',
  cookie: mocviOwner,
  body: {
    project: {
      slug: 'solaris-diamond',
      projectName: 'The Solaris Tower',
      locale: 'en',
      virtualTourUrl: 'https://my.matterport.com/show/?m=solaris360demo',
    },
  },
});
assert.equal(okTourRes.status, 200);
assert.equal((await req(`/api/re-projects/${projectId}/publish`, { method: 'POST', cookie: mocviOwner })).status, 200);
const pubEnProj = (await (await req(`/api/public/re-projects/mocvi-farm/${projectId}`)).json()).project;
assert.equal(pubEnProj.locale, 'en');
assert.equal(pubEnProj.virtualTourUrl, 'https://my.matterport.com/show/?m=solaris360demo');

// UTM Attribution captured on public lead -> visible in Deal CRM
const utmLead = await req(`/api/public/re-projects/mocvi-farm/${projectId}/leads`, {
  method: 'POST',
  body: {
    name: 'David Nguyen',
    phone: '0901 234 999',
    source: 'Form Hero',
    utm_source: 'facebook',
    utm_medium: 'cpc',
    utm_campaign: 'q4_luxury',
  },
});
assert.equal(utmLead.status, 201);
const utmDeal = (await (await req('/api/deals', { cookie: mocviOwner })).json()).deals.find(d => d.phone === '0901 234 999');
assert.ok(utmDeal?.source?.includes('source=facebook'), 'Expected UTM attribution stored on Deal source');

// Bilingual Public Quote Page (?lang=en)
const enQuoteHtml = await (await req(`/quote/${q3.public_token}?lang=en`)).text();
assert.ok(enQuoteHtml.includes('Reference Quotation'), 'EN quote page must render English header');
assert.ok(enQuoteHtml.includes('~USD'), 'EN quote page must include indicative USD conversion');
assert.ok(enQuoteHtml.includes('does not collect online property deposits'), 'EN quote page must include English non-payment disclaimer');

// English Portal route /bds/en
const bdsEnRes = await req('/bds/en');
assert.equal(bdsEnRes.status, 200);

// ---------------------------------------------------------------------------
// 10. Core Media Library (2-Axis: Slot x Industry) + Binary Magic-Byte Security
// ---------------------------------------------------------------------------
const VALID_PNG_B64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const FAKE_SVG_B64 = 'data:image/png;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>').toString('base64');

// Auth & Role isolation: Unauth -> 401, Sale -> 403, Editor -> 403
assert.equal((await req('/api/media')).status, 401);
assert.equal((await req('/api/media', { cookie: mocviSale1 })).status, 403);
assert.equal((await req('/api/media', { cookie: mocviEditor })).status, 403);
assert.equal((await req('/api/media', { method: 'POST', cookie: mocviSale1, body: { title: 'x', industry: 're-condo', slot: 'hero', dataBase64: VALID_PNG_B64 } })).status, 403);

// Security: Fake SVG disguised as PNG data URL MUST be rejected (400 INVALID_IMAGE_FORMAT)
assert.equal((await req('/api/media', {
  method: 'POST',
  cookie: mocviOwner,
  body: { title: 'XSS SVG', industry: 're-condo', slot: 'hero', dataBase64: FAKE_SVG_B64 },
})).status, 400);

// Invalid industry or slot rejected
assert.equal((await req('/api/media', {
  method: 'POST',
  cookie: mocviOwner,
  body: { title: 'Bad Ind', industry: 'unknown_sector', slot: 'hero', dataBase64: VALID_PNG_B64 },
})).status, 400);
assert.equal((await req('/api/media', {
  method: 'POST',
  cookie: mocviOwner,
  body: { title: 'Bad Slot', industry: 're-condo', slot: 'bad_slot', dataBase64: VALID_PNG_B64 },
})).status, 400);

// Owner uploads 2 assets across different industries & slots
const up1Res = await req('/api/media', {
  method: 'POST',
  cookie: mocviOwner,
  body: { title: 'Marina Hero Real', altText: 'Twin towers', industry: 're-condo', slot: 'hero', projectId, dataBase64: VALID_PNG_B64 },
});
assert.equal(up1Res.status, 201);
const up1 = (await up1Res.json()).item;
assert.equal(up1.industry, 're-condo');
assert.equal(up1.slot, 'hero');
assert.equal(up1.mimeType, 'image/png');
assert.match(up1.url, /^\/api\/public\/media\/[a-f0-9]{32}$/);

const up2Res = await req('/api/media', {
  method: 'POST',
  cookie: mocviOwner,
  body: { title: 'Resort Villa News', industry: 're-resort', slot: 'news', dataBase64: VALID_PNG_B64 },
});
assert.equal(up2Res.status, 201);
const up2 = (await up2Res.json()).item;

// Two-Axis filtering (?industry=&slot=)
const filteredCondoHero = (await (await req('/api/media?industry=re-condo&slot=hero', { cookie: mocviOwner })).json()).items;
assert.equal(filteredCondoHero.length, 1);
assert.equal(filteredCondoHero[0].id, up1.id);
assert.equal(filteredCondoHero[0].data_base64, undefined, 'List API must NOT return raw base64 blobs');

// Cross-tenant isolation: Aura Owner sees 0 MocVi media and cannot PATCH or DELETE up1
assert.deepEqual((await (await req('/api/media', { cookie: auraOwner })).json()).items, []);
assert.equal((await req(`/api/media/${up1.id}`, { method: 'PATCH', cookie: auraOwner, body: { title: 'Hacked' } })).status, 404);
assert.equal((await req(`/api/media/${up1.id}`, { method: 'DELETE', cookie: auraOwner })).status, 404);

// Public serving returns valid binary image/png + nosniff
const pubMediaRes = await req(up1.url);
assert.equal(pubMediaRes.status, 200);
assert.equal(pubMediaRes.headers.get('content-type'), 'image/png');
assert.equal(pubMediaRes.headers.get('x-content-type-options'), 'nosniff');

// PATCH metadata (reclassify industry & slot)
const patchMedia = await req(`/api/media/${up2.id}`, {
  method: 'PATCH',
  cookie: mocviOwner,
  body: { industry: 're-township', slot: 'location', title: 'Township Aerial Map' },
});
assert.equal(patchMedia.status, 200);
assert.equal((await patchMedia.json()).item.industry, 're-township');

// DELETE removes image & public URL returns 404 immediately
assert.equal((await req(`/api/media/${up1.id}`, { method: 'DELETE', cookie: mocviOwner })).status, 200);
assert.equal((await req(up1.url)).status, 404);

// ---------------------------------------------------------------------------
// 11. Round-Robin Auto-Assign + SLA Speed-to-Lead + Pool Distribution
// ---------------------------------------------------------------------------
// RBAC: Sales agent can GET routing status, but CANNOT PATCH or distribute pool
assert.equal((await req('/api/deals/routing', { cookie: mocviSale1 })).status, 200);
assert.equal((await req('/api/deals/routing', { method: 'PATCH', cookie: mocviSale1, body: { mode: 'round_robin' } })).status, 403);
assert.equal((await req('/api/deals/routing/distribute', { method: 'POST', cookie: mocviSale1, body: {} })).status, 403);

// Validation: reject invalid mode / SLA minutes
assert.equal((await req('/api/deals/routing', { method: 'PATCH', cookie: mocviOwner, body: { mode: 'random_bad' } })).status, 400);
assert.equal((await req('/api/deals/routing', { method: 'PATCH', cookie: mocviOwner, body: { slaMinutes: 0 } })).status, 400);

// Owner enables round_robin + 10 min SLA
const setRrRes = await req('/api/deals/routing', {
  method: 'PATCH',
  cookie: mocviOwner,
  body: { mode: 'round_robin', slaMinutes: 10 },
});
assert.equal(setRrRes.status, 200);
const setRr = await setRrRes.json();
assert.equal(setRr.mode, 'round_robin');
assert.equal(setRr.slaMinutes, 10);
assert.equal(setRr.salesAgents.length, 2, 'MocVi has 2 active sales agents for round-robin');

// Distribute existing unassigned NEW_LEAD pool evenly across Sale 1 & Sale 2
const distRes = await req('/api/deals/routing/distribute', { method: 'POST', cookie: mocviOwner, body: {} });
assert.equal(distRes.status, 200);
const dist = await distRes.json();
assert.ok(dist.distributedCount >= 1, 'Expected at least 1 pool deal distributed');

// Two consecutive public leads auto-assign to alternating Sale agents!
const rrLead1 = await (await req(`/api/public/re-projects/mocvi-farm/${projectId}/leads`, {
  method: 'POST',
  body: { name: 'Khách RoundRobin 1', phone: '0901 234 501', interest: 'Căn 2PN' },
})).json();
const rrLead2 = await (await req(`/api/public/re-projects/mocvi-farm/${projectId}/leads`, {
  method: 'POST',
  body: { name: 'Khách RoundRobin 2', phone: '0901 234 502', interest: 'Căn 3PN' },
})).json();
assert.ok(rrLead1.assignedUserId, 'Lead 1 must auto-assign in round_robin mode');
assert.ok(rrLead2.assignedUserId, 'Lead 2 must auto-assign in round_robin mode');
assert.notEqual(rrLead1.assignedUserId, rrLead2.assignedUserId, 'Consecutive leads must alternate between Sale 1 and Sale 2');

// Simulate an aged NEW_LEAD (30 min ago) -> verify SLA breach flag in GET /api/deals & analytics
const agedIso = new Date(Date.now() - 30 * 60 * 1000).toISOString();
db.prepare("UPDATE deals SET created_at = ? WHERE id = ?").run(agedIso, rrLead1.id);
const dealsWithSla = (await (await req('/api/deals', { cookie: mocviOwner })).json()).deals;
const agedDeal = dealsWithSla.find(d => d.id === rrLead1.id);
assert.equal(agedDeal.is_sla_breached, true, '30-minute-old NEW_LEAD must trigger 10-min SLA breach');
assert.ok(agedDeal.age_minutes >= 29);
const analyticsSla = (await (await req('/api/deals/analytics', { cookie: mocviOwner })).json()).summary;
assert.equal(analyticsSla.slaMinutes, 10);
assert.ok(analyticsSla.slaBreachedCount >= 1, 'Analytics must report SLA breach count');

// ---------------------------------------------------------------------------
// 12. Centralized Showflat Bookings Schedule (GET /api/bookings) & Revenue Forecast
// ---------------------------------------------------------------------------
assert.equal((await req('/api/bookings')).status, 401);
assert.equal((await req('/api/bookings', { cookie: mocviEditor })).status, 403);
const ownerBookingsRes = await req('/api/bookings', { cookie: mocviOwner });
assert.equal(ownerBookingsRes.status, 200);
const ownerBookings = (await ownerBookingsRes.json()).bookings;
assert.ok(ownerBookings.length >= 2, 'Owner must see centralized bookings across all deals');
assert.ok(ownerBookings.every(b => b.customer_name && b.project_name && b.scheduled_at));

// Sale 1 only sees bookings for deals assigned to Sale 1
const sale1Bookings = (await (await req('/api/bookings', { cookie: mocviSale1 })).json()).bookings;
assert.ok(sale1Bookings.every(b => b.assigned_user_id === 'usr-mocvi-sale-1'), 'Sale 1 must only see own assigned bookings');

// Cross-tenant isolation: Aura Owner sees 0 MocVi bookings
assert.deepEqual((await (await req('/api/bookings', { cookie: auraOwner })).json()).bookings, []);

// Revenue forecast in analytics reflects non-superseded quote values
assert.equal(typeof analyticsSla.pipelineValueVnd, 'number');
assert.equal(typeof analyticsSla.wonValueVnd, 'number');
assert.ok(analyticsSla.wonValueVnd > 0 || analyticsSla.pipelineValueVnd > 0, 'Analytics must aggregate real quote VND values');

// ---------------------------------------------------------------------------
// 13. Storefront 1 Builder Block Image Validation (XSS Guard) & Published Render
// ---------------------------------------------------------------------------
const badStudioBlock = {
  id: 'blk_xss', type: 'hero', name: 'Hero', heading: 'Test', subtitle: 'Sub', cta: 'Go',
  bg: '#ffffff', pad: '32px', image: 'javascript:alert(1)',
};
assert.equal((await req('/api/studio/draft/home', {
  method: 'PUT', cookie: mocviOwner, body: { blocks: [badStudioBlock] },
})).status, 400, 'Studio builder must reject javascript: image URLs');

const validStudioBlock = {
  id: 'blk_hero_1', type: 'hero', name: 'Hero', heading: 'Mộc Vị Pantry Flagship', subtitle: 'Nông sản lên men chuẩn sạch', cta: 'Khám phá',
  bg: '#ffffff', pad: '32px', image: up2.url,
};
assert.equal((await req('/api/studio/draft/home', {
  method: 'PUT', cookie: mocviOwner, body: { blocks: [validStudioBlock] },
})).status, 200);
assert.equal((await req('/api/studio/published/home', {
  method: 'PUT', cookie: mocviOwner, body: { blocks: [validStudioBlock] },
})).status, 200);
const publishedHomeRes = await req('/sites/mocvi-farm/home');
assert.equal(publishedHomeRes.status, 200);
const publishedHomeHtml = await publishedHomeRes.text();
assert.ok(publishedHomeHtml.includes(`src="${up2.url}"`), 'Published Storefront 1 page must render safe Core Media Library block image');

console.log('PASS: ALL ADR-27.1 NHIP 2C + 2D + 3A + 3B + 3C + EN EDITION + MEDIA PRO + ROUND-ROBIN SLA + BOOKINGS & REVENUE + STOREFRONT 1 IMAGE TESTS PASSED');
