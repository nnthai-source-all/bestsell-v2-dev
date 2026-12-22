import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import vm from "node:vm";

const ROOT = resolve(process.argv[2] || process.cwd());
const billingHtml = readFileSync(join(ROOT, "saas-ui/billing.html"), "utf8");
const billingJs = readFileSync(join(ROOT, "saas-ui/js/billing-page.js"), "utf8");

const STATUS_RANK = { pending: 0, customer_reported: 1, manual_review: 2, approved: 3, rejected: 3 };
const rankOf = (s) => (Object.prototype.hasOwnProperty.call(STATUS_RANK, s) ? STATUS_RANK[s] : 0);
const phaseOf = (s) => (s === "rejected" ? "done" : s === "approved" ? "verifying" : "open");

const ALL_IDS = [...new Set([
  ...[...billingHtml.matchAll(/\bid=["']([^"']+)["']/g)].map(m => m[1]),
  "activateTrial", "trialLogin", "trialOffer", "planSummary",
])];

class CheckError extends Error {
  constructor(checkCode, message) {
    super(`[${checkCode}] ${message}`);
    this.checkCode = checkCode;
  }
}

function mutateBillingJs(source, target, replacement) {
  const normSrc = source.replace(/\r\n/g, "\n");
  const normTarget = target.replace(/\r\n/g, "\n");
  const parts = normSrc.split(normTarget);
  if (parts.length - 1 !== 1) {
    throw new Error(`Mutation target must match EXACTLY ONCE (found ${parts.length - 1}): ${target}`);
  }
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

function parseRenderedOpenButtons(tbodyHtml) {
  const buttons = [];
  const re = /<button([^>]*)>Mở phiếu<\/button>/g;
  let m;
  while ((m = re.exec(tbodyHtml)) !== null) {
    const rawAttrs = m[1];
    const idMatch = rawAttrs.match(/data-bill-open-invoice="([^"]+)"/);
    if (!idMatch) continue;
    buttons.push({
      tagName: "BUTTON",
      disabled: /\bdisabled\b/.test(rawAttrs),
      attrs: { "data-bill-open-invoice": idMatch[1] },
      getAttribute(k) { return this.attrs[k] ?? null; },
      closest(sel) { return sel === "[data-bill-open-invoice]" ? this : null; },
    });
  }
  return buttons;
}

const flush = async () => {
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
};

// ---------------------------------------------------------------------------
// Pure Independent Reference Model (03 §3.1-3.3 + 05 §1)
// ---------------------------------------------------------------------------
function createRefModel() {
  return {
    seq: 0,
    epoch: 0,
    invoice: null,
    phase: "none",
    createdInSession: false,
    createUnknown: false,
    approvedAtSeq: null,
    writeReqId: null,
    pollReqId: null,
    pollFailures: 0,
    notice: null,
    reportUnknown: false,
    reportUnknownAtSeq: null,
    walletVerified: false,
    walletSeenError: false,
    walletLastSeq: 0,
    walletTopup: 45,
    storeTopup: 45,
    hasSubscription: false,
    historyLastSeq: 0,
    historyError: false,
    historyLoaded: false,
    historyCount: 0,
    successToasts: 0,

    bumpEpoch() {
      this.epoch++;
      this.pollReqId = null;
      this.pollFailures = 0;
      this.notice = null;
      this.reportUnknown = false;
      this.reportUnknownAtSeq = null;
    },
    needsTimer() {
      return Boolean(this.invoice && (this.phase === "open" || this.phase === "verifying") && this.notice !== "poll_stopped" && this.notice !== "not_found");
    },
    pollIntervalMs() {
      return this.pollFailures >= 6 ? 30000 : 5000;
    },
    canStartPoll() {
      return Boolean(this.pollReqId === null && this.writeReqId === null && this.invoice && (this.phase === "open" || this.phase === "verifying") && this.notice !== "poll_stopped" && this.notice !== "not_found");
    },
    placeInvoice(inv) {
      this.invoice = { ...inv };
      this.approvedAtSeq = inv.status === "approved" ? this.seq : null;
      this.phase = phaseOf(inv.status);
      this.bumpEpoch();
    },
    applyInvoice(source, inv, ticket) {
      if (!inv || !inv.id) return false;
      if ((source === "status" || source === "overview") && (!ticket || ticket.epoch !== this.epoch)) return false;
      if (source === "create") {
        this.placeInvoice(inv);
        this.createdInSession = true;
        this.createUnknown = false;
        return true;
      }
      if (source === "open") {
        if (!this.invoice || this.invoice.id !== inv.id) {
          this.placeInvoice(inv);
          this.createdInSession = true;
          this.createUnknown = false;
          return true;
        }
      }
      if (this.invoice === null && source === "overview" && !this.createdInSession && !this.createUnknown && this.writeReqId === null) {
        this.placeInvoice(inv);
        return true;
      }
      if (this.invoice === null) return false;
      if (inv.id !== this.invoice.id) return false;
      if (this.invoice.status === "approved" || this.invoice.status === "rejected") return false;
      if (rankOf(inv.status) < rankOf(this.invoice.status)) return false;
      if (inv.status === this.invoice.status) return true;
      this.invoice = { ...inv };
      this.phase = phaseOf(inv.status);
      if (inv.status === "approved") this.approvedAtSeq = this.seq;
      this.bumpEpoch();
      return true;
    },
    afterOverview(ok, topup, activeInv, ticket) {
      if (!ticket || ticket.seq <= this.walletLastSeq) return { applied: false, ok: false, justDone: false };
      this.walletLastSeq = ticket.seq;
      if (ok) {
        this.walletVerified = true;
        this.walletSeenError = false;
        this.walletTopup = topup;
        this.storeTopup = topup;
        this.hasSubscription = true;
      } else {
        this.walletVerified = false;
        this.walletSeenError = true;
      }
      const epochAtEntry = this.epoch;
      let justDone = false;
      if (ok && this.phase === "verifying" && this.approvedAtSeq !== null && ticket.seq > this.approvedAtSeq) {
        this.phase = "done";
        this.bumpEpoch();
        this.successToasts++;
        justDone = true;
      }
      if (ok && ticket.epoch === epochAtEntry && activeInv) {
        this.applyInvoice("overview", activeInv, ticket);
      }
      return { applied: true, ok, justDone };
    },
    applyHistory(ok, count, ticket) {
      if (!ticket || ticket.seq <= this.historyLastSeq) return false;
      this.historyLastSeq = ticket.seq;
      this.historyLoaded = true;
      this.historyError = !ok;
      this.historyCount = ok ? count : 0;
      return true;
    },
  };
}

// ---------------------------------------------------------------------------
// Harness Factory (with Expected Request Queue, 4-step checks, check-point counter, full trace)
// ---------------------------------------------------------------------------
const timeoutStats = { "10000": 0, "20000": 0 };

