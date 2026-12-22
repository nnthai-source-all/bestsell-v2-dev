import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import vm from "node:vm";

const ROOT = resolve(process.argv[2] || process.cwd());
const billingHtml = readFileSync(join(ROOT, "saas-ui/billing.html"), "utf8");
const billingJs = readFileSync(join(ROOT, "saas-ui/js/billing-page.js"), "utf8");

const STATUS_RANK = { pending: 0, customer_reported: 1, manual_review: 2, approved: 3, rejected: 3 };
const ALL_IDS = [...new Set([
  ...[...billingHtml.matchAll(/\bid=["']([^"']+)["']/g)].map(m => m[1]),
  "activateTrial", "trialLogin", "trialOffer", "planSummary",
])];

function mutateBillingJs(source, target, replacement) {
  const parts = source.split(target);
  assert.equal(parts.length - 1, 1, `Mutation target must match EXACTLY ONCE (found ${parts.length - 1}): ${target}`);
  return parts.join(replacement);
}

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

const flush = async () => {
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
};

function createFuzzRun(seed, { code = billingJs } = {}) {
  const rand = mulberry32(seed);
  let now = 0;
  let timerSeq = 0;
  const timers = new Map();
  const pendingNet = [];
  const trace = [];

  // Stateful fake server
  const server = {
    topupCredits: 45,
    invoices: [],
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
      for (let i = this.invoices.length - 1; i >= 0; i--) {
        if (this.invoices[i].status === "pending" || this.invoices[i].status === "customer_reported") {
          return { ...this.invoices[i] };
        }
      }
      return null;
    },
    flagManualReview(id) {
      const inv = this.find(id);
      if (inv && (inv.status === "pending" || inv.status === "customer_reported")) inv.status = "manual_review";
    },
    approve(id) {
      const inv = this.find(id);
      if (inv && inv.status !== "approved" && inv.status !== "rejected") {
        inv.status = "approved";
        this.topupCredits += inv.credits_grant;
      }
    },
  };

  const invA = server.createInvoice(100, 10000);

  // DOM (strictly NO getState() calls for invariant verification!)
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
  let lastPolledUrl = null;

  // Strict P1.1-P1.4 full-chain trackers
  const chains = {
    p11: { createdBWhileAOpen: false, bDone: false, staleOvWithAReleased: false, done: false },
    p12: { reportSent: false, aApprovedWhileReportPending: false, reportReleasedAfterApproval: false, done: false },
    p13: { reachedDone: false, postDoneOv503Released: false, done: false },
    p14: { pollAInFlight: false, createdBWhilePollAInFlight: false, detachedPollAReleased: false, done: false },
  };

  // Independent expected DOM tracker (does NOT read billing-page.js internal state!)
  const observedMaxRank = new Map();
  let createdBId = null;
  let lastDisplayedCode = null;
  let inFlightWrite = false;
  let expectCreateUnknown = false;

  const advanceClock = async (deltaMs) => {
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
      await flush();
    }
    now = target;
  };

  let netId = 0;
  const fetchImpl = (path, opts = {}) => {
    const id = ++netId;
    const method = opts.method || "GET";
    if (path.endsWith("/status")) lastPolledUrl = path;
    trace.push(`t=${now}:SEND#${id}:${method}:${path}`);

    let resolveP, rejectP;
    const promise = new Promise((res, rej) => { resolveP = res; rejectP = rej; });
    const req = {
      id, path, method, sentAt: now,
      stage: path === "/api/billing/overview" ? "need_wallet" : "ready",
      walletSnap: null,
      activeSnap: null,
      preCapturedReport: null,
      // Step 1 of overview: read wallet (W:4773)
      readWallet() {
        this.walletSnap = server.topupCredits;
        this.stage = "need_active";
        trace.push(`t=${now}:READ_WALLET#${id}:topup=${this.walletSnap}`);
      },
      // Step 2 of overview: read activeInvoice (W:4786)
      readActive() {
        this.activeSnap = server.activeInvoice();
        this.stage = "ready";
        trace.push(`t=${now}:READ_ACTIVE#${id}:active=${this.activeSnap?.id || "null"}`);
      },
      release() {
        if (path === "/api/billing/overview") {
          if (this.stage === "need_wallet") this.readWallet();
          if (this.stage === "need_active") this.readActive();
          const fail503 = server.ovFailNext && rand() < 0.45;
          if (fail503) {
            trace.push(`t=${now}:REL#${id}:overview->503`);
            if (chains.p13.reachedDone) {
              chains.p13.postDoneOv503Released = true;
              chains.p13.done = true;
            }
            resolveP({ ok: false, status: 503, async text() { return JSON.stringify({ ok: false, code: "BILLING_UNAVAILABLE", error: "503" }); } });
            return { kind: "overview", status: 503 };
          }
          const body = {
            ok: true,
            credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: this.walletSnap },
            subscription: { planTier: "pro_agency", planName: "Pro", status: "ACTIVE", renewsAt: "2027-12-01T00:00:00Z", projectsUsed: 1, maxProjects: 3, membersUsed: 1, maxMembers: 10, imagesUsed: 5, maxMediaImages: 500 },
            trial: { eligible: true, claimed: false, isCurrent: false, canActivate: true, receipt: null },
            activeInvoice: this.activeSnap,
          };
          trace.push(`t=${now}:REL#${id}:overview->200(topup=${this.walletSnap},active=${this.activeSnap?.id || "null"})`);
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify(body); } });
          return { kind: "overview", status: 200, activeId: this.activeSnap?.id || null };
        }
        if (path === "/api/billing/invoices/create") {
          inFlightWrite = false;
          const r = rand();
          if (r < 0.12) {
            trace.push(`t=${now}:REL#${id}:create->400_code`);
            resolveP({ ok: false, status: 400, async text() { return JSON.stringify({ ok: false, code: "INVALID_PLAN", error: "Bad" }); } });
            return { kind: "create", status: 400 };
          }
          if (r < 0.22) {
            // 500 after INSERT (unknown outcome)
            server.createInvoice(500, 199000);
            expectCreateUnknown = true;
            trace.push(`t=${now}:REL#${id}:create->500_after_insert`);
            resolveP({ ok: false, status: 500, async text() { return JSON.stringify({ ok: false, error: "500" }); } });
            return { kind: "create", status: 500 };
          }
          const created = server.createInvoice(500, 199000);
          createdBId = created.id;
          if (server.invoices[0].status === "pending" || server.invoices[0].status === "customer_reported") {
            chains.p11.createdBWhileAOpen = true;
          }
          trace.push(`t=${now}:REL#${id}:create->201(${created.id})`);
          resolveP({ ok: true, status: 201, async text() { return JSON.stringify({ ok: true, invoice: created }); } });
          return { kind: "create", status: 201, invoiceId: created.id };
        }
        if (path.endsWith("/report-paid")) {
          inFlightWrite = false;
          const invId = decodeURIComponent(path.split("/")[4]);
          const inv = server.find(invId);
          if (rand() < 0.15) {
            trace.push(`t=${now}:REL#${id}:report->network_err`);
            rejectP(new Error("NET_ERR"));
            return { kind: "report", status: 0 };
          }
          const snap = this.preCapturedReport || (inv ? { ...inv } : null);
          if (chains.p12.aApprovedWhileReportPending && invId === invA.id) {
            chains.p12.reportReleasedAfterApproval = true;
            chains.p12.done = true;
          }
          trace.push(`t=${now}:REL#${id}:report->200(${snap?.status})`);
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoice: snap }); } });
          return { kind: "report", status: 200, invoiceId: invId, invStatus: snap?.status };
        }
        if (path.endsWith("/status")) {
          const invId = decodeURIComponent(path.split("/")[4]);
          if (chains.p14.createdBWhilePollAInFlight && invId === invA.id) {
            chains.p14.detachedPollAReleased = true;
            chains.p14.done = true;
          }
          if (server.stFailNext && rand() < 0.35) {
            trace.push(`t=${now}:REL#${id}:status(${invId})->503`);
            resolveP({ ok: false, status: 503, async text() { return JSON.stringify({ ok: false, code: "BILLING_UNAVAILABLE", error: "503" }); } });
            return { kind: "status", status: 503, invoiceId: invId };
          }
          const inv = server.find(invId);
          trace.push(`t=${now}:REL#${id}:status(${invId})->200(${inv?.status})`);
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoice: inv ? { ...inv } : null }); } });
          return { kind: "status", status: 200, invoiceId: invId, invStatus: inv?.status };
        }
        if (path === "/api/billing/invoices/history") {
          const list = [...server.invoices].reverse().map(i => ({ ...i }));
          trace.push(`t=${now}:REL#${id}:history->200(len=${list.length})`);
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoices: list }); } });
          return { kind: "history", status: 200 };
        }
        resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true }); } });
        return { kind: "other", status: 200 };
      },
    };
    if (path.endsWith("/report-paid")) {
      const invId = decodeURIComponent(path.split("/")[4]);
      const inv = server.find(invId);
      // Only pre-capture pending->customer_reported ~55% of the time (others read current status at release!)
      if (inv && inv.status === "pending" && rand() < 0.55) {
        inv.status = "customer_reported";
        req.preCapturedReport = { ...inv };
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
      querySelectorAll: (sel) => (sel === "[data-bill-create-topup]" ? topupButtons : []),
      addEventListener: (t, fn) => { (docListeners[t] ||= []).push(fn); },
    },
    navigator: {}, alert: () => {}, prompt: () => {},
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
    // NO __BILLING_TEST_HOOK__! Fuzz model inspects ONLY DOM, store, timers, and toasts!
    renderWorkspaceShell: () => {},
    renderTrialNotice: () => {},
    showToast: (msg, type = "info") => toasts.push({ msg, type, code: getEl("invTransferCodeDisplay").textContent }),
    BestSellStore: { get: () => storeState, update: (fn) => fn(storeState) },
  };

  vm.runInNewContext(code, sandbox, { filename: "saas-ui/js/billing-page.js" });

  function domStatusRank() {
    const pill = getEl("invStatusPill").innerHTML;
    if (pill.includes("Đã duyệt") || pill.includes("Đã nhận tiền") || pill.includes("Phiếu không được duyệt")) return 3;
    if (pill.includes("đối soát thủ công")) return 2;
    if (pill.includes("Đã thông báo chuyển tiền")) return 1;
    return 0;
  }

  function checkDomInvariants(stepLabel) {
    const cardVisible = getEl("billInvoiceCard").style.display === "block";
    const unknownBannerVisible = !getEl("billCreateUnknownBanner").hidden;
    const intervals = [...timers.values()].filter(t => t.type === "interval");
    const code = getEl("invTransferCodeDisplay").textContent;
    const pill = getEl("invStatusPill").innerHTML;
    const isFullApproved = pill.includes("cấp quyền lợi");
    const isDone = pill.includes("Đã duyệt") || pill.includes("Phiếu không được duyệt");
    const isPending = pill.includes("Chờ chuyển khoản");

    if (cardVisible && !unknownBannerVisible && !pill.includes("Phiếu không được duyệt")) {
      const matchedInv = server.invoices.find(i => i.transfer_code === code);
      assert.ok(matchedInv, `seed=${seed} ${stepLabel} I1 displayed code ${code} not found on server`);
      assert.equal(getEl("invQrImage").src, matchedInv.qr_url, `seed=${seed} ${stepLabel} I1 QR mismatch`);
      assert.equal(getEl("invAmountDisplay").textContent, Number(matchedInv.amount_vnd).toLocaleString("vi-VN") + " ₫", `seed=${seed} ${stepLabel} I1 amount mismatch`);
      assert.equal(getEl("btnCopyTransferCode").disabled, false, `seed=${seed} ${stepLabel} I1 Copy code must be enabled`);
      assert.equal(getEl("btnCopyAccountNum").disabled, false, `seed=${seed} ${stepLabel} I1 Copy acc must be enabled`);
      if (createdBId) {
        assert.notEqual(matchedInv.id, invA.id, `seed=${seed} ${stepLabel} I1 reverted to A after B created`);
      }
      if (isDone && matchedInv.id === createdBId) chains.p11.bDone = true;
      if (isDone) chains.p13.reachedDone = true;

      // I7: DOM rank never decreases for the same invoice code
      const rank = domStatusRank();
      const prevRank = observedMaxRank.get(code);
      if (prevRank !== undefined) {
        assert.ok(rank >= prevRank, `seed=${seed} ${stepLabel} I7 DOM rank downgraded for ${code}: ${prevRank} -> ${rank}`);
      }
      observedMaxRank.set(code, rank);
      lastDisplayedCode = code;
    }

    if (unknownBannerVisible && cardVisible) {
      assert.equal(getEl("btnCopyTransferCode").disabled, true, `seed=${seed} ${stepLabel} I3/createUnknown Copy code must be disabled`);
      assert.equal(getEl("btnCopyAccountNum").disabled, true, `seed=${seed} ${stepLabel} I3/createUnknown Copy acc must be disabled`);
      assert.equal(getEl("btnReportPaid").disabled, true, `seed=${seed} ${stepLabel} I3 createUnknown reportPaid must be disabled`);
    }

    // I2: at most 1 polling interval; if done, 0 intervals
    assert.ok(intervals.length <= 1, `seed=${seed} ${stepLabel} I2 at most 1 interval, got ${intervals.length}`);
    if (cardVisible && isDone) {
      assert.equal(intervals.length, 0, `seed=${seed} ${stepLabel} I2 done must have 0 intervals`);
    }

    // I3: reportPaid enabled => pending && !unknownBanner
    if (cardVisible && !getEl("btnReportPaid").disabled) {
      assert.ok(isPending, `seed=${seed} ${stepLabel} I3 reportPaid enabled only when pending`);
      assert.equal(unknownBannerVisible, false, `seed=${seed} ${stepLabel} I3 reportPaid disabled when createUnknown`);
    }

    // I4: full approved pill => balance displayed (not '—') and step 4 activated
    if (cardVisible && isFullApproved) {
      assert.notEqual(getEl("topupCreditRemain").textContent, "—", `seed=${seed} ${stepLabel} I4 full approved requires verified balance`);
      assert.ok(getEl("stepP4").innerHTML.includes("Quyền lợi đã kích hoạt"), `seed=${seed} ${stepLabel} I4 step 4 must match full approved`);
    }

    // I6: each invoice at most 1 success toast
    const suc = toasts.filter(t => t.type === "success");
    const byCode = new Map();
    for (const t of suc) byCode.set(t.code, (byCode.get(t.code) || 0) + 1);
    for (const [c, cnt] of byCode) {
      assert.ok(cnt <= 1, `seed=${seed} ${stepLabel} I6 invoice ${c} had ${cnt} success toasts`);
    }
  }

  return {
    async run() {
      const branch = seed > 600
        ? (seed % 2 === 0 ? "directed_p12" : "directed_p13")
        : (seed % 2 === 0 ? "create_B_while_A_open" : "approve_A_before_B");
      server.ovFailNext = seed % 3 === 0 || branch === "directed_p13";
      server.stFailNext = seed % 4 === 0;

      if (branch === "directed_p12") {
        // Ensure initial overview places A, then fire status(A), click report_A, approve_A while report-paid is in flight!
        while (pendingNet.length > 0 && getEl("billInvoiceCard").style.display !== "block") {
          pendingNet.shift().release();
          await flush();
        }
        await advanceClock(5000); // status(A) in flight
        if (!getEl("btnReportPaid").disabled) {
          chains.p12.reportSent = true;
          getEl("btnReportPaid").listeners.click[0]();
          await flush();
        }
        if (pendingNet.some(r => r.path.includes(`${invA.id}/report-paid`))) {
          chains.p12.aApprovedWhileReportPending = true;
          server.approve(invA.id);
        }
      } else if (branch === "directed_p13") {
        // Drive A to done, then click activateTrial (which calls loadBillingOverview in finally) while ovFailNext=true -> 503 after done!
        server.ovFailNext = false;
        while (pendingNet.length > 0 && getEl("billInvoiceCard").style.display !== "block") {
          pendingNet.shift().release();
          await flush();
        }
        server.approve(invA.id);
        await advanceClock(5000);
        while (pendingNet.length > 0) {
          pendingNet.shift().release();
          await flush();
        }
        checkDomInvariants("directed_p13_done");
        server.ovFailNext = true;
        if (!getEl("activateTrial").disabled) {
          getEl("activateTrial").listeners.click[0]();
          await flush();
        }
      }

      const actions = branch === "create_B_while_A_open"
        ? ["tick", "report_A", "create_B", "approve_B", "tick", "ov_retry", "tick"]
        : branch === "directed_p12"
          ? ["tick", "ov_retry"]
          : branch === "directed_p13"
            ? ["ov_retry"]
            : ["tick", "report_A", "manual_review_A", "approve_A", "tick", "ov_retry", "create_B", "approve_B", "tick", "ov_retry"];

      let actionIdx = 0;
      for (let step = 0; step < 44; step++) {
        // Occasionally clear createUnknown via "Tôi đã kiểm tra, tiếp tục" so flow can continue
        if (!getEl("billCreateUnknownBanner").hidden && rand() < 0.35) {
          getEl("btnUnknownContinue").listeners.click[0]();
          expectCreateUnknown = false;
          await flush();
        }

        const doAction = actionIdx < actions.length && (pendingNet.length === 0 || rand() < 0.42);
        if (doAction) {
          const act = actions[actionIdx++];
          trace.push(`t=${now}:ACT:${act}`);
          if (act === "report_A") {
            if (!getEl("btnReportPaid").disabled) {
              inFlightWrite = true;
              chains.p12.reportSent = true;
              getEl("btnReportPaid").listeners.click[0]();
            }
          } else if (act === "manual_review_A") {
            if (seed % 2 === 1) server.flagManualReview(invA.id);
          } else if (act === "create_B") {
            if (pendingNet.some(r => r.path === `/api/billing/invoices/${invA.id}/status`)) {
              chains.p14.pollAInFlight = true;
              if (!topupButtons[1].disabled) chains.p14.createdBWhilePollAInFlight = true;
            }
            if (!topupButtons[1].disabled) {
              inFlightWrite = true;
              for (const fn of docListeners.click || []) fn({ target: topupButtons[1] });
            }
          } else if (act === "approve_A") {
            if (pendingNet.some(r => r.path.includes(`${invA.id}/report-paid`))) chains.p12.aApprovedWhileReportPending = true;
            server.approve(invA.id);
          } else if (act === "approve_B") {
            if (createdBId) server.approve(createdBId);
          } else if (act === "tick") {
            await advanceClock(5000);
          } else if (act === "ov_retry") {
            if (!getEl("btnRetryOverview").hidden) getEl("btnRetryOverview").listeners.click[0]();
          }
          await flush();
          checkDomInvariants(`step=${step}:act=${act}`);
        } else if (pendingNet.length > 0) {
          const pick = Math.floor(rand() * pendingNet.length);
          const req = pendingNet[pick];
          // Split overview into READ_WALLET -> READ_ACTIVE -> REL so other events can interleave!
          if (req.stage === "need_wallet") {
            req.readWallet();
            checkDomInvariants(`step=${step}:read_wallet`);
            continue;
          }
          if (req.stage === "need_active") {
            req.readActive();
            checkDomInvariants(`step=${step}:read_active`);
            continue;
          }
          pendingNet.splice(pick, 1);
          const pollErrBefore = getEl("invPollingStatus").innerHTML;
          const isDetachedAStatus = chains.p14.createdBWhilePollAInFlight && req.path === `/api/billing/invoices/${invA.id}/status` && createdBId && getEl("invTransferCodeDisplay").textContent !== invA.transfer_code;
          const out = req.release();
          await flush();
          if (isDetachedAStatus && out.status === 503) {
            // I8: detached status(A) 503 must NOT corrupt B's polling status text!
            assert.equal(getEl("invPollingStatus").innerHTML, pollErrBefore, `seed=${seed} step=${step} I8 detached status(A) 503 corrupted B polling status`);
          }
          checkDomInvariants(`step=${step}:rel=${req.path}`);
          if (chains.p11.createdBWhileAOpen && chains.p11.bDone && out.kind === "overview" && out.activeId === invA.id) {
            chains.p11.staleOvWithAReleased = true;
            chains.p11.done = true;
          }
        } else {
          await advanceClock(5000);
          checkDomInvariants(`step=${step}:clock_5s`);
        }
      }

      // I9: Recovery & convergence — service healthy, clear createUnknown if set, approve ONLY tracked invoice (20 §5.6), drain network & advance clock
      server.ovFailNext = false;
      server.stFailNext = false;
      if (!getEl("billCreateUnknownBanner").hidden) {
        getEl("btnUnknownContinue").listeners.click[0]();
        await flush();
      }
      for (let k = 0; k < 25; k++) {
        const curCode = getEl("invTransferCodeDisplay").textContent;
        const curInv = server.invoices.find(i => i.transfer_code === curCode);
        if (curInv && curInv.status !== "approved") server.approve(curInv.id);
        if (!getEl("btnRetryPoll").hidden) {
          getEl("btnRetryPoll").listeners.click[0]();
          await flush();
        }
        while (pendingNet.length > 0) {
          pendingNet.shift().release();
          await flush();
        }
        const pill = getEl("invStatusPill").innerHTML;
        const cardVisible = getEl("billInvoiceCard").style.display === "block";
        if ((!cardVisible || pill.includes("cấp quyền lợi")) && getEl("topupCreditRemain").textContent !== "—") break;
        if (!getEl("btnRetryOverview").hidden) {
          getEl("btnRetryOverview").listeners.click[0]();
          await flush();
        } else {
          await advanceClock(5000);
        }
      }
      checkDomInvariants("final");

      if (getEl("billInvoiceCard").style.display === "block") {
        assert.ok(getEl("invStatusPill").innerHTML.includes("cấp quyền lợi"), `seed=${seed} I9 must converge to full approved (trace: ${trace.slice(-8).join(" | ")})`);
        assert.equal(getEl("topupCreditRemain").textContent, Number(server.topupCredits).toLocaleString("vi-VN"), `seed=${seed} I9 final displayed balance must match server`);
      }
      return { p11: chains.p11.done, p12: chains.p12.done, p13: chains.p13.done, p14: chains.p14.done };
    },
    trace,
  };
}

