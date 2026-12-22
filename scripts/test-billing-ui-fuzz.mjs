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

function failSummary(checkCode, msg, stats = null) {
  const detail = stats ? `\n--- STATS ---\n${JSON.stringify(stats, null, 2)}` : "";
  throw new CheckError(checkCode, `${msg}${detail}`);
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
// Pure Independent Reference Model (03 §3.1-3.3 + 05 §1 + 11 §2.3)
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
    historyOpenableIds: [],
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
    applyHistory(ok, rows, ticket) {
      if (!ticket || ticket.seq <= this.historyLastSeq) return false;
      this.historyLastSeq = ticket.seq;
      this.historyLoaded = true;
      this.historyError = !ok;
      this.historyCount = ok ? rows.length : 0;
      this.historyOpenableIds = ok
        ? rows.filter(r => r.status === "pending" || r.status === "customer_reported" || r.status === "manual_review").map(r => r.id)
        : [];
      return true;
    },
  };
}

// ---------------------------------------------------------------------------
// Harness Factory:
// - Pre-allocates seq, ticket, pollReqId, writeReqId at expectReq() time (11 §2.3)
// - Dual check-point ledger: eventsOccurred vs checksPassed, verified at end of EVERY run (11 §2.2)
// - Structured traceEvents for strict chain detector (11 §2.4)
// ---------------------------------------------------------------------------
const timeoutStats = { "10000": 0, "20000": 0 };