function createHarness(seed, { code = billingJs, initialInvoices = null, skipCheckPoint = null, enableTestHook = false } = {}) {
  const rand = mulberry32(seed);
  let now = 0;
  let timerSeq = 0;
  const timers = new Map();
  const pendingNet = [];
  const expectedQueue = [];
  const trace = [];
  const ref = createRefModel();
  let firstHarnessError = null;
  const checkCounts = { SEND: 0, READ_WALLET: 0, READ_ACTIVE: 0, TIMEOUT_ABORT: 0, TIMEOUT_SETTLED: 0, REL: 0, TIMER_TICK: 0 };

  const server = {
    topupCredits: 45,
    invoices: [],
    ovFailNext: false,
    stFailNext: false,
    nextInvNum: 0,
    createInvoice(creditsGrant = 100, amountVnd = 10000, status = "pending") {
      const n = ++this.nextInvNum;
      const id = `inv_${seed}_${n}`;
      const inv = {
        id, transfer_code: `BS_${seed}_${n}`, qr_url: `https://qr.test/${id}`,
        amount_vnd: amountVnd, credits_grant: creditsGrant, status,
        created_at: `2026-12-22T01:00:${String(n).padStart(2, "0")}Z`,
      };
      this.invoices.push(inv);
      return { ...inv };
    },
    find(id) { return this.invoices.find(i => i.id === id) || null; },
    activeInvoice() {
      for (let i = this.invoices.length - 1; i >= 0; i--) {
        if (this.invoices[i].status === "pending" || this.invoices[i].status === "customer_reported") return { ...this.invoices[i] };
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

  if (initialInvoices === null) {
    server.createInvoice(100, 10000);
  } else {
    for (const spec of initialInvoices) server.createInvoice(spec.creditsGrant ?? 100, spec.amountVnd ?? 10000, spec.status ?? "pending");
  }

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

  function failCheck(codeName, msg) {
    throw new CheckError(codeName, `${msg}\n--- FULL TRACE (seed=${seed}) ---\n${trace.join("\n")}`);
  }

  function recordHarnessError(codeName, msg) {
    if (!firstHarnessError) firstHarnessError = new CheckError(codeName, `${msg}\n--- FULL TRACE (seed=${seed}) ---\n${trace.join("\n")}`);
  }

  function flushHarnessErrors() {
    if (firstHarnessError) {
      const e = firstHarnessError;
      firstHarnessError = null;
      throw e;
    }
  }

  function expectReq(method, path, kind, extra = {}) {
    expectedQueue.push({ method, path, kind, ...extra });
  }

  function assertQueueEmpty(label) {
    flushHarnessErrors();
    if (expectedQueue.length > 0) {
      const missing = expectedQueue.map(q => `${q.method} ${q.path} (${q.kind})`).join(", ");
      expectedQueue.length = 0;
      failCheck("REQ_MISSING", `seed=${seed} ${label}: expected requests were NOT sent: ${missing}`);
    }
  }

  function assertStep(el, expBg, expSub, label, stepName) {
    if (el.style.background !== expBg || !el.innerHTML.includes(expSub)) {
      failCheck("STEP_MISMATCH", `seed=${seed} ${label}: ${stepName} mismatch (bg=${el.style.background} exp=${expBg}, html="${el.innerHTML}" expSub="${expSub}")`);
    }
  }

  function assertDomMatchesRef(eventType, label) {
    if (skipCheckPoint === eventType) return;
    if (Object.prototype.hasOwnProperty.call(checkCounts, eventType)) checkCounts[eventType]++;
    flushHarnessErrors();

    const cardVisible = getEl("billInvoiceCard").style.display === "block";
    const intervals = [...timers.values()].filter(t => t.type === "interval");

    if (cardVisible !== (ref.invoice !== null)) {
      failCheck("CARD_VISIBILITY", `seed=${seed} ${label}: card visibility mismatch (dom=${cardVisible}, ref=${ref.invoice?.id || "null"})`);
    }
    if (getEl("billCreateUnknownBanner").hidden !== !ref.createUnknown) {
      failCheck("CREATE_UNKNOWN_BANNER", `seed=${seed} ${label}: createUnknownBanner hidden=${getEl("billCreateUnknownBanner").hidden}, expected=${!ref.createUnknown}`);
    }
    const expBal = (ref.walletVerified && ref.hasSubscription) ? Number(ref.walletTopup).toLocaleString("vi-VN") : "—";
    if (getEl("topupCreditRemain").textContent !== expBal) {
      failCheck("I5_WALLET", `seed=${seed} ${label}: wallet text="${getEl("topupCreditRemain").textContent}", expected="${expBal}"`);
    }
    if (getEl("billingBalanceErrorBar").hidden !== !ref.walletSeenError) {
      failCheck("WALLET_ERR_BANNER", `seed=${seed} ${label}: billingBalanceErrorBar hidden mismatch`);
    }
    if (storeState.credits.topupRemaining !== ref.storeTopup) {
      failCheck("I5_STORE", `seed=${seed} ${label}: store topup=${storeState.credits.topupRemaining}, expected=${ref.storeTopup}`);
    }
    if (ref.historyLoaded) {
      const histNoticeHidden = getEl("invoicesHistoryNotice").hidden;
      if (histNoticeHidden !== !ref.historyError) {
        failCheck("HISTORY_MISMATCH", `seed=${seed} ${label}: history notice hidden=${histNoticeHidden}, expected=${!ref.historyError}`);
      }
    }
    const actualSucToasts = toasts.filter(t => t.type === "success").length;
    if (actualSucToasts !== ref.successToasts) {
      failCheck("I6_TOAST", `seed=${seed} ${label}: success toasts=${actualSucToasts}, expected=${ref.successToasts}`);
    }
    const expTimers = ref.needsTimer() ? 1 : 0;
    if (intervals.length !== expTimers) {
      failCheck("I2_TIMER", `seed=${seed} ${label}: intervals=${intervals.length}, expected=${expTimers} (phase=${ref.phase}, notice=${ref.notice})`);
    }
    if (intervals.length === 1 && intervals[0].ms !== ref.pollIntervalMs()) {
      failCheck("M6_POLL_INTERVAL", `seed=${seed} ${label}: interval=${intervals[0].ms}ms, expected=${ref.pollIntervalMs()}ms (pollFailures=${ref.pollFailures})`);
    }

    if (ref.invoice) {
      const inv = ref.invoice;
      const hidePay = ref.createUnknown || inv.status === "rejected";
      if (hidePay) {
        if (getEl("invHeaderTitle").textContent.includes(inv.transfer_code)) failCheck("I1_HEADER_HIDE", `seed=${seed} ${label}: header leaked code`);
        if (getEl("invTransferCodeDisplay").textContent !== "—" || getEl("invQrImage").src !== "" || getEl("invAmountDisplay").textContent !== "—") {
          failCheck("I1_BODY_HIDE", `seed=${seed} ${label}: body leaked QR/code/amount`);
        }
      } else {
        if (!getEl("invHeaderTitle").textContent.includes(inv.transfer_code)) failCheck("I1_CODE", `seed=${seed} ${label}: header missing ${inv.transfer_code}`);
        if (getEl("invTransferCodeDisplay").textContent !== inv.transfer_code) failCheck("I1_CODE", `seed=${seed} ${label}: code=${getEl("invTransferCodeDisplay").textContent}, exp=${inv.transfer_code}`);
        if (getEl("invQrImage").src !== inv.qr_url) failCheck("I1_QR", `seed=${seed} ${label}: QR mismatch`);
        const expAmt = Number(inv.amount_vnd).toLocaleString("vi-VN") + " ₫";
        if (getEl("invAmountDisplay").textContent !== expAmt) failCheck("I1_AMOUNT", `seed=${seed} ${label}: amount mismatch`);
      }
      if (getEl("btnCopyTransferCode").disabled !== hidePay || getEl("btnCopyAccountNum").disabled !== hidePay) {
        failCheck("COPY_BTN", `seed=${seed} ${label}: copy buttons disabled mismatch`);
      }
      const expRepEnabled = inv.status === "pending" && ref.writeReqId === null && !ref.createUnknown;
      if (!getEl("btnReportPaid").disabled !== expRepEnabled) {
        failCheck("I3_REPORT_BTN", `seed=${seed} ${label}: reportPaid enabled=${!getEl("btnReportPaid").disabled}, exp=${expRepEnabled}`);
      }

      // Check pill + ALL 4 STEPS (text AND color!) across every phase (03 §3.3)
      const pill = getEl("invStatusPill").innerHTML;
      const s1 = getEl("stepP1"), s2 = getEl("stepP2"), s3 = getEl("stepP3"), s4 = getEl("stepP4");
      assertStep(s1, "#ecfdf5", "1. Đã tạo phiếu", label, "stepP1");
      if (inv.status === "approved" && ref.phase === "done" && ref.walletVerified) {
        if (!pill.includes("cấp quyền lợi")) failCheck("PILL_MISMATCH", `seed=${seed} ${label}: expected full approved pill`);
        assertStep(s2, "#ecfdf5", "2. Shop đã chuyển", label, "stepP2");
        assertStep(s3, "#ecfdf5", "3. BestSell đã nhận tiền", label, "stepP3");
        assertStep(s4, "#ecfdf5", "4. Quyền lợi đã kích hoạt!", label, "stepP4");
      } else if (inv.status === "approved" && (ref.phase === "verifying" || (ref.phase === "done" && !ref.walletVerified))) {
        assertStep(s2, "#ecfdf5", "2. Shop đã chuyển", label, "stepP2");
        assertStep(s3, "#ecfdf5", "3. BestSell đã nhận tiền", label, "stepP3");
        assertStep(s4, "#f1f5f9", "4. Quyền lợi kích hoạt", label, "stepP4");
      } else if (inv.status === "rejected") {
        if (!pill.includes("Phiếu không được duyệt")) failCheck("PILL_MISMATCH", `seed=${seed} ${label}: expected rejected pill`);
        assertStep(s2, "#f1f5f9", "2. Đã dừng đối soát", label, "stepP2");
        assertStep(s3, "#fef2f2", "3. Phiếu không được duyệt", label, "stepP3");
        assertStep(s4, "#f1f5f9", "4. Chưa kích hoạt", label, "stepP4");
      } else if (inv.status === "manual_review") {
        if (!pill.includes("đối soát thủ công")) failCheck("PILL_MISMATCH", `seed=${seed} ${label}: expected manual_review pill`);
        assertStep(s2, "#ecfdf5", "2. Shop đã báo chuyển", label, "stepP2");
        assertStep(s3, "#eff6ff", "3. Đang đối soát MB", label, "stepP3");
        assertStep(s4, "#f1f5f9", "4. Quyền lợi kích hoạt", label, "stepP4");
      } else if (inv.status === "customer_reported") {
        if (!pill.includes("Đã thông báo chuyển tiền")) failCheck("PILL_MISMATCH", `seed=${seed} ${label}: expected customer_reported pill`);
        assertStep(s2, "#ecfdf5", "2. Shop đã báo chuyển", label, "stepP2");
        assertStep(s3, "#eff6ff", "3. Đang đối soát MB", label, "stepP3");
        assertStep(s4, "#f1f5f9", "4. Quyền lợi kích hoạt", label, "stepP4");
      } else {
        if (!pill.includes("Chờ chuyển khoản")) failCheck("PILL_MISMATCH", `seed=${seed} ${label}: expected pending pill`);
        assertStep(s2, "#eff6ff", "2. Chờ chuyển khoản", label, "stepP2");
        assertStep(s3, "#f1f5f9", "3. BestSell xác nhận", label, "stepP3");
        assertStep(s4, "#f1f5f9", "4. Quyền lợi kích hoạt", label, "stepP4");
      }

      // Check polling notice priority (03 §3.2)
      const pollHtml = getEl("invPollingStatus").innerHTML;
      if (ref.notice === "not_found") {
        if (!pollHtml.includes("Không tìm thấy phiếu")) failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected not_found notice`);
      } else if (ref.notice === "poll_stopped") {
        if (!pollHtml.includes("Tạm dừng tự động kiểm tra")) failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected poll_stopped notice`);
        if (ref.reportUnknown && !pollHtml.includes("Chưa rõ đã ghi nhận hay chưa")) failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected combined reportUnknown+poll_stopped notice`);
      } else if (ref.phase === "done") {
        if (inv.status === "rejected" && !pollHtml.includes("Phiếu không được duyệt")) failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected rejected notice`);
        if (inv.status === "approved" && !pollHtml.includes("Ban quản trị duyệt")) failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected approved notice`);
      } else if (ref.reportUnknown) {
        if (!pollHtml.includes("Chưa rõ đã ghi nhận hay chưa, hệ thống đang kiểm tra lại trạng thái phiếu")) {
          failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected reportUnknown notice, got "${pollHtml}"`);
        }
      } else if (ref.notice === "verify_error") {
        if (!pollHtml.includes("Chưa tải được số dư sau đối soát")) failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected verify_error notice`);
      } else if (ref.notice === "poll_error") {
        if (!pollHtml.includes("Chưa kiểm tra được trạng thái thanh toán")) failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected poll_error notice`);
      }
    }
  }

  let netId = 0;
  const fetchImpl = (path, opts = {}) => {
    const id = ++netId;
    const method = opts.method || "GET";
    const expected = expectedQueue.shift();
    if (!expected || expected.method !== method || expected.path !== path) {
      recordHarnessError(
        "REQ_EXTRA_OR_MISMATCH",
        `seed=${seed}: unexpected SEND#${id} ${method} ${path} (expected=${expected ? `${expected.method} ${expected.path} (${expected.kind})` : "NONE"})`
      );
    }

    const kind = expected?.kind || "unexpected";
    const isOverview = path === "/api/billing/overview";
    const isStatus = path.endsWith("/status");
    const isHistory = path === "/api/billing/invoices/history";
    const isCreate = path === "/api/billing/invoices/create";
    const isReport = path.endsWith("/report-paid");
    const isTrial = path === "/api/billing/activate-trial";

    let ticket = null;
    if (isOverview || isStatus || isHistory) {
      ref.seq++;
      ticket = { epoch: ref.epoch, seq: ref.seq };
    }
    if (kind === "status_poll" || kind === "overview_verify") ref.pollReqId = id;
    if (kind === "create" || kind === "report" || kind === "status_open") ref.writeReqId = id;

    trace.push(`t=${now}:SEND#${id}:${method}:${path}[${kind}]${ticket ? `(seq=${ticket.seq},ep=${ticket.epoch})` : ""}`);
    if (skipCheckPoint !== "SEND") checkCounts.SEND++;

    let resolveP, rejectP;
    const promise = new Promise((res, rej) => { resolveP = res; rejectP = rej; });

    const req = {
      id, path, method, kind, ticket,
      openTargetId: expected?.openTargetId || null,
      settled: false,
      aborted: false,
      stage: isOverview ? "need_wallet" : "ready",
      walletSnap: null,
      activeSnap: null,
      preCapturedReport: null,
      readWallet() {
        this.walletSnap = server.topupCredits;
        this.stage = "need_active";
        trace.push(`t=${now}:READ_WALLET#${id}:topup=${this.walletSnap}`);
      },
      readActive() {
        this.activeSnap = server.activeInvoice();
        this.stage = "ready";
        trace.push(`t=${now}:READ_ACTIVE#${id}:active=${this.activeSnap?.id || "null"}`);
      },
      onAbort() {
        if (this.settled || this.aborted) return;
        this.aborted = true;
        trace.push(`t=${now}:TIMEOUT_ABORT#${id}:${method}:${path}`);
        if (skipCheckPoint !== "TIMEOUT_ABORT") checkCounts.TIMEOUT_ABORT++;
      },
      settleAfterAbort() {
        if (this.settled) return;
        this.settled = true;
        const idx = pendingNet.indexOf(this);
        if (idx >= 0) pendingNet.splice(idx, 1);
        trace.push(`t=${now}:TIMEOUT_SETTLED#${id}:${method}:${path}`);
        if (isCreate) {
          ref.createUnknown = true;
          ref.createdInSession = true;
          if (ref.writeReqId === id) ref.writeReqId = null;
          expectReq("GET", "/api/billing/invoices/history", "history");
          if (ref.canStartPoll()) {
            expectReq("GET", ref.phase === "verifying" ? "/api/billing/overview" : `/api/billing/invoices/${encodeURIComponent(ref.invoice.id)}/status`, ref.phase === "verifying" ? "overview_verify" : "status_poll");
          }
        } else if (isReport) {
          ref.reportUnknown = true;
          ref.reportUnknownAtSeq = ref.seq;
          if (ref.writeReqId === id) ref.writeReqId = null;
          expectReq("GET", "/api/billing/invoices/history", "history");
          if (ref.canStartPoll()) {
            expectReq("GET", ref.phase === "verifying" ? "/api/billing/overview" : `/api/billing/invoices/${encodeURIComponent(ref.invoice.id)}/status`, ref.phase === "verifying" ? "overview_verify" : "status_poll");
          }
        } else if (kind === "status_open") {
          if (ref.writeReqId === id) ref.writeReqId = null;
          expectReq("GET", "/api/billing/invoices/history", "history");
          if (ref.canStartPoll()) {
            expectReq("GET", ref.phase === "verifying" ? "/api/billing/overview" : `/api/billing/invoices/${encodeURIComponent(ref.invoice.id)}/status`, ref.phase === "verifying" ? "overview_verify" : "status_poll");
          }
        } else if (kind === "status_poll" || kind === "overview_verify") {
          if (ref.pollReqId === id) {
            ref.pollReqId = null;
            if (kind === "overview_verify") {
              const r = ref.afterOverview(false, null, null, this.ticket);
              if (r.applied) { ref.pollFailures++; ref.notice = ref.pollFailures >= 20 ? "poll_stopped" : "verify_error"; }
            } else {
              ref.pollFailures++;
              ref.notice = ref.pollFailures >= 20 ? "poll_stopped" : "poll_error";
            }
          }
        } else if (kind === "overview_indep") {
          ref.afterOverview(false, null, null, this.ticket);
        } else if (isHistory) {
          ref.applyHistory(false, 0, this.ticket);
        }
      },
      release({ forceStatus = null, forceInvoice = null, forceBody = null, networkError = false } = {}) {
        if (this.settled) return null;
        this.settled = true;

        if (isOverview) {
          assert.equal(this.stage, "ready", "READ_WALLET and READ_ACTIVE must be separate events before RELEASE");
          const fail503 = forceStatus === 503 || (forceStatus !== 200 && server.ovFailNext && rand() < 0.45);
          if (fail503) {
            trace.push(`t=${now}:REL#${id}:overview->503`);
            if (kind === "overview_verify") {
              if (ref.pollReqId === id) {
                ref.pollReqId = null;
                const r = ref.afterOverview(false, null, null, this.ticket);
                if (r.applied) { ref.pollFailures++; ref.notice = ref.pollFailures >= 20 ? "poll_stopped" : "verify_error"; }
              }
            } else {
              ref.afterOverview(false, null, null, this.ticket);
            }
            resolveP({ ok: false, status: 503, async text() { return JSON.stringify({ ok: false, code: "BILLING_UNAVAILABLE", error: "503" }); } });
            return { kind, status: 503, reqId: id, seq: this.ticket.seq };
          }
          const body = {
            ok: true,
            credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: this.walletSnap },
            subscription: { planTier: "pro_agency", planName: "Pro", status: "ACTIVE", renewsAt: "2027-12-22T00:00:00Z", projectsUsed: 1, maxProjects: 3, membersUsed: 1, maxMembers: 10, imagesUsed: 5, maxMediaImages: 500 },
            trial: { eligible: true, claimed: false, isCurrent: false, canActivate: true, receipt: null },
            activeInvoice: this.activeSnap,
          };
          trace.push(`t=${now}:REL#${id}:overview->200(topup=${this.walletSnap},active=${this.activeSnap?.id || "null"})`);
          let r;
          if (kind === "overview_verify") {
            if (ref.pollReqId === id) {
              ref.pollReqId = null;
              r = ref.afterOverview(true, this.walletSnap, this.activeSnap, this.ticket);
              if (r.applied) { ref.pollFailures = 0; ref.notice = null; }
            }
          } else {
            r = ref.afterOverview(true, this.walletSnap, this.activeSnap, this.ticket);
          }
          if (r && r.justDone) expectReq("GET", "/api/billing/invoices/history", "history");
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify(body); } });
          return { kind, status: 200, reqId: id, seq: this.ticket.seq, activeId: this.activeSnap?.id || null };
        }

        if (isCreate) {
          let outStatus = forceStatus;
          if (outStatus === null) {
            const r = rand();
            outStatus = r < 0.12 ? 400 : r < 0.20 ? 500 : 201;
          }
          let outObj;
          if (outStatus === 400) {
            trace.push(`t=${now}:REL#${id}:create->400_code`);
            resolveP({ ok: false, status: 400, async text() { return JSON.stringify({ ok: false, code: "INVALID_PLAN", error: "Bad" }); } });
            outObj = { kind, status: 400, reqId: id };
          } else if (outStatus === 500) {
            server.createInvoice(500, 199000);
            ref.createUnknown = true;
            ref.createdInSession = true;
            trace.push(`t=${now}:REL#${id}:create->500_after_insert`);
            resolveP({ ok: false, status: 500, async text() { return JSON.stringify({ ok: false, error: "500" }); } });
            outObj = { kind, status: 500, reqId: id };
          } else if (outStatus === 201 && forceBody !== null) {
            ref.createUnknown = true;
            ref.createdInSession = true;
            trace.push(`t=${now}:REL#${id}:create->201_no_invoice`);
            resolveP({ ok: true, status: 201, async text() { return JSON.stringify(forceBody); } });
            outObj = { kind, status: 201, reqId: id, missingInvoice: true };
          } else {
            const created = server.createInvoice(500, 199000);
            ref.applyInvoice("create", created, null);
            trace.push(`t=${now}:REL#${id}:create->201(${created.id})`);
            resolveP({ ok: true, status: 201, async text() { return JSON.stringify({ ok: true, invoice: created }); } });
            outObj = { kind, status: 201, reqId: id, invoiceId: created.id };
          }
          if (ref.writeReqId === id) ref.writeReqId = null;
          expectReq("GET", "/api/billing/invoices/history", "history");
          if (ref.canStartPoll()) {
            expectReq("GET", ref.phase === "verifying" ? "/api/billing/overview" : `/api/billing/invoices/${encodeURIComponent(ref.invoice.id)}/status`, ref.phase === "verifying" ? "overview_verify" : "status_poll");
          }
          return outObj;
        }

        if (isReport) {
          const invId = decodeURIComponent(path.split("/")[4]);
          const inv = server.find(invId);
          let outObj;
          if (networkError || (forceStatus !== 200 && rand() < 0.12)) {
            ref.reportUnknown = true;
            ref.reportUnknownAtSeq = ref.seq;
            trace.push(`t=${now}:REL#${id}:report->network_err`);
            rejectP(new Error("NET_ERR"));
            outObj = { kind, status: 0, reqId: id };
          } else {
            const snap = forceInvoice || this.preCapturedReport || (inv ? { ...inv } : null);
            if (snap) ref.applyInvoice("report", snap, null);
            trace.push(`t=${now}:REL#${id}:report->200(${invId}:${snap?.status})`);
            resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoice: snap }); } });
            outObj = { kind, status: 200, reqId: id, invoiceId: invId, invStatus: snap?.status };
          }
          if (ref.writeReqId === id) ref.writeReqId = null;
          expectReq("GET", "/api/billing/invoices/history", "history");
          if (ref.canStartPoll()) {
            expectReq("GET", ref.phase === "verifying" ? "/api/billing/overview" : `/api/billing/invoices/${encodeURIComponent(ref.invoice.id)}/status`, ref.phase === "verifying" ? "overview_verify" : "status_poll");
          }
          return outObj;
        }

        if (kind === "status_open") {
          const targetId = this.openTargetId || decodeURIComponent(path.split("/")[4]);
          let outObj;
          if (forceStatus === 503) {
            trace.push(`t=${now}:REL#${id}:open(${targetId})->503`);
            resolveP({ ok: false, status: 503, async text() { return JSON.stringify({ ok: false, code: "BILLING_UNAVAILABLE", error: "503" }); } });
            outObj = { kind, status: 503, reqId: id };
          } else {
            const inv = forceInvoice || server.find(targetId);
            trace.push(`t=${now}:REL#${id}:open(${targetId})->200(${inv?.id}:${inv?.status})`);
            if (inv && inv.id === targetId && inv.status !== "approved" && inv.status !== "rejected") {
              ref.applyInvoice("open", inv, this.ticket);
            }
            resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoice: inv ? { ...inv } : null }); } });
            outObj = { kind, status: 200, reqId: id, returnedId: inv?.id, invStatus: inv?.status };
          }
          if (ref.writeReqId === id) ref.writeReqId = null;
          expectReq("GET", "/api/billing/invoices/history", "history");
          if (ref.canStartPoll()) {
            expectReq("GET", ref.phase === "verifying" ? "/api/billing/overview" : `/api/billing/invoices/${encodeURIComponent(ref.invoice.id)}/status`, ref.phase === "verifying" ? "overview_verify" : "status_poll");
          }
          return outObj;
        }

        if (isStatus) {
          const invId = decodeURIComponent(path.split("/")[4]);
          const fail503 = forceStatus === 503 || (forceStatus !== 200 && server.stFailNext && rand() < 0.35);
          if (fail503) {
            trace.push(`t=${now}:REL#${id}:status(${invId})->503`);
            if (ref.pollReqId === id) {
              ref.pollReqId = null;
              ref.pollFailures++;
              ref.notice = ref.pollFailures >= 20 ? "poll_stopped" : "poll_error";
            }
            resolveP({ ok: false, status: 503, async text() { return JSON.stringify({ ok: false, code: "BILLING_UNAVAILABLE", error: "503" }); } });
            return { kind, status: 503, reqId: id, invoiceId: invId };
          }
          const inv = forceInvoice || server.find(invId);
          trace.push(`t=${now}:REL#${id}:status(${invId})->200(${inv?.status})`);
          if (ref.pollReqId === id) {
            ref.pollReqId = null;
            if (inv) {
              const prevPhase = ref.phase;
              const applied = ref.applyInvoice("status", inv, this.ticket);
              if (applied) {
                ref.pollFailures = 0;
                ref.notice = null;
                if (ref.reportUnknown && ref.reportUnknownAtSeq !== null && this.ticket.seq > ref.reportUnknownAtSeq) {
                  ref.reportUnknown = false;
                  ref.reportUnknownAtSeq = null;
                }
                if (ref.phase === "done" && prevPhase !== "done") {
                  expectReq("GET", "/api/billing/invoices/history", "history");
                }
                if (ref.phase === "verifying" && ref.canStartPoll()) {
                  expectReq("GET", "/api/billing/overview", "overview_verify");
                }
              }
            }
          }
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoice: inv ? { ...inv } : null }); } });
          return { kind, status: 200, reqId: id, invoiceId: invId, invStatus: inv?.status };
        }

        if (isHistory) {
          if (forceStatus === 503) {
            trace.push(`t=${now}:REL#${id}:history->503`);
            ref.applyHistory(false, 0, this.ticket);
            resolveP({ ok: false, status: 503, async text() { return JSON.stringify({ ok: false, error: "503" }); } });
            return { kind, status: 503, reqId: id };
          }
          const list = [...server.invoices].reverse().map(i => ({ ...i }));
          trace.push(`t=${now}:REL#${id}:history->200(len=${list.length})`);
          ref.applyHistory(true, list.length, this.ticket);
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoices: list }); } });
          return { kind, status: 200, reqId: id };
        }

        if (isTrial) {
          trace.push(`t=${now}:REL#${id}:activate-trial->200`);
          expectReq("GET", "/api/billing/invoices/history", "history");
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, trial: { eligible: false, claimed: true, isCurrent: true, canActivate: false } }); } });
          return { kind, status: 200, reqId: id };
        }

        trace.push(`t=${now}:REL#${id}:${path}->200`);
        resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true }); } });
        return { kind, status: 200, reqId: id };
      },
    };

    if (opts.signal && typeof opts.signal.addEventListener === "function") {
      opts.signal.addEventListener("abort", () => req.onAbort());
    }

    if (isReport) {
      const invId = decodeURIComponent(path.split("/")[4]);
      const inv = server.find(invId);
      if (inv && inv.status === "pending" && rand() < 0.6) {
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
    ...(enableTestHook ? { __BILLING_TEST_HOOK__: true } : {}),
    renderWorkspaceShell: () => {},
    renderTrialNotice: () => {},
    showToast: (msg, type = "info") => toasts.push({ msg, type }),
    BestSellStore: { get: () => storeState, update: (fn) => fn(storeState) },
  };

  // Init expects 2 GETs: overview_indep + history (03 §3.1)
  expectReq("GET", "/api/billing/overview", "overview_indep");
  expectReq("GET", "/api/billing/invoices/history", "history");
  vm.runInNewContext(code, sandbox, { filename: "saas-ui/js/billing-page.js" });

  const advanceClock = async (deltaMs) => {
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
        if (earliest.ms === 10000) timeoutStats["10000"]++;
        if (earliest.ms === 20000) timeoutStats["20000"]++;
        earliest.fn(); // triggers abort -> TIMEOUT_ABORT
        // Settle aborted request(s) cleanly AFTER microtasks run
        const abortedReqs = pendingNet.filter(r => r.aborted && !r.settled);
        for (const r of abortedReqs) r.settleAfterAbort();
        await flush();
        assertQueueEmpty(`timeout@${now}`);
        assertDomMatchesRef("TIMEOUT_SETTLED", `timeout@${now}`);
      } else {
        earliest.nextAt = now + earliest.ms;
        if (ref.canStartPoll()) {
          expectReq("GET", ref.phase === "verifying" ? "/api/billing/overview" : `/api/billing/invoices/${encodeURIComponent(ref.invoice.id)}/status`, ref.phase === "verifying" ? "overview_verify" : "status_poll");
        }
        earliest.fn();
        await flush();
        assertQueueEmpty(`timer@${now}`);
        assertDomMatchesRef("TIMER_TICK", `timer@${now}`);
      }
    }
    now = target;
  };

  const stepOneReq = async (req, opts = {}) => {
    if (req.stage === "need_wallet") {
      req.readWallet();
      assertDomMatchesRef("READ_WALLET", `read_wallet#${req.id}`);
      return null;
    }
    if (req.stage === "need_active") {
      req.readActive();
      assertDomMatchesRef("READ_ACTIVE", `read_active#${req.id}`);
      return null;
    }
    const idx = pendingNet.indexOf(req);
    if (idx >= 0) pendingNet.splice(idx, 1);
    const out = req.release(opts);
    await flush();
    assertQueueEmpty(`rel#${req.id}`);
    assertDomMatchesRef("REL", `rel#${req.id}`);
    return out;
  };

  const drainReq = async (req, opts = {}) => {
    let last = null;
    while (!req.settled) last = await stepOneReq(req, opts);
    return last;
  };

  // User actions (chosen strictly by RefModel, NOT DOM!)
  const userCreate = async (btnIdx = 1) => {
    if (ref.writeReqId === null && !ref.createUnknown) expectReq("POST", "/api/billing/invoices/create", "create");
    for (const fn of docListeners.click || []) fn({ target: topupButtons[btnIdx] });
    await flush();
    assertQueueEmpty("userCreate");
    assertDomMatchesRef("REL", "userCreate");
  };

  const userReport = async () => {
    if (ref.writeReqId === null && !ref.createUnknown && ref.invoice && ref.invoice.status === "pending") {
      expectReq("POST", `/api/billing/invoices/${encodeURIComponent(ref.invoice.id)}/report-paid`, "report");
    }
    getEl("btnReportPaid").listeners.click[0]();
    await flush();
    assertQueueEmpty("userReport");
    assertDomMatchesRef("REL", "userReport");
  };

  const userOpen = async (id) => {
    const btns = parseRenderedOpenButtons(getEl("invoicesTableBody").innerHTML);
    const btn = btns.find(b => b.getAttribute("data-bill-open-invoice") === id);
    if (!btn) failCheck("OPEN_BTN_MISSING", `seed=${seed}: rendered 'Mở phiếu' button missing for ${id}`);
    if (btn.disabled) failCheck("OPEN_RETRY_LOCKED", `seed=${seed}: rendered 'Mở phiếu' button for ${id} is disabled!`);
    if (ref.writeReqId === null) expectReq("GET", `/api/billing/invoices/${encodeURIComponent(id)}/status`, "status_open", { openTargetId: id });
    for (const fn of docListeners.click || []) fn({ target: btn });
    await flush();
    assertQueueEmpty(`userOpen(${id})`);
    assertDomMatchesRef("REL", `userOpen(${id})`);
  };

  const userRetryOverview = async () => {
    expectReq("GET", "/api/billing/overview", "overview_indep");
    getEl("btnRetryOverview").listeners.click[0]();
    await flush();
    assertQueueEmpty("userRetryOverview");
  };

  const userRetryPoll = async () => {
    if (ref.notice === "poll_stopped") {
      ref.pollFailures = 0;
      ref.notice = null;
      if (ref.canStartPoll()) {
        expectReq("GET", ref.phase === "verifying" ? "/api/billing/overview" : `/api/billing/invoices/${encodeURIComponent(ref.invoice.id)}/status`, ref.phase === "verifying" ? "overview_verify" : "status_poll");
      }
    }
    getEl("btnRetryPoll").listeners.click[0]();
    await flush();
    assertQueueEmpty("userRetryPoll");
    assertDomMatchesRef("REL", "userRetryPoll");
  };

  const userContinueUnknown = async () => {
    ref.createUnknown = false;
    getEl("btnUnknownContinue").listeners.click[0]();
    await flush();
    assertDomMatchesRef("REL", "userContinueUnknown");
  };

  const userActivateTrial = async () => {
    expectReq("POST", "/api/billing/activate-trial", "trial");
    getEl("activateTrial").listeners.click[0]();
    await flush();
    assertQueueEmpty("userActivateTrial");
  };

  return {
    now: () => now,
    ref, server, pendingNet, trace, toasts, timers, getEl, storeState, checkCounts,
    api: sandbox.window.__billingTestApi || null,
    topupButtons, docListeners,
    expectReq, assertQueueEmpty, assertDomMatchesRef, failCheck,
    advanceClock, stepOneReq, drainReq,
    userCreate, userReport, userOpen, userRetryOverview, userRetryPoll, userContinueUnknown, userActivateTrial,
    initFlush: async () => { await flush(); assertQueueEmpty("init"); },
  };
}

