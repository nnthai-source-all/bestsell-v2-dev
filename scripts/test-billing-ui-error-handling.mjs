import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

const ROOT = resolve(process.argv[2] || process.cwd());
const billingHtml = readFileSync(join(ROOT, "saas-ui/billing.html"), "utf8");
const pricingHtml = readFileSync(join(ROOT, "saas-ui/pricing.html"), "utf8");
const indexHtml = readFileSync(join(ROOT, "saas-ui/index.html"), "utf8");
const planDataJs = readFileSync(join(ROOT, "saas-ui/js/plan-data.js"), "utf8");
const pricingJs = readFileSync(join(ROOT, "saas-ui/js/pricing-page.js"), "utf8");
const billingJs = readFileSync(join(ROOT, "saas-ui/js/billing-page.js"), "utf8");
const { PLAN_CATALOG, annualOffers } = await import(pathToFileURL(join(ROOT, "worker/shared/plan-catalog.js")).href);

// ---------------------------------------------------------------------------
// DOM-0: Production code cleanliness + Script order + 3-source price parity + Real plan-data.js + pricing-page.js DOM check
// ---------------------------------------------------------------------------
{
  const forbidden = ["testFaults", "disableEpochGate", "disableRankGate", "disableDiffIdGate", "disablePollTokenCheck", "disableApprovedAtSeqCheck"];
  for (const token of forbidden) {
    assert.ok(!billingJs.includes(token), `saas-ui/js/billing-page.js must NOT contain test switch "${token}"`);
  }
  const distBillingPath = join(ROOT, "dist/client/saas-ui/js/billing-page.js");
  assert.ok(existsSync(distBillingPath), `chưa build: thiếu ${distBillingPath}`);
  const distBilling = readFileSync(distBillingPath, "utf8");
  for (const token of forbidden) {
    assert.ok(!distBilling.includes(token), `dist/client/saas-ui/js/billing-page.js must NOT contain test switch "${token}"`);
  }

  // Script load order checks (09 §3.1)
  const bPlanIdx = billingHtml.indexOf('src="js/plan-data.js"');
  const bPricingIdx = billingHtml.indexOf('src="js/pricing-page.js"');
  const bBillingIdx = billingHtml.indexOf('src="js/billing-page.js"');
  assert.ok(bPlanIdx > 0 && bPricingIdx > bPlanIdx && bBillingIdx > bPricingIdx, "billing.html script order must be plan-data.js -> pricing-page.js -> billing-page.js");

  const pPlanIdx = pricingHtml.indexOf('src="js/plan-data.js"');
  const pPricingIdx = pricingHtml.indexOf('src="js/pricing-page.js"');
  assert.ok(pPlanIdx > 0 && pPricingIdx > pPlanIdx, "pricing.html script order must be plan-data.js -> pricing-page.js");
  assert.ok(!pricingHtml.includes('src="js/billing-page.js"'), "pricing.html must NOT load billing-page.js");

  const iPlanIdx = indexHtml.indexOf('src="js/plan-data.js"');
  const iHomeIdx = indexHtml.indexOf('src="js/home-page.js"');
  assert.ok(iPlanIdx > 0 && iHomeIdx > iPlanIdx, "index.html script order must be plan-data.js -> home-page.js");

  // Parse REAL <option> elements inside #selectPlanToPay of billing.html (09 §3.2 7c)
  const selectMatch = billingHtml.match(/<select[^>]*id=["']selectPlanToPay["'][^>]*>([\s\S]*?)<\/select>/);
  assert.ok(selectMatch, "billing.html must contain <select id='selectPlanToPay'>");
  const realOptions = [...selectMatch[1].matchAll(/<option\s+value=["']([^"']+)["'][^>]*>([\s\S]*?)<\/option>/g)].map(m => ({
    value: m[1].trim(),
    label: m[2].replace(/\s+/g, " ").trim(),
  }));
  assert.equal(realOptions.length, 3, "selectPlanToPay must have 3 paid plan options");
  const expectedPaidIds = ["enterprise", "pro_agency", "starter"];
  const actualPaidIds = realOptions.map(o => o.value.split(":")[0]).sort();
  assert.deepEqual(actualPaidIds, expectedPaidIds, `selectPlanToPay option IDs must be exactly {starter, pro_agency, enterprise} once each, got [${actualPaidIds.join(", ")}]`);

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
      attrs: {}, children: [], _innerHTML: "", className: "", hidden: false, textContent: "",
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
      n.options = realOptions.map(o => ({ value: o.value }));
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
  pricingSandbox.globalThis = pricingSandbox;
  vm.runInNewContext(planDataJs, pricingSandbox, { filename: "saas-ui/js/plan-data.js" });
  vm.runInNewContext(pricingJs, pricingSandbox, { filename: "saas-ui/js/pricing-page.js" });

  // 7c + 7d: 3-source price & cycle parity (billing.html option vs plan-data.js vs worker/shared/plan-catalog.js)
  const planData = pricingSandbox.window.BestSellPlanData;
  assert.ok(planData && Array.isArray(planData.plans) && planData.plans.length === 4, "plan-data.js must export 4 plans");
  const trialPlan = planData.byId("trial");
  assert.ok(trialPlan && trialPlan.price === 0 && trialPlan.cycle.includes("3 tháng") && trialPlan.durationMonths === 3, "trial plan must be 0 VND / 3 tháng");
  for (const opt of realOptions) {
    const [optId, optAmtStr] = opt.value.split(":");
    const optAmt = Number(optAmtStr);
    const pd = planData.byId(optId);
    const wc = PLAN_CATALOG[optId];
    const offer = annualOffers.find(o => o.planTier === optId);
    assert.ok(pd, `plan-data.js missing paid plan id="${optId}"`);
    assert.ok(wc && offer, `worker/shared/plan-catalog.js missing paid plan id="${optId}"`);
    assert.equal(optAmt, pd.price, `billing.html option "${optId}" (${optAmt}) !== plan-data.js (${pd.price})`);
    assert.equal(pd.price, wc.annualPrice, `plan-data.js "${optId}" (${pd.price}) !== plan-catalog.js (${wc.annualPrice})`);
    assert.equal(optAmt, offer.amountVnd, `billing.html option "${optId}" (${optAmt}) !== annualOffers (${offer.amountVnd})`);
    const formatted = pd.price.toLocaleString("vi-VN") + " ₫";
    assert.ok(opt.label.includes(formatted), `billing.html option label for "${optId}" must include "${formatted}", got "${opt.label}"`);
    assert.ok(pd.cycle.includes(`${offer.durationMonths} tháng`), `plan-data.js cycle for "${optId}" must match ${offer.durationMonths} tháng`);
  }

  // Also verify pricing.html DOM contract in VM (without selectPlanToPay): trialOffer + 3 paid links, NO activateTrial/trialLogin/planSummary
  const pricingPageDynIds = new Set();
  const pricingGridNode = makeRealDomNode("div");
  pricingGridNode._id = "plansGrid";
  const origInnerSet = Object.getOwnPropertyDescriptor(pricingGridNode, "innerHTML").set;
  Object.defineProperty(pricingGridNode, "innerHTML", {
    get() { return this._innerHTML; },
    set(v) {
      this._innerHTML = String(v);
      for (const m of this._innerHTML.matchAll(/\bid=["']([^"']+)["']/g)) pricingPageDynIds.add(m[1]);
    },
  });
  const pricingOnlySandbox = {
    console, Date, Number, Math, Array, Object, String, Boolean, URLSearchParams,
    location: { pathname: "/saas-ui/pricing.html", search: "" },
    document: {
      getElementById: (id) => (id === "plansGrid" ? pricingGridNode : null),
      createElement: (tag) => makeRealDomNode(tag),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
    },
    window: { location: { pathname: "/saas-ui/pricing.html", search: "" }, renderPublicShell: () => {} },
  };
  pricingOnlySandbox.globalThis = pricingOnlySandbox;
  vm.runInNewContext(planDataJs, pricingOnlySandbox, { filename: "saas-ui/js/plan-data.js" });
  vm.runInNewContext(pricingJs, pricingOnlySandbox, { filename: "saas-ui/js/pricing-page.js" });
  assert.ok(pricingPageDynIds.has("trialOffer"), "pricing.html must render #trialOffer");
  assert.ok(pricingGridNode.innerHTML.includes('href="billing.html#trialOffer"'), "pricing.html trialOffer must link to billing.html#trialOffer");
  for (const paidId of ["starter", "pro_agency", "enterprise"]) {
    assert.ok(pricingGridNode.innerHTML.includes(`href="billing.html?plan=${paidId}#gia-han"`), `pricing.html must link paid card ${paidId}`);
  }
  for (const billingOnlyId of ["activateTrial", "trialLogin", "planSummary"]) {
    assert.ok(!pricingPageDynIds.has(billingOnlyId), `pricing.html must NOT create billing-only #${billingOnlyId}`);
  }

  for (const expectedDyn of ["activateTrial", "trialLogin", "trialOffer", "planSummary"]) {
    assert.ok(dynamicIds.has(expectedDyn), `Real pricing-page.js execution must create #${expectedDyn}`);
  }
  const combinedIds = new Set([...htmlIds, ...dynamicIds]);
  const usedIds = [...new Set([...billingJs.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map(m => m[1]))];
  const missingIds = usedIds.filter(id => !combinedIds.has(id));
  assert.deepEqual(missingIds, [], `billing-page.js references missing IDs: ${missingIds.join(", ")}`);
  assert.equal([...billingHtml.matchAll(/data-bill-create-topup=["']([^"']+)["']/g)].length, 3);
  assert.ok(!billingHtml.includes("mỗi 5s"));
  const invTableSection = billingHtml.slice(billingHtml.indexOf('id="bill-invoices"'));
  assert.equal((invTableSection.match(/<th>/g) || []).length, 7);

  console.log(`PASS [DOM-0]: Real plan-data.js + pricing-page.js + 3-source price parity + script order + dist/client/saas-ui/js/billing-page.js clean check passed (${usedIds.length} IDs, 0 testFaults).`);
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------
function mutateBillingJs(source, target, replacement) {
  const normSrc = source.replace(/\r\n/g, "\n");
  const normTarget = target.replace(/\r\n/g, "\n");
  const parts = normSrc.split(normTarget);
  assert.equal(parts.length - 1, 1, `Mutation target must match EXACTLY ONCE (found ${parts.length - 1}): ${target}`);
  return parts.join(replacement);
}

class CheckError extends Error {
  constructor(checkCode, message) {
    super(`[${checkCode}] ${message}`);
    this.checkCode = checkCode;
  }
}

function checkEqual(actual, expected, checkCode, message) {
  if (actual !== expected) {
    throw new CheckError(checkCode, `${message} (actual=${JSON.stringify(actual)}, expected=${JSON.stringify(expected)})`);
  }
}

function makeElement(id = "", attrs = {}) {
  const el = {
    id, attrs: { ...attrs }, textContent: "", innerHTML: "", hidden: false, disabled: false,
    className: "", src: "", value: "", style: {}, parentElement: null, children: [], listeners: {}, scrolled: 0,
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

// Parse REAL rendered <button data-bill-open-invoice="..."> elements from invoicesTableBody.innerHTML (32 §1.4)
function parseRenderedOpenButtons(tbodyHtml) {
  const buttons = [];
  const re = /<button([^>]*)>Mở phiếu<\/button>/g;
  let m;
  while ((m = re.exec(tbodyHtml)) !== null) {
    const rawAttrs = m[1];
    const idMatch = rawAttrs.match(/data-bill-open-invoice="([^"]+)"/);
    if (!idMatch) continue;
    const isDisabled = /\bdisabled\b/.test(rawAttrs);
    const btn = {
      tagName: "BUTTON",
      disabled: isDisabled,
      attrs: { "data-bill-open-invoice": idMatch[1] },
      getAttribute(k) { return this.attrs[k] ?? null; },
      closest(sel) {
        if (sel === "[data-bill-open-invoice]") return this;
        return null;
      },
    };
    buttons.push(btn);
  }
  return buttons;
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
        if (earliest.type === "timeout") timers.delete(earliest.id);
        else earliest.nextAt = now + earliest.ms;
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

  const getRenderedOpenButtons = () => parseRenderedOpenButtons(getEl("invoicesTableBody").innerHTML);

  const clickRenderedOpenButton = (id) => {
    const btns = getRenderedOpenButtons();
    const btn = btns.find(b => b.getAttribute("data-bill-open-invoice") === id);
    assert.ok(btn, `Expected rendered 'Mở phiếu' button for ${id} in invoicesTableBody.innerHTML`);
    assert.equal(btn.disabled, false, `Rendered 'Mở phiếu' button for ${id} must not be disabled`);
    dispatchDocClick(btn);
  };

  return {
    clock, getEl, planTrack, topupButtons, tabInvoices, storeState, toasts, copied,
    api: sandbox.window.__billingTestApi,
    clickTopup: (idx = 0) => dispatchDocClick(topupButtons[idx]),
    getRenderedOpenButtons,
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
// F-2: P1.1 ALL 5 variants (a)-(e) — routing /status by URL id, asserting URL, QR, code, amount, BOTH Copy buttons & copied text
// ---------------------------------------------------------------------------
{
  const assertCardAndCopy = async (sb, inv, { expectDone = false } = {}) => {
    assert.equal(sb.getEl("invTransferCodeDisplay").textContent, inv.transfer_code);
    assert.equal(sb.getEl("invQrImage").src, inv.qr_url);
    assert.equal(sb.getEl("invAmountDisplay").textContent, Number(inv.amount_vnd).toLocaleString("vi-VN") + " ₫");
    assert.equal(sb.getEl("btnCopyTransferCode").disabled, false);
    assert.equal(sb.getEl("btnCopyAccountNum").disabled, false);

    const prevLen = sb.copied.length;
    sb.getEl("btnCopyTransferCode").listeners.click[0]();
    sb.getEl("btnCopyAccountNum").listeners.click[0]();
    await flush();
    assert.equal(sb.copied.length, prevLen + 2);
    assert.equal(sb.copied[prevLen], inv.transfer_code);
    assert.equal(sb.copied[prevLen + 1], "0819005040");

    if (expectDone) {
      assert.equal(sb.clock.activeIntervals().length, 0);
      assert.equal(sb.getEl("btnReportPaid").disabled, true);
    }
  };

  // (a) A open -> create B -> B approved -> overview returns A -> keeps B done, 0 timer
  {
    const A = mkInv("p11a_a", "pending", { amount_vnd: 10000 });
    const B = mkInv("p11a_b", "pending", { amount_vnd: 199000 });
    const byId = new Map([[A.id, A], [B.id, B]]);
    const polled = [];
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: A, credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: byId.get(B.id).status === "approved" ? 545 : 45 } }));
        if (path === "/api/billing/invoices/create") return jsonResp(201, { ok: true, invoice: { ...B } });
        if (path.endsWith("/status")) {
          polled.push(path);
          const id = decodeURIComponent(path.split("/")[4]);
          return jsonResp(200, { ok: true, invoice: { ...byId.get(id) } });
        }
        return jsonResp(200, { ok: true, invoices: [B, A] });
      },
    });
    await flush();
    await assertCardAndCopy(sb, A);
    sb.clickTopup(1);
    await flush();
    await assertCardAndCopy(sb, B);
    assert.equal(polled[polled.length - 1], `/api/billing/invoices/${B.id}/status`);
    byId.get(B.id).status = "approved";
    await sb.clock.advance(5000);
    await flush();
    assert.equal(polled[polled.length - 1], `/api/billing/invoices/${B.id}/status`);
    await assertCardAndCopy(sb, B, { expectDone: true });
  }

  // (b) & (c) Initial overview held (200 or 503) -> create B -> release held overview(A) -> B approves -> overview returns A -> keeps B done
  for (const initMode of ["200", "503"]) {
    const A = mkInv(`p11bc_${initMode}_a`, "pending", { amount_vnd: 10000 });
    const B = mkInv(`p11bc_${initMode}_b`, "pending", { amount_vnd: 599000 });
    const byId = new Map([[A.id, A], [B.id, B]]);
    const polled = [];
    let first = true;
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
        if (path === "/api/billing/invoices/create") return jsonResp(201, { ok: true, invoice: { ...B } });
        if (path.endsWith("/status")) {
          polled.push(path);
          const id = decodeURIComponent(path.split("/")[4]);
          return jsonResp(200, { ok: true, invoice: { ...byId.get(id) } });
        }
        return jsonResp(200, { ok: true, invoices: [B, A] });
      },
    });
    await flush();
    sb.clickTopup(2);
    await flush();
    await assertCardAndCopy(sb, B);
    assert.equal(polled[polled.length - 1], `/api/billing/invoices/${B.id}/status`);
    releaseInit();
    await flush();
    await assertCardAndCopy(sb, B);
    byId.get(B.id).status = "approved";
    await sb.clock.advance(5000);
    await flush();
    assert.equal(polled[polled.length - 1], `/api/billing/invoices/${B.id}/status`);
    await assertCardAndCopy(sb, B, { expectDone: true });
  }

  // (d) A1 & A2 open, page shows A2 -> A2 approves -> overview returns A1 -> keeps A2 done, 0 timer
  // (e) A approves -> overview returns newer B -> keeps A done, 0 timer
  for (const [label, shown, other] of [
    ["d", mkInv("p11d_a2", "pending", { amount_vnd: 20000 }), mkInv("p11d_a1", "pending", { amount_vnd: 10000 })],
    ["e", mkInv("p11e_a", "pending", { amount_vnd: 10000 }), mkInv("p11e_b", "pending", { amount_vnd: 30000 })],
  ]) {
    const byId = new Map([[shown.id, { ...shown }], [other.id, { ...other }]]);
    const polled = [];
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") {
          return jsonResp(200, okOverview({ activeInvoice: byId.get(shown.id).status === "approved" ? other : shown }));
        }
        if (path.endsWith("/status")) {
          polled.push(path);
          const id = decodeURIComponent(path.split("/")[4]);
          return jsonResp(200, { ok: true, invoice: { ...byId.get(id) } });
        }
        return jsonResp(200, { ok: true, invoices: [other, shown] });
      },
    });
    await flush();
    await assertCardAndCopy(sb, shown);
    byId.get(shown.id).status = "approved";
    await sb.clock.advance(5000);
    await flush();
    assert.equal(polled[polled.length - 1], `/api/billing/invoices/${shown.id}/status`, `Variant (${label}) must poll ${shown.id}`);
    await assertCardAndCopy(sb, shown, { expectDone: true });
    assert.equal(sb.api.getState().view.invoice.id, shown.id);
  }

  console.log("PASS [F-2]: P1.1 all 5 variants (a)-(e) verified (ID-routed /status URL, QR, code, amount, both Copy buttons & copied text).");
}