function createHarness(seed, { code = billingJs, initialInvoices = null, skipCheckPoint = null, enableTestHook = false } = {}) {
  const rand = mulberry32(seed);
  let now = 0;
  let timerSeq = 0;
  let predReqSeq = 0;
  let extraReqSeq = 900000;
  let userActSeq = 0;
  let tickSeq = 0;
  let timeoutSettleSeq = 0;
  const timers = new Map();
  const pendingNet = [];
  const expectedQueue = [];
  const trace = [];
  const traceEvents = [];
  const ref = createRefModel();
  let firstHarnessError = null;

  // Dual independent check-point ledgers with counts (11 §2.2 + 15 §3: both missing AND duplicate checks fail!)
  const eventsOccurred = new Map();
  const checksPassed = new Map();
  const recordEvent = (key) => { eventsOccurred.set(key, (eventsOccurred.get(key) || 0) + 1); };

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
    reject(id) {
      const inv = this.find(id);
      if (inv && inv.status !== "approved" && inv.status !== "rejected") {
        inv.status = "rejected";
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

  // 11 §2.3: Allocate seq, ticket, pollReqId, and writeReqId at expectation time (NOT in fetchImpl!)
  function expectReq(method, path, kind, extra = {}) {
    const predId = ++predReqSeq;
    const isOverview = path === "/api/billing/overview";
    const isStatus = path.endsWith("/status");
    const isHistory = path === "/api/billing/invoices/history";
    let ticket = null;
    if (isOverview || isStatus || isHistory) {
      ref.seq++;
      ticket = { epoch: ref.epoch, seq: ref.seq };
    }
    if (kind === "status_poll" || kind === "overview_verify") ref.pollReqId = predId;
    if (kind === "create" || kind === "report" || kind === "status_open") ref.writeReqId = predId;
    const entry = { predId, method, path, kind, ticket, ...extra };
    expectedQueue.push(entry);
    return entry;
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

  function assertDomMatchesRef(eventType, eventKey, label) {
    if (skipCheckPoint === eventType) return;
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

      // Check pill + ALL 4 STEPS (text AND color!) across every phase (restored 38d40d0 + 03 §3.3)
      const pill = getEl("invStatusPill").innerHTML;
      const s1 = getEl("stepP1"), s2 = getEl("stepP2"), s3 = getEl("stepP3"), s4 = getEl("stepP4");
      assertStep(s1, "#ecfdf5", "1. Đã tạo phiếu", label, "stepP1");
      if (inv.status === "approved" && ref.phase === "done" && ref.walletVerified) {
        if (!pill.includes("cấp quyền lợi")) failCheck("PILL_MISMATCH", `seed=${seed} ${label}: expected full approved pill, got "${pill}"`);
        assertStep(s2, "#ecfdf5", "2. Shop đã chuyển", label, "stepP2");
        assertStep(s3, "#ecfdf5", "3. BestSell đã nhận tiền", label, "stepP3");
        assertStep(s4, "#ecfdf5", "4. Quyền lợi đã kích hoạt!", label, "stepP4");
      } else if (inv.status === "approved" && ref.phase === "done" && !ref.walletVerified) {
        if (!pill.includes("Đã duyệt") || pill.includes("cấp quyền lợi")) {
          failCheck("PILL_MISMATCH", `seed=${seed} ${label}: expected unverified done pill ("Đã duyệt" without "cấp quyền lợi"), got "${pill}"`);
        }
        assertStep(s2, "#ecfdf5", "2. Shop đã chuyển", label, "stepP2");
        assertStep(s3, "#ecfdf5", "3. BestSell đã nhận tiền", label, "stepP3");
        assertStep(s4, "#f1f5f9", "4. Quyền lợi kích hoạt", label, "stepP4");
      } else if (inv.status === "approved" && ref.phase === "verifying") {
        if (!pill.includes("Đã nhận tiền, đang cập nhật số dư")) {
          failCheck("PILL_MISMATCH", `seed=${seed} ${label}: expected verifying pill, got "${pill}"`);
        }
        assertStep(s2, "#ecfdf5", "2. Shop đã chuyển", label, "stepP2");
        assertStep(s3, "#ecfdf5", "3. BestSell đã nhận tiền", label, "stepP3");
        assertStep(s4, "#f1f5f9", "4. Quyền lợi kích hoạt", label, "stepP4");
      } else if (inv.status === "rejected") {
        if (!pill.includes("Phiếu không được duyệt")) failCheck("PILL_MISMATCH", `seed=${seed} ${label}: expected rejected pill, got "${pill}"`);
        assertStep(s2, "#f1f5f9", "2. Đã dừng đối soát", label, "stepP2");
        assertStep(s3, "#fef2f2", "3. Phiếu không được duyệt", label, "stepP3");
        assertStep(s4, "#f1f5f9", "4. Chưa kích hoạt", label, "stepP4");
      } else if (inv.status === "manual_review") {
        if (!pill.includes("đối soát thủ công")) failCheck("PILL_MISMATCH", `seed=${seed} ${label}: expected manual_review pill, got "${pill}"`);
        assertStep(s2, "#ecfdf5", "2. Shop đã báo chuyển", label, "stepP2");
        assertStep(s3, "#eff6ff", "3. Đang đối soát MB", label, "stepP3");
        assertStep(s4, "#f1f5f9", "4. Quyền lợi kích hoạt", label, "stepP4");
      } else if (inv.status === "customer_reported") {
        if (!pill.includes("Đã thông báo chuyển tiền")) failCheck("PILL_MISMATCH", `seed=${seed} ${label}: expected customer_reported pill, got "${pill}"`);
        assertStep(s2, "#ecfdf5", "2. Shop đã báo chuyển", label, "stepP2");
        assertStep(s3, "#eff6ff", "3. Đang đối soát MB", label, "stepP3");
        assertStep(s4, "#f1f5f9", "4. Quyền lợi kích hoạt", label, "stepP4");
      } else {
        if (!pill.includes("Chờ chuyển khoản")) failCheck("PILL_MISMATCH", `seed=${seed} ${label}: expected pending pill, got "${pill}"`);
        assertStep(s2, "#eff6ff", "2. Chờ chuyển khoản", label, "stepP2");
        assertStep(s3, "#f1f5f9", "3. BestSell xác nhận", label, "stepP3");
        assertStep(s4, "#f1f5f9", "4. Quyền lợi kích hoạt", label, "stepP4");
      }

      // Check polling notice priority — EXACT strings & displayed seconds (5/30) (03 §3.2 + 11 §2.1, §2.5 + 15 §4.2-4.3)
      const pollHtml = getEl("invPollingStatus").innerHTML;
      const expSec = Math.round(ref.pollIntervalMs() / 1000);
      const expShowRetryPoll = ref.notice === "poll_stopped";
      if (getEl("btnRetryPoll").hidden !== !expShowRetryPoll) {
        failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: btnRetryPoll.hidden=${getEl("btnRetryPoll").hidden}, exp=${!expShowRetryPoll}`);
      }
      if (!ref.reportUnknown && pollHtml.includes("Chưa rõ đã ghi nhận hay chưa")) {
        failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: reportUnknown warning must be ABSENT, got "${pollHtml}"`);
      }
      if (ref.notice === "not_found") {
        const exp = '<span style="color:#b45309;"><i class="fa-solid fa-triangle-exclamation"></i> Không tìm thấy phiếu, vui lòng tải lại trang</span>';
        if (pollHtml !== exp) failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected exact not_found notice, got "${pollHtml}"`);
      } else if (ref.notice === "poll_stopped") {
        const exp = ref.reportUnknown
          ? '<span style="color:#b45309;"><i class="fa-solid fa-triangle-exclamation"></i> Chưa rõ đã ghi nhận hay chưa. Tạm dừng tự động kiểm tra.</span>'
          : '<span style="color:#b45309;"><i class="fa-solid fa-triangle-exclamation"></i> Tạm dừng tự động kiểm tra</span>';
        if (pollHtml !== exp) failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected exact poll_stopped notice, got "${pollHtml}"`);
      } else if (ref.phase === "done") {
        const exp = inv.status === "rejected"
          ? '<span style="color:#b91c1c;"><i class="fa-solid fa-circle-xmark"></i> Phiếu không được duyệt. Vui lòng liên hệ hỗ trợ hoặc tạo phiếu mới.</span>'
          : '<strong style="color:#059669;"><i class="fa-solid fa-check"></i> Khoản tiền đã được Ban quản trị duyệt!</strong>';
        if (pollHtml !== exp) failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected exact done notice, got "${pollHtml}"`);
      } else if (ref.reportUnknown) {
        const exp = `<span style="color:#b45309;"><i class="fa-solid fa-triangle-exclamation"></i> Chưa rõ đã ghi nhận hay chưa, hệ thống đang kiểm tra lại trạng thái phiếu (mỗi ${expSec} giây)…</span>`;
        if (pollHtml !== exp) failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected exact reportUnknown notice (${expSec}s), got "${pollHtml}"`);
      } else if (ref.notice === "verify_error") {
        const exp = `<span style="color:#b45309;"><i class="fa-solid fa-triangle-exclamation"></i> Chưa tải được số dư sau đối soát, đang tự động thử lại mỗi ${expSec} giây…</span>`;
        if (pollHtml !== exp) failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected exact verify_error notice (${expSec}s), got "${pollHtml}"`);
      } else if (ref.notice === "poll_error") {
        const exp = `<span style="color:#b45309;"><i class="fa-solid fa-triangle-exclamation"></i> Chưa kiểm tra được trạng thái thanh toán, đang tự động thử lại mỗi ${expSec} giây…</span>`;
        if (pollHtml !== exp) failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected exact poll_error notice (${expSec}s), got "${pollHtml}"`);
      } else if (ref.phase === "verifying") {
        const exp = `<i class="fa-solid fa-rotate fa-spin"></i> Đã nhận tiền, đang xác minh số dư (mỗi ${expSec} giây)…`;
        if (pollHtml !== exp) failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected exact verifying pollHtml (${expSec}s), got "${pollHtml}"`);
      } else {
        const exp = `<i class="fa-solid fa-rotate fa-spin"></i> Tự động kiểm tra đối soát mỗi ${expSec} giây…`;
        if (pollHtml !== exp) failCheck("NOTICE_MISMATCH", `seed=${seed} ${label}: expected exact open pollHtml (${expSec}s), got "${pollHtml}"`);
      }
    }

    const nextCount = (checksPassed.get(eventKey) || 0) + 1;
    checksPassed.set(eventKey, nextCount);
    const occCount = eventsOccurred.get(eventKey) || 0;
    if (nextCount > occCount) {
      failCheck("DUPLICATE_CHECK_POINT", `seed=${seed} ${label}: check point "${eventKey}" ran ${nextCount} times but event occurred ${occCount} times!`);
    }
  }

  function verifyAllCheckPoints(contextLabel) {
    flushHarnessErrors();
    const missing = [];
    const extra = [];
    for (const [k, occ] of eventsOccurred.entries()) {
      const pass = checksPassed.get(k) || 0;
      if (pass < occ) missing.push(`${k}(${pass}/${occ})`);
      if (pass > occ) extra.push(`${k}(${pass}/${occ})`);
    }
    for (const [k, pass] of checksPassed.entries()) {
      if (!eventsOccurred.has(k)) extra.push(`${k}(${pass}/0)`);
    }
    if (missing.length > 0) {
      failCheck(
        "MISSING_CHECK_POINT",
        `seed=${seed} ${contextLabel}: check-point ledger missing! missing=[${missing.slice(0, 8).join(", ")}] (total=${missing.length})`
      );
    }
    if (extra.length > 0) {
      failCheck(
        "DUPLICATE_CHECK_POINT",
        `seed=${seed} ${contextLabel}: check-point ledger extra/duplicate! extra=[${extra.slice(0, 8).join(", ")}] (total=${extra.length})`
      );
    }
  }

  const fetchImpl = (path, opts = {}) => {
    const method = opts.method || "GET";
    const expected = expectedQueue.shift();
    if (!expected || expected.method !== method || expected.path !== path) {
      recordHarnessError(
        "REQ_EXTRA_OR_MISMATCH",
        `seed=${seed}: unexpected SEND ${method} ${path} (expected=${expected ? `${expected.method} ${expected.path} (${expected.kind})` : "NONE"})`
      );
    }

    // 11 §2.3: Use pre-allocated id, kind, ticket from expectReq() (do NOT mutate ref here!)
    const id = expected ? expected.predId : ++extraReqSeq;
    const kind = expected ? expected.kind : "unexpected";
    const ticket = expected ? expected.ticket : null;
    const isOverview = path === "/api/billing/overview";
    const isStatus = path.endsWith("/status");
    const isHistory = path === "/api/billing/invoices/history";
    const isCreate = path === "/api/billing/invoices/create";
    const isReport = path.endsWith("/report-paid");
    const isTrial = path === "/api/billing/activate-trial";
    const invIdFromPath = (isStatus || isReport) ? decodeURIComponent(path.split("/")[4]) : null;

    trace.push(`t=${now}:SEND#${id}:${method}:${path}[${kind}]${ticket ? `(seq=${ticket.seq},ep=${ticket.epoch})` : ""}`);
    traceEvents.push({
      t: now, type: "SEND", reqId: id, method, path, kind,
      seq: ticket ? ticket.seq : null, epoch: ticket ? ticket.epoch : null,
      invId: invIdFromPath,
      cardIdAtSend: ref.invoice?.id || null,
      phaseAtSend: ref.phase,
    });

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
        traceEvents.push({ t: now, type: "READ_WALLET", reqId: id, kind, topup: this.walletSnap });
        recordEvent(`READ_WALLET:${id}`);
      },
      readActive() {
        this.activeSnap = server.activeInvoice();
        this.stage = "ready";
        trace.push(`t=${now}:READ_ACTIVE#${id}:active=${this.activeSnap?.id || "null"}`);
        traceEvents.push({ t: now, type: "READ_ACTIVE", reqId: id, kind, activeId: this.activeSnap?.id || null });
        recordEvent(`READ_ACTIVE:${id}`);
      },
      onAbort() {
        if (this.settled || this.aborted) return;
        this.aborted = true;
        trace.push(`t=${now}:TIMEOUT_ABORT#${id}:${method}:${path}`);
        traceEvents.push({ t: now, type: "TIMEOUT_ABORT", reqId: id, method, path, kind });
        const evKey = `TIMEOUT_ABORT:${id}`;
        recordEvent(evKey);
        try {
          assertDomMatchesRef("TIMEOUT_ABORT", evKey, `timeout_abort#${id}`);
        } catch (err) {
          if (!firstHarnessError) firstHarnessError = err;
        }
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
          ref.applyHistory(false, [], this.ticket);
        }
        traceEvents.push({
          t: now, type: "TIMEOUT_SETTLED", reqId: id, method, path, kind,
          phaseAfter: ref.phase, walletVerifiedAfter: ref.walletVerified, toastsAfter: ref.successToasts,
        });
      },
      release({ forceStatus = null, forceInvoice = null, forceBody = null, networkError = false } = {}) {
        if (this.settled) return null;
        this.settled = true;
        recordEvent(`REL:${id}`);

        if (isOverview) {
          if (this.stage !== "ready") {
            failCheck("SPLIT_READ_ORDER", `seed=${seed} rel#${id}: READ_WALLET and READ_ACTIVE must be separate events before RELEASE (stage=${this.stage})`);
          }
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
            traceEvents.push({
              t: now, type: "REL", reqId: id, kind, status: 503, seq: this.ticket?.seq ?? null,
              cardIdAfter: ref.invoice?.id || null, phaseAfter: ref.phase,
              walletVerifiedAfter: ref.walletVerified, toastsAfter: ref.successToasts,
            });
            resolveP({ ok: false, status: 503, async text() { return JSON.stringify({ ok: false, code: "BILLING_UNAVAILABLE", error: "503" }); } });
            return { kind, status: 503, reqId: id, seq: this.ticket?.seq ?? null };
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
          traceEvents.push({
            t: now, type: "REL", reqId: id, kind, status: 200, seq: this.ticket?.seq ?? null,
            activeId: this.activeSnap?.id || null, topup: this.walletSnap,
            cardIdAfter: ref.invoice?.id || null, phaseAfter: ref.phase,
            walletVerifiedAfter: ref.walletVerified, toastsAfter: ref.successToasts,
            justDone: Boolean(r && r.justDone),
          });
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify(body); } });
          return { kind, status: 200, reqId: id, seq: this.ticket?.seq ?? null, activeId: this.activeSnap?.id || null };
        }

        if (isCreate) {
          let outStatus = forceStatus;
          if (outStatus === null) {
            const r = rand();
            outStatus = r < 0.12 ? 400 : r < 0.20 ? 500 : 201;
          }
          let outObj;
          const openBeforeCreate = server.invoices.filter(i => i.status === "pending" || i.status === "customer_reported").map(i => i.id);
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
          traceEvents.push({
            t: now, type: "REL", reqId: id, kind, status: outStatus,
            invId: outObj.invoiceId || null, openBeforeCreate,
            cardIdAfter: ref.invoice?.id || null, phaseAfter: ref.phase,
            walletVerifiedAfter: ref.walletVerified, toastsAfter: ref.successToasts,
          });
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
          traceEvents.push({
            t: now, type: "REL", reqId: id, kind, status: outObj.status,
            invId, invStatus: outObj.invStatus || null,
            cardIdAfter: ref.invoice?.id || null, phaseAfter: ref.phase,
            walletVerifiedAfter: ref.walletVerified, toastsAfter: ref.successToasts,
          });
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
          traceEvents.push({
            t: now, type: "REL", reqId: id, kind, status: outObj.status,
            invId: targetId, invStatus: outObj.invStatus || null,
            cardIdAfter: ref.invoice?.id || null, phaseAfter: ref.phase,
            walletVerifiedAfter: ref.walletVerified, toastsAfter: ref.successToasts,
          });
          return outObj;
        }

        if (isStatus) {
          const invId = decodeURIComponent(path.split("/")[4]);
          if (forceStatus === 404) {
            trace.push(`t=${now}:REL#${id}:status(${invId})->404`);
            if (ref.pollReqId === id) {
              ref.pollReqId = null;
              ref.notice = "not_found";
            }
            traceEvents.push({
              t: now, type: "REL", reqId: id, kind, status: 404, invId,
              cardIdAfter: ref.invoice?.id || null, phaseAfter: ref.phase,
              walletVerifiedAfter: ref.walletVerified, toastsAfter: ref.successToasts,
            });
            resolveP({ ok: false, status: 404, async text() { return JSON.stringify({ ok: false, code: "INVOICE_NOT_FOUND", error: "404" }); } });
            return { kind, status: 404, reqId: id, invoiceId: invId };
          }
          const fail503 = forceStatus === 503 || (forceStatus !== 200 && server.stFailNext && rand() < 0.35);
          if (fail503) {
            trace.push(`t=${now}:REL#${id}:status(${invId})->503`);
            if (ref.pollReqId === id) {
              ref.pollReqId = null;
              ref.pollFailures++;
              ref.notice = ref.pollFailures >= 20 ? "poll_stopped" : "poll_error";
            }
            traceEvents.push({
              t: now, type: "REL", reqId: id, kind, status: 503, invId,
              cardIdAfter: ref.invoice?.id || null, phaseAfter: ref.phase,
              pollFailuresAfter: ref.pollFailures,
              walletVerifiedAfter: ref.walletVerified, toastsAfter: ref.successToasts,
              inflightStatusInvIds: pendingNet.filter(r => !r.settled && r.kind === "status_poll").map(r => decodeURIComponent(r.path.split("/")[4])),
            });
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
          traceEvents.push({
            t: now, type: "REL", reqId: id, kind, status: 200, invId, invStatus: inv?.status || null,
            cardIdAfter: ref.invoice?.id || null, phaseAfter: ref.phase,
            pollFailuresAfter: ref.pollFailures,
            walletVerifiedAfter: ref.walletVerified, toastsAfter: ref.successToasts,
          });
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoice: inv ? { ...inv } : null }); } });
          return { kind, status: 200, reqId: id, invoiceId: invId, invStatus: inv?.status };
        }

        if (isHistory) {
          if (forceStatus === 503) {
            trace.push(`t=${now}:REL#${id}:history->503`);
            ref.applyHistory(false, [], this.ticket);
            traceEvents.push({ t: now, type: "REL", reqId: id, kind, status: 503 });
            resolveP({ ok: false, status: 503, async text() { return JSON.stringify({ ok: false, error: "503" }); } });
            return { kind, status: 503, reqId: id };
          }
          const list = [...server.invoices].reverse().map(i => ({ ...i }));
          trace.push(`t=${now}:REL#${id}:history->200(len=${list.length})`);
          ref.applyHistory(true, list, this.ticket);
          traceEvents.push({ t: now, type: "REL", reqId: id, kind, status: 200, len: list.length });
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoices: list }); } });
          return { kind, status: 200, reqId: id };
        }

        if (isTrial) {
          trace.push(`t=${now}:REL#${id}:activate-trial->200`);
          expectReq("GET", "/api/billing/invoices/history", "history");
          traceEvents.push({ t: now, type: "REL", reqId: id, kind, status: 200 });
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, trial: { eligible: false, claimed: true, isCurrent: true, canActivate: false } }); } });
          return { kind, status: 200, reqId: id };
        }

        trace.push(`t=${now}:REL#${id}:${path}->200`);
        traceEvents.push({ t: now, type: "REL", reqId: id, kind, status: 200 });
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

    // 11 §2.2: Real DOM vs RefModel check on SEND! (Capture into firstHarnessError so billing-page.js try/catch cannot swallow CheckError)
    const sendKey = `SEND:${id}`;
    recordEvent(sendKey);
    try {
      assertDomMatchesRef("SEND", sendKey, `send#${id}`);
    } catch (err) {
      if (!firstHarnessError) firstHarnessError = err;
    }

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
        const abortedReqs = pendingNet.filter(r => r.aborted && !r.settled);
        for (const r of abortedReqs) r.settleAfterAbort();
        await flush();
        assertQueueEmpty(`timeout@${now}`);
        const evKey = `TIMEOUT_SETTLED:${++timeoutSettleSeq}`;
        recordEvent(evKey);
        assertDomMatchesRef("TIMEOUT_SETTLED", evKey, `timeout@${now}`);
      } else {
        earliest.nextAt = now + earliest.ms;
        const willSendPoll = ref.canStartPoll();
        if (willSendPoll) {
          expectReq("GET", ref.phase === "verifying" ? "/api/billing/overview" : `/api/billing/invoices/${encodeURIComponent(ref.invoice.id)}/status`, ref.phase === "verifying" ? "overview_verify" : "status_poll");
        }
        trace.push(`t=${now}:TIMER_TICK(ms=${earliest.ms},sent=${willSendPoll})`);
        traceEvents.push({ t: now, type: "TIMER_TICK", ms: earliest.ms, sent: willSendPoll, cardId: ref.invoice?.id || null });
        earliest.fn();
        await flush();
        assertQueueEmpty(`timer@${now}`);
        const evKey = `TIMER_TICK:${++tickSeq}`;
        recordEvent(evKey);
        assertDomMatchesRef("TIMER_TICK", evKey, `timer@${now}`);
      }
    }
    now = target;
  };

  const stepOneReq = async (req, opts = {}) => {
    if (req.stage === "need_wallet") {
      req.readWallet();
      assertDomMatchesRef("READ_WALLET", `READ_WALLET:${req.id}`, `read_wallet#${req.id}`);
      return null;
    }
    if (req.stage === "need_active") {
      req.readActive();
      assertDomMatchesRef("READ_ACTIVE", `READ_ACTIVE:${req.id}`, `read_active#${req.id}`);
      return null;
    }
    const idx = pendingNet.indexOf(req);
    if (idx >= 0) pendingNet.splice(idx, 1);
    const out = req.release(opts);
    await flush();
    assertQueueEmpty(`rel#${req.id}`);
    assertDomMatchesRef("REL", `REL:${req.id}`, `rel#${req.id}`);
    return out;
  };

  const drainReq = async (req, opts = {}) => {
    let last = null;
    while (!req.settled) last = await stepOneReq(req, opts);
    return last;
  };

  // User actions (labeled USER_ACT, chosen strictly by RefModel!)
  const finishUserAct = (name) => {
    const evKey = `USER_ACT:${++userActSeq}:${name}`;
    recordEvent(evKey);
    assertDomMatchesRef("USER_ACT", evKey, name);
  };

  const userCreate = async (btnIdx = 1) => {
    if (ref.writeReqId === null && !ref.createUnknown) expectReq("POST", "/api/billing/invoices/create", "create");
    for (const fn of docListeners.click || []) fn({ target: topupButtons[btnIdx] });
    await flush();
    assertQueueEmpty("userCreate");
    finishUserAct("userCreate");
  };

  const userReport = async () => {
    if (ref.writeReqId === null && !ref.createUnknown && ref.invoice && ref.invoice.status === "pending") {
      expectReq("POST", `/api/billing/invoices/${encodeURIComponent(ref.invoice.id)}/report-paid`, "report");
    }
    getEl("btnReportPaid").listeners.click[0]();
    await flush();
    assertQueueEmpty("userReport");
    finishUserAct("userReport");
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
    finishUserAct(`userOpen(${id})`);
  };

  const userRetryOverview = async () => {
    expectReq("GET", "/api/billing/overview", "overview_indep");
    getEl("btnRetryOverview").listeners.click[0]();
    await flush();
    assertQueueEmpty("userRetryOverview");
    finishUserAct("userRetryOverview");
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
    finishUserAct("userRetryPoll");
  };

  const userContinueUnknown = async () => {
    ref.createUnknown = false;
    getEl("btnUnknownContinue").listeners.click[0]();
    await flush();
    finishUserAct("userContinueUnknown");
  };

  const userActivateTrial = async () => {
    expectReq("POST", "/api/billing/activate-trial", "trial");
    getEl("activateTrial").listeners.click[0]();
    await flush();
    assertQueueEmpty("userActivateTrial");
    finishUserAct("userActivateTrial");
  };

  const userReloadHistory = async () => {
    expectReq("GET", "/api/billing/invoices/history", "history");
    getEl("btnReloadHistory").listeners.click[0]();
    await flush();
    assertQueueEmpty("userReloadHistory");
    finishUserAct("userReloadHistory");
  };

  return {
    now: () => now,
    ref, server, pendingNet, trace, traceEvents, toasts, timers, getEl, storeState,
    eventsOccurred, checksPassed, recordEvent,
    api: sandbox.window.__billingTestApi || null,
    topupButtons, docListeners,
    expectReq, assertQueueEmpty, assertDomMatchesRef, verifyAllCheckPoints, failCheck,
    advanceClock, stepOneReq, drainReq,
    userCreate, userReport, userOpen, userRetryOverview, userRetryPoll, userContinueUnknown, userActivateTrial, userReloadHistory,
    initFlush: async () => { await flush(); assertQueueEmpty("init"); },
  };
}