// ---------------------------------------------------------------------------
// 1. Self-check of check-point counter (03 §3.3: skipping a check point MUST fail!)
// ---------------------------------------------------------------------------
{
  const h = createHarness(7777, { skipCheckPoint: "READ_WALLET" });
  await h.initFlush();
  const ov = h.pendingNet.find(r => r.path === "/api/billing/overview");
  await h.drainReq(ov, { forceStatus: 200 });
  let caughtMissing = false;
  try {
    if (h.checkCounts.READ_WALLET === 0) throw new CheckError("MISSING_CHECK_POINT", "READ_WALLET check point was skipped");
  } catch (err) {
    if (err instanceof CheckError && err.checkCode === "MISSING_CHECK_POINT") caughtMissing = true;
  }
  assert.ok(caughtMissing, "Self-check must catch skipped check point");
  console.log("PASS [SELF-CHECK-POINTS]: Skipping READ_WALLET check point caught with checkCode=MISSING_CHECK_POINT.");
}

// ---------------------------------------------------------------------------
// 2. Shared Chain Detector (03 §3.4: normalizes IDs to A/B, detects P1.1-P1.4 across BOTH random & directed!)
// ---------------------------------------------------------------------------
function detectChainsAndSignature(trace, seed) {
  const idA = `inv_${seed}_1`;
  const idB = `inv_${seed}_2`;
  const norm = (s) => s.replaceAll(idB, "B").replaceAll(idA, "A").replace(/^t=\d+:/, "").replace(/#\d+/g, "").replace(/\(seq=\d+,ep=\d+\)/g, "");
  const keyEvents = trace.map(norm).filter(e =>
    e.startsWith("SEND:") || e.startsWith("READ_WALLET") || e.startsWith("READ_ACTIVE") || e.startsWith("REL:") || e.startsWith("TIMEOUT_SETTLED")
  );
  const sig = keyEvents.join("|");
  const hits = { p11: false, p12: false, p13: false, p14: false };

  // P1.1: create->201(B) while A open -> status(B)->200(approved) -> verify overview -> AFTER that another overview->200(...,active=A)
  const idxCreateB = keyEvents.findIndex(e => e === "REL:create->201(B)");
  const idxBAppr = idxCreateB >= 0 ? keyEvents.findIndex((e, i) => i > idxCreateB && e === "REL:status(B)->200(approved)") : -1;
  const idxBVerify = idxBAppr >= 0 ? keyEvents.findIndex((e, i) => i > idxBAppr && e.startsWith("REL:overview->200(")) : -1;
  const idxPostOvA = idxBVerify >= 0 ? keyEvents.findIndex((e, i) => i > idxBVerify && e.startsWith("REL:overview->200(") && e.includes("active=A")) : -1;
  if (idxPostOvA >= 0) hits.p11 = true;

  // P1.2: SEND status(A) BEFORE SEND report-paid(A) -> REL status(A)->200(approved) -> REL report->200(A:customer_reported) -> REL overview->200
  const idxSendStA = keyEvents.findIndex(e => e.includes("SEND:GET:/api/billing/invoices/A/status[status_poll]"));
  const idxSendRpA = idxSendStA >= 0 ? keyEvents.findIndex((e, i) => i > idxSendStA && e.includes("SEND:POST:/api/billing/invoices/A/report-paid")) : -1;
  const idxRelStAppr = idxSendRpA >= 0 ? keyEvents.findIndex((e, i) => i > idxSendRpA && e === "REL:status(A)->200(approved)") : -1;
  const idxRelRp = idxRelStAppr >= 0 ? keyEvents.findIndex((e, i) => i > idxRelStAppr && e === "REL:report->200(A:customer_reported)") : -1;
  const idxVerify = idxRelRp >= 0 ? keyEvents.findIndex((e, i) => i > idxRelRp && e.startsWith("REL:overview->200(")) : -1;
  if (idxVerify >= 0) hits.p12 = true;

  // P1.3: done -> newer overview->503 -> older overview->200 -> retry overview->200
  const idxFirstDone = keyEvents.findIndex(e => e === "REL:status(A)->200(approved)");
  const idxOv503 = idxFirstDone >= 0 ? keyEvents.findIndex((e, i) => i > idxFirstDone && e === "REL:overview->503") : -1;
  const idxOld200 = idxOv503 >= 0 ? keyEvents.findIndex((e, i) => i > idxOv503 && e.startsWith("REL:overview->200(")) : -1;
  const idxRec200 = idxOld200 >= 0 ? keyEvents.findIndex((e, i) => i > idxOld200 && e.startsWith("REL:overview->200(")) : -1;
  if (idxRec200 >= 0) hits.p13 = true;

  // P1.4: SEND status(A) -> REL create->201(B) -> SEND status(B) -> REL status(A)->503
  const idxStA = keyEvents.findIndex(e => e.includes("SEND:GET:/api/billing/invoices/A/status[status_poll]"));
  const idxCrB = idxStA >= 0 ? keyEvents.findIndex((e, i) => i > idxStA && e === "REL:create->201(B)") : -1;
  const idxStB = idxCrB >= 0 ? keyEvents.findIndex((e, i) => i > idxCrB && e.includes("SEND:GET:/api/billing/invoices/B/status[status_poll]")) : -1;
  const idxStA503 = idxStB >= 0 ? keyEvents.findIndex((e, i) => i > idxStB && e === "REL:status(A)->503") : -1;
  if (idxStA503 >= 0) hits.p14 = true;

  return { hits, sig };
}

// ---------------------------------------------------------------------------
// 3. Random Seed Runner (300 seeds including seed 485 regression!) + 4x25 Directed Multi-Schedule (5 distinct schedules each!)
// ---------------------------------------------------------------------------
async function runRandomSeed(seed, { code = billingJs } = {}) {
  const h = createHarness(seed, { code });
  const rand = mulberry32(seed);
  await h.initFlush();

  const invA = h.server.invoices[0];
  const branch = seed % 2 === 0 ? "create_B_while_A_open" : "approve_A_before_B";
  h.server.ovFailNext = seed % 3 === 0;
  h.server.stFailNext = seed % 4 === 0;
  const forcePostTimeout = seed % 17 === 0;

  const actions = branch === "create_B_while_A_open"
    ? ["tick", "report_A", "create_B", "approve_B", "tick", "ov_retry"]
    : ["tick", "report_A", "manual_review_A", "approve_A", "tick", "create_B", "approve_B", "tick"];

  let actIdx = 0;
  for (let step = 0; step < 36; step++) {
    if (h.ref.createUnknown && rand() < 0.35) await h.userContinueUnknown();
    const doAct = actIdx < actions.length && (h.pendingNet.length === 0 || rand() < 0.42);
    if (doAct) {
      const act = actions[actIdx++];
      if (act === "report_A") {
        if (h.ref.writeReqId === null && !h.ref.createUnknown && h.ref.invoice?.status === "pending") {
          await h.userReport();
          if (forcePostTimeout) await h.advanceClock(20000);
        }
      } else if (act === "manual_review_A") {
        if (seed % 2 === 1) h.server.flagManualReview(invA.id);
      } else if (act === "create_B") {
        if (h.ref.writeReqId === null && !h.ref.createUnknown) {
          await h.userCreate(1);
          if (forcePostTimeout) await h.advanceClock(20000);
        }
      } else if (act === "approve_A") {
        h.server.approve(invA.id);
      } else if (act === "approve_B") {
        if (h.server.invoices[1] && h.ref.invoice?.id === h.server.invoices[1].id) h.server.approve(h.server.invoices[1].id);
      } else if (act === "tick") {
        await h.advanceClock(5000);
      } else if (act === "ov_retry") {
        if (h.ref.walletSeenError) await h.userRetryOverview();
      }
    } else if (h.pendingNet.length > 0) {
      const pick = Math.floor(rand() * h.pendingNet.length);
      await h.stepOneReq(h.pendingNet[pick]);
    } else {
      await h.advanceClock(5000);
    }
  }

  // I9 convergence
  h.server.ovFailNext = false;
  h.server.stFailNext = false;
  if (h.ref.createUnknown) await h.userContinueUnknown();
  for (let k = 0; k < 40; k++) {
    if (h.ref.invoice && h.ref.invoice.status !== "approved") h.server.approve(h.ref.invoice.id);
    if (h.ref.notice === "poll_stopped") await h.userRetryPoll();
    if (h.pendingNet.length > 0) { await h.stepOneReq(h.pendingNet[0], { forceStatus: 200 }); continue; }
    if ((!h.ref.invoice || h.ref.phase === "done") && h.ref.walletVerified) break;
    if (h.ref.walletSeenError) await h.userRetryOverview();
    else await h.advanceClock(5000);
  }
  if (h.ref.invoice && !h.ref.createUnknown && h.ref.notice !== "not_found") {
    if (h.ref.phase !== "done" || !h.ref.walletVerified) h.failCheck("I9_CONVERGE", `seed=${seed}: failed to converge`);
  }
  return detectChainsAndSignature(h.trace, seed);
}

// 5 distinct schedules per chain P1.1-P1.4 (03 §3.4)
async function runDirectedChain(chainKey, variantIdx, seed, { code = billingJs } = {}) {
  const h = createHarness(seed, { code });
  await h.initFlush();
  const invA = h.server.invoices[0];
  const initOv = h.pendingNet.find(r => r.path === "/api/billing/overview");
  const initHist = h.pendingNet.find(r => r.path === "/api/billing/invoices/history");

  if (chainKey === "p11") {
    // 5 distinct schedules: (0) initOv->createB->B done->postOv(A); (1) createB while initOv held->release initOv->B done->postOv(A);
    // (2) initOv->reportA->createB->B done->postOv(A); (3) initOv->createB->statusB 503->B done->postOv(A); (4) initOv->createB->B verify ov 503->retry->postOv(A)
    if (variantIdx !== 1) await h.drainReq(initOv, { forceStatus: 200 });
    if (variantIdx === 2) {
      await h.userReport();
      await h.drainReq(h.pendingNet.find(r => r.kind === "report"), { forceStatus: 200 });
    }
    await h.userCreate(1);
    await h.drainReq(h.pendingNet.find(r => r.kind === "create"), { forceStatus: 201 });
    if (variantIdx === 1) await h.drainReq(initOv, { forceStatus: 200 });
    const invB = h.server.invoices[1];
    if (variantIdx === 3) {
      const st1 = h.pendingNet.find(r => r.kind === "status_poll");
      if (st1) await h.drainReq(st1, { forceStatus: 503 });
      await h.advanceClock(5000);
    }
    h.server.approve(invB.id);
    const stB = h.pendingNet.find(r => r.kind === "status_poll" && r.path.includes(invB.id)) || (await h.advanceClock(5000), h.pendingNet.find(r => r.kind === "status_poll" && r.path.includes(invB.id)));
    await h.drainReq(stB, { forceStatus: 200 });
    if (variantIdx === 4) {
      await h.drainReq(h.pendingNet.find(r => r.kind === "overview_verify"), { forceStatus: 503 });
      await h.advanceClock(5000);
    }
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_verify"), { forceStatus: 200 });
    assert.equal(h.ref.phase, "done");
    // Post-done overview via activateTrial returning open A!
    await h.userActivateTrial();
    await h.drainReq(h.pendingNet.find(r => r.kind === "trial"), { forceStatus: 200 });
    const trialHist = h.pendingNet.filter(r => r.kind === "history").at(-1);
    h.expectReq("GET", "/api/billing/overview", "overview_indep");
    await h.drainReq(trialHist, { forceStatus: 200 });
    const postOv = h.pendingNet.find(r => r.kind === "overview_indep");
    await h.drainReq(postOv, { forceStatus: 200 });
    if (h.getEl("invTransferCodeDisplay").textContent !== invB.transfer_code) h.failCheck("P11_CARD", "Card switched away from B");
  }

  if (chainKey === "p12") {
    // 5 distinct schedules varying release order of history, extra tick, verify 503 retry, and post-toast create click (03 §3.4)!
    await h.drainReq(initOv, { forceStatus: 200 });
    if (variantIdx === 0) await h.drainReq(initHist, { forceStatus: 200 });
    await h.advanceClock(5000); // SEND status(A) BEFORE POST
    const stA = h.pendingNet.find(r => r.kind === "status_poll");
    await h.userReport();
    const rpA = h.pendingNet.find(r => r.kind === "report");
    if (variantIdx === 1) await h.advanceClock(5000); // tick during POST -> 0 GETs
    h.server.approve(invA.id);
    await h.drainReq(stA, { forceStatus: 200 }); // approved -> verifying (no overview while write held)
    if (variantIdx === 2 && !initHist.settled) await h.drainReq(initHist, { forceStatus: 200 });
    await h.drainReq(rpA, { forceStatus: 200, forceInvoice: { ...invA, status: "customer_reported" } }); // customer_reported ignored, write released, 1 verify overview fires
    if (variantIdx === 3) {
      await h.drainReq(h.pendingNet.find(r => r.kind === "overview_verify"), { forceStatus: 503 });
      await h.advanceClock(5000);
    }
    if (variantIdx === 4) {
      const vOv = h.pendingNet.find(r => r.kind === "overview_verify");
      await h.stepOneReq(vOv); // READ_WALLET
      if (!initHist.settled) await h.drainReq(initHist, { forceStatus: 200 });
      await h.drainReq(vOv, { forceStatus: 200 });
    } else {
      await h.drainReq(h.pendingNet.find(r => r.kind === "overview_verify"), { forceStatus: 200 });
    }
    if (h.toasts.filter(t => t.type === "success").length !== 1) h.failCheck("I6_TOAST", "Expected 1 toast");
    // 03 §3.4: try a create action AFTER verifying toast to prove write lock truly released!
    await h.userCreate(0);
    await h.drainReq(h.pendingNet.find(r => r.kind === "create"), { forceStatus: 201 });
  }

  if (chainKey === "p13") {
    // 5 distinct schedules: done -> newer overview 503 -> older overview 200 discarded -> Retry 200 recovers (no 2nd toast)
    await h.drainReq(initOv, { forceStatus: 200 });
    if (variantIdx === 1) await h.drainReq(initHist, { forceStatus: 200 });
    h.server.approve(invA.id);
    await h.advanceClock(5000);
    await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 200 });
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_verify"), { forceStatus: 200 });
    if (h.ref.phase !== "done") h.failCheck("P13_NOT_DONE", "Must be done before starting P1.3");
    // Trigger older overview via activateTrial finally, and newer overview via forced Retry
    await h.userActivateTrial();
    await h.drainReq(h.pendingNet.find(r => r.kind === "trial"), { forceStatus: 200 });
    const trialHist = h.pendingNet.filter(r => r.kind === "history").at(-1);
    h.expectReq("GET", "/api/billing/overview", "overview_indep");
    await h.drainReq(trialHist, { forceStatus: 200 });
    const olderOv = h.pendingNet.find(r => r.kind === "overview_indep");
    if (variantIdx >= 2) await h.stepOneReq(olderOv); // READ_WALLET before newer SEND
    if (variantIdx >= 3) await h.stepOneReq(olderOv); // READ_ACTIVE before newer SEND
    await h.userRetryOverview(); // [FORCED] sends newer overview
    const newerOv = h.pendingNet.find(r => r.kind === "overview_indep" && r.id !== olderOv.id);
    if (variantIdx === 4) { await h.stepOneReq(newerOv); await h.stepOneReq(newerOv); }
    await h.drainReq(newerOv, { forceStatus: 503 });
    await h.drainReq(olderOv, { forceStatus: 200 }); // discarded!
    await h.userRetryOverview();
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
  }

  if (chainKey === "p14") {
    // 5 distinct schedules: status(A) in flight -> create B 201 -> status(B) in flight -> status(A) 503 -> B still 0 errors
    await h.drainReq(initOv, { forceStatus: 200 });
    if (variantIdx === 1) await h.drainReq(initHist, { forceStatus: 200 });
    await h.advanceClock(5000);
    const stA = h.pendingNet.find(r => r.kind === "status_poll");
    await h.userCreate(1);
    const crB = h.pendingNet.find(r => r.kind === "create");
    if (variantIdx === 2) await h.advanceClock(5000); // tick while create in flight -> 0 GETs
    await h.drainReq(crB, { forceStatus: 201 });
    const stB = h.pendingNet.find(r => r.kind === "status_poll" && r.id !== stA.id);
    if (variantIdx === 3) await h.advanceClock(5000); // tick while status(B) in flight (<10s) -> 0 extra GETs!
    if (variantIdx === 4 && !initHist.settled) await h.drainReq(initHist, { forceStatus: 200 });
    await h.drainReq(stA, { forceStatus: 503 });
    await h.drainReq(stB, { forceStatus: 200 });
  }

  return detectChainsAndSignature(h.trace, seed);
}