// ---------------------------------------------------------------------------
// F-3: P1.2 (16 §4.3) with approved AND repeated with manual_review continuing all the way to approved (32 §1.6)
// ---------------------------------------------------------------------------
for (const getStatus of ["approved", "manual_review"]) {
  const A = mkInv(`p12_${getStatus}`, "pending");
  let releaseStatus = null;
  let releasePost = null;
  let overviewCalls = 0;
  let statusCalls = 0;
  let manualNowApproved = false;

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
        return jsonResp(200, { ok: true, invoice: { ...A, status: manualNowApproved ? "approved" : "manual_review" } });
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
  const pReport = sb.getEl("btnReportPaid").listeners.click[0]();
  await flush();

  releaseStatus();
  await flush();
  if (getStatus === "approved") {
    assert.equal(sb.api.getState().view.phase, "verifying");
    assert.equal(overviewCalls, 1);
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
    assert.equal(sb.api.getState().view.invoice.status, "manual_review");
    assert.equal(sb.clock.activeIntervals().length, 1);
    assert.equal(sb.toasts.filter(t => t.type === "success").length, 0);
    assert.equal(sb.toasts.filter(t => t.msg.includes("Đã gửi thông báo")).length, 0);
    // Continue polling until truly approved -> done, 0 timer, strictly 1 success toast!
    manualNowApproved = true;
    await sb.clock.advance(5000);
    await flush();
    assert.equal(sb.api.getState().view.phase, "done");
    assert.equal(sb.clock.activeIntervals().length, 0);
    assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);
  }
}
console.log("PASS [F-3]: P1.2 verified for approved AND manual_review continuing all the way to final approval (1 toast, 0 timer).");