// ---------------------------------------------------------------------------
// 1. Self-check of Dual Check-Point Ledger (11 §2.2: skipping a check point MUST fail!)
// ---------------------------------------------------------------------------
{
  const h = createHarness(7777, { skipCheckPoint: "READ_WALLET" });
  await h.initFlush();
  const ov = h.pendingNet.find(r => r.path === "/api/billing/overview");
  await h.drainReq(ov, { forceStatus: 200 });
  let caughtMissing = false;
  try {
    h.verifyAllCheckPoints("SELF-CHECK-READ_WALLET");
  } catch (err) {
    if (err instanceof CheckError && err.checkCode === "MISSING_CHECK_POINT") caughtMissing = true;
  }
  if (!caughtMissing) failSummary("SELF_CHECK_FAILED", "Self-check did not catch skipped READ_WALLET check point");
  console.log("PASS [SELF-CHECK-POINTS]: Skipping READ_WALLET check point caught by dual ledger with checkCode=MISSING_CHECK_POINT.");
}

// ---------------------------------------------------------------------------
// 2. Strict Shared Chain Detector (11 §2.4):
// - Links SEND/REL by reqId, checks phase, ordering, and postconditions BEFORE normalizing IDs
// - Produces chain-specific signatures preserving meaningful timer ticks
// ---------------------------------------------------------------------------
function detectChainsAndSignatures(events) {
  const sendIdxByReq = new Map();
  const relIdxByReq = new Map();
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.type === "SEND") sendIdxByReq.set(e.reqId, i);
    if (e.type === "REL") relIdxByReq.set(e.reqId, i);
  }

  const hits = { p11: false, p12: false, p13: false, p14: false };
  const sigs = { p11: null, p12: null, p13: null, p14: null };

  function buildChainSig(startIdx, endIdx, idMap, relevantKinds, reqRoleMap = null) {
    const mapId = (v) => (v && idMap.has(v) ? idMap.get(v) : v);
    const reqTag = (e) => (reqRoleMap && reqRoleMap.has(e.reqId) ? reqRoleMap.get(e.reqId) : e.kind);
    const out = [];
    for (let i = startIdx; i <= endIdx && i < events.length; i++) {
      const e = events[i];
      if (e.type === "TIMER_TICK") {
        out.push(`TICK(sent=${e.sent})`);
      } else if (e.type === "SEND" && relevantKinds.has(e.kind)) {
        out.push(`SEND:${reqTag(e)}${e.invId ? `(${mapId(e.invId)})` : ""}`);
      } else if (e.type === "READ_WALLET" && relevantKinds.has(e.kind)) {
        out.push(`RW:${reqTag(e)}`);
      } else if (e.type === "READ_ACTIVE" && relevantKinds.has(e.kind)) {
        out.push(`RA:${reqTag(e)}`);
      } else if (e.type === "REL" && relevantKinds.has(e.kind)) {
        // 15 §1.2: Exclude returned payload data (e.g. invStatus/activeId) from schedule signature!
        out.push(`REL:${reqTag(e)}->${e.status}${e.invId ? `(${mapId(e.invId)})` : ""}`);
      }
    }
    return out.join("|");
  }

  // --- P1.1 ---
  // create->201(B) while A open -> status_poll(B)->200(approved) -> overview_verify (sent AFTER status_poll(B) rel, card=B) -> 200(done) -> post-done overview (SENT AFTER done!) -> 200(active=A, card stays B)!
  p11Loop:
  for (let i = 0; i < events.length; i++) {
    const cr = events[i];
    if (cr.type !== "REL" || cr.kind !== "create" || cr.status !== 201 || !cr.invId) continue;
    const invB = cr.invId;
    const openA = (cr.openBeforeCreate || []).filter(id => id !== invB);
    if (openA.length === 0) continue;
    for (let j = i + 1; j < events.length; j++) {
      const stB = events[j];
      if (stB.type !== "REL" || stB.kind !== "status_poll" || stB.status !== 200 || stB.invId !== invB || stB.invStatus !== "approved" || stB.phaseAfter !== "verifying") continue;
      for (let k = j + 1; k < events.length; k++) {
        const vOv = events[k];
        if (vOv.type !== "REL" || vOv.kind !== "overview_verify" || vOv.status !== 200 || !vOv.justDone || vOv.phaseAfter !== "done" || !vOv.walletVerifiedAfter || vOv.cardIdAfter !== invB) continue;
        const vSend = sendIdxByReq.get(vOv.reqId);
        if (vSend === undefined || vSend < j) continue; // MUST be sent AFTER B approved!
        for (let m = k + 1; m < events.length; m++) {
          const pOv = events[m];
          if (pOv.type !== "REL" || (pOv.kind !== "overview_indep" && pOv.kind !== "overview_verify") || pOv.status !== 200) continue;
          const pSend = sendIdxByReq.get(pOv.reqId);
          if (pSend === undefined || !(pSend > k)) continue; // 15 §1.1: post-done overview MUST be SENT AFTER done!
          if (!pOv.activeId || !openA.includes(pOv.activeId)) continue;
          if (pOv.cardIdAfter !== invB || pOv.phaseAfter !== "done") continue;
          hits.p11 = true;
          const idMap = new Map([[pOv.activeId, "A"], [invB, "B"]]);
          const roleMap = new Map([[vOv.reqId, "ov_verify"], [pOv.reqId, "ov_post"]]);
          sigs.p11 = buildChainSig(0, m, idMap, new Set(["overview_indep", "overview_verify", "create", "report", "status_poll"]), roleMap);
          break p11Loop;
        }
      }
    }
  }

  // --- P1.2 ---
  // SEND status_poll(X) < SEND report(X) < REL status_poll(X)->200(approved, verifying) < REL report(X)->200(customer_reported, still verifying) < SEND+REL overview_verify (same card X)->200(done, toasts=1) < SEND+REL create->201
  p12Loop:
  for (let i = 0; i < events.length; i++) {
    const stRel = events[i];
    if (stRel.type !== "REL" || stRel.kind !== "status_poll" || stRel.status !== 200 || stRel.invStatus !== "approved" || stRel.phaseAfter !== "verifying") continue;
    const stSend = sendIdxByReq.get(stRel.reqId);
    if (stSend === undefined) continue;
    const invX = stRel.invId;
    for (let j = i + 1; j < events.length; j++) {
      const rpRel = events[j];
      if (rpRel.type !== "REL" || rpRel.kind !== "report" || rpRel.status !== 200 || rpRel.invId !== invX || rpRel.invStatus !== "customer_reported" || rpRel.phaseAfter !== "verifying") continue;
      const rpSend = sendIdxByReq.get(rpRel.reqId);
      if (rpSend === undefined || !(stSend < rpSend && rpSend < i)) continue;
      for (let k = j + 1; k < events.length; k++) {
        const vOv = events[k];
        if (vOv.type !== "REL" || vOv.kind !== "overview_verify" || vOv.status !== 200 || !vOv.justDone || vOv.phaseAfter !== "done" || vOv.toastsAfter !== 1 || vOv.cardIdAfter !== invX) continue;
        const vSend = sendIdxByReq.get(vOv.reqId);
        if (vSend === undefined || vSend < j || events[vSend].cardIdAtSend !== invX) continue;
        for (let m = k + 1; m < events.length; m++) {
          const postCr = events[m];
          if (postCr.type !== "REL" || postCr.kind !== "create") continue;
          const postCrSend = sendIdxByReq.get(postCr.reqId);
          if (postCrSend === undefined || postCrSend < k) continue;
          hits.p12 = true;
          const idMap = new Map([[invX, "A"]]);
          if (postCr.invId) idMap.set(postCr.invId, "B");
          sigs.p12 = buildChainSig(stSend, m, idMap, new Set(["status_poll", "report", "overview_verify", "create", "history"]));
          break p12Loop;
        }
      }
    }
  }

  // --- P1.3 ---
  // Reached done (verified) on card X -> oldOv & newOv BOTH sent after done on same card X (old.seq < new.seq) -> newOv REL 503 -> oldOv REL 200 (discarded) -> recOv REL 200 (recovered, same toast count!)
  p13Loop:
  for (let d = 0; d < events.length; d++) {
    const doneEv = events[d];
    if (doneEv.type !== "REL" || doneEv.kind !== "overview_verify" || doneEv.status !== 200 || !doneEv.justDone || doneEv.phaseAfter !== "done") continue;
    const doneToasts = doneEv.toastsAfter;
    const doneCard = doneEv.cardIdAfter;
    for (let i = d + 1; i < events.length; i++) {
      const new503 = events[i];
      if (new503.type !== "REL" || (new503.kind !== "overview_indep" && new503.kind !== "overview_verify") || new503.status !== 503 || new503.walletVerifiedAfter !== false) continue;
      const newSend = sendIdxByReq.get(new503.reqId);
      if (newSend === undefined || newSend <= d || events[newSend].cardIdAtSend !== doneCard) continue;
      for (let j = i + 1; j < events.length; j++) {
        const old200 = events[j];
        if (old200.type !== "REL" || (old200.kind !== "overview_indep" && old200.kind !== "overview_verify") || old200.status !== 200) continue;
        if (old200.seq === null || new503.seq === null || !(old200.seq < new503.seq)) continue;
        const oldSend = sendIdxByReq.get(old200.reqId);
        if (oldSend === undefined || oldSend <= d || events[oldSend].cardIdAtSend !== doneCard) continue;
        if (old200.walletVerifiedAfter !== false) continue; // MUST be discarded!
        for (let k = j + 1; k < events.length; k++) {
          const rec200 = events[k];
          if (rec200.type !== "REL" || (rec200.kind !== "overview_indep" && rec200.kind !== "overview_verify") || rec200.status !== 200) continue;
          if (rec200.seq === null || !(rec200.seq > new503.seq)) continue;
          const recSend = sendIdxByReq.get(rec200.reqId);
          if (recSend === undefined || recSend <= d || events[recSend].cardIdAtSend !== doneCard) continue;
          if (rec200.walletVerifiedAfter !== true || rec200.toastsAfter !== doneToasts) continue;
          hits.p13 = true;
          const roleMap = new Map([[old200.reqId, "ov_old"], [new503.reqId, "ov_new"], [rec200.reqId, "ov_rec"]]);
          sigs.p13 = buildChainSig(oldSend, k, new Map(), new Set(["overview_indep", "overview_verify"]), roleMap);
          break p13Loop;
        }
      }
    }
  }

  // --- P1.4 ---
  // SEND status_poll(A) < REL create->201(B) < SEND status_poll(B) < REL status_poll(A)->503 (B still in-flight, pollFailuresAfter===0)
  // < TIMER_TICK(sent=false while B still in-flight <10s) < REL status_poll(B)->200 < TIMER_TICK(sent=true) < SEND next status_poll(B)!
  p14Loop:
  for (let i = 0; i < events.length; i++) {
    const stARel = events[i];
    if (stARel.type !== "REL" || stARel.kind !== "status_poll" || stARel.status !== 503 || stARel.pollFailuresAfter !== 0) continue;
    const stASend = sendIdxByReq.get(stARel.reqId);
    if (stASend === undefined) continue;
    const invA = stARel.invId;
    for (let c = stASend + 1; c < i; c++) {
      const crB = events[c];
      if (crB.type !== "REL" || crB.kind !== "create" || crB.status !== 201 || !crB.invId || crB.invId === invA) continue;
      const invB = crB.invId;
      for (let s = c + 1; s < i; s++) {
        const stBSendEv = events[s];
        if (stBSendEv.type !== "SEND" || stBSendEv.kind !== "status_poll" || stBSendEv.invId !== invB) continue;
        const stBRelIdx = relIdxByReq.get(stBSendEv.reqId);
        if (stBRelIdx === undefined || !(stBRelIdx > i)) continue; // B MUST still be in-flight when A fails 503!
        const stBRel = events[stBRelIdx];
        if (stBRel.status !== 200) continue;
        // 15 §1.4: Require post-503 tick while B held (<10s, sent=false), AND next GET status(B) after B released!
        let tickHeldIdx = -1;
        for (let t = i + 1; t < stBRelIdx; t++) {
          if (events[t].type === "TIMER_TICK" && events[t].sent === false && (events[t].t - stBSendEv.t) < 10000) {
            tickHeldIdx = t;
            break;
          }
        }
        if (tickHeldIdx < 0) continue;
        let nextStBSendIdx = -1;
        for (let n = stBRelIdx + 1; n < events.length; n++) {
          if (events[n].type === "SEND" && events[n].kind === "status_poll" && events[n].invId === invB && events[n].reqId !== stBSendEv.reqId) {
            nextStBSendIdx = n;
            break;
          }
        }
        if (nextStBSendIdx < 0) continue;
        hits.p14 = true;
        const idMap = new Map([[invA, "A"], [invB, "B"]]);
        const roleMap = new Map([[stARel.reqId, "st_A"], [stBSendEv.reqId, "st_B1"], [events[nextStBSendIdx].reqId, "st_B2"]]);
        sigs.p14 = buildChainSig(stASend, nextStBSendIdx, idMap, new Set(["status_poll", "create", "history"]), roleMap);
        break p14Loop;
      }
    }
  }

  return { hits, sigs };
}

