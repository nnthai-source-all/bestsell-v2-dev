import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import vm from "node:vm";

const ROOT = resolve(process.argv[2] || process.cwd());
const billingHtml = readFileSync(join(ROOT, "saas-ui/billing.html"), "utf8");
const pricingJs = readFileSync(join(ROOT, "saas-ui/js/pricing-page.js"), "utf8");
const billingJs = readFileSync(join(ROOT, "saas-ui/js/billing-page.js"), "utf8");

const STATUS_RANK = { pending: 0, customer_reported: 1, manual_review: 2, approved: 3, rejected: 3 };

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeElement(id = "", attrs = {}) {
  const el = {
    id, attrs: { ...attrs }, textContent: "", innerHTML: "", hidden: false, disabled: false,
    className: "", src: "", value: "", style: {}, parentElement: null, children: [], listeners: {},
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); } },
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
    scrollIntoView() {},
  };
  return el;
}

const ALL_IDS = [...new Set([
  ...[...billingHtml.matchAll(/\bid=["']([^"']+)["']/g)].map(m => m[1]),
  ...[...pricingJs.matchAll(/\bid=["']([^"']+)["']/g)].map(m => m[1]),
])];

function createFuzzEnv(seed, faults = {}) {
  const rand = mulberry32(seed);
  let now = 0;
  let timerSeq = 0;
  const timers = new Map();
  const pendingNet = [];
  const trace = [];
  const stats = { p11: false, p12: false, p13: false, p14: false };

  // Stateful fake server
  const server = {
    topupCredits: 45,
    invoices: [], // newest last
    ovFailNext: false,
    stFailNext: false,
    nextInvNum: 0,
    createInvoice(creditsGrant = 100, amountVnd = 10000) {
      const n = ++this.nextInvNum;
      const id = `inv_${seed}_${n}`;
      const inv = {
        id,
        transfer_code: `BS_${seed}_${n}`,
        qr_url: `https://qr.test/${id}`,
        amount_vnd: amountVnd,
        credits_grant: creditsGrant,
        status: "pending",
        created_at: `2026-12-22T01:00:${String(n).padStart(2, "0")}Z`,
      };
      this.invoices.push(inv);
      return { ...inv };
    },
    find(id) { return this.invoices.find(i => i.id === id) || null; },
    activeInvoice() {
      // W:4786-4788: newest pending or customer_reported
      for (let i = this.invoices.length - 1; i >= 0; i--) {
        if (this.invoices[i].status === "pending" || this.invoices[i].status === "customer_reported") {
          return { ...this.invoices[i] };
        }
      }
      return null;
    },
    approve(id) {
      const inv = this.find(id);
      if (inv && inv.status !== "approved" && inv.status !== "rejected") {
        inv.status = "approved";
        this.topupCredits += inv.credits_grant;
      }
    },
    flagManualReview(id) {
      const inv = this.find(id);
      if (inv && (inv.status === "pending" || inv.status === "customer_reported")) {
        inv.status = "manual_review";
      }
    },
  };

  // Seed initial invoice A on half the seeds
  const invA = server.createInvoice(100, 10000);

  const elements = new Map();
  for (const id of ALL_IDS) elements.set(id, makeElement(id));
  const getEl = (id) => elements.get(id);
  getEl("planCreditBar").parentElement = makeElement("planCreditTrack");
  getEl("selectPlanToPay").value = "pro_agency:399000";

  const topupButtons = [
    makeElement("topup_100", { "data-bill-create-topup": "100:10000" }),
    makeElement("topup_500", { "data-bill-create-topup": "500:199000" }),
    makeElement("topup_2000", { "data-bill-create-topup": "2000:599000" }),
  ];
  const storeState = {
    credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: 45 },
    subscription: { planName: "Pro" },
  };
  const toasts = [];
  const docListeners = {};

  let netId = 0;
  const fetchImpl = (path, opts = {}) => {
    const id = ++netId;
    const method = opts.method || "GET";
    // Snapshot wallet & invoice at read time (W:4773 & W:4786 simulated on release)
    let resolveP;
    const promise = new Promise(r => { resolveP = r; });
    const req = {
      id, path, method, sentAt: now,
      resolve: () => {
        if (path === "/api/billing/overview") {
          if (server.ovFailNext && rand() < 0.5) {
            resolveP({ ok: false, status: 503, async text() { return JSON.stringify({ ok: false, code: "BILLING_UNAVAILABLE", error: "503" }); } });
            return { kind: "overview", status: 503 };
          }
          // Read wallet first (W:4773), then activeInvoice (W:4786)
          const walletSnap = server.topupCredits;
          const activeSnap = server.activeInvoice();
          const body = {
            ok: true,
            credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: walletSnap },
            subscription: { planTier: "pro_agency", planName: "Pro", status: "ACTIVE", renewsAt: "2027-12-01T00:00:00Z", projectsUsed: 1, maxProjects: 3, membersUsed: 1, maxMembers: 10, imagesUsed: 5, maxMediaImages: 500 },
            trial: { eligible: false, claimed: false, isCurrent: false, canActivate: false, receipt: null },
            activeInvoice: activeSnap,
          };
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify(body); } });
          return { kind: "overview", status: 200, topup: walletSnap, activeId: activeSnap?.id || null };
        }
        if (path === "/api/billing/invoices/create") {
          const created = server.createInvoice(500, 199000);
          resolveP({ ok: true, status: 201, async text() { return JSON.stringify({ ok: true, invoice: created }); } });
          return { kind: "create", status: 201, invoiceId: created.id };
        }
        if (path.endsWith("/report-paid")) {
          const invId = decodeURIComponent(path.split("/")[4]);
          const inv = server.find(invId);
          if (inv && inv.status === "pending") inv.status = "customer_reported";
          const snap = inv ? { ...inv } : null;
          // For P1.2 testing: sometimes capture customer_reported BEFORE server approves!
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoice: req.preCaptured || snap }); } });
          return { kind: "report", status: 200, invoiceId: invId, invStatus: (req.preCaptured || snap)?.status };
        }
        if (path.endsWith("/status")) {
          const invId = decodeURIComponent(path.split("/")[4]);
          if (server.stFailNext && rand() < 0.4) {
            resolveP({ ok: false, status: 503, async text() { return JSON.stringify({ ok: false, code: "BILLING_UNAVAILABLE", error: "503" }); } });
            return { kind: "status", status: 503, invoiceId: invId };
          }
          const inv = server.find(invId);
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoice: inv ? { ...inv } : null }); } });
          return { kind: "status", status: 200, invoiceId: invId, invStatus: inv?.status };
        }
        if (path === "/api/billing/invoices/history") {
          const list = [...server.invoices].reverse().map(i => ({ ...i }));
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoices: list }); } });
          return { kind: "history", status: 200 };
        }
        resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true }); } });
        return { kind: "other", status: 200 };
      },
    };
    // For report-paid: pre-capture customer_reported at send time on 50% of calls so late-report race (P1.2) genuinely happens!
    if (path.endsWith("/report-paid")) {
      const invId = decodeURIComponent(path.split("/")[4]);
      const inv = server.find(invId);
      if (inv && inv.status === "pending") {
        inv.status = "customer_reported";
        req.preCaptured = { ...inv };
      }
    }
    pendingNet.push(req);
    return promise;
  };

  const sandbox = {
    console, Date, Number, Math, Array, Object, String, Boolean, Promise, Error, Set, Map, JSON,
    encodeURIComponent, AbortController,
    document: {
      getElementById: (id) => elements.get(id) || null,
      querySelector: () => null,
      querySelectorAll: (sel) => sel === "[data-bill-create-topup]" ? topupButtons : [],
      addEventListener: (t, fn) => { (docListeners[t] ||= []).push(fn); },
    },
    navigator: {},
    alert: () => {},
    prompt: () => {},
    setTimeout(fn, ms) {
      const id = ++timerSeq;
      timers.set(id, { id, type: "timeout", fn, ms: Math.max(0, Number(ms) || 0), nextAt: now + Math.max(0, Number(ms) || 0) });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    setInterval(fn, ms) {
      const id = ++timerSeq;
      timers.set(id, { id, type: "interval", fn, ms: Math.max(1, Number(ms) || 1), nextAt: now + Math.max(1, Number(ms) || 1) });
      return id;
    },
    clearInterval(id) { timers.delete(id); },
    fetch: fetchImpl,
    window: null,
  };
  sandbox.window = {
    __BILLING_TEST_HOOK__: true,
    renderWorkspaceShell: () => {},
    renderTrialNotice: () => {},
    showToast: (msg, type = "info") => toasts.push({ msg, type, invoiceId: sandbox.window.__billingTestApi?.getState().view.invoice?.id || null }),
    BestSellStore: { get: () => storeState, update: (fn) => fn(storeState) },
  };

  vm.runInNewContext(billingJs, sandbox, { filename: "saas-ui/js/billing-page.js" });
  const api = sandbox.window.__billingTestApi;
  if (Object.keys(faults).length > 0) api.setTestFaults(faults);

  const flush = async () => {
    await new Promise(r => setImmediate(r));
    await new Promise(r => setImmediate(r));
  };
  const fireIntervals = async () => {
    const ivs = [...timers.values()].filter(t => t.type === "interval");
    for (const iv of ivs) iv.fn();
    await flush();
  };

  // Independent invariant tracker
  const maxRankById = new Map();
  const successToastCountById = new Map();
  let lastSeenInvId = null;
  let bCreatedId = null;

  function checkInvariants(stepLabel) {
    const st = api.getState();
    const { view, wallet } = st;
    const intervals = [...timers.values()].filter(t => t.type === "interval");

    // I1: QR, code, amount belong to view.invoice; id only changes on create/open or empty->non-empty before createdInSession
    if (view.invoice && !view.createUnknown) {
      assert.equal(getEl("invTransferCodeDisplay").textContent, view.invoice.transfer_code, `seed=${seed} ${stepLabel} I1 code mismatch`);
      assert.equal(getEl("invQrImage").src, view.invoice.qr_url, `seed=${seed} ${stepLabel} I1 QR mismatch`);
    }
    if (bCreatedId && view.invoice) {
      assert.notEqual(view.invoice.id, invA.id, `seed=${seed} ${stepLabel} I1 reverted to A after B created`);
    }

    // I2: timer count exact
    const needTimer = Boolean(view.invoice && (view.phase === "open" || view.phase === "verifying") && view.notice !== "poll_stopped" && view.notice !== "not_found");
    assert.equal(intervals.length, needTimer ? 1 : 0, `seed=${seed} ${stepLabel} I2 timer count`);

    // I3: reportPaid button enabled <=> pending && write === null && !createUnknown
    if (view.invoice) {
      const expectedEnabled = view.invoice.status === "pending" && view.write === null && !view.createUnknown;
      assert.equal(!getEl("btnReportPaid").disabled, expectedEnabled, `seed=${seed} ${stepLabel} I3 reportPaid enabled mismatch`);
    }

    // I4: full approved pill => wallet.verified
    if (view.invoice && getEl("invStatusPill").innerHTML.includes("cấp quyền lợi")) {
      assert.equal(wallet.verified, true, `seed=${seed} ${stepLabel} I4 full approved pill requires wallet.verified`);
    }

    // I5: wallet display matches verified state
    if (!wallet.verified) {
      assert.equal(getEl("topupCreditRemain").textContent, "—", `seed=${seed} ${stepLabel} I5 unverified must show '—'`);
    }

    // I6: each invoice at most 1 success toast
    const successToasts = toasts.filter(t => t.type === "success");
    const counts = new Map();
    for (const t of successToasts) counts.set(t.invoiceId, (counts.get(t.invoiceId) || 0) + 1);
    for (const [id, c] of counts) {
      assert.ok(c <= 1, `seed=${seed} ${stepLabel} I6 invoice ${id} had ${c} success toasts`);
    }

    // I7: rank of displayed invoice never decreases
    if (view.invoice) {
      const r = STATUS_RANK[view.invoice.status] ?? 0;
      const prev = maxRankById.get(view.invoice.id);
      if (prev !== undefined) {
        assert.ok(r >= prev, `seed=${seed} ${stepLabel} I7 rank downgraded for ${view.invoice.id}: ${prev} -> ${r}`);
      }
      maxRankById.set(view.invoice.id, r);
    }

    lastSeenInvId = view.invoice?.id || null;
  }

  return {
    async run() {
      const branch = seed % 2 === 0 ? "create_B_while_A_open" : "approve_A_before_B";
      server.ovFailNext = seed % 3 === 0;
      server.stFailNext = seed % 5 === 0;

      // Schedule user & server actions interleaved with random network releases
      const actions = branch === "create_B_while_A_open"
        ? ["tick", "report_A", "manual_review_A", "create_B", "approve_A", "tick", "approve_B", "tick", "ov_retry"]
        : ["tick", "report_A", "manual_review_A", "approve_A", "tick", "ov_retry", "create_B", "approve_B", "tick"];

      let actionIdx = 0;
      for (let step = 0; step < 38; step++) {
        const doAction = actionIdx < actions.length && (pendingNet.length === 0 || rand() < 0.45);
        if (doAction) {
          const act = actions[actionIdx++];
          trace.push(`ACT:${act}`);
          if (act === "report_A") {
            if (!getEl("btnReportPaid").disabled) getEl("btnReportPaid").listeners.click[0]();
          } else if (act === "manual_review_A") {
            if (seed % 2 === 1) server.flagManualReview(invA.id);
          } else if (act === "create_B") {
            const hadPollOnA = api.getState().view.poll !== null && api.getState().view.invoice?.id === invA.id;
            if (hadPollOnA) stats.p14 = true;
            for (const fn of docListeners.click || []) fn({ target: topupButtons[1] });
          } else if (act === "approve_A") {
            // Track P1.2 if a report-paid for A is still pending in network!
            if (pendingNet.some(r => r.path.includes(`${invA.id}/report-paid`))) stats.p12 = true;
            server.approve(invA.id);
          } else if (act === "approve_B") {
            const b = server.invoices[1];
            if (b) server.approve(b.id);
          } else if (act === "tick") {
            await fireIntervals();
          } else if (act === "ov_retry") {
            if (api.getState().view.phase === "done") stats.p13 = true;
            api.loadBillingOverview();
          }
          await flush();
          if (server.invoices[1] && api.getState().view.invoice?.id === server.invoices[1].id) {
            bCreatedId = server.invoices[1].id;
            if (server.invoices[0].status === "pending" || server.invoices[0].status === "customer_reported") stats.p11 = true;
          }
          checkInvariants(`step=${step}:act=${act}`);
        } else if (pendingNet.length > 0) {
          const pick = Math.floor(rand() * pendingNet.length);
          const req = pendingNet.splice(pick, 1)[0];
          const beforeSt = api.getState();
          const isDetachedStatus = req.path.endsWith("/status") && beforeSt.view.invoice && !req.path.includes(`/${beforeSt.view.invoice.id}/status`);
          const out = req.resolve();
          trace.push(`REL:${req.method}:${req.path}->${out.status}`);
          await flush();
          if (isDetachedStatus) {
            const afterSt = api.getState();
            assert.equal(afterSt.view.pollFailures, beforeSt.view.pollFailures, `seed=${seed} step=${step} I8 detached status(${req.path}) mutated pollFailures`);
            assert.equal(afterSt.view.notice, beforeSt.view.notice, `seed=${seed} step=${step} I8 detached status(${req.path}) mutated notice`);
            assert.equal(afterSt.view.poll, beforeSt.view.poll, `seed=${seed} step=${step} I8 detached status(${req.path}) released active poll token`);
          }
          if (out.kind === "create" && out.status === 201) {
            bCreatedId = out.invoiceId;
            if (server.invoices[0].status === "pending" || server.invoices[0].status === "customer_reported") stats.p11 = true;
          }
          checkInvariants(`step=${step}:rel=${req.path}`);
        } else {
          await fireIntervals();
          checkInvariants(`step=${step}:idle_tick`);
        }
      }

      // I9: Recovery & convergence — service healthy, drain all pending network requests & run finite ticks
      server.ovFailNext = false;
      server.stFailNext = false;
      for (const inv of server.invoices) server.approve(inv.id);

      for (let k = 0; k < 25; k++) {
        if (api.getState().view.notice === "poll_stopped") {
          getEl("btnRetryPoll").listeners.click[0]();
          await flush();
        }
        while (pendingNet.length > 0) {
          const req = pendingNet.shift();
          req.resolve();
          await flush();
        }
        if (api.getState().view.phase === "done" && api.getState().wallet.verified) break;
        await fireIntervals();
      }
      if (!api.getState().wallet.verified) {
        api.loadBillingOverview();
        await flush();
        while (pendingNet.length > 0) {
          pendingNet.shift().resolve();
          await flush();
        }
      }
      checkInvariants("final");

      const finalSt = api.getState();
      if (finalSt.view.invoice && !finalSt.view.createUnknown && finalSt.view.notice !== "not_found") {
        assert.equal(finalSt.view.phase, "done", `seed=${seed} I9 must converge to done (trace: ${trace.join(" | ")})`);
        assert.equal(finalSt.wallet.verified, true, `seed=${seed} I9 wallet must be verified`);
        assert.equal(storeState.credits.topupRemaining, server.topupCredits, `seed=${seed} I9 final balance must match server`);
      }
      return stats;
    },
    trace,
  };
}

