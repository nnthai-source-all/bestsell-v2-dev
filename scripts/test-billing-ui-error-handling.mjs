import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import vm from "node:vm";

const ROOT = resolve(process.argv[2] || process.cwd());
const billingJs = readFileSync(join(ROOT, "saas-ui/js/billing-page.js"), "utf8");

function makeElement(id = "") {
  const el = {
    id,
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
    classList: {
      add() {},
      remove() {},
    },
    addEventListener(type, fn) {
      (el.listeners[type] ||= []).push(fn);
    },
    querySelector(sel) {
      if (sel === "h3") return el._h3 || (el._h3 = makeElement(id + "_h3"));
      if (sel === "p") return el._p || (el._p = makeElement(id + "_p"));
      if (sel === "a") return el._a || (el._a = makeElement(id + "_a"));
      return makeElement();
    },
    cloneNode() {
      return makeElement(id + "_clone");
    },
    removeAttribute() {},
    replaceChildren(...nodes) {
      el.children = nodes;
    },
    closest() { return null; },
  };
  return el;
}

function createSandbox({ fetchImpl, initialStore }) {
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  };
  // Pre-wire planCreditBar inside a parent track
  const planTrack = makeElement("planCreditTrack");
  const planBar = getEl("planCreditBar");
  planBar.parentElement = planTrack;
  getEl("billingBalanceError").hidden = true;
  getEl("trialReceipt").hidden = true;
  getEl("planSummary");
  getEl("trialOffer");
  getEl("trialLogin").hidden = true;

  const storeState = structuredClone(initialStore || {
    credits: { planRemaining: 999, planAllowance: 999, planResetDate: "2026-12-01", topupRemaining: 888 },
    subscription: { planName: "Cached Plan" },
  });

  const toasts = [];
  let intervalIdSeq = 0;
  const activeIntervals = new Map();

  const doc = {
    getElementById: (id) => getEl(id),
    querySelectorAll: () => [],
    addEventListener: () => {},
  };

  const sandbox = {
    console,
    Date,
    Number,
    Math,
    Array,
    Object,
    String,
    Boolean,
    Promise,
    Error,
    encodeURIComponent,
    document: doc,
    navigator: {},
    alert: () => {},
    prompt: () => {},
    setInterval(fn, ms) {
      const id = ++intervalIdSeq;
      activeIntervals.set(id, { fn, ms });
      return id;
    },
    clearInterval(id) {
      activeIntervals.delete(id);
    },
    fetch: fetchImpl,
    window: null,
  };
  sandbox.window = {
    renderWorkspaceShell: () => {},
    renderTrialNotice: () => {},
    showToast: (msg, type) => toasts.push({ msg, type }),
    BestSellStore: {
      get: () => storeState,
      update: (fn) => fn(storeState),
    },
  };

  vm.runInNewContext(billingJs, sandbox, { filename: "saas-ui/js/billing-page.js" });
  return { elements, getEl, planTrack, storeState, toasts, activeIntervals, doc };
}

const flush = () => new Promise(r => setTimeout(r, 20));

const okOverviewPayload = (overrides = {}) => ({
  ok: true,
  credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 45 },
  subscription: { planTier: "pro_agency", planName: "Pro", status: "ACTIVE", renewsAt: "2027-12-01T00:00:00Z", projectsUsed: 1, maxProjects: 3, membersUsed: 1, maxMembers: 10, imagesUsed: 5, maxMediaImages: 500 },
  trial: { eligible: false, claimed: false, isCurrent: false, canActivate: false, receipt: null },
  activeInvoice: null,
  ...overrides,
});

const jsonResp = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  async json() { return body; },
});