// ---------------------------------------------------------------------------
// 2b. Negative Unit Tests for Strict Chain Detector (11 §2.4 + 15 §1.3)
// ---------------------------------------------------------------------------
{
  // Full positive P1.1 trace template (verify sanity first!)
  const makeP11Trace = ({ verifySendPos, postSendPos }) => {
    const evs = [];
    if (verifySendPos === "before_approve") evs.push({ t: 0, type: "SEND", reqId: 4, kind: "overview_verify", seq: 4, cardIdAtSend: "inv_pos_2" });
    if (postSendPos === "before_approve") evs.push({ t: 0, type: "SEND", reqId: 5, kind: "overview_indep", seq: 5, cardIdAtSend: "inv_pos_2" });
    evs.push({ t: 0, type: "SEND", reqId: 2, kind: "create" });
    evs.push({ t: 0, type: "REL", reqId: 2, kind: "create", status: 201, invId: "inv_pos_2", openBeforeCreate: ["inv_pos_1"], cardIdAfter: "inv_pos_2", phaseAfter: "open" });
    evs.push({ t: 5000, type: "SEND", reqId: 3, kind: "status_poll", invId: "inv_pos_2", seq: 3, cardIdAtSend: "inv_pos_2" });
    evs.push({ t: 5000, type: "REL", reqId: 3, kind: "status_poll", status: 200, invId: "inv_pos_2", invStatus: "approved", cardIdAfter: "inv_pos_2", phaseAfter: "verifying" });
    if (verifySendPos === "after_approve") evs.push({ t: 5000, type: "SEND", reqId: 4, kind: "overview_verify", seq: 4, cardIdAtSend: "inv_pos_2" });
    if (postSendPos === "between_approve_and_done") evs.push({ t: 5000, type: "SEND", reqId: 5, kind: "overview_indep", seq: 5, cardIdAtSend: "inv_pos_2" });
    evs.push({ t: 5000, type: "REL", reqId: 4, kind: "overview_verify", status: 200, seq: 4, justDone: true, cardIdAfter: "inv_pos_2", phaseAfter: "done", walletVerifiedAfter: true, toastsAfter: 1 });
    if (postSendPos === "after_done") evs.push({ t: 5000, type: "SEND", reqId: 5, kind: "overview_indep", seq: 5, cardIdAtSend: "inv_pos_2" });
    evs.push({ t: 5000, type: "REL", reqId: 5, kind: "overview_indep", status: 200, seq: 5, activeId: "inv_pos_1", cardIdAfter: "inv_pos_2", phaseAfter: "done", walletVerifiedAfter: true, toastsAfter: 1 });
    return evs;
  };
  if (detectChainsAndSignatures(makeP11Trace({ verifySendPos: "after_approve", postSendPos: "after_done" })).hits.p11 !== true) {
    failSummary("CHAIN_POS_P11", "Positive P1.1 template must match P1.1!");
  }
  // Negative P1.1a: ONLY move SEND of overview_verify before B approved -> MUST fail (directly guards vSend < j check!)
  if (detectChainsAndSignatures(makeP11Trace({ verifySendPos: "before_approve", postSendPos: "after_done" })).hits.p11 !== false) {
    failSummary("CHAIN_NEG_P11_VERIFY_EARLY", "Negative test failed: verify overview sent BEFORE B approved matched P1.1!");
  }
  // Negative P1.1b: ONLY move SEND of post-done overview before B approved (seed-10 pattern) -> MUST fail!
  if (detectChainsAndSignatures(makeP11Trace({ verifySendPos: "after_approve", postSendPos: "before_approve" })).hits.p11 !== false) {
    failSummary("CHAIN_NEG_P11_POST_BEFORE_APPROVE", "Negative test failed: post overview sent BEFORE B approved matched P1.1!");
  }
  // Negative P1.1c: ONLY move SEND of post-done overview between B approved and done (seed-62 pattern) -> MUST fail!
  if (detectChainsAndSignatures(makeP11Trace({ verifySendPos: "after_approve", postSendPos: "between_approve_and_done" })).hits.p11 !== false) {
    failSummary("CHAIN_NEG_P11_POST_BETWEEN", "Negative test failed: post overview sent BETWEEN approve and done matched P1.1!");
  }

  // Negative P1.3: Seed-123 pattern (overview 503 BEFORE done, NOT after done) -> MUST NOT match P1.3!
  const seed123LikeEvents = [
    { t: 0, type: "SEND", reqId: 1, kind: "overview_indep", seq: 1, cardIdAtSend: "inv_123_1" },
    { t: 0, type: "SEND", reqId: 2, kind: "overview_indep", seq: 2, cardIdAtSend: "inv_123_1" },
    { t: 0, type: "REL", reqId: 2, kind: "overview_indep", status: 503, seq: 2, phaseAfter: "open", walletVerifiedAfter: false, toastsAfter: 0 },
    { t: 0, type: "REL", reqId: 1, kind: "overview_indep", status: 200, seq: 1, phaseAfter: "open", walletVerifiedAfter: false, toastsAfter: 0 },
    { t: 5000, type: "REL", reqId: 3, kind: "status_poll", status: 200, invId: "inv_123_1", invStatus: "approved", phaseAfter: "verifying", toastsAfter: 0 },
    { t: 5000, type: "SEND", reqId: 4, kind: "overview_verify", seq: 4, cardIdAtSend: "inv_123_1" },
    { t: 5000, type: "REL", reqId: 4, kind: "overview_verify", status: 200, seq: 4, justDone: true, cardIdAfter: "inv_123_1", phaseAfter: "done", walletVerifiedAfter: true, toastsAfter: 1 },
  ];
  if (detectChainsAndSignatures(seed123LikeEvents).hits.p13 !== false) {
    failSummary("CHAIN_NEG_P13", "Negative test failed: seed-123 pattern (503 before done) matched P1.3!");
  }

  console.log("PASS [CHAIN-DETECTOR-NEGATIVE]: P1.1 verify-before-approve, P1.1 post-before-approve, P1.1 post-between-approve-done, and P1.3 seed-123 all rejected.");
}

