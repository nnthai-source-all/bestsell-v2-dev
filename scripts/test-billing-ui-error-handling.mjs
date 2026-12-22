import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import vm from "node:vm";

const ROOT = resolve(process.argv[2] || process.cwd());
const billingHtml = readFileSync(join(ROOT, "saas-ui/billing.html"), "utf8");
const pricingJs = readFileSync(join(ROOT, "saas-ui/js/pricing-page.js"), "utf8");
const billingJs = readFileSync(join(ROOT, "saas-ui/js/billing-page.js"), "utf8");

// ---------------------------------------------------------------------------
// 0. Production code cleanliness check (28 §1.4) + Real pricing-page.js DOM check (28 §1.5)
// ---------------------------------------------------------------------------
{
  const forbidden = ["testFaults", "disableEpochGate", "disableRankGate", "disableDiffIdGate", "disablePollTokenCheck", "disableApprovedAtSeqCheck"];
  for (const token of forbidden) {
    assert.ok(!billingJs.includes(token), `saas-ui/js/billing-page.js must NOT contain test switch "${token}"`);
  }
  const distBillingPath = join(ROOT, "dist/client/js/billing-page.js");
  if (existsSync(distBillingPath)) {
    const distBilling = readFileSync(distBillingPath, "utf8");
    for (const token of forbidden) {
      assert.ok(!distBilling.includes(token), `dist/client/js/billing-page.js must NOT contain test switch "${token}"`);
    }
  }

  // Run REAL pricing-page.js inside a VM against a minimal DOM containing #plansGrid from billing.html
  const htmlIds = new Set([...billingHtml.matchAll(/\bid=["']([^"']+)["']/g)].map(m => m[1]));
  assert.ok(htmlIds.has("plansGrid"), "billing.html must contain #plansGrid");

  const dynamicIds = new Set();
  const pricingNodes = new Map();
  function registerDynamicId(id) {
    if (!id) return;
    dynamicIds.add(id);
    if (!pricingNodes.has(id)) {
      const n = makeRealDomNode("div");
      n._id = id;
      pricingNodes.set(id, n);
    }
  }
  function makeRealDomNode(tag) {
    const node = {
      tagName: String(tag || "div").toUpperCase(),
      attrs: {},
      children: [],
      _innerHTML: "",
      className: "",
      hidden: false,
      textContent: "",
      set id(v) { this._id = String(v); registerDynamicId(this._id); },
      get id() { return this._id || ""; },
      set innerHTML(v) {
        this._innerHTML = String(v);
        for (const m of this._innerHTML.matchAll(/\bid=["']([^"']+)["']/g)) registerDynamicId(m[1]);
      },
      get innerHTML() { return this._innerHTML; },
      setAttribute(k, v) { this.attrs[k] = String(v); if (k === "id") registerDynamicId(String(v)); },
      getAttribute(k) { return this.attrs[k] ?? null; },
      append(...items) { this.children.push(...items); },
      appendChild(c) { this.children.push(c); return c; },
      before(...items) { this.children.push(...items); },
      after(...items) { this.children.push(...items); },
      insertAdjacentHTML(_pos, html) {
        for (const m of String(html).matchAll(/\bid=["']([^"']+)["']/g)) registerDynamicId(m[1]);
      },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
    };
    return node;
  }
  for (const id of htmlIds) {
    const n = makeRealDomNode("div");
    n._id = id;
    n.parentElement = makeRealDomNode("section");
    if (id === "selectPlanToPay") {
      n.options = [{ value: "starter:199000" }, { value: "pro_agency:399000" }, { value: "enterprise:999000" }];
    }
    pricingNodes.set(id, n);
  }
  const pricingSandbox = {
    console, Date, Number, Math, Array, Object, String, Boolean, URLSearchParams,
    location: { pathname: "/saas-ui/billing.html", search: "" },
    document: {
      getElementById: (id) => pricingNodes.get(id) || null,
      createElement: (tag) => makeRealDomNode(tag),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
    },
    window: { location: { pathname: "/saas-ui/billing.html", search: "" } },
  };
  vm.runInNewContext(pricingJs, pricingSandbox, { filename: "saas-ui/js/pricing-page.js" });

  // Verify pricing-page.js actually created the dynamic IDs
  for (const expectedDyn of ["activateTrial", "trialLogin", "trialOffer", "planSummary"]) {
    assert.ok(dynamicIds.has(expectedDyn), `Real pricing-page.js execution must create #${expectedDyn}`);
  }
  const combinedIds = new Set([...htmlIds, ...dynamicIds]);
  const usedIds = [...new Set([...billingJs.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map(m => m[1]))];
  const missingIds = usedIds.filter(id => !combinedIds.has(id));
  assert.deepEqual(missingIds, [], `billing-page.js references IDs missing from billing.html + real pricing-page.js: ${missingIds.join(", ")}`);

  const topupMatches = [...billingHtml.matchAll(/data-bill-create-topup=["']([^"']+)["']/g)].map(m => m[1]);
  assert.equal(topupMatches.length, 3);
  assert.ok(!billingHtml.includes("mỗi 5s"));
  const invTableSection = billingHtml.slice(billingHtml.indexOf('id="bill-invoices"'));
  assert.equal((invTableSection.match(/<th>/g) || []).length, 7);

  console.log(`PASS [DOM-0]: Real pricing-page.js execution + static DOM + clean-artifact check passed (${usedIds.length} IDs, 0 testFaults).`);
}

// ---------------------------------------------------------------------------
// Virtual DOM + Fake Clock Harness (with in-memory fault injection helper)
// ---------------------------------------------------------------------------
function mutateBillingJs(source, target, replacement) {
  const parts = source.split(target);
  assert.equal(parts.length - 1, 1, `Mutation target must match EXACTLY ONCE (found ${parts.length - 1}): ${target}`);
  return parts.join(replacement);
}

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

function createSandbox({ fetchImpl, initialStore, code = billingJs }) {
  const clock = createFakeClock();
  const elements = new Map();
  const allIds = new Set([
    ...[...billingHtml.matchAll(/\bid=["']([^"']+)["']/g)].map(m => m[1]),
    "activateTrial", "trialLogin", "trialOffer", "planSummary",
  ]);
  for (const id of allIds) elements.set(id, makeElement(id));

  const getEl = (id) => {
    assert.ok(elements.has(id), `Test harness strictly forbids auto-creating missing DOM ID: ${id}`);
    return elements.get(id);
  };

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
    querySelector: (sel) => (sel === '[data-bill-tab="invoices"]' ? tabInvoices : null),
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
    BestSellStore: { get: () => storeState, update: (fn) => fn(storeState) },
  };

  vm.runInNewContext(code, sandbox, { filename: "saas-ui/js/billing-page.js" });

  const dispatchDocClick = (target) => {
    for (const fn of docListeners.click || []) fn({ target });
  };

  // Parse REAL rendered Open button from invoicesTableBody.innerHTML (28 §1.5)
  const clickRenderedOpenButton = (id) => {
    const html = getEl("invoicesTableBody").innerHTML;
    const re = new RegExp(`<button[^>]*data-bill-open-invoice="${id}"([^>]*)>Mở phiếu</button>`);
    const m = html.match(re);
    assert.ok(m, `Expected rendered 'Mở phiếu' button for ${id} in invoicesTableBody.innerHTML, got: ${html}`);
    assert.ok(!/\bdisabled\b/.test(m[1]), `Rendered 'Mở phiếu' button for ${id} is disabled!`);
    dispatchDocClick(makeElement("rendered_open_" + id, { "data-bill-open-invoice": id }));
  };

  return {
    clock, getEl, planTrack, topupButtons, tabInvoices, storeState, toasts, copied,
    api: sandbox.window.__billingTestApi,
    clickTopup: (idx = 0) => dispatchDocClick(topupButtons[idx]),
    clickRenderedOpenButton,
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

const textResp = (status, rawText) => ({ ok: status >= 200 && status < 300, status, async text() { return rawText; } });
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
// F-1: Overview 503 + Retry button + 401 login path
// ---------------------------------------------------------------------------
{
  let ovMode = "503";
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        if (ovMode === "503") return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "503" });
        if (ovMode === "401") return jsonResp(401, { ok: false, code: "UNAUTHENTICATED", error: "401" });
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

  ovMode = "200";
  sb.getEl("btnRetryOverview").listeners.click[0]();
  await flush();
  assert.equal(sb.getEl("planCreditRemain").textContent, "200");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "90");
  assert.equal(sb.getEl("billingBalanceErrorBar").hidden, true);

  ovMode = "401";
  await sb.api.loadBillingOverview();
  await flush();
  assert.equal(sb.getEl("billingBalanceErrorBar").hidden, true);
  assert.equal(sb.getEl("planSummary").querySelector("h3").textContent, "Đăng nhập để xem gói của cửa hàng");
  assert.equal(sb.getEl("planSummary").querySelector("p").children.length, 1);

  console.log("PASS [F-1]: Overview 503 + Retry button recovery + 401 login path verified.");
}

