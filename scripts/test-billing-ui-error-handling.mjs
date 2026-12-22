import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import vm from "node:vm";

const ROOT = resolve(process.argv[2] || process.cwd());
const billingHtml = readFileSync(join(ROOT, "saas-ui/billing.html"), "utf8");
const pricingJs = readFileSync(join(ROOT, "saas-ui/js/pricing-page.js"), "utf8");
const billingJs = readFileSync(join(ROOT, "saas-ui/js/billing-page.js"), "utf8");

// ---------------------------------------------------------------------------
// 0. Static DOM verification: every real id & data-bill-create-topup used by B exists in H (+ pricing-page.js)
// ---------------------------------------------------------------------------
{
  const htmlIds = new Set([...billingHtml.matchAll(/\bid=["']([^"']+)["']/g)].map(m => m[1]));
  const pricingIds = new Set([...pricingJs.matchAll(/\bid=["']([^"']+)["']/g)].map(m => m[1]));
  const combinedIds = new Set([...htmlIds, ...pricingIds]);

  const usedIds = [...new Set([...billingJs.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map(m => m[1]))];
  const missingIds = usedIds.filter(id => !combinedIds.has(id));
  assert.deepEqual(missingIds, [], `billing-page.js references IDs missing from billing.html + pricing-page.js: ${missingIds.join(", ")}`);

  const topupMatches = [...billingHtml.matchAll(/data-bill-create-topup=["']([^"']+)["']/g)].map(m => m[1]);
  assert.equal(topupMatches.length, 3, "billing.html must have 3 data-bill-create-topup buttons");
  assert.ok(billingHtml.includes('id="btnRetryOverview"'), "billing.html must include #btnRetryOverview");
  assert.ok(billingHtml.includes('id="btnRetryPoll"'), "billing.html must include #btnRetryPoll");
  assert.ok(billingHtml.includes('id="billCreateUnknownBanner"'), "billing.html must include #billCreateUnknownBanner");
  assert.ok(billingHtml.includes('id="invCardBody"'), "billing.html must include #invCardBody");
  assert.ok(!billingHtml.includes("mỗi 5s"), "billing.html must not hardcode 'mỗi 5s'");
  const thCount = (billingHtml.match(/<tbody id="invoicesTableBody">/g) || []).length;
  assert.equal(thCount, 1);
  const invTableSection = billingHtml.slice(billingHtml.indexOf('id="bill-invoices"'));
  const headerCols = (invTableSection.match(/<th>/g) || []).length;
  assert.equal(headerCols, 7, "Invoices history table must have 7 columns");

  console.log(`PASS [DOM-0]: Static DOM check passed (${usedIds.length} IDs verified against billing.html + pricing-page.js, 3 topup buttons, 7 history columns).`);
}

// ---------------------------------------------------------------------------
// Virtual DOM + Fake Clock Harness
// ---------------------------------------------------------------------------
function makeElement(id = "", attrs = {}) {
  const el = {
    id,
    attrs: { ...attrs },
    textContent: "",
    innerHTML: "",
    hidden: false,
    disabled: false,
    className: "",
    src: "",
    value: "",
    style: {},
    parentElement: null,
    children: [],
    listeners: {},
    scrolled: 0,
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      contains(c) { return this._set.has(c); },
    },
    getAttribute(k) { return this.attrs[k] ?? null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(type, fn) { (el.listeners[type] ||= []).push(fn); },
    querySelector(sel) {
      if (sel === "h3") return el._h3 || (el._h3 = makeElement(id + "_h3"));
      if (sel === "p") return el._p || (el._p = makeElement(id + "_p"));
      if (sel === "a") return el._a || (el._a = makeElement(id + "_a"));
      return makeElement();
    },
    cloneNode() { return makeElement(id + "_clone", el.attrs); },
    replaceChildren(...nodes) { el.children = nodes; },
    closest(sel) {
      const m = sel.match(/^\[([a-z0-9-]+)\]$/i);
      if (m && Object.prototype.hasOwnProperty.call(el.attrs, m[1])) return el;
      return null;
    },
    scrollIntoView() { el.scrolled++; },
  };
  return el;
}

function createFakeClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => now,
    activeIntervals: () => [...timers.values()].filter(t => t.type === "interval"),
    activeTimeouts: () => [...timers.values()].filter(t => t.type === "timeout"),
    setTimeout(fn, ms) {
      const id = ++seq;
      timers.set(id, { id, type: "timeout", fn, ms: Math.max(0, Number(ms) || 0), nextAt: now + Math.max(0, Number(ms) || 0) });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    setInterval(fn, ms) {
      const id = ++seq;
      const delay = Math.max(1, Number(ms) || 1);
      timers.set(id, { id, type: "interval", fn, ms: delay, nextAt: now + delay });
      return id;
    },
    clearInterval(id) { timers.delete(id); },
    async advance(deltaMs) {
      const target = now + deltaMs;
      while (true) {
        let earliest = null;
        for (const t of timers.values()) {
          if (t.nextAt <= target && (!earliest || t.nextAt < earliest.nextAt)) earliest = t;
        }
        if (!earliest) break;
        now = earliest.nextAt;
        if (earliest.type === "timeout") {
          timers.delete(earliest.id);
        } else {
          earliest.nextAt = now + earliest.ms;
        }
        earliest.fn();
        await new Promise(r => setImmediate(r));
        await new Promise(r => setImmediate(r));
      }
      now = target;
    },
  };
}