// ---------------------------------------------------------------------------
// 3. Random Seed Runner (520 seeds + openInvoice including when createUnknown!) + 4x25 Directed Multi-Schedule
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
    ? ["tick", "report_A", "create_B", "open_inv", "approve_B", "tick", "ov_retry"]
    : ["tick", "report_A", "manual_review_A", "approve_A", "tick", "create_B", "open_inv", "approve_B", "tick"];

  let actIdx = 0;
  for (let step = 0; step < 38; step++) {
    const openableCandidates = h.ref.historyOpenableIds.filter(id => id !== h.ref.invoice?.id);
    if (h.ref.createUnknown && h.ref.writeReqId === null) {
      if (openableCandidates.length > 0 && rand() < 0.45) {
        await h.userOpen(openableCandidates[0]);
        continue;
      }
      if (rand() < 0.35) await h.userContinueUnknown();
    }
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
      } else if (act === "open_inv") {
        if (h.ref.writeReqId === null && openableCandidates.length > 0) {
          await h.userOpen(openableCandidates[0]);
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
  // 15 §2.3: Restore independent end-of-convergence DOM check (F0:918)
  const finalKey = `FINAL_CONVERGE:${seed}`;
  h.recordEvent(finalKey);
  h.assertDomMatchesRef("FINAL_CONVERGE", finalKey, `final_converge#${seed}`);
  h.verifyAllCheckPoints(`random#${seed}`);
  return detectChainsAndSignatures(h.traceEvents);
}

// 5 genuinely distinct schedules per chain P1.1-P1.4 (11 §2.4)
async function runDirectedChain(chainKey, variantIdx, seed, { code = billingJs } = {}) {
  const h = createHarness(seed, { code });
  await h.initFlush();
  const invA = h.server.invoices[0];
  const initOv = h.pendingNet.find(r => r.path === "/api/billing/overview");
  const initHist = h.pendingNet.find(r => r.path === "/api/billing/invoices/history");

  if (chainKey === "p11") {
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
    if (h.ref.phase !== "done") h.failCheck("P11_NOT_DONE", `seed=${seed}: expected phase=done`);
    // Post-done overview via activateTrial returning open A!
    await h.userActivateTrial();
    await h.drainReq(h.pendingNet.find(r => r.kind === "trial"), { forceStatus: 200 });
    const trialHist = h.pendingNet.filter(r => r.kind === "history").at(-1);
    h.expectReq("GET", "/api/billing/overview", "overview_indep");
    await h.drainReq(trialHist, { forceStatus: 200 });
    const postOv = h.pendingNet.find(r => r.kind === "overview_indep");
    await h.drainReq(postOv, { forceStatus: 200 });
    if (variantIdx === 0 && invA.status !== "pending") h.failCheck("P11_V0_A_PENDING", `seed=${seed}: v0 expects A to remain pending, got ${invA.status}`);
    if (h.getEl("invTransferCodeDisplay").textContent !== invB.transfer_code) h.failCheck("P11_CARD", "Card switched away from B");
  }

  if (chainKey === "p12") {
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
    // Post-toast create attempt to prove write lock truly released!
    await h.userCreate(0);
    await h.drainReq(h.pendingNet.find(r => r.kind === "create"), { forceStatus: 201 });
  }

  if (chainKey === "p13") {
    // 5 genuinely distinct schedules INSIDE the P1.3 chain (after done):
    // v=0: SEND(old)->SEND(new)->RW(new)->RA(new)->REL(new->503)->RW(old)->RA(old)->REL(old->200)->SEND(rec)->REL(rec->200)
    // v=1: SEND(old)->RW(old)->SEND(new)->RW(new)->RA(new)->REL(new->503)->RA(old)->REL(old->200)->SEND(rec)->REL(rec->200)
    // v=2: SEND(old)->RW(old)->RA(old)->SEND(new)->RW(new)->RA(new)->REL(new->503)->REL(old->200)->SEND(rec)->REL(rec->200)
    // v=3: SEND(old)->SEND(new)->RW(old)->RW(new)->RA(old)->RA(new)->REL(new->503)->REL(old->200)->SEND(rec)->REL(rec->200)
    // v=4: SEND(old)->SEND(new)->RW(new)->RA(new)->REL(new->503)->SEND(rec)->RW(old)->RA(old)->REL(old->200)->RW(rec)->RA(rec)->REL(rec->200)
    await h.drainReq(initOv, { forceStatus: 200 });
    await h.drainReq(initHist, { forceStatus: 200 });
    h.server.approve(invA.id);
    await h.advanceClock(5000);
    await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 200 });
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_verify"), { forceStatus: 200 });
    if (h.ref.phase !== "done") h.failCheck("P13_NOT_DONE", "Must be done before starting P1.3");
    await h.userActivateTrial();
    await h.drainReq(h.pendingNet.find(r => r.kind === "trial"), { forceStatus: 200 });
    const trialHist = h.pendingNet.filter(r => r.kind === "history").at(-1);
    h.expectReq("GET", "/api/billing/overview", "overview_indep");
    await h.drainReq(trialHist, { forceStatus: 200 });
    const olderOv = h.pendingNet.find(r => r.kind === "overview_indep");

    if (variantIdx === 1) await h.stepOneReq(olderOv); // RW(old)
    if (variantIdx === 2) { await h.stepOneReq(olderOv); await h.stepOneReq(olderOv); } // RW(old), RA(old)

    await h.userRetryOverview(); // SEND(new)
    const newerOv = h.pendingNet.find(r => r.kind === "overview_indep" && r.id !== olderOv.id);

    if (variantIdx === 3) {
      await h.stepOneReq(olderOv); // RW(old)
      await h.stepOneReq(newerOv); // RW(new)
      await h.stepOneReq(olderOv); // RA(old)
      await h.stepOneReq(newerOv); // RA(new)
    }

    await h.drainReq(newerOv, { forceStatus: 503 });
    // 15 §2.2: Independent constant checks ("—", "—", "145" = 45 + 100, strictly 1 toast) — NOT read from server.topupCredits!
    if (h.getEl("topupCreditRemain").textContent !== "—") h.failCheck("P13_BAL_503", `seed=${seed}: expected "—" after newer 503, got "${h.getEl("topupCreditRemain").textContent}"`);

    if (variantIdx === 4) {
      await h.userRetryOverview(); // SEND(rec) BEFORE releasing olderOv!
      const recOv = h.pendingNet.find(r => r.kind === "overview_indep" && r.id !== olderOv.id);
      await h.drainReq(olderOv, { forceStatus: 200 }); // discarded!
      if (h.getEl("topupCreditRemain").textContent !== "—") h.failCheck("P13_BAL_STALE", `seed=${seed}: expected "—" after discarded older 200, got "${h.getEl("topupCreditRemain").textContent}"`);
      await h.drainReq(recOv, { forceStatus: 200 }); // recovers!
    } else {
      await h.drainReq(olderOv, { forceStatus: 200 }); // discarded!
      if (h.getEl("topupCreditRemain").textContent !== "—") h.failCheck("P13_BAL_STALE", `seed=${seed}: expected "—" after discarded older 200, got "${h.getEl("topupCreditRemain").textContent}"`);
      await h.userRetryOverview();
      await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    }
    if (h.getEl("topupCreditRemain").textContent !== "145") {
      h.failCheck("P13_BAL_RECOVERED", `seed=${seed}: expected independent balance "145" (45+100), got "${h.getEl("topupCreditRemain").textContent}"`);
    }
    if (h.toasts.filter(t => t.type === "success").length !== 1) {
      h.failCheck("I6_TOAST", `seed=${seed}: expected strictly 1 success toast at end of P1.3`);
    }
  }

  if (chainKey === "p14") {
    // 15 §1.4: ALL 5 schedules have: post-503 tick while B held (<10s, 0 extra GETs) -> release B -> next tick fires GET status(B)!
    // v=0: baseline
    // v=1: extra tick while create B in flight (0 GETs)
    // v=2: drain initHist between SEND stB and REL stA 503
    // v=3: drain initHist between REL stA 503 and post-503 tick (held B)
    // v=4: drain initHist between post-503 tick (held B) and REL stB 200
    await h.drainReq(initOv, { forceStatus: 200 });
    await h.advanceClock(5000);
    const stA = h.pendingNet.find(r => r.kind === "status_poll");
    await h.userCreate(1);
    const crB = h.pendingNet.find(r => r.kind === "create");
    if (variantIdx === 1) await h.advanceClock(5000); // tick while create in flight -> 0 GETs
    await h.drainReq(crB, { forceStatus: 201 });
    const invB = h.server.invoices[1];
    const stB = h.pendingNet.find(r => r.kind === "status_poll" && r.id !== stA.id);
    if (variantIdx === 2 && !initHist.settled) await h.drainReq(initHist, { forceStatus: 200 });

    const pollHtmlBefore = h.getEl("invPollingStatus").innerHTML;
    await h.drainReq(stA, { forceStatus: 503 });
    if (h.getEl("invPollingStatus").innerHTML !== pollHtmlBefore) {
      h.failCheck("I8_POLL_CORRUPTED", `seed=${seed}: detached status(A) 503 corrupted B polling status`);
    }
    const inflightB = h.pendingNet.filter(r => r.path === `/api/billing/invoices/${invB.id}/status`);
    if (inflightB.length !== 1) {
      h.failCheck("I8_INFLIGHT_COUNT", `seed=${seed}: expected strictly 1 in-flight status(B), got ${inflightB.length}`);
    }
    if (variantIdx === 3 && !initHist.settled) await h.drainReq(initHist, { forceStatus: 200 });
    // Post-503 tick while B is still in-flight (<10s) -> MUST fire 0 extra GETs!
    await h.advanceClock(5000);
    if (variantIdx === 4) {
      const createHist = h.pendingNet.find(r => r.kind === "history");
      if (createHist) await h.drainReq(createHist, { forceStatus: 200 });
    }
    await h.drainReq(stB, { forceStatus: 200 });
    // Next tick after B released -> MUST fire next GET status(B)!
    await h.advanceClock(5000);
  }

  h.verifyAllCheckPoints(`directed_${chainKey}_v${variantIdx}#${seed}`);
  return detectChainsAndSignatures(h.traceEvents);
}