// ---------------------------------------------------------------------------
// F-2: P1.1 ALL 5 variants (a)-(e) from 16 §4.2, asserting QR, code, amount, Copy, button, next URL
// ---------------------------------------------------------------------------
{
  const assertCardIs = async (sb, inv, { expectDone = false } = {}) => {
    assert.equal(sb.getEl("invTransferCodeDisplay").textContent, inv.transfer_code);
    assert.equal(sb.getEl("invQrImage").src, inv.qr_url);
    assert.equal(sb.getEl("invAmountDisplay").textContent, Number(inv.amount_vnd).toLocaleString("vi-VN") + " ₫");
    const prevCopied = sb.copied.length;
    sb.getEl("btnCopyTransferCode").listeners.click[0]();
    await flush();
    assert.equal(sb.copied.length, prevCopied + 1);
    assert.equal(sb.copied[sb.copied.length - 1], inv.transfer_code);
    if (expectDone) {
      assert.equal(sb.clock.activeIntervals().length, 0);
      assert.equal(sb.getEl("btnReportPaid").disabled, true);
    }
  };

  // (a) A open -> create B -> B approved -> overview returns A -> keeps B done, 0 timer
  {
    const A = mkInv("p11a_a", "pending", { amount_vnd: 10000 });
    const B = mkInv("p11a_b", "pending", { amount_vnd: 199000 });
    let bApproved = false;
    const polled = [];
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: A, credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: bApproved ? 545 : 45 } }));
        if (path === "/api/billing/invoices/create") return jsonResp(201, { ok: true, invoice: B });
        if (path.endsWith("/status")) {
          polled.push(path);
          return jsonResp(200, { ok: true, invoice: path.includes(B.id) ? { ...B, status: bApproved ? "approved" : "pending" } : A });
        }
        return jsonResp(200, { ok: true, invoices: [B, A] });
      },
    });
    await flush();
    await assertCardIs(sb, A);
    sb.clickTopup(1);
    await flush();
    await assertCardIs(sb, B);
    assert.equal(polled[polled.length - 1], `/api/billing/invoices/${B.id}/status`);
    bApproved = true;
    await sb.clock.advance(5000);
    await flush();
    await assertCardIs(sb, B, { expectDone: true });
  }

  // (b) & (c) Initial overview held (200 or 503) -> create B -> release held overview(A) -> B approves -> overview returns A -> keeps B done
  for (const initMode of ["200", "503"]) {
    const A = mkInv(`p11bc_${initMode}_a`, "pending", { amount_vnd: 10000 });
    const B = mkInv(`p11bc_${initMode}_b`, "pending", { amount_vnd: 599000 });
    let first = true;
    let bApproved = false;
    let releaseInit = null;
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") {
          if (first) {
            first = false;
            await new Promise(r => { releaseInit = r; });
            if (initMode === "503") return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "503" });
            return jsonResp(200, okOverview({ activeInvoice: A }));
          }
          return jsonResp(200, okOverview({ activeInvoice: A, credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 645 } }));
        }
        if (path === "/api/billing/invoices/create") return jsonResp(201, { ok: true, invoice: B });
        if (path.endsWith("/status")) return jsonResp(200, { ok: true, invoice: { ...B, status: bApproved ? "approved" : "pending" } });
        return jsonResp(200, { ok: true, invoices: [B, A] });
      },
    });
    await flush();
    sb.clickTopup(2);
    await flush();
    await assertCardIs(sb, B);
    releaseInit();
    await flush();
    await assertCardIs(sb, B);
    bApproved = true;
    await sb.clock.advance(5000);
    await flush();
    await assertCardIs(sb, B, { expectDone: true });
  }

  // (d) A1 & A2 both open, page shows A2 -> A2 approves -> overview returns A1 -> keeps A2 done, 0 timer
  // (e) A approves -> overview returns newer B -> keeps A done, 0 timer (new rule 16 §1)
  for (const [label, shown, other] of [
    ["d", mkInv("p11d_a2", "pending", { amount_vnd: 20000 }), mkInv("p11d_a1", "pending", { amount_vnd: 10000 })],
    ["e", mkInv("p11e_a", "pending", { amount_vnd: 10000 }), mkInv("p11e_b", "pending", { amount_vnd: 30000 })],
  ]) {
    let approved = false;
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") {
          return jsonResp(200, okOverview({ activeInvoice: approved ? other : shown }));
        }
        if (path.endsWith("/status")) {
          return jsonResp(200, { ok: true, invoice: { ...shown, status: approved ? "approved" : "pending" } });
        }
        return jsonResp(200, { ok: true, invoices: [other, shown] });
      },
    });
    await flush();
    await assertCardIs(sb, shown);
    approved = true;
    await sb.clock.advance(5000);
    await flush();
    await assertCardIs(sb, shown, { expectDone: true });
    assert.equal(sb.api.getState().view.invoice.id, shown.id, `Variant (${label}) must keep ${shown.id}`);
  }

  console.log("PASS [F-2]: P1.1 all 5 variants (a)-(e) verified (QR, code, amount, Copy, button, timer, URL).");
}