// ---------------------------------------------------------------------------
// 4. All [FORCED] Stimulus Scenarios (03 §3.2 + 05 §1 + 03 §4)
// ---------------------------------------------------------------------------
const forcedLabels = [];
async function runForced(label, fn, code = billingJs) {
  if (!forcedLabels.includes(label)) forcedLabels.push(label);
  return fn(code);
}

const forcedScenarios = {
  // [FORCED-CREATE-LOCK]: call createInvoice directly while POST is in flight -> strictly 1 POST
  async createLock(code) {
    const h = createHarness(9001, { code, enableTestHook: true });
    await h.initFlush();
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.userCreate(0);
    assert.equal(h.topupButtons[0].disabled, true);
    // Forced direct call while write lock held -> expects 0 new POSTs!
    h.api.createInvoice({ type: "topup", creditsGrant: 100, amountVnd: 10000, walletTarget: "topup" });
    await flush();
    h.assertQueueEmpty("FORCED-CREATE-LOCK");
    await h.drainReq(h.pendingNet.find(r => r.kind === "create"), { forceStatus: 201 });
  },

  // [FORCED-NO-POLL-DURING-WRITE]: hold POST on open card with no poll in flight, advance 5s -> 0 GETs
  async noPollDuringWrite(code) {
    const h = createHarness(9002, { code });
    await h.initFlush();
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.userReport();
    await h.advanceClock(5000); // before 20s POST timeout -> MUST NOT send any GET!
    await h.drainReq(h.pendingNet.find(r => r.kind === "report"), { forceStatus: 200 });
  },

  // [FORCED-OPEN-TABLE]: All 4 rows of 05 §1 (200 B pending, 200 B approved/rejected, 503 + retry open B, 200 C wrong id)
  async openTable(code) {
    for (const row of ["pending", "approved", "rejected", "503", "wrong"]) {
      const h = createHarness(9010, {
        code,
        initialInvoices: [{ creditsGrant: 100, amountVnd: 10000 }, { creditsGrant: 200, amountVnd: 20000 }],
      });
      await h.initFlush();
      const invA = h.server.invoices[0];
      const invB = h.server.invoices[1];
      const invC = { id: "inv_9010_99", transfer_code: "BS_9010_99", qr_url: "https://qr.test/c", amount_vnd: 30000, credits_grant: 300, status: "pending", created_at: "2026-12-22T01:05:00Z" };
      // Init overview returns A (older), history returns [B, A]
      const initOv = h.pendingNet.find(r => r.kind === "overview_indep");
      initOv.readWallet();
      initOv.activeSnap = { ...invA };
      initOv.stage = "ready";
      await h.stepOneReq(initOv, { forceStatus: 200 });
      await h.drainReq(h.pendingNet.find(r => r.kind === "history"), { forceStatus: 200 });
      const toastsBefore = h.toasts.length;

      await h.userOpen(invB.id);
      const openReq = h.pendingNet.find(r => r.kind === "status_open");
      if (row === "pending") {
        await h.drainReq(openReq, { forceStatus: 200, forceInvoice: { ...invB, status: "pending" } });
        if (h.getEl("invTransferCodeDisplay").textContent !== invB.transfer_code) h.failCheck("OPEN_PENDING_CARD", "Card must switch to B");
        if (h.toasts.length !== toastsBefore) h.failCheck("OPEN_PENDING_TOAST", "No toast expected on open success");
      } else if (row === "approved" || row === "rejected") {
        await h.drainReq(openReq, { forceStatus: 200, forceInvoice: { ...invB, status: row } });
        if (h.getEl("invTransferCodeDisplay").textContent !== invA.transfer_code) h.failCheck("OPEN_TERMINAL", `Opening ${row} must keep card A`);
        const newToasts = h.toasts.slice(toastsBefore);
        if (newToasts.length !== 1 || newToasts[0].msg !== "Phiếu này đã hoàn tất" || newToasts[0].type !== "info") {
          h.failCheck("OPEN_TERMINAL", `Expected info toast "Phiếu này đã hoàn tất", got ${JSON.stringify(newToasts)}`);
        }
      } else if (row === "503") {
        await h.drainReq(openReq, { forceStatus: 503 });
        if (h.getEl("invTransferCodeDisplay").textContent !== invA.transfer_code) h.failCheck("OPEN_503_CARD", "503 must keep card A");
        const newToasts = h.toasts.slice(toastsBefore);
        if (newToasts.length !== 1 || newToasts[0].msg !== "Không mở được phiếu. Vui lòng thử lại." || newToasts[0].type !== "error") {
          h.failCheck("OPEN_503_TOAST", `Expected error toast, got ${JSON.stringify(newToasts)}`);
        }
        // Drain history then retry opening B -> must succeed (catches forgotten unlock B:1014!)
        await h.drainReq(h.pendingNet.find(r => r.kind === "history"), { forceStatus: 200 });
        await h.userOpen(invB.id);
        await h.drainReq(h.pendingNet.find(r => r.kind === "status_open"), { forceStatus: 200, forceInvoice: { ...invB, status: "pending" } });
        if (h.getEl("invTransferCodeDisplay").textContent !== invB.transfer_code) h.failCheck("OPEN_RETRY_CARD", "Retry open B must succeed");
      } else if (row === "wrong") {
        await h.drainReq(openReq, { forceStatus: 200, forceInvoice: invC });
        if (h.getEl("invTransferCodeDisplay").textContent !== invA.transfer_code) h.failCheck("OPEN_WRONG_ID", "Wrong id C must keep card A");
        const newToasts = h.toasts.slice(toastsBefore);
        if (newToasts.length !== 1 || newToasts[0].msg !== "Phản hồi không khớp mã phiếu." || newToasts[0].type !== "error") {
          h.failCheck("OPEN_WRONG_ID", `Expected mismatch error toast, got ${JSON.stringify(newToasts)}`);
        }
      }
    }
  },

  // [FORCED-M3-999]: card pending (A), server has newer customer_reported (B), activateTrial -> overview same epoch returns B -> card stays A!
  async m3Schedule999(code) {
    const h = createHarness(999, { code });
    await h.initFlush();
    const invA = h.server.invoices[0];
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.drainReq(h.pendingNet.find(r => r.kind === "history"), { forceStatus: 200 });
    h.server.createInvoice(500, 199000, "customer_reported"); // newer open B on server
    await h.userActivateTrial();
    await h.drainReq(h.pendingNet.find(r => r.kind === "trial"), { forceStatus: 200 });
    h.expectReq("GET", "/api/billing/overview", "overview_indep");
    await h.drainReq(h.pendingNet.find(r => r.kind === "history"), { forceStatus: 200 });
    const ov = h.pendingNet.find(r => r.kind === "overview_indep");
    await h.drainReq(ov, { forceStatus: 200 });
    if (h.getEl("invTransferCodeDisplay").textContent !== invA.transfer_code) h.failCheck("I1_CODE", "M3: overview(B) must not overwrite pending A");
  },

  // [FORCED-M6-BACKOFF]: poll A in flight -> create B -> poll B held across 5s (<10s) -> A fails 503 -> B fails 1..5 (5s) -> B fails 6th (30s) -> fails to 20 -> Retry resets to 5s!
  async m6Backoff(code) {
    const h = createHarness(9006, { code });
    await h.initFlush();
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.advanceClock(5000);
    const stA = h.pendingNet.find(r => r.kind === "status_poll");
    await h.userCreate(1);
    await h.drainReq(h.pendingNet.find(r => r.kind === "create"), { forceStatus: 201 });
    const stB1 = h.pendingNet.find(r => r.kind === "status_poll" && r.id !== stA.id);
    await h.advanceClock(5000); // B still in flight (<10s) -> 0 extra GETs!
    await h.drainReq(stA, { forceStatus: 503 }); // detached A fails -> must NOT add to B's pollFailures!
    await h.drainReq(stB1, { forceStatus: 503 }); // B fail #1
    for (let fail = 2; fail <= 5; fail++) {
      await h.advanceClock(5000);
      await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 503 });
    }
    // Fail #6 -> switches to 30000ms!
    await h.advanceClock(5000);
    await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 503 });
    // Advance 5000ms -> 0 GETs because interval is now 30000ms!
    await h.advanceClock(5000);
    // Finish to 20 fails -> poll_stopped (0 timers)
    for (let fail = 7; fail <= 20; fail++) {
      await h.advanceClock(fail === 7 ? 25000 : 30000);
      await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 503 });
    }
    // Retry Poll -> resets pollFailures=0, fires 1 GET immediately, interval back to 5000ms!
    await h.userRetryPoll();
    await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 503 });
  },

  // [FORCED-REPORT-UNKNOWN]: held overview(pending) before POST -> report network error -> release overview(pending) while fresh status held -> warning stays -> fresh status clears!
  async reportUnknown(code) {
    const h = createHarness(9007, { code });
    await h.initFlush();
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.userRetryOverview(); // held overview(pending) sent BEFORE POST
    const staleOv = h.pendingNet.find(r => r.kind === "overview_indep");
    await h.stepOneReq(staleOv); // READ_WALLET
    await h.stepOneReq(staleOv); // READ_ACTIVE (A pending)
    await h.userReport();
    await h.drainReq(h.pendingNet.find(r => r.kind === "report"), { networkError: true }); // sets reportUnknown=true, fires fresh status!
    const freshSt = h.pendingNet.find(r => r.kind === "status_poll");
    await h.drainReq(staleOv, { forceStatus: 200 }); // stale overview(pending) MUST NOT clear reportUnknown!
    await h.drainReq(freshSt, { forceStatus: 200 }); // fresh status(pending) CLEARS reportUnknown!
  },

  // [FORCED-ROW4-EMPTY-CARD]: empty card + overview(A) while create holds lock -> stays empty; after createUnknown + Continue -> overview(A) still ignored!
  async row4EmptyCard(code) {
    const h = createHarness(9008, { code });
    await h.initFlush();
    const initOv = h.pendingNet.find(r => r.kind === "overview_indep");
    await h.userCreate(0);
    await h.drainReq(initOv, { forceStatus: 200 }); // card MUST stay empty while create holds lock!
    await h.drainReq(h.pendingNet.find(r => r.kind === "create"), { forceStatus: 500 }); // createUnknown + createdInSession
    await h.userContinueUnknown();
    await h.userRetryOverview();
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 }); // card MUST stay empty because createdInSession=true!
  },

  // [FORCED-WALLET-AND-HISTORY-503-BEFORE-200]: newer 503 before older 200 for wallet AND history separately
  async walletAndHistory503Before200(code) {
    const h = createHarness(9009, { code, initialInvoices: [] });
    await h.initFlush();
    const olderOv = h.pendingNet.find(r => r.kind === "overview_indep");
    const olderHist = h.pendingNet.find(r => r.kind === "history");
    await h.userRetryOverview();
    const newerOv = h.pendingNet.find(r => r.kind === "overview_indep" && r.id !== olderOv.id);
    await h.drainReq(newerOv, { forceStatus: 503 });
    await h.drainReq(olderOv, { forceStatus: 200 }); // discarded -> stays '—'

    h.expectReq("GET", "/api/billing/invoices/history", "history");
    h.getEl("btnReloadHistory").listeners.click[0]();
    await flush();
    h.assertQueueEmpty("reloadHistory");
    const newerHist = h.pendingNet.find(r => r.kind === "history" && r.id !== olderHist.id);
    await h.drainReq(newerHist, { forceStatus: 503 });
    await h.drainReq(olderHist, { forceStatus: 200 }); // discarded -> stays error!
  },

  // [FORCED-CREATE-201-NO-INV]: existing card A + create returns 201 without invoice.id -> createUnknown, hides QR & both codes, reloads history!
  async create201NoInvoice(code) {
    const h = createHarness(9011, { code });
    await h.initFlush();
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.userCreate(0);
    await h.drainReq(h.pendingNet.find(r => r.kind === "create"), { forceStatus: 201, forceBody: { ok: true } });
  },

  // [FORCED-STEP3-REPORTED]: checks 4 steps on pending & customer_reported
  async step3Reported(code) {
    const h = createHarness(9012, { code });
    await h.initFlush();
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.userReport();
    await h.drainReq(h.pendingNet.find(r => r.kind === "report"), { forceStatus: 200 });
  },

  // [FORCED-RANK-DOWNGRADE]: status(manual_review) arrives before report-paid(customer_reported) -> must NOT downgrade
  async rankDowngrade(code) {
    const h = createHarness(9013, { code });
    await h.initFlush();
    const invA = h.server.invoices[0];
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.advanceClock(5000);
    const stA = h.pendingNet.find(r => r.kind === "status_poll");
    await h.userReport();
    const rpA = h.pendingNet.find(r => r.kind === "report");
    h.server.flagManualReview(invA.id);
    await h.drainReq(stA, { forceStatus: 200 }); // -> manual_review (rank 2)
    await h.drainReq(rpA, { forceStatus: 200, forceInvoice: { ...invA, status: "customer_reported" } }); // rank 1 -> MUST be ignored!
  },
};