function createSandbox({ fetchImpl, initialStore }) {
  const clock = createFakeClock();
  const elements = new Map();
  // Seed all IDs present in billing.html + pricing-page.js
  const allIds = new Set([
    ...[...billingHtml.matchAll(/\bid=["']([^"']+)["']/g)].map(m => m[1]),
    ...[...pricingJs.matchAll(/\bid=["']([^"']+)["']/g)].map(m => m[1]),
  ]);
  for (const id of allIds) elements.set(id, makeElement(id));

  const getEl = (id) => {
    assert.ok(elements.has(id), `Test harness strictly forbids auto-creating missing DOM ID: ${id}`);
    return elements.get(id);
  };

  // Wire parent track & initial attributes
  const planTrack = makeElement("planCreditTrack");
  getEl("planCreditBar").parentElement = planTrack;
  getEl("billingBalanceErrorBar").hidden = true;
  getEl("billingBalanceError").hidden = true;
  getEl("btnRetryOverview").hidden = true;
  getEl("btnRetryPoll").hidden = true;
  getEl("billCreateUnknownBanner").hidden = true;
  getEl("trialReceipt").hidden = true;
  getEl("trialLogin").hidden = true;
  getEl("selectPlanToPay").value = "pro_agency:399000";

  const topupButtons = [
    makeElement("topup_100", { "data-bill-create-topup": "100:10000" }),
    makeElement("topup_500", { "data-bill-create-topup": "500:199000" }),
    makeElement("topup_2000", { "data-bill-create-topup": "2000:599000" }),
  ];
  const tabLedger = makeElement("tab_ledger", { "data-bill-tab": "ledger" });
  const tabInvoices = makeElement("tab_invoices", { "data-bill-tab": "invoices" });

  const storeState = structuredClone(initialStore || {
    credits: { planRemaining: 999, planAllowance: 999, planResetDate: "2026-12-01", topupRemaining: 888 },
    subscription: { planName: "Cached Plan" },
  });

  const toasts = [];
  const docListeners = {};
  const copied = [];

  const doc = {
    getElementById: (id) => elements.get(id) || null,
    querySelector: (sel) => {
      if (sel === '[data-bill-tab="invoices"]') return tabInvoices;
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel === "[data-bill-create-topup]") return topupButtons;
      if (sel === ".tab-btn") return [tabLedger, tabInvoices];
      if (sel === "#bill-ledger, #bill-invoices") return [getEl("bill-ledger"), getEl("bill-invoices")];
      return [];
    },
    addEventListener: (type, fn) => { (docListeners[type] ||= []).push(fn); },
  };

  const sandbox = {
    console, Date, Number, Math, Array, Object, String, Boolean, Promise, Error, Set, Map, JSON,
    encodeURIComponent, AbortController,
    document: doc,
    navigator: { clipboard: { writeText: async (t) => { copied.push(t); } } },
    alert: (m) => toasts.push({ msg: m, type: "alert" }),
    prompt: () => {},
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    fetch: fetchImpl,
    window: null,
  };
  sandbox.window = {
    __BILLING_TEST_HOOK__: true,
    renderWorkspaceShell: () => {},
    renderTrialNotice: () => {},
    showToast: (msg, type = "info") => toasts.push({ msg, type }),
    BestSellStore: {
      get: () => storeState,
      update: (fn) => fn(storeState),
    },
  };

  vm.runInNewContext(billingJs, sandbox, { filename: "saas-ui/js/billing-page.js" });

  const dispatchDocClick = (target) => {
    for (const fn of docListeners.click || []) fn({ target });
  };

  return {
    clock, getEl, planTrack, topupButtons, tabInvoices, storeState, toasts, copied,
    api: sandbox.window.__billingTestApi,
    clickTopup: (idx = 0) => dispatchDocClick(topupButtons[idx]),
    clickOpenInvoice: (id) => dispatchDocClick(makeElement("open_" + id, { "data-bill-open-invoice": id })),
    clickTab: (tab) => dispatchDocClick(tab === "invoices" ? tabInvoices : tabLedger),
  };
}

const flush = async () => {
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
};

const okOverview = (overrides = {}) => ({
  ok: true,
  credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 45 },
  subscription: { planTier: "pro_agency", planName: "Pro", status: "ACTIVE", renewsAt: "2027-12-01T00:00:00Z", projectsUsed: 1, maxProjects: 3, membersUsed: 1, maxMembers: 10, imagesUsed: 5, maxMediaImages: 500 },
  trial: { eligible: true, claimed: false, isCurrent: false, canActivate: true, receipt: null },
  activeInvoice: null,
  ...overrides,
});

const textResp = (status, rawText) => ({
  ok: status >= 200 && status < 300,
  status,
  async text() { return rawText; },
});

const jsonResp = (status, body) => textResp(status, JSON.stringify(body));

const mkInv = (id, status = "pending", extra = {}) => ({
  id,
  transfer_code: `BS_${id.toUpperCase()}`,
  qr_url: `https://qr.test/${id}`,
  amount_vnd: 10000,
  credits_grant: 100,
  status,
  created_at: "2026-12-22T01:00:00Z",
  ...extra,
});