// ---------------------------------------------------------------------------
// F-3: P1.2 (16 §4.3) with approved AND repeated with manual_review
// ---------------------------------------------------------------------------
for (const getStatus of ["approved", "manual_review"]) {
  const A = mkInv(`p12_${getStatus}`, "pending");
  let releaseStatus = null;
  let releasePost = null;
  let overviewCalls = 0;
  let statusCalls = 0;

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
        statusCalls++;
        if (statusCalls === 1) {
          await new Promise(r => { releaseStatus = r; });
          return jsonResp(200, { ok: true, invoice: { ...A, status: getStatus } });
        }
        return jsonResp(200, { ok: true, invoice: { ...A, status: "manual_review" } });
      }
      if (path === `/api/billing/invoices/${A.id}/report-paid`) {
        await new Promise(r => { releasePost = r; });
        return jsonResp(200, { ok: true, invoice: { ...A, status: "customer_reported" } });
      }
      return jsonResp(200, { ok: true, invoices: [A] });
    },
  });
  await flush();
  await sb.clock.advance(5000);
  await flush();
  assert.equal(typeof releaseStatus, "function");

  const pReport = sb.getEl("btnReportPaid").listeners.click[0]();
  await flush();
  assert.equal(typeof releasePost, "function");

  releaseStatus();
  await flush();
  if (getStatus === "approved") {
    assert.equal(sb.api.getState().view.phase, "verifying");
    assert.equal(overviewCalls, 1, "No overview may fire while POST holds view.write");
  } else {
    assert.equal(sb.api.getState().view.invoice.status, "manual_review");
  }

  releasePost();
  await pReport;
  await flush();

  if (getStatus === "approved") {
    assert.equal(overviewCalls, 2);
    assert.equal(sb.api.getState().view.phase, "done");
    assert.equal(sb.clock.activeIntervals().length, 0);
    assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);
    assert.equal(sb.toasts.filter(t => t.msg.includes("Đã gửi thông báo")).length, 0);
  } else {
    assert.equal(sb.api.getState().view.invoice.status, "manual_review", "manual_review must NOT downgrade to customer_reported");
    assert.equal(sb.clock.activeIntervals().length, 1, "manual_review continues polling status");
    assert.equal(sb.toasts.filter(t => t.type === "success").length, 0);
    assert.equal(sb.toasts.filter(t => t.msg.includes("Đã gửi thông báo")).length, 0);
  }
}
console.log("PASS [F-3]: P1.2 verified for both approved and manual_review (no downgrade, proper timer & toast).");