// ---------------------------------------------------------------------------
// 1. Run 600 randomized seeds (>= 500 required) + verify >= 20 full-chain hits per P1.1-P1.4
// ---------------------------------------------------------------------------
const SEEDS = 680;
const coverage = { p11: 0, p12: 0, p13: 0, p14: 0 };
for (let s = 1; s <= SEEDS; s++) {
  const res = await createFuzzRun(s).run();
  if (res.p11) coverage.p11++;
  if (res.p12) coverage.p12++;
  if (res.p13) coverage.p13++;
  if (res.p14) coverage.p14++;
}
console.log(`FUZZ COVERAGE (${SEEDS} seeds): P1.1=${coverage.p11}, P1.2=${coverage.p12}, P1.3=${coverage.p13}, P1.4=${coverage.p14}`);
assert.ok(coverage.p11 >= 20, `P1.1 full-chain coverage must be >= 20, got ${coverage.p11}`);
assert.ok(coverage.p12 >= 20, `P1.2 full-chain coverage must be >= 20, got ${coverage.p12}`);
assert.ok(coverage.p13 >= 20, `P1.3 full-chain coverage must be >= 20, got ${coverage.p13}`);
assert.ok(coverage.p14 >= 20, `P1.4 full-chain coverage must be >= 20, got ${coverage.p14}`);
console.log(`PASS [FUZZ]: ${SEEDS} randomized interleaving seeds (split wallet/active reads, POST failures, fake clock, pure-DOM invariants I1-I9) passed! Full-chain coverage: P1.1=${coverage.p11}, P1.2=${coverage.p12}, P1.3=${coverage.p13}, P1.4=${coverage.p14}.`);

