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
// 4. Polling: status approved -> overview 503 (no false approval, keeps polling, real slow Promise overlap guard) -> retry 200 (1 toast, stops timer)
// ---------------------------------------------------------------------------
{
  let overviewShouldFail = false;
  let statusApproved = false;
  let releaseSlowOverview = null;
  let holdNextOverview = false;
  let statusCalls = 0;

  const pendingInv = { id: "inv_poll_1", transfer_code: "BSPOLL01", qr_url: "https://qr.test", amount_vnd: 10000, credits_grant: 100, status: "pending" };
  const approvedInv = { ...pendingInv, status: "approved" };

  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        if (holdNextOverview) {
          holdNextOverview = false;
          await new Promise(r => { releaseSlowOverview = r; });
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

  // Overlap guard with real held Promise on overview: while tick 1 is awaiting overview, tick 2 must be skipped
  const callsBeforeOverlap = statusCalls;
  overviewShouldFail = false;
  holdNextOverview = true;
  const t1 = pollTick();
  await flush();
  assert.equal(typeof releaseSlowOverview, "function", "Slow overview Promise must actually be held in flight");
  const t2 = pollTick();
  await flush();
  assert.equal(statusCalls - callsBeforeOverlap, 1, "Overlapping setInterval tick must be skipped while previous tick is in flight");
  releaseSlowOverview();
  await Promise.all([t1, t2]);
  await flush();

  // After successful retry: marked approved, timer stopped, success toast fired STRICTLY ONCE, verified balance shown
  assert.equal(sb.activeIntervals.size, 0, "Polling timer must stop after verified approval");
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1, "Success toast must fire strictly once");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "145");
  assert.equal(sb.getEl("billingBalanceError").hidden, true);
  assert.ok(sb.getEl("invPollingStatus").innerHTML.includes("Ban quản trị duyệt"));

  console.log("PASS [UI-4]: Polling approved -> overview 503 -> real held-Promise overlap guard -> retry 200 (1 toast, timer stopped, verified balance) verified.");
}

// ---------------------------------------------------------------------------
// 5. P1.1 (order 1): status(A) approved while overview returns open invoice B -> keeps B's card, 1 timer for B, next tick polls status(B)
// ---------------------------------------------------------------------------
{
  const invA = { id: "inv_A", transfer_code: "BS_INV_A", qr_url: "https://qr.test/A", amount_vnd: 10000, credits_grant: 100, status: "pending" };
  const invAApproved = { ...invA, status: "approved" };
  const invB = { id: "inv_B", transfer_code: "BS_INV_B", qr_url: "https://qr.test/B", amount_vnd: 20000, credits_grant: 200, status: "pending" };

  let phase = "init";
  const polledPaths = [];
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        if (phase === "init") {
          return jsonResp(200, okOverviewPayload({ activeInvoice: invA }));
        }
        return jsonResp(200, okOverviewPayload({
          credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 145 },
          activeInvoice: invB,
        }));
      }
      if (path.endsWith("/status")) {
        polledPaths.push(path);
        if (path.includes("inv_A")) {
          return jsonResp(200, { ok: true, status: "approved", invoice: invAApproved });
        }
        if (path.includes("inv_B")) {
          return jsonResp(200, { ok: true, status: "pending", invoice: invB });
        }
      }
      return jsonResp(200, { ok: true, invoices: [] });
    },
  });
  await flush();
  assert.equal(sb.getEl("invTransferCodeDisplay").textContent, "BS_INV_A");
  assert.equal(sb.activeIntervals.size, 1);

  phase = "A_approved_B_open";
  const tickA = [...sb.activeIntervals.values()][0].fn;
  await tickA();
  await flush();

  assert.equal(sb.getEl("invTransferCodeDisplay").textContent, "BS_INV_B", "Card must display open invoice B, not overwritten by approved A");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "145", "Wallet must still be updated after A's approval");
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);
  assert.equal(sb.activeIntervals.size, 1, "Exactly one polling timer must remain active for B");

  const tickB = [...sb.activeIntervals.values()][0].fn;
  await tickB();
  await flush();
  assert.equal(polledPaths[polledPaths.length - 1], "/api/billing/invoices/inv_B/status", "Next poll tick must query status(B)");

  console.log("PASS [UI-5]: P1.1 (order 1) approved A while overview returns open B keeps B's card, 1 timer, and next tick polls status(B).");
}