// ---------------------------------------------------------------------------
// 1. Initial load 503 BILLING_UNAVAILABLE: shows '—', hides progress track, shows error, preserves store
// ---------------------------------------------------------------------------
{
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "Hệ thống thanh toán tạm thời chưa sẵn sàng. Vui lòng thử lại sau." });
      }
      return jsonResp(200, { ok: true, invoices: [] });
    },
  });
  await flush();
  assert.equal(sb.getEl("planCreditRemain").textContent, "—");
  assert.equal(sb.getEl("planAllowance").textContent, "—");
  assert.equal(sb.getEl("planResetDate").textContent, "—");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "—");
  assert.equal(sb.planTrack.hidden, true);
  assert.equal(sb.getEl("billingBalanceError").hidden, false);
  assert.equal(sb.getEl("billingBalanceError").textContent, "Chưa tải được số dư");
  // Cached store must NOT be overwritten with fake zeros or wiped
  assert.equal(sb.storeState.credits.planRemaining, 999);
  assert.equal(sb.storeState.credits.topupRemaining, 888);
  console.log("PASS [UI-1]: Initial 503 displays '—', hides progress bar, shows 'Chưa tải được số dư', does not write fake 0 or wipe store.");
}

// ---------------------------------------------------------------------------
// 2. 200 -> 503 -> re-render (must not show cached numbers) -> 200 recovery
// ---------------------------------------------------------------------------
{
  let mode = "ok1";
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        if (mode === "ok1") return jsonResp(200, okOverviewPayload());
        if (mode === "err503") return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "Hệ thống thanh toán tạm thời chưa sẵn sàng. Vui lòng thử lại sau." });
        return jsonResp(200, okOverviewPayload({ credits: { planRemaining: 200, planAllowance: 300, planResetDate: "2027-03-01", topupRemaining: 90 } }));
      }
      if (path === "/api/billing/activate-trial") return jsonResp(409, { ok: false, error: "already" });
      return jsonResp(200, { ok: true, invoices: [] });
    },
  });
  await flush();
  assert.equal(sb.getEl("planCreditRemain").textContent, "120");
  assert.equal(sb.getEl("planAllowance").textContent, "300");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "45");
  assert.equal(sb.planTrack.hidden, false);
  assert.equal(sb.getEl("billingBalanceError").hidden, true);

  // Transition to 503 (trigger via activateTrial click finally -> loadBillingOverview)
  mode = "err503";
  await sb.getEl("activateTrial").listeners.click[0]({ currentTarget: sb.getEl("activateTrial") });
  await flush();
  assert.equal(sb.getEl("planCreditRemain").textContent, "—");
  assert.equal(sb.getEl("planAllowance").textContent, "—");
  assert.equal(sb.getEl("planResetDate").textContent, "—");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "—");
  assert.equal(sb.planTrack.hidden, true);
  assert.equal(sb.getEl("billingBalanceError").hidden, false);
  assert.equal(sb.getEl("billingBalanceError").textContent, "Chưa tải được số dư");
  // Store still has cached 120/300/45, NOT wiped or zeroed
  assert.equal(sb.storeState.credits.planRemaining, 120);

  // Recovery 200
  mode = "ok2";
  await sb.getEl("activateTrial").listeners.click[0]({ currentTarget: sb.getEl("activateTrial") });
  await flush();
  assert.equal(sb.getEl("planCreditRemain").textContent, "200");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "90");
  assert.equal(sb.planTrack.hidden, false);
  assert.equal(sb.getEl("billingBalanceError").hidden, true);

  console.log("PASS [UI-2]: 200 -> 503 -> unverified '—' (no stale cache leak) -> 200 recovery verified.");
}

// ---------------------------------------------------------------------------
// 3. 401 Unauthenticated: keeps login prompt, no 'Chưa tải được số dư' banner
// ---------------------------------------------------------------------------
{
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") return jsonResp(401, { ok: false, code: "UNAUTHENTICATED", error: "Vui lòng đăng nhập" });
      return jsonResp(401, { ok: false });
    },
  });
  await flush();
  assert.equal(sb.getEl("planSummary").querySelector("h3").textContent, "Đăng nhập để xem gói của cửa hàng");
  assert.equal(sb.getEl("planSummary").querySelector("p").children.length, 1);
  assert.equal(sb.getEl("billingBalanceError").hidden, true);
  assert.equal(sb.getEl("planCreditRemain").textContent, "—");
  console.log("PASS [UI-3]: 401 preserves login prompt path and does not show balance error banner.");
}