// ---------------------------------------------------------------------------
// F-4: Write lock across ALL buttons (including all rendered 'Mở phiếu' buttons) + trialWrite lock
// ---------------------------------------------------------------------------
{
  const A = mkInv("wl_a", "pending");
  const B = mkInv("wl_b", "pending");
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
      if (path === "/api/billing/invoices/history") return jsonResp(200, { ok: true, invoices: [A, B] });
      return jsonResp(200, { ok: true });
    },
  });
  await flush();
  assert.equal(sb.getRenderedOpenButtons().length, 2);
  assert.ok(sb.getRenderedOpenButtons().every(b => !b.disabled));

  sb.clickTopup(0);
  await flush();
  assert.equal(sb.getEl("btnCreatePlanInvoice").disabled, true);
  // Every rendered 'Mở phiếu' button MUST be disabled while write lock is held (32 §1.4)
  const lockedOpenBtns = sb.getRenderedOpenButtons();
  assert.equal(lockedOpenBtns.length, 2);
  assert.ok(lockedOpenBtns.every(b => b.disabled), "All rendered 'Mở phiếu' buttons must be disabled while view.write !== null");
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
  assert.equal(sb.getEl("activateTrial").disabled, true);
  releaseTrial();
  await pTrial;
  await flush();
  console.log("PASS [F-4]: Write lock disables all create + ALL rendered 'Mở phiếu' buttons; trialWrite stays locked across renders.");
}