// ---------------------------------------------------------------------------
// 2. Fuzz mutation verification: disabling @GATE_RANK or @GATE_POLL_TOKEN in-memory MUST FAIL with exact expected invariant
// ---------------------------------------------------------------------------
async function expectFuzzMutationToFail(name, target, replacement, expectedSubstring, maxSeeds = 680) {
  const mutated = mutateBillingJs(billingJs, target, replacement);
  for (let s = 1; s <= maxSeeds; s++) {
    try {
      await createFuzzRun(s, { code: mutated }).run();
    } catch (err) {
      if (String(err.message).includes(expectedSubstring)) {
        console.log(`PASS [FUZZ-MUTATION-${name}]: Caught at seed=${s}: ${err.message}`);
        return;
      }
    }
  }
  assert.fail(`Fuzz mutation [${name}] was NOT caught with "${expectedSubstring}" in ${maxSeeds} seeds!`);
}

await expectFuzzMutationToFail(
  "rank",
  "if (newRank < curRank) {",
  "if (false && newRank < curRank) {",
  "I7 DOM rank downgraded"
);
await expectFuzzMutationToFail(
  "pollToken",
  "if (view.poll !== token) {",
  "if (false && view.poll !== token) {",
  "I8 detached status(A) 503 corrupted B polling status"
);

console.log("ALL BILLING UI FUZZ & MUTATION VERIFICATION TESTS PASSED!");