// ---------------------------------------------------------------------------
// 4. All [FORCED] Stimulus Scenarios (03 §3.2 + 05 §1 + 03 §4 + 11 §2.1 & §2.5)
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
    if (h.topupButtons[0].disabled !== true) h.failCheck("CREATE_BTN_LOCK", "Expected topup button disabled during create");
    h.api.createInvoice({ type: "topup", creditsGrant: 100, amountVnd: 10000, walletTarget: "topup" });
    await flush();
    h.assertQueueEmpty("FORCED-CREATE-LOCK");
    await h.drainReq(h.pendingNet.find(r => r.kind === "create"), { forceStatus: 201 });
    h.verifyAllCheckPoints("FORCED-createLock");
  },

  // [FORCED-NO-POLL-DURING-WRITE]: hold POST on open card with no poll in flight, advance 5s -> 0 GETs
  async noPollDuringWrite(code) {
    const h = createHarness(9002, { code });
    await h.initFlush();
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.userReport();
    await h.advanceClock(5000);
    await h.drainReq(h.pendingNet.find(r => r.kind === "report"), { forceStatus: 200 });
    h.verifyAllCheckPoints("FORCED-noPollDuringWrite");
  },

  // [FORCED-OPEN-TABLE]: All 4 rows of 05 §1 (supports running specific rows e.g. ["503"] for B:1014 mutation!)
  async openTable(code, rows = ["pending", "approved", "rejected", "503", "wrong"]) {
    for (const row of rows) {
      const h = createHarness(9010, {
        code,
        initialInvoices: [{ creditsGrant: 100, amountVnd: 10000 }, { creditsGrant: 200, amountVnd: 20000 }],
      });
      await h.initFlush();
      const invA = h.server.invoices[0];
      const invB = h.server.invoices[1];
      const invC = { id: "inv_9010_99", transfer_code: "BS_9010_99", qr_url: "https://qr.test/c", amount_vnd: 30000, credits_grant: 300, status: "pending", created_at: "2026-12-22T01:05:00Z" };
      const initOv = h.pendingNet.find(r => r.kind === "overview_indep");
      await h.stepOneReq(initOv); // READ_WALLET
      initOv.readActive();
      initOv.activeSnap = { ...invA };
      h.assertDomMatchesRef("READ_ACTIVE", `READ_ACTIVE:${initOv.id}`, `read_active#${initOv.id}`);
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
      h.verifyAllCheckPoints(`FORCED-openTable(${row})`);
    }
  },

  // [FORCED-M3-999]: card pending (A), server has newer customer_reported (B), activateTrial -> overview same epoch returns B -> card stays A!
  async m3Schedule999(code) {
    const h = createHarness(999, { code });
    await h.initFlush();
    const invA = h.server.invoices[0];
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.drainReq(h.pendingNet.find(r => r.kind === "history"), { forceStatus: 200 });
    h.server.createInvoice(500, 199000, "customer_reported");
    await h.userActivateTrial();
    await h.drainReq(h.pendingNet.find(r => r.kind === "trial"), { forceStatus: 200 });
    h.expectReq("GET", "/api/billing/overview", "overview_indep");
    await h.drainReq(h.pendingNet.find(r => r.kind === "history"), { forceStatus: 200 });
    const ov = h.pendingNet.find(r => r.kind === "overview_indep");
    await h.drainReq(ov, { forceStatus: 200 });
    if (h.getEl("invTransferCodeDisplay").textContent !== invA.transfer_code) h.failCheck("I1_CODE", "M3: overview(B) must not overwrite pending A");
    h.verifyAllCheckPoints("FORCED-m3Schedule999");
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
    await h.advanceClock(5000);
    await h.drainReq(stA, { forceStatus: 503 });
    await h.drainReq(stB1, { forceStatus: 503 });
    for (let fail = 2; fail <= 5; fail++) {
      await h.advanceClock(5000);
      await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 503 });
    }
    await h.advanceClock(5000);
    await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 503 });
    await h.advanceClock(5000); // 0 GETs because interval is 30000ms
    for (let fail = 7; fail <= 20; fail++) {
      await h.advanceClock(fail === 7 ? 25000 : 30000);
      await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 503 });
    }
    await h.userRetryPoll();
    await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 503 });
    h.verifyAllCheckPoints("FORCED-m6Backoff");
  },

  // [FORCED-REPORT-UNKNOWN] (11 §2.5 X5):
  // Hold BOTH a status(pending) AND overview(pending) sent BEFORE POST report-paid -> POST network error ->
  // release stale overview(pending): warning MUST stay; release stale status(pending): warning MUST stay (catches B:888!);
  // next poll 503: warning MUST stay; fresh 200 status after reportUnknownAtSeq: warning MUST disappear (catches B:889!)
  async reportUnknown(code) {
    const h = createHarness(9007, { code });
    await h.initFlush();
    const invA = { ...h.server.invoices[0], status: "pending" };
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.advanceClock(5000); // sends stale status(pending) BEFORE POST!
    const staleSt = h.pendingNet.find(r => r.kind === "status_poll");
    await h.userRetryOverview(); // sends stale overview(pending) BEFORE POST!
    const staleOv = h.pendingNet.find(r => r.kind === "overview_indep");
    await h.stepOneReq(staleOv); // READ_WALLET
    await h.stepOneReq(staleOv); // READ_ACTIVE (A pending)

    await h.userReport();
    await h.drainReq(h.pendingNet.find(r => r.kind === "report"), { networkError: true }); // sets reportUnknown=true, reportUnknownAtSeq=seq!
    await h.drainReq(staleOv, { forceStatus: 200 }); // stale overview(pending) MUST NOT clear reportUnknown (catches B:249)!
    await h.drainReq(staleSt, { forceStatus: 200, forceInvoice: invA }); // stale status(pending, seq <= reportUnknownAtSeq) MUST NOT clear reportUnknown (catches B:888)!
    await h.advanceClock(5000); // sends fresh status #1 (seq > reportUnknownAtSeq)
    await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 503 }); // 503 -> warning MUST stay!
    await h.advanceClock(5000); // sends fresh status #2 (seq > reportUnknownAtSeq)
    await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 200, forceInvoice: invA }); // fresh 200 -> warning MUST disappear (catches B:889)!
    h.verifyAllCheckPoints("FORCED-reportUnknown");
  },

  // [FORCED-ROW4-EMPTY-CARD]: empty card + overview(A) while create holds lock -> stays empty; after createUnknown + Continue -> overview(A) still ignored!
  async row4EmptyCard(code) {
    const h = createHarness(9008, { code });
    await h.initFlush();
    const initOv = h.pendingNet.find(r => r.kind === "overview_indep");
    await h.userCreate(0);
    await h.drainReq(initOv, { forceStatus: 200 });
    await h.drainReq(h.pendingNet.find(r => r.kind === "create"), { forceStatus: 500 });
    await h.userContinueUnknown();
    await h.userRetryOverview();
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    h.verifyAllCheckPoints("FORCED-row4EmptyCard");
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
    await h.drainReq(olderOv, { forceStatus: 200 });

    await h.userReloadHistory();
    const newerHist = h.pendingNet.find(r => r.kind === "history" && r.id !== olderHist.id);
    await h.drainReq(newerHist, { forceStatus: 503 });
    await h.drainReq(olderHist, { forceStatus: 200 });
    h.verifyAllCheckPoints("FORCED-walletAndHistory503Before200");
  },

  // [FORCED-CREATE-201-NO-INV]: existing card A + create returns 201 without invoice.id -> createUnknown, hides QR & both codes, reloads history!
  async create201NoInvoice(code) {
    const h = createHarness(9011, { code });
    await h.initFlush();
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.userCreate(0);
    await h.drainReq(h.pendingNet.find(r => r.kind === "create"), { forceStatus: 201, forceBody: { ok: true } });
    h.verifyAllCheckPoints("FORCED-create201NoInvoice");
  },

  // [FORCED-STEP3-REPORTED]: checks 4 steps on pending & customer_reported
  async step3Reported(code) {
    const h = createHarness(9012, { code });
    await h.initFlush();
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.userReport();
    await h.drainReq(h.pendingNet.find(r => r.kind === "report"), { forceStatus: 200 });
    h.verifyAllCheckPoints("FORCED-step3Reported");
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
    await h.drainReq(stA, { forceStatus: 200 });
    await h.drainReq(rpA, { forceStatus: 200, forceInvoice: { ...invA, status: "customer_reported" } });
    h.verifyAllCheckPoints("FORCED-rankDowngrade");
  },

  // [FORCED-ACTIVE-REJECTED-VIA-POLL] (11 §2.1): currently displayed invoice A transitions to rejected via status poll -> check all 4 steps & history reload!
  async activeRejectedViaPoll(code) {
    const h = createHarness(9014, { code });
    await h.initFlush();
    const invA = h.server.invoices[0];
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.drainReq(h.pendingNet.find(r => r.kind === "history"), { forceStatus: 200 });
    h.server.reject(invA.id);
    await h.advanceClock(5000);
    await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 200 });
    await h.drainReq(h.pendingNet.find(r => r.kind === "history"), { forceStatus: 200 });
    h.verifyAllCheckPoints("FORCED-activeRejectedViaPoll");
  },

  // [FORCED-NOT-FOUND-NO-POLL-AFTER-400] (11 §2.5 X6): A pending -> poll 404 -> create 400+code -> sequence MUST be overview>history>status>create>history (no trailing status!)
  async notFoundNoPollAfter400(code) {
    const h = createHarness(9015, { code });
    await h.initFlush();
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.drainReq(h.pendingNet.find(r => r.kind === "history"), { forceStatus: 200 });
    await h.advanceClock(5000);
    await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 404 });
    await h.userCreate(0);
    await h.drainReq(h.pendingNet.find(r => r.kind === "create"), { forceStatus: 400 });
    await h.drainReq(h.pendingNet.find(r => r.kind === "history"), { forceStatus: 200 });
    const seq = h.traceEvents.filter(e => e.type === "SEND").map(e =>
      e.kind === "overview_indep" ? "overview" : e.kind === "status_poll" ? "status" : e.kind
    ).join(">");
    if (seq !== "overview>history>status>create>history") {
      h.failCheck("X6_REQ_SEQ", `Expected overview>history>status>create>history, got ${seq}`);
    }
    h.verifyAllCheckPoints("FORCED-notFoundNoPollAfter400");
  },

  // [FORCED-CREATE-UNKNOWN-THEN-OPEN] (11 §2.5 X8): create 500 -> createUnknown -> open B from history -> banner hides, QR of B shows, write lock releases!
  async createUnknownThenOpen(code) {
    const h = createHarness(9016, {
      code,
      initialInvoices: [{ creditsGrant: 100, amountVnd: 10000 }, { creditsGrant: 200, amountVnd: 20000 }],
    });
    await h.initFlush();
    const invA = h.server.invoices[0];
    const invB = h.server.invoices[1];
    const initOv = h.pendingNet.find(r => r.kind === "overview_indep");
    await h.stepOneReq(initOv); // READ_WALLET
    initOv.readActive();
    initOv.activeSnap = { ...invA };
    h.assertDomMatchesRef("READ_ACTIVE", `READ_ACTIVE:${initOv.id}`, `read_active#${initOv.id}`);
    await h.stepOneReq(initOv, { forceStatus: 200 });
    await h.drainReq(h.pendingNet.find(r => r.kind === "history"), { forceStatus: 200 });

    await h.userCreate(0);
    await h.drainReq(h.pendingNet.find(r => r.kind === "create"), { forceStatus: 500 });
    await h.drainReq(h.pendingNet.find(r => r.kind === "history"), { forceStatus: 200 });
    if (h.getEl("billCreateUnknownBanner").hidden !== false) h.failCheck("CREATE_UNKNOWN_BANNER", "Banner must be visible before open");

    await h.userOpen(invB.id);
    await h.drainReq(h.pendingNet.find(r => r.kind === "status_open"), { forceStatus: 200, forceInvoice: { ...invB, status: "pending" } });
    if (h.getEl("billCreateUnknownBanner").hidden !== true) h.failCheck("CREATE_UNKNOWN_BANNER", "Banner must hide after opening B");
    if (h.getEl("invQrImage").src !== invB.qr_url) h.failCheck("I1_QR", "QR of B must be shown after open");
    h.verifyAllCheckPoints("FORCED-createUnknownThenOpen");
  },

  // [FORCED-SEED485-RANK-DOWNGRADE] (15 §2.1): fixed schedule reproducing old seed 485 (manual_review then lower-rank customer_reported, then approved->done)
  async seed485RankDowngrade(code) {
    const h = createHarness(485, { code });
    await h.initFlush();
    const invA = h.server.invoices[0];
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.drainReq(h.pendingNet.find(r => r.kind === "history"), { forceStatus: 200 });
    await h.advanceClock(5000);
    const stA = h.pendingNet.find(r => r.kind === "status_poll");
    await h.userReport();
    const rpA = h.pendingNet.find(r => r.kind === "report");
    h.server.flagManualReview(invA.id);
    await h.drainReq(stA, { forceStatus: 200 }); // card transitions to manual_review (rank 2)
    await h.drainReq(rpA, { forceStatus: 200, forceInvoice: { ...invA, status: "customer_reported" } }); // lower rank 1 -> MUST be ignored!
    h.server.approve(invA.id);
    await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 200 });
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_verify"), { forceStatus: 200 });
    if (h.ref.phase !== "done" || h.getEl("topupCreditRemain").textContent !== "145") {
      h.failCheck("SEED485_FINAL", `seed=485 fixed schedule must converge to done/145`);
    }
    h.verifyAllCheckPoints("FORCED-seed485RankDowngrade");
  },

  // [FORCED-POLL-STOPPED-REPORT-NO-POLL] (15 §4.1 X12): trigger reportPaid while poll_stopped -> MUST send 0 status GETs before Retry Poll!
  async pollStoppedReportNoPoll(code) {
    const h = createHarness(9017, { code });
    await h.initFlush();
    await h.drainReq(h.pendingNet.find(r => r.kind === "overview_indep"), { forceStatus: 200 });
    await h.drainReq(h.pendingNet.find(r => r.kind === "history"), { forceStatus: 200 });
    for (let fail = 1; fail <= 20; fail++) {
      await h.advanceClock(fail <= 6 ? 5000 : 30000);
      await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 503 });
    }
    if (h.ref.notice !== "poll_stopped") h.failCheck("X12_NOT_STOPPED", "Expected poll_stopped after 20 fails");
    const statusSendsBefore = h.traceEvents.filter(e => e.type === "SEND" && e.kind === "status_poll").length;
    await h.userReport();
    await h.drainReq(h.pendingNet.find(r => r.kind === "report"), { networkError: true });
    const statusSendsAfter = h.traceEvents.filter(e => e.type === "SEND" && e.kind === "status_poll").length;
    if (statusSendsAfter !== statusSendsBefore) {
      h.failCheck("X12_POLL_WHILE_STOPPED", `Expected 0 status GETs while poll_stopped, got ${statusSendsAfter - statusSendsBefore}`);
    }
    await h.userRetryPoll();
    await h.drainReq(h.pendingNet.find(r => r.kind === "status_poll"), { forceStatus: 200 });
    h.verifyAllCheckPoints("FORCED-pollStoppedReportNoPoll");
  },
};