// ---------------------------------------------------------------------------
// F-5: P1.3 verify 503 vs stale 200, step-4 neutral on verifying & unverified done (32 §4.1), status.credits ignored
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
  assert.equal(sb.getEl("topupCreditRemain").textContent, "45");

  ovSeqMode = "hold_old_200";
  const pOld200 = sb.api.loadBillingOverview();
  await flush();
  statusApproved = true;
  ovSeqMode = "503";
  await sb.clock.advance(5000);
  await flush();
  assert.equal(sb.api.getState().view.phase, "verifying");
  // 32 §4.1: step 4 MUST be neutral (#f1f5f9), NOT in-progress blue (#eff6ff)
  assert.equal(sb.getEl("stepP4").style.background, "#f1f5f9", "verifying step 4 must be neutral");
  assert.equal(sb.getEl("stepP4").style.color, "#64748b");

  releaseOld200();
  await pOld200;
  await flush();
  assert.equal(sb.getEl("topupCreditRemain").textContent, "—");
  assert.equal(sb.api.getState().view.pollFailures, 1);

  ovSeqMode = "200_777";
  await sb.clock.advance(5000);
  await flush();
  assert.equal(sb.api.getState().view.phase, "done");
  assert.equal(sb.getEl("stepP4").style.background, "#ecfdf5", "verified done step 4 must be green");
  assert.ok(sb.getEl("stepP4").innerHTML.includes("Quyền lợi đã kích hoạt"));

  // Post-done 503 -> step 4 neutral (#f1f5f9)
  ovSeqMode = "503";
  await sb.api.loadBillingOverview();
  await flush();
  assert.equal(sb.getEl("stepP4").style.background, "#f1f5f9", "unverified done step 4 must be neutral");
  assert.ok(!sb.getEl("invStatusPill").innerHTML.includes("cấp quyền lợi"));

  ovSeqMode = "200_777";
  sb.getEl("btnRetryOverview").listeners.click[0]();
  await flush();
  assert.equal(sb.getEl("stepP4").style.background, "#ecfdf5");
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);

  console.log("PASS [F-5]: P1.3 verify 503 vs stale 200, neutral step 4 on verifying & unverified done (32 §4.1), and status.credits ignore verified.");
}