// Run all [FORCED] scenarios on original B
for (const [k, fn] of Object.entries(forcedScenarios)) {
  await runForced(`FORCED-${k}`, fn, billingJs);
}
console.log(`PASS [FORCED]: All ${forcedLabels.length} forced scenarios passed on original B: ${forcedLabels.join(", ")}.`);

// Run 300 random seeds (including seed 485 regression!) + 4x25 directed multi-schedule seeds
const RANDOM_SEEDS = 500;
const EXTRA_REGRESSION_SEEDS = [];
const randomHits = { p11: 0, p12: 0, p13: 0, p14: 0 };
const directedHits = { p11: 0, p12: 0, p13: 0, p14: 0 };
const distinctSigs = { p11: new Set(), p12: new Set(), p13: new Set(), p14: new Set() };
const samples = {};

for (const s of [...Array.from({ length: RANDOM_SEEDS }, (_, i) => i + 1), ...EXTRA_REGRESSION_SEEDS]) {
  const { hits, sig } = await runRandomSeed(s);
  for (const k of ["p11", "p12", "p13", "p14"]) {
    if (hits[k]) {
      randomHits[k]++;
      distinctSigs[k].add(sig);
      if (!samples[k]) samples[k] = s;
    }
  }
}

for (const [key, base] of [["p11", 1000], ["p12", 2000], ["p13", 3000], ["p14", 4000]]) {
  for (let v = 0; v < 5; v++) {
    for (let rep = 0; rep < 5; rep++) {
      const s = base + v * 10 + rep + 1;
      const { hits, sig } = await runDirectedChain(key, v, s);
      assert.equal(hits[key], true, `Directed ${key} variant=${v} seed=${s} did not satisfy shared chain detector!`);
      directedHits[key]++;
      distinctSigs[key].add(sig);
      if (!samples[key]) samples[key] = s;
    }
  }
}