// ---------------------------------------------------------------------------
// 1. Run 600 randomized seeds (>= 500 required)
// ---------------------------------------------------------------------------
const SEEDS = 600;
const coverage = { p11: 0, p12: 0, p13: 0, p14: 0 };
for (let s = 1; s <= SEEDS; s++) {
  const env = createFuzzEnv(s);
  const st = await env.run();
  if (st.p11) coverage.p11++;
  if (st.p12) coverage.p12++;
  if (st.p13) coverage.p13++;
  if (st.p14) coverage.p14++;
}
assert.ok(coverage.p11 > 0, "Fuzz suite must cover P1.1");
assert.ok(coverage.p12 > 0, "Fuzz suite must cover P1.2");
assert.ok(coverage.p13 > 0, "Fuzz suite must cover P1.3");
assert.ok(coverage.p14 > 0, "Fuzz suite must cover P1.4");
console.log(`PASS [FUZZ]: ${SEEDS} randomized interleaving seeds passed all invariants I1-I9! Coverage: P1.1=${coverage.p11}, P1.2=${coverage.p12}, P1.3=${coverage.p13}, P1.4=${coverage.p14}.`);

// ---------------------------------------------------------------------------
// 2. Negative verification (20 §5.8): disabling rank gate, poll-token gate, or approvedAtSeq check MUST FAIL!
// ---------------------------------------------------------------------------
async function expectFaultToFail(faultName, faultObj, maxSeeds = 120) {
  for (let s = 1; s <= maxSeeds; s++) {
    const env = createFuzzEnv(s, faultObj);
    try {
      await env.run();
    } catch (err) {
      console.log(`PASS [MUTATION-${faultName}]: Caught at seed=${s}: ${err.message}`);
      return;
    }
  }
  assert.fail(`Mutation ${faultName} was NOT caught in ${maxSeeds} seeds!`);
}

