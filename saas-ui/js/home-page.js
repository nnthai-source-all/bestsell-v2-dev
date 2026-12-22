(function () {
    'use strict';

    // Five openable featured sample websites (no RFP, SLA/changelog, CRO in displayed text)
    const FEATURED_DEMOS = [
        {
            tagVi: '1. Thương mại điện tử',
            tagEn: '1. Online store',
            brand: 'Mộc Vị Farm & Pantry',
            img: 'assets/images/tpl_01_green_harvest.jpg',
            href: 'demos/ecommerce/index.html',
            descVi: 'Chọn dung tích, thêm sản phẩm vào giỏ và thử quy trình đặt hàng.',
            descEn: 'Pick sizes, add items to cart, and try the checkout flow.'
        },
        {
            tagVi: '2. Website doanh nghiệp',
            tagEn: '2. Business website',
            brand: 'Việt An Logistics',
            img: 'assets/images/tpl_06_vanguard_law.jpg',
            href: 'demos/corporate/index.html',
            descVi: 'Website giới thiệu 6 trang: hồ sơ năng lực, dịch vụ vận tải và gửi yêu cầu báo giá.',
            descEn: 'Six-page company site: capabilities, shipping services, and quote requests.'
        },
        {
            tagVi: '3. Trang bán một sản phẩm',
            tagEn: '3. Single-product page',
            brand: 'AuraSleep',
            img: 'assets/images/tpl_02_aurelia_spa.jpg',
            href: 'demos/landing-sales/index.html',
            descVi: 'Chọn combo sản phẩm, xem ưu đãi và đặt hàng nhanh ngay trên trang.',
            descEn: 'Choose product bundles, view offers, and place quick orders on one page.'
        },
        {
            tagVi: '4. Công nghệ thông tin',
            tagEn: '4. Software & IT',
            brand: 'NovaCloud',
            img: 'assets/images/tpl_03_techflow_saas.jpg',
            href: 'demos/it-tech/index.html',
            descVi: 'Xem tài liệu kỹ thuật, ghi chú phát hành và đặt lịch trao đổi trực tiếp.',
            descEn: 'Browse technical docs, release notes, and book a direct walkthrough.'
        },
        {
            tagVi: '5. Bất động sản — Chung cư',
            tagEn: '5. Real estate — Apartments',
            brand: 'The Solaris Residences',
            img: 'assets/images/re_en_emerald_marina_hero.jpg',
            href: 'demos/re-master/index.html?project=the-solaris-tower',
            descVi: 'Xem bảng giá theo cột, so sánh căn, tính trả góp ngân hàng và đặt lịch xem nhà mẫu.',
            descEn: 'Compare units, estimate bank installments, and book a show-unit visit.'
        }
    ];

    let ctaState = { mode: 'loading', adminHref: null };
    let overviewFetched = false;

    function getLang() {
        return (window.BestSellI18n && window.BestSellI18n.getLang()) || 'vi';
    }

    function t(key, fallback) {
        return (window.BestSellI18n && window.BestSellI18n.t(key, fallback)) || fallback;
    }

    function formatVnd(amount) {
        if (window.BestSellPlanData && typeof window.BestSellPlanData.formatPriceVnd === 'function') {
            return window.BestSellPlanData.formatPriceVnd(amount);
        }
        return Number(amount || 0).toLocaleString('vi-VN') + ' ₫';
    }

    function renderDynamicPrices() {
        const planData = window.BestSellPlanData;
        if (!planData || !Array.isArray(planData.plans)) return;
        const starter = planData.byId('starter');
        const pro = planData.byId('pro_agency');
        const ent = planData.byId('enterprise');
        const lang = getLang();

        const condEl = document.getElementById('homeHeroCondition');
        if (condEl && starter) {
            const starterStr = formatVnd(starter.price);
            condEl.textContent = lang === 'en'
                ? `Use for 3 months with a default URL. Each eligible store can activate once. To continue, view paid plans from ${starterStr} per year.`
                : `Dùng 3 tháng với đường dẫn mặc định. Mỗi cửa hàng đủ điều kiện kích hoạt một lần. Để dùng tiếp, xem các gói trả phí từ ${starterStr} một năm.`;
        }

        const priceLineEl = document.getElementById('homePricingLine');
        if (priceLineEl && starter && pro && ent) {
            const sPrice = formatVnd(starter.price);
            const pPrice = formatVnd(pro.price);
            const ePrice = formatVnd(ent.price);
            priceLineEl.textContent = lang === 'en'
                ? `${starter.name} ${sPrice} · ${pro.name} ${pPrice} · ${ent.name} ${ePrice}, 12 months each.`
                : `${starter.name} ${sPrice} · ${pro.name} ${pPrice} · ${ent.name} ${ePrice}, mỗi gói 12 tháng.`;
        }
    }

    function renderDemosGrid() {
        const grid = document.getElementById('homeDemosGrid');
        if (!grid) return;
        const lang = getLang();
        const openLabel = t('home_demo_open', 'Mở website mẫu');
        grid.innerHTML = FEATURED_DEMOS.map(d => {
            const tag = lang === 'en' ? d.tagEn : d.tagVi;
            const desc = lang === 'en' ? d.descEn : d.descVi;
            return `
                <article class="bs-sample-card">
                    <div class="bs-sample-media">
                        <img src="${d.img}" alt="${d.brand}" loading="lazy" width="600" height="380">
                    </div>
                    <div class="bs-sample-body">
                        <p class="bs-sample-tag">${tag}</p>
                        <h3 class="bs-sample-title">${d.brand}</h3>
                        <p class="bs-sample-desc">${desc}</p>
                        <a href="${d.href}" class="bs-sample-link">${openLabel} <span aria-hidden="true">↗</span></a>
                    </div>
                </article>
            `;
        }).join('');
    }

    function renderPrimaryCtas() {
        const targets = [
            document.getElementById('homeHeroPrimaryCta'),
            document.getElementById('homeBottomPrimaryCta')
        ].filter(Boolean);

        let label = t('hero_cta_check', 'Xem điều kiện');
        let href = 'pricing.html';

        if (ctaState.mode === 'anon') {
            label = t('hero_cta_primary', 'Tạo website 0 đồng');
            href = 'auth.html?tab=register';
        } else if (ctaState.mode === 'trial') {
            label = t('hero_cta_primary', 'Tạo website 0 đồng');
            href = 'billing.html#trialOffer';
        } else if (ctaState.mode === 'admin') {
            label = t('hero_cta_admin', 'Vào trang quản trị');
            href = ctaState.adminHref || 'account.html';
        }

        targets.forEach(el => {
            el.textContent = label;
            el.setAttribute('href', href);
        });
    }

    async function handlePublicAuthState(authState) {
        if (!authState || authState.status === 'error') {
            ctaState = { mode: 'fallback', adminHref: null };
            renderPrimaryCtas();
            return;
        }
        if (authState.status === 'unauthenticated') {
            ctaState = { mode: 'anon', adminHref: null };
            renderPrimaryCtas();
            return;
        }
        if (authState.status === 'authenticated') {
            if (overviewFetched) return;
            overviewFetched = true;
            try {
                const res = await fetch('/api/billing/overview', { credentials: 'same-origin', cache: 'no-store' });
                if (res.status === 401) {
                    ctaState = { mode: 'anon', adminHref: null };
                    renderPrimaryCtas();
                    return;
                }
                if (!res.ok) {
                    ctaState = { mode: 'fallback', adminHref: null };
                    renderPrimaryCtas();
                    return;
                }
                const data = await res.json();
                const eligible = data && data.trial ? data.trial.eligible : undefined;
                const canActivate = data && data.trial ? data.trial.canActivate : undefined;
                if (typeof eligible !== 'boolean' || typeof canActivate !== 'boolean') {
                    ctaState = { mode: 'fallback', adminHref: null };
                } else if (eligible === true && canActivate === true) {
                    ctaState = { mode: 'trial', adminHref: authState.adminHref || 'account.html' };
                } else {
                    ctaState = { mode: 'admin', adminHref: authState.adminHref || 'account.html' };
                }
                renderPrimaryCtas();
            } catch {
                ctaState = { mode: 'fallback', adminHref: null };
                renderPrimaryCtas();
            }
        }
    }

    window.addEventListener('bestsell:publicauth', (e) => {
        handlePublicAuthState(e.detail);
    });

    window.addEventListener('bestsell:langchange', () => {
        renderDynamicPrices();
        renderDemosGrid();
        renderPrimaryCtas();
    });

    window.renderPublicShell('home');
    renderDynamicPrices();
    renderDemosGrid();
    renderPrimaryCtas();

    if (window.BestSellPublicAuthState) {
        handlePublicAuthState(window.BestSellPublicAuthState);
    }
})();