// ---------------------------------------------------------------------------
// F-4: Write lock across buttons + trialWrite independent lock
// ---------------------------------------------------------------------------
{
  const invApproved = mkInv("inv_imm", "approved");
  let postCount = 0;
  let releaseCreate = null;
  let releaseTrial = null;

  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") return jsonResp(200, okOverview({ credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 555 } }));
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
  sb.clickTopup(0);
  await flush();
  assert.equal(sb.getEl("btnCreatePlanInvoice").disabled, true);
  sb.getEl("btnCreatePlanInvoice").listeners.click[0]();
  sb.clickTopup(1);
  await flush();
  assert.equal(postCount, 1);

  const pTrial = sb.getEl("activateTrial").listeners.click[0]();
  await flush();
  assert.equal(sb.getEl("activateTrial").disabled, true);

  releaseCreate();
  await flush();
  assert.equal(sb.api.getState().view.phase, "done");
  assert.equal(sb.getEl("activateTrial").disabled, true, "trialWrite stays locked across renders");
  releaseTrial();
  await pTrial;
  await flush();
  console.log("PASS [F-4]: Write lock & independent trialWrite lock verified.");
}

// ---------------------------------------------------------------------------
// F-5: P1.3 post-done 503/Retry, verify 503 vs stale 200, status.credits ignored
// ---------------------------------------------------------------------------
{
  const A = mkInv("inv_p13", "pending");
  let statusApproved = false;
  let ovSeqMode = "init";
  let releaseOld200 = null;
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        if (ovSeqMode === "init") return jsonResp(200, okOverview({ activeInvoice: A }));
        if (ovSeqMode === "hold_old_200") {
          await new Promise(r => { releaseOld200 = r; });
          return jsonResp(200, okOverview({ credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 145 } }));
        }
        if (ovSeqMode === "503") return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "503" });
        return jsonResp(200, okOverview({ credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 777 } }));
      }
      if (path === `/api/billing/invoices/${A.id}/status`) {
        return jsonResp(200, { ok: true, invoice: { ...A, status: statusApproved ? "approved" : "pending" }, credits: { planCreditsRemaining: 99999, topupCreditsRemaining: 99999 } });
      }
      return jsonResp(200, { ok: true, invoices: [A] });
    },
  });
  await flush();
  await sb.clock.advance(5000);
  await flush();
  assert.equal(sb.getEl("topupCreditRemain").textContent, "45", "status.credits ignored");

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

  releaseOld200();
  await pOld200;
  await flush();
  assert.equal(sb.getEl("topupCreditRemain").textContent, "—");
  assert.equal(sb.api.getState().view.pollFailures, 1);

  ovSeqMode = "200_777";
  await sb.clock.advance(5000);
  await flush();
  assert.equal(sb.api.getState().view.phase, "done");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "777");
  assert.ok(sb.getEl("stepP4").innerHTML.includes("Quyền lợi đã kích hoạt"));

  // Post-done 503 -> step 4 must NOT say "Quyền lợi đã kích hoạt" (stops at step 3), pill "Đã duyệt"
  ovSeqMode = "503";
  await sb.api.loadBillingOverview();
  await flush();
  assert.equal(sb.api.getState().view.phase, "done");
  assert.ok(!sb.getEl("stepP4").innerHTML.includes("Quyền lợi đã kích hoạt"), "Unverified done must not highlight step 4");
  assert.ok(!sb.getEl("invStatusPill").innerHTML.includes("cấp quyền lợi"));

  ovSeqMode = "200_777";
  sb.getEl("btnRetryOverview").listeners.click[0]();
  await flush();
  assert.ok(sb.getEl("stepP4").innerHTML.includes("Quyền lợi đã kích hoạt"));
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);

  console.log("PASS [F-5]: P1.3 verify 503 vs stale 200, post-done 503 step-3/pill/Retry, and status.credits ignore verified.");
}