// ---------------------------------------------------------------------------
// F-6: Restored 10s GET timeout + 404 while collapsed (32 §1.1) + Backoff + BOTH collapse orders
// ---------------------------------------------------------------------------
{
  // 10s GET timeout counts as 1 error, and 1 success resets interval 30s -> 5s
  const A0 = mkInv("bo_timeout", "pending");
  let mode0 = "hang";
  const sb0 = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: A0 }));
      if (path === `/api/billing/invoices/${A0.id}/status`) {
        if (mode0 === "hang") return new Promise(() => {});
        if (mode0 === "503") return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "503" });
        return jsonResp(200, { ok: true, invoice: A0 });
      }
      return jsonResp(200, { ok: true, invoices: [A0] });
    },
  });
  await flush();
  await sb0.clock.advance(5000);  // fires hanging GET
  await sb0.clock.advance(10000); // 10s timeout fires -> pollFailures = 1
  await flush();
  assert.equal(sb0.api.getState().view.pollFailures, 1, "10s GET timeout must count as 1 poll failure");
  mode0 = "503";
  for (let i = 0; i < 5; i++) await sb0.clock.advance(5000); // total 6 -> 30s
  assert.equal(sb0.api.getState().pollTimerMs, 30000);
  mode0 = "pending";
  await sb0.clock.advance(30000); // 1 success -> resets to 5s
  assert.equal(sb0.api.getState().view.pollFailures, 0);
  assert.equal(sb0.api.getState().pollTimerMs, 5000);

  // Restored 404 while collapsed -> guidance visible, 0 timer, pill not approved
  const A404 = mkInv("bo_404", "pending");
  const sb404 = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: A404 }));
      if (path === `/api/billing/invoices/${A404.id}/status`) return jsonResp(404, { ok: false, error: "not found" });
      return jsonResp(200, { ok: true, invoices: [A404] });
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

  // BOTH collapse orders with 20 errors -> Retry Poll visible & clickable
  for (const collapseOrder of ["collapse_first", "stop_first"]) {
    const A = mkInv(`bo_${collapseOrder}`, "pending");
    let mode = "503";
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: mode === "approved" ? null : A }));
        if (path === `/api/billing/invoices/${A.id}/status`) {
          if (mode === "503") return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "503" });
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
    for (let i = 0; i < 14; i++) await sb.clock.advance(30000);
    assert.equal(sb.api.getState().view.notice, "poll_stopped");
    assert.equal(sb.clock.activeIntervals().length, 0);
    if (collapseOrder === "stop_first") {
      sb.getEl("btnCloseInvoiceCard").listeners.click[0]();
      await flush();
    }
    assert.equal(sb.getEl("invCardBody").hidden, true);
    assert.equal(sb.getEl("btnRetryPoll").hidden, false);
    mode = "approved";
    sb.getEl("btnRetryPoll").listeners.click[0]();
    await flush();
    assert.equal(sb.api.getState().view.phase, "done");
  }

  console.log("PASS [F-6]: 10s GET timeout, 404 while collapsed, backoff 5s->30s->5s->20->poll_stopped, and BOTH collapse orders verified.");
}

// ---------------------------------------------------------------------------
// F-7: createUnknown (Continue + real rendered 'Mở phiếu') + RESTORED report-paid timeout during poll_stopped (32 §1.2)
// ---------------------------------------------------------------------------
{
  const A = mkInv("cu_a", "pending");
  const B = mkInv("cu_b", "pending", { amount_vnd: 20000 });
  let createMode = "hang";
  let reportMode = "hang";
  let statusMode = "pending";
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: statusMode === "approved" ? null : A }));
      if (path === "/api/billing/invoices/create") {
        if (createMode === "hang") return new Promise(() => {});
        if (createMode === "bad_json") return textResp(201, "{broken");
        if (createMode === "500") return jsonResp(500, { ok: false, error: "500" });
        return jsonResp(400, { ok: false, code: "INVALID_PLAN", error: "Bad plan" });
      }
      if (path === `/api/billing/invoices/${A.id}/status`) return jsonResp(200, { ok: true, invoice: { ...A, status: statusMode } });
      if (path === `/api/billing/invoices/${B.id}/status`) return jsonResp(200, { ok: true, invoice: B });
      if (path === `/api/billing/invoices/${A.id}/report-paid`) {
        if (reportMode === "hang") return new Promise(() => {});
      }
      if (path === "/api/billing/invoices/history") return jsonResp(200, { ok: true, invoices: [B, A] });
      return jsonResp(200, { ok: true });
    },
  });
  await flush();

  // 20s create timeout -> Continue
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

  // RESTORED 32 §1.2: report-paid 20s timeout while poll_stopped -> dedicated message, NOT createUnknown, Retry Poll visible & clickable!
  sb.api.setView({ pollFailures: 20, notice: "poll_stopped" });
  sb.getEl("btnReportPaid").listeners.click[0]();
  await flush();
  await sb.clock.advance(20000);
  await flush();
  assert.equal(sb.api.getState().view.createUnknown, false);
  assert.equal(sb.api.getState().view.reportUnknown, true);
  assert.equal(sb.api.getState().view.notice, "poll_stopped");
  assert.ok(sb.getEl("invPollingStatus").innerHTML.includes("Chưa rõ đã ghi nhận hay chưa"));
  assert.equal(sb.getEl("btnRetryPoll").hidden, false);
  assert.equal(sb.getEl("btnRetryPoll").disabled, false, "32/03 §5: btnRetryPoll must be enabled before clicking");
  // Click Retry Poll -> resumes and clears reportUnknown when status returns!
  sb.getEl("btnRetryPoll").listeners.click[0]();
  await flush();
  assert.equal(sb.api.getState().view.notice, null);
  assert.equal(sb.api.getState().view.reportUnknown, false);

  // 500 create -> recover via REAL parsed 'Mở phiếu' button for B
  createMode = "500";
  sb.clickTopup(0);
  await flush();
  assert.equal(sb.api.getState().view.createUnknown, true);
  sb.clickRenderedOpenButton(B.id);
  await flush();
  assert.equal(sb.api.getState().view.createUnknown, false);
  assert.equal(sb.api.getState().view.invoice.id, B.id);

  console.log("PASS [F-7]: createUnknown (Continue + real rendered 'Mở phiếu') & reportPaid 20s timeout during poll_stopped (Retry Poll works) verified.");
}

