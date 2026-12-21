(function () {
    'use strict';

    window.renderWorkspaceShell({ active: 'billing', mode: 'tenant', title: 'AI Credits & Thanh toán' });

    let activeInvoiceData = null;
    let invoicePollTimer = null;
    let invoicePollId = null;
    let invoicePollInFlight = false;
    let invoicePollGeneration = 0;
    let overviewRequestSeq = 0;
    let lastAppliedOverviewSeq = 0;
    let pollWarningShown = false;
    let approvedToastShownForId = null;
    const DEFAULT_POLL_STATUS_HTML = '<i class="fa-solid fa-rotate fa-spin"></i> Tự động kiểm tra đối soát mỗi 5s…';

    function esc(v) {
        return String(v || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    }

    async function apiJson(path, method = 'GET', body = null) {
        const opts = { method, credentials: 'same-origin', headers: {} };
        if (body !== null) {
            opts.headers['Content-Type'] = 'application/json';
            opts.body = JSON.stringify(body);
        }
        const res = await fetch(path, opts);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err = new Error(data.message || data.error || ('HTTP ' + res.status));
            err.status = res.status;
            err.code = data.code || null;
            throw err;
        }
        return data;
    }

    function switchBillTab(tab, btn) {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('#bill-ledger, #bill-invoices').forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById('bill-' + tab)?.classList.add('active');
        if (tab === 'invoices') {
            loadInvoicesHistory();
        }
    }

    let serverSubscription = null;
    let serverTrial = null;
    let creditsVerified = false;
    let creditsErrorMessage = '';
    function renderBilling() {
        const st = window.BestSellStore.get();
        const showCredits = Boolean(creditsVerified && serverSubscription);
        const planBar = document.getElementById('planCreditBar');
        const planTrack = planBar?.parentElement;
        const balanceErrEl = document.getElementById('billingBalanceError');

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
        if (balanceErrEl) {
            balanceErrEl.hidden = !creditsErrorMessage;
            balanceErrEl.textContent = creditsErrorMessage || '';
        }

        document.getElementById('topupCreditRemain').textContent = showCredits ? (st.credits.topupRemaining || 0).toLocaleString('vi-VN') : '—';
        document.getElementById('subPlanName').textContent = serverSubscription ? st.subscription.planName : 'Đang tải';
        document.getElementById('subStatusBadge').textContent = serverSubscription ? ({ EXPIRED: 'Đã hết hạn', GRACE: 'Đang trong 14 ngày ân hạn', LEGACY_NO_EXPIRY: 'Chưa xác định kỳ hạn', ACTIVE: 'Đang hoạt động' }[serverSubscription.status] || 'Đang tải') : 'Đang tải';
        document.getElementById('subRenewDate').textContent = serverSubscription?.renewsAt ? new Date(serverSubscription.renewsAt).toLocaleDateString('vi-VN', {timeZone:'Asia/Ho_Chi_Minh'}) : 'Chưa có hạn ghi nhận';

        const summary = document.getElementById('planSummary');
        const trialOffer = document.getElementById('trialOffer');
        const paid = ['starter', 'pro_agency', 'enterprise'].includes(serverSubscription?.planTier) && !serverTrial?.isCurrent;
        if (summary && serverSubscription && serverTrial) {
            summary.hidden = !paid;
            trialOffer.hidden = paid;
            if (paid) {
                summary.querySelector('h3').textContent = 'Gói hiện tại · ' + serverSubscription.planName;
                summary.querySelector('p').textContent = document.getElementById('subStatusBadge').textContent + ' · ' + document.getElementById('subRenewDate').textContent;
                summary.querySelector('a').hidden = false;
            }
        }
        const trialButton = document.getElementById('activateTrial');
        trialButton.disabled = !(serverTrial?.eligible && serverTrial.canActivate);
        trialButton.textContent = serverTrial?.claimed ? 'Đã kích hoạt gói khởi nghiệp' : 'Kích hoạt gói khởi nghiệp (0đ)';
        if (serverTrial && !serverTrial.claimed && !serverTrial.eligible) trialButton.textContent = 'Đã có gói thuê bao';
        if (serverTrial?.eligible && !serverTrial.canActivate) trialButton.textContent = 'Chủ cửa hàng có thể kích hoạt';
        renderTrialReceipt(serverTrial?.receipt);
        const badge = document.getElementById('subStatusBadge');
        if (serverTrial?.isCurrent) {
            document.getElementById('subPlanName').textContent = 'Gói khởi nghiệp';
            badge.textContent = serverTrial.expired ? 'Đã hết hạn' : serverTrial.daysRemaining <= 30
                ? 'Dùng thử còn ' + serverTrial.daysRemaining + ' ngày' : 'Đang hoạt động';
            badge.style.color = serverTrial.expired || serverTrial.daysRemaining <= 30 ? '#92400e' : '#166534';
        } else {
            badge.style.color = '';
        }

        const quotas = serverSubscription ? [
            { label: 'Dự án Studio BĐS', used: serverSubscription.projectsUsed, max: serverSubscription.maxProjects },
            { label: 'Thành viên đang hoạt động', used: serverSubscription.membersUsed, max: serverSubscription.maxMembers },
            { label: 'Ảnh chuẩn web', used: serverSubscription.imagesUsed, max: serverSubscription.maxMediaImages }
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

    function renderTrialReceipt(receipt) {
        const section = document.getElementById('trialReceipt');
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

    function renderInvoiceCard(inv) {
        activeInvoiceData = inv;
        const card = document.getElementById('billInvoiceCard');
        if (!card) return;

        card.style.display = 'block';
        document.getElementById('invHeaderTitle').textContent = `Phiếu thanh toán BestSell VietQR: #${inv.transfer_code}`;
        document.getElementById('invQrImage').src = inv.qr_url;
        document.getElementById('invAmountDisplay').textContent = Number(inv.amount_vnd || 0).toLocaleString('vi-VN') + ' ₫';
        document.getElementById('invTransferCodeDisplay').textContent = inv.transfer_code;

        const entDesc = inv.credits_grant > 0
            ? `+${Number(inv.credits_grant).toLocaleString('vi-VN')} AI Credits (Ví Mua Thêm)`
            : (inv.plan_tier ? `Gói SaaS: ${inv.plan_tier.toUpperCase()}` : 'Dịch vụ BestSell');
        document.getElementById('invEntitlementDisplay').textContent = entDesc;

        const reportBtn = document.getElementById('btnReportPaid');
        const pill = document.getElementById('invStatusPill');

        if (inv.status === 'approved') {
            setStepProgress(4);
            pill.className = 'pill pill-live';
            pill.innerHTML = '<i class="fa-solid fa-circle-check"></i> Đã duyệt &amp; Cấp quyền lợi';
            if (reportBtn) {
                reportBtn.disabled = true;
                reportBtn.className = 'btn btn-secondary';
                reportBtn.innerHTML = '<i class="fa-solid fa-check"></i> Đã hoàn tất';
            }
            document.getElementById('invPollingStatus').innerHTML = '<strong style="color:#059669;"><i class="fa-solid fa-check"></i> Khoản tiền đã được Ban quản trị duyệt!</strong>';
            stopInvoicePolling();
        } else if (inv.status === 'customer_reported') {
            setStepProgress(2);
            pill.className = 'pill pill-proto';
            pill.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Đã thông báo chuyển tiền';
            if (reportBtn) {
                reportBtn.disabled = true;
                reportBtn.className = 'btn btn-secondary';
                reportBtn.innerHTML = '<i class="fa-solid fa-check"></i> Đã báo chuyển (Chờ MB)';
            }
            resetPollStatusDisplay();
            if (!invoicePollTimer || invoicePollId !== inv.id) startInvoicePolling(inv.id);
        } else {
            setStepProgress(1);
            pill.className = 'pill pill-plan';
            pill.innerHTML = '<i class="fa-solid fa-clock"></i> Chờ chuyển khoản';
            if (reportBtn) {
                reportBtn.disabled = false;
                reportBtn.className = 'btn btn-primary';
                reportBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Tôi đã chuyển khoản';
            }
            resetPollStatusDisplay();
            if (!invoicePollTimer || invoicePollId !== inv.id) startInvoicePolling(inv.id);
        }
    }

    function resetPollStatusDisplay() {
        pollWarningShown = false;
        const pollEl = document.getElementById('invPollingStatus');
        if (pollEl) {
            pollEl.innerHTML = DEFAULT_POLL_STATUS_HTML;
        }
    }

    function showPollWarningOnce(msg) {
        if (pollWarningShown) return;
        pollWarningShown = true;
        const pollEl = document.getElementById('invPollingStatus');
        if (pollEl) {
            pollEl.innerHTML = `<span style="color:#b45309;"><i class="fa-solid fa-triangle-exclamation"></i> ${esc(msg)}</span>`;
        }
    }

    function isCurrentInvoiceContext(invoiceId, expectedGen) {
        if (typeof expectedGen !== 'number' || expectedGen !== invoicePollGeneration) return false;
        if (!activeInvoiceData || activeInvoiceData.id !== invoiceId) return false;
        return true;
    }

    async function fetchBillingOverview() {
        try {
            const data = await apiJson('/api/billing/overview');
            if (data.ok && data.credits) {
                return { ok: true, data, error: null };
            }
            return { ok: false, data, error: null };
        } catch (error) {
            return { ok: false, data: null, error };
        }
    }

    function applyBillingOverviewResult(result, opts = {}) {
        const expectedGen = opts.expectedGen;
        const expectedInvoiceId = opts.expectedInvoiceId ?? null;
        const preserveActiveInvoice = Boolean(opts.preserveActiveInvoice);
        const seq = typeof opts.overviewSeq === 'number' ? opts.overviewSeq : null;

        if (expectedGen !== undefined && expectedGen !== null && expectedGen !== invoicePollGeneration) {
            return { applied: false, ok: false, activeInvoice: null };
        }
        if (expectedInvoiceId !== null && (!activeInvoiceData || activeInvoiceData.id !== expectedInvoiceId)) {
            return { applied: false, ok: false, activeInvoice: null };
        }
        if (seq !== null && seq < lastAppliedOverviewSeq) {
            return { applied: false, ok: false, activeInvoice: null };
        }
        if (seq !== null) {
            lastAppliedOverviewSeq = seq;
        }

        if (result.ok && result.data && result.data.credits) {
            const data = result.data;
            serverSubscription = data.subscription;
            serverTrial = data.trial;
            creditsVerified = true;
            creditsErrorMessage = '';
            window.renderTrialNotice(serverTrial);
            window.BestSellStore.update(st => {
                st.credits.planRemaining = data.credits.planRemaining;
                st.credits.planAllowance = data.credits.planAllowance;
                st.credits.planResetDate = data.credits.planResetDate;
                st.credits.topupRemaining = data.credits.topupRemaining;
                if (data.subscription?.planName) {
                    st.subscription.planName = data.subscription.planName;
                }
            });
            renderBilling();
            if (!preserveActiveInvoice && data.activeInvoice) {
                renderInvoiceCard(data.activeInvoice);
            }
            return { applied: true, ok: true, activeInvoice: data.activeInvoice || null };
        }

        const error = result.error;
        creditsVerified = false;
        creditsErrorMessage = error?.status === 401 ? '' : 'Chưa tải được số dư';
        renderBilling();
        if (error) {
            const summary = document.getElementById('planSummary');
            if (summary) summary.querySelector('h3').textContent = error.status === 401 ? 'Đăng nhập để xem gói của cửa hàng' : 'Chưa tải được thông tin gói';
            if (error.status === 401) {
                const login = document.getElementById('trialLogin');
                if (summary && login) {
                    const link = login.cloneNode(true);
                    link.removeAttribute('id');
                    link.hidden = false;
                    link.textContent = 'Đăng nhập';
                    summary.querySelector('p').replaceChildren(link);
                }
            }
        }
        return { applied: true, ok: false, activeInvoice: null };
    }

    async function handleApprovedInvoice(approvedInvoice, expectedGen) {
        const invoiceId = approvedInvoice.id;
        if (!isCurrentInvoiceContext(invoiceId, expectedGen)) return false;
        const seq = ++overviewRequestSeq;
        const rawOverview = await fetchBillingOverview();
        const ov = applyBillingOverviewResult(rawOverview, {
            preserveActiveInvoice: true,
            expectedGen,
            expectedInvoiceId: invoiceId,
            overviewSeq: seq,
        });
        if (!ov.applied || !isCurrentInvoiceContext(invoiceId, expectedGen)) return false;
        if (!ov.ok) {
            if (!invoicePollTimer || invoicePollId !== invoiceId) {
                startInvoicePolling(invoiceId);
            }
            showPollWarningOnce('Chưa tải được số dư sau đối soát, đang tự động thử lại…');
            return false;
        }
        pollWarningShown = false;
        if (approvedToastShownForId !== invoiceId) {
            approvedToastShownForId = invoiceId;
            if (window.showToast) {
                window.showToast('BestSell đã xác nhận tiền về và kích hoạt quyền lợi thành công!', 'success');
            }
        }
        if (ov.activeInvoice && ov.activeInvoice.id !== invoiceId) {
            renderInvoiceCard(ov.activeInvoice);
        } else {
            renderInvoiceCard(approvedInvoice);
        }
        loadInvoicesHistory();
        return true;
    }

    function startInvoicePolling(invoiceId) {
        stopInvoicePolling();
        invoicePollId = invoiceId;
        const myGen = invoicePollGeneration;
        pollWarningShown = false;
        invoicePollTimer = setInterval(async () => {
            if (invoicePollInFlight || myGen !== invoicePollGeneration) return;
            invoicePollInFlight = true;
            try {
                const res = await apiJson(`/api/billing/invoices/${encodeURIComponent(invoiceId)}/status`);
                if (myGen !== invoicePollGeneration || (activeInvoiceData && activeInvoiceData.id !== invoiceId)) {
                    return;
                }
                if (res.ok && res.invoice) {
                    if (res.invoice.status === 'approved') {
                        await handleApprovedInvoice(res.invoice, myGen);
                    } else if (res.invoice.status !== activeInvoiceData?.status) {
                        renderInvoiceCard(res.invoice);
                    } else {
                        resetPollStatusDisplay();
                    }
                }
            } catch {
                if (myGen !== invoicePollGeneration || (activeInvoiceData && activeInvoiceData.id !== invoiceId)) {
                    return;
                }
                showPollWarningOnce('Chưa kiểm tra được trạng thái thanh toán, đang tự động thử lại…');
            } finally {
                if (myGen === invoicePollGeneration) {
                    invoicePollInFlight = false;
                }
            }
        }, 5000);
    }

    function stopInvoicePolling() {
        invoicePollGeneration++;
        invoicePollInFlight = false;
        invoicePollId = null;
        if (invoicePollTimer) {
            clearInterval(invoicePollTimer);
            invoicePollTimer = null;
        }
    }

    async function createInvoice(payload) {
        try {
            const res = await apiJson('/api/billing/invoices/create', 'POST', payload);
            if (res.ok && res.invoice) {
                renderInvoiceCard(res.invoice);
                if (window.showToast) window.showToast('Đã tạo phiếu thanh toán VietQR. Quý khách vui lòng quét mã MB.');
                loadInvoicesHistory();
            }
        } catch (err) {
            if (window.showToast) window.showToast(err.message, 'error');
            else alert(err.message);
        }
    }

    async function reportPaid() {
        if (!activeInvoiceData?.id) return;
        const targetId = activeInvoiceData.id;
        const expectedGen = invoicePollGeneration;
        try {
            const res = await apiJson(`/api/billing/invoices/${encodeURIComponent(targetId)}/report-paid`, 'POST');
            if (!isCurrentInvoiceContext(targetId, expectedGen)) return;
            if (res.ok && res.invoice) {
                if (res.invoice.status === 'approved') {
                    await handleApprovedInvoice(res.invoice, expectedGen);
                } else {
                    renderInvoiceCard(res.invoice);
                    if (window.showToast) window.showToast('Đã gửi thông báo. Ban quản trị BestSell sẽ đối soát tiền về tài khoản MB.');
                    loadInvoicesHistory();
                }
            }
        } catch (err) {
            if (!isCurrentInvoiceContext(targetId, expectedGen)) return;
            if (window.showToast) window.showToast(err.message, 'error');
            else alert(err.message);
        }
    }

    async function loadInvoicesHistory() {
        try {
            const { invoices } = await apiJson('/api/billing/invoices/history');
            const tbody = document.getElementById('invoicesTableBody');
            if (!tbody) return;
            if (Array.isArray(invoices) && invoices.length > 0) {
                tbody.innerHTML = invoices.map(inv => {
                    const isApproved = inv.status === 'approved';
                    const trialInvoice = inv.approved_by === 'system_trial' || (isApproved && inv.plan_tier === 'basic_1site' && Number(inv.amount_vnd) === 0 && inv.duration_months === 3);
                    const isReported = inv.status === 'customer_reported';
                    let stPill = '<span class="pill pill-plan">Chờ chuyển</span>';
                    if (isApproved) stPill = '<span class="pill pill-live"><i class="fa-solid fa-check"></i> Đã thanh toán</span>';
                    else if (isReported) stPill = '<span class="pill pill-proto">Đã báo chuyển</span>';

                    const desc = inv.credits_grant > 0
                        ? `Mua thêm +${Number(inv.credits_grant).toLocaleString('vi-VN')} AI Credits`
                        : (inv.plan_tier ? `Gói thuê bao ${inv.plan_tier.toUpperCase()}` : 'Dịch vụ BestSell');

                    return `<tr>
                        <td class="mono"><strong>${esc(inv.transfer_code)}</strong><div class="muted-text" style="font-size:0.7rem;">ID: ${esc(inv.id)}</div></td>
                        <td class="muted-text">${esc((inv.created_at || '').slice(0, 10))}</td>
                        <td><strong>${esc(desc)}</strong></td>
                        <td><strong>${Number(inv.amount_vnd || 0).toLocaleString('vi-VN')} ₫</strong></td>
                        <td>${trialInvoice ? 'Kích hoạt 0 ₫' : 'VietQR (MB - Lê Kim Phương)'}</td>
                        <td>${trialInvoice ? 'Đã kích hoạt' : stPill}</td>
                    </tr>`;
                }).join('');
            }
        } catch {
            // fallback
        }
    }

    async function loadBillingOverview(opts = {}) {
        const seq = ++overviewRequestSeq;
        const raw = await fetchBillingOverview();
        return applyBillingOverviewResult(raw, { ...opts, overviewSeq: seq });
    }

    // Copy to clipboard helper
    function copyText(txt, label) {
        navigator.clipboard?.writeText(txt).then(() => {
            if (window.showToast) window.showToast(`Đã sao chép ${label || 'nội dung'}: ${txt}`);
        }).catch(() => {
            prompt('Sao chép thủ công:', txt);
        });
    }

    // Simulations for offline demo
    function simUseCredits(amount, label) {
        const res = window.BestSellStore.consumeAiCredits(amount, label);
        if (!res.ok) return window.showToast(res.reason, 'error');
        renderBilling();
        window.showToast(`Đã trừ ${amount} Cr (Ví gói: ${res.planUsed}, Ví mua thêm: ${res.topupUsed}).`);
    }

    function simTopup(amount, price) {
        window.BestSellStore.topupAiCredits(amount, price);
        renderBilling();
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
        renderBilling();
        window.showToast('Đã mô phỏng chuyển đổi sang ' + cfg.name);
    }

    // Initialize UI
    renderBilling();
    loadBillingOverview();
    loadInvoicesHistory();

    document.getElementById('activateTrial').addEventListener('click', async (event) => {
        const button = event.currentTarget;
        const feedback = document.getElementById('trialFeedback');
        button.disabled = true;
        feedback.hidden = false;
        feedback.textContent = 'Đang kích hoạt…';
        try {
            const result = await apiJson('/api/billing/activate-trial', 'POST', {});
            feedback.textContent = 'Đã kích hoạt gói khởi nghiệp.';
            serverTrial = result.trial;
            renderBilling();
            await loadInvoicesHistory();
        } catch (error) {
            feedback.textContent = error.message;
        } finally {
            await loadBillingOverview();
            button.disabled = !(serverTrial?.eligible && serverTrial.canActivate);
        }
    });

    // Event Bindings
    document.getElementById('btnCloseInvoiceCard')?.addEventListener('click', () => {
        const card = document.getElementById('billInvoiceCard');
        if (card) card.style.display = 'none';
    });

    document.getElementById('btnReportPaid')?.addEventListener('click', reportPaid);

    document.getElementById('btnCopyTransferCode')?.addEventListener('click', () => {
        if (activeInvoiceData?.transfer_code) {
            copyText(activeInvoiceData.transfer_code, 'Mã chuyển khoản');
        }
    });

    document.getElementById('btnCopyAccountNum')?.addEventListener('click', () => {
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
})();