// ---------------------------------------------------------------------------
// 6. P1.1 (order 2) & P2.3: Real slow status(A) / overview in flight while user creates & switches to B -> stale A response discarded, B's card & 1 timer intact
// ---------------------------------------------------------------------------
{
  const invA = { id: "inv_A2", transfer_code: "BS_INV_A2", qr_url: "https://qr.test/A2", amount_vnd: 10000, credits_grant: 100, status: "pending" };
  const invA2Approved = { ...invA, status: "approved" };
  const invB = { id: "inv_B2", transfer_code: "BS_INV_B2", qr_url: "https://qr.test/B2", amount_vnd: 30000, credits_grant: 300, status: "pending" };

  let releaseSlowStatusA = null;
  let holdStatusA = false;
  const polledPaths = [];
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        return jsonResp(200, okOverviewPayload({ activeInvoice: invA }));
      }
      if (path === "/api/billing/invoices/create") {
        return jsonResp(200, { ok: true, invoice: invB });
      }
      if (path === "/api/billing/invoices/inv_A2/status") {
        polledPaths.push(path);
        if (holdStatusA) {
          holdStatusA = false;
          await new Promise(r => { releaseSlowStatusA = r; });
        }
        return jsonResp(200, { ok: true, status: "approved", invoice: invA2Approved });
      }
      if (path === "/api/billing/invoices/inv_B2/status") {
        polledPaths.push(path);
        return jsonResp(200, { ok: true, status: "pending", invoice: invB });
      }
      return jsonResp(200, { ok: true, invoices: [] });
    },
  });
  await flush();
  assert.equal(sb.getEl("invTransferCodeDisplay").textContent, "BS_INV_A2");
  assert.equal(sb.activeIntervals.size, 1);

  // Start slow status(A) tick
  holdStatusA = true;
  const tickA = [...sb.activeIntervals.values()][0].fn;
  const slowTickPromise = tickA();
  await flush();
  assert.equal(typeof releaseSlowStatusA, "function", "status(A) Promise must be held in flight");

  // While status(A) is still in flight, user creates invoice B via plan button
  sb.getEl("selectPlanToPay").value = "pro_agency:4788000";
  sb.getEl("btnCreatePlanInvoice").listeners.click[0]();
  await flush();
  assert.equal(sb.getEl("invTransferCodeDisplay").textContent, "BS_INV_B2");
  assert.equal(sb.activeIntervals.size, 1, "Timer must be replaced with 1 timer for B");

  // Now resolve stale status(A) returning approved -> must be discarded!
  releaseSlowStatusA();
  await slowTickPromise;
  await flush();

  assert.equal(sb.getEl("invTransferCodeDisplay").textContent, "BS_INV_B2", "Stale approved A must NOT overwrite B's card");
  assert.equal(sb.activeIntervals.size, 1, "Stale approved A must NOT stop B's timer");
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 0, "Stale approved A must NOT fire approval toast after switch to B");

  const tickB = [...sb.activeIntervals.values()][0].fn;
  await tickB();
  await flush();
  assert.equal(polledPaths[polledPaths.length - 1], "/api/billing/invoices/inv_B2/status", "Active timer must poll status(B)");

  console.log("PASS [UI-6]: P1.1 (order 2) & P2.3 real slow in-flight status(A) discarded after switching to B; B's card & 1 timer intact.");
}