// ---------------------------------------------------------------------------
// F-8: ALL FIVE mandatory 24 §4 tests (4.1, 4.2, 4.3, 4.4, 4.5 — checking while locked AND after unlock) + open A from B + open completed
// ---------------------------------------------------------------------------
{
  const A = mkInv("o24_a", "pending");
  const B = mkInv("o24_b", "pending");
  const C = mkInv("o24_c", "pending");

  // 24 §4.1: History has A & B, card empty, initial overview held -> click rendered open(B) -> release overview(A) while locked -> stays empty -> release status(B) -> B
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
    assert.notEqual(sb.api.getState().view.write, null);
    releaseInitOv();
    await flush();
    assert.equal(sb.api.getState().view.invoice, null, "24 §4.1: card empty while locked");
    releaseStatusB();
    await flush();
    assert.equal(sb.api.getState().view.invoice?.id, B.id);
  }

  // RESTORED 24 §4.2: Same as 4.1 but status(B) returns 404 -> card stays empty while locked AND after unlock, lock released, retry succeeds!
  {
    let releaseInitOv = null;
    let releaseStatusB = null;
    let attempts = 0;
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") {
          await new Promise(r => { releaseInitOv = r; });
          return jsonResp(200, okOverview({ activeInvoice: A }));
        }
        if (path === `/api/billing/invoices/${B.id}/status`) {
          attempts++;
          if (attempts === 1) {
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
    sb.clickRenderedOpenButton(B.id);
    await flush();
    releaseInitOv();
    await flush();
    assert.equal(sb.api.getState().view.invoice, null, "24 §4.2: card empty while locked");
    releaseStatusB();
    await flush();
    assert.equal(sb.api.getState().view.invoice, null, "24 §4.2: card stays empty after 404");
    assert.equal(sb.api.getState().view.write, null, "24 §4.2: lock released");
    sb.clickRenderedOpenButton(B.id);
    await flush();
    assert.equal(sb.api.getState().view.invoice?.id, B.id, "24 §4.2: retry succeeds");
  }

  // 24 §4.3: Unit downgrade on same id via applyInvoice('open', pending)
  {
    const BRep = { ...B, status: "customer_reported" };
    const sb = createSandbox({
      fetchImpl: async (path) => path === "/api/billing/overview" ? jsonResp(200, okOverview({ activeInvoice: BRep })) : jsonResp(200, { ok: true, invoices: [BRep] }),
    });
    await flush();
    assert.equal(sb.api.applyInvoice("open", { ...B, status: "pending" }, null).applied, false);
    assert.equal(sb.api.getState().view.invoice.status, "customer_reported");
    assert.equal(sb.getEl("btnReportPaid").disabled, true);
  }

  // RESTORED 24 §4.4: Card empty, click create B, overview(A) arrives BEFORE 20s timeout while locked -> stays empty -> 20s timeout -> createUnknown, stays empty!
  {
    let releaseInitOv = null;
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") {
          await new Promise(r => { releaseInitOv = r; });
          return jsonResp(200, okOverview({ activeInvoice: A }));
        }
        if (path === "/api/billing/invoices/create") return new Promise(() => {});
        return jsonResp(200, { ok: true, invoices: [] });
      },
    });
    await flush();
    sb.clickTopup(0);
    await flush();
    assert.notEqual(sb.api.getState().view.write, null);
    releaseInitOv();
    await flush();
    assert.equal(sb.api.getState().view.invoice, null, "24 §4.4: overview(A) while create holds lock keeps card empty");
    await sb.clock.advance(20000);
    await flush();
    assert.equal(sb.api.getState().view.createUnknown, true);
    assert.equal(sb.api.getState().view.invoice, null, "24 §4.4: after 20s timeout card still empty");
  }

  // RESTORED 24 §4.5: Open B succeeds, then an earlier overview(A) resolves late -> card keeps B!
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
    sb.clickRenderedOpenButton(B.id);
    await flush();
    assert.equal(sb.api.getState().view.invoice?.id, B.id);
    releaseEarlyOv();
    await pOv;
    await flush();
    assert.equal(sb.api.getState().view.invoice?.id, B.id, "24 §4.5: late overview(A) after open(B) keeps B");
  }

  // Open A from B + open completed C
  {
    const sb = createSandbox({
      fetchImpl: async (path) => {
        if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: B }));
        if (path === `/api/billing/invoices/${A.id}/status`) return jsonResp(200, { ok: true, invoice: A });
        if (path === `/api/billing/invoices/${C.id}/status`) return jsonResp(200, { ok: true, invoice: { ...C, status: "approved" } });
        if (path === "/api/billing/invoices/history") return jsonResp(200, { ok: true, invoices: [B, A, C] });
        return jsonResp(200, { ok: true });
      },
    });
    await flush();
    sb.clickRenderedOpenButton(C.id);
    await flush();
    assert.equal(sb.api.getState().view.invoice.id, B.id);
    assert.ok(sb.toasts.some(t => t.msg.includes("Phiếu này đã hoàn tất")));
    sb.clickRenderedOpenButton(A.id);
    await flush();
    assert.equal(sb.api.getState().view.invoice.id, A.id);
  }

  console.log("PASS [F-8]: All five 24 §4 tests (4.1-4.5) + open A from B + open completed C verified with real parsed buttons.");
}