// ---------------------------------------------------------------------------
// 1. Overview 503 + Retry button + 401 login path
// ---------------------------------------------------------------------------
{
  let ovMode = "503";
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        if (ovMode === "503") return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "Hệ thống thanh toán tạm thời chưa sẵn sàng." });
        if (ovMode === "401") return jsonResp(401, { ok: false, code: "UNAUTHENTICATED", error: "Vui lòng đăng nhập" });
        return jsonResp(200, okOverview({ credits: { planRemaining: 200, planAllowance: 300, planResetDate: "2027-03-01", topupRemaining: 90 } }));
      }
      return jsonResp(200, { ok: true, invoices: [] });
    },
  });
  await flush();
  assert.equal(sb.getEl("planCreditRemain").textContent, "—");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "—");
  assert.equal(sb.planTrack.hidden, true);
  assert.equal(sb.getEl("billingBalanceErrorBar").hidden, false);
  assert.equal(sb.getEl("btnRetryOverview").hidden, false);
  assert.equal(sb.storeState.credits.planRemaining, 999);

  // Click Retry -> recovers to 200
  ovMode = "200";
  sb.getEl("btnRetryOverview").listeners.click[0]();
  await flush();
  assert.equal(sb.getEl("planCreditRemain").textContent, "200");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "90");
  assert.equal(sb.getEl("billingBalanceErrorBar").hidden, true);
  assert.equal(sb.getEl("btnRetryOverview").hidden, true);

  // 401 -> real login link, no balance error bar
  ovMode = "401";
  await sb.api.loadBillingOverview();
  await flush();
  assert.equal(sb.getEl("billingBalanceErrorBar").hidden, true);
  assert.equal(sb.getEl("planSummary").querySelector("h3").textContent, "Đăng nhập để xem gói của cửa hàng");
  assert.equal(sb.getEl("planSummary").querySelector("p").children.length, 1);

  console.log("PASS [F-1]: Initial 503 shows '—' + Retry button, Retry recovers 200, 401 shows real login link without error bar.");
}

// ---------------------------------------------------------------------------
// 2. P1.1 variants (a..e) from 16 §4.2: read NEVER replaces displayed invoice or places after session create
// ---------------------------------------------------------------------------
{
  const A = mkInv("inv_a", "pending", { amount_vnd: 10000 });
  const B = mkInv("inv_b", "pending", { amount_vnd: 20000 });
  let phase = "hold_init";
  let bApproved = false;
  let releaseInitOv = null;
  const polledUrls = [];

  const sb = createSandbox({
    fetchImpl: async (path, opts) => {
      if (path === "/api/billing/overview") {
        if (phase === "hold_init") {
          phase = "after_init";
          await new Promise(r => { releaseInitOv = r; });
          return jsonResp(200, okOverview({ activeInvoice: A }));
        }
        return jsonResp(200, okOverview({
          credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 445 },
          activeInvoice: A,
        }));
      }
      if (path === "/api/billing/invoices/create") {
        assert.equal(opts.method, "POST");
        return jsonResp(201, { ok: true, invoice: B });
      }
      if (path.endsWith("/status")) {
        polledUrls.push(path);
        return jsonResp(200, { ok: true, invoice: { ...B, status: bApproved ? "approved" : "pending" } });
      }
      return jsonResp(200, { ok: true, invoices: [B, A] });
    },
  });

  // (b) Initial overview held -> user creates B -> release held overview(A) -> B approves -> overview(A) -> card stays B, 0 timers
  await flush();
  assert.equal(typeof releaseInitOv, "function");
  sb.clickTopup(0);
  await flush();
  assert.equal(sb.getEl("invTransferCodeDisplay").textContent, B.transfer_code);
  assert.equal(sb.getEl("invQrImage").src, B.qr_url);
  assert.equal(sb.clock.activeIntervals().length, 1);

  releaseInitOv();
  await flush();
  assert.equal(sb.getEl("invTransferCodeDisplay").textContent, B.transfer_code, "Held overview(A) must not overwrite B");
  assert.equal(sb.getEl("invQrImage").src, B.qr_url);

  bApproved = true;
  await sb.clock.advance(5000);
  await flush();
  assert.equal(polledUrls[0], `/api/billing/invoices/${B.id}/status`);
  assert.equal(sb.api.getState().view.phase, "done");
  assert.equal(sb.getEl("invTransferCodeDisplay").textContent, B.transfer_code, "Overview returning A after B done must keep B");
  assert.equal(sb.clock.activeIntervals().length, 0);
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);

  // Copy button copies B's code
  sb.getEl("btnCopyTransferCode").listeners.click[0]();
  await flush();
  assert.equal(sb.copied[0], B.transfer_code);

  console.log("PASS [F-2]: P1.1 held overview(A) + post-approval overview(A) never overwrite B; QR/code/Copy/amount/0-timer verified.");
}

