(function () {
    'use strict';
        window.renderWorkspaceShell({ active: 'tenant', mode: 'tenant', title: 'Tenant Admin Dashboard' });

        function switchTenantTab(tab, btn) {
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('#tenant-sites, #tenant-staff, #tenant-orders, #tenant-payment').forEach(p => p.classList.remove('active'));
            const activeBtn = btn || document.querySelector(`[data-ta-tab="${tab}"]`);
            if (activeBtn) activeBtn.classList.add('active');
            document.getElementById('tenant-' + tab)?.classList.add('active');
            if (tab === 'orders') {
                initStagingAuth();
            } else if (tab === 'staff') {
                loadLiveStoreStaff();
            } else if (tab === 'payment') {
                loadTenantPaymentSettings();
            }
        }

        let staffRequest = 0;
        async function loadLiveStoreStaff() {
            const request = ++staffRequest;
            const bodyEl = document.getElementById('tenantStaffBody');
            const inviteBox = document.getElementById('liveStaffInviteBox');
            const guestHint = document.getElementById('staffGuestHint');
            const subtitle = document.getElementById('staffStoreSubtitle');
            bodyEl.replaceChildren();
            subtitle.textContent = '';
            inviteBox.style.display = 'none';
            guestHint.style.display = 'none';
            try {
                const res = await fetch('/api/account/store-members', { credentials: 'same-origin' });
                if (request !== staffRequest) return;
                if (res.status === 401) {
                    guestHint.style.display = 'flex';
                    return;
                }
                if (res.status === 403) {
                    subtitle.textContent = 'Bạn chưa có quyền xem nhân sự của cửa hàng này.';
                    return;
                }
                if (!res.ok) throw new Error('STAFF_LOAD_FAILED');
                const data = await res.json();
                if (request !== staffRequest) return;
                guestHint.style.display = 'none';
                inviteBox.style.display = data.canManage ? 'block' : 'none';
                subtitle.textContent = `Cửa hàng đang mở: ${data.storeName} (${data.storeId}) • ${data.members.length} thành viên.`;

                bodyEl.innerHTML = data.members.map(m => {
                    const editable = data.canManage && !m.isSelf && m.role !== 'tenant_owner';
                    const roleCell = editable
                        ? `<select class="select" style="width:auto;padding:4px 8px;font-size:0.78rem;" data-ta-member-role="${escapeOrderHtml(m.userId)}">
                            <option value="sales_agent" ${m.role === 'sales_agent' ? 'selected' : ''}>sales_agent</option>
                            <option value="content_editor" ${m.role === 'content_editor' ? 'selected' : ''}>content_editor</option>
                            ${data.isOwner ? `<option value="store_manager" ${m.role === 'store_manager' ? 'selected' : ''}>store_manager</option>` : ''}
                           </select>`
                        : `<span class="pill pill-proto mono">${escapeOrderHtml(m.role)}</span>`;
                    const actionCell = editable
                        ? `<button type="button" class="btn btn-danger-outline btn-xs" data-ta-remove-member="${escapeOrderHtml(m.userId)}" data-ta-remove-email="${escapeOrderHtml(m.email)}">Gỡ quyền</button>`
                        : `<span class="muted-text" style="font-size:0.74rem;">${m.isSelf ? 'Bạn' : m.role === 'tenant_owner' ? 'Chủ sở hữu' : 'Thành viên'}</span>`;
                    return `<tr>
                        <td><strong>${escapeOrderHtml(m.alias || m.email)}</strong></td>
                        <td class="mono" style="font-size:0.8rem;">${escapeOrderHtml(m.email)}</td>
                        <td>${roleCell}</td>
                        <td>
                            <span class="pill pill-live" style="font-size:0.68rem;">${escapeOrderHtml(m.status)}</span>
                            <span class="pill ${m.mfaEnabled ? 'pill-live' : 'pill-neutral'}" style="font-size:0.68rem;">${m.mfaEnabled ? 'MFA ON' : 'MFA OFF'}</span>
                        </td>
                        <td style="text-align:right;white-space:nowrap;">${actionCell}</td>
                    </tr>`;
                }).join('') || '<tr><td colspan="5" class="muted-text">Chưa có thành viên nào trong cửa hàng này.</td></tr>';
            } catch {
                if (request !== staffRequest) return;
                inviteBox.style.display = 'none';
                subtitle.textContent = 'Chưa tải được danh sách nhân sự. Bạn có thể nhấn Tải lại.';
            }
        }

        async function changeLiveMemberRole(userId, role) {
            try {
                const res = await fetch(`/api/account/store-members/${encodeURIComponent(userId)}`, {
                    method: 'PATCH',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ role }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || 'Không thể đổi vai trò.');
                window.showToast(data.message);
                await loadLiveStoreStaff();
            } catch (err) {
                window.showToast(err.message, 'error');
                await loadLiveStoreStaff();
            }
        }

        async function removeLiveMember(userId, email) {
            if (!window.confirm(`Gỡ quyền truy cập của ${email} khỏi cửa hàng này và đăng xuất phiên của họ?`)) return;
            try {
                const res = await fetch(`/api/account/store-members/${encodeURIComponent(userId)}`, {
                    method: 'DELETE',
                    credentials: 'same-origin',
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || 'Không thể gỡ thành viên.');
                window.showToast(data.message);
                await loadLiveStoreStaff();
            } catch (err) {
                window.showToast(err.message, 'error');
            }
        }

        async function submitTenantStaffInvite(e) {
            e.preventDefault();
            const msgEl = document.getElementById('taStaffAlert');
            msgEl.textContent = '';
            try {
                const res = await fetch('/api/account/invites', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        email: document.getElementById('taInvEmail').value.trim(),
                        role: document.getElementById('taInvRole').value,
                    }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || 'Không thể gửi lời mời.');
                document.getElementById('taInvEmail').value = '';
                msgEl.style.color = '#065f46';
                msgEl.textContent = data.message;
                window.showToast(data.message);
            } catch (err) {
                msgEl.style.color = '#b91c1c';
                msgEl.textContent = err.message;
            }
        }

        async function showSiteStatus(cell, storeId) {
            try {
                const response = await fetch('/api/account/site-status', { credentials: 'same-origin', cache: 'no-store' });
                if (!response.ok) throw new Error('SITE_STATUS_UNAVAILABLE');
                const state = await response.json();
                if (state.storeId !== storeId || typeof state.isLive !== 'boolean' || typeof state.hasData !== 'boolean') {
                    throw new Error('INVALID_SITE_STATUS');
                }
                cell.parentElement.querySelector('[data-subdomain]').textContent = state.subdomain || '—';
                cell.parentElement.querySelector('[data-custom-domain]').textContent = state.customDomain ? state.customDomain + ' · HTTPS' : '—';
                cell.textContent = state.isLive ? 'Đã xuất bản' : state.hasData ? 'Chưa xuất bản' : 'Chưa có nội dung';
                if (state.isLive && state.publicUrl) {
                    const url = new URL(state.publicUrl, window.location.origin);
                    if (url.origin === window.location.origin || (url.protocol === 'https:' && !url.username && !url.password)) {
                        const link = document.createElement('a');
                        link.href = url.href;
                        link.textContent = 'Xem website';
                        link.className = 'btn btn-secondary btn-xs';
                        cell.nextElementSibling.prepend(link, ' ');
                    }
                }
            } catch {
                cell.textContent = 'Chưa xác minh được trạng thái';
            }
        }

        window.addEventListener('bestsell:authready', (ev) => {
            const u = ev.detail?.user;
            const sites = document.getElementById('tenantSitesBody');
            if (!u?.storeId) {
                ++staffRequest;
                ++paymentRequest;
                ++subdomainRequest;
                subdomainState = null;
                activeAuthUser = null;
                renderShopSubdomainGuest();
                document.getElementById('tenantStaffBody').replaceChildren();
                document.getElementById('staffStoreSubtitle').textContent = '';
                document.getElementById('liveStaffInviteBox').style.display = 'none';
                document.getElementById('staffGuestHint').style.display = 'flex';
                const payWs = document.getElementById('paymentWorkspace');
                if (payWs) payWs.style.display = 'none';
                const payGuest = document.getElementById('paymentGuestHint');
                if (payGuest) payGuest.style.display = 'flex';
            }
            if (u?.storeId) {
                sites.innerHTML = `<tr>
                    <td>${escapeOrderHtml(u.storeName || u.storeId)}</td>
                    <td data-subdomain>—</td><td data-custom-domain>—</td>
                    <td data-site-status>Đang tải…</td>
                    <td><a href="builder.html?page=home" class="btn btn-secondary btn-xs">Mở trình thiết kế</a></td>
                </tr>`;
                showSiteStatus(sites.querySelector('[data-site-status]'), u.storeId);
            } else {
                sites.innerHTML = '<tr><td colspan="5">Đăng nhập để xem website của cửa hàng.</td></tr>';
            }
            document.getElementById('rbacSummaryBanner').replaceChildren();
            if (u) {
                const banner = document.getElementById('rbacSummaryBanner');
                if (banner) {
                    banner.innerHTML = `
                        <i class="fa-solid fa-shield-check" style="margin-top:2px;color:#059669;"></i>
                        <div>
                            <strong>Phiên thực tế BestSell V2: ${escapeOrderHtml(u.alias || u.name)}</strong> (${escapeOrderHtml(u.email)}) •
                            Cửa hàng: <strong>${escapeOrderHtml(u.storeName || u.storeId)}</strong> •
                            Vai trò: <span class="pill pill-live">${escapeOrderHtml(u.role)}</span>
                        </div>
                    `;
                }
                activeAuthUser = u;
                loadShopSubdomain();
                loadLiveStoreStaff();
                loadTenantPaymentSettings();
                loadTenantIndustrySetting();
            }
        });

        let subdomainRequest = 0;
        let subdomainState = null;
        let activeAuthUser = null;
        let pendingSubdomainLabel = '';

        const SUBDOMAIN_ERROR_MESSAGES = {
            INVALID_SUBDOMAIN: 'Tên miền phụ chỉ gồm chữ thường a-z, số 0-9 và dấu gạch ngang ở giữa (1–63 ký tự).',
            RESERVED_SUBDOMAIN: 'Tên miền phụ này đang được giữ riêng cho hệ thống. Vui lòng chọn tên khác.',
            SUBDOMAIN_UNAVAILABLE: 'Tên miền phụ này không khả dụng. Vui lòng chọn tên khác.',
            SUBDOMAIN_IN_USE: 'Tên miền phụ này đã có cửa hàng sử dụng. Vui lòng chọn tên khác.',
            SUBDOMAIN_LOCKED: 'Tên miền phụ không đổi được sau khi chọn.',
            SUBDOMAIN_QUOTA: 'Cửa hàng đã dùng hết số lượng tên miền phụ của gói hiện tại.',
            TRIAL_EXPIRED: 'Gói trải nghiệm đã hết hạn. Vui lòng gia hạn để chọn tên miền phụ.',
            PLAN_EXPIRED: 'Gói đã hết thời gian gia hạn. Vui lòng gia hạn để chọn tên miền phụ.',
            OWNERSHIP_AMBIGUOUS: 'Cửa hàng có nhiều hơn một chủ sở hữu đang hoạt động. Vui lòng liên hệ hỗ trợ.',
            OWNER_REQUIRED: 'Chỉ chủ cửa hàng mới có quyền chọn tên miền phụ.',
            STORE_CONTEXT_REQUIRED: 'Cửa hàng đang mở đã thay đổi. Vui lòng tải lại trang.',
            STORE_CONTEXT_CHANGED: 'Cửa hàng đang mở đã thay đổi. Vui lòng tải lại trang.',
            STORE_ID_UNSUPPORTED: 'Mã cửa hàng này chưa hỗ trợ tên miền phụ. Vui lòng liên hệ hỗ trợ.',
            SUBDOMAIN_CLAIMS_PAUSED: 'Tính năng chọn tên miền phụ tạm thời chưa mở.',
            SUBDOMAIN_STATE_INVALID: 'Trạng thái tên miền phụ của cửa hàng cần kiểm tra. Vui lòng liên hệ hỗ trợ.',
            UNAUTHENTICATED: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
        };

        function mapSubdomainError(code) {
            return SUBDOMAIN_ERROR_MESSAGES[code] || 'Hệ thống tạm thời gián đoạn. Vui lòng thử lại sau.';
        }

        function setShopSubdomainMsg(text, kind) {
            const msgEl = document.getElementById('shopSubdomainMsg');
            if (!msgEl) return;
            msgEl.textContent = text || '';
            msgEl.style.color = kind === 'ok' ? '#065f46' : kind === 'err' ? '#991b1b' : '';
        }

        function hideShopSubdomainConfirm() {
            pendingSubdomainLabel = '';
            const box = document.getElementById('shopSubdomainConfirmBox');
            if (box) box.style.display = 'none';
        }

        function renderShopSubdomainGuest() {
            const ctxEl = document.getElementById('shopSubdomainStoreContext');
            const pillEl = document.getElementById('shopSubdomainStatusPill');
            const bodyEl = document.getElementById('shopSubdomainBody');
            hideShopSubdomainConfirm();
            setShopSubdomainMsg('', '');
            if (ctxEl) ctxEl.textContent = '';
            if (pillEl) pillEl.style.display = 'none';
            if (bodyEl) bodyEl.innerHTML = '<span class="muted-text">Đăng nhập bằng tài khoản chủ cửa hàng để xem địa chỉ cửa hàng.</span>';
        }

        function renderShopSubdomainState(data) {
            const ctxEl = document.getElementById('shopSubdomainStoreContext');
            const pillEl = document.getElementById('shopSubdomainStatusPill');
            const bodyEl = document.getElementById('shopSubdomainBody');
            if (!bodyEl) return;
            hideShopSubdomainConfirm();

            const displayedStoreId = String(activeAuthUser?.storeId || '').trim().toLowerCase();
            const serverStoreId = String(data?.storeId || '').trim().toLowerCase();
            const storeName = data?.storeName || activeAuthUser?.storeName || serverStoreId;

            if (ctxEl) {
                ctxEl.textContent = serverStoreId ? `Cửa hàng hiện tại: ${storeName} (${serverStoreId})` : '';
            }

            if (displayedStoreId && serverStoreId && displayedStoreId !== serverStoreId) {
                if (pillEl) {
                    pillEl.textContent = 'Cần tải lại';
                    pillEl.className = 'pill pill-neutral';
                    pillEl.style.display = 'inline-flex';
                }
                bodyEl.innerHTML = '<div class="muted-text">Cửa hàng đang mở đã thay đổi. Vui lòng tải lại trang trước khi thao tác.</div>';
                return;
            }

            if (data.host) {
                if (pillEl) {
                    pillEl.textContent = 'Đã cố định';
                    pillEl.className = 'pill pill-live';
                    pillEl.style.display = 'inline-flex';
                }
                const safeHost = escapeOrderHtml(data.host);
                bodyEl.innerHTML = `
                    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                        <a href="https://${safeHost}/" target="_blank" rel="noopener noreferrer" class="mono" style="font-weight:700;color:#1d4ed8;text-decoration:underline;">${safeHost}</a>
                        <span class="muted-text" style="font-size:0.78rem;">Tên miền phụ đã gắn cố định cho cửa hàng này.</span>
                    </div>
                `;
                return;
            }

            if (data.unsupported) {
                if (pillEl) {
                    pillEl.textContent = 'Chưa hỗ trợ';
                    pillEl.className = 'pill pill-neutral';
                    pillEl.style.display = 'inline-flex';
                }
                bodyEl.innerHTML = '<div class="muted-text">Mã cửa hàng này chưa hỗ trợ tên miền phụ. Vui lòng liên hệ hỗ trợ.</div>';
                return;
            }

            if (!data.claimsOpen) {
                if (pillEl) {
                    pillEl.textContent = 'Sắp mở';
                    pillEl.className = 'pill pill-neutral';
                    pillEl.style.display = 'inline-flex';
                }
                bodyEl.innerHTML = '<div class="muted-text">Sắp mở. Bạn sẽ sớm có thể chọn địa chỉ dạng ten-cua-hang.bestsell.vn cho cửa hàng.</div>';
                return;
            }

            if (pillEl) {
                pillEl.textContent = `Đã dùng ${Number(data.used || 0)}/${Number(data.allowed || 1)}`;
                pillEl.className = 'pill pill-proto';
                pillEl.style.display = 'inline-flex';
            }
            const prefill = escapeOrderHtml(data.suggestion || '');
            bodyEl.innerHTML = `
                <form id="shopSubdomainForm" style="display:flex;flex-direction:column;gap:8px;">
                    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                        <div style="display:flex;align-items:center;flex:1 1 240px;max-width:420px;border:1px solid var(--border-color);border-radius:8px;background:var(--bg-surface);overflow:hidden;">
                            <input type="text" id="shopSubdomainInput" class="input" value="${prefill}" placeholder="ten-cua-hang" autocomplete="off" spellcheck="false" aria-label="Nhãn tên miền phụ" style="border:0;border-radius:0;flex:1;min-width:120px;">
                            <span class="mono muted-text" style="padding:0 10px;font-size:0.84rem;background:var(--bg-subtle);border-left:1px solid var(--border-color);line-height:38px;white-space:nowrap;">.bestsell.vn</span>
                        </div>
                        <button type="submit" class="btn btn-primary btn-sm" id="btnPrepareShopSubdomain">Chọn địa chỉ</button>
                    </div>
                    <div class="muted-text" style="font-size:0.78rem;">Tên này không đổi được sau khi chọn.</div>
                </form>
            `;
            document.getElementById('shopSubdomainForm')?.addEventListener('submit', prepareShopSubdomainConfirm);
        }

        async function loadShopSubdomain() {
            const reqId = ++subdomainRequest;
            const ctxEl = document.getElementById('shopSubdomainStoreContext');
            const pillEl = document.getElementById('shopSubdomainStatusPill');
            const bodyEl = document.getElementById('shopSubdomainBody');
            if (!bodyEl) return;
            hideShopSubdomainConfirm();
            setShopSubdomainMsg('', '');
            if (activeAuthUser?.role && activeAuthUser.role !== 'tenant_owner') {
                if (ctxEl) ctxEl.textContent = `Cửa hàng hiện tại: ${activeAuthUser.storeName || activeAuthUser.storeId} (${activeAuthUser.storeId})`;
                if (pillEl) pillEl.style.display = 'none';
                bodyEl.innerHTML = '<div class="muted-text">Chỉ chủ cửa hàng mới có quyền chọn tên miền phụ.</div>';
                return;
            }
            try {
                const res = await fetch('/api/tenant/shop-subdomain', { credentials: 'same-origin', cache: 'no-store' });
                if (reqId !== subdomainRequest) return;
                if (res.status === 401) {
                    renderShopSubdomainGuest();
                    return;
                }
                const data = await res.json().catch(() => ({}));
                if (reqId !== subdomainRequest) return;
                if (res.status === 403) {
                    if (ctxEl && activeAuthUser?.storeId) {
                        ctxEl.textContent = `Cửa hàng hiện tại: ${activeAuthUser.storeName || activeAuthUser.storeId} (${activeAuthUser.storeId})`;
                    }
                    if (pillEl) pillEl.style.display = 'none';
                    bodyEl.innerHTML = `<div class="muted-text">${escapeOrderHtml(mapSubdomainError(data.code))}</div>`;
                    return;
                }
                if (!res.ok || !data.ok) {
                    if (pillEl) pillEl.style.display = 'none';
                    bodyEl.innerHTML = `<div class="muted-text">${escapeOrderHtml(mapSubdomainError(data.code))}</div>`;
                    return;
                }
                subdomainState = data;
                renderShopSubdomainState(data);
            } catch {
                if (reqId !== subdomainRequest) return;
                if (pillEl) pillEl.style.display = 'none';
                bodyEl.innerHTML = '<div class="muted-text">Chưa tải được thông tin địa chỉ cửa hàng. Vui lòng thử lại sau.</div>';
            }
        }

        function prepareShopSubdomainConfirm(e) {
            e.preventDefault();
            setShopSubdomainMsg('', '');
            const inputEl = document.getElementById('shopSubdomainInput');
            const confirmBox = document.getElementById('shopSubdomainConfirmBox');
            const confirmText = document.getElementById('shopSubdomainConfirmText');
            if (!inputEl || !confirmBox || !confirmText || !subdomainState) return;

            const displayedStoreId = String(activeAuthUser?.storeId || '').trim().toLowerCase();
            const serverStoreId = String(subdomainState.storeId || '').trim().toLowerCase();
            if (!serverStoreId || (displayedStoreId && displayedStoreId !== serverStoreId)) {
                setShopSubdomainMsg(mapSubdomainError('STORE_CONTEXT_CHANGED'), 'err');
                return;
            }

            const label = String(inputEl.value || '').trim().toLowerCase();
            if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) {
                setShopSubdomainMsg(mapSubdomainError('INVALID_SUBDOMAIN'), 'err');
                return;
            }
            pendingSubdomainLabel = label;
            const fullHost = `${label}.bestsell.vn`;
            const storeName = subdomainState.storeName || activeAuthUser?.storeName || serverStoreId;
            confirmText.innerHTML = `Xác nhận gắn cố định địa chỉ <strong class="mono">${escapeOrderHtml(fullHost)}</strong> cho cửa hàng <strong>${escapeOrderHtml(storeName)}</strong> (<span class="mono">${escapeOrderHtml(serverStoreId)}</span>)? Tên này không đổi được sau khi chọn.`;
            confirmBox.style.display = 'flex';
        }

        async function confirmShopSubdomainSubmit() {
            if (!pendingSubdomainLabel || !subdomainState?.storeId) return;
            const btnConfirm = document.getElementById('btnConfirmShopSubdomain');
            const btnCancel = document.getElementById('btnCancelShopSubdomain');
            if (btnConfirm) btnConfirm.disabled = true;
            if (btnCancel) btnCancel.disabled = true;
            setShopSubdomainMsg('Đang lưu địa chỉ cửa hàng…', '');
            try {
                const res = await fetch('/api/tenant/shop-subdomain', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        label: pendingSubdomainLabel,
                        storeId: subdomainState.storeId,
                    }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data.ok) {
                    hideShopSubdomainConfirm();
                    setShopSubdomainMsg(mapSubdomainError(data.code), 'err');
                    return;
                }
                hideShopSubdomainConfirm();
                setShopSubdomainMsg(`Đã gắn cố định địa chỉ ${data.host} cho cửa hàng.`, 'ok');
                window.showToast(`Đã chọn địa chỉ ${data.host}.`);
                await loadShopSubdomain();
            } catch {
                hideShopSubdomainConfirm();
                setShopSubdomainMsg(mapSubdomainError(''), 'err');
            } finally {
                if (btnConfirm) btnConfirm.disabled = false;
                if (btnCancel) btnCancel.disabled = false;
            }
        }

        async function loadTenantIndustrySetting() {
            const sel = document.getElementById('tenantIndustrySelect');
            const msg = document.getElementById('tenantIndustryMsg');
            if (!sel) return;
            try {
                const res = await fetch('/api/tenant/settings', { credentials: 'same-origin', cache: 'no-store' });
                if (!res.ok) return;
                const data = await res.json().catch(() => ({}));
                sel.value = String(data?.settings?.industry || '').trim().toLowerCase();
                if (msg) msg.textContent = '';
            } catch {}
        }

        async function saveTenantIndustrySetting() {
            const sel = document.getElementById('tenantIndustrySelect');
            const btn = document.getElementById('btnSaveTenantIndustry');
            const msg = document.getElementById('tenantIndustryMsg');
            if (!sel) return;
            if (btn) btn.disabled = true;
            if (msg) msg.textContent = 'Đang lưu…';
            try {
                const res = await fetch('/api/tenant/settings', {
                    method: 'PUT',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ industry: sel.value }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data.ok) throw new Error(data.message || data.error || 'Chưa lưu được ngành gợi ý.');
                if (msg) {
                    msg.style.color = '#065f46';
                    msg.textContent = 'Đã lưu ngành gợi ý. Nội dung website hiện tại không thay đổi.';
                }
                window.showToast('Đã lưu ngành gợi ý mẫu website.');
            } catch (err) {
                if (msg) {
                    msg.style.color = '#991b1b';
                    msg.textContent = 'Chưa lưu được: ' + (err?.message || 'Vui lòng thử lại.');
                }
                window.showToast('Chưa lưu được ngành gợi ý.', 'error');
            } finally {
                if (btn) btn.disabled = false;
            }
        }

        let paymentRequest = 0;
        let paymentBanks = [];
        let paymentState = null;

        function populateBankSelect(selectedBin, filterText) {
            const sel = document.getElementById('payBankBin');
            if (!sel) return;
            const q = String(filterText || '').trim().toLowerCase();
            const currentVal = selectedBin !== undefined ? String(selectedBin || '') : sel.value;
            const filtered = paymentBanks.filter(b => {
                if (!q) return true;
                return (
                    String(b.shortName || '').toLowerCase().includes(q) ||
                    String(b.code || '').toLowerCase().includes(q) ||
                    String(b.name || '').toLowerCase().includes(q) ||
                    String(b.bin || '').includes(q)
                );
            });
            const list = [...filtered];
            if (currentVal && !list.some(b => b.bin === currentVal)) {
                const match = paymentBanks.find(b => b.bin === currentVal);
                if (match) list.unshift(match);
            }
            sel.innerHTML = '<option value="">— Chọn ngân hàng —</option>' + list.map(b =>
                `<option value="${escapeOrderHtml(b.bin)}" ${b.bin === currentVal ? 'selected' : ''}>${escapeOrderHtml(b.shortName)} (${escapeOrderHtml(b.code)}) — ${escapeOrderHtml(b.name)}</option>`
            ).join('');
            sel.value = currentVal;
        }

        function setPaymentAlert(tone, message) {
            const el = document.getElementById('payFormAlert');
            if (!el) return;
            if (!message) {
                el.style.display = 'none';
                el.textContent = '';
                return;
            }
            el.style.display = 'flex';
            el.style.background = tone === 'error' ? '#fef2f2' : tone === 'warn' ? '#fffbeb' : '#ecfdf5';
            el.style.borderColor = tone === 'error' ? '#fecaca' : tone === 'warn' ? '#fde68a' : '#a7f3d0';
            el.style.color = tone === 'error' ? '#991b1b' : tone === 'warn' ? '#92400e' : '#065f46';
            el.textContent = message;
        }

        function renderPaymentPreview() {
            const pillsEl = document.getElementById('payStatusPills');
            const bodyEl = document.getElementById('payQrPreviewBody');
            const hintEl = document.getElementById('payPreviewHint');
            if (!pillsEl || !bodyEl) return;

            const canEdit = Boolean(paymentState?.canEditPayment);
            const codOn = Boolean(document.getElementById('payCodEnabled')?.checked);
            const qrOn = Boolean(document.getElementById('payVietqrEnabled')?.checked);
            const bin = String(document.getElementById('payBankBin')?.value || '').trim();
            const bankObj = paymentBanks.find(b => b.bin === bin);
            const bankName = bankObj ? bankObj.shortName : (paymentState?.settings?.bankName || '');
            const accNo = canEdit
                ? String(document.getElementById('payBankAccountNo')?.value || '').replace(/\s+/g, '').trim()
                : '';
            const maskedAcc = paymentState?.settings?.bankAccountNoMasked || '';
            const accName = String(document.getElementById('payBankAccountName')?.value || '').replace(/\s+/g, ' ').trim();

            pillsEl.innerHTML = `
                <span class="pill ${codOn ? 'pill-live' : 'pill-neutral'}">COD: ${codOn ? 'Bật' : 'Tắt'}</span>
                <span class="pill ${qrOn ? 'pill-live' : 'pill-neutral'}">VietQR: ${qrOn ? 'Bật' : 'Tắt'}</span>
            `;

            if (!canEdit) {
                bodyEl.innerHTML = qrOn || maskedAcc ? `
                    <div style="font-weight:700;font-size:0.88rem;margin-bottom:8px;">Tài khoản nhận tiền hiện tại (chỉ đọc)</div>
                    <div class="payment-meta-list">
                        <div>Ngân hàng: <strong>${escapeOrderHtml(bankName || '—')}</strong></div>
                        <div>Số tài khoản: <strong class="mono">${escapeOrderHtml(maskedAcc || '—')}</strong></div>
                        <div>Chủ tài khoản: <strong>${escapeOrderHtml(accName || '—')}</strong></div>
                    </div>
                ` : '<div class="muted-text" style="font-size:0.82rem;padding:12px 0;">Cửa hàng hiện chỉ bật thanh toán khi nhận hàng (COD) và chưa thiết lập tài khoản VietQR.</div>';
                if (hintEl) hintEl.textContent = 'Số tài khoản được che bớt đối với tài khoản nhân viên để bảo vệ thông tin tài chính của chủ cửa hàng.';
                return;
            }

            const hasValidDraft = /^\d{6}$/.test(bin) && /^[A-Za-z0-9]{6,25}$/.test(accNo) && accName.length >= 2;
            if (!hasValidDraft) {
                bodyEl.innerHTML = `
                    <div style="padding:18px 8px;color:var(--text-muted);font-size:0.82rem;line-height:1.5;">
                        <i class="fa-solid fa-qrcode" style="font-size:2rem;opacity:0.35;display:block;margin-bottom:8px;"></i>
                        Chọn ngân hàng, nhập số tài khoản (6–25 ký tự) và tên chủ tài khoản để dựng mã VietQR quét thử trực tiếp tại đây.
                    </div>
                `;
                if (hintEl) hintEl.textContent = qrOn
                    ? 'Cần nhập đầy đủ ngân hàng, số tài khoản và tên chủ tài khoản trước khi bật VietQR.'
                    : 'Bạn có thể để tắt VietQR nếu cửa hàng chỉ nhận thanh toán khi giao hàng (COD).';
                return;
            }

            const qrUrl = `https://img.vietqr.io/image/${encodeURIComponent(bin)}-${encodeURIComponent(accNo)}-compact2.png?amount=100000&addInfo=${encodeURIComponent('DH-MAU BestSell')}&accountName=${encodeURIComponent(accName)}`;
            bodyEl.innerHTML = `
                <div style="font-size:0.78rem;color:var(--text-muted);margin-bottom:8px;">Mẫu đơn thử: <strong>100.000₫</strong> • Nội dung: <strong class="mono">DH-MAU BestSell</strong></div>
                <img id="payQrPreviewImg" src="${escapeOrderHtml(qrUrl)}" alt="Mã VietQR thử nghiệm">
                <div id="payQrImgFallback" style="display:none;padding:10px;border-radius:8px;background:#fef2f2;color:#991b1b;font-size:0.78rem;margin-bottom:8px;">
                    Không tải được ảnh mã QR từ img.vietqr.io. Vui lòng kiểm tra kết nối mạng hoặc thử lại sau.
                </div>
                <div class="payment-meta-list">
                    <div>Ngân hàng: <strong>${escapeOrderHtml(bankName)}</strong></div>
                    <div>Số tài khoản: <strong class="mono">${escapeOrderHtml(accNo)}</strong></div>
                    <div>Chủ tài khoản: <strong>${escapeOrderHtml(accName)}</strong></div>
                </div>
            `;
            const img = document.getElementById('payQrPreviewImg');
            if (img) {
                img.addEventListener('error', () => {
                    img.style.display = 'none';
                    const fb = document.getElementById('payQrImgFallback');
                    if (fb) fb.style.display = 'block';
                });
            }
            if (hintEl) hintEl.textContent = 'Mở ứng dụng ngân hàng của bạn quét thử mã này (không cần chuyển tiền) để kiểm tra đúng tên chủ tài khoản trước khi lưu.';
        }

        function applyPaymentSettingsToUi(data) {
            paymentState = data;
            paymentBanks = Array.isArray(data.banks) && data.banks.length ? data.banks : paymentBanks;
            const s = data.settings || {};
            const canEdit = Boolean(data.canEditPayment);

            const subtitle = document.getElementById('paymentStoreSubtitle');
            if (subtitle) {
                subtitle.textContent = `Cửa hàng đang mở: ${data.storeName || data.storeId} (${data.storeId}) • Thay đổi áp dụng cho các đơn hàng mới.`;
            }
            document.getElementById('paymentGuestHint').style.display = 'none';
            document.getElementById('paymentLoadError').style.display = 'none';
            document.getElementById('paymentLegacyNotice').style.display = s.legacyNeedsConfirmation ? 'flex' : 'none';
            document.getElementById('paymentStaffNotice').style.display = canEdit ? 'none' : 'flex';
            document.getElementById('paymentWorkspace').style.display = 'grid';

            const codEl = document.getElementById('payCodEnabled');
            const qrEl = document.getElementById('payVietqrEnabled');
            const filterEl = document.getElementById('payBankFilter');
            const binEl = document.getElementById('payBankBin');
            const accNoEl = document.getElementById('payBankAccountNo');
            const accNameEl = document.getElementById('payBankAccountName');
            const footerEl = document.getElementById('payShowFooter');
            const actionsEl = document.getElementById('payOwnerActions');

            if (codEl) codEl.checked = Boolean(s.codEnabled);
            if (qrEl) qrEl.checked = Boolean(s.vietqrEnabled);
            if (filterEl) filterEl.value = '';
            populateBankSelect(s.bankBin || '', '');
            if (accNoEl) accNoEl.value = canEdit ? (s.bankAccountNo || '') : (s.bankAccountNoMasked || '');
            if (accNameEl) accNameEl.value = s.bankAccountName || '';
            if (footerEl) footerEl.checked = Boolean(s.showBankInFooter);

            [codEl, qrEl, filterEl, binEl, accNoEl, accNameEl, footerEl].forEach(el => {
                if (el) el.disabled = !canEdit;
            });
            if (actionsEl) actionsEl.style.display = canEdit ? 'flex' : 'none';

            const clearBtn = document.getElementById('btnClearBank');
            if (clearBtn) {
                clearBtn.disabled = !canEdit || !(s.bankBin || s.bankAccountNo || s.bankAccountName || s.vietqrEnabled);
            }

            const metaEl = document.getElementById('payUpdatedMeta');
            if (metaEl) {
                metaEl.textContent = s.updatedAt
                    ? `Cập nhật gần nhất: ${new Date(s.updatedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}${s.updatedBy ? ' · ' + s.updatedBy : ''}`
                    : 'Chưa lưu cấu hình riêng (đang dùng mặc định: chỉ bật COD).';
            }

            renderPaymentPreview();
        }

        async function loadTenantPaymentSettings() {
            const request = ++paymentRequest;
            const ws = document.getElementById('paymentWorkspace');
            const guest = document.getElementById('paymentGuestHint');
            const errBox = document.getElementById('paymentLoadError');
            const errText = document.getElementById('paymentLoadErrorText');
            if (!ws) return;
            setPaymentAlert('', '');
            if (errBox) errBox.style.display = 'none';
            if (guest) guest.style.display = 'none';

            try {
                const res = await fetch('/api/tenant/payment-settings', { credentials: 'same-origin', cache: 'no-store' });
                if (request !== paymentRequest) return;
                if (res.status === 401) {
                    ws.style.display = 'none';
                    if (guest) guest.style.display = 'flex';
                    return;
                }
                const data = await res.json().catch(() => ({}));
                if (request !== paymentRequest) return;
                if (!res.ok || !data.ok) {
                    throw new Error(data.error || data.message || ('HTTP ' + res.status));
                }
                applyPaymentSettingsToUi(data);
            } catch (err) {
                if (request !== paymentRequest) return;
                ws.style.display = 'none';
                if (errText) errText.textContent = 'Chưa tải được cấu hình nhận tiền: ' + (err?.message || 'Lỗi kết nối máy chủ.');
                if (errBox) errBox.style.display = 'flex';
            }
        }

        async function saveTenantPaymentSettings(e) {
            e.preventDefault();
            if (!paymentState?.canEditPayment) return;
            setPaymentAlert('', '');

            const codEnabled = Boolean(document.getElementById('payCodEnabled')?.checked);
            const vietqrEnabled = Boolean(document.getElementById('payVietqrEnabled')?.checked);
            const bankBin = String(document.getElementById('payBankBin')?.value || '').trim();
            const bankObj = paymentBanks.find(b => b.bin === bankBin);
            const bankName = bankObj ? bankObj.shortName : '';
            const bankAccountNo = String(document.getElementById('payBankAccountNo')?.value || '').replace(/\s+/g, '').trim();
            const bankAccountName = String(document.getElementById('payBankAccountName')?.value || '').replace(/\s+/g, ' ').trim();
            const showBankInFooter = Boolean(document.getElementById('payShowFooter')?.checked);

            if (!codEnabled && !vietqrEnabled) {
                setPaymentAlert('error', 'Phải bật ít nhất một phương thức nhận tiền (COD hoặc chuyển khoản VietQR).');
                return;
            }
            if (vietqrEnabled && (!bankBin || !/^[A-Za-z0-9]{6,25}$/.test(bankAccountNo) || bankAccountName.length < 2)) {
                setPaymentAlert('error', 'Để bật VietQR, vui lòng chọn ngân hàng và nhập đầy đủ số tài khoản (6–25 ký tự) cùng tên chủ tài khoản.');
                return;
            }

            const btn = document.getElementById('btnSavePayment');
            if (btn) btn.disabled = true;
            try {
                const res = await fetch('/api/tenant/payment-settings', {
                    method: 'PUT',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        codEnabled,
                        vietqrEnabled,
                        showBankInFooter,
                        bankBin,
                        bankName,
                        bankAccountNo,
                        bankAccountName,
                    }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data.ok) {
                    throw new Error(data.error || data.message || 'Không thể lưu cấu hình nhận tiền.');
                }
                applyPaymentSettingsToUi({ ...paymentState, settings: data.settings });
                setPaymentAlert('ok', data.message || 'Đã lưu cấu hình nhận tiền.');
                window.showToast(data.message || 'Đã lưu cấu hình nhận tiền.');
            } catch (err) {
                setPaymentAlert('error', err.message || 'Không thể lưu cấu hình nhận tiền.');
                window.showToast(err.message || 'Không thể lưu cấu hình nhận tiền.', 'error');
            } finally {
                if (btn) btn.disabled = false;
            }
        }

        async function clearTenantBankAccount() {
            if (!paymentState?.canEditPayment) return;
            if (!window.confirm('Xóa thông tin tài khoản ngân hàng và tắt thanh toán chuyển khoản VietQR? Cửa hàng sẽ chuyển về chỉ nhận COD.')) return;
            setPaymentAlert('', '');
            const btn = document.getElementById('btnClearBank');
            if (btn) btn.disabled = true;
            try {
                const res = await fetch('/api/tenant/payment-settings', {
                    method: 'PUT',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ clearBank: true, codEnabled: true, vietqrEnabled: false }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data.ok) {
                    throw new Error(data.error || data.message || 'Không thể xóa tài khoản ngân hàng.');
                }
                applyPaymentSettingsToUi({ ...paymentState, settings: data.settings });
                setPaymentAlert('ok', data.message || 'Đã xóa tài khoản ngân hàng và tắt VietQR.');
                window.showToast(data.message || 'Đã xóa tài khoản ngân hàng.');
            } catch (err) {
                setPaymentAlert('error', err.message || 'Không thể xóa tài khoản ngân hàng.');
                window.showToast(err.message || 'Không thể xóa tài khoản ngân hàng.', 'error');
            } finally {
                if (btn) btn.disabled = false;
            }
        }

        let stagingAuthUser = null;

        function escapeOrderHtml(str) {
            return String(str || '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        function renderStagingAuthState() {
            const loginCard = document.getElementById('ownerLoginCard');
            const ordersArea = document.getElementById('ownerOrdersArea');
            const topActions = document.getElementById('ordersTopActions');
            const sessionBar = document.getElementById('ownerSessionBar');

            sessionBar.replaceChildren();
            document.getElementById('stagingOrdersList').replaceChildren();
            document.getElementById('ordersCountBadge').textContent = '—';
            document.getElementById('ordersAccessError').style.display = 'none';

            if (!stagingAuthUser) {
                loginCard.style.display = 'block';
                ordersArea.style.display = 'none';
                topActions.style.display = 'none';
                return;
            }

            loginCard.style.display = 'none';
            ordersArea.style.display = 'block';
            topActions.style.display = 'flex';
            const isSaleRole = stagingAuthUser.role === 'sales_agent';
            sessionBar.innerHTML = `
                <i class="fa-solid ${isSaleRole ? 'fa-user-tie' : 'fa-store'}" style="margin-top:2px;"></i>
                <div style="display:flex;flex-direction:column;gap:8px;width:100%;">
                    <div>
                        <strong>${escapeOrderHtml(stagingAuthUser.name)}</strong> (${escapeOrderHtml(stagingAuthUser.email)}) •
                        Vai trò: <span class="pill pill-proto">${escapeOrderHtml(stagingAuthUser.role)}</span> •
                        Cửa hàng: <span class="pill pill-live">${escapeOrderHtml(stagingAuthUser.storeName)} (${escapeOrderHtml(stagingAuthUser.storeId)})</span>
                    </div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                        <a href="/saas-ui/re-master-admin.html#leads" class="btn btn-primary btn-sm"><i class="fa-solid fa-briefcase"></i> ${isSaleRole ? 'Mở Hộp Deal CRM dành cho Sale →' : 'Mở Studio BĐS &amp; Deal CRM'}</a>
                        <a href="/bds" class="btn btn-secondary btn-sm"><i class="fa-solid fa-building"></i> Cổng BĐS (/bds)</a>
                    </div>
                </div>
            `;
            const refreshBtn = document.getElementById('btnRefreshOrders');
            if (refreshBtn) refreshBtn.style.display = isSaleRole ? 'none' : '';
            if (isSaleRole) {
                const errBox = document.getElementById('ordersAccessError');
                if (errBox) errBox.style.display = 'none';
                const listEl = document.getElementById('stagingOrdersList');
                if (listEl) {
                    listEl.innerHTML = `<div class="notice-bar notice-info" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
                        <span>Tài khoản <strong>Chuyên viên Sale</strong> không truy cập đơn hàng bán lẻ. Vui lòng mở <strong>Hộp Deal CRM</strong> để xem và xử lý các khách hàng BĐS được phân công.</span>
                        <a href="/saas-ui/re-master-admin.html#leads" class="btn btn-primary btn-sm">Vào Hộp Deal CRM ngay →</a>
                    </div>`;
                }
            }
        }

        async function initStagingAuth() {
            try {
                const resp = await fetch('/api/auth/me', { credentials: 'same-origin' });
                if (!resp.ok) {
                    stagingAuthUser = null;
                    renderStagingAuthState();
                    return;
                }
                const data = await resp.json();
                stagingAuthUser = data && data.user ? data.user : null;
                renderStagingAuthState();
                if (stagingAuthUser && stagingAuthUser.role !== 'sales_agent') {
                    await loadStagingOrders();
                }
            } catch {
                stagingAuthUser = null;
                renderStagingAuthState();
            }
        }

        async function submitOwnerLogin(ev) {
            ev.preventDefault();
            const errEl = document.getElementById('ownerLoginError');
            const btn = document.getElementById('btnOwnerLogin');
            errEl.style.display = 'none';
            errEl.textContent = '';

            const email = (document.getElementById('ownerLoginEmail').value || '').trim();
            const password = document.getElementById('ownerLoginPassword').value || '';

            btn.disabled = true;
            btn.textContent = 'Đang xác thực...';
            try {
                const resp = await fetch('/api/auth/login', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email, password })
                });
                const data = await resp.json().catch(() => ({}));
                if (!resp.ok || !data.ok || !data.user) {
                    throw new Error(data.error || ('Đăng nhập thất bại (' + resp.status + ')'));
                }
                stagingAuthUser = data.user;
                window.dispatchEvent(new Event('bestsell:session-changed'));
                document.getElementById('ownerLoginPassword').value = '';
                renderStagingAuthState();
                if (stagingAuthUser.role !== 'sales_agent') {
                    await loadStagingOrders();
                }
                if (window.showToast) {
                    window.showToast(stagingAuthUser.role === 'sales_agent'
                        ? 'Đăng nhập phiên Chuyên viên Sale thành công.'
                        : 'Đăng nhập phiên Chủ shop thành công.');
                }
            } catch (err) {
                errEl.textContent = err && err.message ? err.message : 'Không thể đăng nhập.';
                errEl.style.display = 'flex';
            } finally {
                btn.disabled = false;
                btn.textContent = 'Đăng nhập phiên Chủ shop';
            }
        }

        async function logoutOwnerStaging() {
            try {
                await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
            } catch { }
            stagingAuthUser = null;
            window.dispatchEvent(new Event('bestsell:session-changed'));
            document.getElementById('stagingOrdersList').innerHTML = '';
            document.getElementById('ordersAccessError').style.display = 'none';
            renderStagingAuthState();
            if (window.showToast) window.showToast('Đã đăng xuất phiên Chủ shop.');
        }

        const ORDER_STATUS_META = [
            { value: 'NEW_TEST_ORDER', label: 'Mới tạo (Đơn thử)', pillClass: 'pill-proto' },
            { value: 'CONFIRMED', label: 'Đã xác nhận', pillClass: 'pill-live' },
            { value: 'PACKING', label: 'Đang đóng gói', pillClass: 'pill-plan' },
            { value: 'SHIPPING', label: 'Đang giao / Chờ nhận', pillClass: 'pill-plan' },
            { value: 'COMPLETED', label: 'Hoàn tất', pillClass: 'pill-live' },
            { value: 'CANCELLED', label: 'Đã hủy', pillClass: 'pill-danger' }
        ];

        function getOrderStatusMeta(status) {
            const key = String(status || 'NEW_TEST_ORDER').trim().toUpperCase();
            return ORDER_STATUS_META.find(item => item.value === key) || {
                value: key,
                label: key,
                pillClass: 'pill-neutral'
            };
        }

        async function updateStagingOrderStatus(selectEl) {
            if (!stagingAuthUser || !selectEl) return;
            const orderCode = selectEl.dataset.orderCode || '';
            const prevStatus = selectEl.dataset.prevStatus || 'NEW_TEST_ORDER';
            const nextStatus = selectEl.value;
            const card = selectEl.closest('.staging-order-card');
            const badge = card ? card.querySelector('.staging-order-status-pill') : null;
            const msgEl = card ? card.querySelector('.staging-status-msg') : null;

            selectEl.disabled = true;
            if (msgEl) {
                msgEl.className = 'staging-status-msg muted-text';
                msgEl.textContent = 'Đang cập nhật trạng thái...';
            }

            try {
                const url = '/api/stores/' + encodeURIComponent(stagingAuthUser.storeId)
                    + '/orders/' + encodeURIComponent(orderCode) + '/status';
                const resp = await fetch(url, {
                    method: 'PATCH',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ status: nextStatus })
                });
                const data = await resp.json().catch(() => ({}));
                if (!resp.ok || !data.ok || !data.order) {
                    throw new Error(data.error || ('Cập nhật thất bại (HTTP ' + resp.status + ')'));
                }

                const savedStatus = data.order.status;
                const meta = getOrderStatusMeta(savedStatus);
                selectEl.value = savedStatus;
                selectEl.dataset.prevStatus = savedStatus;
                if (card) card.dataset.orderStatus = savedStatus;
                if (badge) {
                    badge.className = 'pill staging-order-status-pill ' + meta.pillClass;
                    badge.textContent = meta.label;
                }
                if (msgEl) {
                    msgEl.className = 'staging-status-msg ok';
                    msgEl.textContent = 'Đã lưu trạng thái: ' + meta.label;
                }
                if (window.showToast) window.showToast('Đã cập nhật đơn ' + orderCode + ' → ' + meta.label);
            } catch (err) {
                selectEl.value = prevStatus;
                if (msgEl) {
                    msgEl.className = 'staging-status-msg err';
                    msgEl.textContent = err && err.message ? err.message : 'Không thể cập nhật trạng thái.';
                }
            } finally {
                selectEl.disabled = false;
            }
        }

        let ordersRequest = 0;
        async function loadStagingOrders() {
            const user = stagingAuthUser;
            const request = ++ordersRequest;
            if (!user) return;
            const listEl = document.getElementById('stagingOrdersList');
            const errEl = document.getElementById('ordersAccessError');
            const badgeEl = document.getElementById('ordersCountBadge');
            listEl.replaceChildren();
            badgeEl.textContent = 'Đang tải…';
            errEl.style.display = 'none';
            errEl.textContent = '';

            try {
                const url = '/api/stores/' + encodeURIComponent(user.storeId) + '/orders';
                const resp = await fetch(url, { credentials: 'same-origin' });
                const data = await resp.json().catch(() => ({}));
                if (request !== ordersRequest || user !== stagingAuthUser) return;
                if (!resp.ok || !data.ok) {
                    badgeEl.textContent = '—';
                    listEl.innerHTML = '';
                    errEl.innerHTML = `<i class="fa-solid fa-ban"></i> <span><strong>HTTP ${resp.status} (${escapeOrderHtml(data.code || 'ERROR')}):</strong> ${escapeOrderHtml(data.error || 'Không có quyền truy cập.')}</span>`;
                    errEl.style.display = 'flex';
                    return;
                }

                const orders = Array.isArray(data.orders) ? data.orders : [];
                badgeEl.textContent = orders.length + ' đơn';

                if (!orders.length) {
                    listEl.innerHTML = '<div class="card-subtle muted-text" style="font-size:0.84rem;">Cửa hàng chưa có đơn hàng.</div>';
                    return;
                }

                listEl.innerHTML = orders.map(ord => {
                    const itemsHtml = (ord.items || []).map(it =>
                        `<li>${escapeOrderHtml(it.name)} (${escapeOrderHtml(it.label)} • <span class="mono">${escapeOrderHtml(it.sku)}</span>) × ${it.qty} — <strong>${Number(it.lineTotalVnd || 0).toLocaleString('vi-VN')}₫</strong></li>`
                    ).join('');
                    const cust = ord.customer || {};
                    const isDelivery = ord.fulfillmentMethod === 'delivery';
                    const methodBadge = isDelivery ? 'Giao tận nơi' : 'Nhận tại điểm bán';
                    const feeNum = Number(ord.shippingFeeVnd || 0);
                    const subNum = Number(ord.subtotalVnd || 0) > 0 ? Number(ord.subtotalVnd) : Math.max(0, Number(ord.totalVnd || 0) - feeNum);
                    const feeLabel = feeNum > 0 ? feeNum.toLocaleString('vi-VN') + '₫' : 'Miễn phí (0₫)';
                    const placeHtml = isDelivery
                        ? `Địa chỉ giao: <strong>${escapeOrderHtml(ord.deliveryAddress || '—')}</strong>`
                        : `Điểm nhận: <strong>${escapeOrderHtml(ord.pickupPointLabel || 'Điểm bán cửa hàng (đơn cũ)')}</strong>`;
                    const statusMeta = getOrderStatusMeta(ord.status);
                    const hasKnownStatus = ORDER_STATUS_META.some(opt => opt.value === statusMeta.value);
                    const optionsHtml = (hasKnownStatus ? ORDER_STATUS_META : [{ value: statusMeta.value, label: statusMeta.label }, ...ORDER_STATUS_META])
                        .map(opt => `<option value="${escapeOrderHtml(opt.value)}" ${opt.value === statusMeta.value ? 'selected' : ''}>${escapeOrderHtml(opt.label)}</option>`)
                        .join('');
                    return `
                        <article class="staging-order-card" data-order-code="${escapeOrderHtml(ord.orderCode)}" data-order-status="${escapeOrderHtml(statusMeta.value)}" data-order-total="${Number(ord.totalVnd || 0)}" data-fulfillment="${escapeOrderHtml(ord.fulfillmentMethod || 'pickup')}">
                            <div class="staging-order-head">
                                <div>
                                    <span class="staging-order-code">${escapeOrderHtml(ord.orderCode)}</span>
                                    <span class="pill staging-order-status-pill ${statusMeta.pillClass}" style="margin-left:6px;">${escapeOrderHtml(statusMeta.label)}</span>
                                    <span class="pill pill-proto" style="margin-left:4px;">${methodBadge}</span>
                                </div>
                                <div class="staging-order-total">${Number(ord.totalVnd || 0).toLocaleString('vi-VN')}₫</div>
                            </div>
                            <div class="muted-text" style="font-size:0.78rem;line-height:1.45;">
                                ${placeHtml}<br>
                                Tiền hàng: <strong>${subNum.toLocaleString('vi-VN')}₫</strong> • Phí giao: <strong>${feeLabel}</strong> • Thành tiền: <strong>${Number(ord.totalVnd || 0).toLocaleString('vi-VN')}₫</strong>
                            </div>
                            <div class="muted-text" style="font-size:0.78rem;">
                                Khách thử: <strong>${escapeOrderHtml(cust.name)}</strong> (${escapeOrderHtml(cust.phone)}) • Thanh toán: ${escapeOrderHtml(ord.paymentMethod)}${ord.paymentInstructions?.method === 'VIETQR' && ord.paymentInstructions?.bankAccountNo ? ` (${escapeOrderHtml(ord.paymentInstructions.bankName || ord.paymentInstructions.bankBin)} • ${escapeOrderHtml(ord.paymentInstructions.bankAccountNo)})` : ''} • ${escapeOrderHtml(ord.createdAt)}
                            </div>
                            ${cust.note ? `<div class="muted-text" style="font-size:0.76rem;">Ghi chú: ${escapeOrderHtml(cust.note)}</div>` : ''}
                            <ul class="staging-order-items">${itemsHtml}</ul>
                            <div class="staging-order-status-bar">
                                <div style="flex:1;min-width:190px;">
                                    <label class="field-label" style="font-size:0.74rem;margin-bottom:4px;">Cập nhật trạng thái đơn</label>
                                    <select class="select staging-status-select" aria-label="Trạng thái đơn ${escapeOrderHtml(ord.orderCode)}" data-order-code="${escapeOrderHtml(ord.orderCode)}" data-prev-status="${escapeOrderHtml(statusMeta.value)}" data-ta-order-status="1">
                                        ${optionsHtml}
                                    </select>
                                </div>
                                <div class="staging-status-msg muted-text" role="status"></div>
                            </div>
                        </article>
                    `;
                }).join('');
            } catch (err) {
                if (request !== ordersRequest || user !== stagingAuthUser) return;
                badgeEl.textContent = '—';
                errEl.textContent = 'Chưa tải được đơn hàng: ' + (err && err.message ? err.message : '');
                errEl.style.display = 'flex';
            }
        }

        window.addEventListener('bestsell:rolechange', () => {
            window.renderWorkspaceShell({ active: 'tenant', mode: 'tenant', title: 'Tenant Admin Dashboard' });
        });


        // Auto-open Orders or Payment tab via ?tab=... or #hash
        (function checkInitialTab() {
            const params = new URLSearchParams(window.location.search);
            const tab = params.get('tab') || window.location.hash.replace(/^#/, '');
            if (tab === 'orders') {
                switchTenantTab('orders', document.getElementById('tabBtnOrders'));
                document.getElementById('tenant-orders')?.scrollIntoView({block:'start'});
            } else if (tab === 'payment') {
                switchTenantTab('payment', document.getElementById('tabBtnPayment'));
                document.getElementById('tenant-payment')?.scrollIntoView({block:'start'});
            }
        })();

        // CSP script-src 'self' safe event bindings
        document.getElementById('tenantStaffInviteForm')?.addEventListener('submit', submitTenantStaffInvite);
        document.getElementById('btnSaveTenantIndustry')?.addEventListener('click', saveTenantIndustrySetting);
        document.getElementById('btnConfirmShopSubdomain')?.addEventListener('click', confirmShopSubdomainSubmit);
        document.getElementById('btnCancelShopSubdomain')?.addEventListener('click', hideShopSubdomainConfirm);
        document.getElementById('ownerStagingLoginForm')?.addEventListener('submit', submitOwnerLogin);
        document.getElementById('tenantPaymentForm')?.addEventListener('submit', saveTenantPaymentSettings);
        document.getElementById('payBankFilter')?.addEventListener('input', (e) => {
            populateBankSelect(undefined, e.target.value);
        });
        ['payCodEnabled', 'payVietqrEnabled', 'payBankBin', 'payBankAccountNo', 'payBankAccountName', 'payShowFooter'].forEach((id) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.addEventListener('input', renderPaymentPreview);
            el.addEventListener('change', renderPaymentPreview);
        });
        document.getElementById('payBankAccountNo')?.addEventListener('blur', (e) => {
            if (!paymentState?.canEditPayment) return;
            e.target.value = String(e.target.value || '').replace(/\s+/g, '').trim();
            renderPaymentPreview();
        });
        document.addEventListener('click', (e) => {
            const tab = e.target.closest('[data-ta-tab]');
            if (tab) { switchTenantTab(tab.getAttribute('data-ta-tab'), tab); return; }
            const act = e.target.closest('[data-ta-act]');
            if (act) {
                const a = act.getAttribute('data-ta-act');
                if (a === 'reload-staff') loadLiveStoreStaff();
                else if (a === 'reload-orders') loadStagingOrders();
                else if (a === 'logout-staging') logoutOwnerStaging();
                else if (a === 'reload-payment') loadTenantPaymentSettings();
                else if (a === 'clear-bank') clearTenantBankAccount();
                return;
            }
            const rmBtn = e.target.closest('[data-ta-remove-member]');
            if (rmBtn) { removeLiveMember(rmBtn.getAttribute('data-ta-remove-member'), rmBtn.getAttribute('data-ta-remove-email') || ''); }
        });
        document.addEventListener('change', (e) => {
            const el = e.target;
            if (!el) return;
            if (el.hasAttribute('data-ta-member-role')) {
                changeLiveMemberRole(el.getAttribute('data-ta-member-role'), el.value);
            } else if (el.hasAttribute('data-ta-order-status')) {
                updateStagingOrderStatus(el);
            }
        });
  
})();