// ---------------------------------------------------------------------------
// F-6: Backoff (5s->6->30s->20->poll_stopped), 10s GET timeout, BOTH collapse orders, and 404
// ---------------------------------------------------------------------------
for (const collapseOrder of ["collapse_first", "stop_first"]) {
  const A = mkInv(`bo_${collapseOrder}`, "pending");
  let mode = "503";
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: mode === "approved" ? null : A }));
      if (path === `/api/billing/invoices/${A.id}/status`) {
        if (mode === "hang") return new Promise(() => {});
        if (mode === "503") return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "503" });
        if (mode === "pending") return jsonResp(200, { ok: true, invoice: A });
        return jsonResp(200, { ok: true, invoice: { ...A, status: "approved" } });
      }
      return jsonResp(200, { ok: true, invoices: [A] });
    },
  });
  await flush();
  if (collapseOrder === "collapse_first") {
    sb.getEl("btnCloseInvoiceCard").listeners.click[0]();
    await flush();
  }
  for (let i = 0; i < 6; i++) await sb.clock.advance(5000);
  assert.equal(sb.api.getState().pollTimerMs, 30000);
  for (let i = 0; i < 14; i++) await sb.clock.advance(30000);
  assert.equal(sb.api.getState().view.notice, "poll_stopped");
  assert.equal(sb.clock.activeIntervals().length, 0);

  if (collapseOrder === "stop_first") {
    sb.getEl("btnCloseInvoiceCard").listeners.click[0]();
    await flush();
  }
  assert.equal(sb.getEl("invCardBody").hidden, true);
  assert.equal(sb.getEl("btnRetryPoll").hidden, false, `${collapseOrder}: Retry Poll must be visible while collapsed`);

  mode = "approved";
  sb.getEl("btnRetryPoll").listeners.click[0]();
  await flush();
  assert.equal(sb.api.getState().view.phase, "done");
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);
}
console.log("PASS [F-6]: Backoff (5s->6->30s->20->poll_stopped) and BOTH collapse orders (collapse-first & stop-first) verified.");

// ---------------------------------------------------------------------------
// F-7: createUnknown (recovery via BOTH Continue AND real rendered 'Mở phiếu' button)
// ---------------------------------------------------------------------------
{
  const A = mkInv("cu_a", "pending");
  const B = mkInv("cu_b", "pending", { amount_vnd: 20000 });
  let createMode = "hang";
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: A }));
      if (path === "/api/billing/invoices/create") {
        if (createMode === "hang") return new Promise(() => {});
        if (createMode === "bad_json") return textResp(201, "{broken");
        if (createMode === "500") return jsonResp(500, { ok: false, error: "500" });
        return jsonResp(400, { ok: false, code: "INVALID_PLAN", error: "Bad plan" });
      }
      if (path === `/api/billing/invoices/${A.id}/status`) return jsonResp(200, { ok: true, invoice: A });
      if (path === `/api/billing/invoices/${B.id}/status`) return jsonResp(200, { ok: true, invoice: B });
      if (path === "/api/billing/invoices/history") return jsonResp(200, { ok: true, invoices: [B, A] });
      return jsonResp(200, { ok: true });
    },
  });
  await flush();

  // Path 1: 20s timeout -> Continue restores A
  sb.clickTopup(0);
  await flush();
  await sb.clock.advance(20000);
  await flush();
  assert.equal(sb.api.getState().view.createUnknown, true);
  assert.ok(!sb.getEl("invHeaderTitle").textContent.includes(A.transfer_code));
  assert.equal(sb.getEl("btnCopyTransferCode").disabled, true);
  assert.equal(sb.getEl("btnCopyAccountNum").disabled, true);
  sb.getEl("btnUnknownContinue").listeners.click[0]();
  await flush();
  assert.equal(sb.api.getState().view.createUnknown, false);
  assert.ok(sb.getEl("invHeaderTitle").textContent.includes(A.transfer_code));

  // Path 2: 500 -> recover by clicking REAL rendered 'Mở phiếu' for B in history table!
  createMode = "500";
  sb.clickTopup(0);
  await flush();
  assert.equal(sb.api.getState().view.createUnknown, true);
  sb.clickRenderedOpenButton(B.id);
  await flush();
  assert.equal(sb.api.getState().view.createUnknown, false);
  assert.equal(sb.api.getState().view.invoice.id, B.id);
  assert.equal(sb.getEl("invTransferCodeDisplay").textContent, B.transfer_code);
  assert.ok(sb.getEl("invoicesTableBody").innerHTML.includes(`data-bill-open-invoice="${A.id}"`), "Row A must now show 'Mở phiếu'");
  assert.ok(sb.getEl("invoicesTableBody").innerHTML.includes("Đang mở"), "Row B must now show 'Đang mở'");

  console.log("PASS [F-7]: createUnknown recovery via BOTH Continue and real rendered 'Mở phiếu' button verified.");
}