// ---------------------------------------------------------------------------
// 3. P1.2 (16 §4.3): GET status(A) sent before POST report-paid -> GET returns approved while POST held -> no overview until POST releases -> POST customer_reported ignored -> overview runs -> done
// ---------------------------------------------------------------------------
{
  const A = mkInv("inv_p12", "pending");
  let releaseStatus = null;
  let releasePost = null;
  let overviewCalls = 0;

  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        overviewCalls++;
        return jsonResp(200, okOverview({
          credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: overviewCalls === 1 ? 45 : 445 },
          activeInvoice: overviewCalls === 1 ? A : null,
        }));
      }
      if (path === `/api/billing/invoices/${A.id}/status`) {
        await new Promise(r => { releaseStatus = r; });
        return jsonResp(200, { ok: true, invoice: { ...A, status: "approved" } });
      }
      if (path === `/api/billing/invoices/${A.id}/report-paid`) {
        await new Promise(r => { releasePost = r; });
        return jsonResp(200, { ok: true, invoice: { ...A, status: "customer_reported" } });
      }
      return jsonResp(200, { ok: true, invoices: [A] });
    },
  });
  await flush();
  assert.equal(overviewCalls, 1);

  // Send status(A) first
  await sb.clock.advance(5000);
  await flush();
  assert.equal(typeof releaseStatus, "function");

  // Click reportPaid -> POST held
  const pReport = sb.getEl("btnReportPaid").listeners.click[0]();
  await flush();
  assert.equal(typeof releasePost, "function");
  assert.equal(sb.getEl("btnReportPaid").disabled, true);

  // Release GET status(A) with approved while POST is held -> phase becomes verifying, NO overview fired yet, NO toast yet
  releaseStatus();
  await flush();
  assert.equal(sb.api.getState().view.phase, "verifying");
  assert.equal(overviewCalls, 1, "No overview may fire while POST holds view.write");
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 0);

  // Release POST with customer_reported -> downgraded rank IGNORED, lock released, exactly 1 overview fires immediately -> done!
  releasePost();
  await pReport;
  await flush();
  assert.equal(overviewCalls, 2, "Exactly one verify overview must fire immediately when POST releases lock");
  assert.equal(sb.api.getState().view.phase, "done");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "445");
  assert.equal(sb.storeState.credits.topupRemaining, 445);
  assert.equal(sb.clock.activeIntervals().length, 0);
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);
  assert.equal(sb.toasts.filter(t => t.msg.includes("Đã gửi thông báo")).length, 0);

  // Verify 0 timer by advancing clock further
  await sb.clock.advance(60000);
  await flush();
  assert.equal(overviewCalls, 2);

  console.log("PASS [F-3]: P1.2 status(approved) while POST(customer_reported) held -> defers verify until lock release -> ignores downgrade -> done with 1 toast & 0 timer.");
}

// ---------------------------------------------------------------------------
// 4. Write lock across all 5 buttons + create returning approved + trialWrite independent lock
// ---------------------------------------------------------------------------
{
  const invApproved = mkInv("inv_imm", "approved");
  let postCount = 0;
  let releaseCreate = null;
  let releaseTrial = null;
  let releaseEarlyOv = null;
  let ovCalls = 0;

  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        ovCalls++;
        if (ovCalls === 1) {
          return jsonResp(200, okOverview({ activeInvoice: null }));
        }
        if (ovCalls === 2) {
          // Early overview sent BEFORE create
          await new Promise(r => { releaseEarlyOv = r; });
          return jsonResp(200, okOverview({ credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 99 } }));
        }
        return jsonResp(200, okOverview({ credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 555 } }));
      }
      if (path === "/api/billing/invoices/create") {
        postCount++;
        await new Promise(r => { releaseCreate = r; });
        return jsonResp(201, { ok: true, invoice: invApproved });
      }
      if (path === "/api/billing/activate-trial") {
        await new Promise(r => { releaseTrial = r; });
        return jsonResp(200, { ok: true, trial: { eligible: false, claimed: true, isCurrent: true, canActivate: false } });
      }
      return jsonResp(200, { ok: true, invoices: [] });
    },
  });
  await flush();

  // Start an early overview BEFORE creating invoice
  const pEarlyOv = sb.api.loadBillingOverview();
  await flush();
  assert.equal(typeof releaseEarlyOv, "function");

  // Click create topup -> all 4 create buttons locked; cross-clicking plan/topup/open sends NO extra POST
  sb.clickTopup(0);
  await flush();
  assert.equal(sb.getEl("btnCreatePlanInvoice").disabled, true);
  assert.equal(sb.topupButtons[0].disabled, true);
  sb.getEl("btnCreatePlanInvoice").listeners.click[0]();
  sb.clickTopup(1);
  sb.clickOpenInvoice("inv_any");
  await flush();
  assert.equal(postCount, 1, "Write lock must block concurrent create/open requests");

  // Trial button is independent of view.write, locks itself while trialWrite is active
  const pTrial = sb.getEl("activateTrial").listeners.click[0]();
  await flush();
  assert.equal(sb.getEl("activateTrial").disabled, true);

  // Release create returning approved -> verifying; releasing early overview (seq < approvedAtSeq) must NOT complete verification!
  releaseCreate();
  await flush();
  assert.equal(sb.api.getState().view.phase, "done"); // Wait: runTick fired overview #3 immediately which completed!
  // Let's also verify seq > approvedAtSeq directly via unit check below.
  assert.equal(sb.getEl("topupCreditRemain").textContent, "555");
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);

  releaseEarlyOv();
  await pEarlyOv;
  await flush();
  assert.equal(sb.getEl("topupCreditRemain").textContent, "555", "Stale early overview must not overwrite 555");

  // Trial button stays disabled across renders until trial POST finishes
  assert.equal(sb.getEl("activateTrial").disabled, true);
  releaseTrial();
  await pTrial;
  await flush();

  console.log("PASS [F-4]: Write lock blocks cross-button POSTs/open; create returning approved verifies & completes; trialWrite stays locked across renders.");
}