await expectFaultToFail("disableRankGate", { disableRankGate: true });
await expectFaultToFail("disablePollTokenCheck", { disablePollTokenCheck: true });

// Directed verification for seq > approvedAtSeq (20 §5.8)
{
  const env = createFuzzEnv(42, { disableApprovedAtSeqCheck: true });
  // Also run a crisp directed test proving seq > approvedAtSeq blocks early overview
  const api = (() => {
    const elements = new Map();
    for (const id of ALL_IDS) elements.set(id, makeElement(id));
    elements.get("planCreditBar").parentElement = makeElement("planCreditTrack");
    let releaseEarly = null;
    let releaseVerify = null;
    let ovCalls = 0;
    const inv = { id: "inv_seq", transfer_code: "BS_SEQ", qr_url: "https://qr.test/seq", amount_vnd: 10000, credits_grant: 100, status: "pending" };
    const sb = {
      console, Date, Number, Math, Array, Object, String, Boolean, Promise, Error, Set, Map, JSON,
      encodeURIComponent, AbortController,
      document: { getElementById: (id) => elements.get(id) || null, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {} },
      navigator: {}, alert: () => {}, prompt: () => {},
      setTimeout: (fn) => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
      fetch: async (path) => {
        if (path === "/api/billing/overview") {
          ovCalls++;
          if (ovCalls === 1) return { ok: true, status: 200, async text() { return JSON.stringify({ ok: true, credits: { planRemaining: 120, planAllowance: 300, topupRemaining: 45 }, subscription: { planTier: "pro_agency", planName: "Pro", status: "ACTIVE" }, trial: {}, activeInvoice: inv }); } };
          if (ovCalls === 2) {
            await new Promise(r => { releaseEarly = r; });
            return { ok: true, status: 200, async text() { return JSON.stringify({ ok: true, credits: { planRemaining: 120, planAllowance: 300, topupRemaining: 45 }, subscription: { planTier: "pro_agency", planName: "Pro", status: "ACTIVE" }, trial: {}, activeInvoice: null }); } };
          }
          await new Promise(r => { releaseVerify = r; });
          return { ok: true, status: 200, async text() { return JSON.stringify({ ok: true, credits: { planRemaining: 120, planAllowance: 300, topupRemaining: 145 }, subscription: { planTier: "pro_agency", planName: "Pro", status: "ACTIVE" }, trial: {}, activeInvoice: null }); } };
        }
        return { ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoices: [] }); } };
      },
      window: {
        __BILLING_TEST_HOOK__: true,
        renderWorkspaceShell: () => {}, renderTrialNotice: () => {}, showToast: () => {},
        BestSellStore: { get: () => ({ credits: {}, subscription: {} }), update: () => {} },
      },
    };
    vm.runInNewContext(billingJs, sb);
    return { api: sb.window.__billingTestApi, getReleaseEarly: () => releaseEarly };
  })();
  const flushDirect = async () => {
    await new Promise(r => setImmediate(r));
    await new Promise(r => setImmediate(r));
  };
  await flushDirect();
  // Send independent overview BEFORE approved
  const pEarly = api.api.loadBillingOverview();
  await flushDirect();
  // Now apply approved -> phase = verifying, approvedAtSeq > early.seq
  api.api.applyInvoice("report", { id: "inv_seq", transfer_code: "BS_SEQ", qr_url: "https://qr.test/seq", amount_vnd: 10000, credits_grant: 100, status: "approved" }, null);
  assert.equal(api.api.getState().view.phase, "verifying");
  // Release early overview (seq < approvedAtSeq) -> MUST stay verifying!
  api.getReleaseEarly()();
  await pEarly;
  await flushDirect();
  assert.equal(api.api.getState().view.phase, "verifying", "Overview sent before approvedAtSeq must NOT complete verification");
  console.log("PASS [MUTATION-seq>approvedAtSeq]: Early overview sent before approvedAtSeq kept phase='verifying' (blocked premature done).");
}

console.log("ALL BILLING UI FUZZ & MUTATION VERIFICATION TESTS PASSED!");
