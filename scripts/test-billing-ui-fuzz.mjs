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

// ---------------------------------------------------------------------------
// Pure Independent Reference Model (reads ZERO DOM, reads ZERO B state)
// ---------------------------------------------------------------------------
function createRefModel() {
  const m = {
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
      if (!ticket || ticket.seq <= this.walletLastSeq) return { applied: false, ok: false };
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
      if (ok && this.phase === "verifying" && this.approvedAtSeq !== null && ticket.seq > this.approvedAtSeq) {
        this.phase = "done";
        this.bumpEpoch();
        this.successToasts++;
      }
      if (ok && ticket.epoch === epochAtEntry && activeInv) {
        this.applyInvoice("overview", activeInv, ticket);
      }
      return { applied: true, ok };
    },
  };
  return m;
}

const timeoutStats = { "10000": 0, "20000": 0 };

function createFuzzRun(seed, { code = billingJs, mode = "random" } = {}) {
  const rand = mulberry32(seed);
  let now = 0;
  let timerSeq = 0;
  const timers = new Map();
  const pendingNet = [];
  const trace = [];
  const ref = createRefModel();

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

  function failWithFullTrace(msg) {
    throw new Error(`${msg}\n--- FULL TRACE (seed=${seed}, mode=${mode}) ---\n${trace.join("\n")}`);
  }

  function assertDomMatchesRef(stepLabel) {
    const cardVisible = getEl("billInvoiceCard").style.display === "block";
    const intervals = [...timers.values()].filter(t => t.type === "interval");

    // Card visibility must match ref.invoice !== null (card disappearing when ref expects invoice is an ERROR!)
    if (cardVisible !== (ref.invoice !== null)) {
      failWithFullTrace(`seed=${seed} ${stepLabel}: card visibility mismatch (dom=${cardVisible}, ref=${ref.invoice?.id || "null"})`);
    }

    // Banner visibility
    if (getEl("billCreateUnknownBanner").hidden !== !ref.createUnknown) {
      failWithFullTrace(`seed=${seed} ${stepLabel}: createUnknownBanner hidden mismatch`);
    }
    if (getEl("billingBalanceErrorBar").hidden !== !ref.walletSeenError) {
      failWithFullTrace(`seed=${seed} ${stepLabel}: billingBalanceErrorBar hidden mismatch`);
    }

    // Wallet display & store
    const expectedBalanceText = (ref.walletVerified && ref.hasSubscription) ? Number(ref.walletTopup).toLocaleString("vi-VN") : "—";
    if (getEl("topupCreditRemain").textContent !== expectedBalanceText) {
      failWithFullTrace(`seed=${seed} ${stepLabel}: I5 wallet text mismatch (dom="${getEl("topupCreditRemain").textContent}", ref="${expectedBalanceText}")`);
    }
    if (storeState.credits.topupRemaining !== ref.storeTopup) {
      failWithFullTrace(`seed=${seed} ${stepLabel}: I5 store topup mismatch (dom=${storeState.credits.topupRemaining}, ref=${ref.storeTopup})`);
    }

    // Exact success toast count (catches missing AND duplicate toasts!)
    const actualSuccessToasts = toasts.filter(t => t.type === "success").length;
    if (actualSuccessToasts !== ref.successToasts) {
      failWithFullTrace(`seed=${seed} ${stepLabel}: I6 success toast count mismatch (dom=${actualSuccessToasts}, ref=${ref.successToasts})`);
    }

    // Exact timer count (both 0 and 1!)
    const expectedTimers = ref.needsTimer() ? 1 : 0;
    if (intervals.length !== expectedTimers) {
      failWithFullTrace(`seed=${seed} ${stepLabel}: I2 timer count mismatch (dom=${intervals.length}, ref=${expectedTimers}, phase=${ref.phase}, notice=${ref.notice})`);
    }

    if (ref.invoice) {
      const inv = ref.invoice;
      const hidePay = ref.createUnknown || inv.status === "rejected";

      // Header title & code display (BOTH places!)
      if (hidePay) {
        if (getEl("invHeaderTitle").textContent.includes(inv.transfer_code)) {
          failWithFullTrace(`seed=${seed} ${stepLabel}: I1 header must hide code when createUnknown/rejected`);
        }
        if (getEl("invTransferCodeDisplay").textContent !== "—" || getEl("invQrImage").src !== "" || getEl("invAmountDisplay").textContent !== "—") {
          failWithFullTrace(`seed=${seed} ${stepLabel}: I1 body must hide QR/code/amount when createUnknown/rejected`);
        }
      } else {
        if (!getEl("invHeaderTitle").textContent.includes(inv.transfer_code)) {
          failWithFullTrace(`seed=${seed} ${stepLabel}: I1 header missing code ${inv.transfer_code}`);
        }
        if (getEl("invTransferCodeDisplay").textContent !== inv.transfer_code) {
          failWithFullTrace(`seed=${seed} ${stepLabel}: I1 code mismatch (dom=${getEl("invTransferCodeDisplay").textContent}, ref=${inv.transfer_code})`);
        }
        if (getEl("invQrImage").src !== inv.qr_url) {
          failWithFullTrace(`seed=${seed} ${stepLabel}: I1 QR mismatch`);
        }
        const expAmt = Number(inv.amount_vnd).toLocaleString("vi-VN") + " ₫";
        if (getEl("invAmountDisplay").textContent !== expAmt) {
          failWithFullTrace(`seed=${seed} ${stepLabel}: I1 amount mismatch (dom="${getEl("invAmountDisplay").textContent}", ref="${expAmt}")`);
        }
      }

      // BOTH Copy buttons
      if (getEl("btnCopyTransferCode").disabled !== hidePay || getEl("btnCopyAccountNum").disabled !== hidePay) {
        failWithFullTrace(`seed=${seed} ${stepLabel}: Copy buttons disabled state mismatch (expected=${hidePay})`);
      }

      // Report button BOTH directions (I3)
      const expectedReportEnabled = inv.status === "pending" && ref.writeReqId === null && !ref.createUnknown;
      if (!getEl("btnReportPaid").disabled !== expectedReportEnabled) {
        failWithFullTrace(`seed=${seed} ${stepLabel}: I3 btnReportPaid enabled mismatch (dom=${!getEl("btnReportPaid").disabled}, ref=${expectedReportEnabled})`);
      }

      // Pill & ALL 4 STEPS
      const pill = getEl("invStatusPill").innerHTML;
      const s1 = getEl("stepP1").innerHTML;
      const s2 = getEl("stepP2").innerHTML;
      const s3 = getEl("stepP3").innerHTML;
      const s4 = getEl("stepP4").innerHTML;
      if (!s1.includes("1. Đã tạo phiếu")) failWithFullTrace(`seed=${seed} ${stepLabel}: stepP1 mismatch`);

      if (inv.status === "approved" && ref.phase === "done" && ref.walletVerified) {
        if (!pill.includes("cấp quyền lợi") || !s4.includes("Quyền lợi đã kích hoạt")) {
          failWithFullTrace(`seed=${seed} ${stepLabel}: I4 verified done pill/step4 mismatch`);
        }
      } else if (inv.status === "approved" && ref.phase === "done" && !ref.walletVerified) {
        if (!pill.includes("Đã duyệt") || pill.includes("cấp quyền lợi") || getEl("stepP4").style.background !== "#f1f5f9") {
          failWithFullTrace(`seed=${seed} ${stepLabel}: unverified done pill/step4 mismatch`);
        }
      } else if (inv.status === "approved" && ref.phase === "verifying") {
        if (!pill.includes("Đã nhận tiền") || !s3.includes("BestSell đã nhận tiền") || getEl("stepP4").style.background !== "#f1f5f9") {
          failWithFullTrace(`seed=${seed} ${stepLabel}: verifying pill/step3/step4 mismatch`);
        }
      } else if (inv.status === "manual_review") {
        if (!pill.includes("đối soát thủ công") || !s2.includes("Shop đã báo chuyển")) {
          failWithFullTrace(`seed=${seed} ${stepLabel}: I7 manual_review pill/step2 mismatch (got pill="${pill}")`);
        }
      } else if (inv.status === "customer_reported") {
        if (!pill.includes("Đã thông báo chuyển tiền") || !s2.includes("Shop đã báo chuyển")) {
          failWithFullTrace(`seed=${seed} ${stepLabel}: I7 customer_reported pill/step2 mismatch (got pill="${pill}")`);
        }
      } else if (inv.status === "pending") {
        if (!pill.includes("Chờ chuyển khoản") || !s2.includes("Chờ chuyển khoản")) {
          failWithFullTrace(`seed=${seed} ${stepLabel}: pending pill/step2 mismatch`);
        }
      }
    }
  }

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
      } else {
        earliest.nextAt = now + earliest.ms;
      }
      earliest.fn();
      await flush();
    }
    now = target;
  };

  // Track active requests by ID so Reference Model updates accurately on TIMEOUT or RELEASE
  let netId = 0;
  const reqById = new Map();

  const fetchImpl = (path, opts = {}) => {
    const id = ++netId;
    const method = opts.method || "GET";
    const isHistory = path === "/api/billing/invoices/history";
    const isOverview = path === "/api/billing/overview";
    const isStatus = path.endsWith("/status");
    const isCreate = path === "/api/billing/invoices/create";
    const isReport = path.endsWith("/report-paid");

    // Mirror requestSeq increment for GETs (overview, status, history)
    let ticket = null;
    let isPollReq = false;
    let pollMode = null;

    if (isOverview || isStatus || isHistory) {
      ref.seq++;
      ticket = { epoch: ref.epoch, seq: ref.seq };
    }
    if (isStatus) {
      // I2 URL check: every status GET MUST ask for ref.invoice.id!
      const urlId = decodeURIComponent(path.split("/")[4]);
      if (ref.invoice && urlId !== ref.invoice.id) {
        failWithFullTrace(`seed=${seed}: I2 status URL mismatch (asked ${urlId}, expected ${ref.invoice.id})`);
      }
      isPollReq = true;
      pollMode = "open";
      ref.pollReqId = id;
    } else if (isOverview && ref.phase === "verifying" && ref.pollReqId === null && ref.writeReqId === null && opts._fromTick !== false) {
      // Detect if this overview was issued by runTick in verifying mode
      // Note: we track pollReqId explicitly via pending poll state
    }
    if (isCreate || isReport) {
      ref.writeReqId = id;
    }

    trace.push(`t=${now}:SEND#${id}:${method}:${path}${ticket ? `(seq=${ticket.seq},ep=${ticket.epoch})` : ""}`);

    let resolveP, rejectP;
    const promise = new Promise((res, rej) => { resolveP = res; rejectP = rej; });

    // Listen for AbortController signal -> 10s GET or 20s POST timeout!
    const req = {
      id, path, method, ticket, isPollReq, pollMode,
      settled: false,
      stage: isOverview ? "need_wallet" : "ready",
      walletSnap: null,
      activeSnap: null,
      preCapturedReport: null,
      forceHangTimeout: false,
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
      settleTimeout() {
        if (this.settled) return;
        this.settled = true;
        const idx = pendingNet.indexOf(this);
        if (idx >= 0) pendingNet.splice(idx, 1);
        trace.push(`t=${now}:TIMEOUT#${id}:${method}:${path}`);
        if (isCreate) {
          ref.createUnknown = true;
          ref.createdInSession = true;
          if (ref.writeReqId === id) ref.writeReqId = null;
        } else if (isReport) {
          ref.reportUnknown = true;
          ref.reportUnknownAtSeq = ref.seq;
          if (ref.writeReqId === id) ref.writeReqId = null;
        } else if (this.isPollReq) {
          if (ref.pollReqId === id) {
            ref.pollReqId = null;
            if (this.pollMode === "verifying") {
              const r = ref.afterOverview(false, null, null, this.ticket);
              if (r.applied) {
                ref.pollFailures++;
                ref.notice = ref.pollFailures >= 20 ? "poll_stopped" : "verify_error";
              }
            } else {
              ref.pollFailures++;
              ref.notice = ref.pollFailures >= 20 ? "poll_stopped" : "poll_error";
            }
          }
        } else if (isOverview) {
          ref.afterOverview(false, null, null, this.ticket);
        }
      },
      release({ forceStatus = null } = {}) {
        if (this.settled) return null;
        this.settled = true;
        if (isOverview) {
          assert.equal(this.stage, "ready", "READ_WALLET and READ_ACTIVE must occur as separate events before RELEASE");
          const fail503 = forceStatus === 503 || (forceStatus !== 200 && server.ovFailNext && rand() < 0.45);
          if (fail503) {
            trace.push(`t=${now}:REL#${id}:overview->503`);
            if (this.isPollReq) {
              if (ref.pollReqId === id) {
                ref.pollReqId = null;
                const r = ref.afterOverview(false, null, null, this.ticket);
                if (r.applied) {
                  ref.pollFailures++;
                  ref.notice = ref.pollFailures >= 20 ? "poll_stopped" : "verify_error";
                }
              }
            } else {
              ref.afterOverview(false, null, null, this.ticket);
            }
            resolveP({ ok: false, status: 503, async text() { return JSON.stringify({ ok: false, code: "BILLING_UNAVAILABLE", error: "503" }); } });
            return { kind: "overview", status: 503, reqId: id, seq: this.ticket.seq };
          }
          const body = {
            ok: true,
            credits: { planRemaining: 120, planAllowance: 300, planResetDate: "2027-02-01", topupRemaining: this.walletSnap },
            subscription: { planTier: "pro_agency", planName: "Pro", status: "ACTIVE", renewsAt: "2027-12-01T00:00:00Z", projectsUsed: 1, maxProjects: 3, membersUsed: 1, maxMembers: 10, imagesUsed: 5, maxMediaImages: 500 },
            trial: { eligible: true, claimed: false, isCurrent: false, canActivate: true, receipt: null },
            activeInvoice: this.activeSnap,
          };
          trace.push(`t=${now}:REL#${id}:overview->200(topup=${this.walletSnap},active=${this.activeSnap?.id || "null"})`);
          if (this.isPollReq) {
            if (ref.pollReqId === id) {
              ref.pollReqId = null;
              const r = ref.afterOverview(true, this.walletSnap, this.activeSnap, this.ticket);
              if (r.applied) { ref.pollFailures = 0; ref.notice = null; }
            }
          } else {
            ref.afterOverview(true, this.walletSnap, this.activeSnap, this.ticket);
          }
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify(body); } });
          return { kind: "overview", status: 200, reqId: id, seq: this.ticket.seq, activeId: this.activeSnap?.id || null };
        }
        if (isCreate) {
          const r = forceStatus === 201 ? 0.9 : rand();
          if (r < 0.12) {
            trace.push(`t=${now}:REL#${id}:create->400_code`);
            if (ref.writeReqId === id) ref.writeReqId = null;
            resolveP({ ok: false, status: 400, async text() { return JSON.stringify({ ok: false, code: "INVALID_PLAN", error: "Bad" }); } });
            return { kind: "create", status: 400, reqId: id };
          }
          if (r < 0.20) {
            server.createInvoice(500, 199000);
            trace.push(`t=${now}:REL#${id}:create->500_after_insert`);
            ref.createUnknown = true;
            ref.createdInSession = true;
            if (ref.writeReqId === id) ref.writeReqId = null;
            resolveP({ ok: false, status: 500, async text() { return JSON.stringify({ ok: false, error: "500" }); } });
            return { kind: "create", status: 500, reqId: id };
          }
          const created = server.createInvoice(500, 199000);
          trace.push(`t=${now}:REL#${id}:create->201(${created.id})`);
          ref.applyInvoice("create", created, null);
          if (ref.writeReqId === id) ref.writeReqId = null;
          resolveP({ ok: true, status: 201, async text() { return JSON.stringify({ ok: true, invoice: created }); } });
          return { kind: "create", status: 201, reqId: id, invoiceId: created.id };
        }
        if (isReport) {
          const invId = decodeURIComponent(path.split("/")[4]);
          const inv = server.find(invId);
          if (forceStatus !== 200 && rand() < 0.12) {
            trace.push(`t=${now}:REL#${id}:report->network_err`);
            ref.reportUnknown = true;
            ref.reportUnknownAtSeq = ref.seq;
            if (ref.writeReqId === id) ref.writeReqId = null;
            rejectP(new Error("NET_ERR"));
            return { kind: "report", status: 0, reqId: id };
          }
          const snap = this.preCapturedReport || (inv ? { ...inv } : null);
          trace.push(`t=${now}:REL#${id}:report->200(${invId}:${snap?.status})`);
          if (snap) ref.applyInvoice("report", snap, null);
          if (ref.writeReqId === id) ref.writeReqId = null;
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoice: snap }); } });
          return { kind: "report", status: 200, reqId: id, invoiceId: invId, invStatus: snap?.status };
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
            return { kind: "status", status: 503, reqId: id, invoiceId: invId };
          }
          const inv = server.find(invId);
          trace.push(`t=${now}:REL#${id}:status(${invId})->200(${inv?.status})`);
          if (ref.pollReqId === id) {
            ref.pollReqId = null;
            if (inv) {
              const applied = ref.applyInvoice("status", inv, this.ticket);
              if (applied) {
                ref.pollFailures = 0;
                ref.notice = null;
                if (ref.reportUnknown && ref.reportUnknownAtSeq !== null && this.ticket.seq > ref.reportUnknownAtSeq) {
                  ref.reportUnknown = false;
                  ref.reportUnknownAtSeq = null;
                }
              }
            }
          }
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoice: inv ? { ...inv } : null }); } });
          return { kind: "status", status: 200, reqId: id, invoiceId: invId, invStatus: inv?.status };
        }
        if (isHistory) {
          const list = [...server.invoices].reverse().map(i => ({ ...i }));
          trace.push(`t=${now}:REL#${id}:history->200(len=${list.length})`);
          resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true, invoices: list }); } });
          return { kind: "history", status: 200, reqId: id };
        }
        resolveP({ ok: true, status: 200, async text() { return JSON.stringify({ ok: true }); } });
        return { kind: "other", status: 200, reqId: id };
      },
    };

    // Detect verifying-mode poll overview cleanly: when ref.phase === 'verifying' and pollReqId === null and writeReqId === null
    if (isOverview && ref.phase === "verifying" && ref.pollReqId === null && ref.writeReqId === null && !opts._independent) {
      // Distinguish runTick verifying overview vs manual btnRetryOverview
      if (!manualOverviewInFlight) {
        req.isPollReq = true;
        req.pollMode = "verifying";
        ref.pollReqId = id;
      }
    }

    if (opts.signal && typeof opts.signal.addEventListener === "function") {
      opts.signal.addEventListener("abort", () => {
        req.settleTimeout();
      });
    }

    if (isReport) {
      const invId = decodeURIComponent(path.split("/")[4]);
      const inv = server.find(invId);
      if (inv && inv.status === "pending" && (mode === "directed_p12" || rand() < 0.6)) {
        inv.status = "customer_reported";
        req.preCapturedReport = { ...inv };
      }
    }

    reqById.set(id, req);
    pendingNet.push(req);
    return promise;
  };

  let manualOverviewInFlight = false;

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
    renderWorkspaceShell: () => {},
    renderTrialNotice: () => {},
    showToast: (msg, type = "info") => toasts.push({ msg, type }),
    BestSellStore: { get: () => storeState, update: (fn) => fn(storeState) },
  };

  vm.runInNewContext(code, sandbox, { filename: "saas-ui/js/billing-page.js" });

  // Helper to step ONE network event (never bundling READ_WALLET + READ_ACTIVE + RELEASE!)
  const stepOneReq = async (req, opts = {}) => {
    if (req.stage === "need_wallet") { req.readWallet(); assertDomMatchesRef("read_wallet"); return null; }
    if (req.stage === "need_active") { req.readActive(); assertDomMatchesRef("read_active"); return null; }
    const idx = pendingNet.indexOf(req);
    if (idx >= 0) pendingNet.splice(idx, 1);
    const out = req.release(opts);
    await flush();
    assertDomMatchesRef(`rel#${req.id}`);
    return out;
  };

  const drainReqCompletely = async (req, opts = {}) => {
    while (!req.settled) {
      await stepOneReq(req, opts);
    }
  };

  return {
    async run() {
      const chainHits = { p11: false, p12: false, p13: false, p14: false };

      // ----- Directed full-chain scenarios (strictly verifying every ordered step + final assertion!) -----
      if (mode === "directed_p11") {
        // P1.1: B created (201) while A open -> B reaches done -> AFTER B is done, an overview returning A is released -> card still B!
        const initOv = pendingNet.find(r => r.path === "/api/billing/overview");
        await drainReqCompletely(initOv, { forceStatus: 200 });
        for (const fn of docListeners.click || []) fn({ target: topupButtons[1] });
        await flush();
        const createReq = pendingNet.find(r => r.path === "/api/billing/invoices/create");
        await drainReqCompletely(createReq, { forceStatus: 201 });
        const invB = server.invoices[1];
        assert.equal(invA.status, "pending");
        server.approve(invB.id);
        await advanceClock(5000);
        // Drain status(B) -> verifying -> verify overview -> done
        while (ref.phase !== "done") {
          const r = pendingNet.find(x => x.path.includes(invB.id) || x.path === "/api/billing/overview");
          if (!r) { await advanceClock(5000); continue; }
          await stepOneReq(r, { forceStatus: 200 });
        }
        assert.equal(ref.phase, "done");
        // Now trigger an overview AFTER B is done via btnRetryOverview/activateTrial -> returns activeInvoice: A!
        manualOverviewInFlight = true;
        getEl("activateTrial").listeners.click[0]();
        await flush();
        const trialReq = pendingNet.find(r => r.path === "/api/billing/activate-trial");
        if (trialReq) await drainReqCompletely(trialReq, { forceStatus: 200 });
        while (pendingNet.some(r => r.path === "/api/billing/invoices/history")) {
          await drainReqCompletely(pendingNet.find(r => r.path === "/api/billing/invoices/history"), { forceStatus: 200 });
        }
        const postOv = pendingNet.find(r => r.path === "/api/billing/overview");
        manualOverviewInFlight = false;
        assert.ok(postOv, "Post-done overview must be sent");
        await stepOneReq(postOv); // READ_WALLET
        await stepOneReq(postOv); // READ_ACTIVE (picks open A!)
        assert.equal(postOv.activeSnap?.id, invA.id);
        await stepOneReq(postOv, { forceStatus: 200 }); // RELEASE
        assert.equal(getEl("invTransferCodeDisplay").textContent, invB.transfer_code);
        chainHits.p11 = true;
        return { chainHits, trace };
      }

      if (mode === "directed_p12") {
        // P1.2: status(A) sent BEFORE report-paid(A) -> POST hangs -> status(A) released approved -> POST released customer_reported -> 1 verify overview -> 1 toast!
        const initOv = pendingNet.find(r => r.path === "/api/billing/overview");
        await drainReqCompletely(initOv, { forceStatus: 200 });
        await advanceClock(5000); // fires status(A) BEFORE POST!
        const stReq = pendingNet.find(r => r.path === `/api/billing/invoices/${invA.id}/status`);
        assert.ok(stReq);
        getEl("btnReportPaid").listeners.click[0]();
        await flush();
        const rpReq = pendingNet.find(r => r.path === `/api/billing/invoices/${invA.id}/report-paid`);
        assert.ok(rpReq);
        server.approve(invA.id);
        await drainReqCompletely(stReq, { forceStatus: 200 }); // status(A) -> approved (verifying, no overview while write held!)
        assert.equal(pendingNet.filter(r => r.path === "/api/billing/overview").length, 0);
        await drainReqCompletely(rpReq, { forceStatus: 200 }); // POST -> customer_reported (ignored!), lock released, 1 verify overview fires!
        const verifyOvs = pendingNet.filter(r => r.path === "/api/billing/overview");
        assert.equal(verifyOvs.length, 1);
        await drainReqCompletely(verifyOvs[0], { forceStatus: 200 });
        assert.equal(toasts.filter(t => t.type === "success").length, 1);
        chainHits.p12 = true;
        return { chainHits, trace };
      }

      if (mode === "directed_p13") {
        // P1.3: done -> newer overview returns 503 (DOM '—') -> older overview returns 200 (discarded, DOM still '—') -> Retry 200 recovers, NO 2nd toast!
        const initOv = pendingNet.find(r => r.path === "/api/billing/overview");
        await drainReqCompletely(initOv, { forceStatus: 200 });
        server.approve(invA.id);
        await advanceClock(5000);
        while (ref.phase !== "done") {
          const r = pendingNet.find(x => x.path.includes(invA.id) || x.path === "/api/billing/overview");
          if (!r) break;
          await stepOneReq(r, { forceStatus: 200 });
        }
        // Trigger older overview #old via activateTrial finally, AND newer overview #new via Retry
        manualOverviewInFlight = true;
        getEl("activateTrial").listeners.click[0]();
        await flush();
        const trialReq = pendingNet.find(r => r.path === "/api/billing/activate-trial");
        if (trialReq) await drainReqCompletely(trialReq, { forceStatus: 200 });
        while (pendingNet.some(r => r.path === "/api/billing/invoices/history")) {
          await drainReqCompletely(pendingNet.find(r => r.path === "/api/billing/invoices/history"), { forceStatus: 200 });
        }
        const olderOv = pendingNet.find(r => r.path === "/api/billing/overview");
        assert.ok(olderOv);
        await stepOneReq(olderOv); // READ_WALLET
        await stepOneReq(olderOv); // READ_ACTIVE
        // Trigger newer overview (via btnRetryOverview click) -> release newer 503 FIRST!
        getEl("btnRetryOverview").listeners.click[0]();
        await flush();
        manualOverviewInFlight = false;
        const newerOv = pendingNet.find(r => r.path === "/api/billing/overview" && r.id !== olderOv.id);
        assert.ok(newerOv && newerOv.ticket.seq > olderOv.ticket.seq);
        await drainReqCompletely(newerOv, { forceStatus: 503 });
        assert.equal(getEl("topupCreditRemain").textContent, "—");
        // Release older 200 -> discarded, DOM still '—'!
        await stepOneReq(olderOv, { forceStatus: 200 });
        assert.equal(getEl("topupCreditRemain").textContent, "—");
        // Retry 200 -> recovers balance, still 1 success toast!
        manualOverviewInFlight = true;
        getEl("btnRetryOverview").listeners.click[0]();
        await flush();
        manualOverviewInFlight = false;
        const recOv = pendingNet.find(r => r.path === "/api/billing/overview");
        await drainReqCompletely(recOv, { forceStatus: 200 });
        assert.equal(getEl("topupCreditRemain").textContent, "145");
        assert.equal(toasts.filter(t => t.type === "success").length, 1);
        chainHits.p13 = true;
        return { chainHits, trace };
      }

      if (mode === "directed_p14") {
        // P1.4: status(A) in flight -> create returns 201 (B) -> status(B) in flight -> status(A) released 503 -> B still has 1 in-flight request & 0 errors!
        const initOv = pendingNet.find(r => r.path === "/api/billing/overview");
        await drainReqCompletely(initOv, { forceStatus: 200 });
        await advanceClock(5000);
        const stA = pendingNet.find(r => r.path === `/api/billing/invoices/${invA.id}/status`);
        assert.ok(stA);
        for (const fn of docListeners.click || []) fn({ target: topupButtons[1] });
        await flush();
        const createReq = pendingNet.find(r => r.path === "/api/billing/invoices/create");
        await drainReqCompletely(createReq, { forceStatus: 201 });
        const invB = server.invoices[1];
        const stB = pendingNet.find(r => r.path === `/api/billing/invoices/${invB.id}/status`);
        assert.ok(stB, "status(B) must be in flight");
        const pollHtmlBefore = getEl("invPollingStatus").innerHTML;
        await drainReqCompletely(stA, { forceStatus: 503 });
        assert.equal(getEl("invPollingStatus").innerHTML, pollHtmlBefore, "I8 detached status(A) 503 corrupted B polling status");
        assert.equal(pendingNet.filter(r => r.path === `/api/billing/invoices/${invB.id}/status`).length, 1);
        chainHits.p14 = true;
        return { chainHits, trace };
      }

      // ----- Random interleaving mode (with real 10s GET & 20s POST timeouts + split READ_WALLET/READ_ACTIVE) -----
      const branch = seed % 2 === 0 ? "create_B_while_A_open" : "approve_A_before_B";
      server.ovFailNext = seed % 3 === 0;
      server.stFailNext = seed % 4 === 0;
      const forcePostTimeoutSeed = seed % 17 === 0;

      const actions = branch === "create_B_while_A_open"
        ? ["tick", "report_A", "create_B", "approve_B", "tick", "ov_retry"]
        : ["tick", "report_A", "manual_review_A", "approve_A", "tick", "create_B", "approve_B", "tick"];

      let actionIdx = 0;
      for (let step = 0; step < 42; step++) {
        if (ref.createUnknown && rand() < 0.35) {
          trace.push(`t=${now}:ACT:continue_unknown`);
          ref.createUnknown = false;
          getEl("btnUnknownContinue").listeners.click[0]();
          await flush();
          assertDomMatchesRef(`step=${step}:continue_unknown`);
        }

        const doAction = actionIdx < actions.length && (pendingNet.length === 0 || rand() < 0.42);
        if (doAction) {
          const act = actions[actionIdx++];
          trace.push(`t=${now}:ACT:${act}`);
          if (act === "report_A") {
            if (!getEl("btnReportPaid").disabled) {
              getEl("btnReportPaid").listeners.click[0]();
              await flush();
              if (forcePostTimeoutSeed) {
                await advanceClock(20000); // real 20s POST timeout!
              }
            }
          } else if (act === "manual_review_A") {
            if (seed % 2 === 1) server.flagManualReview(invA.id);
          } else if (act === "create_B") {
            if (!topupButtons[1].disabled) {
              for (const fn of docListeners.click || []) fn({ target: topupButtons[1] });
              await flush();
              if (forcePostTimeoutSeed) {
                await advanceClock(20000); // real 20s POST timeout!
              }
            }
          } else if (act === "approve_A") {
            server.approve(invA.id);
          } else if (act === "approve_B") {
            if (server.invoices[1] && ref.invoice?.id === server.invoices[1].id) server.approve(server.invoices[1].id);
          } else if (act === "tick") {
            await advanceClock(5000);
          } else if (act === "ov_retry") {
            if (!getEl("btnRetryOverview").hidden) {
              manualOverviewInFlight = true;
              getEl("btnRetryOverview").listeners.click[0]();
              await flush();
              manualOverviewInFlight = false;
            }
          }
          await flush();
          assertDomMatchesRef(`step=${step}:act=${act}`);
        } else if (pendingNet.length > 0) {
          const pick = Math.floor(rand() * pendingNet.length);
          const req = pendingNet[pick];
          await stepOneReq(req);
        } else {
          await advanceClock(5000);
          assertDomMatchesRef(`step=${step}:clock_5s`);
        }
      }

      // I9 Recovery (strictly stepping READ_WALLET -> READ_ACTIVE -> RELEASE, never bundling!)
      server.ovFailNext = false;
      server.stFailNext = false;
      if (ref.createUnknown) {
        ref.createUnknown = false;
        getEl("btnUnknownContinue").listeners.click[0]();
        await flush();
      }
      for (let k = 0; k < 40; k++) {
        if (ref.invoice && ref.invoice.status !== "approved") server.approve(ref.invoice.id);
        if (ref.notice === "poll_stopped") {
          ref.pollFailures = 0;
          ref.notice = null;
          getEl("btnRetryPoll").listeners.click[0]();
          await flush();
        }
        if (pendingNet.length > 0) {
          await stepOneReq(pendingNet[0], { forceStatus: 200 });
          continue;
        }
        if ((!ref.invoice || ref.phase === "done") && ref.walletVerified) break;
        if (!getEl("btnRetryOverview").hidden) {
          manualOverviewInFlight = true;
          getEl("btnRetryOverview").listeners.click[0]();
          await flush();
          manualOverviewInFlight = false;
        } else {
          await advanceClock(5000);
        }
      }
      assertDomMatchesRef("final");
      if (ref.invoice && !ref.createUnknown && ref.notice !== "not_found") {
        if (ref.phase !== "done" || !ref.walletVerified) {
          failWithFullTrace(`seed=${seed} I9 failed to converge (phase=${ref.phase}, verified=${ref.walletVerified})`);
        }
      }
      return { chainHits, trace };
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Run 520 random seeds + 4x25 directed full-chain seeds (total 620 seeds >= 500)
// ---------------------------------------------------------------------------
const RANDOM_SEEDS = 520;
const DIRECTED_PER_CHAIN = 25;
const coverage = { p11: 0, p12: 0, p13: 0, p14: 0 };
const samples = {};

for (let s = 1; s <= RANDOM_SEEDS; s++) {
  await createFuzzRun(s, { mode: "random" }).run();
}

for (const [key, modeName, baseSeed] of [
  ["p11", "directed_p11", 1000],
  ["p12", "directed_p12", 2000],
  ["p13", "directed_p13", 3000],
  ["p14", "directed_p14", 4000],
]) {
  for (let i = 1; i <= DIRECTED_PER_CHAIN; i++) {
    const s = baseSeed + i;
    const { chainHits, trace } = await createFuzzRun(s, { mode: modeName }).run();
    if (chainHits[key]) {
      coverage[key]++;
      if (!samples[key]) samples[key] = { seed: s, trace: trace.join(" -> ") };
    }
  }
}

assert.ok(timeoutStats["10000"] > 0, `Expected real 10000ms GET timeouts > 0, got ${timeoutStats["10000"]}`);
assert.ok(timeoutStats["20000"] > 0, `Expected real 20000ms POST timeouts > 0, got ${timeoutStats["20000"]}`);
for (const k of ["p11", "p12", "p13", "p14"]) {
  assert.ok(coverage[k] >= 20, `${k} strict full-chain coverage must be >= 20, got ${coverage[k]}`);
}

console.log(`PASS [FUZZ]: ${RANDOM_SEEDS + 4 * DIRECTED_PER_CHAIN} seeds (${RANDOM_SEEDS} random + ${4 * DIRECTED_PER_CHAIN} directed) passed independent RefModel vs DOM checks (I1-I9). Timeouts fired: ${JSON.stringify(timeoutStats)}. Strict full-chain coverage: P1.1=${coverage.p11}, P1.2=${coverage.p12}, P1.3=${coverage.p13}, P1.4=${coverage.p14}.`);
for (const k of ["p11", "p12", "p13", "p14"]) {
  console.log(`  SAMPLE [${k.toUpperCase()}] seed=${samples[k].seed}: ${samples[k].trace}`);
}

// ---------------------------------------------------------------------------
// 2. Strict Fuzz Mutation Verification (32 §2.7: unexpected errors FAIL immediately, never swallowed!)
// ---------------------------------------------------------------------------
async function expectFuzzMutationToFail(name, target, replacement, expectedSubstring, runList) {
  const mutated = mutateBillingJs(billingJs, target, replacement);
  for (const { seed, mode } of runList) {
    try {
      await createFuzzRun(seed, { code: mutated, mode }).run();
    } catch (err) {
      if (String(err.message).includes(expectedSubstring)) {
        console.log(`PASS [FUZZ-MUTATION-${name}]: Caught at seed=${seed} (${mode}): ${String(err.message).split("\n")[0]}`);
        return;
      }
      // 32 §2.7: unexpected error must FAIL the test, NEVER be swallowed!
      throw new Error(`Fuzz mutation [${name}] threw UNEXPECTED error at seed=${seed}: ${err.message}`);
    }
  }
  assert.fail(`Fuzz mutation [${name}] was NOT caught with "${expectedSubstring}"!`);
}

await expectFuzzMutationToFail(
  "rank",
  "if (newRank < curRank) {",
  "if (false && newRank < curRank) {",
  "I7 manual_review pill/step2 mismatch",
  Array.from({ length: 520 }, (_, i) => ({ seed: i + 1, mode: "random" }))
);

await expectFuzzMutationToFail(
  "pollToken",
  "if (view.poll !== token) {",
  "if (false && view.poll !== token) {",
  "I8 detached status(A) 503 corrupted B polling status",
  [{ seed: 4001, mode: "directed_p14" }]
);

console.log("ALL BILLING UI INDEPENDENT-MODEL FUZZ & MUTATION TESTS PASSED!");
