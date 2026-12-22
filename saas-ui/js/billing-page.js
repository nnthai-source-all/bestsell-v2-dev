(function () {
    'use strict';

    window.renderWorkspaceShell({ active: 'billing', mode: 'tenant', title: 'AI Credits & Thanh toán' });

    const POLL_FAST_MS = 5000;
    const POLL_SLOW_MS = 30000;
    const POLL_SLOW_AFTER = 6;
    const POLL_STOP_AFTER = 20;
    const GET_TIMEOUT_MS = 10000;
    const POST_TIMEOUT_MS = 20000;

    const STATUS_RANK = {
        pending: 0,
        customer_reported: 1,
        manual_review: 2,
        approved: 3,
        rejected: 3,
    };

    function statusRank(status) {
        return Object.prototype.hasOwnProperty.call(STATUS_RANK, status) ? STATUS_RANK[status] : 0;
    }

    function phaseOf(status) {
        if (status === 'rejected') return 'done';
        if (status === 'approved') return 'verifying';
        return 'open';
    }

    let requestSeq = 0;
    let pollTimer = null;
    let pollTimerMs = null;

    const view = {
        invoice: null,
        phase: 'none',           // 'none' | 'open' | 'verifying' | 'done'
        epoch: 0,
        createdInSession: false,
        createUnknown: false,
        approvedAtSeq: null,
        write: null,             // null or token object
        poll: null,              // null or token object
        pollFailures: 0,
        notice: null,            // null | 'poll_error' | 'verify_error' | 'poll_stopped' | 'not_found'
        reportUnknown: false,
        collapsed: false,
    };

    const wallet = {
        verified: false,
        errorMessage: '',
        lastSeq: 0,
        authRequired: false,
        serverSubscription: null,
        serverTrial: null,
        trialWrite: false,
    };

    const history = {
        lastSeq: 0,
        rows: [],
        loaded: false,
        error: false,
    };

    const testFaults = {
        disableEpochGate: false,
        disableRankGate: false,
        disableDiffIdGate: false,
        disablePollTokenCheck: false,
        disableApprovedAtSeqCheck: false,
    };

    function esc(v) {
        return String(v || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    }

    async function fetchJsonWithTimeout(path, { method = 'GET', body = null, timeoutMs = GET_TIMEOUT_MS } = {}) {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const opts = { method, credentials: 'same-origin', headers: {} };
        if (controller) opts.signal = controller.signal;
        if (body !== null) {
            opts.headers['Content-Type'] = 'application/json';
            opts.body = JSON.stringify(body);
        }

        let timerId = null;
        let timedOut = false;
        const timeoutPromise = new Promise((_, reject) => {
            timerId = setTimeout(() => {
                timedOut = true;
                try { controller?.abort(); } catch { /* ignore */ }
                reject(new Error('REQUEST_TIMEOUT'));
            }, timeoutMs);
        });

        try {
            const result = await Promise.race([
                (async () => {
                    const res = await fetch(path, opts);
                    let data = null;
                    let jsonOk = false;
                    if (typeof res.text === 'function') {
                        const raw = await res.text();
                        try {
                            data = JSON.parse(raw);
                            jsonOk = true;
                        } catch {
                            data = null;
                            jsonOk = false;
                        }
                    } else if (typeof res.json === 'function') {
                        try {
                            data = await res.json();
                            jsonOk = data !== null && typeof data === 'object';
                        } catch {
                            data = null;
                            jsonOk = false;
                        }
                    }
                    return {
                        ok: Boolean(res.ok),
                        status: Number(res.status || 0),
                        data,
                        jsonOk,
                        timedOut: false,
                        networkError: false,
                    };
                })(),
                timeoutPromise,
            ]);
            return result;
        } catch {
            return {
                ok: false,
                status: 0,
                data: null,
                jsonOk: false,
                timedOut,
                networkError: !timedOut,
            };
        } finally {
            if (timerId !== null) clearTimeout(timerId);
        }
    }

    // -------------------------------------------------------------------------
    // Five state writers: bumpEpoch, setView, applyInvoice, afterOverview, applyHistory
    // -------------------------------------------------------------------------
    function bumpEpoch() {
        view.epoch++;
        view.poll = null;
        view.pollFailures = 0;
        view.notice = null;
        view.reportUnknown = false;
    }

    function setView(patch) {
        if (!patch || typeof patch !== 'object') return;
        const viewKeys = [
            'write', 'poll', 'pollFailures', 'notice', 'reportUnknown',
            'collapsed', 'createUnknown', 'createdInSession',
        ];
        for (const k of viewKeys) {
            if (Object.prototype.hasOwnProperty.call(patch, k)) {
                view[k] = patch[k];
            }
        }
        if (Object.prototype.hasOwnProperty.call(patch, 'trialWrite')) {
            wallet.trialWrite = Boolean(patch.trialWrite);
        }
        if (Object.prototype.hasOwnProperty.call(patch, 'serverTrial')) {
            wallet.serverTrial = patch.serverTrial;
        }
        commitRender();
    }

    function placeInvoice(invoice) {
        view.invoice = invoice;
        view.approvedAtSeq = invoice.status === 'approved' ? requestSeq : null;
        view.collapsed = false;
        view.phase = phaseOf(invoice.status);
        bumpEpoch();
    }

    function scrollCardIntoView() {
        const card = document.getElementById('billInvoiceCard');
        if (card && typeof card.scrollIntoView === 'function') {
            try { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { /* ignore */ }
        }
    }

    function applyInvoice(source, invoice, ticket) {
        // Row 1: null invoice -> ignore
        if (!invoice || !invoice.id) return { applied: false };

        // Row 2: read source with mismatched epoch -> ignore
        if ((source === 'status' || source === 'overview') && !testFaults.disableEpochGate) {
            if (!ticket || ticket.epoch !== view.epoch) {
                return { applied: false };
            }
        }

        // Row 3a: create -> always place, createdInSession = true, createUnknown = false
        if (source === 'create') {
            placeInvoice(invoice);
            view.createdInSession = true;
            view.createUnknown = false;
            commitRender();
            scrollCardIntoView();
            return { applied: true };
        }

        // Row 3b: open (24 §2.2) -> if empty or different id, place; if same id, fall through to Rows 7-10
        if (source === 'open') {
            if (!view.invoice || view.invoice.id !== invoice.id) {
                placeInvoice(invoice);
                view.createdInSession = true;
                view.createUnknown = false;
                commitRender();
                scrollCardIntoView();
                return { applied: true };
            }
            // Same id: clear createUnknown? Wait: 24 §2.2 says same id goes through rows 7-10 like a read.
        }

        // Row 4: empty card + overview + !createdInSession + !createUnknown + view.write === null (24 §2.1)
        if (view.invoice === null && source === 'overview' && !view.createdInSession && !view.createUnknown && view.write === null) {
            placeInvoice(invoice);
            commitRender();
            return { applied: true };
        }

        // Row 5: empty card (other sources or createdInSession/createUnknown/write busy) -> ignore
        if (view.invoice === null) return { applied: false };

        // Row 6: different id -> ignore
        if (!testFaults.disableDiffIdGate && invoice.id !== view.invoice.id) {
            return { applied: false };
        }

        // Row 7: current invoice already terminal (approved / rejected) -> ignore
        if (view.invoice.status === 'approved' || view.invoice.status === 'rejected') {
            return { applied: false };
        }

        const curRank = statusRank(view.invoice.status);
        const newRank = statusRank(invoice.status);

        // Row 8: rank downgrade -> ignore
        if (!testFaults.disableRankGate && newRank < curRank) {
            return { applied: false };
        }

        // Row 9: same id, same status -> accept without bumping epoch
        if (invoice.status === view.invoice.status) {
            view.reportUnknown = false;
            commitRender();
            return { applied: true };
        }

        // Row 10: higher rank -> update
        view.invoice = invoice;
        view.phase = phaseOf(invoice.status);
        if (invoice.status === 'approved') {
            view.approvedAtSeq = requestSeq;
        }
        bumpEpoch();
        commitRender();
        return { applied: true };
    }

    function afterOverview(result, ticket) {
        // Step 1: Wallet gate
        if (!ticket || ticket.seq <= wallet.lastSeq) {
            return { applied: false, ok: false };
        }
        wallet.lastSeq = ticket.seq;

        const ok = Boolean(result && result.ok && result.jsonOk && result.data && result.data.ok && result.data.credits);
        if (ok) {
            const data = result.data;
            wallet.verified = true;
            wallet.errorMessage = '';
            wallet.authRequired = false;
            wallet.serverSubscription = data.subscription;
            wallet.serverTrial = data.trial;
            if (typeof window.renderTrialNotice === 'function') {
                window.renderTrialNotice(wallet.serverTrial);
            }
            window.BestSellStore.update(st => {
                st.credits.planRemaining = data.credits.planRemaining;
                st.credits.planAllowance = data.credits.planAllowance;
                st.credits.planResetDate = data.credits.planResetDate;
                st.credits.topupRemaining = data.credits.topupRemaining;
                if (data.subscription?.planName) {
                    st.subscription.planName = data.subscription.planName;
                }
            });
        } else {
            wallet.verified = false;
            wallet.authRequired = Boolean(result && result.status === 401);
            wallet.errorMessage = wallet.authRequired ? '' : 'Chưa tải được số dư';
        }

        // Step 2: Capture epoch at entry
        const epochAtEntry = view.epoch;

        // Step 3: Verification (only place that fires approval success toast)
        let justVerifiedDone = false;
        if (ok && view.phase === 'verifying') {
            const seqOk = testFaults.disableApprovedAtSeqCheck || (view.approvedAtSeq !== null && ticket.seq > view.approvedAtSeq);
            if (seqOk) {
                view.phase = 'done';
                bumpEpoch();
                justVerifiedDone = true;
                if (window.showToast) {
                    window.showToast('BestSell đã xác nhận tiền về và kích hoạt quyền lợi thành công!', 'success');
                }
            }
        }

        // Step 4: Invoice part (original ticket checked against epochAtEntry)
        if (ok && ticket.epoch === epochAtEntry && result.data.activeInvoice) {
            applyInvoice('overview', result.data.activeInvoice, ticket);
        }

        commitRender();
        if (justVerifiedDone) {
            loadInvoicesHistory();
        }
        return { applied: true, ok };
    }

    function applyHistory(result, ticket) {
        if (!ticket || ticket.seq <= history.lastSeq) {
            return { applied: false };
        }
        history.lastSeq = ticket.seq;
        history.loaded = true;
        if (result && result.ok && result.jsonOk && result.data && result.data.ok && Array.isArray(result.data.invoices)) {
            history.rows = result.data.invoices;
            history.error = false;
        } else {
            history.rows = [];
            history.error = true;
        }
        commitRender();
        return { applied: true };
    }

    // -------------------------------------------------------------------------
    // Render & Timer Sync
    // -------------------------------------------------------------------------
    function commitRender() {
        render();
        syncTimer();
    }

    function desiredPollIntervalMs() {
        return view.pollFailures >= POLL_SLOW_AFTER ? POLL_SLOW_MS : POLL_FAST_MS;
    }

    function syncTimer() {
        const shouldPoll = Boolean(
            view.invoice &&
            (view.phase === 'open' || view.phase === 'verifying') &&
            view.notice !== 'poll_stopped' &&
            view.notice !== 'not_found'
        );
        if (!shouldPoll) {
            if (pollTimer !== null) {
                clearInterval(pollTimer);
                pollTimer = null;
                pollTimerMs = null;
            }
            return;
        }
        const targetMs = desiredPollIntervalMs();
        if (pollTimer === null || pollTimerMs !== targetMs) {
            if (pollTimer !== null) clearInterval(pollTimer);
            pollTimerMs = targetMs;
            pollTimer = setInterval(runTick, targetMs);
        }
    }

    function renderTrialReceipt(receipt) {
        const section = document.getElementById('trialReceipt');
        if (!section) return;
        section.hidden = !receipt;
        if (!receipt) return;
        const date = value => new Date(value).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
        const money = value => Number(value).toLocaleString('vi-VN') + ' ₫';
        document.getElementById('receiptCode').textContent = receipt.code;
        document.getElementById('receiptDate').textContent = date(receipt.issuedAt);
        document.getElementById('receiptExpiry').textContent = date(receipt.expiresAt);
        document.getElementById('receiptPrice').textContent = money(receipt.unitPriceVnd);
        document.getElementById('receiptDiscount').textContent = receipt.discountPercent + '%';
        document.getElementById('receiptTotal').textContent = money(receipt.totalVnd);
    }

    function setStepProgress(step) {
        const s1 = document.getElementById('stepP1');
        const s2 = document.getElementById('stepP2');
        const s3 = document.getElementById('stepP3');
        const s4 = document.getElementById('stepP4');
        if (!s1 || !s2 || !s3 || !s4) return;

        const setOk = (el, txt, icon = 'fa-circle-check') => {
            el.style.background = '#ecfdf5';
            el.style.borderColor = '#86efac';
            el.style.color = '#065f46';
            el.innerHTML = `<i class="fa-solid ${icon}"></i> ${txt}`;
        };
        const setProg = (el, txt, icon = 'fa-spinner fa-spin') => {
            el.style.background = '#eff6ff';
            el.style.borderColor = '#93c5fd';
            el.style.color = '#1d4ed8';
            el.innerHTML = `<i class="fa-solid ${icon}"></i> ${txt}`;
        };
        const setWait = (el, txt, icon = 'fa-clock') => {
            el.style.background = '#f1f5f9';
            el.style.borderColor = '#cbd5e1';
            el.style.color = '#64748b';
            el.innerHTML = `<i class="fa-solid ${icon}"></i> ${txt}`;
        };

        if (step === 1) {
            setOk(s1, '1. Đã tạo phiếu', 'fa-file-invoice');
            setProg(s2, '2. Chờ chuyển khoản', 'fa-paper-plane');
            setWait(s3, '3. BestSell xác nhận');
            setWait(s4, '4. Quyền lợi kích hoạt');
        } else if (step === 2) {
            setOk(s1, '1. Đã tạo phiếu', 'fa-file-invoice');
            setOk(s2, '2. Shop đã báo chuyển', 'fa-circle-check');
            setProg(s3, '3. Đang đối soát MB', 'fa-spinner fa-spin');
            setWait(s4, '4. Quyền lợi kích hoạt');
        } else if (step >= 3) {
            setOk(s1, '1. Đã tạo phiếu', 'fa-file-invoice');
            setOk(s2, '2. Shop đã chuyển', 'fa-circle-check');
            setOk(s3, '3. BestSell đã nhận tiền', 'fa-circle-check');
            setOk(s4, '4. Quyền lợi đã kích hoạt!', 'fa-trophy');
        }
    }

    function renderWalletsAndPlan() {
        const st = window.BestSellStore.get();
        const showCredits = Boolean(wallet.verified && wallet.serverSubscription);
        const planBar = document.getElementById('planCreditBar');
        const planTrack = planBar?.parentElement;
        const balanceErrBar = document.getElementById('billingBalanceErrorBar');
        const balanceErrEl = document.getElementById('billingBalanceError');
        const retryOvBtn = document.getElementById('btnRetryOverview');

        document.getElementById('planCreditRemain').textContent = showCredits ? (st.credits.planRemaining || 0).toLocaleString('vi-VN') : '—';
        document.getElementById('planAllowance').textContent = showCredits ? (st.credits.planAllowance ?? 0).toLocaleString('vi-VN') : '—';
        document.getElementById('planResetDate').textContent = showCredits ? (st.credits.planResetDate || 'Ngày 01 hàng tháng') : '—';
        if (showCredits) {
            const pct = Math.min(100, Math.round(((st.credits.planRemaining || 0) / Math.max(1, st.credits.planAllowance ?? 0)) * 100));
            if (planTrack) planTrack.hidden = false;
            if (planBar) planBar.style.width = pct + '%';
        } else {
            if (planTrack) planTrack.hidden = true;
            if (planBar) planBar.style.width = '0%';
        }

        const hasErr = Boolean(wallet.errorMessage);
        if (balanceErrBar) balanceErrBar.hidden = !hasErr;
        if (balanceErrEl) {
            balanceErrEl.hidden = !hasErr;
            balanceErrEl.textContent = wallet.errorMessage || '';
        }
        if (retryOvBtn) {
            retryOvBtn.hidden = !hasErr;
            retryOvBtn.disabled = false;
        }

        document.getElementById('topupCreditRemain').textContent = showCredits ? (st.credits.topupRemaining || 0).toLocaleString('vi-VN') : '—';
        document.getElementById('subPlanName').textContent = wallet.serverSubscription ? st.subscription.planName : 'Đang tải';
        document.getElementById('subStatusBadge').textContent = wallet.serverSubscription
            ? ({ EXPIRED: 'Đã hết hạn', GRACE: 'Đang trong 14 ngày ân hạn', LEGACY_NO_EXPIRY: 'Chưa xác định kỳ hạn', ACTIVE: 'Đang hoạt động' }[wallet.serverSubscription.status] || 'Đang tải')
            : 'Đang tải';
        document.getElementById('subRenewDate').textContent = wallet.serverSubscription?.renewsAt
            ? new Date(wallet.serverSubscription.renewsAt).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
            : 'Chưa có hạn ghi nhận';

        const summary = document.getElementById('planSummary');
        const trialOffer = document.getElementById('trialOffer');
        if (wallet.authRequired) {
            if (summary) {
                summary.hidden = false;
                const h3 = summary.querySelector('h3');
                if (h3) h3.textContent = 'Đăng nhập để xem gói của cửa hàng';
                const login = document.getElementById('trialLogin');
                if (login) {
                    const link = login.cloneNode(true);
                    link.removeAttribute('id');
                    link.hidden = false;
                    link.textContent = 'Đăng nhập';
                    summary.querySelector('p')?.replaceChildren(link);
                }
            }
        } else if (wallet.errorMessage && !wallet.serverSubscription) {
            if (summary) {
                const h3 = summary.querySelector('h3');
                if (h3) h3.textContent = 'Chưa tải được thông tin gói';
            }
        } else {
            const paid = ['starter', 'pro_agency', 'enterprise'].includes(wallet.serverSubscription?.planTier) && !wallet.serverTrial?.isCurrent;
            if (summary && wallet.serverSubscription && wallet.serverTrial) {
                summary.hidden = !paid;
                if (trialOffer) trialOffer.hidden = paid;
                if (paid) {
                    summary.querySelector('h3').textContent = 'Gói hiện tại · ' + wallet.serverSubscription.planName;
                    summary.querySelector('p').textContent = document.getElementById('subStatusBadge').textContent + ' · ' + document.getElementById('subRenewDate').textContent;
                    const a = summary.querySelector('a');
                    if (a) a.hidden = false;
                }
            }
        }

        const trialButton = document.getElementById('activateTrial');
        if (trialButton) {
            trialButton.disabled = wallet.trialWrite || !(wallet.serverTrial?.eligible && wallet.serverTrial.canActivate);
            trialButton.textContent = wallet.serverTrial?.claimed ? 'Đã kích hoạt gói khởi nghiệp' : 'Kích hoạt gói khởi nghiệp (0đ)';
            if (wallet.serverTrial && !wallet.serverTrial.claimed && !wallet.serverTrial.eligible) trialButton.textContent = 'Đã có gói thuê bao';
            if (wallet.serverTrial?.eligible && !wallet.serverTrial.canActivate) trialButton.textContent = 'Chủ cửa hàng có thể kích hoạt';
        }

        renderTrialReceipt(wallet.serverTrial?.receipt);

        const badge = document.getElementById('subStatusBadge');
        if (wallet.serverTrial?.isCurrent) {
            document.getElementById('subPlanName').textContent = 'Gói khởi nghiệp';
            badge.textContent = wallet.serverTrial.expired ? 'Đã hết hạn' : wallet.serverTrial.daysRemaining <= 30
                ? 'Dùng thử còn ' + wallet.serverTrial.daysRemaining + ' ngày' : 'Đang hoạt động';
            badge.style.color = wallet.serverTrial.expired || wallet.serverTrial.daysRemaining <= 30 ? '#92400e' : '#166534';
        } else {
            badge.style.color = '';
        }

        const quotas = wallet.serverSubscription ? [
            { label: 'Dự án Studio BĐS', used: wallet.serverSubscription.projectsUsed, max: wallet.serverSubscription.maxProjects },
            { label: 'Thành viên đang hoạt động', used: wallet.serverSubscription.membersUsed, max: wallet.serverSubscription.maxMembers },
            { label: 'Ảnh chuẩn web', used: wallet.serverSubscription.imagesUsed, max: wallet.serverSubscription.maxMediaImages }
        ].filter(q => Number.isFinite(q.used) && Number.isFinite(q.max)) : [];
        document.getElementById('quotaBarsGrid').innerHTML = quotas.map(q => {
            const p = Math.min(100, Math.round((q.used / Math.max(1, q.max)) * 100));
            return `
                <div class="card-subtle" style="padding:12px;">
                    <div style="display:flex;justify-content:space-between;font-size:0.8rem;margin-bottom:6px;">
                        <span>${q.label}</span>
                        <strong>${q.used.toLocaleString('vi-VN')} / ${q.max.toLocaleString('vi-VN')}</strong>
                    </div>
                    <div class="progress-track"><div class="progress-fill" style="width:${p}%;"></div></div>
                </div>
            `;
        }).join('');

        document.getElementById('ledgerTableBody').innerHTML =
            '<tr><td colspan="6">Chưa có nhật ký từ máy chủ. Xem các phiếu thanh toán trong Lịch sử hóa đơn.</td></tr>';
    }

    function renderInvoiceSection() {
        const unknownBanner = document.getElementById('billCreateUnknownBanner');
        if (unknownBanner) unknownBanner.hidden = !view.createUnknown;

        // Lock/unlock 4 create buttons
        const createLocked = Boolean(view.write !== null || view.createUnknown);
        const planBtn = document.getElementById('btnCreatePlanInvoice');
        if (planBtn) planBtn.disabled = createLocked;
        document.querySelectorAll('[data-bill-create-topup]').forEach(btn => {
            btn.disabled = createLocked;
        });

        const card = document.getElementById('billInvoiceCard');
        if (!card) return;

        const inv = view.invoice;
        if (!inv) {
            card.style.display = 'none';
            return;
        }

        card.style.display = 'block';

        // Header title: hide transfer_code when createUnknown (24 §3.1)
        const titleEl = document.getElementById('invHeaderTitle');
        if (titleEl) {
            titleEl.textContent = view.createUnknown
                ? 'Phiếu thanh toán BestSell VietQR'
                : `Phiếu thanh toán BestSell VietQR: #${inv.transfer_code}`;
        }

        // Toggle collapse button & body
        const toggleBtn = document.getElementById('btnCloseInvoiceCard');
        if (toggleBtn) {
            toggleBtn.innerHTML = view.collapsed
                ? '<i class="fa-solid fa-chevron-down"></i> Mở lại'
                : '<i class="fa-solid fa-chevron-up"></i> Thu gọn';
        }
        const cardBody = document.getElementById('invCardBody');
        if (cardBody) cardBody.hidden = view.collapsed;

        // Hide QR, amount, transfer code & lock both copy buttons when createUnknown (20 §2 + 24 §3.1)
        const qrBox = document.getElementById('invQrBox');
        const qrImg = document.getElementById('invQrImage');
        const amountBox = document.getElementById('invAmountBox');
        const amountEl = document.getElementById('invAmountDisplay');
        const codeBox = document.getElementById('invTransferCodeBox');
        const codeEl = document.getElementById('invTransferCodeDisplay');
        const copyCodeBtn = document.getElementById('btnCopyTransferCode');
        const copyAccBtn = document.getElementById('btnCopyAccountNum');

        if (view.createUnknown) {
            if (qrBox) qrBox.hidden = true;
            if (amountBox) amountBox.hidden = true;
            if (codeBox) codeBox.hidden = true;
            if (qrImg) qrImg.src = '';
            if (amountEl) amountEl.textContent = '—';
            if (codeEl) codeEl.textContent = '—';
            if (copyCodeBtn) copyCodeBtn.disabled = true;
            if (copyAccBtn) copyAccBtn.disabled = true;
        } else {
            if (qrBox) qrBox.hidden = false;
            if (amountBox) amountBox.hidden = false;
            if (codeBox) codeBox.hidden = false;
            if (qrImg) qrImg.src = inv.qr_url || '';
            if (amountEl) amountEl.textContent = Number(inv.amount_vnd || 0).toLocaleString('vi-VN') + ' ₫';
            if (codeEl) codeEl.textContent = inv.transfer_code || '—';
            if (copyCodeBtn) copyCodeBtn.disabled = false;
            if (copyAccBtn) copyAccBtn.disabled = false;
        }

        const entDesc = inv.credits_grant > 0
            ? `+${Number(inv.credits_grant).toLocaleString('vi-VN')} AI Credits (Ví Mua Thêm)`
            : (inv.plan_tier ? `Gói SaaS: ${inv.plan_tier.toUpperCase()}` : 'Dịch vụ BestSell');
        const entEl = document.getElementById('invEntitlementDisplay');
        if (entEl) entEl.textContent = entDesc;

        // Pill, steps & reportPaid button per 16 §2.8 + 24 §3.4
        const pill = document.getElementById('invStatusPill');
        const reportBtn = document.getElementById('btnReportPaid');
        const canReport = inv.status === 'pending' && view.write === null && !view.createUnknown;

        if (inv.status === 'approved' && view.phase === 'done') {
            setStepProgress(4);
            pill.className = 'pill pill-live';
            pill.innerHTML = wallet.verified
                ? '<i class="fa-solid fa-circle-check"></i> Đã duyệt &amp; cấp quyền lợi'
                : '<i class="fa-solid fa-circle-check"></i> Đã duyệt';
            if (reportBtn) {
                reportBtn.disabled = true;
                reportBtn.className = 'btn btn-secondary';
                reportBtn.innerHTML = '<i class="fa-solid fa-check"></i> Đã hoàn tất';
            }
        } else if (inv.status === 'approved' && view.phase === 'verifying') {
            setStepProgress(3);
            pill.className = 'pill pill-proto';
            pill.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đã nhận tiền, đang cập nhật số dư';
            if (reportBtn) {
                reportBtn.disabled = true;
                reportBtn.className = 'btn btn-secondary';
                reportBtn.innerHTML = '<i class="fa-solid fa-check"></i> Đang xác minh số dư';
            }
        } else if (inv.status === 'rejected') {
            setStepProgress(1);
            pill.className = 'pill pill-warn';
            pill.innerHTML = '<i class="fa-solid fa-circle-xmark"></i> Phiếu không được duyệt';
            if (reportBtn) {
                reportBtn.disabled = true;
                reportBtn.className = 'btn btn-secondary';
                reportBtn.innerHTML = '<i class="fa-solid fa-ban"></i> Không được duyệt';
            }
        } else if (inv.status === 'manual_review') {
            setStepProgress(2);
            pill.className = 'pill pill-warn';
            pill.innerHTML = '<i class="fa-solid fa-magnifying-glass"></i> Đang đối soát thủ công';
            if (reportBtn) {
                reportBtn.disabled = true;
                reportBtn.className = 'btn btn-secondary';
                reportBtn.innerHTML = '<i class="fa-solid fa-clock"></i> Đang đối soát thủ công';
            }
        } else if (inv.status === 'customer_reported') {
            setStepProgress(2);
            pill.className = 'pill pill-proto';
            pill.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Đã thông báo chuyển tiền';
            if (reportBtn) {
                reportBtn.disabled = true;
                reportBtn.className = 'btn btn-secondary';
                reportBtn.innerHTML = '<i class="fa-solid fa-check"></i> Đã báo chuyển (Chờ MB)';
            }
        } else {
            setStepProgress(1);
            pill.className = 'pill pill-plan';
            pill.innerHTML = '<i class="fa-solid fa-clock"></i> Chờ chuyển khoản';
            if (reportBtn) {
                reportBtn.disabled = !canReport;
                reportBtn.className = canReport ? 'btn btn-primary' : 'btn btn-secondary';
                reportBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Tôi đã chuyển khoản';
            }
        }

        // Poll status bar & Retry Poll button (always visible even when collapsed!)
        const pollEl = document.getElementById('invPollingStatus');
        const retryPollBtn = document.getElementById('btnRetryPoll');
        const sec = Math.round(desiredPollIntervalMs() / 1000);

        let pollHtml = '';
        let showRetryPoll = false;
        if (view.notice === 'not_found') {
            pollHtml = '<span style="color:#b45309;"><i class="fa-solid fa-triangle-exclamation"></i> Không tìm thấy phiếu, vui lòng tải lại trang</span>';
        } else if (view.notice === 'poll_stopped') {
            pollHtml = view.reportUnknown
                ? '<span style="color:#b45309;"><i class="fa-solid fa-triangle-exclamation"></i> Chưa rõ đã ghi nhận hay chưa. Tạm dừng tự động kiểm tra.</span>'
                : '<span style="color:#b45309;"><i class="fa-solid fa-triangle-exclamation"></i> Tạm dừng tự động kiểm tra</span>';
            showRetryPoll = true;
        } else if (view.phase === 'done') {
            if (inv.status === 'rejected') {
                pollHtml = '<span style="color:#b91c1c;"><i class="fa-solid fa-circle-xmark"></i> Phiếu không được duyệt.</span>';
            } else {
                pollHtml = '<strong style="color:#059669;"><i class="fa-solid fa-check"></i> Khoản tiền đã được Ban quản trị duyệt!</strong>';
            }
        } else if (view.reportUnknown) {
            pollHtml = `<span style="color:#b45309;"><i class="fa-solid fa-triangle-exclamation"></i> Chưa rõ đã ghi nhận hay chưa, hệ thống đang kiểm tra lại trạng thái phiếu (mỗi ${sec} giây)…</span>`;
        } else if (view.notice === 'verify_error') {
            pollHtml = `<span style="color:#b45309;"><i class="fa-solid fa-triangle-exclamation"></i> Chưa tải được số dư sau đối soát, đang tự động thử lại mỗi ${sec} giây…</span>`;
        } else if (view.notice === 'poll_error') {
            pollHtml = `<span style="color:#b45309;"><i class="fa-solid fa-triangle-exclamation"></i> Chưa kiểm tra được trạng thái thanh toán, đang tự động thử lại mỗi ${sec} giây…</span>`;
        } else if (view.phase === 'verifying') {
            pollHtml = `<i class="fa-solid fa-rotate fa-spin"></i> Đã nhận tiền, đang xác minh số dư (mỗi ${sec} giây)…`;
        } else {
            pollHtml = `<i class="fa-solid fa-rotate fa-spin"></i> Tự động kiểm tra đối soát mỗi ${sec} giây…`;
        }

        if (pollEl) pollEl.innerHTML = pollHtml;
        if (retryPollBtn) {
            retryPollBtn.hidden = !showRetryPoll;
            retryPollBtn.disabled = false;
        }
    }

    function renderHistoryTable() {
        const tbody = document.getElementById('invoicesTableBody');
        const noticeEl = document.getElementById('invoicesHistoryNotice');
        if (!tbody) return;

        if (history.error) {
            if (noticeEl) {
                noticeEl.hidden = false;
                noticeEl.textContent = 'Không tải được lịch sử phiếu. Vui lòng bấm Tải lại.';
            }
            tbody.innerHTML = '<tr><td colspan="7" style="color:#b45309;">Không tải được lịch sử phiếu. Vui lòng bấm nút "Tải lại" ở trên.</td></tr>';
            return;
        }

        if (noticeEl) {
            noticeEl.hidden = true;
            noticeEl.textContent = '';
        }

        if (!history.loaded) {
            tbody.innerHTML = '<tr><td colspan="7" class="muted-text">Đang tải lịch sử phiếu…</td></tr>';
            return;
        }

        if (history.rows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" class="muted-text">Chưa có phiếu thanh toán nào.</td></tr>';
            return;
        }

        const openDisabled = view.write !== null;
        tbody.innerHTML = history.rows.map(inv => {
            const isApproved = inv.status === 'approved';
            const isRejected = inv.status === 'rejected';
            const isManualReview = inv.status === 'manual_review';
            const isReported = inv.status === 'customer_reported';
            const trialInvoice = inv.approved_by === 'system_trial' || (isApproved && inv.plan_tier === 'basic_1site' && Number(inv.amount_vnd) === 0 && inv.duration_months === 3);

            let stPill = '<span class="pill pill-plan">Chờ chuyển</span>';
            if (isApproved) stPill = '<span class="pill pill-live"><i class="fa-solid fa-check"></i> Đã thanh toán</span>';
            else if (isRejected) stPill = '<span class="pill pill-warn">Không được duyệt</span>';
            else if (isManualReview) stPill = '<span class="pill pill-warn">Đang đối soát thủ công</span>';
            else if (isReported) stPill = '<span class="pill pill-proto">Đã báo chuyển</span>';

            const desc = inv.credits_grant > 0
                ? `Mua thêm +${Number(inv.credits_grant).toLocaleString('vi-VN')} AI Credits`
                : (inv.plan_tier ? `Gói thuê bao ${inv.plan_tier.toUpperCase()}` : 'Dịch vụ BestSell');

            const isOpenable = !trialInvoice && (inv.status === 'pending' || isReported || isManualReview);
            const isCurrent = Boolean(view.invoice && view.invoice.id === inv.id);
            let actionCell = '—';
            if (isCurrent) {
                actionCell = '<span class="pill pill-live">Đang mở</span>';
            } else if (isOpenable) {
                actionCell = `<button type="button" class="btn btn-secondary btn-xs" data-bill-open-invoice="${esc(inv.id)}"${openDisabled ? ' disabled' : ''}>Mở phiếu</button>`;
            }

            return `<tr>
                <td class="mono"><strong>${esc(inv.transfer_code)}</strong><div class="muted-text" style="font-size:0.7rem;">ID: ${esc(inv.id)}</div></td>
                <td class="muted-text">${esc((inv.created_at || '').slice(0, 10))}</td>
                <td><strong>${esc(desc)}</strong></td>
                <td><strong>${Number(inv.amount_vnd || 0).toLocaleString('vi-VN')} ₫</strong></td>
                <td>${trialInvoice ? 'Kích hoạt 0 ₫' : 'VietQR (MB - Lê Kim Phương)'}</td>
                <td>${trialInvoice ? 'Đã kích hoạt' : stPill}</td>
                <td>${actionCell}</td>
            </tr>`;
        }).join('');
    }

    function render() {
        renderWalletsAndPlan();
        renderInvoiceSection();
        renderHistoryTable();
    }

    // -------------------------------------------------------------------------
    // Network Actions (GET / POST)
    // -------------------------------------------------------------------------
    async function loadBillingOverview() {
        const ticket = { epoch: view.epoch, seq: ++requestSeq };
        const res = await fetchJsonWithTimeout('/api/billing/overview', { method: 'GET', timeoutMs: GET_TIMEOUT_MS });
        return afterOverview(res, ticket);
    }

    async function loadInvoicesHistory() {
        const ticket = { epoch: view.epoch, seq: ++requestSeq };
        const res = await fetchJsonWithTimeout('/api/billing/invoices/history', { method: 'GET', timeoutMs: GET_TIMEOUT_MS });
        return applyHistory(res, ticket);
    }

    async function runTick() {
        if (
            view.poll !== null ||
            view.write !== null ||
            !view.invoice ||
            (view.phase !== 'open' && view.phase !== 'verifying') ||
            view.notice === 'poll_stopped' ||
            view.notice === 'not_found'
        ) {
            return;
        }

        const token = {};
        view.poll = token;
        const ticket = { epoch: view.epoch, seq: ++requestSeq };
        const mode = view.phase;
        const targetId = view.invoice.id;

        const res = mode === 'verifying'
            ? await fetchJsonWithTimeout('/api/billing/overview', { method: 'GET', timeoutMs: GET_TIMEOUT_MS })
            : await fetchJsonWithTimeout(`/api/billing/invoices/${encodeURIComponent(targetId)}/status`, { method: 'GET', timeoutMs: GET_TIMEOUT_MS });

        // Single synchronous commit point after await (20 §4)
        if (!testFaults.disablePollTokenCheck && view.poll !== token) {
            return;
        }
        view.poll = null;

        if (mode === 'verifying') {
            const r = afterOverview(res, ticket);
            if (!r.applied) {
                commitRender();
                return;
            }
            if (r.ok) {
                view.pollFailures = 0;
                view.notice = null;
            } else {
                view.pollFailures++;
                view.notice = view.pollFailures >= POLL_STOP_AFTER ? 'poll_stopped' : 'verify_error';
            }
            commitRender();
            return;
        }

        // mode === 'open'
        if (res.ok && res.jsonOk && res.data && res.data.ok && res.data.invoice) {
            const r = applyInvoice('status', res.data.invoice, ticket);
            if (r.applied) {
                view.pollFailures = 0;
                view.notice = null;
                view.reportUnknown = false;
            }
            commitRender();
            if (view.phase === 'verifying') {
                runTick();
            }
            return;
        }

        if (res.status === 404) {
            view.notice = 'not_found';
            commitRender();
            return;
        }

        view.pollFailures++;
        view.notice = view.pollFailures >= POLL_STOP_AFTER ? 'poll_stopped' : 'poll_error';
        commitRender();
    }

    async function createInvoice(payload) {
        if (view.write !== null || view.createUnknown) return;
        const token = {};
        setView({ write: token });

        const res = await fetchJsonWithTimeout('/api/billing/invoices/create', {
            method: 'POST',
            body: payload,
            timeoutMs: POST_TIMEOUT_MS,
        });

        const certainCreated = res.status === 201 && res.jsonOk && res.data && res.data.ok && res.data.invoice && res.data.invoice.id;
        const certainNotCreated = res.status >= 400 && res.status < 500 && res.jsonOk && res.data && Boolean(res.data.code);

        if (certainCreated) {
            applyInvoice('create', res.data.invoice, null);
            if (window.showToast) window.showToast('Đã tạo phiếu thanh toán VietQR. Quý khách vui lòng quét mã MB.');
        } else if (certainNotCreated) {
            const msg = res.data.message || res.data.error || ('HTTP ' + res.status);
            if (window.showToast) window.showToast(msg, 'error');
            else alert(msg);
        } else {
            // 24 §2.3: set createUnknown and createdInSession BEFORE releasing view.write
            view.createUnknown = true;
            view.createdInSession = true;
        }

        if (view.write === token) view.write = null;
        commitRender();
        loadInvoicesHistory();
        runTick();
    }

    async function reportPaid() {
        if (view.write !== null || view.createUnknown || !view.invoice || view.invoice.status !== 'pending') return;
        const token = {};
        const targetId = view.invoice.id;
        setView({ write: token });

        const res = await fetchJsonWithTimeout(`/api/billing/invoices/${encodeURIComponent(targetId)}/report-paid`, {
            method: 'POST',
            timeoutMs: POST_TIMEOUT_MS,
        });

        if (res.ok && res.jsonOk && res.data && res.data.ok && res.data.invoice) {
            const r = applyInvoice('report', res.data.invoice, null);
            if (r.applied && view.invoice?.id === targetId && view.invoice?.status === 'customer_reported') {
                if (window.showToast) window.showToast('Đã gửi thông báo. Ban quản trị BestSell sẽ đối soát tiền về tài khoản MB.');
            }
        } else if (res.status > 0 && res.jsonOk && res.data) {
            const msg = res.data.message || res.data.error || ('HTTP ' + res.status);
            if (window.showToast) window.showToast(msg, 'error');
            else alert(msg);
        } else {
            // 24 §3.3: report timeout/network error -> dedicated message, NOT createUnknown, preserves poll_stopped
            view.reportUnknown = true;
        }

        if (view.write === token) view.write = null;
        commitRender();
        loadInvoicesHistory();
        runTick();
    }

    async function openInvoice(id) {
        if (view.write !== null || !id) return;
        const token = {};
        setView({ write: token });

        const res = await fetchJsonWithTimeout(`/api/billing/invoices/${encodeURIComponent(id)}/status`, {
            method: 'GET',
            timeoutMs: GET_TIMEOUT_MS,
        });

        if (!res.ok || !res.jsonOk || !res.data || !res.data.ok || !res.data.invoice) {
            if (window.showToast) window.showToast('Không mở được phiếu. Vui lòng thử lại.', 'error');
        } else if (res.data.invoice.id !== id) {
            if (window.showToast) window.showToast('Phản hồi không khớp mã phiếu.', 'error');
        } else if (res.data.invoice.status === 'approved' || res.data.invoice.status === 'rejected') {
            if (window.showToast) window.showToast('Phiếu này đã hoàn tất', 'info');
        } else {
            applyInvoice('open', res.data.invoice, null);
        }

        if (view.write === token) view.write = null;
        commitRender();
        loadInvoicesHistory();
        runTick();
    }

    function switchBillTab(tab, btn) {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('#bill-ledger, #bill-invoices').forEach(p => p.classList.remove('active'));
        if (btn) btn.classList.add('active');
        document.getElementById('bill-' + tab)?.classList.add('active');
        if (tab === 'invoices') {
            loadInvoicesHistory();
        }
    }

    function copyText(txt, label) {
        navigator.clipboard?.writeText(txt).then(() => {
            if (window.showToast) window.showToast(`Đã sao chép ${label || 'nội dung'}: ${txt}`);
        }).catch(() => {
            prompt('Sao chép thủ công:', txt);
        });
    }

    // Simulations for offline demo (unchanged)
    function simUseCredits(amount, label) {
        const res = window.BestSellStore.consumeAiCredits(amount, label);
        if (!res.ok) return window.showToast(res.reason, 'error');
        render();
        window.showToast(`Đã trừ ${amount} Cr (Ví gói: ${res.planUsed}, Ví mua thêm: ${res.topupUsed}).`);
    }

    function simTopup(amount, price) {
        window.BestSellStore.topupAiCredits(amount, price);
        render();
        window.showToast(`Đã mô phỏng nạp +${amount} AI Credits vào Ví Mua Thêm.`);
    }

    function switchPlanSim(planId) {
        const map = {
            starter: { name: 'Starter (Đề xuất)', sites: 1, lps: 10, staff: 2, storage: 5, cr: 500 },
            pro: { name: 'Pro (Đề xuất)', sites: 3, lps: 50, staff: 10, storage: 50, cr: 2000 },
            enterprise: { name: 'Enterprise (Hợp đồng)', sites: 99, lps: 500, staff: 100, storage: 200, cr: 10000 }
        };
        const cfg = map[planId];
        if (!cfg) return;
        window.BestSellStore.update(st => {
            st.subscription.planId = planId;
            st.subscription.planName = cfg.name;
            st.subscription.websitesLimit = cfg.sites;
            st.subscription.landingLimit = cfg.lps;
            st.subscription.staffLimit = cfg.staff;
            st.subscription.storageLimitGb = cfg.storage;
            st.credits.planAllowance = cfg.cr;
            st.credits.planRemaining = cfg.cr;
        });
        render();
        window.showToast('Đã mô phỏng chuyển đổi sang ' + cfg.name);
    }

    // Initialize UI
    commitRender();
    loadBillingOverview();
    loadInvoicesHistory();

    // Event Bindings
    document.getElementById('activateTrial')?.addEventListener('click', async () => {
        if (wallet.trialWrite) return;
        const feedback = document.getElementById('trialFeedback');
        setView({ trialWrite: true });
        if (feedback) {
            feedback.hidden = false;
            feedback.textContent = 'Đang kích hoạt…';
        }
        try {
            const res = await fetchJsonWithTimeout('/api/billing/activate-trial', {
                method: 'POST',
                body: {},
                timeoutMs: POST_TIMEOUT_MS,
            });
            if (res.ok && res.jsonOk && res.data && res.data.ok) {
                if (feedback) feedback.textContent = 'Đã kích hoạt gói khởi nghiệp.';
                setView({ serverTrial: res.data.trial });
                await loadInvoicesHistory();
            } else {
                const msg = res.data?.message || res.data?.error || (res.status ? 'HTTP ' + res.status : 'Không thể kích hoạt lúc này');
                if (feedback) feedback.textContent = msg;
            }
        } finally {
            await loadBillingOverview();
            setView({ trialWrite: false });
        }
    });

    document.getElementById('btnCloseInvoiceCard')?.addEventListener('click', () => {
        setView({ collapsed: !view.collapsed });
    });

    document.getElementById('btnRetryOverview')?.addEventListener('click', () => {
        loadBillingOverview();
    });

    document.getElementById('btnRetryPoll')?.addEventListener('click', () => {
        setView({ pollFailures: 0, notice: null });
        runTick();
    });

    document.getElementById('btnUnknownViewHistory')?.addEventListener('click', () => {
        const invTabBtn = document.querySelector('[data-bill-tab="invoices"]');
        switchBillTab('invoices', invTabBtn);
    });

    document.getElementById('btnUnknownContinue')?.addEventListener('click', () => {
        setView({ createUnknown: false });
    });

    document.getElementById('btnReloadHistory')?.addEventListener('click', () => {
        loadInvoicesHistory();
    });

    document.getElementById('btnReportPaid')?.addEventListener('click', reportPaid);

    document.getElementById('btnCopyTransferCode')?.addEventListener('click', () => {
        if (view.createUnknown) return;
        if (view.invoice?.transfer_code) {
            copyText(view.invoice.transfer_code, 'Mã chuyển khoản');
        }
    });

    document.getElementById('btnCopyAccountNum')?.addEventListener('click', () => {
        if (view.createUnknown) return;
        copyText('0819005040', 'Số tài khoản MB');
    });

    document.getElementById('btnCreatePlanInvoice')?.addEventListener('click', () => {
        const sel = document.getElementById('selectPlanToPay');
        if (!sel) return;
        const [planTier, amountStr] = sel.value.split(':');
        createInvoice({
            type: 'plan_renewal',
            planTier,
            amountVnd: Number(amountStr),
            durationMonths: 12,
            sku: 'plan-' + planTier + '-12m-v2',
            walletTarget: 'plan',
        });
    });

    document.addEventListener('click', (e) => {
        const openBtn = e.target.closest('[data-bill-open-invoice]');
        if (openBtn) {
            openInvoice(openBtn.getAttribute('data-bill-open-invoice'));
            return;
        }

        const u = e.target.closest('[data-bill-use]');
        if (u) {
            simUseCredits(Number(u.getAttribute('data-bill-use')), u.getAttribute('data-bill-reason') || '');
            return;
        }

        const tpReal = e.target.closest('[data-bill-create-topup]');
        if (tpReal) {
            const [credits, amountVnd] = tpReal.getAttribute('data-bill-create-topup').split(':').map(Number);
            createInvoice({
                type: 'topup',
                creditsGrant: credits,
                amountVnd: amountVnd,
                walletTarget: 'topup',
            });
            return;
        }

        const tpSim = e.target.closest('[data-bill-topup]');
        if (tpSim) {
            const [c, v] = tpSim.getAttribute('data-bill-topup').split(':').map(Number);
            simTopup(c, v);
            return;
        }

        const tab = e.target.closest('[data-bill-tab]');
        if (tab) {
            switchBillTab(tab.getAttribute('data-bill-tab'), tab);
        }
    });

    document.addEventListener('change', (e) => {
        const p = e.target.closest('[data-bill-plan]');
        if (p) switchPlanSim(p.value);
    });

    // Test hook (ONLY activated when test harness sets window.__BILLING_TEST_HOOK__ === true)
    if (window.__BILLING_TEST_HOOK__ === true) {
        window.__billingTestApi = {
            getState: () => ({
                requestSeq,
                view: { ...view },
                wallet: { ...wallet },
                history: { ...history, rows: [...history.rows] },
                pollTimerMs,
            }),
            applyInvoice,
            afterOverview,
            applyHistory,
            setView,
            bumpEpoch,
            runTick,
            syncTimer,
            openInvoice,
            createInvoice,
            reportPaid,
            loadBillingOverview,
            loadInvoicesHistory,
            setTestFaults: (patch) => Object.assign(testFaults, patch),
        };
    }
})();