// ---------------------------------------------------------------------------
// 7. P1.2: status(A) approved -> overview 503 -> click btnReportPaid returning 200 approved while overview still 503 -> NOT marked approved, 1 timer kept -> overview 200 verifies once
// ---------------------------------------------------------------------------
{
  const invA = { id: "inv_rp_1", transfer_code: "BS_RP_01", qr_url: "https://qr.test/RP", amount_vnd: 10000, credits_grant: 100, status: "pending" };
  const invAApproved = { ...invA, status: "approved" };

  let overviewFails = false;
  let statusApproved = false;
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        if (overviewFails) {
          return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "Hệ thống thanh toán tạm thời chưa sẵn sàng. Vui lòng thử lại sau." });
        }
        return jsonResp(200, okOverviewPayload({
          credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: statusApproved ? 145 : 45 },
          activeInvoice: statusApproved ? null : invA,
        }));
      }
      if (path === "/api/billing/invoices/inv_rp_1/status") {
        return jsonResp(200, { ok: true, status: statusApproved ? "approved" : "pending", invoice: statusApproved ? invAApproved : invA });
      }
      if (path === "/api/billing/invoices/inv_rp_1/report-paid") {
        return jsonResp(200, { ok: true, invoice: invAApproved });
      }
      return jsonResp(200, { ok: true, invoices: [] });
    },
  });
  await flush();
  assert.equal(sb.activeIntervals.size, 1);

  // status(A) approved + overview 503
  statusApproved = true;
  overviewFails = true;
  const pollTick = [...sb.activeIntervals.values()][0].fn;
  await pollTick();
  await flush();
  assert.equal(sb.activeIntervals.size, 1);
  assert.equal(sb.getEl("topupCreditRemain").textContent, "—");

  // User clicks "Tôi đã chuyển khoản" -> report-paid returns 200 approved, overview still 503
  await sb.getEl("btnReportPaid").listeners.click[0]();
  await flush();

  assert.ok(!sb.getEl("invStatusPill").innerHTML.includes("Đã duyệt"), "report-paid must NOT render approved while overview is 503");
  assert.ok(!sb.getEl("invPollingStatus").innerHTML.includes("Ban quản trị duyệt"), "Polling status must NOT claim approved while overview is 503");
  assert.equal(sb.activeIntervals.size, 1, "Polling timer count must stay 1 for retry");
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 0, "Must not fire success toast before overview verifies");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "—");

  // Overview recovers to 200 -> next poll verifies, shows approved, fires 1 toast, stops timer
  overviewFails = false;
  await pollTick();
  await flush();

  assert.ok(sb.getEl("invStatusPill").innerHTML.includes("Đã duyệt"), "Approved pill must render once overview returns 200");
  assert.equal(sb.getEl("topupCreditRemain").textContent, "145");
  assert.equal(sb.activeIntervals.size, 0);
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);

  console.log("PASS [UI-7]: P1.2 report-paid returning 200 approved goes through overview verification; no false approval on 503, 1 timer kept, verified on 200.");
}

// ---------------------------------------------------------------------------
// 8. P1.3: Repeated status 503 -> pending clears warning -> customer_reported -> new 503 shows 1 new warning; approved + overview 503 keeps warning until verified
// ---------------------------------------------------------------------------
{
  const invBase = { id: "inv_rec_1", transfer_code: "BS_REC_1", qr_url: "https://qr.test/R", amount_vnd: 10000, credits_grant: 100, status: "pending" };
  let statusMode = "503";
  let overviewFails = false;

  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        if (overviewFails) {
          return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "Hệ thống thanh toán tạm thời chưa sẵn sàng. Vui lòng thử lại sau." });
        }
        return jsonResp(200, okOverviewPayload({
          credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: statusMode === "approved" ? 145 : 45 },
          activeInvoice: statusMode === "approved" ? null : invBase,
        }));
      }
      if (path === "/api/billing/invoices/inv_rec_1/status") {
        if (statusMode === "503") {
          return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "Hệ thống thanh toán tạm thời chưa sẵn sàng. Vui lòng thử lại sau." });
        }
        return jsonResp(200, { ok: true, status: statusMode, invoice: { ...invBase, status: statusMode } });
      }
      return jsonResp(200, { ok: true, invoices: [] });
    },
  });
  await flush();
  const pollEl = sb.getEl("invPollingStatus");
  const pollTick = [...sb.activeIntervals.values()][0].fn;

  // Count how many times innerHTML is written to a warning
  let warningWrites = 0;
  let innerVal = pollEl.innerHTML;
  Object.defineProperty(pollEl, "innerHTML", {
    get() { return innerVal; },
    set(v) {
      innerVal = v;
      if (String(v).includes("fa-triangle-exclamation")) warningWrites++;
    },
  });

  // Burst 1: repeated 503 -> only 1 warning write
  statusMode = "503";
  await pollTick();
  await pollTick();
  assert.equal(warningWrites, 1, "Repeated 503 in same burst must write warning only once");
  assert.ok(pollEl.innerHTML.includes("Chưa kiểm tra được trạng thái thanh toán"));

  // Recovery to same status 'pending' -> warning MUST be cleared and normal auto-check text restored
  statusMode = "pending";
  await pollTick();
  assert.ok(pollEl.innerHTML.includes("Tự động kiểm tra"), "Recovery to pending must restore normal polling text");
  assert.ok(!pollEl.innerHTML.includes("fa-triangle-exclamation"), "Warning icon must be cleared on pending recovery");

  // Transition to customer_reported -> normal polling text remains
  statusMode = "customer_reported";
  await pollTick();
  assert.ok(pollEl.innerHTML.includes("Tự động kiểm tra"));
  assert.ok(sb.getEl("invStatusPill").innerHTML.includes("Đã thông báo chuyển tiền"));

  // Burst 2: new 503 -> 1 new warning write (total 2)
  statusMode = "503";
  await pollTick();
  await pollTick();
  assert.equal(warningWrites, 2, "New 503 burst after recovery must emit 1 new warning");

  // Approved + overview 503 -> warning persists until overview returns 200
  statusMode = "approved";
  overviewFails = true;
  await pollTick();
  assert.ok(pollEl.innerHTML.includes("fa-triangle-exclamation"), "Warning must persist when approved cannot verify overview");
  assert.equal(sb.activeIntervals.size, 1);

  overviewFails = false;
  await pollTick();
  assert.ok(pollEl.innerHTML.includes("Ban quản trị duyệt"));
  assert.equal(sb.activeIntervals.size, 0);

  console.log("PASS [UI-8]: P1.3 503 burst -> pending clears warning -> customer_reported -> new 503 burst -> approved+503 keeps warning until 200 verified.");
}

