/* ==========================================================================
   BESTSELL ALL-IN-ONE - SHARED UI SHELL, NAVIGATION & TOASTS
   Renders consistent Public Portal Header/Footer and Workspace Sidebar/Topbar.
   ========================================================================== */

(function () {
    function safeGetStorage(key, fallback) {
        try {
            const v = localStorage.getItem(key);
            return !v ? fallback : v;
        } catch {
            return fallback;
        }
    }
    function safeSetStorage(key, val) {
        try {
            localStorage.setItem(key, val);
            return true;
        } catch {
            return false;
        }
    }
    const VALID_LOOKS = ['so-cai', 'bang-hieu', 'xuong'];
    const HAS_PUBLIC_LOOK = document.documentElement.hasAttribute('data-look');
    let _memLook = null;

    function getCurrentPublicLook() {
        if (_memLook && VALID_LOOKS.includes(_memLook)) return _memLook;
        const saved = safeGetStorage('bestsell_look', null);
        if (saved && VALID_LOOKS.includes(saved)) return saved;
        const attr = document.documentElement.getAttribute('data-look');
        return VALID_LOOKS.includes(attr) ? attr : 'so-cai';
    }

    function syncLookButtons(look) {
        document.querySelectorAll('[data-shell-look]').forEach(btn => {
            const active = btn.getAttribute('data-shell-look') === look;
            btn.setAttribute('aria-pressed', active ? 'true' : 'false');
            btn.classList.toggle('active', active);
        });
    }

    window.setPublicLook = function (look) {
        if (!HAS_PUBLIC_LOOK || !VALID_LOOKS.includes(look)) return;
        _memLook = look;
        document.documentElement.setAttribute('data-look', look);
        safeSetStorage('bestsell_look', look);
        syncLookButtons(look);
        window.dispatchEvent(new CustomEvent('bestsell:lookchange', { detail: { look } }));
    };

    function initThemeFromStorage() {
        if (HAS_PUBLIC_LOOK) {
            const look = getCurrentPublicLook();
            document.documentElement.setAttribute('data-look', look);
            return;
        }
        const savedAccent = safeGetStorage('bestsell_theme_accent', 'blue');
        const savedFont = safeGetStorage('bestsell_theme_font', 'sans');
        const savedStyle = safeGetStorage('bestsell_theme_style', 'minimal');
        document.documentElement.setAttribute('data-accent', savedAccent);
        document.documentElement.setAttribute('data-font', savedFont);
        document.documentElement.setAttribute('data-style', savedStyle);
    }
    initThemeFromStorage();

    window.setThemeAccent = function (accent, btn) {
        document.documentElement.setAttribute('data-accent', accent);
        safeSetStorage('bestsell_theme_accent', accent);
        document.querySelectorAll('.theme-swatch').forEach(s => s.classList.remove('active'));
        if (btn) btn.classList.add('active');
    };

    window.setThemeFont = function (font, btn) {
        document.documentElement.setAttribute('data-font', font);
        safeSetStorage('bestsell_theme_font', font);
        document.querySelectorAll('[data-fg="font"]').forEach(c => c.classList.remove('active'));
        if (btn) btn.classList.add('active');
    };

    window.setThemeStyle = function (style, btn) {
        document.documentElement.setAttribute('data-style', style);
        safeSetStorage('bestsell_theme_style', style);
        document.querySelectorAll('[data-fg="style"]').forEach(c => c.classList.remove('active'));
        if (btn) btn.classList.add('active');
    };

    window.toggleThemeBar = function () {
        const bar = document.getElementById('themeCustomizerBar');
        if (bar) {
            bar.style.display = bar.style.display === 'none' ? 'block' : 'none';
        }
    };

    function ensureToastRoot() {
        let root = document.getElementById('toastContainer');
        if (!root) {
            root = document.createElement('div');
            root.id = 'toastContainer';
            root.className = 'toast-container';
            document.body.appendChild(root);
        }
        return root;
    }

    window.showToast = function (message, tone) {
        const root = ensureToastRoot();
        const item = document.createElement('div');
        item.className = 'toast-item';
        const icon = tone === 'warn' ? 'fa-triangle-exclamation' : (tone === 'error' ? 'fa-circle-xmark' : 'fa-circle-check');
        const color = tone === 'warn' ? '#f59e0b' : (tone === 'error' ? '#f87171' : '#34d399');
        item.innerHTML = `<i class="fa-solid ${icon}" style="color:${color};"></i><span>${message}</span>`;
        root.appendChild(item);
        setTimeout(() => {
            item.style.opacity = '0';
            item.style.transition = 'opacity 0.25s';
            setTimeout(() => item.remove(), 260);
        }, 3200);
    };

    window.formatVnd = function (num) {
        return Number(num || 0).toLocaleString('vi-VN') + '₫';
    };

    window.renderPublicShell = function (activePage) {
        const headerHost = document.getElementById('publicHeaderHost');
        const footerHost = document.getElementById('publicFooterHost');
        const navItems = [
            { id: 'home', href: 'index.html', key: 'nav_home', label: 'Trang chủ' },
            { id: 'platform', href: 'platform.html', key: 'nav_platform', label: 'Nền tảng & AI' },
            { id: 'templates', href: 'templates.html', key: 'nav_templates', label: 'Kho mẫu & Demo' },
            { id: 'showcase', href: 'showcase.html', key: 'nav_showcase', label: 'Khách hàng' },
            { id: 'pricing', href: 'pricing.html', key: 'nav_pricing', label: 'Bảng giá' },
            { id: 'support', href: 'support.html', key: 'nav_support', label: 'Hỗ trợ' }
        ];

        if (headerHost) {
            const linksHtml = navItems.map(item =>
                `<a href="${item.href}" class="pub-nav-link ${activePage === item.id ? 'active' : ''}" data-i18n="${item.key}">${item.label}</a>`
            ).join('');

            const mobileLinksHtml = navItems.map(item =>
                `<a href="${item.href}" class="pub-nav-link ${activePage === item.id ? 'active' : ''}" style="display:block;padding:10px 12px;" data-i18n="${item.key}">${item.label}</a>`
            ).join('');

            const curAccent = document.documentElement.getAttribute('data-accent') || 'blue';
            const curFont = document.documentElement.getAttribute('data-font') || 'sans';
            const curStyle = document.documentElement.getAttribute('data-style') || 'minimal';
            const curLook = HAS_PUBLIC_LOOK ? getCurrentPublicLook() : null;
            const lookBtnsHtml = (extraClass) => `
                <div class="bs-look-switcher ${extraClass}" role="group" aria-label="Đổi giao diện" data-i18n-aria-label="nav_look_switch">
                    <button type="button" class="bs-look-btn ${curLook === 'so-cai' ? 'active' : ''}" data-shell-look="so-cai" aria-pressed="${curLook === 'so-cai' ? 'true' : 'false'}"><span class="bs-look-dot" style="background:#C8371B;" aria-hidden="true"></span><span data-i18n="look_so_cai">Sổ cái</span></button>
                    <button type="button" class="bs-look-btn ${curLook === 'bang-hieu' ? 'active' : ''}" data-shell-look="bang-hieu" aria-pressed="${curLook === 'bang-hieu' ? 'true' : 'false'}"><span class="bs-look-dot" style="background:#14213D;" aria-hidden="true"></span><span data-i18n="look_bang_hieu">Bảng hiệu</span></button>
                    <button type="button" class="bs-look-btn ${curLook === 'xuong' ? 'active' : ''}" data-shell-look="xuong" aria-pressed="${curLook === 'xuong' ? 'true' : 'false'}"><span class="bs-look-dot" style="background:#1F4D3A;" aria-hidden="true"></span><span data-i18n="look_xuong">Xưởng</span></button>
                </div>`;

            headerHost.innerHTML = `
                <header class="pub-topbar">
                    <!-- Row 1: Brand, Theme Option, Lang, Sign-in & AI Action -->
                    <div class="pub-header-row-top">
                        <div class="container pub-topbar-inner">
                            <div style="display:flex;align-items:center;gap:12px;">
                                <a href="index.html" class="brand-mark">
                                    <span class="brand-logo-box brand-logo-box--img"><img src="assets/bestsell-icon.png" alt="bestsell.vn" class="brand-logo-img"></span>
                                    <span>bestsell.vn</span>
                                </a>
                            </div>
                            ${document.body.classList.contains('home-redesign') ? `<nav class="home-compact-nav" aria-label="Primary navigation">${linksHtml}</nav>` : ''}
                            <div class="pub-actions">
                                ${HAS_PUBLIC_LOOK ? lookBtnsHtml('hide-mobile') : `<button type="button" class="btn btn-ghost btn-sm hide-mobile" data-shell-act="toggle-theme">
                                    <i class="fa-solid fa-palette" style="color:var(--primary-accent);"></i> <span data-i18n="nav_theme_customize">Tùy chỉnh giao diện</span>
                                </button>`}
                                <div class="lang-switch" role="group" aria-label="Language switcher">
                                    <button type="button" class="lang-btn" data-lang="vi" data-shell-lang="vi">VI</button>
                                    <button type="button" class="lang-btn" data-lang="en" data-shell-lang="en">EN</button>
                                </div>
                                <a href="auth.html" id="pubAuthActionBtn" class="btn btn-secondary btn-sm hide-mobile" data-i18n="nav_login">Đăng nhập</a>
                                <span class="pill pill-proto hide-mobile" style="font-size:0.68rem;" data-i18n="status_interactive_proto">Nguyên mẫu tương tác</span>
                                ${HAS_PUBLIC_LOOK ? '<a href="builder.html" class="pub-nav-link hide-mobile" data-i18n="nav_start_ai">Thử AI Builder</a>' : '<a href="builder.html" class="btn btn-primary btn-sm hide-mobile"><i class="fa-solid fa-wand-magic-sparkles"></i> <span data-i18n="nav_start_ai">Thử AI Builder</span></a>'}
                                <button type="button" class="mobile-menu-toggle" data-shell-act="toggle-pub-menu" aria-label="Menu" aria-controls="pubMobileDrawer" aria-expanded="false">
                                    <i class="fa-solid fa-bars"></i>
                                </button>
                            </div>
                        </div>
                    </div>

                    <!-- Row 2: Clean Marketing Navigation (Never breaks into 2-3 lines) -->
                    <div class="pub-header-row-nav">
                        <div class="container pub-nav-row-inner">
                            <nav class="pub-nav" aria-label="Primary navigation">${linksHtml}</nav>
                        </div>
                    </div>

                    ${HAS_PUBLIC_LOOK ? '' : `<!-- Live Theme Customizer Bar -->
                    <div id="themeCustomizerBar" class="theme-customizer-bar" style="display:none;">
                        <div class="container theme-customizer-inner">
                            <div class="theme-group">
                                <strong style="color:var(--text-primary);"><i class="fa-solid fa-sliders"></i> Giao diện:</strong>
                                <button type="button" class="theme-swatch ${curAccent === 'blue' ? 'active' : ''}" style="background:#2563eb;" title="Blue (Chuẩn)" data-shell-accent="blue"></button>
                                <button type="button" class="theme-swatch ${curAccent === 'emerald' ? 'active' : ''}" style="background:#059669;" title="Emerald" data-shell-accent="emerald"></button>
                                <button type="button" class="theme-swatch ${curAccent === 'indigo' ? 'active' : ''}" style="background:#4f46e5;" title="Indigo" data-shell-accent="indigo"></button>
                                <button type="button" class="theme-swatch ${curAccent === 'amber' ? 'active' : ''}" style="background:#d97706;" title="Amber" data-shell-accent="amber"></button>
                                <button type="button" class="theme-swatch ${curAccent === 'zinc' ? 'active' : ''}" style="background:#18181b;" title="Zinc (Tối giản)" data-shell-accent="zinc"></button>
                            </div>
                            <div class="theme-group">
                                <span>Kiểu chữ:</span>
                                <button type="button" class="theme-opt-chip ${curFont === 'sans' ? 'active' : ''}" data-fg="font" data-shell-font="sans">Modern Sans</button>
                                <button type="button" class="theme-opt-chip ${curFont === 'serif' ? 'active' : ''}" data-fg="font" data-shell-font="serif">Editorial Serif</button>
                                <button type="button" class="theme-opt-chip ${curFont === 'mono' ? 'active' : ''}" data-fg="font" data-shell-font="mono">Tech Mono</button>
                            </div>
                            <div class="theme-group">
                                <span>Phong cách:</span>
                                <button type="button" class="theme-opt-chip ${curStyle === 'minimal' ? 'active' : ''}" data-fg="style" data-shell-style="minimal">Minimal</button>
                                <button type="button" class="theme-opt-chip ${curStyle === 'soft' ? 'active' : ''}" data-fg="style" data-shell-style="soft">Soft</button>
                                <button type="button" class="theme-opt-chip ${curStyle === 'sharp' ? 'active' : ''}" data-fg="style" data-shell-style="sharp">Sharp</button>
                            </div>
                        </div>
                    </div>`}
                </header>

                <div id="pubMobileDrawer" class="pub-mobile-drawer">
                    <div style="display:flex;flex-direction:column;gap:4px;">${mobileLinksHtml}</div>
                    <div style="display:flex;align-items:center;justify-content:space-between;margin-top:12px;padding:6px 4px;">
                        <span style="font-size:0.74rem;color:var(--text-muted);font-weight:600;">Trạng thái AI Builder:</span>
                        <span class="pill pill-proto" style="font-size:0.7rem;" data-i18n="status_interactive_proto">Nguyên mẫu tương tác</span>
                    </div>
                    <div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap;">
                        <a href="auth.html" id="pubAuthMobileBtn" class="btn btn-secondary btn-sm" style="flex:1;" data-i18n="nav_login">Đăng nhập</a>
                        ${HAS_PUBLIC_LOOK ? '<a href="builder.html" class="pub-nav-link" style="flex:1;text-align:center;" data-i18n="nav_start_ai">Thử AI Builder</a>' : '<a href="builder.html" class="btn btn-primary btn-sm" style="flex:1;"><i class="fa-solid fa-wand-magic-sparkles"></i> <span data-i18n="nav_start_ai">Thử AI Builder</span></a>'}
                    </div>
                    ${HAS_PUBLIC_LOOK ? `<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border-color);">
                        <div style="font-size:0.75rem;color:var(--text-muted);margin-bottom:8px;" data-i18n="nav_look_switch">Đổi giao diện</div>
                        ${lookBtnsHtml('bs-look-switcher--mobile')}
                    </div>` : `<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border-color);display:flex;align-items:center;justify-content:space-between;">
                        <span style="font-size:0.75rem;color:var(--text-muted);">Màu chủ đạo:</span>
                        <div style="display:flex;gap:8px;">
                            <button type="button" class="theme-swatch" style="background:#2563eb;" data-shell-accent="blue"></button>
                            <button type="button" class="theme-swatch" style="background:#059669;" data-shell-accent="emerald"></button>
                            <button type="button" class="theme-swatch" style="background:#4f46e5;" data-shell-accent="indigo"></button>
                            <button type="button" class="theme-swatch" style="background:#18181b;" data-shell-accent="zinc"></button>
                        </div>
                    </div>`}
                </div>
            `;

            if (window.location.hash.includes('open-menu')) {
                const drawer = document.getElementById('pubMobileDrawer');
                if (drawer) {
                    drawer.classList.add('open');
                    headerHost.querySelector('.mobile-menu-toggle').setAttribute('aria-expanded', 'true');
                }
            }
            if (!HAS_PUBLIC_LOOK && window.location.hash.includes('theme-emerald')) {
                window.setThemeAccent('emerald');
                window.setThemeStyle('soft');
            }
        }

        if (footerHost) {
            footerHost.innerHTML = `
                <footer class="pub-footer">
                    <div class="container">
                        <div class="footer-grid">
                            <div>
                                <a href="index.html" class="brand-footer-lockup" aria-label="BestSell — Since 2026"><img src="assets/bestsell-logo.png" alt="BestSell Since 2026" class="brand-footer-logo"></a>
                                <p class="muted-text" style="margin-top:8px;max-width:300px;" data-i18n="footer_tagline"></p>
                                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:12px;">
                                    <span class="pill pill-live"><i class="fa-solid fa-circle-check"></i> <span data-i18n="status_live"></span></span>
                                    <span class="pill pill-proto"><i class="fa-solid fa-flask"></i> <span data-i18n="status_proto"></span></span>
                                    <span class="pill pill-plan"><i class="fa-solid fa-compass-drafting"></i> <span data-i18n="status_plan"></span></span>
                                </div>
                            </div>
                            <div class="footer-col">
                                <h4 data-i18n="footer_col_product"></h4>
                                <ul class="footer-links">
                                    <li><a href="index.html" data-i18n="nav_home"></a></li>
                                    <li><a href="platform.html" data-i18n="nav_platform"></a></li>
                                    <li><a href="builder.html" data-i18n="nav_builder"></a></li>
                                    <li><a href="templates.html" data-i18n="nav_templates"></a></li>
                                    <li><a href="pricing.html" data-i18n="nav_pricing"></a></li>
                                </ul>
                            </div>
                            <div class="footer-col">
                                <h4 data-i18n="footer_col_demos"></h4>
                                <ul class="footer-links">
                                    <li><a href="demos/ecommerce/index.html">1. Thương mại điện tử</a></li>
                                    <li><a href="demos/corporate/index.html">2. Website doanh nghiệp</a></li>
                                    <li><a href="demos/landing-sales/index.html">3. Landing page bán hàng</a></li>
                                    <li><a href="demos/real-estate/index.html">4. Bất động sản</a></li>
                                    <li><a href="demos/it-tech/index.html">5. Công nghệ thông tin</a></li>
                                    <li><a href="demos/re-master/index.html?project=the-solaris-tower" data-i18n="footer_demo_solaris">Bất động sản đa dự án</a></li>
                                </ul>
                            </div>
                            <div class="footer-col">
                                <h4 data-i18n="footer_col_admin"></h4>
                                <ul class="footer-links">
                                    <li><a href="platform-admin.html">Platform Admin Dashboard</a></li>
                                    <li><a href="tenant-admin.html">Tenant Admin Dashboard</a></li>
                                    <li><a href="commerce.html">Sản phẩm & Kho hàng</a></li>
                                    <li><a href="billing.html">AI Credits & Thanh toán</a></li>
                                    <li><a href="account.html">Tài khoản & Bảo mật</a></li>
                                </ul>
                            </div>
                            <div class="footer-col">
                                <h4 data-i18n="footer_col_resources"></h4>
                                <ul class="footer-links">
                                    <li><a href="showcase.html" data-i18n="nav_showcase"></a></li>
                                    <li><a href="support.html" data-i18n="nav_support"></a></li>
                                    <li><a href="auth.html?tab=register" data-i18n="footer_signup">Đăng ký</a></li>
                                </ul>
                            </div>
                        </div>
                        <div class="footer-bottom">
                            <span class="mono">bestsell.vn</span>
                        </div>
                    </div>
                </footer>
            `;
        }

        if (window.BestSellI18n) window.BestSellI18n.applyTranslations();
        hydratePublicAuthBadge();
    };

    window.renderWorkspaceShell = function (options) {
        const opts = Object.assign({ active: 'tenant', mode: 'tenant', title: 'Workspace' }, options || {});
        const sidebarHost = document.getElementById('wsSidebarHost');
        const topbarHost = document.getElementById('wsTopbarHost');
        const st = window.BestSellStore.get();
        const roleInfo = window.BestSellStore.getRoleInfo(st.currentRole);
        const perms = roleInfo.permissions;

        const isPlatform = opts.mode === 'platform';
        const isRealEstate = !isPlatform && opts.vertical === 'realestate';

        if (sidebarHost) {
            sidebarHost.innerHTML = `
                <div class="ws-backdrop" id="wsBackdrop" data-shell-sidebar="close"></div>
                <aside class="ws-sidebar ${isPlatform ? 'platform-mode' : ''}" id="wsSidebar">
                    <div class="ws-sidebar-brand">
                        <a href="index.html" class="brand-mark" style="${isPlatform ? 'color:#ffffff;' : ''}">
                            <span class="brand-logo-box brand-logo-box--img"><img src="${isPlatform ? 'assets/bestsell-icon-white.png' : 'assets/bestsell-icon.png'}" alt="bestsell.vn" class="brand-logo-img"></span>
                            <span>bestsell.vn</span>
                        </a>
                        <span class="pill ${isPlatform ? 'pill-proto' : 'pill-neutral'}">${isPlatform ? 'Platform' : isRealEstate ? 'Studio BĐS' : 'Tenant OS'}</span>
                    </div>

                    <nav class="ws-sidebar-nav">
                        ${isRealEstate ? `
                        <div class="ws-nav-group-label">Studio bất động sản</div>
                        <a href="re-master-admin.html" class="ws-nav-item active"><span class="ws-nav-item-left"><i class="fa-solid fa-building"></i><span>Dự án</span></span></a>
                        <a href="re-master-admin.html#khach-quan-tam" class="ws-nav-item"><span class="ws-nav-item-left"><i class="fa-solid fa-address-book"></i><span>Khách quan tâm</span></span></a>
                        <a href="media.html" class="ws-nav-item"><span class="ws-nav-item-left"><i class="fa-solid fa-images"></i><span>Kho ảnh</span></span></a>
                        <a href="billing.html" class="ws-nav-item"><span class="ws-nav-item-left"><i class="fa-solid fa-coins"></i><span data-i18n="ws_billing"></span></span></a>
                        <a href="account.html" class="ws-nav-item"><span class="ws-nav-item-left"><i class="fa-solid fa-user-shield"></i><span data-i18n="ws_account"></span></span></a>
                        ` : `
                        <div class="ws-nav-group-label" data-i18n="ws_group_overview"></div>
                        <a href="tenant-admin.html" class="ws-nav-item ${opts.active === 'tenant' ? 'active' : ''}">
                            <span class="ws-nav-item-left"><i class="fa-solid fa-gauge-high"></i><span data-i18n="ws_tenant_dashboard"></span></span>
                        </a>
                        <a href="builder.html" class="ws-nav-item ${opts.active === 'builder' ? 'active' : ''} ${!perms.editBuilder && st.currentRole !== 'platform_admin' ? 'disabled-by-rbac' : ''}">
                            <span class="ws-nav-item-left"><i class="fa-solid fa-wand-magic-sparkles"></i><span data-i18n="ws_builder"></span></span>
                            <span class="pill pill-proto">AI</span>
                        </a>
                        <a href="media.html" class="ws-nav-item ${opts.active === 'media' ? 'active' : ''}">
                            <span class="ws-nav-item-left"><i class="fa-solid fa-images"></i><span>Kho ảnh độc lập (DAM)</span></span>
                        </a>
                        <a href="commerce.html" class="ws-nav-item ${opts.active === 'commerce' ? 'active' : ''} ${!perms.manageCommerce && st.currentRole !== 'analyst' && st.currentRole !== 'platform_admin' ? 'disabled-by-rbac' : ''}">
                            <span class="ws-nav-item-left"><i class="fa-solid fa-boxes-stacked"></i><span data-i18n="ws_commerce"></span></span>
                        </a>
                        <a href="billing.html" class="ws-nav-item ${opts.active === 'billing' ? 'active' : ''} ${!perms.manageBilling && st.currentRole !== 'tenant_admin' && st.currentRole !== 'platform_admin' ? 'disabled-by-rbac' : ''}">
                            <span class="ws-nav-item-left"><i class="fa-solid fa-coins"></i><span data-i18n="ws_billing"></span></span>
                        </a>
                        <a href="account.html" class="ws-nav-item ${opts.active === 'account' ? 'active' : ''}">
                            <span class="ws-nav-item-left"><i class="fa-solid fa-user-shield"></i><span data-i18n="ws_account"></span></span>
                        </a>

                        <div class="ws-nav-group-label" style="display:none" data-i18n="ws_group_platform"></div>
                        <a href="platform-admin.html" style="display:none" id="wsNavPlatformAdmin" class="ws-nav-item ${opts.active === 'platform' ? 'active' : ''}">
                            <span class="ws-nav-item-left"><i class="fa-solid fa-shield-halved"></i><span data-i18n="ws_platform_dashboard"></span></span>
                            <span class="pill pill-neutral" id="wsNavPlatformPill">Super</span>
                        </a>

                        `}
                        <div class="ws-nav-group-label" data-i18n="ws_group_public"></div>
                        <a href="templates.html" class="ws-nav-item">
                            <span class="ws-nav-item-left"><i class="fa-solid fa-shapes"></i><span>Kho mẫu & Demo</span></span>
                        </a>
                        <a href="index.html" class="ws-nav-item">
                            <span class="ws-nav-item-left"><i class="fa-solid fa-arrow-left"></i><span data-i18n="ws_back_public"></span></span>
                        </a>
                    </nav>

                    <div class="ws-sidebar-footer" id="wsSidebarFooter">
                        <div style="font-weight:700;margin-bottom:4px;">${isRealEstate ? 'Studio BĐS' : st.user.orgName}</div>
                        ${isRealEstate ? '' : `<div class="muted-text" style="${isPlatform ? 'color:#a1a1aa;' : ''}">Role: <strong>${roleInfo.label}</strong></div>`}
                    </div>
                </aside>
            `;
        }

        if (topbarHost) {
            const roleOpts = Object.keys(window.BestSellStore.roles).map(k => {
                const r = window.BestSellStore.roles[k];
                return `<option value="${k}" ${st.currentRole === k ? 'selected' : ''}>${r.label}</option>`;
            }).join('');

            topbarHost.innerHTML = `
                <header class="ws-topbar">
                    <div class="ws-topbar-left">
                        <button type="button" class="btn btn-secondary btn-sm" style="display:none;" id="wsMenuBtn" data-shell-sidebar="open">
                            <i class="fa-solid fa-bars"></i>
                        </button>
                        <div class="ws-breadcrumb">
                            <a href="index.html">BestSell</a>
                            <span>/</span>
                            <strong>${opts.title}</strong>
                        </div>
                    </div>
                    <div class="ws-topbar-right">
                        <a href="billing.html" style="${isPlatform ? 'display:none' : ''}" class="credit-wallet-pill" title="Quản lý tách biệt Credits gói và Credits mua thêm">
                            <i class="fa-solid fa-bolt" style="color:var(--primary-accent);"></i>
                            <span><span data-i18n="wallet_plan_label"></span>: <strong id="topPlanCredits">—</strong></span>
                            <span style="color:var(--border-strong);">|</span>
                            <span><span data-i18n="wallet_topup_label"></span>: <strong id="topTopupCredits" style="color:#047857;">—</strong></span>
                        </a>
                        <div id="wsTopbarAuthSlot" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                            <a href="auth.html" class="btn btn-secondary btn-xs"><i class="fa-solid fa-right-to-bracket"></i> Đăng nhập</a>
                        </div>
                        <div class="lang-switch">
                            <button type="button" class="lang-btn" data-lang="vi" data-shell-lang="vi">VI</button>
                            <button type="button" class="lang-btn" data-lang="en" data-shell-lang="en">EN</button>
                        </div>
                    </div>
                </header>
            `;

            // Show mobile menu button when viewport <= 960px via inline media check
            const checkBtn = () => {
                const btn = document.getElementById('wsMenuBtn');
                if (btn) btn.style.display = window.innerWidth <= 960 ? 'inline-flex' : 'none';
            };
            checkBtn();
            window.addEventListener('resize', checkBtn);
        }

        if (window.BestSellI18n) window.BestSellI18n.applyTranslations();
        hydrateWorkspaceLiveAuth(isPlatform);
    };

    const LIVE_ROLE_LABELS = {
        platform_admin: 'Platform Super Admin',
        tenant_owner: 'Chủ cửa hàng',
        store_manager: 'Quản lý cửa hàng',
        sales_agent: 'Chuyên viên Sale',
        content_editor: 'Biên tập viên',
    };

    function escShell(v) {
        return String(v || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    }

    function showRenewalDialog() {
        let dialog = document.getElementById('trialRenewalDialog');
        if (!dialog) {
            dialog = document.createElement('dialog');
            dialog.id = 'trialRenewalDialog';
            dialog.setAttribute('aria-labelledby', 'trialRenewalHeading');
            dialog.style.cssText = 'border:0;border-radius:16px;padding:24px;width:min(420px,90vw)';
            dialog.innerHTML = '<h2 class="h3-card" id="trialRenewalHeading">Gói trải nghiệm đã hết hạn</h2><p>Website của bạn vẫn đang hoạt động. Gia hạn để tiếp tục chỉnh sửa nội dung và sản phẩm.</p><a class="btn btn-primary" href="billing.html#gia-han">Gia hạn ngay</a> <button type="button" class="btn btn-secondary">Xem tiếp</button>';
            dialog.querySelector('button').addEventListener('click', () => dialog.close());
            document.body.appendChild(dialog);
        }
        if (!dialog.open) dialog.showModal();
    }

    window.renderTrialNotice = function (trial) {
        document.getElementById('workspaceTrialNotice')?.remove();
        if (!trial?.isCurrent || (!trial.expired && trial.daysRemaining > 7)) return;
        const notice = document.createElement('aside');
        notice.id = 'workspaceTrialNotice';
        notice.className = 'notice-bar';
        notice.style.cssText = 'background:#fff7ed;color:#78350f;display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:12px 18px';
        notice.textContent = trial.expired ? 'Gói dùng thử đã hết hạn. Website công khai vẫn hoạt động.'
            : 'Gói dùng thử còn ' + trial.daysRemaining + ' ngày. Nâng cấp để mở khóa tên miền riêng và duy trì quyền quản trị.';
        const link = document.createElement('a');
        link.href = 'billing.html#gia-han';
        link.textContent = 'Gia hạn ngay';
        notice.appendChild(link);
        document.getElementById('wsTopbarHost')?.after(notice);
        if (trial.expired && !document.getElementById('selectPlanToPay')) showRenewalDialog();
    };

    async function readWorkspaceTrial() {
        const response = await fetch('/api/billing/overview', { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok) throw new Error('Không thể xác minh thời hạn gói.');
        return (await response.json()).trial;
    }

    window.canEditTrialProducts = async function () {
        try {
            const trial = await readWorkspaceTrial();
            if (trial?.isCurrent && trial.expired) {
                showRenewalDialog();
                return false;
            }
            return true;
        } catch {
            if (!window.BestSellLiveAuth?.authenticated) return true;
            window.showToast('Chưa xác minh được thời hạn gói. Vui lòng thử lại.', 'warn');
            return false;
        }
    };

    async function hydratePublicAuthBadge() {
        const emit = (state) => {
            window.BestSellPublicAuthState = state;
            window.dispatchEvent(new CustomEvent('bestsell:publicauth', { detail: state }));
        };
        try {
            const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
            if (res.status === 401) {
                emit({ status: 'unauthenticated', adminHref: null });
                return;
            }
            if (!res.ok) {
                emit({ status: 'error', adminHref: null });
                return;
            }
            const data = await res.json();
            if (!data?.authenticated || !data.user) {
                emit({ status: 'error', adminHref: null });
                return;
            }
            window.BestSellLiveAuth = data;
            const label = data.user.alias || data.user.name || data.user.email;
            const isPlatformAdmin = data.user.platformRole === 'platform_admin' || data.user.role === 'platform_admin';
            const href = isPlatformAdmin ? 'platform-admin.html' : 'account.html';
            ['pubAuthActionBtn', 'pubAuthMobileBtn'].forEach(id => {
                const el = document.getElementById(id);
                if (!el) return;
                el.href = href;
                el.removeAttribute('data-i18n');
                el.innerHTML = `<i class="fa-solid fa-user-check" style="color:#059669;"></i> ${escShell(label.slice(0, 22))}`;
            });
            emit({ status: 'authenticated', adminHref: href, isPlatformAdmin });
        } catch {
            emit({ status: 'error', adminHref: null });
        }
    }

    async function hydrateWorkspaceLiveAuth(isPlatform) {
        try {
            const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
            if (!res.ok) return;
            const data = await res.json();
            if (!data?.authenticated || !data.user) return;
            window.BestSellLiveAuth = data;
            const u = data.user;
            const mems = Array.isArray(data.memberships) ? data.memberships : [];
            const roleLabel = LIVE_ROLE_LABELS[u.role] || u.role;
            const displayAlias = u.alias || u.name || u.email;
            const isSuper = u.role === 'platform_admin' || u.platformRole === 'platform_admin';

            const platformLink = document.getElementById('wsNavPlatformAdmin');
            if (isSuper && platformLink) {
                const nav = platformLink.parentElement;
                const label = platformLink.previousElementSibling;
                const shopItems = [];
                for (let item = nav.firstElementChild; item && item !== label; item = item.nextElementSibling) shopItems.push(item);
                label.style.removeProperty("display");
                platformLink.style.removeProperty("display");
                nav.prepend(label, platformLink);
                if (isPlatform && shopItems.length) {
                    const group = document.createElement('details');
                    const summary = document.createElement('summary');
                    summary.className = 'ws-nav-item';
                    summary.innerHTML = '<i class="fa-solid fa-store" aria-hidden="true"></i> ' + escShell(u.storeName || 'Không gian cửa hàng') + ' <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>';
                    if (shopItems[0]?.matches('.ws-nav-group-label')) shopItems.shift().remove();
                    group.append(summary, ...shopItems);
                    platformLink.after(group);
                }
            }
            const footer = document.getElementById('wsSidebarFooter');
            if (footer) {
                footer.innerHTML = `
                    <div style="font-weight:700;font-size:0.82rem;margin-bottom:2px;overflow-wrap:anywhere;">${escShell(displayAlias)}</div>
                    <div class="mono" style="font-size:0.7rem;opacity:0.8;margin-bottom:4px;overflow-wrap:anywhere;" title="${escShell(u.email)}">${escShell(u.email)}</div>
                    <div style="font-size:0.74rem;margin-bottom:8px;${isPlatform ? 'color:#cbd5e1;' : 'color:var(--text-secondary);'}">
                        ${isPlatform && isSuper ? 'Quản trị nền tảng' : escShell(u.storeName || u.storeId) + ' • ' + escShell(roleLabel)}
                    </div>
                    <button type="button" class="btn btn-secondary btn-xs" style="width:100%;" data-shell-act="logout">
                        <i class="fa-solid fa-right-from-bracket"></i> Đăng xuất
                    </button>
                `;
            }

            const platPill = document.getElementById('wsNavPlatformPill');
            if (platPill && isSuper) {
                platPill.className = 'pill pill-live';
                platPill.textContent = 'Active';
            }

            const slot = document.getElementById('wsTopbarAuthSlot');
            if (slot) {
                const storeControl = mems.length > 1
                    ? `<select id="globalStoreSwitcher" class="select" style="width:auto;max-width:210px;padding:5px 10px;font-size:0.78rem;" title="Chuyển cửa hàng đang quản trị" data-shell-store-switch="1">
                        ${mems.map(m => `<option value="${escShell(m.storeId)}" ${m.storeId === u.storeId ? 'selected' : ''}>${escShell(m.storeName)} (${escShell(m.role)})</option>`).join('')}
                       </select>`
                    : `<span class="pill pill-neutral" style="font-size:0.74rem;" title="${escShell(u.storeId)}"><i class="fa-solid fa-store" style="margin-right:4px;"></i>${escShell(u.storeName || u.storeId)}</span>`;
                const mfaIcon = u.mfaEnabled ? '<i class="fa-solid fa-shield-halved" style="color:#059669;" title="TOTP MFA đang bật"></i>' : '<i class="fa-solid fa-circle-user" style="color:#2563eb;"></i>';
                slot.innerHTML = `
                    ${isPlatform && isSuper ? '<span class="pill pill-live">Quản trị nền tảng</span>' : storeControl}
                    <a href="account.html" class="btn btn-secondary btn-xs" title="${escShell(u.email)} — ${escShell(roleLabel)}" style="display:inline-flex;align-items:center;gap:6px;max-width:230px;">
                        ${mfaIcon} <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escShell(displayAlias)}</span>
                    </a>
                `;
            }

            if (!isPlatform && !document.getElementById('activateTrial')) {
                readWorkspaceTrial().then(window.renderTrialNotice).catch(() => {});
            }
            window.dispatchEvent(new CustomEvent('bestsell:authready', { detail: data }));
        } catch {}
    }

    window.bestSellSwitchStore = async function (storeId) {
        if (!storeId) return;
        try {
            const res = await fetch('/api/auth/switch-store', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ storeId }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Không thể chuyển cửa hàng.');
            window.showToast(data.message || 'Đã chuyển cửa hàng.');
            setTimeout(() => window.location.reload(), 300);
        } catch (err) {
            window.showToast(err.message, 'error');
        }
    };

    window.bestSellShellLogout = async function () {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
        window.location.href = '/auth';
    };

    window.refreshBestSellShellAuth = function () {
        const isPlat = Boolean(document.getElementById('wsSidebar')?.classList.contains('platform-mode'));
        return hydrateWorkspaceLiveAuth(isPlat);
    };

    window.toggleWsSidebar = function (open) {
        const sb = document.getElementById('wsSidebar');
        const bd = document.getElementById('wsBackdrop');
        if (sb) sb.classList.toggle('open', open);
        if (bd) bd.classList.toggle('open', open);
    };

    window.handleRoleSwitch = function (roleKey) {
        window.BestSellStore.setRole(roleKey);
        const info = window.BestSellStore.getRoleInfo(roleKey);
        window.showToast(`Đã chuyển ngữ cảnh phân quyền sang: ${info.label}`);
        window.dispatchEvent(new CustomEvent('bestsell:rolechange', { detail: { roleKey, info } }));
    };

    let walletRequest = 0;
    window.refreshCreditHeader = async function () {
        const pEl = document.getElementById('topPlanCredits');
        const tEl = document.getElementById('topTopupCredits');
        if (!pEl || !tEl) return;
        const request = ++walletRequest;
        try {
            const response = await fetch('/api/billing/overview', {credentials:'same-origin', cache:'no-store'});
            if (!response.ok) throw new Error();
            const {credits} = await response.json();
            if (request !== walletRequest) return;
            pEl.textContent = Number.isFinite(credits?.planRemaining) ? credits.planRemaining.toLocaleString('vi-VN') : '—';
            tEl.textContent = Number.isFinite(credits?.topupRemaining) ? credits.topupRemaining.toLocaleString('vi-VN') : '—';
        } catch {
            if (request === walletRequest) pEl.textContent = tEl.textContent = '—';
        }
    };
    window.addEventListener('bestsell:authready', window.refreshCreditHeader);
    // Delegated CSP-safe event handlers for shell controls (no inline onclick/onchange)
    if (!window.__bestSellShellEventsBound) {
        window.__bestSellShellEventsBound = true;
        document.addEventListener('click', (e) => {
            const el = e.target.closest('[data-shell-act],[data-shell-lang],[data-shell-look],[data-shell-accent],[data-shell-font],[data-shell-style],[data-shell-sidebar]');
            if (!el) return;
            const act = el.getAttribute('data-shell-act');
            if (act === 'toggle-theme') { window.toggleThemeBar && window.toggleThemeBar(); return; }
            if (act === 'toggle-pub-menu') {
                const dr = document.getElementById('pubMobileDrawer');
                if (dr) el.setAttribute('aria-expanded', String(dr.classList.toggle('open')));
                return;
            }
            if (act === 'logout') { window.bestSellShellLogout && window.bestSellShellLogout(); return; }
            const lang = el.getAttribute('data-shell-lang');
            if (lang) { window.BestSellI18n && window.BestSellI18n.setLang(lang); return; }
            const look = el.getAttribute('data-shell-look');
            if (look) { window.setPublicLook && window.setPublicLook(look); return; }
            const accent = el.getAttribute('data-shell-accent');
            if (accent) { window.setThemeAccent && window.setThemeAccent(accent, el); return; }
            const font = el.getAttribute('data-shell-font');
            if (font) { window.setThemeFont && window.setThemeFont(font, el); return; }
            const style = el.getAttribute('data-shell-style');
            if (style) { window.setThemeStyle && window.setThemeStyle(style, el); return; }
            const sb = el.getAttribute('data-shell-sidebar');
            if (sb) { window.toggleWsSidebar && window.toggleWsSidebar(sb === 'open'); }
        });
        document.addEventListener('change', (e) => {
            const el = e.target;
            if (!el) return;
            if (el.hasAttribute('data-shell-role-switch')) {
                window.handleRoleSwitch && window.handleRoleSwitch(el.value);
            } else if (el.hasAttribute('data-shell-store-switch')) {
                window.bestSellSwitchStore && window.bestSellSwitchStore(el.value);
            }
        });
    }
})();