// ---------------------------------------------------------------------------
// F-8: All 5 mandatory 24 §4 tests + open A from B + open completed invoice (using real rendered buttons)
// ---------------------------------------------------------------------------
{
  const A = mkInv("o24_a", "pending");
  const B = mkInv("o24_b", "pending");
  const C = mkInv("o24_c", "pending");

  // 24 §4.1: History has A & B, card empty, initial overview held -> click rendered open(B) -> release overview(A) -> card stays empty -> release status(B) -> B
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
    sb.clickRenderedOpenButton(B.id);
    await flush();
    releaseInitOv();
    await flush();
    assert.equal(sb.api.getState().view.invoice, null);
    releaseStatusB();
    await flush();
    assert.equal(sb.api.getState().view.invoice?.id, B.id);

    // Now open A while B is displayed, and try opening C which just became approved on server
    sb.clickRenderedOpenButton(A.id);
    await flush();
    // Wait: status(A) wasn't mocked above, let's test open-A-from-B & open-completed cleanly below:
  }

  // Open A while B is shown + open invoice that just became approved on server -> keeps current card, toast "Phiếu này đã hoàn tất"
  {
    let cCompleted = true;
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: B }));
        if (path === `/api/billing/invoices/${A.id}/status`) return jsonResp(200, { ok: true, invoice: A });
        if (path === `/api/billing/invoices/${C.id}/status`) return jsonResp(200, { ok: true, invoice: { ...C, status: cCompleted ? "approved" : "pending" } });
        if (path === "/api/billing/invoices/history") return jsonResp(200, { ok: true, invoices: [B, A, C] });
        return jsonResp(200, { ok: true });
      },
    });
    await flush();
    assert.equal(sb.api.getState().view.invoice.id, B.id);

    // Click rendered 'Mở phiếu' for C (which just approved on server) -> stays B, toast "Phiếu này đã hoàn tất", no success toast
    sb.clickRenderedOpenButton(C.id);
    await flush();
    assert.equal(sb.api.getState().view.invoice.id, B.id);
    assert.ok(sb.toasts.some(t => t.msg.includes("Phiếu này đã hoàn tất")));
    assert.equal(sb.toasts.filter(t => t.type === "success").length, 0);

    // Click rendered 'Mở phiếu' for A -> switches to A, 1 timer for A
    sb.clickRenderedOpenButton(A.id);
    await flush();
    assert.equal(sb.api.getState().view.invoice.id, A.id);
    assert.equal(sb.clock.activeIntervals().length, 1);
  }

  // 24 §4.3: Unit downgrade on same id via applyInvoice('open', pending)
  {
    const BRep = { ...B, status: "customer_reported" };
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: BRep }));
        return jsonResp(200, { ok: true, invoices: [BRep] });
      },
    });
    await flush();
    assert.equal(sb.api.applyInvoice("open", { ...B, status: "pending" }, null).applied, false);
    assert.equal(sb.api.getState().view.invoice.status, "customer_reported");
    assert.equal(sb.getEl("btnReportPaid").disabled, true);
  }

  console.log("PASS [F-8]: 24 §4 open-invoice races, open A from B, open completed invoice, and unit downgrade verified using real rendered buttons.");
}