// Run all [FORCED] scenarios on original B
for (const [k, fn] of Object.entries(forcedScenarios)) {
  await runForced(`FORCED-${k}`, fn, billingJs);
}
console.log(`PASS [FORCED]: All ${forcedLabels.length} forced scenarios passed on original B: ${forcedLabels.join(", ")}.`);

// Run 520 random seeds + 4x25 directed multi-schedule seeds (11 §2.1 & §2.4)
const RANDOM_SEEDS = 520;
const randomHits = { p11: 0, p12: 0, p13: 0, p14: 0 };
const directedHits = { p11: 0, p12: 0, p13: 0, p14: 0 };
const randomDistinctSigs = { p11: new Set(), p12: new Set(), p13: new Set(), p14: new Set() };
const directedDistinctSigs = { p11: new Set(), p12: new Set(), p13: new Set(), p14: new Set() };
const samples = {};

for (let s = 1; s <= RANDOM_SEEDS; s++) {
  const { hits, sigs } = await runRandomSeed(s);
  if (s === 123 && hits.p13) {
    failSummary("CHAIN_NEG_SEED123", "Regression: real random seed 123 must NOT match P1.3!", { seed: 123, hits });
  }
  for (const k of ["p11", "p12", "p13", "p14"]) {
    if (hits[k]) {
      randomHits[k]++;
      randomDistinctSigs[k].add(sigs[k]);
      if (!samples[k]) samples[k] = s;
    }
  }
}

for (const [key, base] of [["p11", 1000], ["p12", 2000], ["p13", 3000], ["p14", 4000]]) {
  for (let v = 0; v < 5; v++) {
    for (let rep = 0; rep < 5; rep++) {
      const s = base + v * 10 + rep + 1;
      const { hits, sigs } = await runDirectedChain(key, v, s);
      if (hits[key] !== true) {
        failSummary("DIRECTED_CHAIN_MISS", `Directed ${key} variant=${v} seed=${s} did not satisfy strict chain detector!`, { key, v, s, hits });
      }
      directedHits[key]++;
      directedDistinctSigs[key].add(sigs[key]);
      if (!samples[key]) samples[key] = s;
    }
  }
}