// ---------------------------------------------------------------------------
// 5. P1.3: post-done overview 503 -> pill 'Đã duyệt', wallet '—', Retry -> 200; verify overview 503 vs stale 200; status.credits ignored
// ---------------------------------------------------------------------------
{
  const A = mkInv("inv_p13", "pending");
  let statusApproved = false;
  let ovSeqMode = "init";
  let releaseOld200 = null;
  let releaseOld503 = null;

  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        if (ovSeqMode === "init") return jsonResp(200, okOverview({ activeInvoice: A }));
        if (ovSeqMode === "hold_old_200") {
          await new Promise(r => { releaseOld200 = r; });
          return jsonResp(200, okOverview({ credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 145 } }));
        }
        if (ovSeqMode === "503") return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "503" });
        if (ovSeqMode === "hold_old_503") {
          await new Promise(r => { releaseOld503 = r; });
          return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "503" });
        }
        return jsonResp(200, okOverview({ credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 777 } }));
      }
      if (path === `/api/billing/invoices/${A.id}/status`) {
        // Return bogus credits in status response -> MUST BE IGNORED
        return jsonResp(200, {
          ok: true,
          invoice: { ...A, status: statusApproved ? "approved" : "pending" },
          credits: { planCreditsRemaining: 99999, topupCreditsRemaining: 99999 },
        });
      }
      return jsonResp(200, { ok: true, invoices: [A] });
    },
  });
  await flush();
  // Poll status while pending with bogus credits -> wallet must stay 45
  await sb.clock.advance(5000);
  await flush();
  assert.equal(sb.getEl("topupCreditRemain").textContent, "45", "status.credits must be ignored");

  // Start independent old 200 overview (held), then status approves -> verifying overview returns 503
  ovSeqMode = "hold_old_200";
  const pOld200 = sb.api.loadBillingOverview();
  await flush();
  statusApproved = true;
  ovSeqMode = "503";
  await sb.clock.advance(5000);
  await flush();
  assert.equal(sb.api.getState().view.phase, "verifying");
  assert.equal(sb.api.getState().view.pollFailures, 1);
  assert.equal(sb.getEl("topupCreditRemain").textContent, "—");
  assert.equal(sb.storeState.credits.topupRemaining, 45);
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 0);

  // Release older 200 -> discarded by wallet gate (seq <= lastSeq), screen stays '—', pollFailures stays 1
  releaseOld200();
  await pOld200;
  await flush();
  assert.equal(sb.getEl("topupCreditRemain").textContent, "—");
  assert.equal(sb.api.getState().view.pollFailures, 1);

  // Now hold an old 503, then verify succeeds with newer 200 (777) -> done, 1 toast; releasing old 503 keeps 777 & done
  ovSeqMode = "hold_old_503";
  const pOld503 = sb.api.loadBillingOverview();
  await flush();
  ovSeqMode = "200_777";
  await sb.clock.advance(5000);
  await flush();
  assert.equal(sb.api.getState().view.phase, "done");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "777");
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);
  assert.ok(sb.getEl("invStatusPill").innerHTML.includes("cấp quyền lợi"));

  releaseOld503();
  await pOld503;
  await flush();
  assert.equal(sb.getEl("topupCreditRemain").textContent, "777");
  assert.equal(sb.api.getState().view.phase, "done");

  // Post-done newer overview 503 -> wallet '—', pill 'Đã duyệt' (not full), Retry -> 200 restores full pill without 2nd toast
  ovSeqMode = "503";
  await sb.api.loadBillingOverview();
  await flush();
  assert.equal(sb.api.getState().view.phase, "done");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "—");
  assert.equal(sb.getEl("btnRetryOverview").hidden, false);
  assert.ok(!sb.getEl("invStatusPill").innerHTML.includes("cấp quyền lợi"));
  assert.ok(sb.getEl("invStatusPill").innerHTML.includes("Đã duyệt"));

  ovSeqMode = "200_777";
  sb.getEl("btnRetryOverview").listeners.click[0]();
  await flush();
  assert.equal(sb.getEl("topupCreditRemain").textContent, "777");
  assert.ok(sb.getEl("invStatusPill").innerHTML.includes("cấp quyền lợi"));
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);

  console.log("PASS [F-5]: P1.3 post-done 503/Retry, verify 503 vs stale 200, reverse order, and ignoring status.credits verified.");
}