// ---------------------------------------------------------------------------
// 9 & 10. 09 P1.1 (A200 & A503): overview(A) held in flight, user creates B, B approves with 445 -> releasing stale overview(A) (200 old 145 OR 503) must keep 445 in UI & store, no error, no extra toast
// ---------------------------------------------------------------------------
for (const staleOutcome of ["A200", "A503"]) {
  const invA = { id: `inv_stale_${staleOutcome}_A`, transfer_code: `BS_${staleOutcome}_A`, qr_url: "https://qr.test/A", amount_vnd: 10000, credits_grant: 100, status: "pending" };
  const invAApproved = { ...invA, status: "approved" };
  const invB = { id: `inv_stale_${staleOutcome}_B`, transfer_code: `BS_${staleOutcome}_B`, qr_url: "https://qr.test/B", amount_vnd: 40000, credits_grant: 400, status: "pending" };
  const invBApproved = { ...invB, status: "approved" };

  let overviewCallNum = 0;
  let releaseOverviewA = null;
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        overviewCallNum++;
        if (overviewCallNum === 1) {
          return jsonResp(200, okOverviewPayload({
            credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 45 },
            activeInvoice: invA,
          }));
        }
        if (overviewCallNum === 2) {
          // Held overview for A
          await new Promise(r => { releaseOverviewA = r; });
          if (staleOutcome === "A503") {
            return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "Hệ thống thanh toán tạm thời chưa sẵn sàng. Vui lòng thử lại sau." });
          }
          return jsonResp(200, okOverviewPayload({
            credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 145 },
            activeInvoice: null,
          }));
        }
        // Overview for B (approved, wallet 445, no open invoice)
        return jsonResp(200, okOverviewPayload({
          credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 445 },
          activeInvoice: null,
        }));
      }
      if (path === "/api/billing/invoices/create") {
        return jsonResp(200, { ok: true, invoice: invB });
      }
      if (path === `/api/billing/invoices/${invA.id}/status`) {
        return jsonResp(200, { ok: true, status: "approved", invoice: invAApproved });
      }
      if (path === `/api/billing/invoices/${invB.id}/status`) {
        return jsonResp(200, { ok: true, status: "approved", invoice: invBApproved });
      }
      return jsonResp(200, { ok: true, invoices: [] });
    },
  });
  await flush();
  assert.equal(sb.getEl("invTransferCodeDisplay").textContent, invA.transfer_code);
  assert.equal(sb.getEl("topupCreditRemain").textContent, "45");

  // 1. Trigger poll for A: status(A) approved, overview(A) held in flight
  const tickA = [...sb.activeIntervals.values()][0].fn;
  const pA = tickA();
  await flush();
  assert.equal(typeof releaseOverviewA, "function", `${staleOutcome}: overview(A) Promise must be held in flight`);

  // 2. User creates B while overview(A) is still held
  sb.getEl("selectPlanToPay").value = "pro_agency:4788000";
  sb.getEl("btnCreatePlanInvoice").listeners.click[0]();
  await flush();
  assert.equal(sb.getEl("invTransferCodeDisplay").textContent, invB.transfer_code);
  assert.equal(sb.activeIntervals.size, 1);

  // 3. B approves cleanly with wallet 445 and stops timer
  const tickB = [...sb.activeIntervals.values()][0].fn;
  await tickB();
  await flush();
  assert.equal(sb.getEl("invTransferCodeDisplay").textContent, invB.transfer_code);
  assert.equal(sb.getEl("topupCreditRemain").textContent, "445");
  assert.equal(sb.storeState.credits.topupRemaining, 445);
  assert.equal(sb.activeIntervals.size, 0);
  assert.ok(sb.getEl("invStatusPill").innerHTML.includes("fa-circle-check"));
  assert.equal(sb.getEl("billingBalanceError").hidden, true);
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);

  // 4. Release stale overview(A) -> MUST NOT overwrite 445, MUST NOT show '—' or error, MUST NOT add toast or touch timer
  releaseOverviewA();
  await pA;
  await flush();

  assert.equal(sb.getEl("invTransferCodeDisplay").textContent, invB.transfer_code, `${staleOutcome}: card must remain B`);
  assert.equal(sb.getEl("topupCreditRemain").textContent, "445", `${staleOutcome}: displayed balance must stay 445`);
  assert.equal(sb.storeState.credits.topupRemaining, 445, `${staleOutcome}: store balance must stay 445`);
  assert.equal(sb.activeIntervals.size, 0, `${staleOutcome}: timer count must stay 0`);
  assert.ok(sb.getEl("invStatusPill").innerHTML.includes("fa-circle-check"), `${staleOutcome}: approved pill must stay`);
  assert.equal(sb.getEl("billingBalanceError").hidden, true, `${staleOutcome}: error banner must remain hidden`);
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1, `${staleOutcome}: must not fire extra success toast`);
}
console.log("PASS [UI-9 & UI-10]: Stale held overview(A) returning 200 (145) or 503 after B approved (445) is discarded cleanly (UI & store keep 445, 0 timers, no error, 1 toast).");