if (!(timeoutStats["10000"] > 0)) failSummary("TIMEOUT_10S_MISSING", "Expected real 10000ms GET timeouts > 0", timeoutStats);
if (!(timeoutStats["20000"] > 0)) failSummary("TIMEOUT_20S_MISSING", "Expected real 20000ms POST timeouts > 0", timeoutStats);
for (const k of ["p11", "p12", "p13", "p14"]) {
  if (directedHits[k] + randomHits[k] < 20) {
    failSummary("COVERAGE_LOW", `${k} total hits must be >= 20`, { k, directed: directedHits[k], random: randomHits[k] });
  }
  if (directedDistinctSigs[k].size < 5) {
    failSummary("DIRECTED_DISTINCT_LOW", `${k} directed distinct schedules must be >= 5, got ${directedDistinctSigs[k].size}`, { k, directedDistinct: directedDistinctSigs[k].size });
  }
}

console.log(`PASS [FUZZ]: ${RANDOM_SEEDS} random (incl. seed 485) + 100 directed seeds passed expected-queue, dual check-point ledger & independent RefModel checks. Timeouts: ${JSON.stringify(timeoutStats)}.`);
for (const k of ["p11", "p12", "p13", "p14"]) {
  console.log(`  COVERAGE [${k.toUpperCase()}]: directed=${directedHits[k]}, directed_distinct=${directedDistinctSigs[k].size}, random_hits=${randomHits[k]}, random_distinct=${randomDistinctSigs[k].size}, sample_seed=${samples[k]}`);
}

// ---------------------------------------------------------------------------
// 5. Complete Mutation Table (03 §2, §3.1, §3.2, §4 + 05 §2-3 + 11 §2.1, §2.5, §2.6)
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
    name: "verifying_pill_text", line: "B:666", suite: "F", expectedCode: "PILL_MISMATCH",
    target: "            pill.innerHTML = '<i class=\"fa-solid fa-spinner fa-spin\"></i> Đã nhận tiền, đang cập nhật số dư';",
    replacement: "            pill.innerHTML = '<i class=\"fa-solid fa-spinner fa-spin\"></i> WRONG';",
    caseName: "directed_p11#1001", run: (c) => runDirectedChain("p11", 0, 1001, { code: c }),
  },
  {
    name: "rejected_step4_ok", line: "B:429", suite: "F", expectedCode: "STEP_MISMATCH",
    target: "            setWait(s4, '4. Chưa kích hoạt', 'fa-ban');",
    replacement: "            setOk(s4, '4. Quyền lợi đã kích hoạt!', 'fa-trophy');",
    caseName: "FORCED-activeRejectedViaPoll", run: (c) => forcedScenarios.activeRejectedViaPoll(c),
  },
  {
    name: "M6_old_poll_adds_failure", line: "B:860-862", suite: "F", expectedCode: "M6_POLL_INTERVAL",
    target: "        if (view.poll !== token) {\n            return;\n        }",
    replacement: "        if (view.poll !== token) {\n            setView({ pollFailures: view.pollFailures + 1 });\n            return;\n        }",
    caseName: "FORCED-m6Backoff", run: (c) => forcedScenarios.m6Backoff(c),
  },
  {
    name: "poll_token_bypass", line: "B:860", suite: "F", expectedCode: "NOTICE_MISMATCH",
    target: "        if (view.poll !== token) {",
    replacement: "        if (false && view.poll !== token) {",
    caseName: "directed_p14#4001", run: (c) => runDirectedChain("p14", 0, 4001, { code: c }),
  },
  {
    name: "write_lock_create", line: "B:916", suite: "F", expectedCode: "REQ_EXTRA_OR_MISMATCH",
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
    name: "double_get_in_tick", line: "B:857", suite: "F", expectedCode: "REQ_EXTRA_OR_MISMATCH",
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
    name: "report_unknown_drop_seq_check", line: "B:888", suite: "F", expectedCode: "NOTICE_MISMATCH",
    target: "if (view.reportUnknown && view.reportUnknownAtSeq !== null && ticket.seq > view.reportUnknownAtSeq) {",
    replacement: "if (view.reportUnknown && view.reportUnknownAtSeq !== null) {",
    caseName: "FORCED-reportUnknown", run: (c) => forcedScenarios.reportUnknown(c),
  },
  {
    name: "report_unknown_stuck_true", line: "B:889", suite: "F", expectedCode: "NOTICE_MISMATCH",
    target: "                    patch.reportUnknown = false;\n                    patch.reportUnknownAtSeq = null;",
    replacement: "                    patch.reportUnknown = true;\n                    patch.reportUnknownAtSeq = null;",
    caseName: "FORCED-reportUnknown", run: (c) => forcedScenarios.reportUnknown(c),
  },
  {
    name: "report_unknown_hide", line: "B:729-730", suite: "F", expectedCode: "NOTICE_MISMATCH",
    target: "        } else if (view.reportUnknown) {\n            pollHtml = `<span style=\"color:#b45309;\"><i class=\"fa-solid fa-triangle-exclamation\"></i> Chưa rõ đã ghi nhận hay chưa, hệ thống đang kiểm tra lại trạng thái phiếu (mỗi ${sec} giây)…</span>`;",
    replacement: "        } else if (false && view.reportUnknown) {\n            pollHtml = '';",
    caseName: "FORCED-reportUnknown", run: (c) => forcedScenarios.reportUnknown(c),
  },
  {
    name: "not_found_poll_after_400", line: "B:844", suite: "F", expectedCode: "REQ_EXTRA_OR_MISMATCH",
    target: "            view.notice === 'not_found'",
    replacement: "            false",
    caseName: "FORCED-notFoundNoPollAfter400", run: (c) => forcedScenarios.notFoundNoPollAfter400(c),
  },
  {
    name: "poll_stopped_bypass", line: "B:843", suite: "F", expectedCode: "REQ_EXTRA_OR_MISMATCH",
    target: "            view.notice === 'poll_stopped' ||",
    replacement: "            false ||",
    caseName: "FORCED-pollStoppedReportNoPoll", run: (c) => forcedScenarios.pollStoppedReportNoPoll(c),
  },
  {
    name: "poll_sec_display_999", line: "B:712", suite: "F", expectedCode: "NOTICE_MISMATCH",
    target: "        const sec = Math.round(desiredPollIntervalMs() / 1000);",
    replacement: "        const sec = 999;",
    caseName: "FORCED-m6Backoff", run: (c) => forcedScenarios.m6Backoff(c),
  },
  {
    name: "open_keep_create_unknown", line: "B:212", suite: "F", expectedCode: "CREATE_UNKNOWN_BANNER",
    target: "            if (!view.invoice || view.invoice.id !== invoice.id) {\n                placeInvoice(invoice);\n                view.createdInSession = true;\n                view.createUnknown = false;",
    replacement: "            if (!view.invoice || view.invoice.id !== invoice.id) {\n                placeInvoice(invoice);\n                view.createdInSession = true;",
    caseName: "FORCED-createUnknownThenOpen", run: (c) => forcedScenarios.createUnknownThenOpen(c),
  },
  {
    name: "open_wrong_id", line: "B:1006-1007", suite: "F", expectedCode: "I1_CODE",
    target: "            } else if (res.data.invoice.id !== id) {\n                if (window.showToast) window.showToast('Phản hồi không khớp mã phiếu.', 'error');",
    replacement: "            } else if (false && res.data.invoice.id !== id) {\n                if (window.showToast) window.showToast('Phản hồi không khớp mã phiếu.', 'error');",
    caseName: "FORCED-openTable", run: (c) => forcedScenarios.openTable(c),
  },
  {
    name: "open_terminal", line: "B:1008-1009", suite: "F", expectedCode: "I1_CODE",
    target: "            } else if (res.data.invoice.status === 'approved' || res.data.invoice.status === 'rejected') {\n                if (window.showToast) window.showToast('Phiếu này đã hoàn tất', 'info');",
    replacement: "            } else if (false && (res.data.invoice.status === 'approved' || res.data.invoice.status === 'rejected')) {\n                if (window.showToast) window.showToast('Phiếu này đã hoàn tất', 'info');",
    caseName: "FORCED-openTable", run: (c) => forcedScenarios.openTable(c),
  },
  {
    name: "open_forget_unlock", line: "B:1014", suite: "F", expectedCode: "I3_REPORT_BTN",
    target: "        } finally {\n            if (view.write === token) setView({ write: null });\n            loadInvoicesHistory();\n            runTick();\n        }\n    }",
    replacement: "        } finally {\n            loadInvoicesHistory();\n            runTick();\n        }\n    }",
    caseName: "FORCED-openTable(503)", run: (c) => forcedScenarios.openTable(c, ["503"]),
  },
  {
    name: "M3_diff_id", line: "B:231", suite: "F (U: xem GATE-diffId)", expectedCode: "I1_CODE",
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
    name: "rank_downgrade", line: "B:244", suite: "F (U: xem GATE-rank)", expectedCode: "PILL_MISMATCH",
    target: "        if (newRank < curRank) {",
    replacement: "        if (false && newRank < curRank) {",
    caseName: "FORCED-rankDowngrade", run: (c) => forcedScenarios.rankDowngrade(c),
  },
  {
    name: "rank_downgrade_seed485", line: "B:244", suite: "F", expectedCode: "PILL_MISMATCH",
    target: "        if (newRank < curRank) {",
    replacement: "        if (false && newRank < curRank) {",
    caseName: "FORCED-seed485RankDowngrade(485)", run: (c) => forcedScenarios.seed485RankDowngrade(c),
  },
  {
    name: "rank_downgrade_random", line: "B:244", suite: "F", expectedCode: "PILL_MISMATCH",
    target: "        if (newRank < curRank) {",
    replacement: "        if (false && newRank < curRank) {",
    caseName: "random(dynamic)",
    skipOriginalCheck: true, // already verified across all 520 seeds above
    run: async (c, ctx) => {
      for (let s = 1; s <= RANDOM_SEEDS; s++) {
        ctx.caughtCase = `random#${s}`;
        await runRandomSeed(s, { code: c });
      }
    },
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
  const ctx = { caughtCase: m.caseName };
  if (!m.skipOriginalCheck) await m.run(billingJs, ctx);
  const mutated = mutateBillingJs(billingJs, m.target, m.replacement);
  let actualErr = null;
  try {
    await m.run(mutated, ctx);
  } catch (err) {
    actualErr = err;
  }
  if (!(actualErr instanceof CheckError)) {
    throw new Error(`Mutation [${m.name}] threw non-CheckError: ${actualErr ? actualErr.stack || actualErr.message : "NO ERROR (mutation survived!)"}`);
  }
  if (actualErr.checkCode !== m.expectedCode) {
    throw new Error(`Mutation [${m.name}] expected checkCode=${m.expectedCode}, got ${actualErr.checkCode}: ${actualErr.message}`);
  }
  console.log(`| ${m.name} | ${m.line} | ${m.suite} | ${m.expectedCode} | ${actualErr.checkCode} | ${ctx.caughtCase} |`);
}
console.log(`\nALL HARDENED FUZZ, FORCED, SELF-CHECK & ${MUTATION_TABLE.length}-MUTATION TESTS PASSED!`);
