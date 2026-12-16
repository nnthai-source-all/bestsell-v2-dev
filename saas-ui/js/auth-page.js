(function () {
    'use strict';

    if (typeof window.renderPublicShell === 'function') {
        window.renderPublicShell('auth');
    }

    function esc(v) {
        return String(v || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    }

    function setAlert(id, type, msg) {
        const el = document.getElementById(id);
        if (!el) return;
        el.className = 'auth-alert' + (type ? ' ' + type : '');
        el.textContent = msg || '';
    }

    let pendingMfaChallengeToken = '';
    const params = new URLSearchParams(window.location.search);
    const showStagingOutbox = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && params.get('demo') === '1';

    function switchAuthTab(tab) {
        const valid = ['login', 'register', 'verify', 'forgot', 'reset', 'forgot-email', 'invite', 'email-change'];
        const target = valid.includes(tab) ? tab : 'login';
        document.querySelectorAll('.auth-tab').forEach(b => {
            const active = b.dataset.tab === target;
            b.classList.toggle('active', active);
            b.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        document.querySelectorAll('.auth-panel').forEach(p => p.classList.toggle('active', p.id === 'panel-' + target));
        const helpDetails = document.querySelector('.auth-help-links');
        if (helpDetails && ['verify', 'forgot', 'reset', 'forgot-email', 'invite'].includes(target)) {
            helpDetails.open = true;
        }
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

    function cancelMfaChallenge() {
        pendingMfaChallengeToken = '';
        document.getElementById('mfaChallengeBox').style.display = 'none';
        document.getElementById('loginForm').style.display = 'flex';
        document.getElementById('mfaLoginCode').value = '';
        setAlert('msgMfaLogin', '', '');
    }

    function resolveSafeNextPath() {
        const raw = new URLSearchParams(window.location.search).get('next') || '';
        if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return null;
        try {
            const parsed = new URL(raw, window.location.origin);
            if (parsed.origin !== window.location.origin) return null;
            if (!parsed.pathname.startsWith('/saas-ui/')) return null;
            return parsed.pathname + parsed.search + parsed.hash;
        } catch {
            return null;
        }
    }

    function finishLogin(user, alertId, message) {
        const isPlatformAdmin = user?.platformRole === 'platform_admin' || user?.role === 'platform_admin';
        const safeNext = resolveSafeNextPath();
        const page = safeNext ? 'trang bạn vừa mở' : (isPlatformAdmin ? 'quản trị nền tảng' : 'quản lý tài khoản');
        const path = safeNext || (isPlatformAdmin ? '/saas-ui/platform-admin.html' : '/saas-ui/account.html');
        setAlert(alertId, 'ok', message + ' Đang mở ' + page + '…');
        setTimeout(() => { window.location.href = path; }, 450);
    }

    async function submitLogin(e) {
        e.preventDefault();
        setAlert('msgLogin', '', '');
        const btn = document.getElementById('btnLogin');
        btn.disabled = true;
        try {
            const res = await apiJson('/api/auth/login', 'POST', {
                email: document.getElementById('loginEmail').value.trim(),
                password: document.getElementById('loginPassword').value
            });
            if (res.mfaRequired && res.challengeToken) {
                pendingMfaChallengeToken = res.challengeToken;
                document.getElementById('loginForm').style.display = 'none';
                document.getElementById('mfaChallengeBox').style.display = 'flex';
                document.getElementById('mfaChallengeDesc').textContent = res.message || 'Nhập mã 6 số từ ứng dụng Authenticator hoặc mã dự phòng.';
                setAlert('msgMfaLogin', 'info', 'Mật khẩu chính xác. Vui lòng hoàn tất bước xác thực 2 lớp.');
                document.getElementById('mfaLoginCode').focus();
                return;
            }
            finishLogin(res.user, 'msgLogin', `Đăng nhập thành công (${res.user.name || res.user.email}).`);
        } catch (err) {
            setAlert('msgLogin', 'err', err.message);
        } finally {
            btn.disabled = false;
        }
    }

    async function submitMfaChallenge(e) {
        e.preventDefault();
        setAlert('msgMfaLogin', '', '');
        const btn = document.getElementById('btnMfaVerify');
        btn.disabled = true;
        try {
            const res = await apiJson('/api/auth/mfa-verify', 'POST', {
                challengeToken: pendingMfaChallengeToken,
                code: document.getElementById('mfaLoginCode').value.trim()
            });
            pendingMfaChallengeToken = '';
            const extra = res.usedRecoveryCode ? ' (đã dùng 1 mã dự phòng 1 lần)' : '';
            finishLogin(res.user, 'msgMfaLogin', `Xác thực MFA thành công${extra}!`);
        } catch (err) {
            setAlert('msgMfaLogin', 'err', err.message);
        } finally {
            btn.disabled = false;
        }
    }

    async function submitConfirmEmailChange(e) {
        if (e) e.preventDefault();
        setAlert('msgEmailChangeConfirm', '', '');
        try {
            const res = await apiJson('/api/auth/confirm-email-change', 'POST', {
                token: document.getElementById('emailChangeToken').value.trim()
            });
            setAlert('msgEmailChangeConfirm', 'ok', res.message);
            if (res.newEmail) {
                document.getElementById('loginEmail').value = res.newEmail;
                document.getElementById('outboxFilterEmail').value = res.newEmail;
            }
            await loadStagingOutbox();
        } catch (err) {
            setAlert('msgEmailChangeConfirm', 'err', err.message);
        }
    }

    async function submitRegister(e) {
        e.preventDefault();
        setAlert('msgRegister', '', '');
        const btn = document.getElementById('btnRegister');
        btn.disabled = true;
        try {
            const email = document.getElementById('regEmail').value.trim();
            const res = await apiJson('/api/auth/register', 'POST', {
                email,
                password: document.getElementById('regPassword').value,
                alias: document.getElementById('regAlias').value.trim(),
                storeName: document.getElementById('regStoreName').value.trim(),
                phone: document.getElementById('regPhone').value.trim()
            });
            setAlert('msgRegister', 'ok', res.message);
            document.getElementById('outboxFilterEmail').value = email;
            await loadStagingOutbox();
        } catch (err) {
            setAlert('msgRegister', 'err', err.message);
        } finally {
            btn.disabled = false;
        }
    }

    async function submitVerify(e) {
        if (e) e.preventDefault();
        setAlert('msgVerify', '', '');
        try {
            const res = await apiJson('/api/auth/verify-email', 'POST', {
                token: document.getElementById('verifyToken').value.trim()
            });
            setAlert('msgVerify', 'ok', res.message);
            document.getElementById('loginEmail').value = res.email || '';
            document.getElementById('outboxFilterEmail').value = res.email || '';
            await loadStagingOutbox();
        } catch (err) {
            setAlert('msgVerify', 'err', err.message);
        }
    }

    async function submitResendVerify(e) {
        e.preventDefault();
        setAlert('msgResend', '', '');
        try {
            const email = document.getElementById('resendEmail').value.trim();
            const res = await apiJson('/api/auth/resend-verification', 'POST', { email });
            setAlert('msgResend', 'info', res.message);
            document.getElementById('outboxFilterEmail').value = email;
            await loadStagingOutbox();
        } catch (err) {
            setAlert('msgResend', 'err', err.message);
        }
    }

    async function submitForgotPassword(e) {
        e.preventDefault();
        setAlert('msgForgot', '', '');
        try {
            const email = document.getElementById('forgotEmail').value.trim();
            const res = await apiJson('/api/auth/forgot-password', 'POST', { email });
            setAlert('msgForgot', 'info', res.message);
            document.getElementById('outboxFilterEmail').value = email;
            await loadStagingOutbox();
        } catch (err) {
            setAlert('msgForgot', 'err', err.message);
        }
    }

    async function submitResetPassword(e) {
        e.preventDefault();
        setAlert('msgReset', '', '');
        const p1 = document.getElementById('resetNewPwd').value;
        const p2 = document.getElementById('resetConfirmPwd').value;
        if (p1 !== p2) return setAlert('msgReset', 'err', 'Mật khẩu xác nhận không khớp.');
        try {
            const res = await apiJson('/api/auth/reset-password', 'POST', {
                token: document.getElementById('resetToken').value.trim(),
                newPassword: p1
            });
            setAlert('msgReset', 'ok', res.message);
            await loadStagingOutbox();
        } catch (err) {
            setAlert('msgReset', 'err', err.message);
        }
    }

    async function submitForgotEmail(e) {
        e.preventDefault();
        setAlert('msgForgotEmail', '', '');
        try {
            const res = await apiJson('/api/auth/forgot-email', 'POST', {
                phone: document.getElementById('fePhone').value.trim(),
                storeHint: document.getElementById('feStore').value.trim(),
                aliasHint: document.getElementById('feAlias').value.trim()
            });
            setAlert('msgForgotEmail', 'info', res.message);
            await loadStagingOutbox();
        } catch (err) {
            setAlert('msgForgotEmail', 'err', err.message);
        }
    }

    async function submitAcceptInvite(e) {
        e.preventDefault();
        setAlert('msgInvite', '', '');
        try {
            const res = await apiJson('/api/auth/accept-invite', 'POST', {
                token: document.getElementById('inviteToken').value.trim(),
                alias: document.getElementById('inviteAlias').value.trim(),
                password: document.getElementById('invitePassword').value
            });
            setAlert('msgInvite', 'ok', res.message);
            document.getElementById('loginEmail').value = res.email || '';
        } catch (err) {
            setAlert('msgInvite', 'err', err.message);
        }
    }

    async function loadStagingOutbox() {
        if (!showStagingOutbox) return;
        const box = document.getElementById('stagingOutboxList');
        const filterEmail = document.getElementById('outboxFilterEmail')?.value.trim() || '';
        try {
            const qs = filterEmail ? '?email=' + encodeURIComponent(filterEmail) : '';
            const resp = await fetch('/api/auth/staging-outbox' + qs, { method: 'GET', credentials: 'same-origin' });
            const res = await resp.json().catch(() => ({}));
            if (resp.status === 401 || resp.status === 403) {
                box.innerHTML = `<div class="muted-text" style="font-size:0.78rem;line-height:1.45;">${esc(res.error || 'Hộp thư thử nghiệm được cô lập theo phiên. Hãy đăng ký tài khoản thử trên trình duyệt này hoặc đăng nhập để xem riêng email của tài khoản đó.')}</div>`;
                return;
            }
            if (!resp.ok) throw new Error(res.error || ('HTTP ' + resp.status));
            const list = res.emails || [];
            if (!list.length) {
                box.innerHTML = '<div class="muted-text" style="font-size:0.78rem;">Chưa có email giao dịch nào trong hộp thư staging.</div>';
                return;
            }
            box.innerHTML = list.map(m => `
                <article class="outbox-card">
                    <div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;">
                        <span class="pill pill-proto mono" style="font-size:0.68rem;">${esc(m.templateKey)}</span>
                        <span class="muted-text mono" style="font-size:0.68rem;">${esc(m.createdAt.slice(0, 19).replace('T', ' '))}</span>
                    </div>
                    <strong>${esc(m.subject)}</strong>
                    <div class="muted-text" style="display:flex;gap:5px;align-items:baseline;flex-wrap:wrap;">
                        <span>Tới:</span>
                        <span class="mono" title="${esc(m.toEmail)}" style="background:#f1f5f9;padding:1px 6px;border-radius:6px;max-width:100%;overflow-wrap:break-word;word-break:normal;font-size:0.74rem;">${esc(m.toEmail)}</span>
                    </div>
                    ${m.actionUrl ? `<a href="${esc(m.actionUrl)}" class="btn btn-primary btn-xs" style="align-self:flex-start;"><i class="fa-solid fa-arrow-up-right-from-square"></i> Mở liên kết trong email</a>` : ''}
                </article>
            `).join('');
        } catch (err) {
            box.innerHTML = `<div class="muted-text" style="font-size:0.78rem;">${esc(err.message)}</div>`;
        }
    }

    // Bind tab switchers & action buttons cleanly without inline handlers (CSP script-src 'self' safe)
    document.querySelectorAll('[data-switch-tab]').forEach(btn => {
        btn.addEventListener('click', () => switchAuthTab(btn.getAttribute('data-switch-tab')));
    });
    document.getElementById('btnCancelMfa')?.addEventListener('click', cancelMfaChallenge);
    document.querySelectorAll('[data-reload-outbox]').forEach(btn => {
        btn.addEventListener('click', loadStagingOutbox);
    });

    // Bind forms cleanly
    document.getElementById('loginForm')?.addEventListener('submit', submitLogin);
    document.getElementById('mfaChallengeBox')?.addEventListener('submit', submitMfaChallenge);
    document.getElementById('registerForm')?.addEventListener('submit', submitRegister);
    document.getElementById('verifyForm')?.addEventListener('submit', submitVerify);
    document.getElementById('resendVerifyForm')?.addEventListener('submit', submitResendVerify);
    document.getElementById('forgotPasswordForm')?.addEventListener('submit', submitForgotPassword);
    document.getElementById('resetPasswordForm')?.addEventListener('submit', submitResetPassword);
    document.getElementById('forgotEmailForm')?.addEventListener('submit', submitForgotEmail);
    document.getElementById('acceptInviteForm')?.addEventListener('submit', submitAcceptInvite);
    document.getElementById('confirmEmailChangeForm')?.addEventListener('submit', submitConfirmEmailChange);

    // Hydrate from URL params (?tab=verify|reset|invite|register|forgot & ?token=...)
    const outboxPanel = document.getElementById('stagingOutboxPanel');
    if (outboxPanel) outboxPanel.hidden = !showStagingOutbox;
    const tabParam = params.get('tab') || (params.get('plan') ? 'register' : 'login');
    const tokParam = params.get('token') || '';
    const googleError = params.get('google_error') || '';
    const mfaChallengeParam = params.get('mfa_challenge') || '';
    switchAuthTab(tabParam);
    if (mfaChallengeParam) {
        switchAuthTab('login');
        pendingMfaChallengeToken = mfaChallengeParam;
        document.getElementById('loginForm').style.display = 'none';
        document.getElementById('mfaChallengeBox').style.display = 'flex';
        setAlert('msgMfaLogin', 'info', 'Xác thực Google thành công. Vui lòng nhập mã 2FA (6 số) để hoàn tất đăng nhập.');
        document.getElementById('mfaLoginCode')?.focus();
    } else if (googleError) {
        const googleErrMap = {
            cancelled: 'Bạn đã hủy đăng nhập bằng Google.',
            not_configured: 'Đăng nhập bằng Google chưa được kích hoạt trên máy chủ.',
            email_unverified: 'Email tài khoản Google này chưa được Google xác minh.',
            account_inactive: 'Tài khoản hiện đang bị khóa hoặc không hoạt động.',
            state_expired: 'Phiên xác thực Google đã hết hạn. Vui lòng thử lại.',
            state_mismatch: 'Phiên xác thực Google không hợp lệ. Vui lòng thử lại.',
            state_missing: 'Trình duyệt không gửi lại cookie phiên Google. Vui lòng bật cookie và thử lại.',
        };
        setAlert('msgLogin', 'err', googleErrMap[googleError] || 'Không thể đăng nhập bằng Google lúc này. Vui lòng thử lại.');
    }

    (async function initGoogleOAuthButtons() {
        try {
            const res = await fetch('/api/auth/google/status', { credentials: 'same-origin', cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json().catch(() => ({}));
            if (!data.enabled) return;
            const safeNext = resolveSafeNextPath();
            const startHref = '/api/auth/google/start' + (safeNext ? ('?next=' + encodeURIComponent(safeNext)) : '');
            for (const wrapId of ['googleLoginWrap', 'googleRegisterWrap']) {
                const wrap = document.getElementById(wrapId);
                if (wrap) wrap.hidden = false;
            }
            for (const btnId of ['btnGoogleLogin', 'btnGoogleRegister']) {
                const btn = document.getElementById(btnId);
                if (btn) btn.href = startHref;
            }
        } catch {}
    })();

    if (tokParam) {
        if (tabParam === 'verify') {
            document.getElementById('verifyToken').value = tokParam;
            submitVerify();
        } else if (tabParam === 'reset') {
            document.getElementById('resetToken').value = tokParam;
        } else if (tabParam === 'invite') {
            document.getElementById('inviteToken').value = tokParam;
        } else if (tabParam === 'email-change') {
            document.getElementById('emailChangeToken').value = tokParam;
            submitConfirmEmailChange();
        }
    }
    loadStagingOutbox();
})();