// ---------------------------------------------------------------------------
// 4. Polling: status approved -> overview 503 (no false approval, keeps polling, overlap guard) -> retry 200 (1 toast, stops timer)
// ---------------------------------------------------------------------------
{
  let overviewShouldFail = false;
  let statusApproved = false;
  let holdOverviewResolve = null;
  let statusCalls = 0;

  const pendingInv = { id: "inv_poll_1", transfer_code: "BSPOLL01", qr_url: "https://qr.test", amount_vnd: 10000, credits_grant: 100, status: "pending" };
  const approvedInv = { ...pendingInv, status: "approved" };

  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        if (holdOverviewResolve) {
          await new Promise(r => { holdOverviewResolve = r; });
        }
        if (overviewShouldFail) {
          return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "Hệ thống thanh toán tạm thời chưa sẵn sàng. Vui lòng thử lại sau." });
        }
        return jsonResp(200, okOverviewPayload({
          credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: statusApproved ? 145 : 45 },
          activeInvoice: statusApproved ? null : pendingInv,
        }));
      }
      if (path === "/api/billing/invoices/inv_poll_1/status") {
        statusCalls++;
        return jsonResp(200, { ok: true, status: statusApproved ? "approved" : "pending", invoice: statusApproved ? approvedInv : pendingInv, credits: { planCreditsRemaining: 120, topupCreditsRemaining: 145 } });
      }
      return jsonResp(200, { ok: true, invoices: [] });
    },
  });
  await flush();
  assert.equal(sb.activeIntervals.size, 1, "Polling timer must start for pending invoice");

  // Tick 1: status returns approved, BUT overview returns 503
  statusApproved = true;
  overviewShouldFail = true;
  const pollTick = [...sb.activeIntervals.values()][0].fn;
  await pollTick();
  await flush();

  // Must NOT report approved, must NOT fire success toast, must keep timer running, must show warning once
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 0, "Must not fire success toast when overview fails");
  assert.equal(sb.activeIntervals.size, 1, "Polling timer must stay active to retry");
  assert.ok(sb.getEl("invPollingStatus").innerHTML.includes("Chưa tải được số dư"), "Must show poll warning");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "—", "Must not show unverified balance after overview 503");

  // Overlap guard: while a tick is in flight, invoking pollTick again must not fire a second status call
  const callsBeforeOverlap = statusCalls;
  let releaseOverview;
  holdOverviewResolve = true;
  const pSlow = new Promise(r => { releaseOverview = r; });
  // Trigger slow tick + concurrent tick
  overviewShouldFail = false;
  const origHold = holdOverviewResolve;
  holdOverviewResolve = null;
  // Instead test overlap cleanly by firing two ticks synchronously before awaiting
  const t1 = pollTick();
  const t2 = pollTick();
  await Promise.all([t1, t2]);
  await flush();
  assert.equal(statusCalls - callsBeforeOverlap, 1, "Overlapping setInterval tick must be skipped while previous tick is in flight");

  // After successful retry: marked approved, timer stopped, success toast fired STRICTLY ONCE, verified balance shown
  assert.equal(sb.activeIntervals.size, 0, "Polling timer must stop after verified approval");
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1, "Success toast must fire strictly once");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "145");
  assert.equal(sb.getEl("billingBalanceError").hidden, true);
  assert.ok(sb.getEl("invPollingStatus").innerHTML.includes("Ban quản trị duyệt"));

  console.log("PASS [UI-4]: Polling approved -> overview 503 (deferred approval, warning, keeps retrying, overlap guard) -> retry 200 (1 toast, timer stopped, verified balance) verified.");
}

console.log("ALL BILLING UI ERROR HANDLING TESTS PASSED!");
