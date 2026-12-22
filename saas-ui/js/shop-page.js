(function () {
    'use strict';

    const MAIN_PUBLIC_ORIGIN = 'https://bestsell.vn';
    const urlParams = new URLSearchParams(window.location.search);
    const hostClean = String(location.hostname || '').trim().toLowerCase().replace(/\.+$/, '');
    const subMatch = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.(bestsell\.vn|localhost)$/i.exec(hostClean);
    const SYSTEM_SUBS = new Set(['www', 'www1', 'staging', 'admin', 'api', 'app', 'auth', 'mail', 'cdn', 'help', 'support', 'status', 'dev', 'test', 'beta', 'static', 'media', 'blog', 'demo', 'bestsell', 'portal', 'dashboard', 'localhost']);
    const isShopSubdomainHost = Boolean(subMatch && !SYSTEM_SUBS.has(subMatch[1].toLowerCase()));

    function showMissingShop() {
        document.title = 'Không tìm thấy cửa hàng | BestSell';
        const message = document.createElement('h1');
        message.textContent = 'Không tìm thấy cửa hàng';
        const home = document.createElement('a');
        home.href = isShopSubdomainHost ? (MAIN_PUBLIC_ORIGIN + '/saas-ui/') : '/saas-ui/';
        home.textContent = 'Về BestSell';
        document.body.replaceChildren(message, home);
    }

    const queryStoreId = (urlParams.get('shop') ?? urlParams.get('storeId') ?? '').trim().toLowerCase();
    let storeId = isShopSubdomainHost ? '' : queryStoreId;
    if (!isShopSubdomainHost && !/^[a-z0-9][a-z0-9-]{0,79}$/.test(storeId)) {
        showMissingShop();
        return;
    }
    let CART_KEY = storeId ? ('bestsell_cart_' + storeId) : '';
    let ORDERS_KEY = storeId ? ('bestsell_tenant_orders_' + storeId) : '';

    // State
    let state = {
        storeId,
        settings: null,
        payment: { codEnabled: true, vietqrEnabled: false, showBankInFooter: false, bankBin: '', bankName: '', bankAccountNo: '', bankAccountName: '' },
        categories: [],
        products: [],
        activeCategory: 'all',
        searchQuery: '',
        sortBy: 'default',
        priceFilter: 'all',
        cart: [],
        quickViewProduct: null,
        quickViewVariantIdx: 0,
        quickViewQty: 1
    };

    let lockedStoreId = isShopSubdomainHost ? '' : storeId;
    let hostMismatchLocked = false;

    function lockStaleHostContext() {
        hostMismatchLocked = true;
        if (typeof window.closeCheckoutModal === 'function') window.closeCheckoutModal();
        if (typeof window.closeQuoteModal === 'function') window.closeQuoteModal();
        const checkoutModal = document.getElementById('checkoutModal');
        if (checkoutModal) checkoutModal.classList.remove('open');
        const quoteModal = document.getElementById('quoteModal');
        if (quoteModal) quoteModal.classList.remove('open');
        const cartDrawer = document.getElementById('cartDrawer');
        if (cartDrawer) cartDrawer.classList.remove('open');
        const btnSubmitOrder = document.getElementById('btnConfirmFinalOrder');
        if (btnSubmitOrder) btnSubmitOrder.disabled = true;
        const btnSubmitQuote = document.getElementById('btnSubmitQuote');
        if (btnSubmitQuote) btnSubmitQuote.disabled = true;
        let banner = document.getElementById('staleHostBanner');
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'staleHostBanner';
            banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#991b1b;color:#fff;padding:12px 16px;text-align:center;font-weight:600;';
            banner.textContent = 'Cửa hàng tại địa chỉ này vừa thay đổi. Vui lòng tải lại trang trước khi đặt hàng hoặc gửi báo giá.';
            document.body.prepend(banner);
        }
    }

    function bindCanonicalStoreId(canonicalId) {
        const clean = String(canonicalId || '').trim().toLowerCase();
        if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(clean)) return false;
        if (lockedStoreId && lockedStoreId !== clean) {
            lockStaleHostContext();
            return false;
        }
        if (!lockedStoreId) lockedStoreId = clean;
        const changed = state.storeId !== clean;
        storeId = clean;
        state.storeId = clean;
        CART_KEY = 'bestsell_cart_' + clean;
        ORDERS_KEY = 'bestsell_tenant_orders_' + clean;
        if (changed || state.cart.length === 0) {
            try {
                const savedCart = localStorage.getItem(CART_KEY);
                const parsed = savedCart ? JSON.parse(savedCart) : [];
                if (Array.isArray(parsed)) state.cart = parsed.filter(item => item && typeof item === 'object');
            } catch (e) {
                console.warn('Error reading cart', e);
            }
        }
        return true;
    }

    // Load Cart from localStorage on main host where storeId is known upfront
    if (CART_KEY) {
        try {
            const savedCart = localStorage.getItem(CART_KEY);
            const parsed = savedCart ? JSON.parse(savedCart) : [];
            if (Array.isArray(parsed)) state.cart = parsed.filter(item => item && typeof item === 'object');
        } catch (e) {
            console.warn('Error reading cart', e);
        }
    }

    function saveCart() {
        if (!CART_KEY) return;
        try {
            localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
        } catch (e) {}
        updateCartBadge();
        renderCartDrawer();
    }

    function formatVnd(num) {
        return (Number(num) || 0).toLocaleString('vi-VN') + ' ₫';
    }

    function escapeHtml(str) {
        if (str == null) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // 1. Fetch Catalog from Server (Server-First)
    let catalogRequest = 0;
    async function loadCatalog() {
        const request = ++catalogRequest;
        try {
            const catalogUrl = isShopSubdomainHost
                ? '/api/public/catalog'
                : `/api/public/catalog?storeId=${encodeURIComponent(state.storeId)}`;
            const res = await fetch(catalogUrl, {
                cache: 'no-store', headers: { 'Accept': 'application/json' }
            });
            if (res.status === 404 && request === catalogRequest) { showMissingShop(); return; }
            if (res.ok) {
                const data = await res.json();
                if (request !== catalogRequest) return;
                if (data.storeId) {
                    if (!bindCanonicalStoreId(data.storeId)) {
                        if (!hostMismatchLocked) showMissingShop();
                        return;
                    }
                } else if (!state.storeId) {
                    showMissingShop();
                    return;
                }
                state.settings = data.settings || {};
                state.payment = data.payment || {
                    codEnabled: true,
                    vietqrEnabled: Boolean(state.settings.bank_bin && state.settings.bank_account_no && state.settings.bank_account_name),
                    showBankInFooter: Boolean(state.settings.bank_bin && state.settings.bank_account_no && state.settings.bank_account_name),
                    bankBin: state.settings.bank_bin || '',
                    bankName: state.settings.bank_name || '',
                    bankAccountNo: state.settings.bank_account_no || '',
                    bankAccountName: state.settings.bank_account_name || ''
                };
                state.categories = data.categories || [];
                state.products = data.products || [];
                refreshCart();
                renderStore();
                return;
            }
        } catch (e) {
            console.warn('[Storefront] Catalog unavailable', e);
        }
        if (request !== catalogRequest) return;
        state.products = [];
        state.categories = [];
        renderStore();
        const grid = document.getElementById('productsGrid');
        if (grid) grid.textContent = 'Chưa tải được danh mục. Vui lòng tải lại trang.';
    }

    // 2. Main Store Render
    function renderStore() {
        applySettings();
        renderCategoryChips();
        renderProducts();
        updateCartBadge();
    }

    function applySettings() {
        if (!state.settings) return;
        const s = state.settings;
        if (s.store_name) {
            document.title = s.store_name + (s.builder_hero?.subtitle ? ' – ' + s.builder_hero.subtitle.slice(0, 50) : ' – Cửa hàng trực tuyến');
            const el = document.getElementById('shopName');
            if (el) el.textContent = s.store_name;
            const fEl = document.getElementById('footerShopName');
            if (fEl) fEl.textContent = s.store_name;
        }

        const brandLink = document.getElementById('shopBrandLink');
        if (brandLink) {
            brandLink.href = isShopSubdomainHost ? '/saas-ui/shop.html' : ('/saas-ui/shop.html?shop=' + encodeURIComponent(state.storeId));
        }

        document.documentElement.classList.toggle('hongto-store', state.storeId === 'shophongto');
        if (state.storeId !== 'shophongto') {
            const heroTitle = document.querySelector('.hero-title');
            const heroSubtitle = document.querySelector('.hero-subtitle');
            if (heroTitle) heroTitle.textContent = s.store_name || 'Cửa hàng trực tuyến';
            if (heroSubtitle) heroSubtitle.textContent = 'Khám phá các sản phẩm của cửa hàng.';
            const reviews = document.querySelector('.reviews-section');
            if (reviews && !s.builder_testimonials?.reviews?.length) reviews.hidden = true;
            const banner = document.querySelector('.hero-banner-frame');
            if (banner && !s.builder_hero?.image && !s.banner) banner.hidden = true;

            const combosEl = document.getElementById('combosTet2026');
            if (combosEl) combosEl.style.display = 'none';
            const storySec = document.querySelector('.story-section');
            if (storySec) storySec.style.display = 'none';
            const colGrid = document.querySelector('.collections-grid');
            if (colGrid && colGrid.parentElement) colGrid.parentElement.style.display = 'none';
            const searchInput = document.getElementById('searchStoreInput');
            if (searchInput) searchInput.placeholder = 'Tìm sản phẩm…';
            const catDesc = document.getElementById('currentCategoryDesc');
            if (catDesc && s.store_name) catDesc.textContent = 'Sản phẩm tại ' + s.store_name;
            const subTitle = document.querySelector('.shop-name-block p');
            if (subTitle) subTitle.innerHTML = '<i class="fa-solid fa-circle-check"></i> ' + escapeHtml(s.builder_hero?.subtitle || (state.storeId === 'thao-rita' ? 'Thiết bị hàng hải chính hãng' : 'Cửa hàng trực tuyến'));
            const footerNote = document.querySelector('.footer-col p');
            if (footerNote && s.store_name) footerNote.textContent = state.storeId === 'thao-rita' ? s.store_name + ' – Cung cấp thiết bị hàng hải, giải pháp kết nối vệ tinh và giám sát hành trình.' : s.store_name;
            const footerBottom = document.querySelector('.footer-bottom div');
            if (footerBottom && s.store_name) footerBottom.textContent = '© 2026 ' + s.store_name + '. Nền tảng bán hàng trực tuyến cung cấp bởi BestSell.vn';

            // Đổi nút phụ Zalo thành Tư vấn kỹ thuật hàng hải
            const ctaZalo = document.getElementById('headerZaloBtn') || document.querySelector('.btn-cta-secondary');
            if (ctaZalo && !s.builder_hero?.cta2) {
                ctaZalo.textContent = state.storeId === 'thao-rita' ? 'Tư vấn kỹ thuật hàng hải' : 'Liên hệ cửa hàng';
            }
        }

        // 1. ĐỒNG BỘ ĐỘNG KHỐI CAM KẾT / ĐIỂM NỔI BẬT TỪ AI BUILDER
        if (s.builder_features && Array.isArray(s.builder_features.items) && s.builder_features.items.length > 0) {
            const trustGrid = document.querySelector('.trust-grid');
            if (trustGrid) {
                const fItems = s.builder_features.items;
                const cols = Math.min(Math.max(fItems.length, 1), 4);
                trustGrid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
                trustGrid.innerHTML = fItems.map(it => `
                    <div class="trust-card" style="background:#ffffff;box-shadow:var(--shadow-sm);">
                        <div class="trust-icon" style="font-size:1.15rem;"><i class="fa-solid ${escapeHtml(it.icon || 'fa-check')}"></i></div>
                        <div class="trust-text">
                            <h4 style="color:#0f172a;font-weight:700;">${escapeHtml(it.title || '')}</h4>
                            <p style="color:#64748b;">${escapeHtml(it.desc || it.description || '')}</p>
                        </div>
                    </div>
                `).join('');
            }
        }

        // 2. ĐỒNG BỘ ĐỘNG KHỐI ĐÁNH GIÁ KHÁCH HÀNG TỪ AI BUILDER
        if (s.builder_testimonials && Array.isArray(s.builder_testimonials.reviews) && s.builder_testimonials.reviews.length > 0) {
            const tReviews = s.builder_testimonials.reviews;
            const reviewsHead = document.querySelector('.reviews-section .section-headline');
            if (reviewsHead) {
                reviewsHead.innerHTML = `
                    <h2>${escapeHtml(s.builder_testimonials.heading || 'Cảm nhận từ khách hàng')}</h2>
                    <p>${escapeHtml(s.builder_testimonials.subtitle || 'Sự tin cậy và hài lòng của khách hàng')}</p>
                `;
            }
            const reviewsGrid = document.querySelector('.reviews-grid');
            if (reviewsGrid) {
                reviewsGrid.innerHTML = tReviews.map(r => `
                    <div class="review-card">
                        <div class="review-header">
                            <div class="review-avatar" style="background:#1e3a8a;color:#fff;">${escapeHtml((r.author || r.name || 'KH').slice(0, 2).toUpperCase())}</div>
                            <div class="review-user">
                                <h4>${escapeHtml(r.author || r.name || '')}</h4>
                                <p>${escapeHtml(r.role || '')}</p>
                            </div>
                        </div>
                        <div class="card-stars" style="margin-bottom:8px;"><i class="fa-solid fa-star"></i><i class="fa-solid fa-star"></i><i class="fa-solid fa-star"></i><i class="fa-solid fa-star"></i><i class="fa-solid fa-star"></i></div>
                        <p class="review-text">"${escapeHtml(r.text || r.quote || '')}"</p>
                    </div>
                `).join('');
            }
        }

        // Đồng bộ trực tiếp tiêu đề, mô tả, nút bấm từ AI Builder ra Mặt tiền Storefront
        if (s.builder_hero) {
            const h = s.builder_hero;
            if (h.heading) {
                const hEl = document.getElementById('heroTitle') || document.querySelector('.hero-title');
                if (hEl) hEl.textContent = h.heading;
            }
            if (h.subtitle) {
                const subEl = document.getElementById('heroSubtitle') || document.querySelector('.hero-subtitle');
                if (subEl) subEl.textContent = h.subtitle;
            }
            if (h.badge) {
                const bEl = document.getElementById('heroBadgeText') || document.querySelector('.hero-badge-tag');
                if (bEl) bEl.removeAttribute('data-hongto-only');
                if (bEl) bEl.innerHTML = '<i class="fa-solid fa-sparkles"></i> ' + escapeHtml(h.badge);
            }
            if (h.cta) {
                const cta1 = document.getElementById('heroCtaPrimary') || document.querySelector('.btn-cta-primary');
                if (cta1) {
                    const textSpan = cta1.querySelector('span');
                    if (textSpan) textSpan.textContent = h.cta;
                    else cta1.innerHTML = '<i class="fa-solid fa-gift"></i> ' + escapeHtml(h.cta);
                }
            }
            if (h.cta2) {
                const cta2 = document.getElementById('heroCtaSecondary') || document.querySelector('.btn-cta-secondary');
                if (cta2) {
                    const textSpan = cta2.querySelector('span');
                    if (textSpan) textSpan.textContent = h.cta2;
                    else cta2.innerHTML = '<i class="fa-solid fa-comment-medical"></i> ' + escapeHtml(h.cta2);
                }
            }
            if (h.image) {
                const heroImg = document.querySelector('.hero-banner-frame img');
                if (heroImg) heroImg.src = h.image;
            }
            if (h.bg && h.bg !== '#ffffff' && h.bg !== '#fff1f2') {
                const heroSec = document.querySelector('.shop-hero');
                if (heroSec) {
                    heroSec.style.background = h.bg;
                    const isDark = h.bg.toLowerCase().startsWith('#7') || h.bg.toLowerCase().startsWith('#8') || h.bg.toLowerCase().startsWith('#6') || h.bg.toLowerCase().startsWith('#5') || h.bg.toLowerCase().startsWith('#4') || h.bg.toLowerCase().startsWith('#3') || h.bg.toLowerCase().startsWith('#2') || h.bg.toLowerCase().startsWith('#1') || h.bg.toLowerCase().startsWith('#0');
                    if (isDark) {
                        const hEl = document.getElementById('heroTitle') || document.querySelector('.hero-title');
                        if (hEl) hEl.style.color = '#ffffff';
                        const subEl = document.getElementById('heroSubtitle') || document.querySelector('.hero-subtitle');
                        if (subEl) subEl.style.color = '#fecdd3';
                    }
                }
            }
        }

        if (s.builder_header) {
            const hdr = s.builder_header;
            if (hdr.bg && hdr.bg !== '#ffffff') {
                const hdrEl = document.querySelector('header.shop-header');
                if (hdrEl) {
                    hdrEl.style.backgroundColor = hdr.bg;
                    if (hdr.bg.toLowerCase().startsWith('#7') || hdr.bg.toLowerCase().startsWith('#8') || hdr.bg.toLowerCase().startsWith('#5') || hdr.bg.toLowerCase().startsWith('#4')) {
                        hdrEl.style.color = '#ffffff';
                        const nEl = document.getElementById('shopName');
                        if (nEl) nEl.style.color = '#ffffff';
                    }
                }
            }
        }
        document.querySelectorAll('[data-shop-contact]').forEach(link => {
            const phone = link.dataset.shopContact === 'phone';
            const value = String((phone ? s.hotline : s.zalo) || '').replace(/[\s().-]/g, '');
            const valid = /^\+?[0-9]{8,15}$/.test(value);
            link.hidden = !valid;
            if (valid) link.href = phone ? 'tel:' + value : 'https://zalo.me/' + value;
            else link.removeAttribute('href');
        });
        document.getElementById('topHotlineLink').parentElement.hidden = !s.hotline;
        for (const [id, value] of Object.entries({
            headerPhoneText: s.hotline, topHotlineLink: s.hotline,
            footerPhone: s.hotline, footerAddress: s.address, footerEmail: s.email
        })) document.getElementById(id).textContent = value || '';
        const bankDetails = document.getElementById('shopBankDetails');
        const pay = state.payment || {};
        const showFooterBank = Boolean(pay.vietqrEnabled && pay.showBankInFooter && pay.bankAccountNo && pay.bankAccountName);
        if (bankDetails) {
            bankDetails.style.display = showFooterBank ? '' : 'none';
            bankDetails.querySelectorAll('[data-bank-field]').forEach(el => {
                const field = el.dataset.bankField;
                const val = field === 'bank_name' ? pay.bankName
                    : field === 'bank_account_no' ? pay.bankAccountNo
                    : field === 'bank_account_name' ? pay.bankAccountName
                    : s[field];
                el.textContent = showFooterBank ? (val || '') : '';
            });
        }
        const qrGuideItem = document.getElementById('footerVietqrGuideItem');
        const qrGuideBtn = document.getElementById('footerVietqrGuideBtn');
        const codPolicyItem = document.getElementById('footerPolicyCodItem');
        if (codPolicyItem) codPolicyItem.hidden = !pay.codEnabled;
        if (qrGuideItem) qrGuideItem.hidden = !(pay.vietqrEnabled && pay.bankBin && pay.bankAccountNo && pay.bankAccountName);
        if (qrGuideBtn && !qrGuideBtn.dataset.bound) {
            qrGuideBtn.dataset.bound = '1';
            qrGuideBtn.addEventListener('click', () => {
                const p = state.payment || {};
                alert(`Hướng dẫn thanh toán VietQR:\n1. Chọn sản phẩm và bấm Đặt hàng.\n2. Chọn "Chuyển khoản VietQR" và xác nhận đơn.\n3. Quét mã QR bằng ứng dụng ngân hàng để chuyển khoản đúng số tiền và mã đơn tới ${p.bankName || 'ngân hàng của cửa hàng'} (${p.bankAccountNo || ''} - ${p.bankAccountName || ''}).`);
            });
        }

        // Check Login Session (on shop subdomains, login/admin always points to fixed main domain)
        const token = isShopSubdomainHost ? null : (localStorage.getItem('bestsell_token') || localStorage.getItem('token') || localStorage.getItem('bestsell_session'));
        const loginBtn = document.getElementById('headerLoginBtn');
        const loginText = document.getElementById('headerLoginText');
        const topLoginLink = document.getElementById('topLoginLink');
        if (isShopSubdomainHost) {
            if (loginBtn) loginBtn.href = MAIN_PUBLIC_ORIGIN + '/saas-ui/auth.html';
            if (topLoginLink) topLoginLink.href = MAIN_PUBLIC_ORIGIN + '/saas-ui/auth.html';
        } else if (token) {
            if (loginBtn) {
                loginBtn.href = '/saas-ui/commerce.html';
                loginBtn.style.background = '#eff6ff';
                loginBtn.style.borderColor = '#bfdbfe';
                loginBtn.style.color = '#1d4ed8';
            }
            if (loginText) loginText.textContent = 'Quản trị Shop';
            if (topLoginLink) {
                topLoginLink.href = '/saas-ui/commerce.html';
                topLoginLink.innerHTML = '<i class="fa-solid fa-gear"></i> Trang Quản trị';
            }
        }
    }

    function matchesCategory(p, target) {
        if (!target || target === 'all') return true;
        const norm = String(target).trim().toLowerCase();
        const pCatId = String(p.category_id || '').trim().toLowerCase();
        const pCatName = String(p.category_name || p.category || '').trim().toLowerCase();
        const pCatSlug = String(p.category_slug || '').trim().toLowerCase();

        // 1. Khớp trực tiếp với các thuộc tính của sản phẩm
        if (pCatId && pCatId === norm) return true;
        if (pCatName && pCatName === norm) return true;
        if (pCatSlug && pCatSlug === norm) return true;

        // 2. Tra cứu alias từ state.categories
        const matched = (state.categories || []).find(c => 
            (c.id && c.id.toLowerCase() === norm) ||
            (c.name && c.name.toLowerCase() === norm) ||
            (c.slug && c.slug.toLowerCase() === norm)
        );
        if (matched) {
            const mId = (matched.id || '').toLowerCase();
            const mName = (matched.name || '').toLowerCase();
            const mSlug = (matched.slug || '').toLowerCase();
            if (pCatId && pCatId === mId) return true;
            if (pCatName && pCatName === mName) return true;
            if (pCatSlug && mSlug && pCatSlug === mSlug) return true;
        }
        return false;
    }

    function renderCategoryChips() {
        const navContainer = document.getElementById('categoryNavChips');
        if (!navContainer) return;

        let chipsHtml = `
            <button type="button" class="cat-chip-btn ${state.activeCategory === 'all' ? 'active' : ''}" data-cat-id="all">
                <i class="fa-solid fa-border-all"></i> Tất cả sản phẩm (${state.products.length})
            </button>
        `;

        state.categories.forEach(c => {
            const isAct = state.activeCategory !== 'all' && (
                state.activeCategory === c.id || 
                state.activeCategory === c.name || 
                matchesCategory({ category_id: c.id, category_name: c.name, category_slug: c.slug }, state.activeCategory)
            );
            const icon = c.icon || 'fa-solid fa-folder';
            const count = state.products.filter(p => matchesCategory(p, c.id)).length;
            chipsHtml += `
                <button type="button" class="cat-chip-btn ${isAct ? 'active' : ''}" data-cat-id="${escapeHtml(c.id)}" data-cat-name="${escapeHtml(c.name)}">
                    <i class="${escapeHtml(icon)}"></i> ${escapeHtml(c.name)} (${count})
                </button>
            `;
        });

        navContainer.innerHTML = chipsHtml;
    }

    function renderProducts() {
        const grid = document.getElementById('productsGrid');
        if (!grid) return;

        // Filter by Category
        let list = state.products.slice();
        if (state.activeCategory !== 'all') {
            list = list.filter(p => matchesCategory(p, state.activeCategory));
        }

        // Filter by Search Query
        if (state.searchQuery) {
            const fold = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/đ/g, 'd');
            const words = fold(state.searchQuery.trim()).split(/\s+/);
            list = list.filter(p => {
                const common = [p.name, p.desc, p.brand, p.category_name, p.category].join(' ');
                return variantsFor(p).some(v => {
                    const text = fold([common, v.sku, v.label, v.color, v.option].join(' '));
                    return words.every(word => text.includes(word));
                }) || fold(p.sku).includes(fold(state.searchQuery.trim()));
            });
        }

        // Filter by Price range
        if (state.priceFilter === 'under-1m') {
            list = list.filter(p => getProductPrice(p) < 1000000);
        } else if (state.priceFilter === '1m-2m') {
            list = list.filter(p => {
                const pr = getProductPrice(p);
                return pr >= 1000000 && pr <= 2000000;
            });
        } else if (state.priceFilter === 'above-2m') {
            list = list.filter(p => getProductPrice(p) > 2000000);
        }

        // Sort
        if (state.sortBy === 'price-asc') {
            list.sort((a, b) => getProductPrice(a) - getProductPrice(b));
        } else if (state.sortBy === 'price-desc') {
            list.sort((a, b) => getProductPrice(b) - getProductPrice(a));
        } else if (state.sortBy === 'name') {
            list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        }

        // Update counts & headings
        const countNum = document.getElementById('prodCountNumber');
        if (countNum) countNum.textContent = list.length;

        const headingEl = document.getElementById('currentCategoryHeading');
        const descEl = document.getElementById('currentCategoryDesc');
        if (state.activeCategory === 'all') {
            if (headingEl) headingEl.textContent = state.searchQuery ? `Kết quả tìm kiếm cho "${state.searchQuery}"` : 'Tất cả sản phẩm';
            if (descEl) descEl.textContent = state.searchQuery ? `Tìm thấy ${list.length} sản phẩm phù hợp` : 'Xem tất cả sản phẩm của cửa hàng.';
        } else {
            const curCat = state.categories.find(c => 
                c.id === state.activeCategory || 
                c.name === state.activeCategory ||
                (c.slug && c.slug === state.activeCategory) ||
                matchesCategory({ category_id: c.id, category_name: c.name }, state.activeCategory)
            );
            if (headingEl) headingEl.textContent = curCat ? curCat.name : state.activeCategory;
            if (descEl) descEl.textContent = curCat && curCat.desc ? curCat.desc : 'Danh sách sản phẩm thuộc nhóm này';
        }

        if (list.length === 0) {
            if (state.products.length === 0 && !state.searchQuery && state.activeCategory === 'all' && state.priceFilter === 'all') {
                grid.innerHTML = `
                    <div style="grid-column: 1/-1; text-align:center; padding:60px 20px; color:var(--muted); background:#fff; border-radius:12px; border:1px dashed var(--border-light);">
                        <i class="fa-solid fa-store" style="font-size:2.5rem; color:#cbd5e1; margin-bottom:12px; display:block;"></i>
                        <h3 style="font-size:1.1rem; color:var(--ink); margin-bottom:6px;">Cửa hàng hiện chưa có sản phẩm đang hiển thị</h3>
                        <p style="font-size:0.85rem; margin:0;">Vui lòng quay lại sau hoặc liên hệ trực tiếp cửa hàng để được tư vấn.</p>
                    </div>
                `;
                return;
            }
            grid.innerHTML = `
                <div style="grid-column: 1/-1; text-align:center; padding:60px 20px; color:var(--muted); background:#fff; border-radius:12px; border:1px dashed var(--border-light);">
                    <i class="fa-solid fa-magnifying-glass" style="font-size:2.5rem; color:#cbd5e1; margin-bottom:12px; display:block;"></i>
                    <h3 style="font-size:1.1rem; color:var(--ink); margin-bottom:6px;">Không tìm thấy sản phẩm phù hợp</h3>
                    <p style="font-size:0.85rem; margin-bottom:16px;">Vui lòng thử tìm với từ khóa khác hoặc xóa bộ lọc.</p>
                    <button type="button" class="btn-card-addcart" style="display:inline-flex;padding:8px 16px;" data-act="reset-filters">
                        <i class="fa-solid fa-rotate-left"></i> Đặt lại bộ lọc
                    </button>
                </div>
            `;
            return;
        }

        grid.innerHTML = list.map((p) => {
            const photos = productPhotos(p);
            const img = photos[0] || neutralPhoto;
            const isQuote = p.selling_mode === 'quote';
            const allVariants = variantsFor(p);
            const positivePrices = [...new Set(allVariants.filter(v => v.price > 0).map(v => v.price))];
            const choices = allVariants.filter(available);
            const price = getProductPrice(p);
            const comparePrice = Number(p.compare_price) || 0;
            const hasRepresentativePrice = !isQuote && (positivePrices.length === 1 || choices.length === 1);
            const representativePrice = choices.length === 1 ? Number(choices[0].price) : price;
            const showCardDiscount = hasRepresentativePrice && representativePrice > 0 && comparePrice > representativePrice;
            const cardDiscountPct = showCardDiscount ? Math.round((1 - representativePrice / comparePrice) * 100) : 0;
            let badgeHtml = '';
            if (p.badge) {
                badgeHtml += `<span class="card-badge">${escapeHtml(p.badge)}</span>`;
            }
            if (p.b2b_quote_enabled && !isQuote) {
                badgeHtml += `<span class="card-badge" style="background:#fef3c7;color:#92400e;border:1px solid #fde68a;left:auto;right:10px;"><i class="fa-solid fa-building"></i> B2B / VAT</span>`;
            }
            const prodIdx = state.products.indexOf(p);

            const priceRowHtml = isQuote ? `
                <div class="card-price-row" style="align-items:center;">
                    <span class="card-price" style="color:#0284c7;font-size:1.05rem;"><i class="fa-solid fa-file-invoice" style="font-size:0.9rem;"></i> ${escapeHtml(p.price_display_text || 'Liên hệ báo giá')}</span>
                </div>
            ` : `
                <div class="card-price-row">
                    <span class="card-price">${positivePrices.length > 1 && choices.length !== 1 ? 'Từ ' : ''}${representativePrice ? formatVnd(representativePrice) : (price ? formatVnd(price) : 'Liên hệ')}</span>
                    ${showCardDiscount ? `<span class="card-compare-price">${formatVnd(comparePrice)}</span>${cardDiscountPct > 0 ? `<span class="card-discount-pill">-${cardDiscountPct}%</span>` : ''}` : ''}
                </div>
            `;

            const actionsHtml = isQuote ? `
                <div class="card-actions is-single" style="grid-template-columns: 1fr;">
                    <button type="button" class="btn-card-quote" data-act="open-quote-modal" data-idx="${prodIdx}">
                        <i class="fa-solid fa-file-invoice"></i> Yêu cầu báo giá
                    </button>
                </div>
            ` : `
                <div class="card-actions">
                    <button type="button" class="btn-card-addcart" data-act="add-to-cart" ${choices.length ? '' : 'disabled'} data-idx="${prodIdx}">
                        <i class="fa-solid fa-cart-plus"></i> Thêm giỏ
                    </button>
                    <button type="button" class="btn-card-buynow" data-act="buy-now" ${choices.length ? '' : 'disabled'} data-idx="${prodIdx}">
                        <i class="fa-solid fa-bolt"></i> Mua ngay
                    </button>
                </div>
                ${p.b2b_quote_enabled ? `
                    <button type="button" class="btn-b2b-link" style="width:100%;margin-top:8px;background:#f8fafc;border:1px dashed #cbd5e1;color:#1e293b;border-radius:6px;padding:6px 10px;font-size:0.75rem;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:6px;" data-act="open-quote-modal" data-idx="${prodIdx}">
                        <i class="fa-solid fa-building" style="color:var(--primary);"></i> Báo giá doanh nghiệp / mua sỉ
                    </button>
                ` : ''}
            `;

            return `
                <div class="product-card" data-prod-id="${escapeHtml(p.id)}">
                    <div class="card-thumb-wrap" data-act="quick-view" data-idx="${prodIdx}" style="cursor:pointer;">
                        <img src="${escapeHtml(img)}" alt="${escapeHtml(p.name)}" data-product-photo>
                        ${badgeHtml}
                        ${photos.length > 1 ? `<span class="card-photo-count">${photos.length} ảnh</span>` : ''}
                        <button type="button" class="card-quickview-btn" data-act="quick-view" data-idx="${prodIdx}">
                            <i class="fa-solid fa-eye"></i> Xem nhanh
                        </button>
                    </div>
                    <div class="card-body">
                        <span class="card-brand">${escapeHtml(p.brand || state.settings?.store_name || '')}</span>
                        <h3 class="card-title" data-act="quick-view" data-idx="${prodIdx}" style="cursor:pointer;">${escapeHtml(p.name)}</h3>
                        <div class="card-rating">
                            <span class="card-stars"><i class="fa-solid fa-star"></i><i class="fa-solid fa-star"></i><i class="fa-solid fa-star"></i><i class="fa-solid fa-star"></i><i class="fa-solid fa-star"></i></span>
                            <span class="card-reviews-count">(5.0 • 48 đánh giá)</span>
                        </div>
                        <p class="card-desc">${escapeHtml(p.desc || 'Sản phẩm chính hãng chất lượng cao.')}</p>
                        ${p.variants?.some(v => v.color) ? `<div class="card-colors" role="img" data-colors-index="${prodIdx}"></div>` : ''}
                        ${priceRowHtml}
                        ${actionsHtml}
                    </div>
                </div>
            `;
        }).join('');
        grid.querySelectorAll('[data-colors-index]').forEach(row => {
            const colors = colorGroups(variantsFor(state.products[Number(row.dataset.colorsIndex)])).filter(v => v.color);
            for (const v of colors.slice(0, 5)) row.append(colorDot(v));
            if (colors.length > 5) row.append(`+${colors.length - 5}`);
            row.setAttribute('aria-label', colors.map(v => v.color).join(', '));
        });
    }

    const neutralPhoto = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 220"><rect width="300" height="220" fill="#f4f3ef"/><text x="150" y="112" text-anchor="middle" font-family="sans-serif" font-size="16" fill="#585751">Chưa có ảnh</text></svg>');

    document.addEventListener('error', event => {
        const img = event.target;
        if (img.tagName === 'IMG' && img.hasAttribute('data-product-photo') && img.src !== neutralPhoto) img.src = neutralPhoto;
    }, true);

    function variantsFor(product) {
        const variants = product.variants?.length ? product.variants : [product];
        return variants.map(v => ({
            label: [v.color, v.option].filter(Boolean).join(' / ') || v.label || 'Tiêu chuẩn',
            color: String(v.color || '').trim(),
            option: String(v.option || '').trim(),
            color_hex: /^#[0-9a-f]{6}$/i.test(v.color_hex) ? v.color_hex : '',
            image: v.image && productPhotos(product).includes(v.image) ? v.image : '',
            sku: String(v.sku || (variants.length === 1 ? product.sku || '' : '')).trim(),
            price: Number(v.price ?? (variants.length === 1 ? product.price : 0)),
            stock: Math.max(0, Math.floor(Number(v.stock ?? (variants.length === 1 ? product.stock : 0)) || 0))
        }));
    }

    function available(v) {
        return !!v.sku && Number.isFinite(v.price) && v.price > 0 && v.stock > 0;
    }

    function getProductPrice(p) {
        const priced = variantsFor(p).filter(v => v.price > 0);
        return priced.length ? Math.min(...priced.map(v => v.price)) : 0;
    }

    function refreshCart() {
        for (const item of state.cart) {
            const p = state.products.find(product => product.id === item.productId);
            const matches = p ? variantsFor(p).filter(v => item.sku ? v.sku === item.sku : v.label === item.variantLabel) : [];
            const v = matches.length === 1 ? matches[0] : null;
            if (!p) {
                item.stock = 0;
                item.unavailableReason = 'unavailable';
            } else if (p.selling_mode === 'quote') {
                item.stock = 0;
                item.unavailableReason = 'quote';
                if (v) Object.assign(item, { image: v.image || productPhotos(p)[0] || neutralPhoto, variantLabel: v.label, sku: v.sku });
            } else if (!v) {
                item.stock = 0;
                item.unavailableReason = 'unavailable';
            } else {
                Object.assign(item, {
                    image: v.image || productPhotos(p)[0] || neutralPhoto,
                    variantLabel: v.label,
                    sku: v.sku,
                    price: v.price > 0 ? v.price : 0,
                    stock: v.stock
                });
                if (!v.sku || !(v.price > 0)) {
                    item.stock = 0;
                    item.unavailableReason = 'unavailable';
                } else if (v.stock <= 0) {
                    item.stock = 0;
                    item.unavailableReason = 'out_of_stock';
                } else {
                    item.unavailableReason = '';
                }
            }
        }
        saveCart();
    }

    // 3. Collection filtering
    window.filterByCollection = function (colName) {
        state.activeCategory = colName;
        state.searchQuery = '';
        const searchInput = document.getElementById('searchStoreInput');
        if (searchInput) searchInput.value = '';

        renderCategoryChips();
        renderProducts();

        const anchor = document.getElementById('catalogAnchor');
        if (anchor) anchor.scrollIntoView({ behavior: 'smooth' });
    };

    window.resetFilters = function () {
        state.activeCategory = 'all';
        state.searchQuery = '';
        state.sortBy = 'default';
        state.priceFilter = 'all';
        const searchInput = document.getElementById('searchStoreInput');
        if (searchInput) searchInput.value = '';
        const sortSelect = document.getElementById('sortSelect');
        if (sortSelect) sortSelect.value = 'default';
        const priceFilterSelect = document.getElementById('priceFilterSelect');
        if (priceFilterSelect) priceFilterSelect.value = 'all';

        renderCategoryChips();
        renderProducts();
    };

    // 4. QuickView Modal Logic
    function productPhotos(product) {
        const sources = Array.isArray(product.images) ? product.images : [product.image];
        return Array.from(new Set(sources.filter(src => typeof src === 'string' && src.trim())));
    }

    function showPhoto(product, index) {
        const photos = productPhotos(product);
        const main = document.getElementById('qvImage');
        main.src = photos[index] || neutralPhoto;
        main.alt = photos.length ? `${product.name}, ảnh ${index + 1} trên ${photos.length}` : 'Chưa có ảnh sản phẩm';
        Array.from(document.getElementById('qvPhotos').children).forEach((button, i) =>
            button.setAttribute('aria-pressed', String(i === index)));
    }

    function renderProductPhotos(product) {
        const strip = document.getElementById('qvPhotos');
        const photos = productPhotos(product);
        strip.replaceChildren();
        strip.hidden = photos.length < 2;

        if (!strip.hidden) photos.forEach((src, index) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.setAttribute('aria-label', `Xem ảnh ${index + 1} trên ${photos.length}`);
            const thumb = document.createElement('img');
            thumb.alt = '';
            thumb.src = src;
            thumb.setAttribute('data-product-photo', '');
            button.append(thumb);
            button.addEventListener('click', () => showPhoto(product, index));
            strip.append(button);
        });
        showPhoto(product, 0);
    }

    window.openQuickView = function (prodIdx) {
        const p = state.products[prodIdx];
        if (!p) return;

        state.quickViewProduct = p;
        state.quickViewVariantIdx = Math.max(0, variantsFor(p).findIndex(available));
        state.quickViewQty = 1;

        renderProductPhotos(p);

        const brandEl = document.getElementById('qvBrand');
        if (brandEl) brandEl.textContent = p.brand || state.settings?.store_name || '';

        const nameEl = document.getElementById('qvName');
        if (nameEl) nameEl.textContent = p.name;

        const descEl = document.getElementById('qvDesc');
        if (descEl) descEl.textContent = p.desc || '';

        const qtyInput = document.getElementById('qvQtyInput');
        if (qtyInput) qtyInput.value = 1;

        const isQuote = p.selling_mode === 'quote';
        const qvVariantsWrap = document.getElementById('qvVariantsWrap');
        const qvQtyRow = document.getElementById('qvQtyRow');
        const qvCtaGroup = document.getElementById('qvCtaGroup');
        const qvBtnQuoteOnly = document.getElementById('qvBtnQuoteOnly');
        const qvBtnOpenB2bQuote = document.getElementById('qvBtnOpenB2bQuote');
        const qvB2bBanner = document.getElementById('qvB2bBanner');
        const qvB2bNoteText = document.getElementById('qvB2bNoteText');
        const qvAttrsWrap = document.getElementById('qvAttrsWrap');
        const qvAttrsTableBody = document.getElementById('qvAttrsTableBody');

        // B2B policy banner
        if (qvB2bBanner) {
            if (p.b2b_quote_enabled) {
                qvB2bBanner.style.display = 'block';
                if (qvB2bNoteText) qvB2bNoteText.textContent = p.b2b_quote_note || 'Hỗ trợ chiết khấu số lượng lớn và xuất hóa đơn VAT đầy đủ.';
            } else {
                qvB2bBanner.style.display = 'none';
            }
        }

        // Technical specs & attributes
        if (qvAttrsWrap && qvAttrsTableBody) {
            const validAttrs = (p.attributes || []).filter(a => a && (a.key || a.name) && a.value != null && a.value !== '');
            if (validAttrs.length > 0) {
                qvAttrsWrap.style.display = 'block';
                qvAttrsTableBody.innerHTML = validAttrs.map(a => `
                    <tr style="border-bottom:1px solid var(--border-light);">
                        <td style="padding:6px 10px;font-weight:600;color:var(--muted);width:40%;background:#f1f5f9;">${escapeHtml(a.key || a.name)}</td>
                        <td style="padding:6px 10px;color:var(--ink);">${escapeHtml(a.value)}</td>
                    </tr>
                `).join('');
            } else {
                qvAttrsWrap.style.display = 'none';
            }
        }

        if (isQuote) {
            if (qvVariantsWrap) qvVariantsWrap.style.display = 'none';
            if (qvQtyRow) qvQtyRow.style.display = 'none';
            if (qvCtaGroup) qvCtaGroup.style.display = 'none';
            if (qvBtnOpenB2bQuote) qvBtnOpenB2bQuote.style.display = 'none';
            if (qvBtnQuoteOnly) {
                qvBtnQuoteOnly.style.display = 'block';
                qvBtnQuoteOnly.onclick = () => {
                    closeQuickView();
                    openQuoteModal(p);
                };
            }
            const priceEl = document.getElementById('qvPrice');
            if (priceEl) {
                priceEl.innerHTML = `<span style="color:#0284c7;font-size:1.35rem;"><i class="fa-solid fa-file-invoice" style="font-size:1.1rem;margin-right:4px;"></i> ${escapeHtml(p.price_display_text || 'Liên hệ báo giá')}</span>`;
            }
        } else {
            if (qvVariantsWrap) qvVariantsWrap.style.display = 'block';
            if (qvQtyRow) qvQtyRow.style.display = 'flex';
            if (qvCtaGroup) qvCtaGroup.style.display = 'flex';
            if (qvBtnQuoteOnly) qvBtnQuoteOnly.style.display = 'none';
            if (qvBtnOpenB2bQuote) {
                qvBtnOpenB2bQuote.style.display = p.b2b_quote_enabled ? 'block' : 'none';
                qvBtnOpenB2bQuote.onclick = () => {
                    closeQuickView();
                    openQuoteModal(p);
                };
            }
            renderQuickViewVariants(p);
            updateQuickViewPrice(true);
        }

        const modal = document.getElementById('quickViewModal');
        if (modal) modal.classList.add('open');
    };

    function groupKey(text) { return text.trim().toLocaleLowerCase('vi'); }

    function colorGroups(variants) {
        return variants.filter((v, i) => variants.findIndex(other => groupKey(other.color) === groupKey(v.color)) === i);
    }

    function colorDot(v) {
        const dot = document.createElement('span');
        dot.className = 'color-dot';
        dot.setAttribute('aria-hidden', 'true');
        dot.title = v.color;
        if (v.color_hex) dot.style.backgroundColor = v.color_hex;
        else dot.textContent = Array.from(v.color)[0] || '';
        return dot;
    }

    function variantChip(group, label, index, selected, color) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'qv-variant-chip' + (selected ? ' active' : '');
        button.dataset.act = 'select-qv-variant';
        button.dataset.idx = String(index);
        button.disabled = index < 0;
        button.setAttribute('aria-pressed', String(selected));
        if (color?.color) button.append(colorDot(color));
        button.append(label);
        group.append(button);
    }

    function renderQuickViewVariants(p) {
        const options = document.getElementById('qvVariantChips');
        const colors = document.getElementById('qvColors');
        const variants = variantsFor(p);
        const current = variants[state.quickViewVariantIdx];
        const hasColor = variants.some(v => v.color);
        colors.parentElement.hidden = !hasColor;
        options.parentElement.hidden = false;
        colors.replaceChildren();
        options.replaceChildren();
        if (!hasColor) {
            variants.forEach((v, i) => variantChip(options, `${v.label} • ${formatVnd(v.price)}${v.stock ? '' : ' • Hết hàng'}`, i, i === state.quickViewVariantIdx));
            return;
        }
        const colorKey = groupKey(current.color);
        for (const color of colorGroups(variants)) {
            const group = variants.filter(v => groupKey(v.color) === groupKey(color.color));
            const match = group.find(v => available(v) && groupKey(v.option) === groupKey(current.option))
                || group.find(available) || group[0];
            const label = (color.color || 'Khác') + (group.some(available) ? '' : ' • Hết hàng');
            variantChip(colors, label, variants.indexOf(match), colorKey === groupKey(color.color), color);
        }
        if (!current.color) {
            variants.forEach((v,i) => { if (!v.color) variantChip(options, v.label + (v.stock ? '' : ' • Hết hàng'), i, i === state.quickViewVariantIdx); });
            return;
        }
        const seen = new Set();
        for (const v of variants.filter(v => v.color)) {
            const key = groupKey(v.option);
            if (seen.has(key)) continue;
            seen.add(key);
            const i = variants.findIndex(candidate => groupKey(candidate.color) === colorKey && groupKey(candidate.option) === key);
            const label = (v.option || 'Tiêu chuẩn') + (i < 0 ? ' • Không có' : variants[i].stock ? '' : ' • Hết hàng');
            variantChip(options, label, i, i === state.quickViewVariantIdx);
        }
        options.parentElement.hidden = seen.size === 1 && seen.has('');
    }

    window.selectQuickViewVariant = function (idx) {
        const p = state.quickViewProduct;
        if (!variantsFor(p)[idx]) return;
        const group = document.activeElement?.parentElement;
        state.quickViewVariantIdx = idx;
        state.quickViewQty = 1;
        renderQuickViewVariants(p);
        updateQuickViewPrice(true);
        if (group?.id === 'qvColors' || group?.id === 'qvVariantChips') group.querySelector('[aria-pressed="true"]')?.focus();
    };

    function updateQuickViewPrice(syncPhoto = false) {
        const p = state.quickViewProduct;
        const v = variantsFor(p)[state.quickViewVariantIdx];
        if (syncPhoto && v.image) showPhoto(p, productPhotos(p).indexOf(v.image));
        const priceEl = document.getElementById('qvPrice');
        const comparePrice = Number(p?.compare_price) || 0;
        if (priceEl) {
            if (v.price > 0 && comparePrice > v.price) {
                const pct = Math.round((1 - v.price / comparePrice) * 100);
                priceEl.innerHTML = `<span class="qv-price-wrap"><span>${formatVnd(v.price)}</span><span class="qv-compare-price">${formatVnd(comparePrice)}</span>${pct > 0 ? `<span class="card-discount-pill">-${pct}%</span>` : ''}</span>`;
            } else {
                priceEl.textContent = v.price > 0 ? formatVnd(v.price) : 'Liên hệ';
            }
        }
        document.getElementById('qvStock').textContent = `SKU: ${v.sku || 'Chưa có'} · Tồn kho: ${v.stock}`;
        document.getElementById('qvQtyInput').value = state.quickViewQty;
        document.getElementById('qvQtyMinus').disabled = state.quickViewQty <= 1;
        document.getElementById('qvQtyPlus').disabled = state.quickViewQty >= v.stock;
        document.getElementById('qvBtnBuyNow').disabled = !available(v);
        document.getElementById('qvBtnAddCart').disabled = !available(v);
    }

    function closeQuickView() {
        const modal = document.getElementById('quickViewModal');
        if (modal) modal.classList.remove('open');
    }

    // 5. Cart Management & Drawer
    function selectedLine(prodIdx, variantIdx, qty) {
        const p = state.products[prodIdx];
        if (!p || p.selling_mode === 'quote') return;
        const choices = variantsFor(p);
        if (choices.length > 1 && variantIdx == null) {
            window.openQuickView(prodIdx);
            return;
        }
        const v = choices[variantIdx ?? 0];
        if (!v || !available(v) || !Number.isInteger(qty) || qty < 1 || qty > v.stock) {
            alert('Phân loại này chưa sẵn sàng hoặc số lượng vượt tồn kho.');
            return;
        }
        return {productId:p.id, name:p.name, image:v.image || productPhotos(p)[0] || neutralPhoto, brand:p.brand,
            variantLabel:v.label, price:v.price, sku:v.sku, stock:v.stock, quantity:qty};
    }

    window.addToCart = function (prodIdx, variantIdx, qty = 1) {
        const line = selectedLine(prodIdx, variantIdx, qty);
        if (!line) return;
        const existing = state.cart.find(i => i.productId === line.productId && i.sku === line.sku);
        if (existing) {
            if (existing.quantity + qty > line.stock) return alert('Số lượng trong giỏ vượt tồn kho.');
            existing.quantity += qty;
        } else state.cart.push(line);
        saveCart();
        openCartDrawer();
    };

    window.buyNow = function (prodIdx, variantIdx, qty = 1) {
        const line = selectedLine(prodIdx, variantIdx, qty);
        if (line) openCheckoutModal([line]);
    };

    function updateCartBadge() {
        const totalQty = state.cart.reduce((acc, item) => acc + (Number(item.quantity) || 1), 0);
        const badge1 = document.getElementById('cartBadgeCount');
        if (badge1) badge1.textContent = totalQty;
        const badge2 = document.getElementById('drawerCartCount');
        if (badge2) badge2.textContent = totalQty;
    }

    function openCartDrawer() {
        refreshCart();
        const drawer = document.getElementById('cartDrawer');
        const backdrop = document.getElementById('cartDrawerBackdrop');
        if (drawer) drawer.classList.add('open');
        if (backdrop) backdrop.classList.add('open');
    }

    function closeCartDrawer() {
        const drawer = document.getElementById('cartDrawer');
        const backdrop = document.getElementById('cartDrawerBackdrop');
        if (drawer) drawer.classList.remove('open');
        if (backdrop) backdrop.classList.remove('open');
    }

    function renderCartDrawer() {
        const body = document.getElementById('cartDrawerBody');
        const footer = document.getElementById('cartDrawerFooter');
        if (!body) return;

        if (state.cart.length === 0) {
            body.innerHTML = `
                <div class="cart-empty-state">
                    <i class="fa-solid fa-basket-shopping"></i>
                    <h4 style="color:var(--ink);margin-bottom:6px;">Giỏ hàng còn trống</h4>
                    <p style="font-size:0.82rem;">Chọn sản phẩm bạn muốn mua để thêm vào giỏ.</p>
                </div>
            `;
            if (footer) footer.style.display = 'none';
            return;
        }

        if (footer) footer.style.display = 'block';

        let subtotal = 0;
        let hasBlockedItems = false;
        body.innerHTML = state.cart.map((item, idx) => {
            const reason = item.unavailableReason || '';
            const isUnavailable = Boolean(reason);
            const isOverStock = !isUnavailable && Number(item.quantity) > Number(item.stock);
            if (isUnavailable || isOverStock) hasBlockedItems = true;
            const itemTotal = isUnavailable ? 0 : (item.price * item.quantity);
            subtotal += itemTotal;
            const noticeHtml = reason === 'unavailable'
                ? '<div style="margin:6px 0;padding:5px 8px;border-radius:6px;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;font-size:0.74rem;"><i class="fa-solid fa-eye-slash"></i> Sản phẩm hiện đã tạm ẩn hoặc ngừng bán. Vui lòng xóa khỏi giỏ hàng.</div>'
                : (reason === 'quote'
                    ? '<div style="margin:6px 0;padding:5px 8px;border-radius:6px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;font-size:0.74rem;"><i class="fa-solid fa-file-invoice"></i> Sản phẩm đã chuyển sang chế độ liên hệ báo giá. Vui lòng xóa khỏi giỏ hàng.</div>'
                    : (reason === 'out_of_stock'
                        ? '<div style="margin:6px 0;padding:5px 8px;border-radius:6px;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;font-size:0.74rem;"><i class="fa-solid fa-triangle-exclamation"></i> Phân loại này hiện đã hết hàng. Vui lòng xóa khỏi giỏ hàng.</div>'
                        : (isOverStock
                            ? `<div style="margin:6px 0;padding:5px 8px;border-radius:6px;background:#fffbeb;border:1px solid #fde68a;color:#b45309;font-size:0.74rem;"><i class="fa-solid fa-triangle-exclamation"></i> Số lượng (${item.quantity}) vượt tồn kho hiện tại (${item.stock}). Vui lòng giảm số lượng.</div>`
                            : '')));
            return `
                <div class="cart-item" style="${isUnavailable ? 'opacity:0.88;background:#f8fafc;border-radius:8px;padding:8px;' : ''}">
                    <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" class="cart-item-thumb" data-product-photo>
                    <div class="cart-item-info">
                        <div class="cart-item-title">${escapeHtml(item.name)}</div>
                        <div style="font-size:0.75rem;color:var(--muted);margin-bottom:4px;">${escapeHtml(item.variantLabel)} · SKU: ${escapeHtml(item.sku || 'Chưa xác định')} · Tồn: ${Number(item.stock) || 0}</div>
                        <div class="cart-item-price">${isUnavailable ? `<span style="color:var(--muted);text-decoration:line-through;">${formatVnd(item.price)}</span>` : formatVnd(item.price)}</div>
                        ${noticeHtml}
                        <div class="cart-item-bottom">
                            ${isUnavailable ? '<span></span>' : `
                            <div class="qty-control" style="transform:scale(0.85);transform-origin:left center;">
                                <button type="button" class="qty-btn" data-act="change-qty" data-idx="${idx}" data-delta="-1">-</button>
                                <input type="number" class="qty-input" value="${item.quantity}" readonly>
                                <button type="button" class="qty-btn" data-act="change-qty" data-idx="${idx}" data-delta="1">+</button>
                            </div>`}
                            <button type="button" class="cart-item-remove" data-act="remove-item" data-idx="${idx}">
                                <i class="fa-solid fa-trash-can"></i> Xóa
                            </button>
                        </div>
                    </div>
                </div>
            `;
        }).join('') + (hasBlockedItems ? '<div id="cartBlockedHint" style="margin-top:8px;padding:8px 10px;border-radius:8px;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;font-size:0.76rem;"><i class="fa-solid fa-circle-info"></i> Tổng tạm tính chưa bao gồm các sản phẩm không khả dụng. Vui lòng cập nhật hoặc xóa trước khi thanh toán.</div>' : '');

        const totalEl = document.getElementById('drawerCartTotal');
        if (totalEl) totalEl.textContent = formatVnd(subtotal);
    }

    window.changeCartQty = function (idx, delta) {
        if (!state.cart[idx]) return;
        if (delta > 0 && state.cart[idx].quantity + delta > state.cart[idx].stock) return alert('Số lượng vượt tồn kho.');
        state.cart[idx].quantity += delta;
        if (state.cart[idx].quantity <= 0) {
            state.cart.splice(idx, 1);
        }
        saveCart();
    };

    window.removeCartItem = function (idx) {
        state.cart.splice(idx, 1);
        saveCart();
    };

    // 6. Checkout Modal Logic
    let currentCheckoutItems = [];

    function openCheckoutModal(itemsToCheckout) {
        const usingCart = !itemsToCheckout || itemsToCheckout === state.cart;
        if (usingCart) refreshCart();
        currentCheckoutItems = !usingCart && itemsToCheckout.length > 0 ? itemsToCheckout : state.cart;
        if (currentCheckoutItems.length === 0) {
            alert('Giỏ hàng trống! Vui lòng chọn sản phẩm trước khi thanh toán.');
            return;
        }

        if (currentCheckoutItems.some(i => Boolean(i.unavailableReason))) {
            const hasOutOfStockOnly = currentCheckoutItems.every(i => !i.unavailableReason || i.unavailableReason === 'out_of_stock');
            alert(hasOutOfStockOnly
                ? 'Giỏ hàng có phân loại đã hết hàng. Vui lòng xóa sản phẩm hết hàng hoặc đợi nhập kho trước khi thanh toán.'
                : 'Giỏ hàng có sản phẩm đã tạm ẩn, ngừng bán hoặc chuyển sang chế độ báo giá. Vui lòng xóa khỏi giỏ hàng trước khi thanh toán.');
            return;
        }
        if (currentCheckoutItems.some(i => !i.sku || !(Number(i.price) > 0) || !Number.isInteger(i.quantity) || i.quantity <= 0 || i.quantity > i.stock)) {
            alert('Một phân loại đã hết hàng, thiếu SKU hoặc vượt tồn kho. Vui lòng cập nhật giỏ hàng.');
            return;
        }
        const summaryText = currentCheckoutItems.map(i => `${i.quantity}x ${i.name} (${i.variantLabel}, SKU ${i.sku})`).join(', ');
        const total = currentCheckoutItems.reduce((acc, i) => acc + (i.price * i.quantity), 0);

        const summaryEl = document.getElementById('coOrderSummary');
        if (summaryEl) summaryEl.textContent = summaryText;

        const totalEl = document.getElementById('coOrderTotal');
        if (totalEl) totalEl.textContent = formatVnd(total);

        const vBox = document.getElementById('coVietqrBox');
        if (vBox) vBox.style.display = 'none';
        syncCheckoutPaymentOptions();

        closeCartDrawer();
        const modal = document.getElementById('checkoutModal');
        if (modal) modal.classList.add('open');
    }

    function syncCheckoutPaymentOptions(noticeMessage) {
        const pay = state.payment || { codEnabled: true, vietqrEnabled: false };
        const canVietqr = Boolean(pay.vietqrEnabled && pay.bankBin && pay.bankAccountNo && pay.bankAccountName);
        const canCod = Boolean(pay.codEnabled);

        const optQr = document.getElementById('coPayOptionVietqr');
        const optCod = document.getElementById('coPayOptionCod');
        const radioQr = document.querySelector('input[name="coPayment"][value="vietqr"]');
        const radioCod = document.querySelector('input[name="coPayment"][value="cod"]');
        const noticeEl = document.getElementById('coPaymentNotice');
        const confirmBtn = document.getElementById('btnConfirmFinalOrder');

        if (optQr) optQr.style.display = canVietqr ? 'flex' : 'none';
        if (optCod) optCod.style.display = canCod ? 'flex' : 'none';
        if (radioQr) radioQr.disabled = !canVietqr;
        if (radioCod) radioCod.disabled = !canCod;

        const currentChecked = document.querySelector('input[name="coPayment"]:checked');
        const currentValid = currentChecked && !currentChecked.disabled;
        if (!currentValid) {
            if (canVietqr && radioQr) radioQr.checked = true;
            else if (canCod && radioCod) radioCod.checked = true;
            else {
                if (radioQr) radioQr.checked = false;
                if (radioCod) radioCod.checked = false;
            }
        }

        if (confirmBtn) confirmBtn.disabled = hostMismatchLocked || !(canVietqr || canCod);
        if (noticeEl) {
            if (noticeMessage) {
                noticeEl.textContent = noticeMessage;
                noticeEl.style.display = 'block';
            } else if (!canVietqr && !canCod) {
                noticeEl.textContent = 'Cửa hàng tạm thời chưa bật phương thức thanh toán nào. Vui lòng liên hệ cửa hàng.';
                noticeEl.style.display = 'block';
            } else {
                noticeEl.textContent = '';
                noticeEl.style.display = 'none';
            }
        }
    }

    function closeCheckoutModal() {
        const modal = document.getElementById('checkoutModal');
        if (modal) modal.classList.remove('open');
    }

    async function confirmFinalOrder() {
        const nameEl = document.getElementById('coName');
        const phoneEl = document.getElementById('coPhone');
        const addrEl = document.getElementById('coAddress');
        const noteEl = document.getElementById('coNote');

        const name = nameEl ? nameEl.value.trim() : '';
        const phone = phoneEl ? phoneEl.value.trim() : '';
        const addr = addrEl ? addrEl.value.trim() : '';
        const note = noteEl ? noteEl.value.trim() : '';

        if (!name || !phone || !addr) {
            alert('Vui lòng điền đầy đủ Họ và tên, Số điện thoại và Địa chỉ nhận hàng.');
            return;
        }

        let total;
        const payMethodEl = document.querySelector('input[name="coPayment"]:checked');
        const payMethod = payMethodEl && !payMethodEl.disabled ? payMethodEl.value : '';
        if (!payMethod) {
            alert('Cửa hàng chưa có phương thức thanh toán khả dụng.');
            return;
        }
        const payCfg = state.payment || {};
        if (payMethod === 'vietqr' && !(payCfg.vietqrEnabled && payCfg.bankBin && payCfg.bankAccountNo && payCfg.bankAccountName)) {
            syncCheckoutPaymentOptions('Cửa hàng chưa bật chuyển khoản VietQR. Vui lòng chọn phương thức khả dụng khác.');
            return;
        }
        if (payMethod === 'cod' && !payCfg.codEnabled) {
            syncCheckoutPaymentOptions('Cửa hàng không hỗ trợ thanh toán COD. Vui lòng chọn chuyển khoản VietQR.');
            return;
        }


        if (hostMismatchLocked) {
            alert('Cửa hàng tại địa chỉ này vừa thay đổi. Vui lòng tải lại trang.');
            return;
        }
        // Prepare order for Server API (POST /api/public/stores/:storeId/orders)
        const postPayload = {
            items: currentCheckoutItems.map(i => ({
                sku: i.sku,
                qty: i.quantity || 1
            })),
            fulfillmentMethod: 'delivery',
            deliveryAddress: addr.length >= 6 ? addr : (addr + ', TP. Hồ Chí Minh'),
            customerName: name,
            customerPhone: phone,
            customerNote: note,
            paymentMethod: payMethod === 'vietqr' ? 'VIETQR' : 'COD',
            expectedStoreId: state.storeId
        };

        let serverOrderCode = null;
        let serverInstructions = null;
        let serverError = null;
        try {
            const res = await fetch(`/api/public/stores/${encodeURIComponent(state.storeId)}/orders`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-BestSell-Expected-Store': state.storeId },
                body: JSON.stringify(postPayload)
            });
            const resData = await res.json().catch(() => ({}));
            if (res.ok && resData?.order?.orderCode) {
                serverOrderCode = resData.order.orderCode;
                total = Number(resData.order.totalVnd);
                serverInstructions = resData.order.paymentInstructions || null;
            } else {
                serverError = { status: res.status, code: resData?.code || '', message: resData?.error || resData?.message || '' };
            }
        } catch (e) {
            console.warn('[Order API Error]', e);
        }

        if (serverError?.code === 'PAYMENT_METHOD_UNAVAILABLE') {
            await loadCatalog();
            syncCheckoutPaymentOptions(serverError.message || 'Cửa hàng vừa thay đổi phương thức nhận tiền. Vui lòng kiểm tra và đặt lại.');
            alert(serverError.message || 'Phương thức thanh toán vừa thay đổi. Vui lòng chọn phương thức khả dụng trên màn hình.');
            return;
        }

        if (!serverOrderCode || !Number.isSafeInteger(total) || total <= 0) {
            alert(serverError?.message || 'Chưa nhận được xác nhận đơn hàng hợp lệ từ máy chủ. Vui lòng kiểm tra lại trước khi thanh toán.');
            return;
        }
        const finalOrderCode = serverOrderCode;

        const orderData = {
            id: finalOrderCode,
            customerName: name,
            customerPhone: phone,
            customerAddress: addr,
            note,
            items: currentCheckoutItems,
            productName: currentCheckoutItems.map(i => i.name).join(', '),
            totalAmount: total,
            paymentMethod: payMethod === 'vietqr' ? 'VietQR Tự Động' : 'Tiền mặt khi nhận hàng (COD)',
            status: 'Chờ xử lý',
            createdAt: new Date().toISOString()
        };

        // Save order to localStorage
        try {
            let savedOrders = [];
            const cached = localStorage.getItem(ORDERS_KEY);
            if (cached) savedOrders = JSON.parse(cached);
            savedOrders.push(orderData);
            localStorage.setItem(ORDERS_KEY, JSON.stringify(savedOrders));
        } catch (e) {}

        if (payMethod === 'vietqr') {
            const snap = serverInstructions && serverInstructions.method === 'VIETQR' ? serverInstructions : {
                bankBin: payCfg.bankBin,
                bankName: payCfg.bankName,
                bankAccountNo: payCfg.bankAccountNo,
                bankAccountName: payCfg.bankAccountName
            };
            const qrBox = document.getElementById('coVietqrBox');
            const qrImg = document.getElementById('coVietqrImage');
            const qrUrl = `https://img.vietqr.io/image/${encodeURIComponent(snap.bankBin)}-${encodeURIComponent(snap.bankAccountNo)}-compact.png?amount=${total}&addInfo=${encodeURIComponent(finalOrderCode + ' ' + name)}&accountName=${encodeURIComponent(snap.bankAccountName)}`;
            if (qrImg) qrImg.src = qrUrl;

            const accNameEl = document.getElementById('coBankAccName');
            if (accNameEl) accNameEl.textContent = snap.bankAccountName;
            const bankNameEl = document.getElementById('coBankName');
            if (bankNameEl) bankNameEl.textContent = snap.bankName;
            const accNoEl = document.getElementById('coBankAccNo');
            if (accNoEl) accNoEl.textContent = snap.bankAccountNo;

            if (qrBox) qrBox.style.display = 'block';

            alert(`✅ Đặt hàng thành công! Mã đơn: ${finalOrderCode}. Quý khách vui lòng quét mã VietQR bên dưới để thanh toán chuyển khoản ${formatVnd(total)}.`);
        } else {
            alert(`✅ Đặt hàng thành công! Mã đơn: ${finalOrderCode}. ${state.settings?.store_name || 'Cửa hàng'} sẽ liên hệ quý khách qua số ${phone} để xác nhận và giao hàng tận nơi. Quý khách thanh toán tiền mặt khi nhận hàng.`);
            closeCheckoutModal();
        }

        // Clear cart if all items were checked out
        if (currentCheckoutItems === state.cart) {
            state.cart = [];
            saveCart();
        }
    }

    // Quote Modal Logic
    window.openQuoteModal = function (p) {
        if (!p) return;
        const modal = document.getElementById('quoteModal');
        if (!modal) return;

        const prodNameEl = document.getElementById('quoteModalProdName');
        const prodIdInput = document.getElementById('quoteProdId');
        const prodNameInput = document.getElementById('quoteProdName');
        const prodSkuInput = document.getElementById('quoteProdSku');
        const statusMsg = document.getElementById('quoteStatusMsg');

        if (prodNameEl) prodNameEl.textContent = p.name;
        if (prodIdInput) prodIdInput.value = p.id;
        if (prodNameInput) prodNameInput.value = p.name;
        if (prodSkuInput) prodSkuInput.value = p.sku || '';
        if (statusMsg) statusMsg.style.display = 'none';

        modal.classList.add('open');
    };

    window.closeQuoteModal = function () {
        const modal = document.getElementById('quoteModal');
        if (modal) modal.classList.remove('open');
    };

    async function handleQuoteSubmit(e) {
        e.preventDefault();
        const custName = document.getElementById('quoteCustName')?.value.trim();
        const custPhone = document.getElementById('quoteCustPhone')?.value.trim();
        const orgName = document.getElementById('quoteOrgName')?.value.trim();
        const custEmail = document.getElementById('quoteCustEmail')?.value.trim();
        const quantity = Number(document.getElementById('quoteQuantity')?.value) || 1;
        const needVat = document.getElementById('quoteNeedVat')?.checked ? 1 : 0;
        const notes = document.getElementById('quoteNotes')?.value.trim();
        const productId = document.getElementById('quoteProdId')?.value;
        const productName = document.getElementById('quoteProdName')?.value;
        const sku = document.getElementById('quoteProdSku')?.value;
        const statusMsg = document.getElementById('quoteStatusMsg');
        const btnSubmit = document.getElementById('btnSubmitQuote');

        if (hostMismatchLocked) {
            alert('Cửa hàng tại địa chỉ này vừa thay đổi. Vui lòng tải lại trang.');
            return;
        }
        if (!custName || !custPhone) {
            alert('Vui lòng điền họ tên và số điện thoại liên hệ.');
            return;
        }

        if (btnSubmit) {
            btnSubmit.disabled = true;
            btnSubmit.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang gửi...';
        }

        try {
            const quoteUrl = isShopSubdomainHost
                ? '/api/public/b2b-quotes'
                : ('/api/public/b2b-quotes?storeId=' + encodeURIComponent(state.storeId));
            const quotePayload = {
                expectedStoreId: state.storeId,
                productId,
                productName,
                sku,
                customerName: custName,
                customerPhone: custPhone,
                organizationName: orgName,
                customerEmail: custEmail,
                quantity,
                needVat,
                notes
            };
            if (!isShopSubdomainHost) quotePayload.storeId = state.storeId;
            const res = await fetch(quoteUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-BestSell-Expected-Store': state.storeId },
                body: JSON.stringify(quotePayload)
            });
            const data = await res.json();
            if (res.ok && data.ok) {
                if (statusMsg) {
                    statusMsg.style.display = 'block';
                    statusMsg.style.background = '#ecfdf5';
                    statusMsg.style.color = '#047857';
                    statusMsg.style.border = '1px solid #a7f3d0';
                    statusMsg.innerHTML = '<i class="fa-solid fa-circle-check"></i> ' + (data.message || 'Yêu cầu báo giá của bạn đã được gửi thành công!');
                }
                setTimeout(() => {
                    closeQuoteModal();
                    if (statusMsg) statusMsg.style.display = 'none';
                    if (btnSubmit) {
                        btnSubmit.disabled = hostMismatchLocked;
                        btnSubmit.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Gửi yêu cầu ngay';
                    }
                    const form = document.getElementById('quoteForm');
                    if (form) form.reset();
                }, 2200);
                return;
            } else {
                throw new Error(data.message || 'Gửi yêu cầu thất bại');
            }
        } catch (err) {
            if (statusMsg) {
                statusMsg.style.display = 'block';
                statusMsg.style.background = '#fef2f2';
                statusMsg.style.color = '#b91c1c';
                statusMsg.style.border = '1px solid #fecaca';
                statusMsg.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> ' + err.message;
            }
            if (btnSubmit) {
                btnSubmit.disabled = hostMismatchLocked;
                btnSubmit.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Thử lại';
            }
        }
    }

    // 7. Event Listeners Setup
    function setupEvents() {
        // Event delegation for Product Grid (Add to Cart, Buy Now, Quick View)
        const productsGridEl = document.getElementById('productsGrid');
        if (productsGridEl) {
            productsGridEl.addEventListener('click', (e) => {
                const addBtn = e.target.closest('[data-act="add-to-cart"]');
                if (addBtn) {
                    const idx = parseInt(addBtn.getAttribute('data-idx'), 10);
                    if (!isNaN(idx)) window.addToCart(idx);
                    return;
                }
                const buyBtn = e.target.closest('[data-act="buy-now"]');
                if (buyBtn) {
                    const idx = parseInt(buyBtn.getAttribute('data-idx'), 10);
                    if (!isNaN(idx)) window.buyNow(idx);
                    return;
                }
                const quoteBtn = e.target.closest('[data-act="open-quote-modal"]');
                if (quoteBtn) {
                    const idx = parseInt(quoteBtn.getAttribute('data-idx'), 10);
                    if (!isNaN(idx) && state.products[idx]) {
                        window.openQuoteModal(state.products[idx]);
                    }
                    return;
                }
                const qvEl = e.target.closest('[data-act="quick-view"]');
                if (qvEl) {
                    const idx = parseInt(qvEl.getAttribute('data-idx'), 10);
                    if (!isNaN(idx)) window.openQuickView(idx);
                    return;
                }
                const resetBtn = e.target.closest('[data-act="reset-filters"]');
                if (resetBtn) {
                    window.resetFilters();
                    return;
                }
            });
        }

        // Event delegation for QuickView variant chips
        const qvVariantChipsEl = document.getElementById('qvVariantsWrap');
        if (qvVariantChipsEl) {
            qvVariantChipsEl.addEventListener('click', (e) => {
                const chip = e.target.closest('[data-act="select-qv-variant"]');
                if (chip) {
                    const idx = parseInt(chip.getAttribute('data-idx'), 10);
                    if (!isNaN(idx)) window.selectQuickViewVariant(idx);
                }
            });
        }

        // Event delegation for Cart Drawer (Qty dec/inc, Remove)
        const cartItemsListEl = document.getElementById('cartDrawerBody');
        if (cartItemsListEl) {
            cartItemsListEl.addEventListener('click', (e) => {
                const qtyBtn = e.target.closest('[data-act="change-qty"], [data-act="cart-qty-dec"], [data-act="cart-qty-inc"]');
                if (qtyBtn) {
                    const idx = parseInt(qtyBtn.getAttribute('data-idx'), 10);
                    const delta = parseInt(qtyBtn.getAttribute('data-delta'), 10) || (qtyBtn.getAttribute('data-act') === 'cart-qty-inc' ? 1 : -1);
                    if (!isNaN(idx)) window.changeCartQty(idx, delta);
                    return;
                }
                const remBtn = e.target.closest('[data-act="remove-item"], [data-act="cart-remove"]');
                if (remBtn) {
                    const idx = parseInt(remBtn.getAttribute('data-idx'), 10);
                    if (!isNaN(idx)) window.removeCartItem(idx);
                    return;
                }
            });
        }

        // Global collection click delegation
        document.addEventListener('click', (e) => {
            const colEl = e.target.closest('[data-act="filter-collection"]');
            if (colEl) {
                const col = colEl.getAttribute('data-collection');
                if (col) window.filterByCollection(col);
            }
        });
        const shopHeader = document.querySelector('.shop-header');
        if (shopHeader && window.ResizeObserver) {
            new ResizeObserver(() => document.documentElement.style.setProperty(
                '--shop-header-height', shopHeader.offsetHeight + 'px'
            )).observe(shopHeader);
        }
        // Search Input
        const searchInput = document.getElementById('searchStoreInput');
        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                state.searchQuery = e.target.value.trim();
                renderProducts();
            });
            searchInput.form.addEventListener('submit', event => {
                event.preventDefault();
                state.searchQuery = searchInput.value.trim();
                state.activeCategory = 'all';
                renderCategoryChips();
                renderProducts();
                searchInput.blur();
                const anchor = document.getElementById('catalogAnchor');
                anchor.focus({preventScroll: true});
                anchor.style.scrollMarginTop = document.querySelector('.shop-header').offsetHeight + 'px';
                anchor.scrollIntoView({behavior: 'smooth', block: 'start'});
            });
        }

        // Sort Dropdown
        const sortSelect = document.getElementById('sortSelect');
        if (sortSelect) {
            sortSelect.addEventListener('change', (e) => {
                state.sortBy = e.target.value;
                renderProducts();
            });
        }

        // Price Filter Dropdown
        const priceFilterSelect = document.getElementById('priceFilterSelect');
        if (priceFilterSelect) {
            priceFilterSelect.addEventListener('change', (e) => {
                state.priceFilter = e.target.value;
                renderProducts();
            });
        }

        // Category Chips Delegation
        const navContainer = document.getElementById('categoryNavChips');
        if (navContainer) {
            navContainer.addEventListener('click', (e) => {
                const btn = e.target.closest('.cat-chip-btn');
                if (!btn) return;
                const catId = btn.getAttribute('data-cat-id');
                state.activeCategory = (!catId || catId === 'all') ? 'all' : catId;
                renderCategoryChips();
                renderProducts();
            });
        }

        // Cart Drawer Open / Close
        const openCartBtn = document.getElementById('openCartDrawerBtn');
        if (openCartBtn) openCartBtn.addEventListener('click', openCartDrawer);

        const closeCartBtn = document.getElementById('closeCartDrawerBtn');
        if (closeCartBtn) closeCartBtn.addEventListener('click', closeCartDrawer);

        const cartBackdrop = document.getElementById('cartDrawerBackdrop');
        if (cartBackdrop) cartBackdrop.addEventListener('click', closeCartDrawer);

        const drawerCheckoutBtn = document.getElementById('drawerCheckoutBtn');
        if (drawerCheckoutBtn) {
            drawerCheckoutBtn.addEventListener('click', () => openCheckoutModal(state.cart));
        }

        // QuickView Modal buttons
        const closeQvBtn = document.getElementById('closeQvBtn');
        if (closeQvBtn) closeQvBtn.addEventListener('click', closeQuickView);

        const qvModal = document.getElementById('quickViewModal');
        if (qvModal) {
            qvModal.addEventListener('click', (e) => {
                if (e.target === qvModal) closeQuickView();
            });
        }

        const qvQtyMinus = document.getElementById('qvQtyMinus');
        if (qvQtyMinus) {
            qvQtyMinus.addEventListener('click', () => {
                if (state.quickViewQty > 1) {
                    state.quickViewQty--;
                    const input = document.getElementById('qvQtyInput');
                    if (input) updateQuickViewPrice();
                }
            });
        }

        const qvQtyPlus = document.getElementById('qvQtyPlus');
        if (qvQtyPlus) {
            qvQtyPlus.addEventListener('click', () => {
                state.quickViewQty++;
                const input = document.getElementById('qvQtyInput');
                if (input) updateQuickViewPrice();
            });
        }

        const qvBtnAddCart = document.getElementById('qvBtnAddCart');
        if (qvBtnAddCart) {
            qvBtnAddCart.addEventListener('click', () => {
                if (!state.quickViewProduct) return;
                const idx = state.products.indexOf(state.quickViewProduct);
                if (idx >= 0) {
                    window.addToCart(idx, state.quickViewVariantIdx, state.quickViewQty);
                    closeQuickView();
                }
            });
        }

        const qvBtnBuyNow = document.getElementById('qvBtnBuyNow');
        if (qvBtnBuyNow) {
            qvBtnBuyNow.addEventListener('click', () => {
                if (!state.quickViewProduct) return;
                const idx = state.products.indexOf(state.quickViewProduct);
                if (idx >= 0) {
                    closeQuickView();
                    window.buyNow(idx, state.quickViewVariantIdx, state.quickViewQty);
                }
            });
        }

        // Checkout Modal Close & Confirm
        const closeCheckoutBtn = document.getElementById('closeCheckoutModalBtn');
        if (closeCheckoutBtn) closeCheckoutBtn.addEventListener('click', closeCheckoutModal);

        const confirmFinalBtn = document.getElementById('btnConfirmFinalOrder');
        if (confirmFinalBtn) confirmFinalBtn.addEventListener('click', confirmFinalOrder);

        // Quote Modal listeners
        const closeQuoteModalBtn = document.getElementById('closeQuoteModalBtn');
        if (closeQuoteModalBtn) closeQuoteModalBtn.addEventListener('click', window.closeQuoteModal);

        const btnCancelQuote = document.getElementById('btnCancelQuote');
        if (btnCancelQuote) btnCancelQuote.addEventListener('click', window.closeQuoteModal);

        const quoteModal = document.getElementById('quoteModal');
        if (quoteModal) {
            quoteModal.addEventListener('click', (e) => {
                if (e.target === quoteModal) window.closeQuoteModal();
            });
        }

        const quoteForm = document.getElementById('quoteForm');
        if (quoteForm) {
            quoteForm.addEventListener('submit', handleQuoteSubmit);
        }
    }

    // Init
    setupEvents();
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) loadCatalog();
    });
    window.addEventListener('storage', event => {
        if (event.key === 'bestsell_tenant_products_' + state.storeId) loadCatalog();
    });
    window.addEventListener('pageshow', event => {
        if (event.persisted) loadCatalog();
    });
    loadCatalog();
})();