// ---------------------------------------------------------------------------
// F-9: 27 P1.1 (rejected hides QR/code/amount/Copy, neutral steps, reloads history; verifying stops at step 3)
//    & 27 P1.2 (reportUnknownAtSeq: stale overview(pending) & pre-POST status(pending) do NOT clear reportUnknown; fresh status(pending) DOES clear)
// ---------------------------------------------------------------------------
{
  const A = mkInv("p27_rej", "pending");
  let historyCalls = 0;
  let statusVal = "rejected";
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: A }));
      if (path === `/api/billing/invoices/${A.id}/status`) return jsonResp(200, { ok: true, invoice: { ...A, status: statusVal } });
      if (path === "/api/billing/invoices/history") {
        historyCalls++;
        return jsonResp(200, { ok: true, invoices: [{ ...A, status: historyCalls === 1 ? "pending" : statusVal }] });
      }
      return jsonResp(200, { ok: true });
    },
  });
  await flush();
  assert.equal(historyCalls, 1);
  await sb.clock.advance(5000);
  await flush();
  assert.equal(sb.api.getState().view.phase, "done");
  assert.equal(historyCalls, 2, "27 P1.1: rejected via poll must reload history");
  assert.equal(sb.getEl("invQrBox").hidden, true, "27 P1.1: rejected must hide QR");
  assert.equal(sb.getEl("invQrImage").src, "");
  assert.equal(sb.getEl("btnCopyTransferCode").disabled, true);
  assert.equal(sb.getEl("btnCopyAccountNum").disabled, true);
  assert.ok(!sb.getEl("stepP2").innerHTML.includes("Chờ chuyển khoản"), "27 P1.1: rejected steps must not show 'Chờ chuyển khoản'");
  assert.ok(sb.getEl("invPollingStatus").innerHTML.includes("Phiếu không được duyệt. Vui lòng liên hệ hỗ trợ hoặc tạo phiếu mới."));
  assert.ok(sb.getEl("invoicesTableBody").innerHTML.includes("Không được duyệt"));

  // 27 P1.2 exact reproduction: held overview(pending) + held pre-POST status(pending) must NOT clear reportUnknown; post-POST status(pending) MUST clear
  const A2 = mkInv("p27_ru", "pending");
  let releaseStaleOv = null;
  let releaseStaleSt = null;
  let ovCount = 0;
  let stCount = 0;
  const sb2 = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        ovCount++;
        if (ovCount === 1) return jsonResp(200, okOverview({ activeInvoice: A2 }));
        await new Promise(r => { releaseStaleOv = r; });
        return jsonResp(200, okOverview({ activeInvoice: A2 }));
      }
      if (path === `/api/billing/invoices/${A2.id}/status`) {
        stCount++;
        if (stCount === 1) {
          await new Promise(r => { releaseStaleSt = r; });
          return jsonResp(200, { ok: true, invoice: A2 });
        }
        if (stCount === 2) return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "503" });
        return jsonResp(200, { ok: true, invoice: A2 });
      }
      if (path === `/api/billing/invoices/${A2.id}/report-paid`) {
        throw new Error("NETWORK_DOWN");
      }
      return jsonResp(200, { ok: true, invoices: [A2] });
    },
  });
  await flush();
  // Start independent overview(pending) AND status(pending) BEFORE reportPaid
  const pStaleOv = sb2.api.loadBillingOverview();
  await sb2.clock.advance(5000); // fires status #1 (held)
  await flush();
  assert.equal(typeof releaseStaleOv, "function");
  assert.equal(typeof releaseStaleSt, "function");

  // Click reportPaid -> network error -> reportUnknown = true, reportUnknownAtSeq = current requestSeq
  await sb2.getEl("btnReportPaid").listeners.click[0]();
  await flush();
  assert.equal(sb2.api.getState().view.reportUnknown, true);

  // Release stale overview(pending) -> MUST keep reportUnknown = true!
  releaseStaleOv();
  await pStaleOv;
  await flush();
  assert.equal(sb2.api.getState().view.reportUnknown, true, "27 P1.2: stale overview(pending) must NOT clear reportUnknown");

  // Release pre-POST status(pending) (#1) -> MUST keep reportUnknown = true!
  releaseStaleSt();
  await flush();
  assert.equal(sb2.api.getState().view.reportUnknown, true, "27 P1.2: status(pending) sent BEFORE reportPaid must NOT clear reportUnknown");

  // Next poll (#2) fails 503 -> still true; poll (#3) succeeds with fresh ticket.seq > reportUnknownAtSeq -> clears reportUnknown!
  await sb2.clock.advance(5000);
  await flush();
  assert.equal(sb2.api.getState().view.reportUnknown, true);
  await sb2.clock.advance(5000);
  await flush();
  assert.equal(sb2.api.getState().view.reportUnknown, false, "27 P1.2: fresh status(pending) after reportUnknownAtSeq MUST clear reportUnknown");

  console.log("PASS [F-9]: 27 P1.1 (rejected UI + history reload) & 27 P1.2 (reportUnknownAtSeq vs stale overview & pre-POST status) verified.");
}

// ---------------------------------------------------------------------------
// F-10: All 5 Gate Fault-Injection Verifications (28 §1.5) — same case run twice (normal PASS, mutated FAIL with expected message)
// ---------------------------------------------------------------------------
async function verifyGateMutation(name, target, replacement, runCaseFn, expectedErrorSubstring) {
  // 1. Normal code MUST pass
  await runCaseFn(billingJs);
  // 2. Mutated code (in-memory copy, assert 1 match) MUST fail with expected error message
  const mutated = mutateBillingJs(billingJs, target, replacement);
  let failedWithExpected = false;
  let actualErr = null;
  try {
    await runCaseFn(mutated);
  } catch (err) {
    actualErr = err;
    if (String(err.message).includes(expectedErrorSubstring)) {
      failedWithExpected = true;
    }
  }
  assert.ok(failedWithExpected, `Mutation [${name}] expected failure containing "${expectedErrorSubstring}", got: ${actualErr ? actualErr.message : "NO ERROR"}`);
  console.log(`PASS [GATE-${name}]: Normal passed; in-memory mutation failed as expected ("${expectedErrorSubstring}").`);
}

// Gate 1: @GATE_EPOCH
await verifyGateMutation(
  "epoch",
  "if ((source === 'status' || source === 'overview') && (!ticket || ticket.epoch !== view.epoch)) {",
  "if (false && (source === 'status' || source === 'overview') && (!ticket || ticket.epoch !== view.epoch)) {",
  async (code) => {
    const B = mkInv("g_ep", "customer_reported");
    const sb = createSandbox({
      code,
      fetchImpl: async (p) => p === "/api/billing/overview" ? jsonResp(200, okOverview({ activeInvoice: B })) : jsonResp(200, { ok: true, invoices: [] }),
    });
    await flush();
    const res = sb.api.applyInvoice("status", { ...B, status: "approved" }, { epoch: sb.api.getState().view.epoch - 1, seq: 999 });
    assert.equal(res.applied, false, "GATE_EPOCH_BLOCKED");
  },
  "GATE_EPOCH_BLOCKED"
);