// ---------------------------------------------------------------------------
// 11. 09 P1.2 (report503): report-paid(A) returns approved, its overview held -> poll approves A with 445 -> held overview resolves 503 -> keeps approved, 445, no warning, 0 timer, 1 toast
// ---------------------------------------------------------------------------
{
  const invA = { id: "inv_rp_race_1", transfer_code: "BS_RPR_1", qr_url: "https://qr.test/RPR1", amount_vnd: 10000, credits_grant: 100, status: "pending" };
  const invAApproved = { ...invA, status: "approved" };

  let overviewCallNum = 0;
  let releaseReportOverview = null;
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        overviewCallNum++;
        if (overviewCallNum === 1) {
          return jsonResp(200, okOverviewPayload({
            credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 45 },
            activeInvoice: invA,
          }));
        }
        if (overviewCallNum === 2) {
          // Held overview started by report-paid(A), resolves with 503 later
          await new Promise(r => { releaseReportOverview = r; });
          return jsonResp(503, { ok: false, code: "BILLING_UNAVAILABLE", error: "Hệ thống thanh toán tạm thời chưa sẵn sàng. Vui lòng thử lại sau." });
        }
        // Overview started by poll tick: succeeds with 445
        return jsonResp(200, okOverviewPayload({
          credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 445 },
          activeInvoice: null,
        }));
      }
      if (path === "/api/billing/invoices/inv_rp_race_1/report-paid") {
        return jsonResp(200, { ok: true, invoice: invAApproved });
      }
      if (path === "/api/billing/invoices/inv_rp_race_1/status") {
        return jsonResp(200, { ok: true, status: "approved", invoice: invAApproved });
      }
      return jsonResp(200, { ok: true, invoices: [] });
    },
  });
  await flush();
  assert.equal(sb.activeIntervals.size, 1);

  // 1. User clicks reportPaid -> POST returns approved, its overview is held
  const pReport = sb.getEl("btnReportPaid").listeners.click[0]();
  await flush();
  assert.equal(typeof releaseReportOverview, "function", "report-paid overview Promise must be held in flight");

  // 2. Meanwhile poll tick approves A with wallet 445 and stops timer
  const pollTick = [...sb.activeIntervals.values()][0].fn;
  await pollTick();
  await flush();
  assert.equal(sb.getEl("topupCreditRemain").textContent, "445");
  assert.equal(sb.activeIntervals.size, 0);
  assert.ok(sb.getEl("invStatusPill").innerHTML.includes("fa-circle-check"));
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);

  // 3. Release report-paid's held overview returning 503 -> must be completely ignored!
  releaseReportOverview();
  await pReport;
  await flush();

  assert.equal(sb.getEl("topupCreditRemain").textContent, "445", "Wallet must remain 445");
  assert.equal(sb.storeState.credits.topupRemaining, 445, "Store must remain 445");
  assert.equal(sb.activeIntervals.size, 0, "Must NOT restart polling timer");
  assert.ok(sb.getEl("invStatusPill").innerHTML.includes("fa-circle-check"), "Must remain approved");
  assert.ok(sb.getEl("invPollingStatus").innerHTML.includes("Ban quản trị duyệt"), "Must NOT overwrite with warning");
  assert.ok(!sb.getEl("invPollingStatus").innerHTML.includes("fa-triangle-exclamation"), "Must NOT show warning");
  assert.equal(sb.getEl("billingBalanceError").hidden, true, "Must NOT show balance error banner");
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1, "Success toast count must stay 1");

  console.log("PASS [UI-11]: report-paid(A) approved with held 503 overview resolving after poll verified 445 is discarded (keeps approved, 445, 0 timer, no warning, 1 toast).");
}

