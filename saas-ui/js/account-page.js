(function () {
    'use strict';

    window.renderWorkspaceShell({ active: 'account', mode: 'tenant', title: 'Tài khoản & Bảo mật' });

    function esc(v) {
        return String(v || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    }

    function setAlert(id, type, msg) {
        const el = document.getElementById(id);
        if (!el) return;
        el.className = 'acc-alert' + (type ? ' ' + type : '');
        el.textContent = msg || '';
    }

    async function apiJson(path, method = 'GET', body = null) {
        const opts = { method, credentials: 'same-origin', headers: {} };
        if (body !== null) {
            opts.headers['Content-Type'] = 'application/json';
            opts.body = JSON.stringify(body);
        }
        const res = await fetch(path, opts);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        return data;
    }

    let currentProfile = null;

    async function loadAllAccountData() {
        try {
            const { profile } = await apiJson('/api/account/profile');
            currentProfile = profile;
            document.getElementById('accGuestGate').style.display = 'none';
            document.getElementById('accAuthenticatedArea').style.display = 'block';
            document.getElementById('btnGoAuth').style.display = 'none';
            document.getElementById('accAuthBadge').className = 'pill pill-live';
            document.getElementById('accAuthBadge').innerHTML = `<i class="fa-solid fa-shield-check"></i> ${esc(profile.alias || profile.email)}`;

            const elUid = document.getElementById('profUserId');
            const elEm = document.getElementById('profEmail');
            elUid.value = profile.id;
            elUid.title = profile.id;
            elEm.value = profile.email;
            elEm.title = profile.email;
            document.getElementById('profAlias').value = profile.alias || '';
            document.getElementById('profPhone').value = profile.phone || '';
            const salesInput = document.getElementById('profSalesPhone');
            if (salesInput) salesInput.value = profile.salesPhone || profile.phone || '';
            document.getElementById('profOrg').value = profile.organizationName || '';
            renderMfaState(profile);

            // Populate Shop Quick Navigation (Mobile-first for Safari iPhone)
            if (profile.activeStore) {
                const roleKey = profile.activeStore.role || 'tenant_owner';
                const roleInfo = (window.BestSellStore && typeof window.BestSellStore.getRoleInfo === 'function')
                    ? window.BestSellStore.getRoleInfo(roleKey)
                    : { label: roleKey, permissions: { manageCommerce: true, editBuilder: true } };
                const perms = roleInfo.permissions || {};

                const elStoreName = document.getElementById('quickNavStoreName');
                if (elStoreName) {
                    elStoreName.textContent = profile.activeStore.storeName || profile.activeStore.storeId || 'Gian hàng của bạn';
                }
                const elRoleBadge = document.getElementById('quickNavRoleBadge');
                if (elRoleBadge) {
                    elRoleBadge.textContent = roleInfo.label || roleKey;
                }

                const canCommerce = Boolean(perms.manageCommerce || roleKey === 'platform_admin' || roleKey === 'tenant_owner');
                const canBuilder = Boolean(perms.editBuilder || roleKey === 'platform_admin' || roleKey === 'tenant_owner');
                const storeParam = encodeURIComponent(profile.activeStore.storeId || '');

                const elBtnCommerce = document.getElementById('btnQuickCommerce');
                if (elBtnCommerce) {
                    if (canCommerce) {
                        elBtnCommerce.href = '/saas-ui/commerce.html?shop=' + storeParam;
                        elBtnCommerce.classList.remove('disabled-by-rbac');
                        elBtnCommerce.removeAttribute('aria-disabled');
                        elBtnCommerce.title = 'Mở Quản lý Sản phẩm, Kho & Đơn hàng của ' + (profile.activeStore.storeName || storeParam);
                    } else {
                        elBtnCommerce.href = 'javascript:void(0)';
                        elBtnCommerce.classList.add('disabled-by-rbac');
                        elBtnCommerce.setAttribute('aria-disabled', 'true');
                        elBtnCommerce.title = 'Tài khoản của bạn không có quyền Quản lý Sản phẩm & Kho hàng';
                    }
                }

                const elBtnBuilder = document.getElementById('btnQuickBuilder');
                if (elBtnBuilder) {
                    if (canBuilder) {
                        elBtnBuilder.href = '/saas-ui/builder.html?shop=' + storeParam;
                        elBtnBuilder.classList.remove('disabled-by-rbac');
                        elBtnBuilder.removeAttribute('aria-disabled');
                        elBtnBuilder.title = 'Mở Chỉnh giao diện website của ' + (profile.activeStore.storeName || storeParam);
                    } else {
                        elBtnBuilder.href = 'javascript:void(0)';
                        elBtnBuilder.classList.add('disabled-by-rbac');
                        elBtnBuilder.setAttribute('aria-disabled', 'true');
                        elBtnBuilder.title = 'Tài khoản của bạn không có quyền Chỉnh giao diện website';
                    }
                }
            }

            const mems = profile.memberships || [];
            document.getElementById('membershipsList').innerHTML = mems.map(m => {
                const isActive = m.storeId === profile.activeStore.storeId;
                return `<div class="acc-row" style="${isActive ? 'border-color:#2563eb;background:#eff6ff;' : ''}">
                    <div>
                        <strong style="font-size:0.86rem;">${esc(m.storeName)}</strong>
                        <div class="muted-text mono" style="font-size:0.74rem;">${esc(m.storeId)} • Vai trò: <strong>${esc(m.role)}</strong></div>
                    </div>
                    ${isActive
                        ? '<span class="pill pill-live" style="font-size:0.72rem;">Đang hoạt động</span>'
                        : `<button type="button" class="btn btn-primary btn-xs" data-acc-switch-store="${esc(m.storeId)}">Chuyển sang</button>`}
                </div>`;
            }).join('');

            const canManage = profile.activeStore.role === 'tenant_owner' || profile.activeStore.role === 'store_manager' || profile.activeStore.role === 'platform_admin';
            document.getElementById('staffInviteCard').style.display = 'block';
            const inviteFormBox = document.getElementById('staffInviteFormBox');
            if (inviteFormBox) {
                inviteFormBox.style.display = canManage ? 'block' : 'none';
            }
            const storeNameEl = document.getElementById('staffStoreName');
            if (storeNameEl) {
                storeNameEl.textContent = profile.activeStore.storeName || profile.activeStore.storeId;
            }

            await Promise.all([
                loadSessions(),
                loadAuditLogs(),
                loadStoreMembers(),
                canManage ? loadInvites() : Promise.resolve()
            ]);
        } catch {
            currentProfile = null;
            document.getElementById('accGuestGate').style.display = 'block';
            document.getElementById('accAuthenticatedArea').style.display = 'none';
            document.getElementById('btnGoAuth').style.display = 'inline-flex';
            document.getElementById('accAuthBadge').className = 'pill pill-neutral';
            document.getElementById('accAuthBadge').textContent = 'Chưa đăng nhập';
        }
    }

    async function saveAccountProfile(e) {
        e.preventDefault();
        setAlert('msgProfile', '', '');
        try {
            const res = await apiJson('/api/account/profile', 'PATCH', {
                alias: document.getElementById('profAlias').value.trim(),
                phone: document.getElementById('profPhone').value.trim(),
                salesPhone: document.getElementById('profSalesPhone') ? document.getElementById('profSalesPhone').value.trim() : '',
                organizationName: document.getElementById('profOrg').value.trim()
            });
            setAlert('msgProfile', 'ok', res.message);
            await loadAllAccountData();
        } catch (err) {
            setAlert('msgProfile', 'err', err.message);
        }
    }

    async function switchStore(storeId) {
        setAlert('msgSwitch', '', '');
        try {
            const res = await apiJson('/api/auth/switch-store', 'POST', { storeId });
            setAlert('msgSwitch', 'ok', res.message);
            await loadAllAccountData();
        } catch (err) {
            setAlert('msgSwitch', 'err', err.message);
        }
    }

    async function submitChangePassword(e) {
        e.preventDefault();
        setAlert('msgPwd', '', '');
        const p1 = document.getElementById('newPwd').value;
        const p2 = document.getElementById('confirmNewPwd').value;
        if (p1 !== p2) return setAlert('msgPwd', 'err', 'Mật khẩu xác nhận không khớp.');
        try {
            const res = await apiJson('/api/account/change-password', 'POST', {
                currentPassword: document.getElementById('curPwd').value,
                newPassword: p1
            });
            document.getElementById('curPwd').value = '';
            document.getElementById('newPwd').value = '';
            document.getElementById('confirmNewPwd').value = '';
            setAlert('msgPwd', 'ok', res.message);
            await Promise.all([loadSessions(), loadAuditLogs()]);
        } catch (err) {
            setAlert('msgPwd', 'err', err.message);
        }
    }

    function renderMfaState(profile) {
        const active = Boolean(profile.mfaEnabled && profile.mfaTotpConfigured);
        const pill = document.getElementById('mfaStatusPill');
        pill.className = active ? 'pill pill-live' : 'pill pill-neutral';
        pill.textContent = active ? 'Đang bật TOTP MFA' : 'Chưa kích hoạt';
        document.getElementById('mfaInactivePane').style.display = active ? 'none' : 'flex';
        document.getElementById('mfaActivePane').style.display = active ? 'flex' : 'none';
        if (active) {
            document.getElementById('mfaSetupStep').style.display = 'none';
        }
    }

    function copyTextField(id) {
        const el = document.getElementById(id);
        if (!el) return;
        navigator.clipboard?.writeText(el.value).catch(() => {});
        window.showToast('Đã sao chép vào bộ nhớ tạm.');
    }

    async function submitRequestEmailChange(e) {
        e.preventDefault();
        setAlert('msgEmailChange', '', '');
        try {
            const res = await apiJson('/api/account/request-email-change', 'POST', {
                newEmail: document.getElementById('chgEmailNew').value.trim(),
                currentPassword: document.getElementById('chgEmailPwd').value
            });
            document.getElementById('chgEmailPwd').value = '';
            setAlert('msgEmailChange', 'ok', res.message + ' (Kiểm tra hộp thư Staging tại /auth để bấm liên kết xác nhận)');
            await loadAuditLogs();
        } catch (err) {
            setAlert('msgEmailChange', 'err', err.message);
        }
    }

    async function startTotpSetup() {
        setAlert('msgMfa', '', '');
        try {
            const res = await apiJson('/api/account/mfa/setup', 'POST', {});
            document.getElementById('mfaSecretOut').value = res.secret;
            document.getElementById('mfaUriOut').value = res.otpauthUri;
            document.getElementById('mfaRecoveryGrid').innerHTML = (res.recoveryCodes || [])
                .map(c => `<div class="mfa-code-pill mono">${esc(c)}</div>`).join('');
            document.getElementById('mfaSetupStep').style.display = 'flex';
            setAlert('msgMfa', 'ok', res.message);
            await loadAuditLogs();
        } catch (err) {
            setAlert('msgMfa', 'err', err.message);
        }
    }

    async function confirmTotpEnable(e) {
        e.preventDefault();
        setAlert('msgMfa', '', '');
        try {
            const res = await apiJson('/api/account/mfa/verify-enable', 'POST', {
                code: document.getElementById('mfaEnableCode').value.trim()
            });
            document.getElementById('mfaEnableCode').value = '';
            setAlert('msgMfa', 'ok', res.message);
            await loadAllAccountData();
        } catch (err) {
            setAlert('msgMfa', 'err', err.message);
        }
    }

    async function submitDisableTotp(e) {
        e.preventDefault();
        setAlert('msgMfa', '', '');
        try {
            const res = await apiJson('/api/account/mfa/disable', 'POST', {
                currentPassword: document.getElementById('mfaDisablePwd').value,
                code: document.getElementById('mfaDisableCode').value.trim()
            });
            document.getElementById('mfaDisablePwd').value = '';
            document.getElementById('mfaDisableCode').value = '';
            setAlert('msgMfa', 'ok', res.message);
            await loadAllAccountData();
        } catch (err) {
            setAlert('msgMfa', 'err', err.message);
        }
    }

    async function loadSessions() {
        const box = document.getElementById('sessionsList');
        try {
            const { sessions } = await apiJson('/api/account/sessions');
            box.innerHTML = sessions.map(s => `
                <div class="acc-row">
                    <div style="min-width:0;flex:1;">
                        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                            <strong style="font-size:0.82rem;">${esc(s.storeName)} (${esc(s.role)})</strong>
                            ${s.isCurrent ? '<span class="pill pill-live" style="font-size:0.68rem;">Phiên hiện tại</span>' : ''}
                        </div>
                        <div class="muted-text mono" style="font-size:0.72rem;margin-top:2px;">IP: ${esc(s.ipAddress)} • ${esc(s.userAgent.slice(0, 70))}</div>
                        <div class="muted-text mono" style="font-size:0.7rem;">Đăng nhập: ${esc(s.createdAt.slice(0, 19).replace('T', ' '))}</div>
                    </div>
                    ${!s.isCurrent ? `<button type="button" class="btn btn-danger-outline btn-xs" data-acc-revoke-session="${esc(s.sessionId)}">Thu hồi</button>` : ''}
                </div>
            `).join('') || '<div class="muted-text">Chưa có phiên nào.</div>';
        } catch (err) {
            box.innerHTML = `<div class="muted-text">${esc(err.message)}</div>`;
        }
    }

    async function revokeOneSession(sessionId) {
        try {
            await apiJson('/api/account/sessions/' + encodeURIComponent(sessionId), 'DELETE');
            window.showToast('Đã thu hồi phiên đăng nhập.');
            await Promise.all([loadSessions(), loadAuditLogs()]);
        } catch (err) {
            window.showToast(err.message, 'warn');
        }
    }

    async function revokeOtherSessions() {
        try {
            const res = await apiJson('/api/account/sessions/revoke-others', 'POST', {});
            window.showToast(res.message);
            await Promise.all([loadSessions(), loadAuditLogs()]);
        } catch (err) {
            window.showToast(err.message, 'warn');
        }
    }

    async function loadAuditLogs() {
        const box = document.getElementById('auditLogsList');
        try {
            const { logs } = await apiJson('/api/account/audit-logs');
            box.innerHTML = logs.map(l => `
                <div class="acc-row" style="padding:8px 10px;">
                    <div style="min-width:0;flex:1;">
                        <div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;">
                            <span class="pill pill-proto mono" style="font-size:0.68rem;">${esc(l.eventType)}</span>
                            <span class="muted-text mono" style="font-size:0.7rem;">${esc(l.createdAt.slice(0, 19).replace('T', ' '))}</span>
                        </div>
                        <div class="muted-text mono" style="font-size:0.7rem;margin-top:3px;">IP: ${esc(l.ipAddress || '-')} • Store: ${esc(l.storeId || '-')}</div>
                    </div>
                </div>
            `).join('') || '<div class="muted-text">Chưa có sự kiện bảo mật nào.</div>';
        } catch (err) {
            box.innerHTML = `<div class="muted-text">${esc(err.message)}</div>`;
        }
    }

    async function loadStoreMembers() {
        const box = document.getElementById('storeMembersList');
        if (!box) return;
        try {
            const data = await apiJson('/api/account/store-members');
            const members = data.members || [];
            const countEl = document.getElementById('staffMembersCount');
            if (countEl) countEl.textContent = members.length + ' thành viên';

            if (!members.length) {
                box.innerHTML = '<div class="muted-text" style="font-size:0.8rem;padding:8px 0;">Chưa có nhân sự nào trong gian hàng.</div>';
                return;
            }

            box.innerHTML = members.map(m => {
                const initials = (m.alias || m.email || 'NV').trim().slice(0, 2).toUpperCase();
                const isOwner = m.role === 'tenant_owner';
                const isMgr = m.role === 'store_manager';
                const avatarClass = isOwner ? 'staff-avatar owner' : isMgr ? 'staff-avatar manager' : 'staff-avatar';

                let rolePill = '';
                if (isOwner) {
                    rolePill = '<span class="pill pill-live" style="font-size:0.7rem;"><i class="fa-solid fa-crown"></i> Chủ gian hàng</span>';
                } else if (isMgr) {
                    rolePill = '<span class="pill pill-proto" style="font-size:0.7rem;"><i class="fa-solid fa-user-shield"></i> Quản lý</span>';
                } else if (m.role === 'content_editor') {
                    rolePill = '<span class="pill pill-neutral" style="font-size:0.7rem;"><i class="fa-solid fa-pen-nib"></i> Biên tập</span>';
                } else {
                    rolePill = '<span class="pill pill-neutral" style="font-size:0.7rem;"><i class="fa-solid fa-headset"></i> Sale</span>';
                }

                const joinedStr = m.joinedAt ? new Date(m.joinedAt).toLocaleDateString('vi-VN') : 'Đang hoạt động';

                // Strict RBAC: Notes only visible to owner/manager
                let notesHtml = '';
                if (data.canManage) {
                    notesHtml = `
                        <div class="staff-notes-badge" title="Ghi chú nội bộ dành cho chủ shop">
                            <i class="fa-solid fa-lock" style="color:#d97706;"></i>
                            <span>${m.notes ? esc(m.notes) : '<em>(Chưa có ghi chú)</em>'}</span>
                        </div>
                    `;
                }

                // Action buttons (Change role, Edit notes, Remove)
                let actionsHtml = '';
                if (data.canManage && !m.isSelf && !isOwner) {
                    actionsHtml = `
                        <div class="staff-actions-bar">
                            <button type="button" class="btn btn-secondary btn-xs" data-edit-staff-role="${esc(m.userId)}" data-current-role="${esc(m.role)}" title="Đổi vai trò">
                                <i class="fa-solid fa-user-pen"></i> Vai trò
                            </button>
                            <button type="button" class="btn btn-secondary btn-xs" data-edit-staff-notes="${esc(m.userId)}" data-current-notes="${esc(m.notes || '')}" title="Sửa ghi chú nội bộ">
                                <i class="fa-solid fa-pen-to-square"></i> Ghi chú
                            </button>
                            <button type="button" class="btn btn-danger-outline btn-xs" data-remove-staff="${esc(m.userId)}" data-staff-email="${esc(m.email)}" title="Gỡ nhân sự">
                                <i class="fa-solid fa-trash-can"></i> Gỡ
                            </button>
                        </div>
                    `;
                } else if (m.isSelf) {
                    actionsHtml = '<span class="pill pill-live" style="font-size:0.68rem;"><i class="fa-solid fa-check"></i> Bạn</span>';
                }

                return `
                    <div class="staff-card-item">
                        <div style="display:flex;align-items:flex-start;gap:12px;min-width:0;flex:1;">
                            <div class="${avatarClass}">${esc(initials)}</div>
                            <div style="min-width:0;flex:1;">
                                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:2px;">
                                    <strong style="font-size:0.88rem;color:#0f172a;">${esc(m.alias || 'Chưa đặt họ tên')}</strong>
                                    ${rolePill}
                                </div>
                                <div style="font-size:0.78rem;color:#64748b;display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-bottom:2px;">
                                    <span><i class="fa-regular fa-envelope"></i> ${esc(m.email)}</span>
                                    <span><i class="fa-solid fa-phone"></i> ${esc(m.phone || 'Chưa có SĐT')}</span>
                                    <span><i class="fa-regular fa-calendar"></i> ${joinedStr}</span>
                                </div>
                                ${notesHtml}
                            </div>
                        </div>
                        ${actionsHtml}
                    </div>
                `;
            }).join('');
        } catch (err) {
            box.innerHTML = `<div class="muted-text">${esc(err.message)}</div>`;
        }
    }

    async function loadInvites() {
        const box = document.getElementById('invitesList');
        if (!box) return;
        try {
            const { invites } = await apiJson('/api/account/invites');
            const pending = (invites || []).filter(i => !i.usedAt);
            const countEl = document.getElementById('pendingInvitesCount');
            if (countEl) countEl.textContent = pending.length + ' lời mời';

            if (!pending.length) {
                box.innerHTML = '<div class="muted-text" style="font-size:0.78rem;padding:6px 0;">Không có lời mời nào đang chờ.</div>';
                return;
            }

            box.innerHTML = pending.slice(0, 10).map(inv => {
                const isExpired = inv.expiresAt && new Date(inv.expiresAt) < new Date();
                const notesStr = inv.notes ? `<div class="staff-notes-badge"><i class="fa-solid fa-lock" style="color:#d97706;"></i> <span>${esc(inv.notes)}</span></div>` : '';
                return `
                    <div class="staff-card-item">
                        <div style="min-width:0;flex:1;">
                            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:2px;">
                                <strong class="mono" style="font-size:0.84rem;color:#1e293b;">${esc(inv.email)}</strong>
                                <span class="pill pill-neutral" style="font-size:0.68rem;">${esc(inv.role)}</span>
                                <span class="pill ${isExpired ? 'pill-err' : 'pill-proto'}" style="font-size:0.68rem;">
                                    ${isExpired ? 'Đã hết hạn' : 'Đang chờ (72h)'}
                                </span>
                            </div>
                            <div style="font-size:0.76rem;color:#64748b;display:flex;gap:12px;flex-wrap:wrap;margin-top:2px;">
                                ${inv.fullName ? `<span><i class="fa-regular fa-user"></i> ${esc(inv.fullName)}</span>` : ''}
                                ${inv.phone ? `<span><i class="fa-solid fa-phone"></i> ${esc(inv.phone)}</span>` : ''}
                            </div>
                            ${notesStr}
                        </div>
                        <div class="staff-actions-bar">
                            <button type="button" class="btn btn-danger-outline btn-xs" data-revoke-invite="${esc(inv.id)}" title="Thu hồi lời mời">
                                <i class="fa-solid fa-xmark"></i> Thu hồi
                            </button>
                        </div>
                    </div>
                `;
            }).join('');
        } catch {
            box.innerHTML = '<div class="muted-text" style="font-size:0.78rem;">Không thể tải danh sách lời mời.</div>';
        }
    }

    async function submitStaffInvite(e) {
        e.preventDefault();
        setAlert('msgInvite', '', '');
        const btn = document.getElementById('btnSubmitInvite');
        if (btn) btn.disabled = true;
        try {
            const res = await apiJson('/api/account/invites', 'POST', {
                email: document.getElementById('invEmail').value.trim(),
                fullName: document.getElementById('invFullName').value.trim(),
                phone: document.getElementById('invPhone').value.trim(),
                role: document.getElementById('invRole').value,
                notes: document.getElementById('invNotes').value.trim()
            });
            document.getElementById('invEmail').value = '';
            document.getElementById('invFullName').value = '';
            document.getElementById('invPhone').value = '';
            document.getElementById('invNotes').value = '';
            setAlert('msgInvite', 'ok', res.message + ' (Đã gửi liên kết kích hoạt vào email nhân viên).');
            await Promise.all([loadInvites(), loadStoreMembers(), loadAuditLogs()]);
        } catch (err) {
            setAlert('msgInvite', 'err', err.message);
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async function logoutAccount() {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
        window.location.href = '/auth';
    }

    // Bind forms & actions without inline handlers (CSP script-src 'self' safe)
    document.getElementById('btnAccLogout')?.addEventListener('click', logoutAccount);
    document.getElementById('btnStartTotpSetup')?.addEventListener('click', startTotpSetup);
    document.getElementById('btnCopyMfaSecret')?.addEventListener('click', () => copyTextField('mfaSecretOut'));
    document.getElementById('btnRevokeOtherSessions')?.addEventListener('click', revokeOtherSessions);
    document.getElementById('btnRefreshAuditLogs')?.addEventListener('click', loadAuditLogs);
    document.getElementById('btnRefreshStaffList')?.addEventListener('click', () => {
        loadStoreMembers();
        loadInvites();
    });

    document.getElementById('profileForm')?.addEventListener('submit', saveAccountProfile);
    document.getElementById('emailChangeForm')?.addEventListener('submit', submitRequestEmailChange);
    document.getElementById('changePasswordForm')?.addEventListener('submit', submitChangePassword);
    document.getElementById('confirmTotpForm')?.addEventListener('submit', confirmTotpEnable);
    document.getElementById('disableTotpForm')?.addEventListener('submit', submitDisableTotp);
    document.getElementById('inviteForm')?.addEventListener('submit', submitStaffInvite);

    document.addEventListener('click', async (e) => {
        const sw = e.target.closest('[data-acc-switch-store]');
        if (sw) {
            switchStore(sw.getAttribute('data-acc-switch-store'));
            return;
        }
        const rv = e.target.closest('[data-acc-revoke-session]');
        if (rv) {
            revokeOneSession(rv.getAttribute('data-acc-revoke-session'));
            return;
        }

        const roleBtn = e.target.closest('[data-edit-staff-role]');
        if (roleBtn) {
            const targetId = roleBtn.getAttribute('data-edit-staff-role');
            const curRole = roleBtn.getAttribute('data-current-role');
            const next = window.prompt("Nhập vai trò mới (sales_agent, content_editor, store_manager):", curRole);
            if (next && next !== curRole) {
                try {
                    await apiJson(`/api/account/store-members/${encodeURIComponent(targetId)}`, 'PATCH', { role: next });
                    await loadStoreMembers();
                } catch (err) {
                    alert("Lỗi cập nhật vai trò: " + err.message);
                }
            }
            return;
        }

        const notesBtn = e.target.closest('[data-edit-staff-notes]');
        if (notesBtn) {
            const targetId = notesBtn.getAttribute('data-edit-staff-notes');
            const curNotes = notesBtn.getAttribute('data-current-notes');
            const next = window.prompt("Nhập ghi chú nội bộ cho nhân viên này (chỉ Chủ shop/Quản lý thấy):", curNotes);
            if (next !== null && next !== curNotes) {
                try {
                    await apiJson(`/api/account/store-members/${encodeURIComponent(targetId)}`, 'PATCH', { notes: next });
                    await loadStoreMembers();
                } catch (err) {
                    alert("Lỗi cập nhật ghi chú: " + err.message);
                }
            }
            return;
        }

        const remBtn = e.target.closest('[data-remove-staff]');
        if (remBtn) {
            const targetId = remBtn.getAttribute('data-remove-staff');
            const email = remBtn.getAttribute('data-staff-email');
            if (window.confirm(`Bạn có chắc chắn muốn gỡ nhân viên ${email} khỏi cửa hàng không?`)) {
                try {
                    await apiJson(`/api/account/store-members/${encodeURIComponent(targetId)}`, 'DELETE');
                    await loadStoreMembers();
                } catch (err) {
                    alert("Lỗi gỡ nhân viên: " + err.message);
                }
            }
            return;
        }

        const revBtn = e.target.closest('[data-revoke-invite]');
        if (revBtn) {
            const inviteId = revBtn.getAttribute('data-revoke-invite');
            if (window.confirm("Bạn có chắc chắn muốn thu hồi lời mời này không?")) {
                try {
                    await apiJson(`/api/account/invites/${encodeURIComponent(inviteId)}`, 'DELETE');
                    await loadInvites();
                } catch (err) {
                    alert("Lỗi thu hồi lời mời: " + err.message);
                }
            }
            return;
        }
    });

    loadAllAccountData();
})();