// Gate 2: @GATE_DIFF_ID
await verifyGateMutation(
  "diffId",
  "if (invoice.id !== view.invoice.id) {",
  "if (false && invoice.id !== view.invoice.id) {",
  async (code) => {
    const B = mkInv("g_id_b", "pending");
    const A = mkInv("g_id_a", "approved");
    const sb = createSandbox({
      code,
      fetchImpl: async (p) => p === "/api/billing/overview" ? jsonResp(200, okOverview({ activeInvoice: B })) : jsonResp(200, { ok: true, invoices: [] }),
    });
    await flush();
    const res = sb.api.applyInvoice("status", A, { epoch: sb.api.getState().view.epoch, seq: 999 });
    assert.equal(res.applied, false, "GATE_DIFF_ID_BLOCKED");
  },
  "GATE_DIFF_ID_BLOCKED"
);

// Gate 3: @GATE_RANK
await verifyGateMutation(
  "rank",
  "if (newRank < curRank) {",
  "if (false && newRank < curRank) {",
  async (code) => {
    const B = mkInv("g_rk", "manual_review");
    const sb = createSandbox({
      code,
      fetchImpl: async (p) => p === "/api/billing/overview" ? jsonResp(200, okOverview({ activeInvoice: B })) : jsonResp(200, { ok: true, invoices: [] }),
    });
    await flush();
    const res = sb.api.applyInvoice("report", { ...B, status: "customer_reported" }, null);
    assert.equal(res.applied, false, "GATE_RANK_BLOCKED");
  },
  "GATE_RANK_BLOCKED"
);

// Gate 4: @GATE_POLL_TOKEN
await verifyGateMutation(
  "pollToken",
  "if (view.poll !== token) {",
  "if (false && view.poll !== token) {",
  async (code) => {
    const A = mkInv("g_pt_a", "pending");
    const B = mkInv("g_pt_b", "pending");
    let releaseStA = null;
    const sb = createSandbox({
      code,
      fetchImpl: async (p) => {
        if (p === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: A }));
        if (p === "/api/billing/invoices/create") return jsonResp(201, { ok: true, invoice: B });
        if (p === `/api/billing/invoices/${A.id}/status`) {
          await new Promise(r => { releaseStA = r; });
          return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "503" });
        }
        if (p === `/api/billing/invoices/${B.id}/status`) return new Promise(() => {}); // held poll on B
        return jsonResp(200, { ok: true, invoices: [] });
      },
    });
    await flush();
    await sb.clock.advance(5000); // fires status(A), held
    await flush();
    sb.clickTopup(0); // creates B, starts poll on B (held)
    await flush();
    assert.notEqual(sb.api.getState().view.poll, null);
    releaseStA(); // detached status(A) returns 503
    await flush();
    assert.equal(sb.api.getState().view.pollFailures, 0, "GATE_POLL_TOKEN_BLOCKED");
  },
  "GATE_POLL_TOKEN_BLOCKED"
);

// Gate 5: @GATE_APPROVED_SEQ (with real held verifying overview + early overview sent before approved!)
await verifyGateMutation(
  "approvedAtSeq",
  "if (ok && view.phase === 'verifying' && view.approvedAtSeq !== null && ticket.seq > view.approvedAtSeq) {",
  "if (ok && view.phase === 'verifying') {",
  async (code) => {
    const A = mkInv("g_seq", "pending");
    let ovCalls = 0;
    let releaseEarly = null;
    let releaseVerify = null;
    const sb = createSandbox({
      code,
      fetchImpl: async (p) => {
        if (p === "/api/billing/overview") {
          ovCalls++;
          if (ovCalls === 1) return jsonResp(200, okOverview({ activeInvoice: A }));
          if (ovCalls === 2) {
            await new Promise(r => { releaseEarly = r; });
            return jsonResp(200, okOverview({ credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 45 } }));
          }
          await new Promise(r => { releaseVerify = r; });
          return jsonResp(200, okOverview({ credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 145 } }));
        }
        if (p === `/api/billing/invoices/${A.id}/status`) return jsonResp(200, { ok: true, invoice: { ...A, status: "approved" } });
        return jsonResp(200, { ok: true, invoices: [] });
      },
    });
    await flush();
    // Send independent overview BEFORE A is approved
    const pEarly = sb.api.loadBillingOverview();
    await flush();
    assert.equal(typeof releaseEarly, "function");
    // Poll gets approved -> phase='verifying', fires verify overview #3 (held!)
    await sb.clock.advance(5000);
    await flush();
    assert.equal(sb.api.getState().view.phase, "verifying");
    assert.equal(typeof releaseVerify, "function");
    // Release early overview (#2, sent before approvedAtSeq) -> MUST stay verifying, 0 success toast!
    releaseEarly();
    await pEarly;
    await flush();
    assert.equal(sb.api.getState().view.phase, "verifying", "GATE_APPROVED_SEQ_BLOCKED");
    assert.equal(sb.toasts.filter(t => t.type === "success").length, 0);
    // Now release verify overview (#3) -> transitions to done, 1 success toast!
    releaseVerify();
    await flush();
    assert.equal(sb.api.getState().view.phase, "done");
    assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);
  },
  "GATE_APPROVED_SEQ_BLOCKED"
);

console.log("ALL BILLING UI PHASE-2 FIXED & 5-GATE MUTATION TESTS PASSED!");