// ---------------------------------------------------------------------------
// 12. 09 P1.2 (lateReport): report-paid(A) POST held returning customer_reported after poll already approved A with 445 -> keeps approved, 445, 0 timer, no warning, 1 toast
// ---------------------------------------------------------------------------
{
  const invA = { id: "inv_rp_late_1", transfer_code: "BS_RPL_1", qr_url: "https://qr.test/RPL1", amount_vnd: 10000, credits_grant: 100, status: "pending" };
  const invAReported = { ...invA, status: "customer_reported" };
  const invAApproved = { ...invA, status: "approved" };

  let overviewCallNum = 0;
  let releaseLateReportPost = null;
  const sb = createSandbox({
    fetchImpl: async (path) => {
      if (path === "/api/billing/overview") {
        overviewCallNum++;
        return jsonResp(200, okOverviewPayload({
          credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: overviewCallNum === 1 ? 45 : 445 },
          activeInvoice: overviewCallNum === 1 ? invA : null,
        }));
      }
      if (path === "/api/billing/invoices/inv_rp_late_1/report-paid") {
        await new Promise(r => { releaseLateReportPost = r; });
        return jsonResp(200, { ok: true, invoice: invAReported });
      }
      if (path === "/api/billing/invoices/inv_rp_late_1/status") {
        return jsonResp(200, { ok: true, status: "approved", invoice: invAApproved });
      }
      return jsonResp(200, { ok: true, invoices: [] });
    },
  });
  await flush();
  assert.equal(sb.activeIntervals.size, 1);

  // 1. User clicks reportPaid -> POST is held
  const pLateReport = sb.getEl("btnReportPaid").listeners.click[0]();
  await flush();
  assert.equal(typeof releaseLateReportPost, "function", "report-paid POST Promise must be held in flight");

  // 2. Poll approves A with wallet 445 and stops timer
  const pollTick = [...sb.activeIntervals.values()][0].fn;
  await pollTick();
  await flush();
  assert.equal(sb.getEl("topupCreditRemain").textContent, "445");
  assert.equal(sb.activeIntervals.size, 0);
  assert.ok(sb.getEl("invStatusPill").innerHTML.includes("fa-circle-check"));
  assert.equal(sb.toasts.filter(t => t.type === "success").length, 1);

  // 3. Release late report-paid POST returning customer_reported -> must be completely ignored!
  releaseLateReportPost();
  await pLateReport;
  await flush();

  assert.equal(sb.getEl("topupCreditRemain").textContent, "445", "Wallet must remain 445");
  assert.equal(sb.storeState.credits.topupRemaining, 445, "Store must remain 445");
  assert.equal(sb.activeIntervals.size, 0, "Must NOT restart polling timer");
  assert.ok(sb.getEl("invStatusPill").innerHTML.includes("fa-circle-check"), "Must NOT revert pill from approved to customer_reported");
  assert.ok(sb.getEl("invPollingStatus").innerHTML.includes("Ban quản trị duyệt"), "Must keep approved status text");
  assert.equal(sb.getEl("billingBalanceError").hidden, true);
  assert.equal(sb.toasts.length, 1, "Must NOT fire extra reported or success toast");

  console.log("PASS [UI-12]: Late report-paid(A) returning customer_reported after A approved (445) is discarded (keeps approved, 445, 0 timer, 1 toast).");
}

console.log("ALL BILLING UI ERROR HANDLING TESTS PASSED!");