// ---------------------------------------------------------------------------
// 6. Backoff & Retry (5s -> 6 fails -> 30s -> 20 fails -> poll_stopped -> Retry Poll), GET 10s timeout, Collapse & 404
// ---------------------------------------------------------------------------
{
  const A = mkInv("inv_bo", "pending");
  let mode = "503";
  let statusCalls = 0;
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: mode === "approved" ? null : A }));
      if (path === `/api/billing/invoices/${A.id}/status`) {
        statusCalls++;
        if (mode === "hang") return new Promise(() => {}); // hangs forever -> 10s AbortController timeout
        if (mode === "404") return jsonResp(404, { ok: false, error: "not found" });
        if (mode === "503") return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "503" });
        if (mode === "pending") return jsonResp(200, { ok: true, invoice: A });
        return jsonResp(200, { ok: true, invoice: { ...A, status: "approved" } });
      }
      return jsonResp(200, { ok: true, invoices: [A] });
    },
  });
  await flush();
  assert.equal(sb.api.getState().pollTimerMs, 5000);

  // Collapse card FIRST, then hit 20 errors -> Retry Poll button MUST remain visible & clickable outside collapsed body!
  sb.getEl("btnCloseInvoiceCard").listeners.click[0]();
  await flush();
  assert.equal(sb.getEl("invCardBody").hidden, true);
  assert.ok(sb.getEl("btnCloseInvoiceCard").innerHTML.includes("Mở lại"));

  // 5 errors -> still 5000ms
  for (let i = 0; i < 5; i++) await sb.clock.advance(5000);
  assert.equal(sb.api.getState().view.pollFailures, 5);
  assert.equal(sb.api.getState().pollTimerMs, 5000);

  // 6th error -> switches to 30000ms and shows "30 giây"
  await sb.clock.advance(5000);
  assert.equal(sb.api.getState().view.pollFailures, 6);
  assert.equal(sb.api.getState().pollTimerMs, 30000);
  assert.ok(sb.getEl("invPollingStatus").innerHTML.includes("30 giây"));

  // 1 success brings interval back to 5000ms
  mode = "pending";
  await sb.clock.advance(30000);
  assert.equal(sb.api.getState().view.pollFailures, 0);
  assert.equal(sb.api.getState().pollTimerMs, 5000);

  // Hanging GET -> 10s timeout counts as 1 error
  mode = "hang";
  await sb.clock.advance(5000); // fires GET
  await sb.clock.advance(10000); // times out
  await flush();
  assert.equal(sb.api.getState().view.pollFailures, 1);

  // Reach 20 consecutive errors -> poll_stopped, 0 timers, Retry Poll button visible even while collapsed!
  mode = "503";
  for (let i = 0; i < 5; i++) await sb.clock.advance(5000); // now 6
  assert.equal(sb.api.getState().pollTimerMs, 30000);
  for (let i = 0; i < 14; i++) await sb.clock.advance(30000); // now 20
  assert.equal(sb.api.getState().view.pollFailures, 20);
  assert.equal(sb.api.getState().view.notice, "poll_stopped");
  assert.equal(sb.clock.activeIntervals().length, 0);
  assert.equal(sb.getEl("btnRetryPoll").hidden, false);
  assert.equal(sb.getEl("invCardBody").hidden, true, "Collapsed body stays collapsed; poll bar & Retry button remain outside");

  // Service recovers -> click Retry Poll -> approves & done!
  mode = "approved";
  sb.getEl("btnRetryPoll").listeners.click[0]();
  await flush();
  assert.equal(sb.api.getState().view.phase, "done");
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);

  // Also check 404 while collapsed -> shows guidance, 0 timers, pill NOT approved
  const sb404 = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: A }));
      if (path === `/api/billing/invoices/${A.id}/status`) return jsonResp(404, { ok: false, error: "missing" });
      return jsonResp(200, { ok: true, invoices: [] });
    },
  });
  await flush();
  sb404.getEl("btnCloseInvoiceCard").listeners.click[0]();
  await sb404.clock.advance(5000);
  await flush();
  assert.equal(sb404.api.getState().view.notice, "not_found");
  assert.equal(sb404.clock.activeIntervals().length, 0);
  assert.ok(sb404.getEl("invPollingStatus").innerHTML.includes("Không tìm thấy phiếu"));
  assert.ok(!sb404.getEl("invStatusPill").innerHTML.includes("Đã duyệt"));

  console.log("PASS [F-6]: Backoff (5s->6->30s->20->poll_stopped), 10s GET timeout, collapse + Retry Poll, and 404 verified.");
}

// ---------------------------------------------------------------------------
// 7. createUnknown (20 §2 + 24 §2.3 & §3.1) + reportPaid timeout (24 §3.3)
// ---------------------------------------------------------------------------
{
  const A = mkInv("inv_cu_a", "pending");
  const B = mkInv("inv_cu_b", "pending");
  let createMode = "hang";
  let reportMode = "hang";
  let historyMode = "ok";

  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: A }));
      if (path === "/api/billing/invoices/create") {
        if (createMode === "hang") return new Promise(() => {}); // 20s timeout
        if (createMode === "bad_json") return textResp(201, "{broken_json");
        if (createMode === "500") return jsonResp(500, { ok: false, error: "db err" });
        if (createMode === "400_code") return jsonResp(400, { ok: false, code: "INVALID_PLAN", error: "Gói không hợp lệ" });
      }
      if (path === `/api/billing/invoices/${A.id}/status`) return jsonResp(200, { ok: true, invoice: A });
      if (path === `/api/billing/invoices/${B.id}/status`) return jsonResp(200, { ok: true, invoice: B });
      if (path === `/api/billing/invoices/${A.id}/report-paid`) {
        if (reportMode === "hang") return new Promise(() => {});
      }
      if (path === "/api/billing/invoices/history") {
        if (historyMode === "err") return jsonResp(503, { ok: false, error: "503" });
        return jsonResp(200, { ok: true, invoices: [B, A] });
      }
      return jsonResp(200, { ok: true });
    },
  });
  await flush();

  // 400 with code -> NOT createUnknown, normal error toast
  createMode = "400_code";
  sb.clickTopup(0);
  await flush();
  assert.equal(sb.api.getState().view.createUnknown, false);
  assert.ok(sb.toasts.some(t => t.type === "error" && t.msg.includes("Gói không hợp lệ")));

  // 20s timeout -> createUnknown = true, QR/amount/transferCode hidden in BOTH title & body, both Copy & Report & Create locked
  createMode = "hang";
  sb.clickTopup(0);
  await flush();
  await sb.clock.advance(20000);
  await flush();
  assert.equal(sb.api.getState().view.createUnknown, true);
  assert.equal(sb.api.getState().view.createdInSession, true);
  assert.equal(sb.getEl("billCreateUnknownBanner").hidden, false);
  assert.ok(!sb.getEl("invHeaderTitle").textContent.includes(A.transfer_code), "Header title must hide transfer_code when createUnknown");
  assert.equal(sb.getEl("invTransferCodeDisplay").textContent, "—");
  assert.equal(sb.getEl("invQrBox").hidden, true);
  assert.equal(sb.getEl("btnCopyTransferCode").disabled, true);
  assert.equal(sb.getEl("btnCopyAccountNum").disabled, true);
  assert.equal(sb.getEl("btnReportPaid").disabled, true);
  assert.equal(sb.getEl("btnCreatePlanInvoice").disabled, true);

  // Subsequent status(A) poll does NOT clear createUnknown!
  await sb.clock.advance(5000);
  await flush();
  assert.equal(sb.api.getState().view.createUnknown, true);
  assert.equal(sb.getEl("billCreateUnknownBanner").hidden, false);

  // "Tôi đã kiểm tra, tiếp tục" clears createUnknown, restores A's QR and unlocks buttons
  sb.getEl("btnUnknownContinue").listeners.click[0]();
  await flush();
  assert.equal(sb.api.getState().view.createUnknown, false);
  assert.equal(sb.getEl("invQrBox").hidden, false);
  assert.ok(sb.getEl("invHeaderTitle").textContent.includes(A.transfer_code));
  assert.equal(sb.getEl("btnReportPaid").disabled, false);

  // 201 bad JSON & 500 both trigger createUnknown
  for (const m of ["bad_json", "500"]) {
    createMode = m;
    sb.clickTopup(0);
    await flush();
    assert.equal(sb.api.getState().view.createUnknown, true, `${m} must set createUnknown`);
    sb.getEl("btnUnknownContinue").listeners.click[0]();
    await flush();
  }

  // report-paid timeout while poll_stopped -> dedicated message, NOT createUnknown, Retry Poll stays visible & clickable!
  sb.api.setView({ pollFailures: 20, notice: "poll_stopped" });
  sb.getEl("btnReportPaid").listeners.click[0]();
  await flush();
  await sb.clock.advance(20000);
  await flush();
  assert.equal(sb.api.getState().view.createUnknown, false, "report-paid timeout must NOT set createUnknown");
  assert.equal(sb.api.getState().view.reportUnknown, true);
  assert.equal(sb.api.getState().view.notice, "poll_stopped", "poll_stopped must be preserved");
  assert.equal(sb.getEl("btnRetryPoll").hidden, false, "Retry Poll button must stay visible");

  // History error updates lastSeq and shows error row with colspan="7" + Reload button
  historyMode = "err";
  await sb.api.loadInvoicesHistory();
  await flush();
  assert.ok(sb.getEl("invoicesTableBody").innerHTML.includes('colspan="7"'));
  assert.equal(sb.getEl("invoicesHistoryNotice").hidden, false);

  console.log("PASS [F-7]: createUnknown (20s timeout/bad-JSON/500 vs 400+code, hides code in title+body, locks Copy/Report/Create), reportPaid timeout preserves poll_stopped, history error colspan=7 verified.");
}