// ---------------------------------------------------------------------------
// F-9: 27 P1.1 (rejected hides QR, amount, code in BOTH places, locks Copy & reportPaid, reloads history) & 27 P1.2 (reportUnknownAtSeq)
// ---------------------------------------------------------------------------
{
  const A = mkInv("p27_rej", "pending");
  let historyCalls = 0;
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") return jsonResp(200, okOverview({ activeInvoice: A }));
      if (path === `/api/billing/invoices/${A.id}/status`) return jsonResp(200, { ok: true, invoice: { ...A, status: "rejected" } });
      if (path === "/api/billing/invoices/history") {
        historyCalls++;
        return jsonResp(200, { ok: true, invoices: [{ ...A, status: historyCalls === 1 ? "pending" : "rejected" }] });
      }
      return jsonResp(200, { ok: true });
    },
  });
  await flush();
  await sb.clock.advance(5000);
  await flush();
  assert.equal(sb.api.getState().view.phase, "done");
  assert.equal(historyCalls, 2);
  assert.equal(sb.getEl("invQrBox").hidden, true);
  assert.equal(sb.getEl("invQrImage").src, "");
  assert.equal(sb.getEl("invAmountBox").hidden, true);
  assert.equal(sb.getEl("invAmountDisplay").textContent, "—");
  assert.equal(sb.getEl("invTransferCodeBox").hidden, true);
  assert.equal(sb.getEl("invTransferCodeDisplay").textContent, "—");
  assert.ok(!sb.getEl("invHeaderTitle").textContent.includes(A.transfer_code));
  assert.equal(sb.getEl("btnCopyTransferCode").disabled, true);
  assert.equal(sb.getEl("btnCopyAccountNum").disabled, true);
  assert.equal(sb.getEl("btnReportPaid").disabled, true);
  assert.ok(!sb.getEl("stepP2").innerHTML.includes("Chờ chuyển khoản"));
  assert.ok(sb.getEl("invPollingStatus").innerHTML.includes("Phiếu không được duyệt. Vui lòng liên hệ hỗ trợ hoặc tạo phiếu mới."));

  // 27 P1.2: reportUnknownAtSeq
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
      if (path === `/api/billing/invoices/${A2.id}/report-paid`) throw new Error("NETWORK_DOWN");
      return jsonResp(200, { ok: true, invoices: [A2] });
    },
  });
  await flush();
  const pStaleOv = sb2.api.loadBillingOverview();
  await sb2.clock.advance(5000);
  await flush();
  await sb2.getEl("btnReportPaid").listeners.click[0]();
  await flush();
  assert.equal(sb2.api.getState().view.reportUnknown, true);

  releaseStaleOv();
  await pStaleOv;
  await flush();
  assert.equal(sb2.api.getState().view.reportUnknown, true);

  releaseStaleSt();
  await flush();
  assert.equal(sb2.api.getState().view.reportUnknown, true);

  await sb2.clock.advance(5000); // 503
  await flush();
  assert.equal(sb2.api.getState().view.reportUnknown, true);

  await sb2.clock.advance(5000); // fresh 200 after reportUnknownAtSeq
  await flush();
  assert.equal(sb2.api.getState().view.reportUnknown, false);

  console.log("PASS [F-9]: 27 P1.1 (rejected hides QR/amount/code-x2, locks Copy & reportPaid, history reload) & 27 P1.2 (reportUnknownAtSeq) verified.");
}

// ---------------------------------------------------------------------------
// F-10: All 7 Gate Fault-Injection Verifications in U (exact CheckError.checkCode match, no substring matching!)
// ---------------------------------------------------------------------------
const uMutationResults = [];
async function verifyGateMutation(name, lineHint, target, replacement, runCaseFn, expectedCode) {
  await runCaseFn(billingJs);
  const mutated = mutateBillingJs(billingJs, target, replacement);
  let actualErr = null;
  try {
    await runCaseFn(mutated);
  } catch (err) {
    actualErr = err;
  }
  assert.ok(actualErr instanceof CheckError, `Mutation [${name}] threw non-CheckError: ${actualErr ? actualErr.stack || actualErr.message : "NO ERROR"}`);
  assert.equal(actualErr.checkCode, expectedCode, `Mutation [${name}] expected checkCode=${expectedCode}, got ${actualErr.checkCode}: ${actualErr.message}`);
  uMutationResults.push({ name, lineHint, suite: "U", expectedCode, actualCode: actualErr.checkCode });
  console.log(`PASS [GATE-${name}]: Normal passed; in-memory mutation (${lineHint}) failed with exact checkCode=${actualErr.checkCode}.`);
}

await verifyGateMutation(
  "epoch",
  "B:193",
  "if ((source === 'status' || source === 'overview') && (!ticket || ticket.epoch !== view.epoch)) {",
  "if (false && (source === 'status' || source === 'overview') && (!ticket || ticket.epoch !== view.epoch)) {",
  async (code) => {
    const B = mkInv("g_ep", "customer_reported");
    const sb = createSandbox({ code, fetchImpl: async (p) => p === "/api/billing/overview" ? jsonResp(200, okOverview({ activeInvoice: B })) : jsonResp(200, { ok: true, invoices: [] }) });
    await flush();
    checkEqual(sb.api.applyInvoice("status", { ...B, status: "approved" }, { epoch: sb.api.getState().view.epoch - 1, seq: 999 }).applied, false, "GATE_EPOCH_BLOCKED", "Stale epoch must be rejected");
  },
  "GATE_EPOCH_BLOCKED"
);