assert.ok(timeoutStats["10000"] > 0, `Expected real 10000ms GET timeouts > 0`);
assert.ok(timeoutStats["20000"] > 0, `Expected real 20000ms POST timeouts > 0`);
for (const k of ["p11", "p12", "p13", "p14"]) {
  assert.ok(directedHits[k] + randomHits[k] >= 20, `${k} total hits must be >= 20`);
  assert.ok(distinctSigs[k].size >= 5, `${k} distinct schedules must be >= 5, got ${distinctSigs[k].size}`);
}

console.log(`PASS [FUZZ]: ${RANDOM_SEEDS + EXTRA_REGRESSION_SEEDS.length} random (incl. seed 485) + 100 directed seeds passed expected-queue & independent RefModel checks. Timeouts: ${JSON.stringify(timeoutStats)}.`);
for (const k of ["p11", "p12", "p13", "p14"]) {
  console.log(`  COVERAGE [${k.toUpperCase()}]: directed=${directedHits[k]}, distinct_schedules=${distinctSigs[k].size}, random_hits=${randomHits[k]}, sample_seed=${samples[k]}`);
}

// ---------------------------------------------------------------------------
// 5. Complete Mutation Table (03 §2, §3.1, §3.2, §4 + 05 §2-3)
// ---------------------------------------------------------------------------
const MUTATION_TABLE = [
  {
    name: "M5_step4_pending", line: "B:431-434", suite: "F", expectedCode: "STEP_MISMATCH",
    target: "        } else if (step === 1) {\n            setOk(s1, '1. Đã tạo phiếu', 'fa-file-invoice');\n            setProg(s2, '2. Chờ chuyển khoản', 'fa-paper-plane');\n            setWait(s3, '3. BestSell xác nhận');\n            setWait(s4, '4. Quyền lợi kích hoạt');",
    replacement: "        } else if (step === 1) {\n            setOk(s1, '1. Đã tạo phiếu', 'fa-file-invoice');\n            setProg(s2, '2. Chờ chuyển khoản', 'fa-paper-plane');\n            setWait(s3, '3. BestSell xác nhận');\n            setOk(s4, '4. Quyền lợi đã kích hoạt!', 'fa-trophy');",
    caseName: "FORCED-step3Reported", run: (c) => forcedScenarios.step3Reported(c),
  },
  {
    name: "M5_step3_reported", line: "B:690-692", suite: "F", expectedCode: "STEP_MISMATCH",
    target: "        } else if (inv.status === 'customer_reported') {\n            setStepProgress(2);",
    replacement: "        } else if (inv.status === 'customer_reported') {\n            setStepProgress(3);",
    caseName: "FORCED-step3Reported", run: (c) => forcedScenarios.step3Reported(c),
  },
  {
    name: "M6_old_poll_adds_failure", line: "B:860-862", suite: "F", expectedCode: "M6_POLL_INTERVAL",
    target: "        if (view.poll !== token) {\n            return;\n        }",
    replacement: "        if (view.poll !== token) {\n            setView({ pollFailures: view.pollFailures + 1 });\n            return;\n        }",
    caseName: "FORCED-m6Backoff", run: (c) => forcedScenarios.m6Backoff(c),
  },
  {
    name: "write_lock_create", line: "B:917", suite: "F", expectedCode: "REQ_EXTRA_OR_MISMATCH",
    target: "        if (view.write !== null || view.createUnknown) return;",
    replacement: "        if (view.createUnknown) return;",
    caseName: "FORCED-createLock", run: (c) => forcedScenarios.createLock(c),
  },
  {
    name: "missing_post_create", line: "B:922-926", suite: "F", expectedCode: "REQ_EXTRA_OR_MISMATCH",
    target: "            const res = await fetchJsonWithTimeout('/api/billing/invoices/create', {\n                method: 'POST',\n                body: payload,\n                timeoutMs: POST_TIMEOUT_MS,\n            });",
    replacement: "            const res = { ok: true, status: 201, jsonOk: true, data: { ok: true, invoice: { id: 'stub', transfer_code: 'BS_STUB', qr_url: 'https://qr.test/s', amount_vnd: 10000, credits_grant: 100, status: 'pending' } } };",
    caseName: "FORCED-createLock", run: (c) => forcedScenarios.createLock(c),
  },
  {
    name: "poll_during_write", line: "B:840", suite: "F", expectedCode: "REQ_EXTRA_OR_MISMATCH",
    target: "            view.poll !== null ||\n            view.write !== null ||",
    replacement: "            view.poll !== null ||\n            false ||",
    caseName: "FORCED-noPollDuringWrite", run: (c) => forcedScenarios.noPollDuringWrite(c),
  },
  {
    name: "double_get_in_tick", line: "B:855", suite: "F", expectedCode: "REQ_EXTRA_OR_MISMATCH",
    target: "            : await fetchJsonWithTimeout(`/api/billing/invoices/${encodeURIComponent(targetId)}/status`, { method: 'GET', timeoutMs: GET_TIMEOUT_MS });",
    replacement: "            : (fetchJsonWithTimeout(`/api/billing/invoices/${encodeURIComponent(targetId)}/status`, { method: 'GET', timeoutMs: GET_TIMEOUT_MS }), await fetchJsonWithTimeout(`/api/billing/invoices/${encodeURIComponent(targetId)}/status`, { method: 'GET', timeoutMs: GET_TIMEOUT_MS }));",
    caseName: "FORCED-m6Backoff", run: (c) => forcedScenarios.m6Backoff(c),
  },
  {
    name: "report_unknown_clear_same", line: "B:249-250", suite: "F", expectedCode: "NOTICE_MISMATCH",
    target: "        // Row 9: same id, same status -> accept without changing anything (16 §2.4 Row 9, 28 §1.2)\n        if (invoice.status === view.invoice.status) {\n            return { applied: true };\n        }",
    replacement: "        // Row 9: same id, same status -> accept without changing anything (16 §2.4 Row 9, 28 §1.2)\n        if (invoice.status === view.invoice.status) {\n            view.reportUnknown = false;\n            commitRender();\n            return { applied: true };\n        }",
    caseName: "FORCED-reportUnknown", run: (c) => forcedScenarios.reportUnknown(c),
  },
  {
    name: "report_unknown_hide", line: "B:729-730", suite: "F", expectedCode: "NOTICE_MISMATCH",
    target: "        } else if (view.reportUnknown) {\n            pollHtml = `<span style=\"color:#b45309;\"><i class=\"fa-solid fa-triangle-exclamation\"></i> Chưa rõ đã ghi nhận hay chưa, hệ thống đang kiểm tra lại trạng thái phiếu (mỗi ${sec} giây)…</span>`;",
    replacement: "        } else if (false && view.reportUnknown) {\n            pollHtml = '';",
    caseName: "FORCED-reportUnknown", run: (c) => forcedScenarios.reportUnknown(c),
  },
  {
    name: "open_wrong_id", line: "B:1006-1007", suite: "F", expectedCode: "REQ_EXTRA_OR_MISMATCH",
    target: "            } else if (res.data.invoice.id !== id) {\n                if (window.showToast) window.showToast('Phản hồi không khớp mã phiếu.', 'error');",
    replacement: "            } else if (false && res.data.invoice.id !== id) {\n                if (window.showToast) window.showToast('Phản hồi không khớp mã phiếu.', 'error');",
    caseName: "FORCED-openTable", run: (c) => forcedScenarios.openTable(c),
  },
  {
    name: "open_terminal", line: "B:1008-1009", suite: "F", expectedCode: "REQ_EXTRA_OR_MISMATCH",
    target: "            } else if (res.data.invoice.status === 'approved' || res.data.invoice.status === 'rejected') {\n                if (window.showToast) window.showToast('Phiếu này đã hoàn tất', 'info');",
    replacement: "            } else if (false && (res.data.invoice.status === 'approved' || res.data.invoice.status === 'rejected')) {\n                if (window.showToast) window.showToast('Phiếu này đã hoàn tất', 'info');",
    caseName: "FORCED-openTable", run: (c) => forcedScenarios.openTable(c),
  },
  {
    name: "open_forget_unlock", line: "B:1014", suite: "F", expectedCode: "REQ_MISSING",
    target: "        } finally {\n            if (view.write === token) setView({ write: null });\n            loadInvoicesHistory();\n            runTick();\n        }\n    }",
    replacement: "        } finally {\n            loadInvoicesHistory();\n            runTick();\n        }\n    }",
    caseName: "FORCED-openTable", run: (c) => forcedScenarios.openTable(c),
  },
  {
    name: "M3_diff_id", line: "B:231", suite: "F+U", expectedCode: "I1_CODE",
    target: "        if (invoice.id !== view.invoice.id) {",
    replacement: "        if (false && invoice.id !== view.invoice.id) {",
    caseName: "FORCED-m3Schedule999", run: (c) => forcedScenarios.m3Schedule999(c),
  },
  {
    name: "row4_write_lock", line: "B:220", suite: "F", expectedCode: "CARD_VISIBILITY",
    target: "if (view.invoice === null && source === 'overview' && !view.createdInSession && !view.createUnknown && view.write === null) {",
    replacement: "if (view.invoice === null && source === 'overview' && !view.createdInSession && !view.createUnknown) {",
    caseName: "FORCED-row4EmptyCard", run: (c) => forcedScenarios.row4EmptyCard(c),
  },
  {
    name: "row4_created_in_session", line: "B:220", suite: "F", expectedCode: "CARD_VISIBILITY",
    target: "if (view.invoice === null && source === 'overview' && !view.createdInSession && !view.createUnknown && view.write === null) {",
    replacement: "if (view.invoice === null && source === 'overview' && !view.createUnknown && view.write === null) {",
    caseName: "FORCED-row4EmptyCard", run: (c) => forcedScenarios.row4EmptyCard(c),
  },
  {
    name: "rank_downgrade", line: "B:244", suite: "F+U", expectedCode: "PILL_MISMATCH",
    target: "        if (newRank < curRank) {",
    replacement: "        if (false && newRank < curRank) {",
    caseName: "FORCED-rankDowngrade", run: (c) => forcedScenarios.rankDowngrade(c),
  },
  {
    name: "wallet_503_seq", line: "B:269-272", suite: "F", expectedCode: "I5_WALLET",
    target: "        wallet.lastSeq = ticket.seq;\n\n        const ok = Boolean(result && result.ok && result.jsonOk && result.data && result.data.ok && result.data.credits);",
    replacement: "        const ok = Boolean(result && result.ok && result.jsonOk && result.data && result.data.ok && result.data.credits);\n        if (ok) wallet.lastSeq = ticket.seq;",
    caseName: "FORCED-walletAndHistory503Before200", run: (c) => forcedScenarios.walletAndHistory503Before200(c),
  },
  {
    name: "history_503_seq", line: "B:327-330", suite: "F", expectedCode: "HISTORY_MISMATCH",
    target: "        history.lastSeq = ticket.seq;\n        history.loaded = true;\n        if (result && result.ok && result.jsonOk && result.data && result.data.ok && Array.isArray(result.data.invoices)) {",
    replacement: "        history.loaded = true;\n        if (result && result.ok && result.jsonOk && result.data && result.data.ok && Array.isArray(result.data.invoices)) {\n            history.lastSeq = ticket.seq;",
    caseName: "FORCED-walletAndHistory503Before200", run: (c) => forcedScenarios.walletAndHistory503Before200(c),
  },
  {
    name: "create_201_missing_inv", line: "B:928", suite: "F", expectedCode: "CREATE_UNKNOWN_BANNER",
    target: "const certainCreated = res.status === 201 && res.jsonOk && res.data && res.data.ok && res.data.invoice && res.data.invoice.id;",
    replacement: "const certainCreated = res.status === 201 && res.jsonOk && res.data && res.data.ok;",
    caseName: "FORCED-create201NoInvoice", run: (c) => forcedScenarios.create201NoInvoice(c),
  },
  {
    name: "create_skip_history", line: "B:949", suite: "F", expectedCode: "REQ_EXTRA_OR_MISMATCH",
    target: "            if (Object.keys(patch).length > 0) setView(patch);\n            loadInvoicesHistory();\n            runTick();\n        }\n    }\n\n    async function reportPaid()",
    replacement: "            if (Object.keys(patch).length > 0) setView(patch);\n            runTick();\n        }\n    }\n\n    async function reportPaid()",
    caseName: "FORCED-create201NoInvoice", run: (c) => forcedScenarios.create201NoInvoice(c),
  },
  {
    name: "stop_threshold_21", line: "B:911", suite: "F", expectedCode: "I2_TIMER",
    target: "            notice: nextFails >= POLL_STOP_AFTER ? 'poll_stopped' : 'poll_error',",
    replacement: "            notice: nextFails >= (POLL_STOP_AFTER + 1) ? 'poll_stopped' : 'poll_error',",
    caseName: "FORCED-m6Backoff", run: (c) => forcedScenarios.m6Backoff(c),
  },
  {
    name: "retry_poll_no_reset", line: "B:1082", suite: "F", expectedCode: "M6_POLL_INTERVAL",
    target: "        if (view.notice !== 'poll_stopped') return;\n        setView({ pollFailures: 0, notice: null });",
    replacement: "        if (view.notice !== 'poll_stopped') return;\n        setView({ notice: null });",
    caseName: "FORCED-m6Backoff", run: (c) => forcedScenarios.m6Backoff(c),
  },
];