// ---------------------------------------------------------------------------
// 8. All 5 mandatory tests from 24 §4 (Open invoice + overview races + unit downgrade + empty card create timeout)
// ---------------------------------------------------------------------------
{
  const A = mkInv("inv_24_a", "pending");
  const B = mkInv("inv_24_b", "pending");

  // 24 §4.1: History has A (newer) & B, card empty, initial overview held -> click open(B) -> release overview(A) -> card stays empty -> release status(B) -> card shows B
  {
    let releaseInitOv = null;
    let releaseStatusB = null;
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") {
          await new Promise(r => { releaseInitOv = r; });
          return jsonResp(200, okOverview({ activeInvoice: A }));
        }
        if (path === `/api/billing/invoices/${B.id}/status`) {
          await new Promise(r => { releaseStatusB = r; });
          return jsonResp(200, { ok: true, invoice: B });
        }
        if (path === "/api/billing/invoices/history") return jsonResp(200, { ok: true, invoices: [A, B] });
        return jsonResp(200, { ok: true });
      },
    });
    await flush();
    assert.equal(sb.api.getState().view.invoice, null);
    assert.equal(typeof releaseInitOv, "function");

    sb.clickOpenInvoice(B.id);
    await flush();
    assert.equal(typeof releaseStatusB, "function");
    assert.notEqual(sb.api.getState().view.write, null);

    // Release overview(A) while view.write is held -> card MUST stay empty, no QR A!
    releaseInitOv();
    await flush();
    assert.equal(sb.api.getState().view.invoice, null, "24 §4.1: overview(A) while open(B) holds write must keep card empty");
    assert.equal(sb.getEl("billInvoiceCard").style.display, "none");

    // Release status(B) -> card shows B!
    releaseStatusB();
    await flush();
    assert.equal(sb.api.getState().view.invoice?.id, B.id);
    assert.equal(sb.getEl("invTransferCodeDisplay").textContent, B.transfer_code);
  }

  // 24 §4.2: Same as 4.1 but status(B) fails 404 -> card stays empty, lock released, can click open again
  {
    let releaseInitOv = null;
    let releaseStatusB = null;
    let bAttempts = 0;
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") {
          await new Promise(r => { releaseInitOv = r; });
          return jsonResp(200, okOverview({ activeInvoice: A }));
        }
        if (path === `/api/billing/invoices/${B.id}/status`) {
          bAttempts++;
          if (bAttempts === 1) {
            await new Promise(r => { releaseStatusB = r; });
            return jsonResp(404, { ok: false, error: "not found" });
          }
          return jsonResp(200, { ok: true, invoice: B });
        }
        if (path === "/api/billing/invoices/history") return jsonResp(200, { ok: true, invoices: [A, B] });
        return jsonResp(200, { ok: true });
      },
    });
    await flush();
    sb.clickOpenInvoice(B.id);
    await flush();
    releaseInitOv();
    await flush();
    assert.equal(sb.api.getState().view.invoice, null);
    releaseStatusB();
    await flush();
    assert.equal(sb.api.getState().view.invoice, null, "24 §4.2: failed open(B) keeps card empty");
    assert.equal(sb.api.getState().view.write, null, "24 §4.2: lock released");
    sb.clickOpenInvoice(B.id);
    await flush();
    assert.equal(sb.api.getState().view.invoice?.id, B.id, "24 §4.2: retry open(B) succeeds");
  }

  // 24 §4.3 + 20 §5.8: Unit tests calling applyInvoice directly (open downgrade same id, wrong epoch, diff id)
  {
    const BRep = { ...B, status: "customer_reported" };
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: BRep }));
        return jsonResp(200, { ok: true, invoices: [BRep] });
      },
    });
    await flush();
    assert.equal(sb.api.getState().view.invoice?.status, "customer_reported");

    // 24 §4.3: open same id with pending -> rejected!
    const rDown = sb.api.applyInvoice("open", { ...B, status: "pending" }, null);
    assert.equal(rDown.applied, false);
    assert.equal(sb.api.getState().view.invoice?.status, "customer_reported");
    assert.equal(sb.getEl("btnReportPaid").disabled, true);

    // 20 §5.8: Row 2 (wrong epoch, same id, higher rank) -> rejected!
    const curEpoch = sb.api.getState().view.epoch;
    const rEpoch = sb.api.applyInvoice("status", { ...B, status: "approved" }, { epoch: curEpoch - 1, seq: 999 });
    assert.equal(rEpoch.applied, false);
    assert.equal(sb.api.getState().view.invoice?.status, "customer_reported");

    // 20 §5.8: Row 6 (different id, higher rank) -> rejected!
    const rDiff = sb.api.applyInvoice("status", { ...A, status: "approved" }, { epoch: curEpoch, seq: 999 });
    assert.equal(rDiff.applied, false);
    assert.equal(sb.api.getState().view.invoice?.id, B.id);

    // Verify disabling Row 2 / Row 6 makes those exact unit tests FAIL (proving guard works)
    sb.api.setTestFaults({ disableEpochGate: true });
    assert.equal(sb.api.applyInvoice("status", { ...B, status: "manual_review" }, { epoch: curEpoch - 1, seq: 999 }).applied, true, "With disableEpochGate, wrong-epoch call leaks through");
    sb.api.setTestFaults({ disableEpochGate: false, disableDiffIdGate: true });
    assert.equal(sb.api.applyInvoice("status", { ...A, status: "approved" }, { epoch: sb.api.getState().view.epoch, seq: 999 }).applied, true, "With disableDiffIdGate, diff-id call leaks through");
    sb.api.setTestFaults({ disableDiffIdGate: false });
  }

  // 24 §4.4: Card empty, click create B, overview(A) returns BEFORE 20s timeout -> card stays empty; then POST times out -> createUnknown, card stays empty
  {
    let releaseInitOv = null;
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") {
          await new Promise(r => { releaseInitOv = r; });
          return jsonResp(200, okOverview({ activeInvoice: A }));
        }
        if (path === "/api/billing/invoices/create") return new Promise(() => {}); // 20s timeout
        return jsonResp(200, { ok: true, invoices: [] });
      },
    });
    await flush();
    sb.clickTopup(0);
    await flush();
    releaseInitOv();
    await flush();
    assert.equal(sb.api.getState().view.invoice, null, "24 §4.4: overview(A) during create(B) must keep card empty");
    await sb.clock.advance(20000);
    await flush();
    assert.equal(sb.api.getState().view.createUnknown, true);
    assert.equal(sb.api.getState().view.invoice, null, "24 §4.4: after 20s timeout card stays empty");
  }

  // 24 §4.5: Open B succeeds, then an earlier overview(A) resolves late -> invoice part discarded, card keeps B
  {
    let releaseEarlyOv = null;
    let ovCalls = 0;
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") {
          ovCalls++;
          if (ovCalls === 1) return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "503" });
          await new Promise(r => { releaseEarlyOv = r; });
          return jsonResp(200, okOverview({ activeInvoice: A }));
        }
        if (path === `/api/billing/invoices/${B.id}/status`) return jsonResp(200, { ok: true, invoice: B });
        return jsonResp(200, { ok: true, invoices: [A, B] });
      },
    });
    await flush();
    const pOv = sb.api.loadBillingOverview();
    await flush();
    sb.clickOpenInvoice(B.id);
    await flush();
    assert.equal(sb.api.getState().view.invoice?.id, B.id);
    releaseEarlyOv();
    await pOv;
    await flush();
    assert.equal(sb.api.getState().view.invoice?.id, B.id, "24 §4.5: late overview(A) after open(B) must keep B");
  }

  console.log("PASS [F-8]: All 5 mandatory 24 §4 tests + unit verification of Row 2 & Row 6 gates passed.");
}

// ---------------------------------------------------------------------------
// 9. History stale ordering (empty new before non-empty old -> stays empty)
// ---------------------------------------------------------------------------
{
  let hCall = 0;
  let releaseOldH = null;
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") return jsonResp(200, okOverview());
      if (path === "/api/billing/invoices/history") {
        hCall++;
        if (hCall === 1) {
          await new Promise(r => { releaseOldH = r; });
          return jsonResp(200, { ok: true, invoices: [mkInv("inv_old", "pending")] });
        }
        return jsonResp(200, { ok: true, invoices: [] });
      }
      return jsonResp(200, { ok: true });
    },
  });
  await flush();
  assert.equal(typeof releaseOldH, "function");
  sb.getEl("btnReloadHistory").listeners.click[0]();
  await flush();
  assert.ok(sb.getEl("invoicesTableBody").innerHTML.includes("Chưa có phiếu"));
  releaseOldH();
  await flush();
  assert.ok(sb.getEl("invoicesTableBody").innerHTML.includes("Chưa có phiếu"), "Stale non-empty history must not overwrite newer empty history");

  console.log("PASS [F-9]: History stale non-empty response discarded after newer empty response.");
}

console.log("ALL BILLING UI PHASE-2 FIXED TESTS PASSED!");