await verifyGateMutation(
  "diffId",
  "B:231",
  "if (invoice.id !== view.invoice.id) {",
  "if (false && invoice.id !== view.invoice.id) {",
  async (code) => {
    const B = mkInv("g_id_b", "pending");
    const A = mkInv("g_id_a", "approved");
    const sb = createSandbox({ code, fetchImpl: async (p) => p === "/api/billing/overview" ? jsonResp(200, okOverview({ activeInvoice: B })) : jsonResp(200, { ok: true, invoices: [] }) });
    await flush();
    checkEqual(sb.api.applyInvoice("status", A, { epoch: sb.api.getState().view.epoch, seq: 999 }).applied, false, "GATE_DIFF_ID_BLOCKED", "Different id must be rejected");
  },
  "GATE_DIFF_ID_BLOCKED"
);

await verifyGateMutation(
  "rank",
  "B:244",
  "if (newRank < curRank) {",
  "if (false && newRank < curRank) {",
  async (code) => {
    const B = mkInv("g_rk", "manual_review");
    const sb = createSandbox({ code, fetchImpl: async (p) => p === "/api/billing/overview" ? jsonResp(200, okOverview({ activeInvoice: B })) : jsonResp(200, { ok: true, invoices: [] }) });
    await flush();
    checkEqual(sb.api.applyInvoice("report", { ...B, status: "customer_reported" }, null).applied, false, "GATE_RANK_BLOCKED", "Rank downgrade must be rejected");
  },
  "GATE_RANK_BLOCKED"
);

await verifyGateMutation(
  "pollToken",
  "B:860",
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
        if (p === `/api/billing/invoices/${A.id}/status`) { await new Promise(r => { releaseStA = r; }); return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "503" }); }
        if (p === `/api/billing/invoices/${B.id}/status`) return new Promise(() => {});
        return jsonResp(200, { ok: true, invoices: [] });
      },
    });
    await flush();
    await sb.clock.advance(5000);
    await flush();
    sb.clickTopup(0);
    await flush();
    releaseStA();
    await flush();
    checkEqual(sb.api.getState().view.pollFailures, 0, "GATE_POLL_TOKEN_BLOCKED", "Detached poll must not increment pollFailures");
  },
  "GATE_POLL_TOKEN_BLOCKED"
);

await verifyGateMutation(
  "approvedAtSeq",
  "B:305",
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
          if (ovCalls === 2) { await new Promise(r => { releaseEarly = r; }); return jsonResp(200, okOverview({ credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 45 } })); }
          await new Promise(r => { releaseVerify = r; });
          return jsonResp(200, okOverview({ credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 145 } }));
        }
        if (p === `/api/billing/invoices/${A.id}/status`) return jsonResp(200, { ok: true, invoice: { ...A, status: "approved" } });
        return jsonResp(200, { ok: true, invoices: [] });
      },
    });
    await flush();
    const pEarly = sb.api.loadBillingOverview();
    await flush();
    await sb.clock.advance(5000);
    await flush();
    checkEqual(sb.api.getState().view.phase, "verifying", "PRE_VERIFYING", "Expected verifying");
    releaseEarly();
    await pEarly;
    await flush();
    checkEqual(sb.api.getState().view.phase, "verifying", "GATE_APPROVED_SEQ_BLOCKED", "Early overview must not complete verifying");
    checkEqual(sb.toasts.filter(t => t.type === "success").length, 0, "GATE_APPROVED_SEQ_TOAST", "No premature toast");
    releaseVerify();
    await flush();
    checkEqual(sb.api.getState().view.phase, "done", "POST_VERIFY_DONE", "Expected done after verify overview");
    checkEqual(sb.toasts.filter(t => t.type === "success").length, 1, "POST_VERIFY_TOAST", "Expected 1 toast");
  },
  "GATE_APPROVED_SEQ_BLOCKED"
);

// 05 §2: Open same id downgrade (B:209)
await verifyGateMutation(
  "openSameIdDowngrade",
  "B:209",
  "if (!view.invoice || view.invoice.id !== invoice.id) {",
  "if (true) {",
  async (code) => {
    const B = mkInv("g_osid", "customer_reported");
    const sb = createSandbox({ code, fetchImpl: async (p) => p === "/api/billing/overview" ? jsonResp(200, okOverview({ activeInvoice: B })) : jsonResp(200, { ok: true, invoices: [B] }) });
    await flush();
    checkEqual(sb.api.applyInvoice("open", { ...B, status: "pending" }, null).applied, false, "GATE_OPEN_SAME_ID_DOWNGRADE", "Open same id must not downgrade");
    checkEqual(sb.api.getState().view.invoice.status, "customer_reported", "GATE_OPEN_SAME_ID_STATUS", "Status must stay customer_reported");
    checkEqual(sb.getEl("btnReportPaid").disabled, true, "GATE_OPEN_SAME_ID_BTN", "Report button must stay disabled");
  },
  "GATE_OPEN_SAME_ID_DOWNGRADE"
);

// 03 §4 / 04 P2: Terminal swap approved -> rejected (same rank 3, B:236)
await verifyGateMutation(
  "terminalSwap",
  "B:236",
  "if (view.invoice.status === 'approved' || view.invoice.status === 'rejected') {",
  "if (false && (view.invoice.status === 'approved' || view.invoice.status === 'rejected')) {",
  async (code) => {
    const A = mkInv("g_term", "approved");
    const sb = createSandbox({ code, fetchImpl: async (p) => p === "/api/billing/overview" ? jsonResp(200, okOverview({ activeInvoice: A })) : jsonResp(200, { ok: true, invoices: [A] }) });
    await flush();
    const res = sb.api.applyInvoice("status", { ...A, status: "rejected" }, { epoch: sb.api.getState().view.epoch, seq: 999 });
    checkEqual(res.applied, false, "GATE_TERMINAL_SWAP", "Terminal approved must not swap to rejected");
    checkEqual(sb.api.getState().view.invoice.status, "approved", "GATE_TERMINAL_SWAP_STATUS", "Status must stay approved");
  },
  "GATE_TERMINAL_SWAP"
);

console.log("ALL BILLING UI PHASE-2 FIXED & 7-GATE MUTATION TESTS PASSED!");