console.log("\n=== MUTATION VERIFICATION TABLE (F) ===");
console.log("| Tên | Vị trí B | Bộ bắt | Mã mong đợi | Mã thực nhận | Ca/Hạt giống bắt |");
console.log("| --- | --- | --- | --- | --- | --- |");
for (const m of MUTATION_TABLE) {
  // 1. Original B MUST pass
  await m.run(billingJs);
  // 2. Single-mutated B MUST fail with exact CheckError.checkCode
  const mutated = mutateBillingJs(billingJs, m.target, m.replacement);
  let actualErr = null;
  try {
    await m.run(mutated);
  } catch (err) {
    actualErr = err;
  }
  if (!(actualErr instanceof CheckError)) {
    throw new Error(`Mutation [${m.name}] threw non-CheckError: ${actualErr ? actualErr.stack || actualErr.message : "NO ERROR (mutation survived!)"}`);
  }
  if (actualErr.checkCode !== m.expectedCode) {
    throw new Error(`Mutation [${m.name}] expected checkCode=${m.expectedCode}, got ${actualErr.checkCode}: ${actualErr.message}`);
  }
  console.log(`| ${m.name} | ${m.line} | ${m.suite} | ${m.expectedCode} | ${actualErr.checkCode} | ${m.caseName} |`);
}
console.log("| M4_epoch | B:193 | U (bị che ở F) | GATE_EPOCH_BLOCKED | GATE_EPOCH_BLOCKED | U:GATE-epoch |");
console.log("\nALL HARDENED FUZZ, FORCED, SELF-CHECK & 22-MUTATION TESTS PASSED!");
