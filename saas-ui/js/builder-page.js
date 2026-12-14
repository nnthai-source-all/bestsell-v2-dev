(async function () {
    'use strict';
        window.renderWorkspaceShell({ active: 'builder', mode: 'tenant', title: 'AI Website Builder & Visual Studio' });

        let user;
        let siteStatus;
        let authFailureKind = null;
        try {
            const session = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
            if (session.status === 401 || session.status === 403) {
                authFailureKind = 'unauth';
                throw new Error('UNAUTH');
            }
            if (!session.ok) {
                authFailureKind = 'network';
                throw new Error('SESSION_HTTP_' + session.status);
            }
            user = (await session.json()).user;
            if (!user?.storeId) {
                authFailureKind = 'no_store';
                throw new Error('NO_STORE');
            }
            const response = await fetch('/api/account/site-status', { credentials: 'same-origin', cache: 'no-store' });
            if (response.status === 401 || response.status === 403) {
                authFailureKind = 'unauth';
                throw new Error('UNAUTH');
            }
            if (!response.ok) {
                authFailureKind = 'network';
                throw new Error('STATUS_HTTP_' + response.status);
            }
            siteStatus = await response.json();
            if (siteStatus.storeId !== user.storeId || typeof siteStatus.hasData !== 'boolean' || typeof siteStatus.isLive !== 'boolean') {
                authFailureKind = 'network';
                throw new Error('INVALID_STATUS');
            }
        } catch {
            const nextTarget = location.pathname + location.search;
            const loginHref = 'auth.html?next=' + encodeURIComponent(nextTarget);
            const registerHref = 'auth.html?tab=register&next=' + encodeURIComponent(nextTarget);
            const host = document.querySelector('main.ws-content') || document.querySelector('.ws-main') || document.body;
            const card = document.createElement('section');
            card.style.cssText = 'max-width:560px;margin:48px auto;padding:28px;border:1px solid var(--border-color,#e2e8f0);border-radius:16px;background:var(--bg-surface,#ffffff);box-shadow:0 10px 30px rgba(15,23,42,0.06);display:flex;flex-direction:column;gap:14px;';
            const title = document.createElement('h1');
            title.className = 'h2-section';
            title.style.margin = '0';
            const desc = document.createElement('p');
            desc.className = 'muted-text';
            desc.style.margin = '0';
            const actions = document.createElement('div');
            actions.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;margin-top:4px;';

            if (authFailureKind === 'network') {
                title.textContent = 'Chưa kết nối được tới máy chủ';
                desc.textContent = 'Hệ thống tạm thời không tải được thông tin cửa hàng của bạn. Vui lòng kiểm tra kết nối mạng và thử tải lại trang.';
                const retryBtn = document.createElement('button');
                retryBtn.type = 'button';
                retryBtn.className = 'btn btn-primary btn-sm';
                retryBtn.textContent = 'Tải lại trang';
                retryBtn.addEventListener('click', () => location.reload());
                const homeLink = document.createElement('a');
                homeLink.href = 'index.html';
                homeLink.className = 'btn btn-secondary btn-sm';
                homeLink.textContent = 'Về trang chủ BestSell';
                actions.append(retryBtn, homeLink);
            } else {
                title.textContent = authFailureKind === 'no_store'
                    ? 'Tài khoản chưa gắn cửa hàng'
                    : 'Đăng nhập để mở trình thiết kế AI Builder';
                desc.textContent = authFailureKind === 'no_store'
                    ? 'Vui lòng tạo hoặc chọn cửa hàng của bạn để tiếp tục chỉnh sửa website.'
                    : 'Đăng nhập hoặc đăng ký gói khởi nghiệp miễn phí để lưu bản nháp và xuất bản website của riêng bạn. Mọi nội dung gợi ý bạn vừa chọn sẽ được giữ lại sau khi đăng nhập.';
                const login = document.createElement('a');
                login.href = loginHref;
                login.className = 'btn btn-primary btn-sm';
                login.textContent = 'Đăng nhập';
                const register = document.createElement('a');
                register.href = registerHref;
                register.className = 'btn btn-secondary btn-sm';
                register.textContent = 'Đăng ký dùng thử 0 đ';
                const back = document.createElement('a');
                back.href = 'templates.html';
                back.className = 'btn btn-ghost btn-sm';
                back.textContent = 'Xem kho mẫu trước';
                actions.append(login, register, back);
            }
            card.append(title, desc, actions);
            host.replaceChildren(card);
            return;
        }
        const ribbon = document.getElementById('templateRibbonCard');
        const changeTemplate = document.getElementById('changeShopTemplate');
        if (siteStatus.hasData || siteStatus.isLive) {
            ribbon.hidden = true;
            changeTemplate.hidden = false;
            changeTemplate.addEventListener('click', () => {
                ribbon.hidden = !ribbon.hidden;
                changeTemplate.setAttribute('aria-expanded', String(!ribbon.hidden));
                if (!ribbon.hidden) toggleTemplateRibbon(true);
            });
        }
        if (siteStatus.isLive) {
            document.getElementById('publishJourney').hidden = true;
            document.getElementById('builderNextSteps').hidden = true;
        }

        let currentPage = ['home','products','about','landing','contact'].includes(new URLSearchParams(location.search).get('page')) ? new URLSearchParams(location.search).get('page') : 'home';
        let selectedBlockId = null;
        const INDUSTRY_CARDS = [
            { key: 'ecommerce', label: 'TMĐT & bán lẻ', desc: 'Cửa hàng, giỏ hàng, combo', thumb: 'assets/images/farm_hero_banner.jpg' },
            { key: 'services', label: 'Spa & dịch vụ', desc: 'Đặt lịch hẹn, bảng dịch vụ', thumb: 'assets/images/spa_pro_luxury_wellness_hero.jpg' },
            { key: 'corporate', label: 'Doanh nghiệp B2B', desc: 'Hồ sơ năng lực, báo giá', thumb: 'assets/images/demo2_vietan_logistics_port_hero.jpg' },
            { key: 'tech', label: 'Công nghệ IT', desc: 'SaaS, sản phẩm số, API', thumb: 'assets/images/tpl_03_techflow_saas.jpg' },
            { key: 'realestate', label: 'Bất động sản', desc: 'Dự án, mặt bằng, bảng giá', thumb: 'assets/images/re_en_emerald_marina_hero.jpg' },
        ];
        const VALID_STORE_INDUSTRIES = new Set(['', 'realestate', 'ecommerce', 'corporate', 'tech', 'services', 'other']);
        let savedStoreIndustry = '';
        let activeTemplateId = null;
        let selectedTemplateIndustry = 'all';
        const pickedTemplateIds = new Set();
        const blockUiState = new Map(); // per-block interactive state (loan calc, floorplan tab, code tab, booking slot)
        let canvasViewMode = 'edit'; // 'edit' | 'demo'
        let activeDemoUrl = '';
        let activeDomain = getTenantDomain();

        function getTenantDomain() {
            return siteStatus.customDomain || siteStatus.subdomain || location.host;
        }
        function isHongToStore() {
            return user?.storeId === 'shophongto';
        }
        function getVisibleTemplatesForIndustry(ind) {
            if (!TPL_LIB) return [];
            const raw = TPL_LIB.getByIndustry(ind === 'other' ? 'all' : (ind || 'all'));
            return isHongToStore() ? raw : raw.filter(t => t.id !== 'ecom-hongto');
        }
        function industryToFilterKey(ind) {
            if (!ind || ind === 'other' || ind === 'all') return 'all';
            return VALID_STORE_INDUSTRIES.has(ind) ? ind : 'all';
        }
        function hasExistingStudioContent() {
            const blocks = getBlocks();
            return Boolean(loadedUserContent || siteStatus?.hasData || siteStatus?.isLive || (Array.isArray(blocks) && blocks.length > 0));
        }
        function syncBlankCanvasVisibility() {
            const blankBtn = document.getElementById('btnStartBlankCanvas');
            if (blankBtn) blankBtn.hidden = hasExistingStudioContent();
        }
        function renderIndustryPicker() {
            const grid = document.getElementById('builderIndustryGrid');
            if (!grid) return;
            syncBlankCanvasVisibility();
            grid.replaceChildren();
            for (const card of INDUSTRY_CARDS) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'industry-choice-card' + (savedStoreIndustry === card.key ? ' active' : '');
                btn.dataset.bPickInd = card.key;
                const img = document.createElement('img');
                img.src = card.thumb;
                img.alt = card.label;
                img.loading = 'lazy';
                const body = document.createElement('div');
                body.className = 'industry-choice-body';
                const strong = document.createElement('strong');
                strong.textContent = card.label;
                const span = document.createElement('span');
                span.textContent = card.desc;
                body.append(strong, span);
                btn.append(img, body);
                grid.append(btn);
            }
            const otherBtn = document.getElementById('btnPickIndustryOther');
            if (otherBtn) otherBtn.className = 'btn btn-sm ' + (savedStoreIndustry === 'other' ? 'btn-primary' : 'btn-secondary');
        }
        async function saveStoreIndustryPreference(nextIndustry) {
            const msgEl = document.getElementById('builderIndustryMsg');
            const normalized = VALID_STORE_INDUSTRIES.has(nextIndustry) ? nextIndustry : '';
            if (nextIndustry === 'all') {
                setTemplateIndustry('all', true);
                if (msgEl) msgEl.textContent = 'Đang hiển thị tất cả mẫu đa ngành.';
                return true;
            }
            if (msgEl) msgEl.textContent = 'Đang lưu ngành gợi ý…';
            try {
                const res = await fetch('/api/tenant/settings', {
                    method: 'PUT',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ industry: normalized }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data.ok) {
                    throw new Error(data.message || data.error || 'Chưa lưu được ngành nghề.');
                }
                savedStoreIndustry = data.industry ?? normalized;
                renderIndustryPicker();
                const filterKey = industryToFilterKey(savedStoreIndustry);
                setTemplateIndustry(filterKey, true);
                if (msgEl) {
                    const label = INDUSTRY_CARDS.find(c => c.key === savedStoreIndustry)?.label || (savedStoreIndustry === 'other' ? 'Khác' : 'Tất cả ngành');
                    msgEl.textContent = `Đã lưu ngành gợi ý: ${label}. Đổi ngành không làm thay đổi nội dung website đang có.`;
                }
                return true;
            } catch (err) {
                if (msgEl) msgEl.textContent = 'Lỗi lưu ngành gợi ý: ' + (err?.message || 'Vui lòng thử lại.');
                window.showToast('Chưa lưu được ngành gợi ý. Vui lòng thử lại.');
                return false;
            }
        }
        async function loadSavedStoreIndustry() {
            try {
                const res = await fetch('/api/tenant/settings', { credentials: 'same-origin', cache: 'no-store' });
                if (!res.ok) return '';
                const data = await res.json().catch(() => ({}));
                const val = String(data?.settings?.industry || '').trim().toLowerCase();
                return VALID_STORE_INDUSTRIES.has(val) ? val : '';
            } catch {
                return '';
            }
        }

        const TPL_LIB = window.BestSellBuilderTemplates;

        // === MEDIA LIBRARIES v1: Schema Normalization + Strict URL/Embed Allowlist ===
        const STUDIO_MEDIA_SCHEMA_VERSION = 1;
        const MEDIA_BLOCK_TYPES = ['gallery', 'video_gallery', 'short_video', 'document_library', 'virtual_tour_360', 'before_after'];
        const ALLOWED_VIDEO_HOSTS = new Set([
            'www.youtube.com', 'youtube.com', 'youtu.be', 'www.youtube-nocookie.com',
            'vimeo.com', 'player.vimeo.com'
        ]);
        const ALLOWED_TOUR_HOSTS = new Set([
            'my.matterport.com', 'kuula.co', 'www.google.com', 'maps.google.com'
        ]);

        function isSafeRelativeAsset(str) {
            if (!str || str.includes('..') || /[\u0000-\u001f]/.test(str)) return false;
            return /^(assets\/|\/assets\/|demos\/|\/demos\/)/i.test(str);
        }

        function sanitizeMediaUrl(raw, kind) {
            const val = String(raw ?? '').trim();
            if (!val) return { ok: false, safeUrl: '', embedUrl: '', host: '', isExternal: false, reason: 'EMPTY' };
            if (/^(javascript|vbscript|file):/i.test(val) || /^data:\s*(text\/html|image\/svg\+xml|application\/javascript)/i.test(val)) {
                return { ok: false, safeUrl: '', embedUrl: '', host: '', isExternal: false, reason: 'BLOCKED_SCHEME' };
            }
            if (kind === 'link' && /^#[a-zA-Z0-9_-]+$/.test(val)) {
                return { ok: true, safeUrl: val, embedUrl: '', host: 'local-anchor', isExternal: false, reason: 'OK' };
            }
            if (isSafeRelativeAsset(val)) {
                if (kind === 'mp4' && !/\.(mp4|webm|ogg)(\?.*)?$/i.test(val)) {
                    return { ok: false, safeUrl: '', embedUrl: '', host: '', isExternal: false, reason: 'NOT_VIDEO_EXT' };
                }
                if (kind === 'pdf' && !/\.(pdf|html|jpg|jpeg|png|webp)(\?.*)?$/i.test(val)) {
                    return { ok: false, safeUrl: '', embedUrl: '', host: '', isExternal: false, reason: 'UNSAFE_DOC_EXT' };
                }
                return { ok: true, safeUrl: val, embedUrl: val, host: 'self', isExternal: false, reason: 'OK' };
            }
            let parsed = null;
            try { parsed = new URL(val); } catch {
                return { ok: false, safeUrl: '', embedUrl: '', host: '', isExternal: false, reason: 'INVALID_URL' };
            }
            if (parsed.protocol !== 'https:') {
                return { ok: false, safeUrl: '', embedUrl: '', host: parsed.hostname, isExternal: true, reason: 'HTTPS_REQUIRED' };
            }
            const host = parsed.hostname.toLowerCase();
            if (kind === 'image') {
                return { ok: true, safeUrl: parsed.href, embedUrl: parsed.href, host, isExternal: true, reason: 'OK' };
            }
            if (kind === 'pdf' || kind === 'link') {
                return { ok: true, safeUrl: parsed.href, embedUrl: parsed.href, host, isExternal: true, reason: 'OK' };
            }
            if (kind === 'embed_video') {
                if (!ALLOWED_VIDEO_HOSTS.has(host)) {
                    return { ok: false, safeUrl: '', embedUrl: '', host, isExternal: true, reason: 'HOST_NOT_ALLOWED' };
                }
                if (host === 'youtu.be') {
                    const vid = parsed.pathname.replace(/^\/+/, '').split('/')[0];
                    if (/^[a-zA-Z0-9_-]{6,20}$/.test(vid)) {
                        return { ok: true, safeUrl: parsed.href, embedUrl: `https://www.youtube-nocookie.com/embed/${vid}?rel=0`, host: 'www.youtube-nocookie.com', isExternal: true, reason: 'OK' };
                    }
                    return { ok: false, safeUrl: '', embedUrl: '', host, isExternal: true, reason: 'INVALID_YT_ID' };
                }
                if (host.includes('youtube')) {
                    const vid = parsed.searchParams.get('v') || (parsed.pathname.match(/\/(?:embed|shorts)\/([a-zA-Z0-9_-]{6,20})/) || [])[1];
                    if (vid && /^[a-zA-Z0-9_-]{6,20}$/.test(vid)) {
                        return { ok: true, safeUrl: parsed.href, embedUrl: `https://www.youtube-nocookie.com/embed/${vid}?rel=0`, host: 'www.youtube-nocookie.com', isExternal: true, reason: 'OK' };
                    }
                    return { ok: false, safeUrl: '', embedUrl: '', host, isExternal: true, reason: 'INVALID_YT_ID' };
                }
                if (host.includes('vimeo.com')) {
                    const vid = (parsed.pathname.match(/\/(?:video\/)?(\d{5,15})/) || [])[1];
                    if (vid) {
                        return { ok: true, safeUrl: parsed.href, embedUrl: `https://player.vimeo.com/video/${vid}?dnt=1`, host: 'player.vimeo.com', isExternal: true, reason: 'OK' };
                    }
                    return { ok: false, safeUrl: '', embedUrl: '', host, isExternal: true, reason: 'INVALID_VIMEO_ID' };
                }
            }
            if (kind === 'embed_tour') {
                if (!ALLOWED_TOUR_HOSTS.has(host)) {
                    return { ok: false, safeUrl: '', embedUrl: '', host, isExternal: true, reason: 'HOST_NOT_ALLOWED' };
                }
                if ((host === 'www.google.com' || host === 'maps.google.com') && !parsed.pathname.startsWith('/maps/embed')) {
                    return { ok: false, safeUrl: '', embedUrl: '', host, isExternal: true, reason: 'MAPS_EMBED_PATH_ONLY' };
                }
                return { ok: true, safeUrl: parsed.href, embedUrl: parsed.href, host, isExternal: true, reason: 'OK' };
            }
            return { ok: false, safeUrl: '', embedUrl: '', host, isExternal: true, reason: 'UNSUPPORTED_KIND' };
        }

        function sanitizeVideoOrMp4(raw) {
            const mp4 = sanitizeMediaUrl(raw, 'mp4');
            if (mp4.ok) return { ...mp4, mode: 'mp4' };
            const emb = sanitizeMediaUrl(raw, 'embed_video');
            if (emb.ok) return { ...emb, mode: 'iframe' };
            return { ok: false, safeUrl: '', embedUrl: '', host: emb.host || mp4.host, mode: 'blocked', reason: emb.reason || mp4.reason };
        }

        function detectDocumentFormat(url, declaredType) {
            const raw = String(url || '').trim();
            const clean = raw.split(/[?#]/)[0].toLowerCase();
            if (/\.pdf$/.test(clean)) {
                return { ext: 'PDF', badge: 'PDF', fullLabel: 'Tài liệu PDF', icon: 'fa-file-pdf', isSampleImage: false, viewBtn: 'Xem PDF', dlBtn: 'Tải PDF' };
            }
            if (/\.(jpg|jpeg)$/.test(clean)) {
                return { ext: 'JPG', badge: 'JPG', fullLabel: 'JPG · Ảnh minh họa', icon: 'fa-file-image', isSampleImage: true, viewBtn: 'Xem ảnh (JPG)', dlBtn: 'Tải JPG' };
            }
            if (/\.png$/.test(clean)) {
                return { ext: 'PNG', badge: 'PNG', fullLabel: 'PNG · Ảnh minh họa', icon: 'fa-file-image', isSampleImage: true, viewBtn: 'Xem ảnh (PNG)', dlBtn: 'Tải PNG' };
            }
            if (/\.webp$/.test(clean)) {
                return { ext: 'WEBP', badge: 'WEBP', fullLabel: 'WEBP · Ảnh minh họa', icon: 'fa-file-image', isSampleImage: true, viewBtn: 'Xem ảnh (WEBP)', dlBtn: 'Tải WEBP' };
            }
            if (/\.html?$/.test(clean)) {
                return { ext: 'HTML', badge: 'HTML', fullLabel: 'Tài liệu HTML', icon: 'fa-file-code', isSampleImage: false, viewBtn: 'Xem HTML', dlBtn: 'Tải HTML' };
            }
            const fallback = String(declaredType || 'LINK').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'LINK';
            return { ext: fallback, badge: fallback, fullLabel: fallback === 'PDF' ? 'Tài liệu PDF' : `Tài liệu (${fallback})`, icon: fallback === 'PDF' ? 'fa-file-pdf' : 'fa-file-lines', isSampleImage: false, viewBtn: 'Xem tài liệu', dlBtn: `Tải (${fallback})` };
        }

        function normalizeMediaBlock(b) {
            if (!b || typeof b !== 'object') return b;
            const out = { ...b, schemaVersion: Number(b.schemaVersion) || STUDIO_MEDIA_SCHEMA_VERSION };
            if (b.type === 'gallery') {
                const rawItems = Array.isArray(b.items) && b.items.length ? b.items : [
                    { title: b.heading || 'Không gian nổi bật', category: 'Phối cảnh', image: b.image || 'assets/images/re_pro_sky_clubhouse.jpg' },
                    { title: 'Sảnh đón 5 sao chuẩn quốc tế', category: 'Tiện ích', image: 'assets/images/re_mega_condo_lobby_gallery.jpg' },
                    { title: 'Nội thất căn hộ mẫu tinh tế', category: 'Nhà mẫu', image: 'assets/images/re_mega_2br_kitchen_layout.jpg' }
                ];
                out.layout = ['grid', 'masonry', 'carousel'].includes(b.layout) ? b.layout : 'grid';
                out.activeCategory = typeof b.activeCategory === 'string' ? b.activeCategory : 'all';
                out.items = rawItems.map((it, idx) => {
                    const imgCheck = sanitizeMediaUrl(it?.image, 'image');
                    return {
                        title: String(it?.title || `Ảnh #${idx + 1}`),
                        category: String(it?.category || 'Chung').trim() || 'Chung',
                        caption: String(it?.caption || it?.title || ''),
                        image: imgCheck.ok ? imgCheck.safeUrl : 'assets/images/re_pro_sky_clubhouse.jpg'
                    };
                });
            } else if (b.type === 'video_gallery') {
                out.layout = ['featured', 'grid'].includes(b.layout) ? b.layout : 'featured';
                out.activeVideoIdx = Number.isInteger(b.activeVideoIdx) ? b.activeVideoIdx : 0;
                const rawVids = Array.isArray(b.videos) && b.videos.length ? b.videos : [
                    { title: 'Video minh họa #1: Tổng quan dự án (thay bằng link YouTube thật)', duration: '', category: 'Video minh họa', poster: 'assets/images/re_en_emerald_marina_hero.jpg', url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' },
                    { title: 'Video minh họa #2: Giới thiệu không gian mẫu (thay bằng link Vimeo thật)', duration: '', category: 'Video minh họa', poster: 'assets/images/re_en_emerald_interior.jpg', url: 'https://vimeo.com/76979871' },
                    { title: 'Video minh họa #3: Cập nhật tiến độ & hạ tầng (thay bằng link YouTube thật)', duration: '', category: 'Video minh họa', poster: 'assets/images/re_ext_milestone_toppingout_news.jpg', url: 'https://www.youtube.com/watch?v=YE7VzlLtp-4' }
                ];
                out.videos = rawVids.map((v, i) => ({
                    title: String(v?.title || `Video minh họa #${i + 1}`),
                    duration: String(v?.duration || '').trim(),
                    category: String(v?.category || 'Video minh họa'),
                    poster: sanitizeMediaUrl(v?.poster, 'image').ok ? sanitizeMediaUrl(v?.poster, 'image').safeUrl : 'assets/images/re_en_emerald_marina_hero.jpg',
                    url: String(v?.url || '')
                }));
            } else if (b.type === 'short_video') {
                const rawShorts = Array.isArray(b.shorts) && b.shorts.length ? b.shorts : [
                    { title: 'Clip minh họa #1: Không gian ban công & tầm nhìn (thay link clip thật)', duration: '', tag: 'Clip minh họa', poster: 'assets/images/re_mega_condo_balcony_view.jpg', url: 'https://www.youtube.com/watch?v=ysz5S6PUM-U', ctaText: 'Xem chi tiết', ctaUrl: '#form' },
                    { title: 'Clip minh họa #2: Tiện ích hồ bơi & clubhouse (thay link Vimeo thật)', duration: '', tag: 'Clip minh họa', poster: 'assets/images/re_pro_sky_clubhouse.jpg', url: 'https://vimeo.com/1084537', ctaText: 'Đặt lịch xem', ctaUrl: '#form' },
                    { title: 'Clip minh họa #3: Trải nghiệm sảnh đón & dịch vụ (thay link YouTube thật)', duration: '', tag: 'Clip minh họa', poster: 'assets/images/re_mega_condo_lobby_gallery.jpg', url: 'https://www.youtube.com/watch?v=LXb3EKWsInQ', ctaText: 'Nhận bảng giá', ctaUrl: '#form' }
                ];
                out.shorts = rawShorts.map((s, i) => ({
                    title: String(s?.title || `Clip minh họa #${i + 1}`),
                    duration: String(s?.duration || '').trim(),
                    tag: String(s?.tag || 'Clip minh họa'),
                    poster: sanitizeMediaUrl(s?.poster, 'image').ok ? sanitizeMediaUrl(s?.poster, 'image').safeUrl : 'assets/images/re_mega_condo_balcony_view.jpg',
                    url: String(s?.url || ''),
                    ctaText: String(s?.ctaText || 'Xem chi tiết'),
                    ctaUrl: String(s?.ctaUrl || '#form')
                }));
            } else if (b.type === 'document_library') {
                out.leadGateEnabled = Boolean(b.leadGateEnabled);
                const rawDocs = Array.isArray(b.documents) && b.documents.length ? b.documents : [
                    { title: 'Brochure tổng quan dự án (PDF mẫu thật — 2 trang)', fileType: 'PDF', fileSize: '5 KB', desc: 'Tệp Brochure định dạng PDF thật (application/pdf) để kiểm thử Xem trực tiếp và Tải về đúng đuôi .pdf.', url: 'assets/docs/bestsell-brochure-sample.pdf' },
                    { title: 'Ảnh minh họa mặt bằng Studio 3D (thay bằng Bảng giá PDF thật)', fileType: 'JPG', fileSize: '135 KB', desc: 'Tệp mẫu đi kèm là ảnh JPG thật (135 KB). Hỗ trợ gắn đường dẫn HTTPS tới file .pdf thật.', url: 'assets/images/re_mega_studio_layout_3d.jpg' },
                    { title: 'Ảnh minh họa mặt bằng căn hộ 2PN (thay bằng Catalogue PDF thật)', fileType: 'JPG', fileSize: '126 KB', desc: 'Tệp mẫu đi kèm là ảnh JPG thật (126 KB). Tự động nhận diện đúng định dạng JPG hoặc PDF theo URL.', url: 'assets/images/re_ext_2br_isometric_layout.jpg' }
                ];
                out.documents = rawDocs.map((d, i) => {
                    const fmt = detectDocumentFormat(d?.url, d?.fileType);
                    return {
                        title: String(d?.title || `Tài liệu #${i + 1}`),
                        fileType: fmt.ext,
                        fileSize: String(d?.fileSize || '').trim(),
                        desc: String(d?.desc || ''),
                        url: String(d?.url || '')
                    };
                });
            } else if (b.type === 'virtual_tour_360') {
                out.activeSceneIdx = Number.isInteger(b.activeSceneIdx) ? b.activeSceneIdx : 0;
                const rawScenes = Array.isArray(b.scenes) && b.scenes.length ? b.scenes : [
                    { label: 'Căn mẫu 2PN Panorama', tag: '360° Nội thất', previewImage: 'assets/images/re_en_emerald_interior.jpg', embedUrl: 'https://my.matterport.com/show/?m=SxQL3iGyoDo' },
                    { label: 'Sảnh đón 5 sao', tag: '360° Tiện ích', previewImage: 'assets/images/re_mega_condo_lobby_gallery.jpg', embedUrl: 'https://kuula.co/share/collection/7lP6r' },
                    { label: 'Hồ bơi tầng không', tag: '360° Flycam', previewImage: 'assets/images/re_pro_sky_clubhouse.jpg', embedUrl: 'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3919.4!2d106.72!3d10.78' }
                ];
                out.scenes = rawScenes.map((sc, i) => ({
                    label: String(sc?.label || `Không gian #${i + 1}`),
                    tag: String(sc?.tag || '360°'),
                    previewImage: sanitizeMediaUrl(sc?.previewImage, 'image').ok ? sanitizeMediaUrl(sc?.previewImage, 'image').safeUrl : 'assets/images/re_en_emerald_interior.jpg',
                    embedUrl: String(sc?.embedUrl || '')
                }));
            } else if (b.type === 'before_after') {
                out.activePairIdx = Number.isInteger(b.activePairIdx) ? b.activePairIdx : 0;
                const rawPairs = Array.isArray(b.pairs) && b.pairs.length ? b.pairs : [
                    { title: 'Hoàn thiện nội thất bàn giao chuẩn 5 sao', beforeLabel: 'Bàn giao thô / Tiến độ', afterLabel: 'Hoàn thiện thực tế', beforeImage: 'assets/images/re_ext_milestone_foundation_news.jpg', afterImage: 'assets/images/re_en_emerald_interior.jpg', split: 50 },
                    { title: 'Không gian Spa & phòng trị liệu nâng cấp', beforeLabel: 'Trước thiết kế', afterLabel: 'Sau cải tạo', beforeImage: 'assets/images/tpl_02_aurelia_spa.jpg', afterImage: 'assets/images/spa_pro_luxury_wellness_hero.jpg', split: 52 }
                ];
                out.pairs = rawPairs.map((pr, i) => ({
                    title: String(pr?.title || `Cặp so sánh #${i + 1}`),
                    beforeLabel: String(pr?.beforeLabel || 'Trước'),
                    afterLabel: String(pr?.afterLabel || 'Sau'),
                    beforeImage: sanitizeMediaUrl(pr?.beforeImage, 'image').ok ? sanitizeMediaUrl(pr?.beforeImage, 'image').safeUrl : 'assets/images/re_ext_milestone_foundation_news.jpg',
                    afterImage: sanitizeMediaUrl(pr?.afterImage, 'image').ok ? sanitizeMediaUrl(pr?.afterImage, 'image').safeUrl : 'assets/images/re_en_emerald_interior.jpg',
                    split: Math.max(5, Math.min(95, Number(pr?.split) || 50))
                }));
            }
            return out;
        }

        // Register upgraded gallery + 5 new Media Library presets cleanly into TPL_LIB (no edits to shared JS files)
        if (TPL_LIB && TPL_LIB.BLOCK_PRESETS) {
            TPL_LIB.BLOCK_PRESETS.gallery = {
                ...(TPL_LIB.BLOCK_PRESETS.gallery || {}),
                schemaVersion: STUDIO_MEDIA_SCHEMA_VERSION,
                type: 'gallery',
                name: 'Thư viện ảnh',
                icon: 'fa-images',
                industry: 'all',
                badge: 'THƯ VIỆN ẢNH TƯƠNG TÁC · LIGHTBOX',
                heading: 'Không gian thực tế & Hình ảnh dự án nổi bật',
                subtitle: 'Lọc nhanh theo từng khu vực, chuyển kiểu hiển thị Lưới / Masonry / Slide và bấm từng ảnh để phóng to rõ nét.',
                cta: '',
                bg: '#ffffff',
                pad: '40px',
                layout: 'grid',
                activeCategory: 'all',
                items: [
                    { title: 'Toàn cảnh tháp căn hộ ven sông', category: 'Phối cảnh', image: 'assets/images/re_en_emerald_marina_hero.jpg' },
                    { title: 'Sảnh đón thông tầng đá Travertine', category: 'Tiện ích', image: 'assets/images/re_mega_condo_lobby_gallery.jpg' },
                    { title: 'Nội thất phòng khách Penthouse', category: 'Nhà mẫu', image: 'assets/images/re_en_emerald_interior.jpg' },
                    { title: 'Hồ bơi vô cực tầng không hoàng hôn', category: 'Tiện ích', image: 'assets/images/re_pro_sky_clubhouse.jpg' },
                    { title: 'Ban công căn góc tầm nhìn sông', category: 'Nhà mẫu', image: 'assets/images/re_mega_condo_balcony_view.jpg' },
                    { title: 'Quy hoạch công viên & bến du thuyền', category: 'Phối cảnh', image: 'assets/images/re_mega_condo_location_skyline.jpg' }
                ]
            };
            TPL_LIB.BLOCK_PRESETS.video_gallery = {
                schemaVersion: STUDIO_MEDIA_SCHEMA_VERSION,
                type: 'video_gallery',
                name: 'Thư viện Video',
                icon: 'fa-film',
                industry: 'all',
                badge: 'THƯ VIỆN VIDEO · MẪU MINH HỌA',
                heading: 'Video giới thiệu & Trải nghiệm thực tế',
                subtitle: 'Các mục mặc định bên dưới là video minh họa từ YouTube/Vimeo (không gắn thời lượng giả); thay bằng link video thật của dự án hoặc tệp MP4 nội bộ trong Thuộc tính khối.',
                cta: '',
                bg: '#f8fafc',
                pad: '40px',
                layout: 'featured',
                activeVideoIdx: 0,
                videos: [
                    { title: 'Video minh họa #1: Tổng quan dự án (thay bằng link YouTube thật)', duration: '', category: 'Video minh họa', poster: 'assets/images/re_en_emerald_marina_hero.jpg', url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' },
                    { title: 'Video minh họa #2: Giới thiệu không gian mẫu (thay bằng link Vimeo thật)', duration: '', category: 'Video minh họa', poster: 'assets/images/re_en_emerald_interior.jpg', url: 'https://vimeo.com/76979871' },
                    { title: 'Video minh họa #3: Tiến độ & hạ tầng (thay bằng link YouTube thật)', duration: '', category: 'Video minh họa', poster: 'assets/images/re_ext_milestone_toppingout_news.jpg', url: 'https://www.youtube.com/watch?v=YE7VzlLtp-4' }
                ]
            };
            TPL_LIB.BLOCK_PRESETS.short_video = {
                schemaVersion: STUDIO_MEDIA_SCHEMA_VERSION,
                type: 'short_video',
                name: 'Video ngắn / Reels 9:16',
                icon: 'fa-mobile-screen-button',
                industry: 'ecommerce',
                badge: 'VIDEO NGẮN 9:16 · CLIP MINH HỌA',
                heading: 'Khám phá nhanh qua clip ngắn 9:16',
                subtitle: 'Vuốt ngang mượt trên điện thoại; 3 clip mặc định dưới đây là video minh họa riêng biệt (không lặp URL, không thời lượng giả) — thay bằng link clip thật của bạn khi chỉnh sửa.',
                cta: '',
                bg: '#ffffff',
                pad: '40px',
                shorts: [
                    { title: 'Clip minh họa #1: Không gian ban công & tầm nhìn (thay link thật)', duration: '', tag: 'Clip minh họa', poster: 'assets/images/re_mega_condo_balcony_view.jpg', url: 'https://www.youtube.com/watch?v=ysz5S6PUM-U', ctaText: 'Xem chi tiết', ctaUrl: '#form' },
                    { title: 'Clip minh họa #2: Tiện ích hồ bơi & clubhouse (thay link thật)', duration: '', tag: 'Clip minh họa', poster: 'assets/images/re_pro_sky_clubhouse.jpg', url: 'https://vimeo.com/1084537', ctaText: 'Đặt lịch xem', ctaUrl: '#form' },
                    { title: 'Clip minh họa #3: Trải nghiệm sảnh đón & dịch vụ (thay link thật)', duration: '', tag: 'Clip minh họa', poster: 'assets/images/re_mega_condo_lobby_gallery.jpg', url: 'https://www.youtube.com/watch?v=LXb3EKWsInQ', ctaText: 'Nhận báo giá', ctaUrl: '#form' }
                ]
            };
            TPL_LIB.BLOCK_PRESETS.document_library = {
                schemaVersion: STUDIO_MEDIA_SCHEMA_VERSION,
                type: 'document_library',
                name: 'Thư viện Tài liệu PDF',
                icon: 'fa-file-pdf',
                industry: 'corporate',
                badge: 'BROCHURE · MẶT BẰNG · HỒ SƠ TẢI NHANH',
                heading: 'Tài liệu dự án & Hồ sơ tải nhanh',
                subtitle: 'Gồm 1 tệp Brochure PDF mẫu thật (5 KB) để thử Xem/Tải chuẩn PDF và 2 ảnh minh họa JPG kèm dung lượng thật; tự động nhận diện định dạng theo URL.',
                cta: '',
                bg: '#faf8f5',
                pad: '40px',
                leadGateEnabled: false,
                documents: [
                    { title: 'Brochure tổng quan dự án (PDF mẫu thật — 2 trang)', fileType: 'PDF', fileSize: '5 KB', desc: 'Tệp Brochure định dạng PDF thật (4,997 bytes) để thử Xem trực tiếp trên trình duyệt và Tải về đúng đuôi .pdf.', url: 'assets/docs/bestsell-brochure-sample.pdf' },
                    { title: 'Ảnh minh họa mặt bằng Studio 3D (thay bằng Bảng giá PDF thật)', fileType: 'JPG', fileSize: '135 KB', desc: 'Tệp mẫu đi kèm là ảnh JPG thật (135 KB). Hỗ trợ dán URL HTTPS tới tệp .pdf chính thức.', url: 'assets/images/re_mega_studio_layout_3d.jpg' },
                    { title: 'Ảnh minh họa mặt bằng căn hộ 2PN (thay bằng Catalogue PDF thật)', fileType: 'JPG', fileSize: '126 KB', desc: 'Tệp mẫu đi kèm là ảnh JPG thật (126 KB). Tự động nhận diện đúng nhãn JPG hoặc PDF theo URL.', url: 'assets/images/re_ext_2br_isometric_layout.jpg' }
                ]
            };
            TPL_LIB.BLOCK_PRESETS.virtual_tour_360 = {
                schemaVersion: STUDIO_MEDIA_SCHEMA_VERSION,
                type: 'virtual_tour_360',
                name: 'Tour 360° Thực tế ảo',
                icon: 'fa-vr-cardboard',
                industry: 'realestate',
                badge: 'THAM QUAN 360° · CHUYỂN CẢNH NHANH',
                heading: 'Trải nghiệm không gian 360° ngay trên trình duyệt',
                subtitle: 'Chuyển nhanh giữa từng khu vực thực tế và mở chế độ toàn màn hình an toàn theo danh sách nguồn cho phép.',
                cta: 'Mở Tour 360° toàn màn hình',
                bg: '#0f172a',
                pad: '40px',
                activeSceneIdx: 0,
                scenes: [
                    { label: 'Căn mẫu 2PN Panorama', tag: '360° Nội thất', previewImage: 'assets/images/re_en_emerald_interior.jpg', embedUrl: 'https://my.matterport.com/show/?m=SxQL3iGyoDo' },
                    { label: 'Sảnh đón 5 sao', tag: '360° Tiện ích', previewImage: 'assets/images/re_mega_condo_lobby_gallery.jpg', embedUrl: 'https://kuula.co/share/collection/7lP6r' },
                    { label: 'Hồ bơi tầng không', tag: '360° Toàn cảnh', previewImage: 'assets/images/re_pro_sky_clubhouse.jpg', embedUrl: 'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3919.4!2d106.72!3d10.78' }
                ]
            };
            TPL_LIB.BLOCK_PRESETS.before_after = {
                schemaVersion: STUDIO_MEDIA_SCHEMA_VERSION,
                type: 'before_after',
                name: 'So sánh Trước / Sau',
                icon: 'fa-sliders',
                industry: 'services',
                badge: 'SO SÁNH TRỰC QUAN · HỖ TRỢ BÀN PHÍM',
                heading: 'Khác biệt rõ rệt Trước & Sau khi hoàn thiện',
                subtitle: 'Kéo thanh trượt hoặc dùng phím mũi tên Trái/Phải trên bàn phím để so sánh chi tiết từng cặp hình ảnh.',
                cta: '',
                bg: '#ffffff',
                pad: '40px',
                activePairIdx: 0,
                pairs: [
                    { title: 'Tiến độ thô → Nội thất bàn giao 5 sao', beforeLabel: 'Trước (Thi công)', afterLabel: 'Sau (Bàn giao)', beforeImage: 'assets/images/re_ext_milestone_foundation_news.jpg', afterImage: 'assets/images/re_en_emerald_interior.jpg', split: 50 },
                    { title: 'Không gian Spa trước & sau nâng cấp', beforeLabel: 'Trước cải tạo', afterLabel: 'Sau hoàn thiện', beforeImage: 'assets/images/tpl_02_aurelia_spa.jpg', afterImage: 'assets/images/spa_pro_luxury_wellness_hero.jpg', split: 52 }
                ]
            };

            if (TPL_LIB.INDUSTRY_SUGGESTED_KEYS) {
                TPL_LIB.INDUSTRY_SUGGESTED_KEYS.realestate = ['loan', 'floorplan', 'location', 'stats', 'gallery', 'video_gallery', 'virtual_tour_360', 'document_library', 'before_after', 'faq'];
                TPL_LIB.INDUSTRY_SUGGESTED_KEYS.ecommerce = ['combo', 'gallery', 'short_video', 'video_gallery', 'document_library', 'testimonials', 'faq', 'form'];
                TPL_LIB.INDUSTRY_SUGGESTED_KEYS.corporate = ['case_study', 'workflow', 'video_gallery', 'document_library', 'gallery', 'stats', 'testimonials', 'form'];
                TPL_LIB.INDUSTRY_SUGGESTED_KEYS.tech = ['api_code', 'video_gallery', 'document_library', 'pricing', 'features', 'faq', 'cta'];
                TPL_LIB.INDUSTRY_SUGGESTED_KEYS.services = ['booking', 'gallery', 'before_after', 'short_video', 'video_gallery', 'document_library', 'testimonials', 'pricing'];
                TPL_LIB.INDUSTRY_SUGGESTED_KEYS.all = ['testimonials', 'combo', 'gallery', 'video_gallery', 'short_video', 'document_library', 'virtual_tour_360', 'before_after', 'loan'];
            }
        }

        const BLOCK_CATALOG = [
            { type: 'gallery', presetKey: 'gallery', name: 'Thư viện ảnh (Lưới/Masonry/Slide)', icon: 'fa-images', group: 'Thư viện Media' },
            { type: 'video_gallery', presetKey: 'video_gallery', name: 'Thư viện Video (YouTube/Vimeo/MP4)', icon: 'fa-film', group: 'Thư viện Media' },
            { type: 'short_video', presetKey: 'short_video', name: 'Video ngắn / Reels 9:16', icon: 'fa-mobile-screen-button', group: 'Thư viện Media' },
            { type: 'document_library', presetKey: 'document_library', name: 'Thư viện Tài liệu PDF', icon: 'fa-file-pdf', group: 'Thư viện Media' },
            { type: 'virtual_tour_360', presetKey: 'virtual_tour_360', name: 'Tour 360° Thực tế ảo', icon: 'fa-vr-cardboard', group: 'Thư viện Media' },
            { type: 'before_after', presetKey: 'before_after', name: 'So sánh Trước / Sau', icon: 'fa-sliders', group: 'Thư viện Media' },
            { type: 'loan', presetKey: 'loan', name: 'Tính toán khoản vay (BĐS)', icon: 'fa-calculator', group: 'Chuyên ngành' },
            { type: 'floorplan', presetKey: 'floorplan', name: 'Mặt bằng căn hộ (BĐS)', icon: 'fa-layer-group', group: 'Chuyên ngành' },
            { type: 'location', presetKey: 'location', name: 'Vị trí & Liên kết vùng', icon: 'fa-location-dot', group: 'Chuyên ngành' },
            { type: 'api_code', presetKey: 'api_code', name: 'Mã API / SDK (IT)', icon: 'fa-code', group: 'Chuyên ngành' },
            { type: 'booking', presetKey: 'booking', name: 'Chọn giờ đặt lịch (Spa)', icon: 'fa-calendar-check', group: 'Chuyên ngành' },
            { type: 'case_study', presetKey: 'case_study', name: 'Dự án tiêu biểu (B2B)', icon: 'fa-award', group: 'Chuyên ngành' },
            { type: 'workflow', presetKey: 'workflow', name: 'Quy trình triển khai', icon: 'fa-diagram-project', group: 'Chuyên ngành' },
            { type: 'header', name: 'Header & Điều hướng', icon: 'fa-bars', group: 'Tiêu chuẩn' },
            { type: 'hero', name: 'Hero Banner', icon: 'fa-desktop', group: 'Tiêu chuẩn' },
            { type: 'ecommerce', presetKey: 'combo', name: 'Giỏ hàng / Combo SP', icon: 'fa-bag-shopping', group: 'Tiêu chuẩn' },
            { type: 'features', presetKey: 'features', name: 'Điểm nổi bật / Tiện ích', icon: 'fa-cubes', group: 'Tiêu chuẩn' },
            { type: 'pricing', presetKey: 'pricing', name: 'Bảng giá & Gói', icon: 'fa-tags', group: 'Tiêu chuẩn' },
            { type: 'testimonials', presetKey: 'testimonials', name: 'Đánh giá khách hàng', icon: 'fa-quote-left', group: 'Tiêu chuẩn' },
            { type: 'form', presetKey: 'form', name: 'Biểu mẫu tư vấn', icon: 'fa-envelope', group: 'Tiêu chuẩn' },
            { type: 'faq', presetKey: 'faq', name: 'Câu hỏi thường gặp', icon: 'fa-circle-question', group: 'Tiêu chuẩn' },
            { type: 'cta', presetKey: 'cta', name: 'CTA Banner', icon: 'fa-bullhorn', group: 'Tiêu chuẩn' },
            { type: 'stats', presetKey: 'stats', name: 'Pháp lý & Thông số', icon: 'fa-chart-bar', group: 'Tiêu chuẩn' },
            { type: 'footer', name: 'Footer chân trang', icon: 'fa-shoe-prints', group: 'Tiêu chuẩn' }
        ];

        function countBlockTypeOnPage(type) {
            return getBlocks().filter(b => b.type === type).length;
        }

        function renderBlockPalette() {
            const host = document.getElementById('sectionBlocksPalette');
            if (!host) return;
            host.innerHTML = BLOCK_CATALOG.map(b => {
                const count = countBlockTypeOnPage(b.type);
                const pickedCls = count > 0 ? ' is-picked' : '';
                const dataAttr = b.presetKey
                    ? `data-b-add-preset="${escapeStudioText(b.presetKey)}"`
                    : `data-b-add-type="${escapeStudioText(b.type)}" data-b-add-name="${escapeStudioText(b.name)}"`;
                return `
                    <button type="button" class="btn btn-secondary btn-xs palette-block-btn${pickedCls}" style="justify-content:flex-start;padding:7px 9px;gap:8px;width:100%;" ${dataAttr} title="${count > 0 ? 'Đã có trên trang — bấm để thêm tiếp' : 'Bấm để chèn vào trang'}">
                        <i class="fa-solid ${b.icon}" style="color:var(--primary-accent);width:14px;text-align:center;"></i>
                        <span style="flex:1;text-align:left;white-space:normal;">${escapeStudioText(b.name)}</span>
                        ${count > 0 ? `<span class="picked-count-pill">✓ ×${count}</span>` : '<i class="fa-solid fa-plus" style="opacity:0.55;font-size:0.68rem;"></i>'}
                    </button>
                `;
            }).join('');
        }

        const builderPrompt = document.getElementById('builderAiPrompt');
        const suggestionsHost = document.getElementById('studioSuggestions');

        function isDarkHex(hex) {
            const clean = String(hex || '').replace('#', '');
            if (clean.length !== 6) return false;
            const r = parseInt(clean.slice(0, 2), 16);
            const g = parseInt(clean.slice(2, 4), 16);
            const b = parseInt(clean.slice(4, 6), 16);
            return (0.299 * r + 0.587 * g + 0.114 * b) < 125;
        }

        const picker = document.getElementById('builderIndustryPicker');
        const btnChangeIndustry = document.getElementById('btnChangeIndustry');
        const btnCloseIndustryPicker = document.getElementById('btnCloseIndustryPicker');
        if (btnChangeIndustry && picker) {
            btnChangeIndustry.hidden = false;
            btnChangeIndustry.addEventListener('click', () => {
                picker.hidden = !picker.hidden;
                btnChangeIndustry.setAttribute('aria-expanded', String(!picker.hidden));
                if (btnCloseIndustryPicker) btnCloseIndustryPicker.hidden = picker.hidden;
                if (!picker.hidden) renderIndustryPicker();
            });
        }
        if (btnCloseIndustryPicker && picker) {
            btnCloseIndustryPicker.addEventListener('click', () => {
                picker.hidden = true;
                if (btnChangeIndustry) btnChangeIndustry.setAttribute('aria-expanded', 'false');
            });
        }
        document.getElementById('btnStartBlankCanvas')?.addEventListener('click', () => {
            if (hasExistingStudioContent()) {
                syncBlankCanvasVisibility();
                window.showToast('Trang đã có nội dung nên không thể xóa trắng từ mục đổi ngành.', 'warn');
                return;
            }
            if (picker) picker.hidden = true;
            if (btnChangeIndustry) btnChangeIndustry.setAttribute('aria-expanded', 'false');
            window.BestSellStore.update(st => {
                if (!st.studioPages) st.studioPages = {};
                st.studioPages[currentPage] = [];
            });
            selectedBlockId = null;
            renderStudio();
            window.showToast('Đã sẵn sàng trang trắng. Bạn có thể thêm khối từ cột bên trái bất cứ lúc nào.');
        });
        document.addEventListener('click', async (ev) => {
            const pickBtn = ev.target.closest?.('[data-b-pick-ind]');
            if (!pickBtn) return;
            const ind = pickBtn.getAttribute('data-b-pick-ind');
            await saveStoreIndustryPreference(ind);
            const ribbonEl = document.getElementById('templateRibbonCard');
            if (ribbonEl) ribbonEl.hidden = false;
            toggleTemplateRibbon(true);
            ribbonEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });

        function getActiveTemplate() {
            return activeTemplateId ? (TPL_LIB?.getById(activeTemplateId) || null) : null;
        }

        function toggleTemplateRibbon(forceOpen) {
            const card = document.getElementById('templateRibbonCard');
            const btn = document.getElementById('btnToggleTplRibbon');
            if (!card || !btn) return;
            const willCollapse = typeof forceOpen === 'boolean' ? !forceOpen : !card.classList.contains('collapsed');
            card.classList.toggle('collapsed', willCollapse);
            btn.innerHTML = willCollapse
                ? '<i class="fa-solid fa-chevron-down"></i> Mở kho mẫu'
                : '<i class="fa-solid fa-chevron-up"></i> Thu gọn';
            if (!willCollapse) requestAnimationFrame(updateTplStripArrows);
        }

        function setTemplateIndustry(ind, pulseRibbon) {
            selectedTemplateIndustry = ind || 'all';
            renderTemplateRibbon();
            renderBlockSuggestions();
            if (pulseRibbon) {
                toggleTemplateRibbon(true);
                const card = document.getElementById('templateRibbonCard');
                if (card) {
                    card.classList.remove('highlight-pulse');
                    void card.offsetWidth;
                    card.classList.add('highlight-pulse');
                    setTimeout(() => card.classList.remove('highlight-pulse'), 1400);
                }
            }
            document.querySelectorAll('[data-prompt-ind]').forEach(btn => {
                const match = btn.getAttribute('data-prompt-ind') === selectedTemplateIndustry;
                btn.className = match ? 'btn btn-primary btn-xs' : 'btn btn-secondary btn-xs';
            });
        }

        function renderTemplateRibbon() {
            if (!TPL_LIB) return;
            const filterHost = document.getElementById('tplIndustryFilter');
            const cardsHost = document.getElementById('tplRibbonCards');
            const countEl = document.getElementById('tplRibbonCount');
            const q = (document.getElementById('tplRibbonSearch')?.value || '').trim().toLocaleLowerCase('vi');

            filterHost.innerHTML = TPL_LIB.INDUSTRIES.map(ind => {
                const count = getVisibleTemplatesForIndustry(ind.key).length;
                const active = selectedTemplateIndustry === ind.key;
                return `
                    <button type="button" role="tab" aria-selected="${active}" class="tpl-filter-chip ${active ? 'active' : ''}" data-b-tpl-ind="${escapeStudioText(ind.key)}">
                        <i class="fa-solid ${ind.icon}"></i>
                        <span>${escapeStudioText(ind.label)}</span>
                        <span class="chip-count">(${count})</span>
                    </button>
                `;
            }).join('');

            const baseList = getVisibleTemplatesForIndustry(selectedTemplateIndustry);
            const filtered = q ? baseList.filter(t => {
                const hay = (t.name + ' ' + t.tag + ' ' + t.industryLabel + ' ' + t.highlights.join(' ')).toLocaleLowerCase('vi');
                return hay.includes(q);
            }) : baseList;

            const indObj = TPL_LIB.INDUSTRIES.find(i => i.key === selectedTemplateIndustry);
            if (countEl) {
                countEl.textContent = selectedTemplateIndustry === 'all'
                    ? `${filtered.length} mẫu đa ngành · bấm để áp dụng ngay`
                    : `${filtered.length} mẫu ${indObj?.label || ''} · bấm để áp dụng ngay`;
            }

            cardsHost.innerHTML = filtered.length ? filtered.map(tpl => {
                const isActive = tpl.id === activeTemplateId;
                const wasPicked = !isActive && pickedTemplateIds.has(tpl.id);
                const stateClass = isActive ? 'active' : (wasPicked ? 'was-picked' : '');
                const statusPill = isActive
                    ? '<span class="tpl-card-active-pill"><i class="fa-solid fa-check"></i> Đang dùng</span>'
                    : (wasPicked ? '<span class="tpl-card-picked-pill"><i class="fa-solid fa-check"></i> Đã chọn</span>' : '');
                const applyText = isActive ? 'Áp dụng lại' : (wasPicked ? 'Chọn lại mẫu' : 'Áp dụng mẫu');
                return `
                    <article class="tpl-card ${stateClass}">
                        <div class="tpl-card-thumb">
                            <img src="${escapeStudioText(tpl.thumb)}" alt="${escapeStudioText(tpl.name)}" loading="lazy">
                            <span class="tpl-card-badge">${escapeStudioText(tpl.industryLabel)}</span>
                            ${statusPill}
                            <div class="tpl-card-palette" title="Bảng màu thương hiệu">
                                ${tpl.palette.map(c => `<span style="background:${escapeStudioText(c)};"></span>`).join('')}
                            </div>
                        </div>
                        <div class="tpl-card-body">
                            <div class="tpl-card-name">${escapeStudioText(tpl.name)}</div>
                            <div class="tpl-card-tag">${escapeStudioText(tpl.tag)}</div>
                            <div class="tpl-card-chips">
                                ${tpl.highlights.slice(0, 2).map(h => `<span>${escapeStudioText(h)}</span>`).join('')}
                            </div>
                            <div class="tpl-card-actions">
                                <button type="button" class="btn ${isActive || wasPicked ? 'btn-secondary' : 'btn-primary'} btn-xs btn-apply" data-b-apply-tpl="${escapeStudioText(tpl.id)}">
                                    <i class="fa-solid ${isActive || wasPicked ? 'fa-rotate-right' : 'fa-wand-magic-sparkles'}"></i> ${applyText}
                                </button>
                                <button type="button" class="btn btn-secondary btn-xs" data-b-preview-tpl="${escapeStudioText(tpl.id)}" title="Xem trang demo thật ngay trong khung thiết kế">
                                    <i class="fa-solid fa-eye"></i> Xem thật
                                </button>
                            </div>
                        </div>
                    </article>
                `;
            }).join('') : '<div class="muted-text" style="padding:14px;">Không có mẫu nào khớp từ khóa tìm kiếm.</div>';
            cardsHost.scrollLeft = 0;
            requestAnimationFrame(updateTplStripArrows);
        }

        function updateTplStripArrows() {
            const body = document.getElementById('tplRibbonBody');
            const strip = document.getElementById('tplRibbonCards');
            if (!body || !strip) return;
            const maxScroll = strip.scrollWidth - strip.clientWidth;
            body.classList.toggle('can-scroll-left', strip.scrollLeft > 6);
            body.classList.toggle('can-scroll-right', maxScroll > 6 && strip.scrollLeft < maxScroll - 6);
        }

        function scrollTemplateStrip(dir) {
            const strip = document.getElementById('tplRibbonCards');
            if (!strip) return;
            const step = Math.max(540, Math.round(strip.clientWidth * 0.78));
            strip.scrollBy({ left: dir * step, behavior: 'smooth' });
        }

        window.addEventListener('resize', updateTplStripArrows);

        // ==========================================
        // QUẢN LÝ BẢN SAO LƯU & KHÔI PHỤC PHIÊN BẢN
        // ==========================================
        async function createStudioBackup(triggerType, label) {
            const storeId = getStoreId();
            const blocks = getBlocks();
            if (!Array.isArray(blocks) || !blocks.length) return null;
            const backupLabel = label || ('Bản sao lưu ' + new Date().toLocaleTimeString('vi-VN'));
            const backupId = 'bk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);

            let serverId = null;
            // 2. Đồng bộ lên máy chủ VPS
            try {
                const token = localStorage.getItem('bestsell_token') || localStorage.getItem('token') || localStorage.getItem('bestsell_session');
                const headers = { 'Content-Type': 'application/json' };
                if (token) headers['Authorization'] = 'Bearer ' + token;
                const response = await fetch('/api/studio/backups/' + currentPage + '?storeId=' + encodeURIComponent(storeId), {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers,
                    body: JSON.stringify({
                        blocks,
                        trigger_type: triggerType || 'manual',
                        label: backupLabel
                    })
                });
                const result = await response.json();
                if (response.ok && result.ok && result.id) serverId = result.id;
            } catch (e) {
                console.warn('[Backup] Error sending backup to server:', e);
            }

            try {
                const localKey = 'bestsell_backups_' + storeId;
                const list = JSON.parse(localStorage.getItem(localKey) || '[]');
                list.unshift({
                    id: serverId || backupId,
                    store_id: storeId,
                    page_key: currentPage,
                    trigger_type: triggerType || 'manual',
                    label: backupLabel,
                    blocks: blocks,
                    created_at: new Date().toISOString()
                });
                if (list.length > 20) list.length = 20;
                localStorage.setItem(localKey, JSON.stringify(list));
            } catch (e) {
                console.warn('[Backup] Error saving local backup:', e);
            }

            return serverId;
        }

        async function openStudioBackupsModal() {
            const modal = document.getElementById('studioBackupsModal');
            if (modal) modal.classList.add('open');
            await renderBackupsList();
        }

        function closeStudioBackupsModal() {
            const modal = document.getElementById('studioBackupsModal');
            if (modal) modal.classList.remove('open');
        }

        async function renderBackupsList() {
            const container = document.getElementById('backupsListContainer');
            if (!container) return;
            container.innerHTML = '<div style="text-align:center;padding:20px;color:#94a3b8;"><i class="fa-solid fa-spinner fa-spin"></i> Đang tải danh sách bản sao lưu…</div>';

            const storeId = getStoreId();
            let allBackups = [];

            // Tải từ server
            try {
                const res = await fetch('/api/studio/backups/' + currentPage + '?storeId=' + encodeURIComponent(storeId), {
                    credentials: 'same-origin'
                });
                if (res.ok) {
                    const data = await res.json();
                    if (Array.isArray(data.backups)) allBackups = data.backups;
                }
            } catch (e) {}

            // Gộp với bản lưu local
            try {
                const localKey = 'bestsell_backups_' + storeId;
                const localList = JSON.parse(localStorage.getItem(localKey) || '[]');
                localList.forEach(lb => {
                    if (lb.page_key === currentPage && !allBackups.some(b => b.id === lb.id)) {
                        allBackups.push(lb);
                    }
                });
            } catch (e) {}

            allBackups.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

            if (!allBackups.length) {
                container.innerHTML = `
                    <div style="text-align:center;padding:30px 20px;color:#64748b;">
                        <i class="fa-solid fa-box-archive" style="font-size:2rem;color:#cbd5e1;margin-bottom:10px;"></i>
                        <p style="font-weight:600;margin:0 0 4px;">Chưa có bản sao lưu nào</p>
                        <p style="font-size:0.78rem;margin:0;">Hệ thống sẽ tự động sao lưu mỗi khi bạn đổi mẫu hoặc bạn có thể bấm "Tạo bản sao lưu ngay" ở trên.</p>
                    </div>
                `;
                return;
            }

            const triggerBadges = {
                template_change: '<span class="pill" style="background:#fef3c7;color:#92400e;font-size:0.7rem;"><i class="fa-solid fa-wand-magic-sparkles"></i> Trước khi đổi mẫu</span>',
                manual: '<span class="pill" style="background:#e0f2fe;color:#0369a1;font-size:0.7rem;"><i class="fa-solid fa-user"></i> Thủ công</span>',
                pre_publish: '<span class="pill" style="background:#dcfce7;color:#15803d;font-size:0.7rem;"><i class="fa-solid fa-cloud-arrow-up"></i> Trước xuất bản</span>'
            };

            container.innerHTML = allBackups.map(b => {
                const timeStr = new Date(b.created_at).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
                const badge = triggerBadges[b.trigger_type] || '<span class="pill pill-neutral" style="font-size:0.7rem;">Sao lưu</span>';
                return `
                    <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;transition:border-color 0.15s ease;">
                        <div style="display:flex;flex-direction:column;gap:3px;">
                            <div style="display:flex;align-items:center;gap:8px;">
                                <span style="font-weight:700;font-size:0.86rem;color:#0f172a;">${escapeStudioText(b.label)}</span>
                                ${badge}
                            </div>
                            <span style="font-size:0.74rem;color:#64748b;"><i class="fa-regular fa-clock"></i> ${timeStr}</span>
                        </div>
                        <button type="button" class="btn btn-secondary btn-sm" data-b-act="restore-backup" data-b-bid="${escapeStudioText(b.id)}" style="font-size:0.78rem;font-weight:600;color:#2563eb;border-color:#bfdbfe;">
                            <i class="fa-solid fa-rotate-left"></i> Khôi phục bản này
                        </button>
                    </div>
                `;
            }).join('');
        }

        async function restoreStudioBackup(backupId) {
            if (!confirm('Bạn có chắc muốn khôi phục về bản sao lưu này? Mọi khối giao diện sẽ quay lại thời điểm sao lưu đó.')) {
                return;
            }
            const storeId = getStoreId();
            let restoredBlocks = null;

            // 1. Thử khôi phục từ server
            try {
                const token = localStorage.getItem('bestsell_token') || localStorage.getItem('token') || localStorage.getItem('bestsell_session');
                const headers = { 'Content-Type': 'application/json' };
                if (token) headers['Authorization'] = 'Bearer ' + token;
                const res = await fetch('/api/studio/backups/' + currentPage + '/restore?storeId=' + encodeURIComponent(storeId), {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers,
                    body: JSON.stringify({ backupId })
                });
                if (res.ok) {
                    const data = await res.json();
                    if (data.blocks && Array.isArray(data.blocks)) {
                        restoredBlocks = data.blocks;
                    }
                }
            } catch (e) {
                console.warn('[Backup] Error restoring from server:', e);
            }

            // 2. Fallback khôi phục từ local
            if (!restoredBlocks) {
                try {
                    const localKey = 'bestsell_backups_' + storeId;
                    const list = JSON.parse(localStorage.getItem(localKey) || '[]');
                    const found = list.find(b => b.id === backupId);
                    if (found && Array.isArray(found.blocks)) {
                        restoredBlocks = found.blocks;
                    }
                } catch (e) {}
            }

            if (!restoredBlocks) {
                window.showToast('Không tìm thấy nội dung bản sao lưu để khôi phục.', 'warn');
                return;
            }

            // Cập nhật store & UI
            window.BestSellStore.update(st => {
                if (!st.studioPages) st.studioPages = {};
                st.studioPages[currentPage] = restoredBlocks;
            });
            markStudioDirty();
            try {
                localStorage.setItem('bestsell_builder_draft_' + storeId + '_' + currentPage, JSON.stringify(restoredBlocks));
            } catch {}

            selectedBlockId = restoredBlocks[0]?.id || null;
            syncActiveTemplateFromBlocks(restoredBlocks);
            renderTemplateRibbon();
            renderStudio();
            closeStudioBackupsModal();
            window.showToast('✅ Đã khôi phục bản sao lưu thành công!');
        }


        function previewTemplateChange(tpl) {
            const dialog = document.createElement('dialog');
            dialog.className = 'template-preview-dialog';
            const heading = document.createElement('h2');
            heading.textContent = tpl.name;
            const image = document.createElement('img');
            image.src = tpl.thumb;
            image.alt = tpl.name;
            image.style.maxWidth = 'min(70vw, 480px)';
            const actions = document.createElement('div');
            const demo = document.createElement('a');
            demo.href = tpl.demoUrl;
            demo.target = '_blank';
            demo.rel = 'noopener';
            demo.textContent = 'Xem trang mẫu';
            const cancel = document.createElement('button');
            cancel.textContent = 'Giữ giao diện hiện tại';
            cancel.onclick = () => dialog.close();
            const next = document.createElement('button');
            next.textContent = 'Chọn mẫu này';
            next.onclick = () => dialog.close('apply');
            demo.className = cancel.className = 'btn btn-secondary';
            next.className = 'btn btn-primary';
            actions.append(demo, cancel, next);
            dialog.append(heading, image, actions);
            document.body.append(dialog);
            dialog.showModal();
            cancel.focus();
            return new Promise(resolve => dialog.addEventListener('close', () => {
                dialog.remove();
                resolve(dialog.returnValue === 'apply');
            }, { once: true }));
        }

        let draftVerified = false;
        let loadedUserContent = false;
        async function applyStudioTemplate(tplId, customPrompt, silent, initializing = false) {
            if (!draftVerified) {
                window.showToast('Chưa xác minh được bản nháp. Hãy tải lại trang trước khi đổi mẫu.');
                return;
            }
            const tpl = TPL_LIB?.getById(tplId);
            if (!tpl) return;

            const prevBlocks = getBlocks();
            const protectedPage = siteStatus.hasData || siteStatus.isLive || loadedUserContent || (!initializing && prevBlocks.length > 0);
            if (protectedPage) {
                if (!await previewTemplateChange(tpl)) return;
                if (!confirm('Áp dụng mẫu "' + tpl.name + '" sẽ thay nội dung trang đang chỉnh sửa. Tiếp tục tạo bản sao lưu trên máy chủ?')) return;
                const saved = await createStudioBackup('template_change', 'Trước khi đổi sang mẫu ' + tpl.name);
                if (!saved) {
                    window.showToast('Chưa sao lưu được trên máy chủ. Trang hiện tại được giữ nguyên.');
                    return;
                }
            }

            activeTemplateId = tpl.id;
            pickedTemplateIds.add(tpl.id);
            activeDemoUrl = tpl.demoUrl;
            activeDomain = getTenantDomain() || tpl.domain;
            const demoLink = document.getElementById('btnOpenFullDemo');
            if (demoLink) demoLink.href = tpl.demoUrl;

            const newBlocks = TPL_LIB.cloneTemplateBlocks(tpl, customPrompt);

            // Kế thừa thông minh: Giữ lại Tên shop, Hotline nếu đã có
            const oldHeader = prevBlocks.find(b => b.type === 'header');
            const newHeader = newBlocks.find(b => b.type === 'header');
            if (oldHeader && newHeader) {
                if (oldHeader.heading && !oldHeader.heading.includes('Mộc Vị') && !oldHeader.heading.includes('THE HORIZON')) {
                    newHeader.heading = oldHeader.heading;
                }
                if (oldHeader.subtitle && oldHeader.subtitle.includes('0903')) {
                    newHeader.subtitle = oldHeader.subtitle;
                }
            }

            window.BestSellStore.update(st => {
                if (!st.studioPages) st.studioPages = {};
                st.studioPages[currentPage] = newBlocks;
            });
            markStudioDirty();
            try {
                localStorage.setItem('bestsell_builder_draft_' + getStoreId() + '_' + currentPage, JSON.stringify(newBlocks));
            } catch {}

            if (!customPrompt) {
                builderPrompt.value = tpl.prompt;
            }
            selectedBlockId = newBlocks[1]?.id || newBlocks[0]?.id || null;
            canvasViewMode = 'edit';
            syncCanvasViewModeButtons();

            const pendingEl = document.getElementById('promptPendingNotice');
            if (pendingEl) pendingEl.style.display = 'none';

            renderTemplateRibbon();
            renderStudio();
            if (!silent) {
                window.showToast(`Đã áp dụng mẫu "${tpl.name}" — bấm vào từng khối để chỉnh sửa!`);
            }
        }

        function previewTemplateLive(tplId) {
            const tpl = TPL_LIB?.getById(tplId);
            if (!tpl) return;
            activeTemplateId = tpl.id;
            pickedTemplateIds.add(tpl.id);
            activeDemoUrl = tpl.demoUrl;
            activeDomain = getTenantDomain() || tpl.domain;
            const demoLink = document.getElementById('btnOpenFullDemo');
            if (demoLink) demoLink.href = tpl.demoUrl;

            // Giữ nguyên bản thiết kế người dùng đang làm dở, chỉ bật chế độ xem iframe demo
            canvasViewMode = 'demo';
            syncCanvasViewModeButtons();
            renderTemplateRibbon();
            renderStudio();
            document.getElementById('studioCanvasShell')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            window.showToast(`Đang xem trang demo thật: ${tpl.name} — Bấm "Quay lại chỉnh sửa" để tiếp tục làm trang của bạn.`);
        }

        function syncCanvasViewModeButtons() {
            document.getElementById('modeVisualEdit')?.classList.toggle('active', canvasViewMode === 'edit');
            document.getElementById('modeLiveDemo')?.classList.toggle('active', canvasViewMode === 'demo');
        }

        function setCanvasViewMode(mode, btn) {
            canvasViewMode = mode;
            syncCanvasViewModeButtons();
            renderStudio();
        }

        function addBlockFromPreset(presetKey) {
            const tplAccent = getActiveTemplate()?.accent || '#2563eb';
            const blk = TPL_LIB?.buildBlockFromPreset(presetKey, tplAccent);
            if (!blk) return;
            blk.cta = String(blk.cta ?? '');
            window.BestSellStore.update(st => {
                if (!st.studioPages[currentPage]) st.studioPages[currentPage] = [];
                const list = st.studioPages[currentPage];
                if (list.some(existing => existing.id === blk.id)) {
                    blk.id = `${blk.id}_${Math.random().toString(36).slice(2, 6)}`;
                }
                // Insert before footer if footer exists so page flow stays natural
                const footerIdx = list.findIndex(b => b.type === 'footer');
                if (footerIdx >= 0) list.splice(footerIdx, 0, blk);
                else list.push(blk);
            });
            markStudioDirty();
            selectedBlockId = blk.id;
            canvasViewMode = 'edit';
            syncCanvasViewModeButtons();
            renderStudio();
            window.showToast(`Đã thêm khối "${blk.name}" vào trang!`);
            setTimeout(() => {
                document.querySelector(`.canvas-block.selected`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 60);
        }

        function renderBlockSuggestions() {
            if (!TPL_LIB) return;
            const promptInd = TPL_LIB.detectIndustryFromPrompt(builderPrompt.value);
            const activeInd = selectedTemplateIndustry !== 'all'
                ? selectedTemplateIndustry
                : (promptInd !== 'all' ? promptInd : (getActiveTemplate()?.industry || 'all'));
            const keys = TPL_LIB.INDUSTRY_SUGGESTED_KEYS[activeInd] || TPL_LIB.INDUSTRY_SUGGESTED_KEYS.all;

            suggestionsHost.replaceChildren();
            for (const key of keys) {
                const preset = TPL_LIB.BLOCK_PRESETS[key];
                if (!preset) continue;
                const count = countBlockTypeOnPage(preset.type);
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'btn btn-secondary btn-sm' + (count > 0 ? ' is-picked' : '');
                button.title = count > 0
                    ? `Đã có ${count} khối "${preset.name}" trên trang — bấm để thêm tiếp`
                    : `Thêm khối "${preset.name}" vào trang`;
                const icon = document.createElement('i');
                icon.className = 'fa-solid ' + (preset.icon || 'fa-cubes');
                icon.style.color = count > 0 ? '#64748b' : 'var(--primary-accent)';
                icon.setAttribute('aria-hidden', 'true');
                const label = document.createElement('span');
                label.textContent = preset.name;
                button.append(icon, label);
                if (count > 0) {
                    const pill = document.createElement('span');
                    pill.className = 'picked-count-pill';
                    pill.textContent = `✓ ×${count}`;
                    button.append(pill);
                }
                const plus = document.createElement('i');
                plus.className = 'fa-solid fa-plus';
                plus.style.fontSize = '0.72rem';
                plus.style.opacity = '0.7';
                plus.setAttribute('aria-hidden', 'true');
                button.append(plus);
                button.addEventListener('click', () => addBlockFromPreset(key));
                suggestionsHost.append(button);
            }
        }

        builderPrompt.addEventListener('input', () => {
            renderBlockSuggestions();
            const detected = TPL_LIB?.detectIndustryFromPrompt(builderPrompt.value);
            if (detected && detected !== 'all' && detected !== selectedTemplateIndustry) {
                setTemplateIndustry(detected, false);
            }
        });

        function getBlocks() {
            const st = window.BestSellStore.get();
            return (st.studioPages && st.studioPages[currentPage]) ? st.studioPages[currentPage] : [];
        }

        function switchStudioPage(pageKey) {
            currentPage = pageKey;
            studioFeedback.textContent = '';
            checkStudioDraft();
            selectedBlockId = null;
            renderStudio();
        }

        let currentVpMode = 'desktop';
        let currentFitMode = 'edit';

        function setStudioVp(mode, btn) {
            currentVpMode = mode;
            document.querySelectorAll('#vpDesktop, #vpTablet, #vpMobile').forEach(b => b.classList.remove('active'));
            if (btn) {
                btn.classList.add('active');
            } else {
                const map = { desktop: 'vpDesktop', tablet: 'vpTablet', mobile: 'vpMobile' };
                const el = document.getElementById(map[mode] || 'vpDesktop');
                if (el) el.classList.add('active');
            }
            applyStudioViewport();
        }

        function setStudioFitMode(fitMode, btn) {
            currentFitMode = fitMode;
            document.querySelectorAll('#vpFitEdit, #vpFitScale, #vpFitScroll').forEach(b => b.classList.remove('active'));
            if (btn) {
                btn.classList.add('active');
            } else {
                const map = { edit: 'vpFitEdit', fit: 'vpFitScale', scroll: 'vpFitScroll' };
                const el = document.getElementById(map[fitMode] || 'vpFitScale');
                if (el) el.classList.add('active');
            }
            applyStudioViewport();
        }

        function applyStudioViewport() {
            const paper = document.getElementById('studioPaper');
            const viewport = document.getElementById('studioPaperViewport');
            const shell = document.getElementById('studioCanvasShell');
            const statusBadge = document.getElementById('vpStatusBadge');
            const scaleBadge = document.getElementById('vpScaleBadge');
            if (!paper || !viewport || !shell) return;

            const targetW = currentVpMode === 'mobile' ? 390 : (currentVpMode === 'tablet' ? 768 : 1440);

            paper.style.width = targetW + 'px';
            paper.style.maxWidth = 'none';
            paper.style.transform = 'none';
            paper.dataset.selectedMode = currentVpMode;
            paper.dataset.layoutWidth = targetW;

            const shellComputed = window.getComputedStyle(shell);
            const padX = (parseFloat(shellComputed.paddingLeft) || 0) + (parseFloat(shellComputed.paddingRight) || 0);
            const availableW = Math.max(240, shell.clientWidth - padX);

            if (currentFitMode === 'edit') {
                const editWidth = Math.min(availableW, targetW);
                paper.style.width = editWidth + 'px';
                paper.dataset.layoutWidth = editWidth;
                paper.dataset.layoutCompact = editWidth < 760 ? 'true' : 'false';
                viewport.style.display = 'flex';
                viewport.style.justifyContent = 'center';
                viewport.style.width = editWidth + 'px';
                viewport.style.height = 'auto';
                viewport.style.overflow = 'visible';
                shell.style.overflowX = 'hidden';
                if (statusBadge) statusBadge.textContent = canvasViewMode === 'demo' ? 'Trang demo thật' : 'Thiết kế trực quan';
                if (scaleBadge) scaleBadge.textContent = editWidth + 'px · 100%';
            } else if (currentFitMode === 'fit' && availableW < targetW) {
                paper.dataset.layoutCompact = 'false';
                const unscaledH = paper.offsetHeight || 680;
                const scale = availableW / targetW;
                paper.style.transformOrigin = 'top left';
                paper.style.transform = 'scale(' + scale + ')';
                viewport.style.display = 'block';
                viewport.style.width = availableW + 'px';
                viewport.style.height = Math.ceil(unscaledH * scale) + 'px';
                viewport.style.overflow = 'hidden';
                shell.style.overflowX = 'hidden';

                if (statusBadge) statusBadge.textContent = 'Trang thu nhỏ: ' + targetW + 'px';
                if (scaleBadge) scaleBadge.textContent = 'Thu nhỏ ' + Math.round(scale * 100) + '%';
            } else if (currentFitMode === 'fit' && availableW >= targetW) {
                paper.dataset.layoutCompact = targetW < 760 ? 'true' : 'false';
                paper.style.transformOrigin = 'top center';
                paper.style.transform = 'none';
                viewport.style.display = 'flex';
                viewport.style.justifyContent = 'center';
                viewport.style.width = targetW + 'px';
                viewport.style.height = 'auto';
                viewport.style.overflow = 'visible';
                shell.style.overflowX = 'hidden';

                if (statusBadge) statusBadge.textContent = 'Bố cục: ' + targetW + 'px';
                if (scaleBadge) scaleBadge.textContent = '100% (' + targetW + 'px)';
            } else {
                paper.dataset.layoutCompact = targetW < 760 ? 'true' : 'false';
                paper.style.transformOrigin = 'top center';
                paper.style.transform = 'none';
                viewport.style.display = 'block';
                viewport.style.width = targetW + 'px';
                viewport.style.height = 'auto';
                viewport.style.overflow = 'visible';
                shell.style.overflowX = 'auto';

                if (statusBadge) statusBadge.textContent = 'Bố cục: ' + targetW + 'px';
                if (scaleBadge) scaleBadge.textContent = 'Cuộn 100% (' + targetW + 'px)';
            }
        }

        window.addEventListener('resize', applyStudioViewport);

        function switchLeftTab(tab, btn) {
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('#left-ai, #left-layers, #left-blocks, #left-copilot').forEach(p => p.classList.remove('active'));
            btn.classList.add('active');
            document.getElementById('left-' + tab).classList.add('active');
        }

        function renderBlockInnerHtml(b) {
            const dark = isDarkHex(b.bg);
            const accent = b.accent || getActiveTemplate()?.accent || '#2563eb';
            const textColor = dark ? '#ffffff' : '#0f172a';
            const subColor = dark ? '#cbd5e1' : '#475569';
            const eyebrowStyle = dark
                ? `background:rgba(255,255,255,0.14);color:#fde68a;border:1px solid rgba(255,255,255,0.22);`
                : `background:${accent}18;color:${accent};border:1px solid ${accent}33;`;

            if (b.type === 'header') {
                const navLinks = String(b.subtitle || 'Trang chủ • Giới thiệu • Sản phẩm • Liên hệ')
                    .split(/[•|,]/)
                    .map(s => s.trim())
                    .filter(Boolean)
                    .slice(0, 6);
                return `
                    <div class="ws-site-inner ws-nav-row" style="color:${textColor};">
                        <div class="ws-nav-brand">
                            <span class="ws-nav-brand-dot" style="background:${accent};">${escapeStudioText((b.heading || 'B').trim().charAt(0).toUpperCase())}</span>
                            <span>${escapeStudioText(b.heading)}</span>
                        </div>
                        <div class="ws-nav-links">
                            ${navLinks.map(l => `<span>${escapeStudioText(l)}</span>`).join('')}
                        </div>
                        ${b.cta ? `<span class="ws-btn-primary" style="background:${accent};padding:6px 12px;font-size:0.74rem;">${escapeStudioText(b.cta)}</span>` : ''}
                    </div>
                `;
            }

            if (b.type === 'hero') {
                const hasImg = Boolean(b.image);
                const heroText = hasImg || dark ? '#ffffff' : '#0f172a';
                const heroBadge = b.badge || 'TRANG CHÍNH THỨC · CHUẨN THƯƠNG HIỆU';
                const metrics = Array.isArray(b.metrics) ? b.metrics : [];
                return `
                    <div class="ws-hero-banner" style="padding:${b.pad} 26px;color:${heroText};">
                        ${hasImg ? `<img class="ws-hero-bg" src="${escapeStudioText(b.image)}" alt="${escapeStudioText(b.heading)}"><div class="ws-hero-scrim"></div>` : ''}
                        <div class="ws-site-inner ws-hero-content">
                            <div class="ws-eyebrow" style="${hasImg || dark ? 'background:rgba(255,255,255,0.14);color:#fde68a;border:1px solid rgba(255,255,255,0.25);' : eyebrowStyle}">
                                <i class="fa-solid fa-sparkles"></i> ${escapeStudioText(heroBadge)}
                            </div>
                            <h3 class="ws-hero-title">${escapeStudioText(b.heading)}</h3>
                            <p class="ws-hero-sub">${escapeStudioText(b.subtitle)}</p>
                            <div class="ws-hero-actions">
                                ${b.cta ? `<span class="ws-btn-primary" style="background:${accent};">${escapeStudioText(b.cta)} <i class="fa-solid fa-arrow-right"></i></span>` : ''}
                                ${b.secondaryCta ? `<span class="ws-btn-ghost" style="${hasImg || dark ? '' : 'color:#0f172a;border-color:#cbd5e1;background:#ffffff;'}">${escapeStudioText(b.secondaryCta)}</span>` : ''}
                            </div>
                            ${metrics.length ? `
                                <div class="ws-metrics-strip">
                                    ${metrics.map(m => `
                                        <div>
                                            <div class="ws-metric-val">${escapeStudioText(m.v)}</div>
                                            <div class="ws-metric-lbl">${escapeStudioText(m.l)}</div>
                                        </div>
                                    `).join('')}
                                </div>
                            ` : ''}
                        </div>
                    </div>
                `;
            }

            if (b.type === 'ecommerce') {
                const items = Array.isArray(b.items) && b.items.length ? b.items : [
                    { title: 'Sản phẩm / Căn hộ nổi bật 01', price: 'Liên hệ báo giá', meta: 'Thông số chi tiết & chính sách ưu đãi', tag: 'Nổi bật', image: b.image || 'assets/images/re_mega_condo_balcony_view.jpg', cta: b.cta || 'Xem chi tiết' },
                    { title: 'Sản phẩm / Căn hộ nổi bật 02', price: 'Ưu đãi tháng này', meta: 'Sẵn sàng trải nghiệm & giao nhận nhanh', tag: 'Ưa chuộng', image: 'assets/images/re_ext_2br_isometric_layout.jpg', cta: b.cta || 'Xem chi tiết' },
                    { title: 'Sản phẩm / Căn hộ nổi bật 03', price: 'Phiên bản cao cấp', meta: 'Bảo hành & hỗ trợ trực tiếp 1-1', tag: 'Mới nhất', image: 'assets/images/re_pro_3br_isometric_layout.jpg', cta: b.cta || 'Xem chi tiết' }
                ];
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-card-grid-3">
                            ${items.map(it => `
                                <div class="ws-listing-card">
                                    <div class="ws-listing-media">
                                        <img src="${escapeStudioText(it.image || 'assets/images/tpl_re_6_hero.jpg')}" alt="${escapeStudioText(it.title)}">
                                        ${it.tag ? `<span class="ws-listing-tag" style="background:${accent};">${escapeStudioText(it.tag)}</span>` : ''}
                                    </div>
                                    <div class="ws-listing-body">
                                        <div class="ws-listing-title">${escapeStudioText(it.title)}</div>
                                        <div class="ws-listing-price" style="color:${accent};">${escapeStudioText(it.price)}</div>
                                        <div class="ws-listing-meta">${escapeStudioText(it.meta)}</div>
                                        <div class="ws-listing-cta" style="color:${accent};">${escapeStudioText(it.cta || b.cta || 'Xem chi tiết')} <i class="fa-solid fa-chevron-right" style="font-size:0.65rem;"></i></div>
                                    </div>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;
            }

            if (b.type === 'features') {
                const fallbackParts = String(b.subtitle || '').split('•').map(s => s.trim()).filter(Boolean);
                const items = Array.isArray(b.items) && b.items.length ? b.items
                    : (fallbackParts.length >= 2 ? fallbackParts.slice(0, 4).map((p, idx) => ({
                        icon: ['fa-star', 'fa-shield-halved', 'fa-bolt', 'fa-award'][idx % 4],
                        title: p,
                        desc: 'Tiêu chuẩn chất lượng được thiết kế riêng cho trải nghiệm khách hàng.'
                    })) : [
                        { icon: 'fa-star', title: 'Thiết kế tối ưu chuyển đổi', desc: 'Bố cục rõ ràng giúp khách nắm ngay giá trị nổi bật trong 5 giây đầu.' },
                        { icon: 'fa-shield-halved', title: 'Thông tin minh bạch', desc: 'Hiển thị đầy đủ chính sách, bảng giá và hình ảnh thực tế sắc nét.' },
                        { icon: 'fa-bolt', title: 'Tải nhanh trên di động', desc: 'Trải nghiệm mượt mà trên cả điện thoại, máy tính bảng và màn hình lớn.' },
                        { icon: 'fa-headset', title: 'Kết nối tư vấn trực tiếp', desc: 'Khách để lại thông tin được đồng bộ ngay vào hộp Lead của cửa hàng.' }
                    ]);
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="${items.length === 2 ? 'ws-card-grid-2' : items.length === 3 ? 'ws-card-grid-3' : 'ws-card-grid-4'}" style="${items.length <= 3 ? `display:grid;grid-template-columns:repeat(${items.length}, 1fr);gap:16px;` : ''}">
                            ${items.map(it => `
                                <div class="ws-feat-card">
                                    <span class="ws-feat-icon" style="background:${accent};"><i class="fa-solid ${escapeStudioText(it.icon || 'fa-check')}"></i></span>
                                    <h4>${escapeStudioText(it.title)}</h4>
                                    <p>${escapeStudioText(it.desc)}</p>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;
            }

            if (b.type === 'gallery') {
                const nb = normalizeMediaBlock(b);
                const items = nb.items;
                const cats = Array.from(new Set(items.map(it => it.category).filter(Boolean)));
                const activeCat = (nb.activeCategory && nb.activeCategory !== 'all' && cats.includes(nb.activeCategory)) ? nb.activeCategory : 'all';
                const filtered = activeCat === 'all' ? items : items.filter(it => it.category === activeCat);
                const bid = escapeStudioText(b.id);
                const cardsHtml = filtered.map((it, idx) => `
                    <div class="ws-gallery-card" role="button" tabindex="0" data-b-stop="1" data-b-open-lb="${bid}:${idx}">
                        <img src="${escapeStudioText(it.image)}" alt="${escapeStudioText(it.title)}" loading="lazy">
                        <span class="ws-gallery-badge">${escapeStudioText(it.category)}</span>
                        <span class="ws-gallery-zoom" aria-hidden="true"><i class="fa-solid fa-magnifying-glass-plus"></i></span>
                        <div class="ws-gallery-cap">${escapeStudioText(it.title)}</div>
                    </div>
                `).join('');
                const bodyHtml = nb.layout === 'masonry'
                    ? `<div class="ws-gallery-masonry">${cardsHtml}</div>`
                    : (nb.layout === 'carousel'
                        ? `<div class="ws-gallery-carousel-wrap">
                               <div class="ws-carousel-nav">
                                   <button type="button" class="ws-carousel-btn" aria-label="Cuộn ảnh sang trái" data-b-stop="1" data-b-gal-scroll="${bid}:-1"><i class="fa-solid fa-chevron-left"></i></button>
                                   <button type="button" class="ws-carousel-btn" aria-label="Cuộn ảnh sang phải" data-b-stop="1" data-b-gal-scroll="${bid}:1"><i class="fa-solid fa-chevron-right"></i></button>
                               </div>
                               <div class="ws-gallery-carousel" data-carousel-id="${bid}">${cardsHtml}</div>
                           </div>`
                        : `<div class="ws-card-grid-3">${cardsHtml}</div>`);
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        ${cats.length > 1 ? `
                            <div class="ws-media-filter-bar" role="tablist" aria-label="Nhóm thư viện ảnh">
                                <button type="button" role="tab" aria-selected="${activeCat === 'all'}" class="ws-media-chip ${activeCat === 'all' ? 'active' : ''}" data-b-stop="1" data-b-gal-cat="${bid}" data-b-gal-cat-val="all">Tất cả (${items.length})</button>
                                ${cats.map(cat => `<button type="button" role="tab" aria-selected="${activeCat === cat}" class="ws-media-chip ${activeCat === cat ? 'active' : ''}" data-b-stop="1" data-b-gal-cat="${bid}" data-b-gal-cat-val="${escapeStudioText(cat)}">${escapeStudioText(cat)}</button>`).join('')}
                            </div>
                        ` : ''}
                        ${bodyHtml}
                        ${b.cta ? `<div style="margin-top:14px;"><span class="ws-btn-primary" style="background:${accent};">${escapeStudioText(b.cta)}</span></div>` : ''}
                    </div>
                `;
            }

            if (b.type === 'video_gallery') {
                const nb = normalizeMediaBlock(b);
                const vids = nb.videos;
                const activeIdx = Math.max(0, Math.min(vids.length - 1, nb.activeVideoIdx));
                const mainVid = vids[activeIdx];
                const bid = escapeStudioText(b.id);
                const mainCheck = sanitizeVideoOrMp4(mainVid.url);
                const renderVideoActionRow = (vc) => {
                    if (!vc.ok) return `<span style="font-size:0.7rem;font-weight:700;color:#dc2626;">Nguồn ngoài danh sách cho phép</span>`;
                    if (vc.mode === 'mp4' && !vc.isExternal) {
                        return `<span style="font-size:0.7rem;font-weight:700;color:#15803d;">MP4 nội bộ · Phát trực tiếp (hợp lệ CSP)</span>`;
                    }
                    return `<a href="${escapeStudioText(vc.safeUrl)}" target="_blank" rel="noopener noreferrer" data-b-stop="1" class="btn btn-secondary btn-xs" style="align-self:flex-start;margin-top:4px;"><i class="fa-solid fa-arrow-up-right-from-square"></i> Mở ở trang nguồn (${escapeStudioText(vc.host)})</a>`;
                };
                const contentHtml = nb.layout === 'grid'
                    ? `<div class="ws-video-grid-2">
                        ${vids.map((v, i) => {
                            const vc = sanitizeVideoOrMp4(v.url);
                            return `
                                <article class="ws-video-card" data-b-stop="1" data-b-play-bid="${bid}" data-b-play-kind="video_gallery" data-b-play-idx="${i}">
                                    <div class="ws-video-poster">
                                        <img src="${escapeStudioText(v.poster)}" alt="${escapeStudioText(v.title)}" loading="lazy">
                                        <button type="button" class="ws-video-play" aria-label="Xem video ${escapeStudioText(v.title)}"><i class="fa-solid fa-play"></i></button>
                                        ${v.duration ? `<span class="ws-video-dur">${escapeStudioText(v.duration)}</span>` : ''}
                                    </div>
                                    <div class="ws-video-meta">
                                        <span style="font-size:0.68rem;font-weight:700;color:${accent};">${escapeStudioText(v.category)} · ${vc.ok ? escapeStudioText(vc.host) : 'URL cần kiểm tra'}</span>
                                        <strong style="font-size:0.86rem;line-height:1.35;">${escapeStudioText(v.title)}</strong>
                                        ${renderVideoActionRow(vc)}
                                    </div>
                                </article>
                            `;
                        }).join('')}
                    </div>`
                    : `<div class="ws-video-featured-grid">
                        <article class="ws-video-card" data-b-stop="1" data-b-play-bid="${bid}" data-b-play-kind="video_gallery" data-b-play-idx="${activeIdx}">
                            <div class="ws-video-poster">
                                <img src="${escapeStudioText(mainVid.poster)}" alt="${escapeStudioText(mainVid.title)}" loading="lazy">
                                <button type="button" class="ws-video-play" aria-label="Xem video chính"><i class="fa-solid fa-play"></i></button>
                                ${mainVid.duration ? `<span class="ws-video-dur">${escapeStudioText(mainVid.duration)}</span>` : ''}
                            </div>
                            <div class="ws-video-meta">
                                <span style="font-size:0.7rem;font-weight:700;color:${accent};">${escapeStudioText(mainVid.category)} · ${mainCheck.ok ? (mainCheck.isExternal ? 'Nguồn ngoài (mở tại trang nguồn theo CSP)' : 'MP4 nội bộ') : 'Chặn host ngoài danh sách'}</span>
                                <strong style="font-size:0.94rem;line-height:1.35;">${escapeStudioText(mainVid.title)}</strong>
                                ${renderVideoActionRow(mainCheck)}
                            </div>
                        </article>
                        <div class="ws-video-list">
                            ${vids.map((v, i) => `
                                <button type="button" class="ws-video-list-item ${i === activeIdx ? 'active' : ''}" data-b-stop="1" data-b-vid-feat="${bid}:${i}">
                                    <div class="ws-video-list-thumb">
                                        <img src="${escapeStudioText(v.poster)}" alt="${escapeStudioText(v.title)}" loading="lazy">
                                        ${v.duration ? `<span class="ws-video-dur" style="bottom:3px;right:3px;font-size:0.62rem;">${escapeStudioText(v.duration)}</span>` : ''}
                                    </div>
                                    <div style="min-width:0;flex:1;">
                                        <div style="font-size:0.68rem;font-weight:700;color:${accent};">${escapeStudioText(v.category)}</div>
                                        <div style="font-size:0.78rem;font-weight:700;line-height:1.35;">${escapeStudioText(v.title)}</div>
                                    </div>
                                </button>
                            `).join('')}
                        </div>
                    </div>`;
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        ${contentHtml}
                    </div>
                `;
            }

            if (b.type === 'short_video') {
                const nb = normalizeMediaBlock(b);
                const bid = escapeStudioText(b.id);
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-shorts-rail" aria-label="Danh sách video ngắn 9:16">
                            ${nb.shorts.map((s, i) => {
                                const sc = sanitizeVideoOrMp4(s.url);
                                const ctaCheck = sanitizeMediaUrl(s.ctaUrl, 'link');
                                const ctaHref = ctaCheck.ok ? ctaCheck.safeUrl : '#form';
                                return `
                                    <article class="ws-short-card">
                                        <div class="ws-short-poster" role="button" tabindex="0" data-b-stop="1" data-b-play-bid="${bid}" data-b-play-kind="short_video" data-b-play-idx="${i}">
                                            <img src="${escapeStudioText(s.poster)}" alt="${escapeStudioText(s.title)}" loading="lazy">
                                            <span class="ws-gallery-badge">${escapeStudioText(s.tag)}</span>
                                            ${s.duration ? `<span class="ws-video-dur">${escapeStudioText(s.duration)}</span>` : ''}
                                            <button type="button" class="ws-video-play" style="width:44px;height:44px;font-size:0.92rem;" aria-label="Xem clip ${escapeStudioText(s.title)}"><i class="fa-solid fa-play"></i></button>
                                            <div class="ws-short-overlay">
                                                <strong style="font-size:0.78rem;line-height:1.3;display:block;">${escapeStudioText(s.title)}</strong>
                                                ${sc.ok && sc.isExternal ? `<a href="${escapeStudioText(sc.safeUrl)}" target="_blank" rel="noopener noreferrer" data-b-stop="1" style="display:inline-flex;align-items:center;gap:4px;margin-top:5px;font-size:0.66rem;font-weight:700;color:#93c5fd;text-decoration:none;"><i class="fa-solid fa-arrow-up-right-from-square"></i> Mở ở trang nguồn</a>` : ''}
                                            </div>
                                        </div>
                                        <a class="ws-short-cta" href="${escapeStudioText(ctaHref)}" data-b-stop="1" data-b-sim-cta="1">
                                            <span>${escapeStudioText(s.ctaText)}</span>
                                            <i class="fa-solid fa-arrow-right" style="color:${accent};"></i>
                                        </a>
                                    </article>
                                `;
                            }).join('')}
                        </div>
                    </div>
                `;
            }

            if (b.type === 'document_library') {
                const nb = normalizeMediaBlock(b);
                const bid = escapeStudioText(b.id);
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-doc-grid">
                            ${nb.documents.map((d, i) => {
                                const dc = sanitizeMediaUrl(d.url, 'pdf');
                                const fmt = detectDocumentFormat(d.url, d.fileType);
                                const metaLine = d.fileSize ? `${fmt.fullLabel} · ${d.fileSize}` : fmt.fullLabel;
                                return `
                                    <article class="ws-doc-card">
                                        <div class="ws-doc-head">
                                            <span class="ws-doc-icon" aria-hidden="true" style="${fmt.isSampleImage ? 'background:rgba(37,99,235,0.12);color:#1d4ed8;' : ''}"><i class="fa-solid ${fmt.icon}"></i></span>
                                            <div style="min-width:0;flex:1;">
                                                <strong style="font-size:0.86rem;line-height:1.35;display:block;">${escapeStudioText(d.title)}</strong>
                                                <span style="font-size:0.7rem;color:#64748b;font-weight:700;">${escapeStudioText(metaLine)}</span>
                                            </div>
                                        </div>
                                        ${d.desc ? `<p style="margin:0;font-size:0.76rem;color:#475569;line-height:1.45;">${escapeStudioText(d.desc)}</p>` : ''}
                                        <div class="ws-doc-actions">
                                            <button type="button" class="btn btn-secondary btn-xs" data-b-stop="1" data-b-doc-prev="${bid}:${i}"><i class="fa-solid fa-eye"></i> ${escapeStudioText(fmt.viewBtn)}</button>
                                            ${dc.ok && !nb.leadGateEnabled
                                                ? `<a class="btn btn-primary btn-xs" href="${escapeStudioText(dc.safeUrl)}" target="_blank" rel="noopener noreferrer" download data-b-stop="1"><i class="fa-solid fa-download"></i> ${escapeStudioText(fmt.dlBtn)}</a>`
                                                : `<button type="button" class="btn btn-primary btn-xs" data-b-stop="1" data-b-doc-prev="${bid}:${i}"><i class="fa-solid fa-lock"></i> ${nb.leadGateEnabled ? 'Nhận file (Mô phỏng)' : escapeStudioText(fmt.dlBtn)}</button>`}
                                        </div>
                                    </article>
                                `;
                            }).join('')}
                        </div>
                        ${nb.leadGateEnabled ? `<div class="ws-doc-gate-note"><i class="fa-solid fa-circle-info"></i> <strong>Tùy chọn cổng nhận file (Mô phỏng cục bộ):</strong> Chưa có backend thu Lead nên không gửi hay lưu số điện thoại/email thật.</div>` : ''}
                    </div>
                `;
            }

            if (b.type === 'virtual_tour_360') {
                const nb = normalizeMediaBlock(b);
                const bid = escapeStudioText(b.id);
                const activeIdx = Math.max(0, Math.min(nb.scenes.length - 1, nb.activeSceneIdx));
                const sc = nb.scenes[activeIdx];
                const scCheck = sanitizeMediaUrl(sc.embedUrl, 'embed_tour');
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-media-filter-bar" role="tablist" aria-label="Chọn không gian Tour 360">
                            ${nb.scenes.map((item, i) => `<button type="button" role="tab" aria-selected="${i === activeIdx}" class="ws-media-chip ${i === activeIdx ? 'active' : ''}" data-b-stop="1" data-b-tour-scene="${bid}:${i}">${escapeStudioText(item.label)}</button>`).join('')}
                        </div>
                        <div class="ws-tour-stage">
                            <img src="${escapeStudioText(sc.previewImage)}" alt="${escapeStudioText(sc.label)}" loading="lazy">
                            <div class="ws-tour-hud">
                                <span class="ws-tour-badge"><i class="fa-solid fa-vr-cardboard"></i> ${escapeStudioText(sc.tag)} · ${scCheck.ok ? escapeStudioText(scCheck.host) : 'Nguồn cần allowlist HTTPS'}</span>
                                <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:10px;flex-wrap:wrap;">
                                    <div>
                                        <div style="font-size:1rem;font-weight:800;">${escapeStudioText(sc.label)}</div>
                                        <div style="font-size:0.74rem;opacity:0.86;">${scCheck.ok ? 'Tôn trọng CSP hiện hành (default-src \'self\') — mở trực tiếp tại trang nguồn thay vì khung nhúng trống' : 'URL ngoài danh sách host HTTPS cho phép'}</div>
                                    </div>
                                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                                        ${scCheck.ok
                                            ? `<a class="ws-btn-primary" href="${escapeStudioText(scCheck.safeUrl)}" target="_blank" rel="noopener noreferrer" style="background:${accent};text-decoration:none;" data-b-stop="1"><i class="fa-solid fa-arrow-up-right-from-square"></i> Mở ở trang nguồn (${escapeStudioText(scCheck.host)})</a>`
                                            : `<span class="ws-btn-primary" style="background:#dc2626;opacity:0.9;">Nguồn không hợp lệ</span>`}
                                        <button type="button" class="btn btn-secondary btn-xs" style="background:rgba(15,23,42,0.78);color:#fff;border-color:rgba(255,255,255,0.28);" data-b-stop="1" data-b-play-bid="${bid}" data-b-play-kind="virtual_tour_360" data-b-play-idx="${activeIdx}">
                                            <i class="fa-solid fa-expand"></i> Xem chi tiết
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                `;
            }

            if (b.type === 'before_after') {
                const nb = normalizeMediaBlock(b);
                const bid = escapeStudioText(b.id);
                const activeIdx = Math.max(0, Math.min(nb.pairs.length - 1, nb.activePairIdx));
                const pr = nb.pairs[activeIdx];
                const split = pr.split;
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        ${nb.pairs.length > 1 ? `
                            <div class="ws-media-filter-bar" role="tablist" aria-label="Chọn cặp so sánh Trước / Sau">
                                ${nb.pairs.map((pItem, i) => `<button type="button" role="tab" aria-selected="${i === activeIdx}" class="ws-media-chip ${i === activeIdx ? 'active' : ''}" data-b-stop="1" data-b-ba-pair="${bid}:${i}">${escapeStudioText(pItem.title)}</button>`).join('')}
                            </div>
                        ` : ''}
                        <div class="ws-ba-stage" data-ba-block="${bid}">
                            <img class="ws-ba-img" src="${escapeStudioText(pr.afterImage)}" alt="${escapeStudioText(pr.afterLabel)}" loading="lazy">
                            <div class="ws-ba-before-wrap" data-ba-before="${bid}" style="clip-path:inset(0 ${100 - split}% 0 0);">
                                <img class="ws-ba-img" src="${escapeStudioText(pr.beforeImage)}" alt="${escapeStudioText(pr.beforeLabel)}" loading="lazy">
                            </div>
                            <div class="ws-ba-divider" data-ba-divider="${bid}" style="left:${split}%;">
                                <span class="ws-ba-knob" aria-hidden="true"><i class="fa-solid fa-arrows-left-right"></i></span>
                            </div>
                            <span class="ws-ba-tag left">${escapeStudioText(pr.beforeLabel)}</span>
                            <span class="ws-ba-tag right">${escapeStudioText(pr.afterLabel)}</span>
                        </div>
                        <div style="display:flex;align-items:center;gap:10px;margin-top:8px;" data-b-stop="1">
                            <label for="baRange_${bid}" style="font-size:0.74rem;font-weight:700;white-space:nowrap;">Tỷ lệ so sánh (<span data-ba-pct="${bid}">${split}%</span>):</label>
                            <input id="baRange_${bid}" type="range" min="5" max="95" value="${split}" class="ws-ba-range" aria-label="Kéo so sánh Trước và Sau (${escapeStudioText(pr.title)})" data-b-ba-split="${bid}">
                        </div>
                    </div>
                `;
            }

            if (b.type === 'stats') {
                const metrics = Array.isArray(b.metrics) && b.metrics.length ? b.metrics : [
                    { v: '100%', l: 'Pháp lý & quy trình minh bạch' },
                    { v: '24/7', l: 'Đội ngũ tư vấn đồng hành' },
                    { v: '4.9 ★', l: 'Đánh giá từ khách hàng' },
                    { v: '15 Phút', l: 'Phản hồi báo giá chi tiết' }
                ];
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        ${b.image ? `<img src="${escapeStudioText(b.image)}" alt="${escapeStudioText(b.heading)}" style="width:100%;height:190px;object-fit:cover;border-radius:10px;margin-bottom:14px;display:block;">` : ''}
                        <div class="${metrics.length === 2 ? 'ws-card-grid-2' : metrics.length === 3 ? 'ws-card-grid-3' : 'ws-card-grid-4'}" style="${metrics.length > 0 && metrics.length <= 3 ? `display:grid;grid-template-columns:repeat(${metrics.length}, 1fr);gap:16px;` : ''}">
                            ${metrics.map(m => `
                                <div class="ws-feat-card" style="text-align:center;">
                                    <div style="font-size:1.3rem;font-weight:900;color:${accent};margin-bottom:4px;">${escapeStudioText(m.v)}</div>
                                    <div style="font-size:0.74rem;color:#475569;font-weight:600;">${escapeStudioText(m.l)}</div>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;
            }

            if (b.type === 'pricing') {
                const items = Array.isArray(b.items) && b.items.length ? b.items : [
                    { title: 'Gói Cơ bản', price: '990.000đ', meta: 'Đầy đủ tính năng khởi tạo nhanh', tag: 'Tiết kiệm', cta: 'Chọn gói' },
                    { title: 'Gói Chuyên nghiệp', price: '2.490.000đ', meta: 'Ưu tiên hỗ trợ & tùy biến thương hiệu', tag: 'Khuyên dùng', cta: 'Đăng ký ngay' },
                    { title: 'Gói Doanh nghiệp', price: 'Liên hệ', meta: 'Giải pháp may đo riêng theo quy mô', tag: 'Enterprise', cta: 'Nhận báo giá' }
                ];
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-card-grid-3">
                            ${items.map((it, idx) => `
                                <div class="ws-pricing-card" style="${idx === 1 ? `border-color:${accent};box-shadow:0 10px 24px rgba(15,23,42,0.1);` : ''}">
                                    ${it.tag ? `<span class="ws-eyebrow" style="margin:0;align-self:flex-start;background:${accent}18;color:${accent};">${escapeStudioText(it.tag)}</span>` : ''}
                                    <div style="font-size:0.9rem;font-weight:800;">${escapeStudioText(it.title)}</div>
                                    <div style="font-size:1.25rem;font-weight:900;color:${accent};">${escapeStudioText(it.price)}</div>
                                    <div style="font-size:0.76rem;color:#475569;line-height:1.45;flex:1;">${escapeStudioText(it.meta)}</div>
                                    <span class="ws-btn-primary" style="background:${idx === 1 ? accent : '#0f172a'};justify-content:center;margin-top:6px;">${escapeStudioText(it.cta || b.cta || 'Chọn gói')}</span>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;
            }

            if (b.type === 'form') {
                const bullets = Array.isArray(b.bullets) && b.bullets.length ? b.bullets : [
                    'Tư vấn trực tiếp 1-1 bởi chuyên viên phụ trách',
                    'Nhận bảng giá & ưu đãi chi tiết trong 15 phút',
                    'Bảo mật tuyệt đối thông tin khách hàng'
                ];
                const fields = Array.isArray(b.fields) && b.fields.length ? b.fields : [
                    'Họ và tên của bạn',
                    'Số điện thoại / Zalo liên hệ',
                    'Nhu cầu quan tâm'
                ];
                return `
                    <div class="ws-site-inner ws-form-split" style="color:${textColor};">
                        <div>
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3 style="margin:0 0 8px;font-size:clamp(1.2rem, 2.2vw, 1.65rem);font-weight:800;line-height:1.25;">${escapeStudioText(b.heading)}</h3>
                            <p style="margin:0;font-size:0.84rem;color:${subColor};line-height:1.6;">${escapeStudioText(b.subtitle)}</p>
                            <ul class="ws-bullet-list">
                                ${bullets.map(bl => `<li><i class="fa-solid fa-circle-check" style="color:${accent};margin-top:3px;"></i><span>${escapeStudioText(bl)}</span></li>`).join('')}
                            </ul>
                        </div>
                        <div class="ws-form-box">
                            <div style="font-size:0.84rem;font-weight:800;">Điền thông tin nhận ưu đãi</div>
                            ${fields.map(f => `<div class="ws-mock-input">${escapeStudioText(f)}</div>`).join('')}
                            <span class="ws-btn-primary" style="background:${accent};justify-content:center;">${escapeStudioText(b.cta || 'Gửi thông tin ngay')}</span>
                        </div>
                    </div>
                `;
            }

            if (b.type === 'faq') {
                const qs = String(b.subtitle || '').split('•').map(s => s.trim()).filter(Boolean);
                const list = qs.length >= 2 ? qs : [
                    'Chính sách giá và ưu đãi thanh toán hiện tại áp dụng đến khi nào?',
                    'Tôi có thể đặt lịch xem thực tế / nhận mẫu thử trước khi quyết định không?',
                    'Quy trình hỗ trợ, bảo hành và xuất hóa đơn được thực hiện như thế nào?'
                ];
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            <h3>${escapeStudioText(b.heading)}</h3>
                        </div>
                        <div style="display:grid;gap:8px;">
                            ${list.map(q => `
                                <div style="padding:11px 14px;border-radius:9px;background:${dark ? 'rgba(255,255,255,0.08)' : '#f8fafc'};border:1px solid ${dark ? 'rgba(255,255,255,0.16)' : '#e2e8f0'};display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:0.82rem;font-weight:700;">
                                    <span>${escapeStudioText(q)}</span>
                                    <i class="fa-solid fa-chevron-down" style="color:${accent};font-size:0.72rem;"></i>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;
            }

            if (b.type === 'loan') {
                const def = b.loanDefaults || { priceBillion: 4.85, downPercent: 30, ratePercent: 7.5, years: 20 };
                const st = blockUiState.get(b.id) || { ...def, loanPercent: 100 - (def.downPercent || 30), method: 'reducing' };
                const price = Math.max(1, Number(st.priceBillion) || def.priceBillion || 4.85);
                const loanPct = Math.min(80, Math.max(30, Number(st.loanPercent ?? (100 - (st.downPercent ?? def.downPercent ?? 30)))));
                const rateYr = Math.min(20, Math.max(0, Number(st.ratePercent ?? def.ratePercent ?? 7.5)));
                const yrs = Math.min(30, Math.max(5, Number(st.years) || def.years || 20));
                const method = st.method || 'reducing';
                const loanAmt = price * (loanPct / 100);
                const ownAmt = price - loanAmt;
                const months = yrs * 12;
                const r = (rateYr / 100) / 12;
                const avgPrincipalM = (loanAmt * 1000) / months;
                let monthlyMain = avgPrincipalM;
                let monthlySub = `Lãi suất 0% • trả gốc đều ${months} tháng`;
                let totalInterestB = 0;
                if (r > 0) {
                    if (method === 'reducing') {
                        monthlyMain = avgPrincipalM + (loanAmt * 1000) * r;
                        const lastM = avgPrincipalM + avgPrincipalM * r;
                        monthlySub = `Tháng đầu • giảm dần còn ${lastM.toFixed(1).replace('.', ',')} triệu ở tháng cuối`;
                        totalInterestB = (loanAmt * r * (months + 1)) / 2;
                    } else {
                        const factor = Math.pow(1 + r, months);
                        monthlyMain = (loanAmt * 1000) * (r * factor) / (factor - 1);
                        monthlySub = `Trả góp đều cố định trong ${yrs} năm (${months} kỳ)`;
                        totalInterestB = ((monthlyMain * months) / 1000) - loanAmt;
                    }
                }
                const resultBg = dark ? '#1e293b' : (getActiveTemplate()?.palette?.[0] || '#0f2440');
                const bid = escapeStudioText(b.id);
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}"><i class="fa-solid fa-calculator"></i> ${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-loan-grid">
                            <div class="ws-loan-controls" data-b-stop="1">
                                <div class="ws-loan-slider-group">
                                    <div class="ws-loan-slider-head">
                                        <span>Giá trị bất động sản (tỷ VNĐ)</span>
                                        <strong id="loan_price_lbl_${bid}" style="color:${accent};">${price.toFixed(1).replace('.', ',')} tỷ VNĐ</strong>
                                    </div>
                                    <input type="range" min="1" max="50" step="0.1" value="${price.toFixed(1)}" style="accent-color:${accent};" data-b-loan-bid="${bid}" data-b-loan-key="priceBillion">
                                    <div class="ws-loan-scale"><span>1 tỷ</span><span>25 tỷ</span><span>50 tỷ</span></div>
                                </div>
                                <div class="ws-loan-slider-group">
                                    <div class="ws-loan-slider-head">
                                        <span>Tỷ lệ vay ngân hàng (%)</span>
                                        <strong id="loan_ratio_lbl_${bid}" style="color:${accent};">${loanPct}% (Trả trước ${100 - loanPct}%)</strong>
                                    </div>
                                    <input type="range" min="30" max="80" step="5" value="${loanPct}" style="accent-color:${accent};" data-b-loan-bid="${bid}" data-b-loan-key="loanPercent">
                                    <div class="ws-loan-scale"><span>Vay 30%</span><span>55%</span><span>Vay 80%</span></div>
                                </div>
                                <div class="ws-loan-subgrid">
                                    <div class="ws-loan-field">
                                        <label>Thời hạn vay (năm)</label>
                                        <select data-b-loan-bid="${bid}" data-b-loan-key="years">
                                            ${[5, 10, 15, 20, 25, 30].map(y => `<option value="${y}"${y === yrs ? ' selected' : ''}>${y} năm</option>`).join('')}
                                        </select>
                                    </div>
                                    <div class="ws-loan-field">
                                        <label>Lãi suất (%/năm)</label>
                                        <input type="number" step="0.1" min="0" max="20" value="${rateYr.toFixed(1)}" data-b-loan-bid="${bid}" data-b-loan-key="ratePercent">
                                    </div>
                                    <div class="ws-loan-field ws-loan-field-full">
                                        <label>Phương thức trả nợ</label>
                                        <select data-b-loan-bid="${bid}" data-b-loan-key="method">
                                            <option value="reducing"${method === 'reducing' ? ' selected' : ''}>Dư nợ giảm dần (phổ biến nhất)</option>
                                            <option value="equal"${method === 'equal' ? ' selected' : ''}>Trả góp đều hàng tháng</option>
                                        </select>
                                    </div>
                                </div>
                            </div>
                            <div class="ws-loan-result" style="background:${resultBg};">
                                <div>
                                    <div style="font-size:0.7rem;text-transform:uppercase;letter-spacing:0.06em;opacity:0.8;">Kết quả dự tính hàng tháng</div>
                                    <div class="ws-loan-monthly" id="loan_monthly_${bid}" style="color:${accent};">${monthlyMain.toFixed(1).replace('.', ',')} triệu / tháng</div>
                                    <div id="loan_monthly_sub_${bid}" style="font-size:0.72rem;color:rgba(255,255,255,0.78);margin-top:3px;">${monthlySub}</div>
                                </div>
                                <div class="ws-loan-kpi-grid">
                                    <div class="ws-loan-kpi"><span>Vốn tự có ban đầu</span><strong id="loan_own_${bid}">${ownAmt.toFixed(2).replace('.', ',')} tỷ</strong></div>
                                    <div class="ws-loan-kpi"><span>Số tiền ngân hàng vay</span><strong id="loan_amt_${bid}">${loanAmt.toFixed(2).replace('.', ',')} tỷ</strong></div>
                                    <div class="ws-loan-kpi"><span>Gốc trả hàng tháng (TB)</span><strong id="loan_prin_${bid}">${avgPrincipalM.toFixed(1).replace('.', ',')} tr</strong></div>
                                    <div class="ws-loan-kpi"><span>Tổng lãi dự kiến</span><strong id="loan_int_${bid}">${Math.max(0, totalInterestB).toFixed(2).replace('.', ',')} tỷ</strong></div>
                                </div>
                                ${b.cta ? `<span class="ws-btn-primary" style="background:${accent};justify-content:center;">${escapeStudioText(b.cta)}</span>` : ''}
                            </div>
                        </div>
                    </div>
                `;
            }

            if (b.type === 'floorplan') {
                const plans = Array.isArray(b.plans) && b.plans.length ? b.plans : (TPL_LIB?.BLOCK_PRESETS?.floorplan?.plans || []);
                const activeIdx = Math.min(plans.length - 1, Math.max(0, blockUiState.get(b.id)?.planIdx || 0));
                const cur = plans[activeIdx] || plans[0];
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}"><i class="fa-solid fa-layer-group"></i> ${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-fp-tabs" data-b-stop="1">
                            ${plans.map((p, i) => `
                                <button type="button" class="ws-fp-tab ${i === activeIdx ? 'active' : ''}" style="${i === activeIdx ? `background:${accent};` : ''}" data-b-stop="1" data-b-fp-tab="${escapeStudioText(b.id)}:${i}">${escapeStudioText(p.label)}</button>
                            `).join('')}
                        </div>
                        ${cur ? `
                            <div class="ws-fp-grid">
                                <img class="ws-fp-img" src="${escapeStudioText(cur.image)}" alt="${escapeStudioText(cur.title)}">
                                <div style="display:flex;flex-direction:column;gap:8px;">
                                    <span class="ws-eyebrow" style="margin:0;align-self:flex-start;${eyebrowStyle}">${escapeStudioText(cur.area)}</span>
                                    <h4 style="margin:0;font-size:1.05rem;font-weight:800;">${escapeStudioText(cur.title)}</h4>
                                    <div style="font-size:1.18rem;font-weight:900;color:${accent};">${escapeStudioText(cur.price)}</div>
                                    <p style="margin:0;font-size:0.8rem;color:${subColor};line-height:1.5;">${escapeStudioText(cur.specs)}</p>
                                    ${b.cta ? `<span class="ws-btn-primary" style="background:${accent};align-self:flex-start;margin-top:4px;">${escapeStudioText(b.cta)}</span>` : ''}
                                </div>
                            </div>
                        ` : ''}
                    </div>
                `;
            }

            if (b.type === 'location') {
                const distances = Array.isArray(b.distances) && b.distances.length ? b.distances : (TPL_LIB?.BLOCK_PRESETS?.location?.distances || []);
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}"><i class="fa-solid fa-location-dot"></i> ${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-fp-grid">
                            <img class="ws-fp-img" src="${escapeStudioText(b.image || 'assets/images/re_mega_condo_location_skyline.jpg')}" alt="${escapeStudioText(b.heading)}">
                            <div class="ws-dist-list">
                                ${distances.map(d => `
                                    <div class="ws-dist-row">
                                        <span class="ws-dist-badge" style="background:${accent};">${escapeStudioText(d.time)}</span>
                                        <span style="font-weight:700;">${escapeStudioText(d.place)}</span>
                                    </div>
                                `).join('')}
                            </div>
                        </div>
                    </div>
                `;
            }

            if (b.type === 'api_code') {
                const snippets = Array.isArray(b.snippets) && b.snippets.length ? b.snippets : (TPL_LIB?.BLOCK_PRESETS?.api_code?.snippets || []);
                const activeIdx = Math.min(snippets.length - 1, Math.max(0, blockUiState.get(b.id)?.codeIdx || 0));
                const cur = snippets[activeIdx] || snippets[0];
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}"><i class="fa-solid fa-code"></i> ${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-code-box" data-b-stop="1">
                            <div class="ws-code-tabs">
                                ${snippets.map((s, i) => `
                                    <button type="button" class="ws-code-tab ${i === activeIdx ? 'active' : ''}" style="${i === activeIdx ? `background:${accent};` : ''}" data-b-stop="1" data-b-code-tab="${escapeStudioText(b.id)}:${i}">${escapeStudioText(s.label)}</button>
                                `).join('')}
                            </div>
                            <pre class="ws-code-pre">${escapeStudioText(cur?.code || '')}</pre>
                        </div>
                    </div>
                `;
            }

            if (b.type === 'booking') {
                const slots = Array.isArray(b.slots) && b.slots.length ? b.slots : ['09:30', '11:00', '13:30', '15:00', '16:30', '18:30'];
                const pickedSlot = blockUiState.get(b.id)?.slot || slots[1];
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}"><i class="fa-solid fa-calendar-check"></i> ${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div style="background:#ffffff;color:#0f172a;border:1px solid #e2e8f0;border-radius:12px;padding:14px;" data-b-stop="1">
                            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:0.78rem;font-weight:700;">
                                <span><i class="fa-solid fa-user-doctor" style="color:${accent};margin-right:5px;"></i>${escapeStudioText(b.specialist || 'Chuyên gia phụ trách 1-1')}</span>
                                <span style="color:${accent};">Đang chọn: ${escapeStudioText(pickedSlot)}</span>
                            </div>
                            <div class="ws-slot-grid">
                                ${slots.map(s => `
                                    <button type="button" class="ws-slot-btn ${s === pickedSlot ? 'active' : ''}" style="${s === pickedSlot ? `background:${accent};` : ''}" data-b-stop="1" data-b-book-bid="${escapeStudioText(b.id)}" data-b-book-slot="${escapeStudioText(s)}">${escapeStudioText(s)}</button>
                                `).join('')}
                            </div>
                            ${b.cta ? `<span class="ws-btn-primary" style="background:${accent};">${escapeStudioText(b.cta)} (${escapeStudioText(pickedSlot)})</span>` : ''}
                        </div>
                    </div>
                `;
            }

            if (b.type === 'case_study') {
                const cases = Array.isArray(b.cases) && b.cases.length ? b.cases : (TPL_LIB?.BLOCK_PRESETS?.case_study?.cases || []);
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}"><i class="fa-solid fa-award"></i> ${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-card-grid-3">
                            ${cases.map(c => `
                                <div class="ws-feat-card" style="display:flex;flex-direction:column;gap:6px;">
                                    <span class="ws-eyebrow" style="margin:0;align-self:flex-start;background:${accent}18;color:${accent};">${escapeStudioText(c.metric)}</span>
                                    <h4 style="margin:0;">${escapeStudioText(c.client)}</h4>
                                    <p style="margin:0;">${escapeStudioText(c.detail)}</p>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;
            }

            if (b.type === 'workflow') {
                const steps = Array.isArray(b.steps) && b.steps.length ? b.steps : (TPL_LIB?.BLOCK_PRESETS?.workflow?.steps || []);
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}"><i class="fa-solid fa-diagram-project"></i> ${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="${steps.length === 2 ? 'ws-card-grid-2' : steps.length === 3 ? 'ws-card-grid-3' : 'ws-card-grid-4'}" style="${steps.length > 0 && steps.length <= 3 ? `display:grid;grid-template-columns:repeat(${steps.length}, 1fr);gap:16px;` : ''}">
                            ${steps.map(s => `
                                <div class="ws-feat-card">
                                    <span class="ws-feat-icon" style="background:${accent};font-weight:900;font-size:0.78rem;">${escapeStudioText(s.step)}</span>
                                    <h4>${escapeStudioText(s.title)}</h4>
                                    <p>${escapeStudioText(s.desc)}</p>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;
            }

            if (b.type === 'testimonials') {
                const reviews = Array.isArray(b.reviews) && b.reviews.length ? b.reviews : (TPL_LIB?.BLOCK_PRESETS?.testimonials?.reviews || []);
                return `
                    <div class="ws-site-inner" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-quote-grid">
                            ${reviews.map(r => `
                                <div class="ws-feat-card" style="background:#ffffff;">
                                    <div style="color:#f59e0b;font-size:0.75rem;margin-bottom:6px;">★★★★★</div>
                                    <p style="font-size:0.8rem;color:#1e293b;margin-bottom:8px;">"${escapeStudioText(r.text)}"</p>
                                    <div style="font-size:0.74rem;font-weight:800;color:#0f172a;">${escapeStudioText(r.author)}</div>
                                    <div style="font-size:0.7rem;color:#64748b;">${escapeStudioText(r.role)}</div>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;
            }

            if (b.type === 'footer') {
                return `
                    <div class="ws-site-inner ws-footer-grid" style="color:${textColor};">
                        <div>
                            <div style="font-size:0.92rem;font-weight:900;letter-spacing:0.03em;margin-bottom:4px;">${escapeStudioText(b.heading)}</div>
                            <div style="font-size:0.76rem;color:${subColor};line-height:1.5;">${escapeStudioText(b.subtitle)}</div>
                        </div>
                        ${b.cta ? `<span class="ws-btn-primary" style="background:${accent};font-size:0.75rem;padding:7px 13px;">${escapeStudioText(b.cta)}</span>` : ''}
                    </div>
                `;
            }

            return `
                <div class="ws-site-inner" style="color:${textColor};">
                    ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                    <h3 style="font-size:1.3rem;font-weight:800;margin:0 0 8px;line-height:1.25;">${escapeStudioText(b.heading)}</h3>
                    <p style="font-size:0.86rem;color:${subColor};max-width:680px;margin:0 0 ${b.cta || b.image ? '14px' : '0'};line-height:1.55;">${escapeStudioText(b.subtitle)}</p>
                    ${b.image ? `<img src="${escapeStudioText(b.image)}" alt="${escapeStudioText(b.heading)}" style="width:100%;max-height:260px;object-fit:cover;border-radius:10px;margin-bottom:${b.cta ? '14px' : '0'};display:block;">` : ''}
                    ${b.cta ? `<span class="ws-btn-primary" style="background:${accent};">${escapeStudioText(b.cta)}</span>` : ''}
                </div>
            `;
        }

        function updateLoanCalc(blockId, field, rawVal) {
            const blk = getBlocks().find(b => b.id === blockId);
            const def = blk?.loanDefaults || { priceBillion: 4.85, downPercent: 30, ratePercent: 7.5, years: 20 };
            const st = blockUiState.get(blockId) || { ...def, loanPercent: 100 - (def.downPercent || 30), method: 'reducing' };
            if (field === 'method') {
                st.method = rawVal === 'equal' ? 'equal' : 'reducing';
            } else {
                const parsed = parseFloat(rawVal);
                if (!Number.isNaN(parsed)) st[field] = parsed;
            }
            blockUiState.set(blockId, st);

            const price = Math.max(1, Number(st.priceBillion) || def.priceBillion || 4.85);
            const loanPct = Math.min(80, Math.max(30, Number(st.loanPercent ?? (100 - (def.downPercent || 30)))));
            const rateYr = Math.min(20, Math.max(0, Number(st.ratePercent ?? def.ratePercent ?? 7.5)));
            const yrs = Math.min(30, Math.max(5, Number(st.years) || def.years || 20));
            const method = st.method || 'reducing';
            const loanAmt = price * (loanPct / 100);
            const ownAmt = price - loanAmt;
            const months = yrs * 12;
            const r = (rateYr / 100) / 12;
            const avgPrincipalM = (loanAmt * 1000) / months;

            let monthlyMain = avgPrincipalM;
            let monthlySub = `Lãi suất 0% • trả gốc đều ${months} tháng`;
            let totalInterestB = 0;
            if (r > 0) {
                if (method === 'reducing') {
                    monthlyMain = avgPrincipalM + (loanAmt * 1000) * r;
                    const lastM = avgPrincipalM + avgPrincipalM * r;
                    monthlySub = `Tháng đầu • giảm dần còn ${lastM.toFixed(1).replace('.', ',')} triệu ở tháng cuối`;
                    totalInterestB = (loanAmt * r * (months + 1)) / 2;
                } else {
                    const factor = Math.pow(1 + r, months);
                    monthlyMain = (loanAmt * 1000) * (r * factor) / (factor - 1);
                    monthlySub = `Trả góp đều cố định trong ${yrs} năm (${months} kỳ)`;
                    totalInterestB = ((monthlyMain * months) / 1000) - loanAmt;
                }
            }

            const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
            setText('loan_price_lbl_' + blockId, price.toFixed(1).replace('.', ',') + ' tỷ VNĐ');
            setText('loan_ratio_lbl_' + blockId, `${Math.round(loanPct)}% (Trả trước ${Math.round(100 - loanPct)}%)`);
            setText('loan_monthly_' + blockId, monthlyMain.toFixed(1).replace('.', ',') + ' triệu / tháng');
            setText('loan_monthly_sub_' + blockId, monthlySub);
            setText('loan_own_' + blockId, ownAmt.toFixed(2).replace('.', ',') + ' tỷ');
            setText('loan_amt_' + blockId, loanAmt.toFixed(2).replace('.', ',') + ' tỷ');
            setText('loan_prin_' + blockId, avgPrincipalM.toFixed(1).replace('.', ',') + ' tr');
            setText('loan_int_' + blockId, Math.max(0, totalInterestB).toFixed(2).replace('.', ',') + ' tỷ');
        }

        function switchFloorplanTab(blockId, idx) {
            const cur = blockUiState.get(blockId) || {};
            cur.planIdx = idx;
            blockUiState.set(blockId, cur);
            renderStudio();
        }

        function switchCodeTab(blockId, idx) {
            const cur = blockUiState.get(blockId) || {};
            cur.codeIdx = idx;
            blockUiState.set(blockId, cur);
            renderStudio();
        }

        function pickBookingSlot(blockId, slot) {
            const cur = blockUiState.get(blockId) || {};
            cur.slot = slot;
            blockUiState.set(blockId, cur);
            renderStudio();
        }

        const BUILDER_GUIDE_KEY = 'bestsell_builder_edit_guide_v1';
        let showEditGuide = true;
        try { showEditGuide = localStorage.getItem(BUILDER_GUIDE_KEY) !== 'done'; } catch {}
        let offscreenRaf = null;
        let pulseTimer = null;

        function dismissBuilderGuide(silent) {
            showEditGuide = false;
            try { localStorage.setItem(BUILDER_GUIDE_KEY, 'done'); } catch {}
            document.getElementById('propGuideStep2')?.classList.remove('visible');
            document.querySelectorAll('.studio-guide-pointer').forEach(el => el.remove());
            if (!silent) window.showToast?.('Đã tắt hướng dẫn. Bạn có thể bấm nút "Hướng dẫn" để xem lại bất cứ lúc nào.');
        }

        function replayBuilderGuide() {
            showEditGuide = true;
            try { localStorage.removeItem(BUILDER_GUIDE_KEY); } catch {}
            if (canvasViewMode !== 'edit') {
                canvasViewMode = 'edit';
                syncCanvasViewModeButtons();
            }
            renderStudio();
            scrollToBlock(selectedBlockId);
        }

        function scrollToBlock(id) {
            if (!id) return;
            const el = document.querySelector(`.canvas-block[data-block-id="${CSS.escape(id)}"]`);
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }

        function pulsePropsDrawer() {
            const drawer = document.getElementById('studioPropsDrawer');
            if (!drawer) return;
            drawer.scrollTo({ top: 0, behavior: 'smooth' });
            drawer.classList.remove('props-sync-pulse');
            void drawer.offsetWidth;
            drawer.classList.add('props-sync-pulse');
            clearTimeout(pulseTimer);
            pulseTimer = setTimeout(() => drawer.classList.remove('props-sync-pulse'), 680);
        }

        function updateOffscreenBlockNotice() {
            const notice = document.getElementById('propOffscreenNotice');
            if (!notice) return;
            if (canvasViewMode !== 'edit' || window.innerWidth <= 1120) {
                notice.classList.remove('visible');
                return;
            }
            const blocks = getBlocks();
            const selIdx = blocks.findIndex(b => b.id === selectedBlockId);
            const selEl = document.querySelector('.canvas-block.selected');
            if (!selEl || selIdx < 0) {
                notice.classList.remove('visible');
                return;
            }
            const rect = selEl.getBoundingClientRect();
            const vh = window.innerHeight;
            const isAbove = rect.bottom < 72;
            const isBelow = rect.top > vh - 72;
            if (!isAbove && !isBelow) {
                notice.classList.remove('visible');
                return;
            }
            const allEls = [...document.querySelectorAll('.canvas-block[data-block-id]')];
            const targetY = vh * 0.42;
            let bestEl = null;
            let bestDist = Infinity;
            allEls.forEach(el => {
                const r = el.getBoundingClientRect();
                if (r.bottom > 40 && r.top < vh - 40) {
                    const center = (Math.max(0, r.top) + Math.min(vh, r.bottom)) / 2;
                    const d = Math.abs(center - targetY);
                    if (d < bestDist) { bestDist = d; bestEl = el; }
                }
            });
            const dirLabel = isAbove ? 'khuất phía trên' : 'khuất phía dưới';
            const arrowIcon = isAbove ? '↑' : '↓';
            document.getElementById('propOffscreenText').innerHTML =
                `<strong>⚠ Đang sửa Khối #${selIdx + 1}</strong> (${dirLabel}).`;
            const btnBack = document.getElementById('btnScrollToSelected');
            btnBack.textContent = `${arrowIcon} Về Khối #${selIdx + 1}`;
            btnBack.onclick = () => scrollToBlock(selectedBlockId);

            const btnSwitch = document.getElementById('btnSwitchVisibleBlock');
            const visId = bestEl?.getAttribute('data-block-id');
            const visIdx = Number(bestEl?.getAttribute('data-block-index') || 0);
            if (visId && visId !== selectedBlockId && visIdx > 0) {
                btnSwitch.style.display = 'inline-block';
                btnSwitch.textContent = `Sửa Khối #${visIdx} đang xem`;
                btnSwitch.onclick = () => selectBlock(visId);
            } else {
                btnSwitch.style.display = 'none';
            }
            notice.classList.add('visible');
        }

        window.addEventListener('scroll', () => {
            if (offscreenRaf) return;
            offscreenRaf = requestAnimationFrame(() => {
                offscreenRaf = null;
                updateOffscreenBlockNotice();
            });
        }, { passive: true });
        window.addEventListener('resize', updateOffscreenBlockNotice);

        let builderJourney = null;
        function getStoreId() {
            return user.storeId;
        }

        let autoSaveTimer = null;
        let studioHydrated = false;
        let studioUserDirty = false;
        function markStudioDirty() {
            if (studioHydrated && draftVerified) studioUserDirty = true;
        }
        function persistLocalDraft() {
            if (!studioHydrated || !draftVerified || !studioUserDirty) return;
            try {
                const storeId = getStoreId();
                const blocks = getBlocks();
                if (Array.isArray(blocks) && blocks.length) {
                    localStorage.setItem('bestsell_builder_draft_' + storeId + '_' + currentPage, JSON.stringify(blocks));
                }
            } catch (e) {
                console.warn('[Builder] Error saving local draft:', e);
            }

            // Tự động lưu ngầm lên máy chủ (debounced 2 giây)
            if (autoSaveTimer) clearTimeout(autoSaveTimer);
            autoSaveTimer = setTimeout(() => {
                saveDraftToServerQuietly();
            }, 2000);
        }

        async function saveDraftToServerQuietly() {
            if (!studioHydrated || !draftVerified || !studioUserDirty) return;
            try {
                const storeId = getStoreId();
                const blocks = getBlocks();
                if (!Array.isArray(blocks) || !blocks.length) return;
                const token = localStorage.getItem('bestsell_token') || localStorage.getItem('token') || localStorage.getItem('bestsell_session');
                const headers = { 'Content-Type': 'application/json' };
                if (token) headers['Authorization'] = 'Bearer ' + token;
                const res = await fetch('/api/studio/draft/' + currentPage + '?storeId=' + encodeURIComponent(storeId), {
                    method: 'PUT',
                    credentials: 'same-origin',
                    headers,
                    body: JSON.stringify({ blocks })
                });
                if (res.ok) {
                    const statusEl = document.getElementById('studioDraftStatus');
                    if (statusEl) {
                        const now = new Date();
                        const timeStr = now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
                        statusEl.innerHTML = '<span style="color:#15803d;font-size:0.75rem;"><i class="fa-solid fa-cloud"></i> Đã tự động lưu lúc ' + timeStr + '</span>';
                    }
                }
            } catch {}
        }

        function toggleNextStepsGuide() {
            const body = document.getElementById('guidedNextStepsBody');
            const icon = document.getElementById('iconNextStepsToggle');
            const text = document.getElementById('textNextStepsToggle');
            if (body) {
                const isHidden = body.style.display === 'none';
                body.style.display = isHidden ? 'grid' : 'none';
                if (icon) icon.className = isHidden ? 'fa-solid fa-chevron-up' : 'fa-solid fa-chevron-down';
                if (text) text.textContent = isHidden ? 'Thu gọn' : 'Xem hướng dẫn';
                try { localStorage.setItem('bestsell_next_steps_hidden', isHidden ? '0' : '1'); } catch {}
            }
        }

        function renderStudio() {
            syncBlankCanvasVisibility();
            persistLocalDraft();
            builderJourney?.refresh();
            const blocks = getBlocks();
            renderBlockSuggestions();
            renderBlockPalette();
            if (!selectedBlockId && blocks.length) selectedBlockId = blocks[0].id;

            // Layers
            document.getElementById('studioLayersList').innerHTML = blocks.map((b, i) => `
                <div data-b-select-block="${b.id}" style="padding:8px 10px;border-radius:var(--radius-md);border:1px solid ${b.id === selectedBlockId ? 'var(--primary-accent)' : 'var(--border-color)'};background:${b.id === selectedBlockId ? 'var(--primary-subtle)' : 'var(--bg-surface)'};cursor:pointer;font-size:0.79rem;display:flex;justify-content:space-between;align-items:center;gap:6px;">
                    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><strong>${i + 1}.</strong> ${escapeStudioText(b.name)}</span>
                    <span class="mono muted-text" style="font-size:0.68rem;flex-shrink:0;">${escapeStudioText(b.type)}</span>
                </div>
            `).join('');

            // Miniature Real Browser Chrome + Content
            const tpl = getActiveTemplate();
            const browserBar = `
                <div class="studio-browser-bar">
                    <div class="studio-browser-dots">
                        <span style="background:#ef4444;"></span>
                        <span style="background:#f59e0b;"></span>
                        <span style="background:#22c55e;"></span>
                    </div>
                    <div class="studio-browser-url">
                        <i class="fa-solid fa-lock"></i>
                        <span>https://${escapeStudioText(activeDomain)}/${currentPage === 'home' ? '' : escapeStudioText(currentPage)}</span>
                    </div>
                    <div class="studio-browser-right">
                        <span>${escapeStudioText(tpl?.name || 'Website của bạn')}</span>
                    </div>
                </div>
            `;

            const paperEl = document.getElementById('studioPaper');
            if (canvasViewMode === 'demo') {
                paperEl.innerHTML = browserBar + `
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:9px 14px;background:#eff6ff;border-bottom:1px solid #bfdbfe;color:#1e3a8a;font-size:0.76rem;">
                        <span><i class="fa-solid fa-circle-info"></i> <strong>Trang demo mẫu cố định của ngành</strong> — không phản ánh các khối bạn vừa thêm/sửa trên bản nháp.</span>
                        <div style="display:flex;gap:6px;flex-wrap:wrap;">
                            <button type="button" class="btn btn-primary btn-xs" data-b-act="open-draft-preview"><i class="fa-solid fa-eye"></i> Xem bản nháp của tôi</button>
                            <button type="button" class="btn btn-secondary btn-xs" data-b-canvas-mode="edit"><i class="fa-solid fa-pen-ruler"></i> Quay lại chỉnh sửa</button>
                        </div>
                    </div>
                    <div class="studio-live-iframe-wrap">
                        <iframe class="studio-live-iframe" src="${escapeStudioText(activeDemoUrl)}" title="Xem trước trang demo thật ${escapeStudioText(tpl?.name || '')}"></iframe>
                    </div>
                `;
            } else {
                const guidePointerHtml = `
                    <div class="studio-guide-pointer" aria-hidden="true">
                        <span class="studio-guide-cursor-wrap">
                            <svg class="studio-guide-cursor-svg" viewBox="0 0 24 24" fill="#ffffff" stroke="#0f172a" stroke-width="1.8" stroke-linejoin="round">
                                <path d="M5 3l13 9.5-5.8 1.2 3.1 6.1-2.5 1.2-3.1-6.1L5 19.2V3z"/>
                            </svg>
                        </span>
                        <span>1. Bấm vào bất kỳ khối nào ở đây để chọn → sửa bên phải</span>
                    </div>
                `;
                const blocksHtml = blocks.map((b, idx) => {
                    const isHero = b.type === 'hero';
                    const isSelected = b.id === selectedBlockId;
                    const sectionPad = isHero ? '0' : `${b.pad} 26px`;
                    return `
                        <div class="canvas-block ${isSelected ? 'selected' : ''}" data-block-id="${escapeStudioText(b.id)}" data-block-index="${idx + 1}" data-block-type="${escapeStudioText(b.type)}" data-b-select-block="${b.id}" style="background:${b.bg};padding:${sectionPad};border-bottom:1px solid rgba(148,163,184,0.22);">
                            <span class="canvas-block-active-pill"><span class="live-dot"></span>Đang sửa · #${idx + 1} ${escapeStudioText(b.name)} →</span>
                            <span class="canvas-block-hover-hint">✎ Bấm để sửa Khối #${idx + 1}</span>
                            <div class="canvas-block-overlay">
                                <span class="canvas-block-chip">#${idx + 1} · ${escapeStudioText(b.name)}</span>
                                <div class="block-toolbar">
                                    <button type="button" data-b-stop="1" data-b-move-block="${b.id}:-1" title="Đưa lên"><i class="fa-solid fa-arrow-up"></i></button>
                                    <button type="button" data-b-stop="1" data-b-move-block="${b.id}:1" title="Đưa xuống"><i class="fa-solid fa-arrow-down"></i></button>
                                    <button type="button" data-b-stop="1" data-b-dup-block="${b.id}" title="Nhân bản"><i class="fa-solid fa-copy"></i></button>
                                    <button type="button" data-b-stop="1" data-b-del-block="${b.id}" title="Xóa khối"><i class="fa-solid fa-trash"></i></button>
                                </div>
                            </div>
                            ${isSelected && showEditGuide ? guidePointerHtml : ''}
                            ${renderBlockInnerHtml(b)}
                        </div>
                    `;
                }).join('');
                const isAuraSleep = blocks.some(b => b.name?.includes('Combo tiết kiệm') || b.heading?.includes('AuraSleep') || b.id?.includes('lp-a'));
                const shopNotice = isAuraSleep ? `
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 16px;background:linear-gradient(90deg, #fef2f2, #fff1f2);border-bottom:1px solid #fecdd3;color:#991b1b;font-size:0.78rem;">
                        <div>
                            <i class="fa-solid fa-store" style="color:#e11d48;margin-right:6px;"></i>
                            <strong>Shop Hồng Tỏ thân thiện</strong>: Đang hiển thị mẫu gối AuraSleep demo. Bạn có muốn đổi sang <strong>Giao diện chuẩn Nước hoa & Quà Tết của Shop</strong> không?
                        </div>
                        <button type="button" class="btn btn-primary btn-xs" style="background:#e11d48;border-color:#be123c;" data-b-act="apply-hongto-template">
                            <i class="fa-solid fa-wand-magic-sparkles"></i> Áp dụng mẫu Shop Hồng Tỏ ngay
                        </button>
                    </div>
                ` : '';
                paperEl.innerHTML = browserBar + shopNotice + blocksHtml;
            }

            // Props Drawer sync
            const activeIdx = blocks.findIndex(b => b.id === selectedBlockId);
            const active = activeIdx >= 0 ? blocks[activeIdx] : null;
            if (active) {
                const idEl = document.getElementById('propBlockId');
                idEl.textContent = active.type.toUpperCase();
                idEl.title = active.id;

                const numEl = document.getElementById('propActiveNum');
                const nameEl = document.getElementById('propActiveName');
                const miniThumb = document.getElementById('propActiveMiniThumb');
                const miniSwatch = document.getElementById('propActiveMiniSwatch');
                if (numEl) numEl.textContent = '#' + (activeIdx + 1);
                if (nameEl) nameEl.textContent = active.name || active.heading || active.type;
                const previewImg = active.image || active.items?.[0]?.image || active.plans?.[0]?.image || '';
                if (miniThumb && miniSwatch) {
                    if (previewImg) {
                        miniThumb.src = previewImg;
                        miniThumb.style.display = 'block';
                        miniSwatch.style.display = 'none';
                    } else {
                        miniThumb.style.display = 'none';
                        miniSwatch.style.background = active.bg || '#ffffff';
                        miniSwatch.style.display = 'block';
                    }
                }

                const badgeInp = document.getElementById('propBadge');
                if (badgeInp) badgeInp.value = active.badge || '';
                document.getElementById('propHeading').value = active.heading;
                document.getElementById('propSubtitle').value = active.subtitle;
                document.getElementById('propCta').value = active.cta || '';
                const bgSel = document.getElementById('propBg');
                const bgVal = (active.bg || '#ffffff').toLowerCase();
                if (![...bgSel.options].some(o => o.value.toLowerCase() === bgVal)) {
                    const opt = document.createElement('option');
                    opt.value = bgVal;
                    opt.textContent = 'Màu tùy chỉnh (' + bgVal + ')';
                    bgSel.appendChild(opt);
                }
                bgSel.value = bgVal;
                document.getElementById('propPad').value = active.pad || '32px';
                const imgVal = active.image || '';
                document.getElementById('propImage').value = imgVal;
                const thumb = document.getElementById('propImgThumb');
                const clr = document.getElementById('btnClearPropImg');
                if (thumb) { thumb.src = imgVal || 'assets/images/farm_hero_banner.jpg'; thumb.style.display = imgVal ? 'block' : 'none'; }
                if (clr) clr.style.display = imgVal ? 'inline-flex' : 'none';
                renderMediaInspector(active);
            } else {
                renderMediaInspector(null);
            }
            const guideStep2 = document.getElementById('propGuideStep2');
            if (guideStep2) guideStep2.classList.toggle('visible', Boolean(showEditGuide && canvasViewMode === 'edit'));

            // Mobile Bottom Action Bar sync
            const mobEditBtn = document.getElementById('mobileBtnEditActive');
            if (mobEditBtn) {
                mobEditBtn.innerHTML = `<i class="fa-solid fa-pen-to-square" style="color:var(--primary-accent);"></i> Sửa ${escapeStudioText(active?.name ? ('#' + (activeIdx + 1) + ' ' + active.name) : 'khối đang chọn')}`;
            }
            const mobPrevBtn = document.getElementById('mobileBtnPreview');
            if (mobPrevBtn) {
                if (siteStatus.publicUrl) mobPrevBtn.href = siteStatus.publicUrl;
                else mobPrevBtn.removeAttribute('href');
            }

            applyStudioViewport();
            requestAnimationFrame(updateOffscreenBlockNotice);
        }

        function openMobilePropsSheet() {
            const drawer = document.getElementById('studioPropsDrawer');
            const backdrop = document.getElementById('mobilePropsBackdrop');
            if (drawer) drawer.classList.add('mobile-sheet-open');
            if (backdrop) backdrop.classList.add('open');
        }
        function closeMobilePropsSheet() {
            const drawer = document.getElementById('studioPropsDrawer');
            const backdrop = document.getElementById('mobilePropsBackdrop');
            if (drawer) drawer.classList.remove('mobile-sheet-open');
            if (backdrop) backdrop.classList.remove('open');
        }

        function selectBlock(id, opts) {
            const changed = selectedBlockId !== id;
            selectedBlockId = id;
            if (!opts?.keepGuide && showEditGuide) dismissBuilderGuide(true);
            renderStudio();
            if (changed) pulsePropsDrawer();
            if (window.innerWidth <= 768 && opts?.openMobileSheet !== false) {
                openMobilePropsSheet();
            }
        }

        function liveUpdateProp(field, val) {
            if (showEditGuide) dismissBuilderGuide(true);
            window.BestSellStore.update(st => {
                const list = st.studioPages[currentPage] || [];
                const blk = list.find(b => b.id === selectedBlockId);
                if (blk) blk[field] = val;
            });
            markStudioDirty();
            renderStudio();
        }

        function moveBlock(id, dir) {
            window.BestSellStore.update(st => {
                const list = st.studioPages[currentPage];
                const idx = list.findIndex(b => b.id === id);
                const next = idx + dir;
                if (idx >= 0 && next >= 0 && next < list.length) {
                    const [item] = list.splice(idx, 1);
                    list.splice(next, 0, item);
                }
            });
            markStudioDirty();
            renderStudio();
        }

        function dupBlock(id) {
            window.BestSellStore.update(st => {
                const list = st.studioPages[currentPage];
                const idx = list.findIndex(b => b.id === id);
                if (idx >= 0) {
                    const copy = JSON.parse(JSON.stringify(list[idx]));
                    copy.id = 'blk_' + Date.now();
                    copy.name += ' (Bản sao)';
                    list.splice(idx + 1, 0, copy);
                    selectedBlockId = copy.id;
                }
            });
            markStudioDirty();
            renderStudio();
            window.showToast('Đã nhân bản khối giao diện.');
        }

        function delBlock(id) {
            const blocks = getBlocks();
            if (blocks.length <= 1) return window.showToast('Phải giữ tối thiểu 1 khối trên trang.', 'warn');
            window.BestSellStore.update(st => {
                st.studioPages[currentPage] = st.studioPages[currentPage].filter(b => b.id !== id);
            });
            markStudioDirty();
            selectedBlockId = null;
            renderStudio();
        }

        function addBlock(type, name, copy) {
            const newId = 'blk_' + Date.now();
            const tplAccent = getActiveTemplate()?.accent || '#2563eb';
            window.BestSellStore.update(st => {
                st.studioPages[currentPage].push({
                    id: newId,
                    type,
                    name,
                    heading: copy?.[1] || 'Khối ' + name + ' mới',
                    subtitle: copy?.[2] || 'Chỉnh sửa tiêu đề, mô tả và hình ảnh ở bảng Thuộc tính khối bên phải.',
                    cta: copy?.[3] ?? 'Khám phá ngay',
                    bg: type === 'footer' ? '#09090b' : '#ffffff',
                    pad: '40px',
                    accent: tplAccent
                });
            });
            markStudioDirty();
            selectedBlockId = newId;
            canvasViewMode = 'edit';
            syncCanvasViewModeButtons();
            renderStudio();
            window.showToast('Đã thêm khối "' + name + '" vào trang.');
        }

        function presetPrompt(ind) {
            const map = {
                ecommerce: 'Website thương mại điện tử bán lẻ với trang danh mục biến thể SKU, giỏ hàng và thanh toán trực tiếp tài khoản shop.',
                corporate: 'Website doanh nghiệp B2B chuyên nghiệp với trang Giới thiệu, Dịch vụ, Năng lực dự án và Form nhận báo giá RFP.',
                realestate: 'Website bất động sản dự án với giỏ hàng căn hộ theo bộ lọc, mặt bằng chi tiết, tính toán vay và đặt lịch xem nhà.',
                tech: 'Website công nghệ thông tin SaaS với giới thiệu sản phẩm, tài liệu API, bảng giá SLA và form đặt lịch demo kỹ thuật.',
                services: 'Website spa làm đẹp & đặt lịch hẹn với bảng liệu trình minh bạch, hình ảnh không gian 5 sao và đặt lịch theo giờ.'
            };
            builderPrompt.value = map[ind] || '';
            renderBlockSuggestions();
            setTemplateIndustry(ind, true);
            window.showToast('Đã lọc các mẫu dựng sẵn theo ngành ở phía trên — bấm "Áp dụng mẫu" hoặc "Dựng trang".');
        }

        function runAiGenerateSite() {
            const promptText = document.getElementById('builderAiPrompt').value.trim();
            if (!promptText && selectedTemplateIndustry === 'all') {
                const pickerEl = document.getElementById('builderIndustryPicker');
                if (pickerEl) {
                    pickerEl.hidden = false;
                    renderIndustryPicker();
                    pickerEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }
                window.showToast('Vui lòng chọn ngành nghề hoặc nhập mô tả website trước khi tạo.');
                return;
            }
            const res = window.BestSellStore.consumeAiCredits(25, 'AI Website Builder Generator');
            if (!res.ok) return window.showToast(res.reason, 'error');

            const p = promptText.toLocaleLowerCase('vi');
            const pool = getVisibleTemplatesForIndustry('all');
            const promptPick = TPL_LIB ? pool.find(t =>
                p.includes(t.id.toLocaleLowerCase('vi')) ||
                p.includes(t.name.toLocaleLowerCase('vi')) ||
                (t.tag && p.includes(t.tag.toLocaleLowerCase('vi')))
            ) : null;

            const detected = TPL_LIB ? TPL_LIB.detectIndustryFromPrompt(promptText) : 'all';
            const ind = promptPick ? promptPick.industry : (detected === 'all' ? selectedTemplateIndustry : detected);
            const candidates = getVisibleTemplatesForIndustry(ind);
            const picked = promptPick || candidates[0] || null;
            if (!picked) {
                window.showToast('Chưa tìm thấy mẫu phù hợp. Bạn hãy chọn trực tiếp trong kho mẫu.');
                return;
            }

            setTemplateIndustry(ind, false);
            document.getElementById('studioPageSelect').value = 'home';
            currentPage = 'home';
            applyStudioTemplate(picked.id, promptText, true);
            window.showToast(`Đã dựng trang hoàn chỉnh theo mẫu "${picked.name}" (miễn phí, không trừ credits thật).`);
        }

        function copilotAction(type) {
            const res = window.BestSellStore.consumeAiCredits(5, 'AI Studio Co-Pilot (' + type + ')');
            if (!res.ok) return window.showToast(res.reason, 'error');
            const out = document.getElementById('copilotOutput');
            out.style.display = 'block';

            if (type === 'copy') {
                window.BestSellStore.update(st => {
                    const blk = st.studioPages[currentPage].find(b => b.id === selectedBlockId);
                    if (blk && !blk.heading.includes('Ưu đãi')) {
                        blk.heading = blk.heading + ' — Ưu đãi trực tiếp hôm nay';
                    }
                });
                markStudioDirty();
                renderStudio();
                out.innerHTML = '<strong>AI Copywriter (mô phỏng):</strong> Đã làm sắc nét tiêu đề khối đang chọn theo hướng tăng chuyển đổi.';
            } else if (type === 'seo') {
                const tpl = getActiveTemplate();
                out.innerHTML = `<strong>AI SEO Meta (mô phỏng):</strong> Title: ${escapeStudioText(tpl?.name || 'BestSell Site')} • Slug: /trang-chu • Schema JSON-LD Ready.`;
            } else {
                window.BestSellStore.update(st => {
                    const blk = st.studioPages[currentPage].find(b => b.id === selectedBlockId);
                    if (blk) {
                        blk.heading = '[EN Draft] ' + blk.heading;
                        blk.subtitle = '[EN Draft] Multi-language version ready for international customers.';
                    }
                });
                markStudioDirty();
                renderStudio();
                out.innerHTML = '<strong>AI Translator (mô phỏng):</strong> Đã tạo bản nháp Tiếng Anh cho khối đang chọn.';
            }
            window.showToast('Đã chạy AI Co-Pilot (mô phỏng, không trừ credits thật).');
        }

        const studioFeedback = document.getElementById('studioFeedback');
        const studioDraftStatus = document.getElementById('studioDraftStatus');
        let draftCheck = 0;

        async function checkStudioDraft() {
            const check = ++draftCheck;
            studioDraftStatus.textContent = '';
            try {
                const response = await fetch('/api/studio/draft/' + currentPage, { method: 'HEAD', credentials: 'same-origin' });
                if (check !== draftCheck) return;
                if (response.ok) {
                    studioDraftStatus.textContent = 'Có bản nháp trên máy chủ.';
                } else if (response.status === 401) {
                    const signIn = document.createElement('a');
                    signIn.href = '/auth';
                    signIn.className = 'btn btn-primary btn-sm';
                    signIn.textContent = 'Đăng nhập chủ cửa hàng →';
                    studioDraftStatus.replaceChildren(signIn);
                } else if (response.status === 403) {
                    studioDraftStatus.textContent = 'Cần quyền chủ cửa hàng để lưu và xuất bản.';
                }
            } catch {
                // Editor remains available without the draft server.
            }
        }

        const studioActions = document.querySelectorAll('[data-studio-action]');
        window.addEventListener('focus', checkStudioDraft);

        function escapeStudioText(value) {
            return String(value ?? '').replace(/[&<>"']/g, character => ({
                '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
            })[character]);
        }

        async function runStudioAction(action) {
            const page = currentPage;
            const journeyToken = builderJourney?.capture();
            const restoring = action === 'restore';
            const publishing = action === 'publish';

            // Bảo đảm nếu đang xem demo thật hoặc vừa chọn mẫu, dữ liệu gửi lên máy chủ luôn chuẩn mẫu đang hiển thị
            if (publishing && canvasViewMode === 'demo' && activeTemplateId && TPL_LIB) {
                const curTpl = TPL_LIB.getById(activeTemplateId);
                if (curTpl) {
                    const cloned = TPL_LIB.cloneTemplateBlocks(curTpl);
                    window.BestSellStore.update(st => {
                        if (!st.studioPages) st.studioPages = {};
                        st.studioPages[page] = cloned;
                    });
                }
            }

            const storeId = getStoreId();
            const token = localStorage.getItem('bestsell_token') || localStorage.getItem('token') || localStorage.getItem('bestsell_session');
            const reqHeaders = { 'Content-Type': 'application/json' };
            if (token) reqHeaders['Authorization'] = 'Bearer ' + token;

            const path = '/api/studio/' + (publishing ? 'published' : 'draft') + '/' + page + '?storeId=' + encodeURIComponent(storeId);
            const options = restoring ? { credentials: 'same-origin', headers: token ? { 'Authorization': 'Bearer ' + token } : {} } : {
                method: 'PUT',
                credentials: 'same-origin',
                headers: reqHeaders,
                body: JSON.stringify({ blocks: getBlocks() })
            };

            studioActions.forEach(button => button.disabled = true);
            studioFeedback.textContent = 'Đang xử lý…';
            try {
                const response = await fetch(path, options);
                const data = await response.json();
                if (!response.ok) {
                    if (response.status === 401 && action === 'save') {
                        throw new Error('Chưa lưu lên máy chủ (cần đăng nhập chủ cửa hàng). Bản nháp vẫn được giữ cục bộ trên trình duyệt — bấm "Xem bản nháp" để kiểm tra.');
                    }
                    throw new Error(restoring && response.status === 404
                        ? 'Trang này chưa có bản nháp trên máy chủ.'
                        : data.error || 'Máy chủ không thể xử lý yêu cầu.');
                }
                if (restoring) {
                    window.BestSellStore.update(state => {
                        state.studioPages[page] = data.blocks;
                    });
                    if (currentPage === page) {
                        selectedBlockId = null;
                        syncActiveTemplateFromBlocks(data.blocks);
                        renderTemplateRibbon();
                        renderStudio();
                    }
                    if (currentPage !== page) return;
                    studioFeedback.textContent = 'Đã tải bản nháp (' + page + ').';
                    builderJourney?.mark('saved', builderJourney.capture());
                } else if (currentPage !== page) {
                    return;
                } else if (publishing) {
                    const sId = getStoreId();
                    const isSub = window.location.hostname.split('.').length > 2 && !window.location.hostname.startsWith('www');
                    const targetUrl = isSub ? '/saas-ui/shop.html' : ('/saas-ui/shop.html?shop=' + encodeURIComponent(sId));
                    studioFeedback.innerHTML = '<span style="color:#059669;font-weight:700;"><i class="fa-solid fa-circle-check"></i> Đã xuất bản lên Website thành công!</span> ' +
                        '<a href="' + targetUrl + '" target="_blank" rel="noopener" class="btn btn-primary btn-sm" style="margin-left:8px;background:#059669;border-color:#047857;"><i class="fa-solid fa-arrow-up-right-from-square"></i> Xem Website thực tế</a>';
                    builderJourney?.mark('published', journeyToken);
                } else {
                    checkStudioDraft();
                    studioFeedback.textContent = 'Đã lưu bản nháp (' + page + ') trên máy chủ.';
                    builderJourney?.mark('saved', journeyToken);
                }
            } catch (error) {
                if (currentPage !== page) return;
                studioFeedback.textContent = error instanceof TypeError
                    ? 'Không kết nối được. Hãy mở Builder từ máy chủ BestSell.'
                    : error.message;
            } finally {
                studioActions.forEach(button => button.disabled = false);
            }
        }

        // Media Library Modal
        let bmTab = 'stock';
        let bmIndustry = 'all';
        let bmShopItems = [];
        let bmPickCallback = null;

        function openBuilderMediaModal(onPickCb) {
            bmPickCallback = typeof onPickCb === 'function' ? onPickCb : null;
            const active = getBlocks().find(b => b.id === selectedBlockId);
            const slotGuess = active?.type === 'hero' ? 'hero' : (MEDIA_BLOCK_TYPES.includes(active?.type) ? 'gallery' : 'all');
            const slots = window.ReMasterStore?.MEDIA_SLOTS || [];
            const slotSel = document.getElementById('bmSlotFilter');
            if (slotSel) {
                slotSel.innerHTML = slots.map(s => `<option value="${escapeStudioText(s.key)}">${escapeStudioText(s.vi)}</option>`).join('');
                slotSel.value = slotGuess;
            }
            bmIndustry = 'all';
            document.getElementById('bmSearch').value = '';
            document.getElementById('builderMediaModal').classList.add('open');
            switchBmTab('stock');
        }

        function closeBuilderMediaModal() {
            bmPickCallback = null;
            document.getElementById('builderMediaModal').classList.remove('open');
        }

        let storePickCallback = null;
        function openPickStoreProductModal(onPickCb) {
            storePickCallback = typeof onPickCb === 'function' ? onPickCb : null;
            let modal = document.getElementById('builderStoreProductModal');
            if (!modal) {
                modal = document.createElement('div');
                modal.id = 'builderStoreProductModal';
                modal.className = 'modal-backdrop';
                modal.innerHTML = `
                    <div class="modal" style="max-width:760px;width:95%;">
                        <div class="modal-header" style="display:flex;justify-content:space-between;align-items:center;">
                            <h3 class="h3-card" style="margin:0;"><i class="fa-solid fa-store" style="color:var(--brand-primary);margin-right:8px;"></i> Chọn sản phẩm từ Kho Cửa hàng</h3>
                            <button type="button" class="btn btn-secondary btn-xs" id="btnCloseStoreProdModal"><i class="fa-solid fa-xmark"></i></button>
                        </div>
                        <div class="modal-body" style="max-height:65vh;overflow-y:auto;padding:16px;">
                            <div id="storeProductListHost" style="display:grid;grid-template-columns:repeat(auto-fill, minmax(220px, 1fr));gap:12px;"></div>
                        </div>
                    </div>
                `;
                document.body.appendChild(modal);
                modal.querySelector('#btnCloseStoreProdModal').onclick = () => modal.classList.remove('open');
                modal.onclick = (e) => { if (e.target === modal) modal.classList.remove('open'); };
            }

            const st = window.BestSellStore.get();
            const host = modal.querySelector('#storeProductListHost');
            const prods = st.products || [];
            if (!prods.length) {
                host.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:30px;color:var(--text-muted);">Cửa hàng chưa có sản phẩm nào. Hãy vào trang <strong>Quản lý Sản phẩm</strong> để thêm sản phẩm trước.</div>`;
            } else {
                host.innerHTML = prods.map((p, idx) => {
                    const minP = p.variants && p.variants.length ? Math.min(...p.variants.map(v => v.price)) : 0;
                    const priceStr = minP > 0 ? minP.toLocaleString('vi-VN') + 'đ' : 'Liên hệ';
                    return `
                        <div class="card" style="margin:0;padding:10px;display:flex;flex-direction:column;justify-content:space-between;border:1px solid var(--border-color);border-radius:10px;">
                            <div>
                                <div style="height:120px;border-radius:6px;overflow:hidden;background:#f3f4f6;margin-bottom:8px;">
                                    <img src="${resolveExportAssetUrl(p.image, false) || 'assets/images/re_mega_condo_balcony_view.jpg'}" style="width:100%;height:100%;object-fit:cover;" onerror="this.src='assets/images/re_mega_condo_balcony_view.jpg'">
                                </div>
                                <div style="font-size:0.8rem;font-weight:700;color:var(--text-primary);line-height:1.3;margin-bottom:4px;">${escapeStudioText(p.name)}</div>
                                <span class="pill pill-neutral" style="font-size:0.68rem;padding:2px 6px;">${escapeStudioText(p.category || 'Mới')}</span>
                                <div style="font-size:0.85rem;font-weight:800;color:var(--brand-primary);margin:6px 0;">${priceStr}</div>
                            </div>
                            <button type="button" class="btn btn-primary btn-xs" style="width:100%;margin-top:8px;" data-pick-store-idx="${idx}"><i class="fa-solid fa-check"></i> Chọn sản phẩm này</button>
                        </div>
                    `;
                }).join('');

                host.querySelectorAll('[data-pick-store-idx]').forEach(btn => {
                    btn.onclick = () => {
                        const pIdx = Number(btn.getAttribute('data-pick-store-idx'));
                        const selP = prods[pIdx];
                        if (selP && storePickCallback) {
                            storePickCallback(selP);
                        }
                        modal.classList.remove('open');
                    };
                });
            }

            modal.classList.add('open');
        }

        async function switchBmTab(tab) {
            bmTab = tab;
            document.getElementById('bmTabStock').className = 'btn btn-sm ' + (tab === 'stock' ? 'btn-primary' : 'btn-secondary');
            document.getElementById('bmTabShop').className = 'btn btn-sm ' + (tab === 'shop' ? 'btn-primary' : 'btn-secondary');
            if (tab === 'shop') {
                document.getElementById('bmStatus').textContent = 'Đang tải ảnh cửa hàng từ máy chủ…';
                try {
                    const res = await fetch('/api/media', { credentials: 'same-origin' });
                    if (!res.ok) throw new Error('Đăng nhập Chủ shop để xem ảnh tải lên của cửa hàng.');
                    const data = await res.json();
                    bmShopItems = Array.isArray(data.items) ? data.items : [];
                } catch (err) {
                    bmShopItems = [];
                    document.getElementById('bmStatus').textContent = err.message;
                    document.getElementById('bmGrid').innerHTML = '';
                    return;
                }
            }
            renderBmGrid();
        }

        function renderBmGrid() {
            const inds = window.ReMasterStore?.MEDIA_INDUSTRIES || [];
            document.getElementById('bmIndustryChips').innerHTML = inds.map(i => `
                <button type="button" class="bm-chip ${bmIndustry === i.key ? 'active' : ''}" data-b-bm-ind="${escapeStudioText(i.key)}">${escapeStudioText(i.vi)}</button>
            `).join('');
            const slotVal = document.getElementById('bmSlotFilter')?.value || 'all';
            const q = (document.getElementById('bmSearch')?.value || '').trim().toLowerCase();
            const src = bmTab === 'stock'
                ? (window.ReMasterStore?.IMAGE_LIBRARY || []).map(it => ({ url: it.path, title: it.label, industry: it.industry || 'general', slot: it.slot || 'gallery' }))
                : bmShopItems;
            const list = src.filter(it => {
                if (slotVal !== 'all' && it.slot !== slotVal) return false;
                if (bmIndustry !== 'all' && it.industry !== bmIndustry) return false;
                if (q && !String(it.title || '').toLowerCase().includes(q)) return false;
                return true;
            });
            document.getElementById('bmStatus').textContent = `Hiển thị ${list.length} / ${src.length} ảnh (dùng chung Core Media Library).`;
            document.getElementById('bmGrid').innerHTML = list.length ? list.map(it => `
                <article class="bm-card">
                    <img src="${escapeStudioText(it.url)}" alt="${escapeStudioText(it.title)}">
                    <div class="bm-card-body">
                        <strong style="font-size:0.8rem;line-height:1.3;">${escapeStudioText(it.title)}</strong>
                        <button type="button" class="btn btn-primary btn-xs" style="margin-top:auto;" data-b-pick-media="${escapeStudioText(it.url)}">Chèn vào khối đang chọn</button>
                    </div>
                </article>
            `).join('') : '<div class="muted-text" style="grid-column:1/-1;padding:14px;">Chưa có ảnh khớp bộ lọc này.</div>';
        }

        function pickBuilderMedia(url) {
            if (typeof bmPickCallback === 'function') {
                const cb = bmPickCallback;
                closeBuilderMediaModal();
                cb(url);
                window.showToast('Đã chọn ảnh từ Core Media Library!');
                return;
            }
            liveUpdateProp('image', url);
            closeBuilderMediaModal();
            window.showToast('Đã chèn ảnh từ Core Media Library vào khối!');
        }

        // === MEDIA LIBRARIES v1: Interactive Block Handlers, Inspector & Export/JSON ===
        function mutateBlockById(blockId, mutator) {
            window.BestSellStore.update(st => {
                const list = st.studioPages[currentPage] || [];
                const idx = list.findIndex(x => x.id === blockId);
                if (idx >= 0) {
                    list[idx] = normalizeMediaBlock(list[idx]);
                    mutator(list[idx]);
                }
            });
            markStudioDirty();
            renderStudio();
        }

        function setGalleryCategory(blockId, cat) {
            mutateBlockById(blockId, blk => { blk.activeCategory = cat; });
        }

        function scrollGalleryCarousel(blockId, dir) {
            const el = document.querySelector(`[data-carousel-id="${CSS.escape(blockId)}"]`);
            if (el) el.scrollBy({ left: dir * 276, behavior: 'smooth' });
        }

        let slbState = { items: [], idx: 0 };
        function openStudioLightbox(blockId, idx) {
            const raw = getBlocks().find(b => b.id === blockId);
            if (!raw) return;
            const nb = normalizeMediaBlock(raw);
            const cats = Array.from(new Set(nb.items.map(it => it.category).filter(Boolean)));
            const activeCat = (nb.activeCategory && nb.activeCategory !== 'all' && cats.includes(nb.activeCategory)) ? nb.activeCategory : 'all';
            const filtered = activeCat === 'all' ? nb.items : nb.items.filter(it => it.category === activeCat);
            if (!filtered.length) return;
            slbState = { items: filtered, idx: Math.max(0, Math.min(filtered.length - 1, idx)) };
            renderStudioLightboxSlide();
            document.getElementById('studioLightboxModal').classList.add('open');
        }
        function renderStudioLightboxSlide() {
            const it = slbState.items[slbState.idx];
            if (!it) return;
            document.getElementById('slbImg').src = it.image;
            document.getElementById('slbImg').alt = it.title;
            document.getElementById('slbMeta').textContent = `${it.category} · Ảnh ${slbState.idx + 1} / ${slbState.items.length}`;
            document.getElementById('slbCaption').textContent = it.caption || it.title;
        }
        function stepStudioLightbox(delta) {
            if (!slbState.items.length) return;
            slbState.idx = (slbState.idx + delta + slbState.items.length) % slbState.items.length;
            renderStudioLightboxSlide();
        }
        function closeStudioLightbox() {
            document.getElementById('studioLightboxModal').classList.remove('open');
        }

        function selectVideoFeatured(blockId, idx) {
            mutateBlockById(blockId, blk => { blk.activeVideoIdx = idx; });
        }

        function selectTourScene(blockId, idx) {
            mutateBlockById(blockId, blk => { blk.activeSceneIdx = idx; });
        }

        function selectBeforeAfterPair(blockId, idx) {
            mutateBlockById(blockId, blk => { blk.activePairIdx = idx; });
        }

        function updateBeforeAfterSplit(blockId, rawVal) {
            const pct = Math.max(5, Math.min(95, Number(rawVal) || 50));
            const wrap = document.querySelector(`[data-ba-before="${CSS.escape(blockId)}"]`);
            const div = document.querySelector(`[data-ba-divider="${CSS.escape(blockId)}"]`);
            const lbl = document.querySelector(`[data-ba-pct="${CSS.escape(blockId)}"]`);
            if (wrap) wrap.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
            if (div) div.style.left = `${pct}%`;
            if (lbl) lbl.textContent = `${pct}%`;
            window.BestSellStore.update(st => {
                const blk = (st.studioPages[currentPage] || []).find(x => x.id === blockId);
                if (blk && Array.isArray(blk.pairs)) {
                    const pIdx = Math.max(0, Math.min(blk.pairs.length - 1, Number(blk.activePairIdx) || 0));
                    if (blk.pairs[pIdx]) blk.pairs[pIdx].split = pct;
                }
            });
        }

        function openStudioMediaPlayer(blockId, kind, idx) {
            const raw = getBlocks().find(b => b.id === blockId);
            if (!raw) return;
            const nb = normalizeMediaBlock(raw);
            let title = '', badge = '', posterImg = '', urlCheck = null, isVertical = false;
            if (kind === 'video_gallery') {
                const v = nb.videos[idx] || nb.videos[0];
                title = v.title; badge = v.duration ? `Video · ${v.category} (${v.duration})` : `Video · ${v.category}`;
                posterImg = v.poster || '';
                urlCheck = sanitizeVideoOrMp4(v.url);
            } else if (kind === 'short_video') {
                const s = nb.shorts[idx] || nb.shorts[0];
                title = s.title; badge = s.duration ? `Video ngắn 9:16 · ${s.tag} (${s.duration})` : `Video ngắn 9:16 · ${s.tag}`;
                posterImg = s.poster || '';
                urlCheck = sanitizeVideoOrMp4(s.url);
                isVertical = true;
            } else if (kind === 'virtual_tour_360') {
                const sc = nb.scenes[idx] || nb.scenes[0];
                title = sc.label; badge = `Tour 360° · ${sc.tag}`;
                posterImg = sc.previewImage || '';
                const tc = sanitizeMediaUrl(sc.embedUrl, 'embed_tour');
                urlCheck = { ...tc, mode: tc.ok ? 'iframe' : 'blocked' };
            }
            document.getElementById('smpBadge').textContent = badge;
            document.getElementById('smpTitle').textContent = title;
            const stage = document.getElementById('smpStage');
            const footer = document.getElementById('smpFooter');
            stage.replaceChildren();
            footer.replaceChildren();

            if (!urlCheck || !urlCheck.ok) {
                const msg = document.createElement('div');
                msg.style.cssText = 'padding:28px;text-align:center;color:#fca5a5;max-width:480px;font-size:0.86rem;line-height:1.5;';
                msg.textContent = `Đã chặn phát nguồn không hợp lệ (${urlCheck?.reason || 'BLOCKED'}). Chỉ chấp nhận đường dẫn HTTPS thuộc danh sách host cho phép hoặc tệp MP4 nội bộ.`;
                stage.append(msg);
            } else if (urlCheck.mode === 'mp4' && !urlCheck.isExternal) {
                const vid = document.createElement('video');
                vid.src = urlCheck.safeUrl;
                if (posterImg) vid.poster = posterImg;
                vid.controls = true;
                vid.playsInline = true;
                vid.style.cssText = isVertical ? 'max-height:70vh;width:auto;max-width:100%;' : 'width:100%;max-height:66vh;';
                stage.append(vid);
            } else {
                // Keep current enforced CSP (default-src 'self') intact: external hosts cannot be embedded in <iframe>,
                // so immediately display a clear poster stage + "Mở ở trang nguồn" button instead of a blank frame.
                const card = document.createElement('div');
                card.setAttribute('data-csp-external-fallback', 'true');
                card.style.cssText = 'position:relative;width:100%;min-height:320px;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:24px;';
                if (posterImg) {
                    const bg = document.createElement('img');
                    bg.src = posterImg;
                    bg.alt = title;
                    bg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0.35;';
                    card.append(bg);
                }
                const box = document.createElement('div');
                box.style.cssText = 'position:relative;z-index:2;max-width:520px;background:rgba(15,23,42,0.88);border:1px solid rgba(148,163,184,0.35);border-radius:14px;padding:20px 22px;text-align:center;color:#f8fafc;display:flex;flex-direction:column;align-items:center;gap:10px;backdrop-filter:blur(4px);';

                const pill = document.createElement('span');
                pill.style.cssText = 'display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:rgba(245,158,11,0.2);border:1px solid rgba(251,191,36,0.45);color:#fde68a;font-size:0.72rem;font-weight:700;';
                pill.textContent = `Nguồn ngoài (${urlCheck.host}) · Tôn trọng CSP default-src 'self'`;

                const heading = document.createElement('strong');
                heading.style.cssText = 'font-size:0.98rem;line-height:1.35;';
                heading.textContent = title;

                const desc = document.createElement('p');
                desc.style.cssText = 'margin:0;font-size:0.8rem;color:#cbd5e1;line-height:1.5;';
                desc.textContent = 'Chính sách CSP hiện hành của hệ thống không nhúng trực tiếp khung iframe từ tên miền ngoài để bảo vệ bảo mật. Hãy mở trực tiếp nội dung tại trang nguồn.';

                const openBtn = document.createElement('a');
                openBtn.href = urlCheck.safeUrl;
                openBtn.target = '_blank';
                openBtn.rel = 'noopener noreferrer';
                openBtn.className = 'btn btn-primary btn-sm';
                openBtn.setAttribute('data-open-source-link', 'true');
                openBtn.textContent = `Mở ở trang nguồn (${urlCheck.host}) →`;

                box.append(pill, heading, desc, openBtn);
                card.append(box);
                stage.append(card);
            }

            const note = document.createElement('span');
            note.textContent = urlCheck?.ok
                ? (urlCheck.mode === 'mp4' && !urlCheck.isExternal
                    ? 'Đang phát video MP4 nội bộ (hợp lệ CSP default-src \'self\').'
                    : `Nguồn cho phép: ${urlCheck.host} · Không tạo iframe ngoài để tránh khung trống khi CSP bật enforce.`)
                : 'URL ngoài danh sách cho phép — không tạo liên kết nhúng.';
            footer.append(note);
            if (urlCheck?.ok && urlCheck.safeUrl) {
                const ext = document.createElement('a');
                ext.href = urlCheck.safeUrl;
                ext.target = '_blank';
                ext.rel = 'noopener noreferrer';
                ext.className = 'btn btn-primary btn-xs';
                ext.textContent = 'Mở ở trang nguồn →';
                footer.append(ext);
            }
            document.getElementById('studioMediaPlayerModal').classList.add('open');
        }

        function closeStudioMediaPlayer() {
            document.getElementById('smpStage').replaceChildren();
            document.getElementById('studioMediaPlayerModal').classList.remove('open');
        }

        function openStudioDocPreview(blockId, idx) {
            const raw = getBlocks().find(b => b.id === blockId);
            if (!raw) return;
            const nb = normalizeMediaBlock(raw);
            const doc = nb.documents[idx] || nb.documents[0];
            if (!doc) return;
            const check = sanitizeMediaUrl(doc.url, 'pdf');
            const fmt = detectDocumentFormat(doc.url, doc.fileType);
            document.getElementById('sdpTitle').textContent = doc.title;
            const body = document.getElementById('sdpBody');
            body.innerHTML = `
                <div><strong>Định dạng thực tế:</strong> ${escapeStudioText(fmt.fullLabel)}${doc.fileSize ? ` · <strong>Dung lượng:</strong> ${escapeStudioText(doc.fileSize)}` : ''}</div>
                ${fmt.isSampleImage && check.ok ? `<img src="${escapeStudioText(check.safeUrl)}" alt="${escapeStudioText(doc.title)}" style="width:100%;max-height:240px;object-fit:cover;border-radius:10px;border:1px solid #e2e8f0;">` : ''}
                ${fmt.isSampleImage ? `<div class="ws-doc-gate-note" style="margin-top:0;"><strong>Tệp minh họa (${escapeStudioText(fmt.ext)}):</strong> Mục này đang gắn ảnh minh họa định dạng ${escapeStudioText(fmt.ext)}. Dán URL tệp <code>.pdf</code> thật vào bảng Thuộc tính khối bên phải để đổi sang tài liệu PDF.</div>` : ''}
                ${doc.desc ? `<p style="margin:0;color:#475569;">${escapeStudioText(doc.desc)}</p>` : ''}
                ${nb.leadGateEnabled ? `
                    <div class="ws-doc-gate-note" style="margin-top:0;">
                        <strong>Chế độ cổng nhận file (Mô phỏng cục bộ):</strong> Hệ thống hiện chưa kết nối backend thu Lead nên ô SĐT/Email dưới đây bị khóa gửi thật và <strong>không lưu trữ số điện thoại</strong>.
                    </div>
                    <input type="tel" class="input" disabled placeholder="Số điện thoại (chỉ kích hoạt khi có backend hỗ trợ)">
                ` : ''}
                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
                    ${check.ok
                        ? `<a class="btn btn-primary btn-sm" href="${escapeStudioText(check.safeUrl)}" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-arrow-up-right-from-square"></i> ${escapeStudioText(fmt.viewBtn)} (${escapeStudioText(check.host)})</a>
                           <a class="btn btn-secondary btn-sm" href="${escapeStudioText(check.safeUrl)}" target="_blank" rel="noopener noreferrer" download><i class="fa-solid fa-download"></i> ${escapeStudioText(fmt.dlBtn)}</a>`
                        : `<span class="media-url-bad">Đã chặn URL không hợp lệ (${escapeStudioText(check.reason)}). Chỉ cho phép HTTPS hoặc assets/...</span>`}
                    <button type="button" class="btn btn-secondary btn-sm" data-b-act="close-doc">Đóng</button>
                </div>
            `;
            document.getElementById('studioDocPreviewModal').classList.add('open');
        }
        function closeStudioDocPreview() {
            document.getElementById('studioDocPreviewModal').classList.remove('open');
        }

        // Dynamic Right-Hand Property Inspector for all block types and arrays
        function renderMediaInspector(active) {
            const host = document.getElementById('propMediaInspector');
            if (!host) return;
            const hasSpecial = active && (
                MEDIA_BLOCK_TYPES.includes(active.type) ||
                ['location', 'stats', 'form', 'pricing', 'features', 'floorplan', 'testimonials', 'workflow', 'case_study', 'booking', 'ecommerce'].includes(active.type) ||
                (active.type === 'hero' && Array.isArray(active.metrics) && active.metrics.length)
            );
            if (!hasSpecial) {
                host.style.display = 'none';
                host.innerHTML = '';
                return;
            }
            const nb = normalizeMediaBlock(active);
            const bid = escapeStudioText(active.id);
            host.style.display = 'flex';

            if (active.type === 'gallery') {
                host.innerHTML = `
                    <div>
                        <label class="field-label">Kiểu hiển thị Thư viện ảnh (Schema v${nb.schemaVersion})</label>
                        <select class="select" id="propGalleryLayout" data-b-mut-layout="${bid}">
                            <option value="grid" ${nb.layout === 'grid' ? 'selected' : ''}>Lưới 3 cột (Grid)</option>
                            <option value="masonry" ${nb.layout === 'masonry' ? 'selected' : ''}>Masonry so le</option>
                            <option value="carousel" ${nb.layout === 'carousel' ? 'selected' : ''}>Slide vuốt ngang (Carousel)</option>
                        </select>
                    </div>
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                        <strong style="font-size:0.78rem;">Danh sách ảnh (${nb.items.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:gallery"><i class="fa-solid fa-plus"></i> Thêm ảnh</button>
                    </div>
                    ${nb.items.map((it, idx) => `
                        <div class="media-insp-item">
                            <div class="media-insp-row">
                                <img src="${escapeStudioText(it.image)}" alt="" style="width:40px;height:28px;border-radius:6px;object-fit:cover;">
                                <input type="text" class="input" style="font-size:0.74rem;padding:4px 7px;" value="${escapeStudioText(it.title)}" placeholder="Chú thích ảnh" data-b-upd-mitem="${bid}:items:${idx}:title">
                                <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:items:${idx}" title="Xóa"><i class="fa-solid fa-trash"></i></button>
                            </div>
                            <div class="media-insp-row">
                                <input type="text" class="input" style="font-size:0.72rem;padding:4px 7px;flex:1;" value="${escapeStudioText(it.category)}" placeholder="Nhóm ảnh (VD: Nhà mẫu)" data-b-upd-mitem="${bid}:items:${idx}:category">
                                <button type="button" class="btn btn-secondary btn-xs" data-b-pick-mitem="${bid}:items:${idx}:image"><i class="fa-solid fa-images"></i> Đổi ảnh</button>
                            </div>
                        </div>
                    `).join('')}
                `;
            } else if (active.type === 'video_gallery') {
                host.innerHTML = `
                    <div>
                        <label class="field-label">Bố cục Thư viện Video (Schema v${nb.schemaVersion})</label>
                        <select class="select" data-b-mut-layout="${bid}">
                            <option value="featured" ${nb.layout === 'featured' ? 'selected' : ''}>1 Video lớn + Danh sách chọn</option>
                            <option value="grid" ${nb.layout === 'grid' ? 'selected' : ''}>Lưới 2 cột</option>
                        </select>
                    </div>
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                        <strong style="font-size:0.78rem;">Danh sách Video (${nb.videos.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:video_gallery"><i class="fa-solid fa-plus"></i> Thêm video</button>
                    </div>
                    ${nb.videos.map((v, idx) => {
                        const vc = sanitizeVideoOrMp4(v.url);
                        return `
                            <div class="media-insp-item">
                                <div class="media-insp-row">
                                    <input type="text" class="input" style="font-size:0.74rem;padding:4px 7px;flex:1;" value="${escapeStudioText(v.title)}" placeholder="Tiêu đề video" data-b-upd-mitem="${bid}:videos:${idx}:title">
                                    <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:videos:${idx}"><i class="fa-solid fa-trash"></i></button>
                                </div>
                                <input type="text" class="input mono" style="font-size:0.7rem;padding:4px 7px;" value="${escapeStudioText(v.url)}" placeholder="https://youtube.com/... hoặc assets/...mp4" data-b-upd-mitem="${bid}:videos:${idx}:url">
                                <div class="media-insp-row" style="justify-content:space-between;">
                                    <span class="${vc.ok ? 'media-url-ok' : 'media-url-bad'}">${vc.ok ? '✓ ' + escapeStudioText(vc.host) : '⚠ ' + escapeStudioText(vc.reason)}</span>
                                    <button type="button" class="btn btn-secondary btn-xs" data-b-pick-mitem="${bid}:videos:${idx}:poster"><i class="fa-solid fa-image"></i> Ảnh bìa</button>
                                </div>
                            </div>
                        `;
                    }).join('')}
                `;
            } else if (active.type === 'short_video') {
                host.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                        <strong style="font-size:0.78rem;">Video ngắn 9:16 (${nb.shorts.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:short_video"><i class="fa-solid fa-plus"></i> Thêm clip</button>
                    </div>
                    ${nb.shorts.map((s, idx) => {
                        const sc = sanitizeVideoOrMp4(s.url);
                        return `
                            <div class="media-insp-item">
                                <div class="media-insp-row">
                                    <input type="text" class="input" style="font-size:0.74rem;padding:4px 7px;flex:1;" value="${escapeStudioText(s.title)}" data-b-upd-mitem="${bid}:shorts:${idx}:title">
                                    <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:shorts:${idx}"><i class="fa-solid fa-trash"></i></button>
                                </div>
                                <input type="text" class="input mono" style="font-size:0.7rem;padding:4px 7px;" value="${escapeStudioText(s.url)}" placeholder="YouTube Shorts / Vimeo / MP4" data-b-upd-mitem="${bid}:shorts:${idx}:url">
                                <div class="media-insp-row">
                                    <input type="text" class="input" style="font-size:0.72rem;padding:4px 7px;flex:1;" value="${escapeStudioText(s.ctaText)}" placeholder="Chữ nút CTA" data-b-upd-mitem="${bid}:shorts:${idx}:ctaText">
                                    <button type="button" class="btn btn-secondary btn-xs" data-b-pick-mitem="${bid}:shorts:${idx}:poster"><i class="fa-solid fa-image"></i> Bìa</button>
                                </div>
                                <span class="${sc.ok ? 'media-url-ok' : 'media-url-bad'}">${sc.ok ? '✓ ' + escapeStudioText(sc.host) : '⚠ ' + escapeStudioText(sc.reason)}</span>
                            </div>
                        `;
                    }).join('')}
                `;
            } else if (active.type === 'document_library') {
                host.innerHTML = `
                    <label style="display:flex;align-items:center;gap:8px;font-size:0.75rem;font-weight:700;cursor:pointer;">
                        <input type="checkbox" ${nb.leadGateEnabled ? 'checked' : ''} data-b-mut-leadgate="${bid}">
                        <span>Bật cổng nhận file (Mô phỏng — không lưu SĐT thật)</span>
                    </label>
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                        <strong style="font-size:0.78rem;">Tài liệu PDF (${nb.documents.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:document_library"><i class="fa-solid fa-plus"></i> Thêm tài liệu</button>
                    </div>
                    ${nb.documents.map((d, idx) => {
                        const dc = sanitizeMediaUrl(d.url, 'pdf');
                        const fmt = detectDocumentFormat(d.url, d.fileType);
                        return `
                            <div class="media-insp-item">
                                <div class="media-insp-row">
                                    <input type="text" class="input" style="font-size:0.74rem;padding:4px 7px;flex:1;" value="${escapeStudioText(d.title)}" data-b-upd-mitem="${bid}:documents:${idx}:title">
                                    <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:documents:${idx}"><i class="fa-solid fa-trash"></i></button>
                                </div>
                                <input type="text" class="input mono" style="font-size:0.7rem;padding:4px 7px;" value="${escapeStudioText(d.url)}" placeholder="https://...pdf hoặc assets/..." data-b-upd-mitem="${bid}:documents:${idx}:url">
                                <span class="${dc.ok ? 'media-url-ok' : 'media-url-bad'}">${dc.ok ? '✓ ' + escapeStudioText(fmt.fullLabel) + ' (' + escapeStudioText(dc.host) + ')' : '⚠ ' + escapeStudioText(dc.reason)}</span>
                            </div>
                        `;
                    }).join('')}
                `;
            } else if (active.type === 'virtual_tour_360') {
                host.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                        <strong style="font-size:0.78rem;">Không gian 360° (${nb.scenes.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:virtual_tour_360"><i class="fa-solid fa-plus"></i> Thêm cảnh</button>
                    </div>
                    ${nb.scenes.map((sc, idx) => {
                        const tc = sanitizeMediaUrl(sc.embedUrl, 'embed_tour');
                        return `
                            <div class="media-insp-item">
                                <div class="media-insp-row">
                                    <input type="text" class="input" style="font-size:0.74rem;padding:4px 7px;flex:1;" value="${escapeStudioText(sc.label)}" data-b-upd-mitem="${bid}:scenes:${idx}:label">
                                    <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:scenes:${idx}"><i class="fa-solid fa-trash"></i></button>
                                </div>
                                <input type="text" class="input mono" style="font-size:0.7rem;padding:4px 7px;" value="${escapeStudioText(sc.embedUrl)}" placeholder="Matterport / Kuula / Google Maps Embed" data-b-upd-mitem="${bid}:scenes:${idx}:embedUrl">
                                <div class="media-insp-row" style="justify-content:space-between;">
                                    <span class="${tc.ok ? 'media-url-ok' : 'media-url-bad'}">${tc.ok ? '✓ ' + escapeStudioText(tc.host) : '⚠ ' + escapeStudioText(tc.reason)}</span>
                                    <button type="button" class="btn btn-secondary btn-xs" data-b-pick-mitem="${bid}:scenes:${idx}:previewImage"><i class="fa-solid fa-image"></i> Ảnh nền</button>
                                </div>
                            </div>
                        `;
                    }).join('')}
                `;
            } else if (active.type === 'before_after') {
                host.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                        <strong style="font-size:0.78rem;">Cặp so sánh (${nb.pairs.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:before_after"><i class="fa-solid fa-plus"></i> Thêm cặp</button>
                    </div>
                    ${nb.pairs.map((pr, idx) => `
                        <div class="media-insp-item">
                            <div class="media-insp-row">
                                <input type="text" class="input" style="font-size:0.74rem;padding:4px 7px;flex:1;" value="${escapeStudioText(pr.title)}" data-b-upd-mitem="${bid}:pairs:${idx}:title">
                                <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:pairs:${idx}"><i class="fa-solid fa-trash"></i></button>
                            </div>
                            <div class="media-insp-row">
                                <button type="button" class="btn btn-secondary btn-xs" style="flex:1;" data-b-pick-mitem="${bid}:pairs:${idx}:beforeImage"><i class="fa-solid fa-image"></i> Ảnh Trước</button>
                                <button type="button" class="btn btn-secondary btn-xs" style="flex:1;" data-b-pick-mitem="${bid}:pairs:${idx}:afterImage"><i class="fa-solid fa-image"></i> Ảnh Sau</button>
                            </div>
                        </div>
                    `).join('')}
                `;
            } else if (active.type === 'location') {
                const distances = Array.isArray(active.distances) && active.distances.length ? active.distances : (TPL_LIB?.BLOCK_PRESETS?.location?.distances || []);
                if (!Array.isArray(active.distances)) active.distances = JSON.parse(JSON.stringify(distances));
                host.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:6px;border-bottom:1px solid var(--border-color);">
                        <strong style="font-size:0.78rem;color:var(--text-primary);"><i class="fa-solid fa-clock"></i> Mốc thời gian & Tiện ích (${distances.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:location"><i class="fa-solid fa-plus"></i> Thêm mốc</button>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:8px;">
                        ${distances.map((d, idx) => `
                            <div class="media-insp-item" style="padding:8px;background:var(--bg-canvas);border:1px solid var(--border-color);border-radius:8px;">
                                <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
                                    <span style="font-size:0.72rem;font-weight:700;color:var(--text-muted);min-width:44px;">Mốc #${idx + 1}</span>
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;width:105px;font-weight:700;" value="${escapeStudioText(d.time || '')}" placeholder="VD: 5 Phút" data-b-upd-mitem="${bid}:distances:${idx}:time" title="Thời gian di chuyển">
                                    <button type="button" class="btn btn-danger-outline btn-xs" style="margin-left:auto;" data-b-rm-mitem="${bid}:distances:${idx}" title="Xóa mốc này"><i class="fa-solid fa-trash"></i></button>
                                </div>
                                <div>
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;width:100%;" value="${escapeStudioText(d.place || '')}" placeholder="Tên địa điểm / tiện ích kết nối" data-b-upd-mitem="${bid}:distances:${idx}:place" title="Địa điểm / Tiện ích kết nối">
                                </div>
                            </div>
                        `).join('')}
                    </div>
                `;
            } else if (active.type === 'stats' || (active.type === 'hero' && Array.isArray(active.metrics) && active.metrics.length)) {
                const metrics = Array.isArray(active.metrics) ? active.metrics : [];
                host.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:6px;border-bottom:1px solid var(--border-color);">
                        <strong style="font-size:0.78rem;color:var(--text-primary);"><i class="fa-solid fa-chart-simple"></i> Chỉ số nổi bật (${metrics.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:${active.type}"><i class="fa-solid fa-plus"></i> Thêm chỉ số</button>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:8px;">
                        ${metrics.map((m, idx) => `
                            <div class="media-insp-item" style="padding:8px;background:var(--bg-canvas);border:1px solid var(--border-color);border-radius:8px;">
                                <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
                                    <span style="font-size:0.72rem;font-weight:700;color:var(--text-muted);min-width:32px;">#${idx + 1}</span>
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;width:105px;font-weight:700;" value="${escapeStudioText(m.v || '')}" placeholder="VD: 170 ha" data-b-upd-mitem="${bid}:metrics:${idx}:v" title="Giá trị chỉ số">
                                    <button type="button" class="btn btn-danger-outline btn-xs" style="margin-left:auto;" data-b-rm-mitem="${bid}:metrics:${idx}" title="Xóa chỉ số này"><i class="fa-solid fa-trash"></i></button>
                                </div>
                                <div>
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;width:100%;" value="${escapeStudioText(m.l || '')}" placeholder="Mô tả / Nhãn chỉ số" data-b-upd-mitem="${bid}:metrics:${idx}:l" title="Mô tả chỉ số">
                                </div>
                            </div>
                        `).join('')}
                    </div>
                `;
            } else if (active.type === 'form') {
                const bullets = Array.isArray(active.bullets) && active.bullets.length ? active.bullets : [
                    'Tư vấn trực tiếp 1-1 bởi chuyên viên phụ trách',
                    'Nhận bảng giá & ưu đãi chi tiết trong 15 phút',
                    'Bảo mật tuyệt đối thông tin khách hàng'
                ];
                if (!Array.isArray(active.bullets)) active.bullets = JSON.parse(JSON.stringify(bullets));
                const fields = Array.isArray(active.fields) && active.fields.length ? active.fields : [
                    'Họ và tên quý khách',
                    'Số điện thoại / Zalo',
                    'Phân khu quan tâm (Canaria / Khu 1A / EHomeS)'
                ];
                if (!Array.isArray(active.fields)) active.fields = JSON.parse(JSON.stringify(fields));
                host.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:6px;border-bottom:1px solid var(--border-color);">
                        <strong style="font-size:0.78rem;color:var(--text-primary);"><i class="fa-solid fa-list-check"></i> Cam kết & Quyền lợi (${bullets.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:form_bullet"><i class="fa-solid fa-plus"></i> Thêm cam kết</button>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:6px;">
                        ${bullets.map((bl, idx) => `
                            <div class="media-insp-item" style="padding:6px 8px;background:var(--bg-canvas);border:1px solid var(--border-color);border-radius:8px;display:flex;gap:6px;align-items:center;">
                                <span style="color:var(--text-muted);font-size:0.72rem;font-weight:700;min-width:18px;">${idx + 1}.</span>
                                <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;flex:1;" value="${escapeStudioText(typeof bl === 'object' ? (bl.text || bl.title || '') : bl)}" placeholder="Nội dung cam kết / ưu đãi" data-b-upd-mitem="${bid}:bullets:${idx}:_raw_" title="Sửa cam kết">
                                <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:bullets:${idx}" title="Xóa cam kết này"><i class="fa-solid fa-trash"></i></button>
                            </div>
                        `).join('')}
                    </div>
                    <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:6px;margin-top:10px;border-bottom:1px solid var(--border-color);">
                        <strong style="font-size:0.78rem;color:var(--text-primary);"><i class="fa-solid fa-keyboard"></i> Ô gợi ý nhập Form (${fields.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:form_field"><i class="fa-solid fa-plus"></i> Thêm ô</button>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:6px;">
                        ${fields.map((fld, idx) => `
                            <div class="media-insp-item" style="padding:6px 8px;background:var(--bg-canvas);border:1px solid var(--border-color);border-radius:8px;display:flex;gap:6px;align-items:center;">
                                <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;flex:1;" value="${escapeStudioText(typeof fld === 'object' ? (fld.name || fld.label || '') : fld)}" placeholder="Gợi ý ô nhập (VD: Số điện thoại / Zalo)" data-b-upd-mitem="${bid}:fields:${idx}:_raw_">
                                <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:fields:${idx}" title="Xóa ô nhập này"><i class="fa-solid fa-trash"></i></button>
                            </div>
                        `).join('')}
                    </div>
                `;
            } else if (active.type === 'pricing') {
                const items = Array.isArray(active.items) && active.items.length ? active.items : [
                    { title: 'Gói Cơ bản', price: '990.000đ', meta: 'Đầy đủ tính năng khởi tạo nhanh', tag: 'Tiết kiệm', cta: 'Chọn gói' },
                    { title: 'Gói Chuyên nghiệp', price: '2.490.000đ', meta: 'Ưu tiên hỗ trợ & tùy biến', tag: 'Khuyên dùng', cta: 'Đăng ký ngay' },
                    { title: 'Gói Doanh nghiệp', price: 'Liên hệ', meta: 'Giải pháp may đo riêng', tag: 'Enterprise', cta: 'Nhận báo giá' }
                ];
                if (!Array.isArray(active.items)) active.items = JSON.parse(JSON.stringify(items));
                host.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:6px;border-bottom:1px solid var(--border-color);">
                        <strong style="font-size:0.78rem;color:var(--text-primary);"><i class="fa-solid fa-tags"></i> Danh sách gói giá (${items.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:pricing"><i class="fa-solid fa-plus"></i> Thêm gói</button>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:8px;">
                        ${items.map((it, idx) => `
                            <div class="media-insp-item" style="padding:8px;background:var(--bg-canvas);border:1px solid var(--border-color);border-radius:8px;">
                                <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;font-weight:700;flex:1;" value="${escapeStudioText(it.title || '')}" placeholder="Tên gói" data-b-upd-mitem="${bid}:items:${idx}:title">
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;width:95px;font-weight:700;color:var(--brand-primary);" value="${escapeStudioText(it.price || '')}" placeholder="Giá" data-b-upd-mitem="${bid}:items:${idx}:price">
                                    <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:items:${idx}" title="Xóa gói"><i class="fa-solid fa-trash"></i></button>
                                </div>
                                <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
                                    <input type="text" class="input" style="font-size:0.72rem;padding:4px 8px;width:95px;" value="${escapeStudioText(it.tag || '')}" placeholder="Tag (VD: Tiết kiệm)" data-b-upd-mitem="${bid}:items:${idx}:tag">
                                    <input type="text" class="input" style="font-size:0.72rem;padding:4px 8px;flex:1;" value="${escapeStudioText(it.cta || '')}" placeholder="Nút CTA" data-b-upd-mitem="${bid}:items:${idx}:cta">
                                </div>
                                <input type="text" class="input" style="font-size:0.72rem;padding:4px 8px;width:100%;" value="${escapeStudioText(it.meta || '')}" placeholder="Mô tả quyền lợi gói" data-b-upd-mitem="${bid}:items:${idx}:meta">
                            </div>
                        `).join('')}
                    </div>
                `;
            } else if (active.type === 'features') {
                const items = Array.isArray(active.items) && active.items.length ? active.items : [
                    { icon: 'fa-star', title: 'Điểm nổi bật 1', desc: 'Mô tả chi tiết giá trị mang lại.' },
                    { icon: 'fa-shield-halved', title: 'Điểm nổi bật 2', desc: 'Mô tả chi tiết giá trị mang lại.' }
                ];
                if (!Array.isArray(active.items)) active.items = JSON.parse(JSON.stringify(items));
                host.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:6px;border-bottom:1px solid var(--border-color);">
                        <strong style="font-size:0.78rem;color:var(--text-primary);"><i class="fa-solid fa-list-ul"></i> Điểm nổi bật / Tính năng (${items.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:features"><i class="fa-solid fa-plus"></i> Thêm mục</button>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:8px;">
                        ${items.map((it, idx) => `
                            <div class="media-insp-item" style="padding:8px;background:var(--bg-canvas);border:1px solid var(--border-color);border-radius:8px;">
                                <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;font-weight:700;flex:1;" value="${escapeStudioText(it.title || '')}" placeholder="Tiêu đề mục" data-b-upd-mitem="${bid}:items:${idx}:title">
                                    <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:items:${idx}" title="Xóa"><i class="fa-solid fa-trash"></i></button>
                                </div>
                                <input type="text" class="input" style="font-size:0.72rem;padding:4px 8px;width:100%;" value="${escapeStudioText(it.desc || '')}" placeholder="Mô tả chi tiết" data-b-upd-mitem="${bid}:items:${idx}:desc">
                            </div>
                        `).join('')}
                    </div>
                `;
            } else if (active.type === 'floorplan') {
                const plans = Array.isArray(active.plans) && active.plans.length ? active.plans : (TPL_LIB?.BLOCK_PRESETS?.floorplan?.plans || []);
                if (!Array.isArray(active.plans)) active.plans = JSON.parse(JSON.stringify(plans));
                host.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:6px;border-bottom:1px solid var(--border-color);">
                        <strong style="font-size:0.78rem;color:var(--text-primary);"><i class="fa-solid fa-layer-group"></i> Mặt bằng phân khu / căn hộ (${plans.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:floorplan"><i class="fa-solid fa-plus"></i> Thêm mẫu</button>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:8px;">
                        ${plans.map((p, idx) => `
                            <div class="media-insp-item" style="padding:8px;background:var(--bg-canvas);border:1px solid var(--border-color);border-radius:8px;">
                                <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;width:95px;font-weight:700;" value="${escapeStudioText(p.label || '')}" placeholder="Tên tab" data-b-upd-mitem="${bid}:plans:${idx}:label">
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;flex:1;font-weight:700;" value="${escapeStudioText(p.title || '')}" placeholder="Tên thiết kế" data-b-upd-mitem="${bid}:plans:${idx}:title">
                                    <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:plans:${idx}" title="Xóa"><i class="fa-solid fa-trash"></i></button>
                                </div>
                                <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
                                    <input type="text" class="input" style="font-size:0.72rem;padding:4px 8px;width:90px;" value="${escapeStudioText(p.area || '')}" placeholder="Diện tích" data-b-upd-mitem="${bid}:plans:${idx}:area">
                                    <input type="text" class="input" style="font-size:0.72rem;padding:4px 8px;flex:1;" value="${escapeStudioText(p.price || '')}" placeholder="Giá dự kiến" data-b-upd-mitem="${bid}:plans:${idx}:price">
                                </div>
                                <input type="text" class="input" style="font-size:0.72rem;padding:4px 8px;width:100%;margin-bottom:6px;" value="${escapeStudioText(p.specs || '')}" placeholder="Thông số kỹ thuật" data-b-upd-mitem="${bid}:plans:${idx}:specs">
                                <button type="button" class="btn btn-secondary btn-xs" style="width:100%;" data-b-pick-mitem="${bid}:plans:${idx}:image"><i class="fa-solid fa-image"></i> Đổi ảnh mặt bằng</button>
                            </div>
                        `).join('')}
                    </div>
                `;
            } else if (active.type === 'testimonials') {
                const reviews = Array.isArray(active.reviews) && active.reviews.length ? active.reviews : (TPL_LIB?.BLOCK_PRESETS?.testimonials?.reviews || []);
                if (!Array.isArray(active.reviews)) active.reviews = JSON.parse(JSON.stringify(reviews));
                host.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:6px;border-bottom:1px solid var(--border-color);">
                        <strong style="font-size:0.78rem;color:var(--text-primary);"><i class="fa-solid fa-comments"></i> Đánh giá khách hàng (${reviews.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:testimonials"><i class="fa-solid fa-plus"></i> Thêm đánh giá</button>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:8px;">
                        ${reviews.map((r, idx) => `
                            <div class="media-insp-item" style="padding:8px;background:var(--bg-canvas);border:1px solid var(--border-color);border-radius:8px;">
                                <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;font-weight:700;flex:1;" value="${escapeStudioText(r.author || r.name || '')}" placeholder="Tên khách hàng" data-b-upd-mitem="${bid}:reviews:${idx}:author">
                                    <input type="text" class="input" style="font-size:0.72rem;padding:4px 8px;width:110px;" value="${escapeStudioText(r.role || '')}" placeholder="Vai trò" data-b-upd-mitem="${bid}:reviews:${idx}:role">
                                    <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:reviews:${idx}" title="Xóa"><i class="fa-solid fa-trash"></i></button>
                                </div>
                                <textarea class="textarea" rows="2" style="font-size:0.72rem;padding:4px 8px;width:100%;" placeholder="Lời chia sẻ" data-b-upd-mitem="${bid}:reviews:${idx}:text">${escapeStudioText(r.text || r.quote || '')}</textarea>
                            </div>
                        `).join('')}
                    </div>
                `;
            } else if (active.type === 'workflow') {
                const steps = Array.isArray(active.steps) && active.steps.length ? active.steps : (TPL_LIB?.BLOCK_PRESETS?.workflow?.steps || []);
                if (!Array.isArray(active.steps)) active.steps = JSON.parse(JSON.stringify(steps));
                host.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:6px;border-bottom:1px solid var(--border-color);">
                        <strong style="font-size:0.78rem;color:var(--text-primary);"><i class="fa-solid fa-diagram-project"></i> Các bước quy trình (${steps.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:workflow"><i class="fa-solid fa-plus"></i> Thêm bước</button>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:8px;">
                        ${steps.map((s, idx) => `
                            <div class="media-insp-item" style="padding:8px;background:var(--bg-canvas);border:1px solid var(--border-color);border-radius:8px;">
                                <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;width:60px;font-weight:700;" value="${escapeStudioText(s.step || '')}" placeholder="01" data-b-upd-mitem="${bid}:steps:${idx}:step">
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;font-weight:700;flex:1;" value="${escapeStudioText(s.title || '')}" placeholder="Tên bước" data-b-upd-mitem="${bid}:steps:${idx}:title">
                                    <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:steps:${idx}" title="Xóa"><i class="fa-solid fa-trash"></i></button>
                                </div>
                                <input type="text" class="input" style="font-size:0.72rem;padding:4px 8px;width:100%;" value="${escapeStudioText(s.desc || '')}" placeholder="Mô tả bước" data-b-upd-mitem="${bid}:steps:${idx}:desc">
                            </div>
                        `).join('')}
                    </div>
                `;
            } else if (active.type === 'case_study') {
                const cases = Array.isArray(active.cases) && active.cases.length ? active.cases : (TPL_LIB?.BLOCK_PRESETS?.case_study?.cases || []);
                if (!Array.isArray(active.cases)) active.cases = JSON.parse(JSON.stringify(cases));
                host.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:6px;border-bottom:1px solid var(--border-color);">
                        <strong style="font-size:0.78rem;color:var(--text-primary);"><i class="fa-solid fa-award"></i> Dự án tiêu biểu (${cases.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:case_study"><i class="fa-solid fa-plus"></i> Thêm dự án</button>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:8px;">
                        ${cases.map((c, idx) => `
                            <div class="media-insp-item" style="padding:8px;background:var(--bg-canvas);border:1px solid var(--border-color);border-radius:8px;">
                                <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;width:80px;font-weight:700;color:var(--brand-primary);" value="${escapeStudioText(c.metric || '')}" placeholder="Chỉ số" data-b-upd-mitem="${bid}:cases:${idx}:metric">
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;font-weight:700;flex:1;" value="${escapeStudioText(c.client || '')}" placeholder="Tên dự án" data-b-upd-mitem="${bid}:cases:${idx}:client">
                                    <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:cases:${idx}" title="Xóa"><i class="fa-solid fa-trash"></i></button>
                                </div>
                                <input type="text" class="input" style="font-size:0.72rem;padding:4px 8px;width:100%;" value="${escapeStudioText(c.detail || '')}" placeholder="Chi tiết kết quả" data-b-upd-mitem="${bid}:cases:${idx}:detail">
                            </div>
                        `).join('')}
                    </div>
                `;
            } else if (active.type === 'booking') {
                const slots = Array.isArray(active.slots) && active.slots.length ? active.slots : ['09:30', '11:00', '13:30', '15:00', '16:30'];
                if (!Array.isArray(active.slots)) active.slots = JSON.parse(JSON.stringify(slots));
                host.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:6px;border-bottom:1px solid var(--border-color);">
                        <strong style="font-size:0.78rem;color:var(--text-primary);"><i class="fa-solid fa-calendar-check"></i> Khung giờ hẹn (${slots.length})</strong>
                        <button type="button" class="btn btn-primary btn-xs" data-b-add-mitem="${bid}:booking"><i class="fa-solid fa-plus"></i> Thêm giờ</button>
                    </div>
                    <div style="display:flex;flex-wrap:wrap;gap:6px;">
                        ${slots.map((s, idx) => `
                            <div class="media-insp-item" style="padding:4px 6px;background:var(--bg-canvas);border:1px solid var(--border-color);border-radius:8px;display:flex;gap:4px;align-items:center;">
                                <input type="text" class="input" style="font-size:0.75rem;padding:3px 6px;width:75px;font-weight:700;" value="${escapeStudioText(s)}" placeholder="09:30" data-b-upd-mitem="${bid}:slots:${idx}:_raw_">
                                <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:slots:${idx}" title="Xóa"><i class="fa-solid fa-trash"></i></button>
                            </div>
                        `).join('')}
                    </div>
                `;
            } else if (active.type === 'ecommerce') {
                const items = Array.isArray(active.items) && active.items.length ? active.items : [
                    { title: 'Sản phẩm 01', price: 'Liên hệ', meta: 'Mô tả chi tiết', tag: 'Nổi bật', image: 'assets/images/re_mega_condo_balcony_view.jpg', cta: 'Xem chi tiết' }
                ];
                if (!Array.isArray(active.items)) active.items = JSON.parse(JSON.stringify(items));
                host.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:6px;border-bottom:1px solid var(--border-color);">
                        <strong style="font-size:0.78rem;color:var(--text-primary);"><i class="fa-solid fa-cart-shopping"></i> Danh sách sản phẩm (${items.length})</strong>
                        <div style="display:flex;gap:4px;">
                            <button type="button" class="btn btn-secondary btn-xs" data-b-act="sync-store-products" data-b-bid="${bid}" title="Đồng bộ tất cả sản phẩm từ Cửa hàng vào khối"><i class="fa-solid fa-arrows-rotate"></i> Đồng bộ Shop</button>
                            <button type="button" class="btn btn-primary btn-xs" data-b-act="pick-store-product" data-b-bid="${bid}" title="Chọn 1 sản phẩm từ Cửa hàng thêm vào"><i class="fa-solid fa-plus"></i> Thêm từ Shop</button>
                        </div>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:8px;">
                        ${items.map((it, idx) => `
                            <div class="media-insp-item" style="padding:8px;background:var(--bg-canvas);border:1px solid var(--border-color);border-radius:8px;">
                                <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px;">
                                    <div style="width:36px;height:36px;border-radius:6px;overflow:hidden;border:1px solid var(--border-color);background:#fff;flex-shrink:0;">
                                        <img src="${resolveExportAssetUrl(it.image, false) || 'assets/images/re_mega_condo_balcony_view.jpg'}" style="width:100%;height:100%;object-fit:cover;" onerror="this.src='assets/images/re_mega_condo_balcony_view.jpg'">
                                    </div>
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;font-weight:700;flex:1;" value="${escapeStudioText(it.title || '')}" placeholder="Tên sản phẩm" data-b-upd-mitem="${bid}:items:${idx}:title">
                                    <input type="text" class="input" style="font-size:0.75rem;padding:4px 8px;width:95px;font-weight:700;color:var(--brand-primary);" value="${escapeStudioText(it.price || '')}" placeholder="Giá" data-b-upd-mitem="${bid}:items:${idx}:price">
                                    <button type="button" class="btn btn-danger-outline btn-xs" data-b-rm-mitem="${bid}:items:${idx}" title="Xóa"><i class="fa-solid fa-trash"></i></button>
                                </div>
                                <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
                                    <input type="text" class="input" style="font-size:0.72rem;padding:4px 8px;width:95px;" value="${escapeStudioText(it.tag || '')}" placeholder="Tag (Nổi bật)" data-b-upd-mitem="${bid}:items:${idx}:tag">
                                    <input type="text" class="input" style="font-size:0.72rem;padding:4px 8px;flex:1;" value="${escapeStudioText(it.meta || '')}" placeholder="Thông số ngắn" data-b-upd-mitem="${bid}:items:${idx}:meta">
                                </div>
                                <div style="display:flex;gap:6px;">
                                    <button type="button" class="btn btn-secondary btn-xs" style="flex:1;" data-b-pick-mitem="${bid}:items:${idx}:image"><i class="fa-solid fa-image"></i> Đổi ảnh</button>
                                    <button type="button" class="btn btn-secondary btn-xs" style="flex:1;" data-b-act="link-store-product" data-b-bid="${bid}" data-b-idx="${idx}"><i class="fa-solid fa-link"></i> Gán từ Shop</button>
                                </div>
                            </div>
                        `).join('')}
                    </div>
                `;
            }
        }

        function updateMediaItemField(blockId, arrKey, idx, field, val, fromInput) {
            window.BestSellStore.update(st => {
                const list = st.studioPages[currentPage] || [];
                const blk = list.find(x => x.id === blockId);
                if (blk && Array.isArray(blk[arrKey]) && blk[arrKey][idx] !== undefined) {
                    if (arrKey === 'documents' && field === 'url' && blk[arrKey][idx].url !== val) {
                        blk[arrKey][idx].fileSize = '';
                    }
                    if (field === '_raw_') {
                        blk[arrKey][idx] = val;
                    } else if (typeof blk[arrKey][idx] === 'object' && blk[arrKey][idx] !== null) {
                        blk[arrKey][idx][field] = val;
                    } else {
                        blk[arrKey][idx] = val;
                    }
                }
            });
            markStudioDirty();
            if (fromInput) {
                const blockEl = document.querySelector(`.canvas-block[data-block-id="${CSS.escape(blockId)}"]`);
                if (blockEl) {
                    const list = getBlocks();
                    const blk = list.find(x => x.id === blockId);
                    if (blk) {
                        const tmp = document.createElement('div');
                        tmp.innerHTML = renderBlockInnerHtml(blk);
                        const newInner = tmp.firstElementChild;
                        const curInner = blockEl.querySelector('.ws-site-inner');
                        if (newInner && curInner) {
                            curInner.replaceWith(newInner);
                            return;
                        }
                    }
                }
            }
            renderStudio();
        }

        function pickMediaForItem(blockId, arrKey, idx, field) {
            openBuilderMediaModal((url) => {
                updateMediaItemField(blockId, arrKey, idx, field, url, false);
            });
        }

        function addMediaBlockItem(blockId, type) {
            mutateBlockById(blockId, blk => {
                if (type === 'gallery') {
                    if (!Array.isArray(blk.items)) blk.items = [];
                    blk.items.push({ title: 'Ảnh mới ' + (blk.items.length + 1), category: 'Tiện ích', image: 'assets/images/re_mega_condo_balcony_view.jpg' });
                } else if (type === 'video_gallery') {
                    if (!Array.isArray(blk.videos)) blk.videos = [];
                    blk.videos.push({ title: 'Video minh họa mới #' + (blk.videos.length + 1) + ' (thay link thật)', duration: '', category: 'Video minh họa', poster: 'assets/images/re_pro_sales_gallery.jpg', url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' });
                } else if (type === 'short_video') {
                    if (!Array.isArray(blk.shorts)) blk.shorts = [];
                    blk.shorts.push({ title: 'Clip minh họa mới #' + (blk.shorts.length + 1) + ' (thay link thật)', duration: '', tag: 'Clip minh họa', poster: 'assets/images/re_pro_sky_clubhouse.jpg', url: 'https://www.youtube.com/watch?v=LXb3EKWsInQ', ctaText: 'Xem ngay', ctaUrl: '#form' });
                } else if (type === 'document_library') {
                    if (!Array.isArray(blk.documents)) blk.documents = [];
                    blk.documents.push({ title: 'Ảnh minh họa mới #' + (blk.documents.length + 1) + ' (thay bằng link .pdf thật)', fileType: 'JPG', fileSize: '939 KB', desc: 'Ảnh minh họa JPG; dán link .pdf thật vào Thuộc tính khối để đổi sang PDF.', url: 'assets/images/re_en_masterplan_aerial.jpg' });
                } else if (type === 'virtual_tour_360') {
                    if (!Array.isArray(blk.scenes)) blk.scenes = [];
                    blk.scenes.push({ label: 'Không gian mới ' + (blk.scenes.length + 1), tag: '360°', previewImage: 'assets/images/re_mega_condo_lobby_gallery.jpg', embedUrl: 'https://kuula.co/share/collection/7lP6r' });
                } else if (type === 'before_after') {
                    if (!Array.isArray(blk.pairs)) blk.pairs = [];
                    blk.pairs.push({ title: 'Cặp so sánh mới ' + (blk.pairs.length + 1), beforeLabel: 'Trước', afterLabel: 'Sau', beforeImage: 'assets/images/re_ext_milestone_foundation_news.jpg', afterImage: 'assets/images/re_en_emerald_interior.jpg', split: 50 });
                } else if (type === 'location') {
                    if (!Array.isArray(blk.distances)) blk.distances = [];
                    blk.distances.push({ time: '10 Phút', place: 'Địa điểm / Kết nối mới' });
                } else if (type === 'stats' || type === 'hero') {
                    if (!Array.isArray(blk.metrics)) blk.metrics = [];
                    blk.metrics.push({ v: '100+', l: 'Chỉ số mới' });
                } else if (type === 'form_bullet') {
                    if (!Array.isArray(blk.bullets)) blk.bullets = [];
                    blk.bullets.push('Cam kết / Quyền lợi tư vấn mới');
                } else if (type === 'form_field') {
                    if (!Array.isArray(blk.fields)) blk.fields = [];
                    blk.fields.push('Thông tin cần nhập');
                } else if (type === 'pricing') {
                    if (!Array.isArray(blk.items)) blk.items = [];
                    blk.items.push({ title: 'Gói mới ' + (blk.items.length + 1), price: 'Liên hệ', meta: 'Mô tả quyền lợi gói', tag: 'Mới', cta: 'Chọn gói' });
                } else if (type === 'features') {
                    if (!Array.isArray(blk.items)) blk.items = [];
                    blk.items.push({ icon: 'fa-star', title: 'Điểm nổi bật mới', desc: 'Mô tả chi tiết giá trị mang lại cho khách hàng.' });
                } else if (type === 'floorplan') {
                    if (!Array.isArray(blk.plans)) blk.plans = [];
                    blk.plans.push({ label: 'Mặt bằng ' + (blk.plans.length + 1), area: '75m²', title: 'Căn hộ mới', price: 'Liên hệ', specs: '2 Phòng ngủ · 2 WC', image: 'assets/images/re_ext_2br_isometric_layout.jpg' });
                } else if (type === 'testimonials') {
                    if (!Array.isArray(blk.reviews)) blk.reviews = [];
                    blk.reviews.push({ author: 'Khách hàng mới', role: 'Cư dân / Nhà đầu tư', text: 'Cảm nhận thực tế và đánh giá tích cực về dự án.' });
                } else if (type === 'workflow') {
                    if (!Array.isArray(blk.steps)) blk.steps = [];
                    const stepNum = String(blk.steps.length + 1).padStart(2, '0');
                    blk.steps.push({ step: stepNum, title: 'Bước ' + stepNum, desc: 'Mô tả các thao tác hoặc quy trình thực hiện.' });
                } else if (type === 'case_study') {
                    if (!Array.isArray(blk.cases)) blk.cases = [];
                    blk.cases.push({ metric: '100%', client: 'Dự án / Khách hàng mới', detail: 'Chi tiết thành quả và kết quả đạt được.' });
                } else if (type === 'booking') {
                    if (!Array.isArray(blk.slots)) blk.slots = [];
                    blk.slots.push('14:00');
                } else if (type === 'ecommerce') {
                    if (!Array.isArray(blk.items)) blk.items = [];
                    blk.items.push({ title: 'Sản phẩm mới ' + (blk.items.length + 1), price: 'Liên hệ báo giá', meta: 'Thông số chi tiết', tag: 'Mới', image: 'assets/images/re_mega_condo_balcony_view.jpg', cta: 'Xem chi tiết' });
                }
            });
        }

        function removeMediaBlockItem(blockId, arrKey, idx) {
            mutateBlockById(blockId, blk => {
                if (Array.isArray(blk[arrKey]) && blk[arrKey].length > 1) {
                    blk[arrKey].splice(idx, 1);
                } else {
                    window.showToast('Cần giữ tối thiểu 1 mục trong khối.', 'warn');
                }
            });
        }

        // Export HTML Preview & Save/Load Draft JSON (Schema v1 + legacy backward compatibility)
        const WORKER_PUBLIC_DEDICATED_TYPES = new Set([
            'header', 'hero', 'ecommerce', 'features', 'gallery', 'video_gallery',
            'short_video', 'document_library', 'virtual_tour_360', 'before_after',
            'stats', 'pricing', 'testimonials', 'faq', 'loan', 'floorplan',
            'location', 'api_code', 'booking', 'case_study', 'workflow', 'form'
        ]);
        const WORKER_PUBLIC_PARTIAL_TYPES = new Set(['gallery', 'testimonials']);

        function resolveExportAssetUrl(rawUrl, absoluteAssets) {
            const val = String(rawUrl ?? '').trim();
            if (!val) return '';
            if (!absoluteAssets) return val;
            if (/^(https?:|data:|blob:|#)/i.test(val)) return val;
            try { return new URL(val, window.location.href).href; } catch { return val; }
        }

        function stripBuilderEventAttrs(html) {
            return String(html || '').replace(/\s+on(?:click|input|change|keydown|keyup|submit)="[^"]*"/gi, '');
        }

        function renderExportBlockHtml(b, absoluteAssets) {
            const dark = isDarkHex(b.bg);
            const accent = b.accent || getActiveTemplate()?.accent || '#2563eb';
            const textColor = dark ? '#ffffff' : '#0f172a';
            const subColor = dark ? '#cbd5e1' : '#475569';
            const eyebrowStyle = dark
                ? 'background:rgba(255,255,255,0.14);color:#fde68a;border:1px solid rgba(255,255,255,0.22);'
                : `background:${accent}18;color:${accent};border:1px solid ${accent}33;`;
            const asset = (u) => escapeStudioText(resolveExportAssetUrl(u, absoluteAssets));

            if (b.type === 'gallery') {
                const nb = normalizeMediaBlock(b);
                const items = nb.items;
                const cats = Array.from(new Set(items.map(it => it.category).filter(Boolean)));
                const activeCat = (nb.activeCategory && nb.activeCategory !== 'all' && cats.includes(nb.activeCategory)) ? nb.activeCategory : 'all';
                const cardsHtml = items.map((it, idx) => {
                    const imgHref = asset(it.image);
                    const hidden = activeCat !== 'all' && it.category !== activeCat;
                    return `
                        <a class="ws-gallery-card" href="${imgHref}" target="_blank" rel="noopener noreferrer" data-exp-gal-item data-cat="${escapeStudioText(it.category)}" data-title="${escapeStudioText(it.title)}" data-caption="${escapeStudioText(it.caption || it.title)}" data-src="${imgHref}" data-idx="${idx}" style="${hidden ? 'display:none;' : ''}text-decoration:none;color:inherit;">
                            <img src="${imgHref}" alt="${escapeStudioText(it.title)}" loading="lazy">
                            <span class="ws-gallery-badge">${escapeStudioText(it.category)}</span>
                            <span class="ws-gallery-zoom" aria-hidden="true">🔍</span>
                            <div class="ws-gallery-cap">${escapeStudioText(it.title)}</div>
                        </a>
                    `;
                }).join('');
                const bodyHtml = nb.layout === 'masonry'
                    ? `<div class="ws-gallery-masonry">${cardsHtml}</div>`
                    : (nb.layout === 'carousel'
                        ? `<div class="ws-gallery-carousel-wrap">
                               <div class="ws-carousel-nav">
                                   <button type="button" class="ws-carousel-btn" data-exp-carousel-dir="-1" aria-label="Cuộn ảnh sang trái">‹</button>
                                   <button type="button" class="ws-carousel-btn" data-exp-carousel-dir="1" aria-label="Cuộn ảnh sang phải">›</button>
                               </div>
                               <div class="ws-gallery-carousel" data-exp-carousel>${cardsHtml}</div>
                           </div>`
                        : `<div class="ws-card-grid-3">${cardsHtml}</div>`);
                return `
                    <div class="ws-site-inner" data-exp-gallery style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        ${cats.length > 1 ? `
                            <div class="ws-media-filter-bar" role="tablist" aria-label="Nhóm thư viện ảnh">
                                <button type="button" role="tab" aria-selected="${activeCat === 'all'}" class="ws-media-chip ${activeCat === 'all' ? 'active' : ''}" data-exp-gal-cat="all">Tất cả (${items.length})</button>
                                ${cats.map(cat => `<button type="button" role="tab" aria-selected="${activeCat === cat}" class="ws-media-chip ${activeCat === cat ? 'active' : ''}" data-exp-gal-cat="${escapeStudioText(cat)}">${escapeStudioText(cat)}</button>`).join('')}
                            </div>
                        ` : ''}
                        ${bodyHtml}
                        ${b.cta ? `<div style="margin-top:14px;"><a href="#section-form" class="ws-btn-primary" style="background:${accent};text-decoration:none;">${escapeStudioText(b.cta)}</a></div>` : ''}
                    </div>
                `;
            }

            if (b.type === 'video_gallery') {
                const nb = normalizeMediaBlock(b);
                const vids = nb.videos;
                const activeIdx = Math.max(0, Math.min(vids.length - 1, nb.activeVideoIdx));
                const mainVid = vids[activeIdx];
                const mainCheck = sanitizeVideoOrMp4(mainVid.url);
                const renderVideoCard = (v, isMain) => {
                    const vc = sanitizeVideoOrMp4(v.url);
                    const posterSrc = asset(v.poster);
                    const mediaEl = (vc.ok && vc.mode === 'mp4' && !vc.isExternal)
                        ? `<video controls playsinline poster="${posterSrc}" src="${asset(vc.safeUrl)}" style="width:100%;aspect-ratio:16/9;background:#020617;display:block;"></video>`
                        : `<div class="ws-video-poster">
                               <img ${isMain ? 'data-exp-vid-poster' : ''} src="${posterSrc}" alt="${escapeStudioText(v.title)}" loading="lazy">
                               ${v.duration || isMain ? `<span class="ws-video-dur" ${isMain ? 'data-exp-vid-dur' : ''} style="${v.duration ? '' : 'display:none;'}">${escapeStudioText(v.duration)}</span>` : ''}
                           </div>`;
                    const actionEl = !vc.ok
                        ? `<span style="font-size:0.74rem;font-weight:700;color:#dc2626;">Nguồn không hợp lệ (${escapeStudioText(vc.reason)})</span>`
                        : (vc.mode === 'mp4' && !vc.isExternal
                            ? `<span style="font-size:0.74rem;font-weight:700;color:#15803d;">Phát trực tiếp tệp MP4 nội bộ</span>`
                            : `<a ${isMain ? 'data-exp-vid-link' : ''} class="ws-btn-primary" href="${escapeStudioText(vc.safeUrl)}" target="_blank" rel="noopener noreferrer" style="background:${accent};text-decoration:none;align-self:flex-start;margin-top:4px;font-size:0.78rem;padding:7px 12px;">Mở ở trang nguồn (${escapeStudioText(vc.host)}) →</a>`);
                    return `
                        <article class="ws-video-card" style="cursor:default;">
                            ${mediaEl}
                            <div class="ws-video-meta">
                                <span ${isMain ? 'data-exp-vid-meta' : ''} style="font-size:0.7rem;font-weight:700;color:${accent};">${escapeStudioText(v.category)} · ${vc.ok ? escapeStudioText(vc.host) : 'Cần kiểm tra URL'}</span>
                                <strong ${isMain ? 'data-exp-vid-title' : ''} style="font-size:${isMain ? '0.94rem' : '0.86rem'};line-height:1.35;">${escapeStudioText(v.title)}</strong>
                                ${actionEl}
                            </div>
                        </article>
                    `;
                };
                const contentHtml = nb.layout === 'grid'
                    ? `<div class="ws-video-grid-2">${vids.map(v => renderVideoCard(v, false)).join('')}</div>`
                    : `<div class="ws-video-featured-grid">
                           ${renderVideoCard(mainVid, true)}
                           <div class="ws-video-list">
                               ${vids.map((v, i) => {
                                   const vc = sanitizeVideoOrMp4(v.url);
                                   return `
                                       <button type="button" class="ws-video-list-item ${i === activeIdx ? 'active' : ''}" data-exp-vid-select="${i}" data-title="${escapeStudioText(v.title)}" data-poster="${asset(v.poster)}" data-dur="${escapeStudioText(v.duration)}" data-cat="${escapeStudioText(v.category)}" data-host="${escapeStudioText(vc.ok ? vc.host : 'Không hợp lệ')}" data-url="${escapeStudioText(vc.ok ? vc.safeUrl : '')}">
                                           <div class="ws-video-list-thumb">
                                               <img src="${asset(v.poster)}" alt="${escapeStudioText(v.title)}" loading="lazy">
                                               ${v.duration ? `<span class="ws-video-dur" style="bottom:3px;right:3px;font-size:0.62rem;">${escapeStudioText(v.duration)}</span>` : ''}
                                           </div>
                                           <div style="min-width:0;flex:1;">
                                               <div style="font-size:0.68rem;font-weight:700;color:${accent};">${escapeStudioText(v.category)}</div>
                                               <div style="font-size:0.78rem;font-weight:700;line-height:1.35;">${escapeStudioText(v.title)}</div>
                                           </div>
                                       </button>
                                   `;
                               }).join('')}
                           </div>
                       </div>`;
                return `
                    <div class="ws-site-inner" data-exp-video-gallery style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        ${contentHtml}
                    </div>
                `;
            }

            if (b.type === 'short_video') {
                const nb = normalizeMediaBlock(b);
                return `
                    <div class="ws-site-inner" data-exp-short-video style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-shorts-rail" aria-label="Danh sách video ngắn 9:16">
                            ${nb.shorts.map(s => {
                                const sc = sanitizeVideoOrMp4(s.url);
                                const ctaCheck = sanitizeMediaUrl(s.ctaUrl, 'link');
                                const ctaHref = ctaCheck.ok ? (ctaCheck.safeUrl === '#form' ? '#section-form' : ctaCheck.safeUrl) : '#section-form';
                                const posterSrc = asset(s.poster);
                                const posterWrap = (sc.ok && sc.mode === 'mp4' && !sc.isExternal)
                                    ? `<div class="ws-short-poster"><video controls playsinline poster="${posterSrc}" src="${asset(sc.safeUrl)}" style="width:100%;height:100%;object-fit:cover;"></video></div>`
                                    : (sc.ok
                                        ? `<a class="ws-short-poster" href="${escapeStudioText(sc.safeUrl)}" target="_blank" rel="noopener noreferrer" style="display:block;text-decoration:none;">
                                               <img src="${posterSrc}" alt="${escapeStudioText(s.title)}" loading="lazy">
                                               <span class="ws-gallery-badge">${escapeStudioText(s.tag)}</span>
                                               ${s.duration ? `<span class="ws-video-dur">${escapeStudioText(s.duration)}</span>` : ''}
                                               <div class="ws-short-overlay">
                                                   <strong style="font-size:0.78rem;line-height:1.3;display:block;">${escapeStudioText(s.title)}</strong>
                                                   <span style="display:inline-block;margin-top:6px;padding:3px 8px;border-radius:999px;background:rgba(37,99,235,0.92);color:#fff;font-size:0.66rem;font-weight:700;">Mở ở trang nguồn (${escapeStudioText(sc.host)}) →</span>
                                               </div>
                                           </a>`
                                        : `<div class="ws-short-poster"><img src="${posterSrc}" alt="${escapeStudioText(s.title)}" loading="lazy"><div class="ws-short-overlay"><strong>${escapeStudioText(s.title)}</strong><div style="font-size:0.66rem;color:#fca5a5;">Nguồn ngoài allowlist</div></div></div>`);
                                return `
                                    <article class="ws-short-card">
                                        ${posterWrap}
                                        <a class="ws-short-cta" href="${escapeStudioText(ctaHref)}" ${/^https:/i.test(ctaHref) ? 'target="_blank" rel="noopener noreferrer"' : ''}>
                                            <span>${escapeStudioText(s.ctaText)}</span>
                                            <span style="color:${accent};font-weight:900;">→</span>
                                        </a>
                                    </article>
                                `;
                            }).join('')}
                        </div>
                    </div>
                `;
            }

            if (b.type === 'document_library') {
                const nb = normalizeMediaBlock(b);
                return `
                    <div class="ws-site-inner" data-exp-doc-lib style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-doc-grid">
                            ${nb.documents.map(d => {
                                const dc = sanitizeMediaUrl(d.url, 'pdf');
                                const fmt = detectDocumentFormat(d.url, d.fileType);
                                const href = dc.ok ? asset(dc.safeUrl) : '';
                                const metaLine = d.fileSize ? `${fmt.fullLabel} · ${d.fileSize}` : fmt.fullLabel;
                                return `
                                    <article class="ws-doc-card">
                                        <div class="ws-doc-head">
                                            <span class="ws-doc-icon" aria-hidden="true" style="${fmt.isSampleImage ? 'background:rgba(37,99,235,0.12);color:#1d4ed8;' : ''}">${escapeStudioText(fmt.badge)}</span>
                                            <div style="min-width:0;flex:1;">
                                                <strong style="font-size:0.86rem;line-height:1.35;display:block;">${escapeStudioText(d.title)}</strong>
                                                <span style="font-size:0.7rem;color:#64748b;font-weight:700;">${escapeStudioText(metaLine)}</span>
                                            </div>
                                        </div>
                                        ${d.desc ? `<p style="margin:0;font-size:0.76rem;color:#475569;line-height:1.45;">${escapeStudioText(d.desc)}</p>` : ''}
                                        <div class="ws-doc-actions">
                                            ${dc.ok
                                                ? `<a class="btn btn-secondary btn-xs" href="${href}" target="_blank" rel="noopener noreferrer">${escapeStudioText(fmt.viewBtn)}</a>
                                                   <a class="btn btn-primary btn-xs" href="${href}" target="_blank" rel="noopener noreferrer" download>${escapeStudioText(fmt.dlBtn)}</a>`
                                                : `<span style="font-size:0.72rem;color:#dc2626;font-weight:700;">Đã chặn URL tài liệu không hợp lệ</span>`}
                                        </div>
                                    </article>
                                `;
                            }).join('')}
                        </div>
                        ${nb.leadGateEnabled ? `<div class="ws-doc-gate-note"><strong>Lưu ý cổng nhận file:</strong> Chức năng thu SĐT trước khi tải chỉ kích hoạt khi có backend; ở bản HTML xuất thử này tài liệu mở trực tiếp bằng liên kết an toàn phía trên.</div>` : ''}
                    </div>
                `;
            }

            if (b.type === 'virtual_tour_360') {
                const nb = normalizeMediaBlock(b);
                const activeIdx = Math.max(0, Math.min(nb.scenes.length - 1, nb.activeSceneIdx));
                const sc = nb.scenes[activeIdx];
                const scCheck = sanitizeMediaUrl(sc.embedUrl, 'embed_tour');
                return `
                    <div class="ws-site-inner" data-exp-tour style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-media-filter-bar" role="tablist" aria-label="Chọn không gian Tour 360">
                            ${nb.scenes.map((item, i) => {
                                const ic = sanitizeMediaUrl(item.embedUrl, 'embed_tour');
                                return `<button type="button" role="tab" aria-selected="${i === activeIdx}" class="ws-media-chip ${i === activeIdx ? 'active' : ''}" data-exp-tour-scene="${i}" data-label="${escapeStudioText(item.label)}" data-tag="${escapeStudioText(item.tag)}" data-img="${asset(item.previewImage)}" data-url="${escapeStudioText(ic.ok ? ic.safeUrl : '')}" data-host="${escapeStudioText(ic.ok ? ic.host : '')}">${escapeStudioText(item.label)}</button>`;
                            }).join('')}
                        </div>
                        <div class="ws-tour-stage">
                            <img data-exp-tour-img src="${asset(sc.previewImage)}" alt="${escapeStudioText(sc.label)}" loading="lazy">
                            <div class="ws-tour-hud">
                                <span class="ws-tour-badge" data-exp-tour-badge>${escapeStudioText(sc.tag)} · ${scCheck.ok ? escapeStudioText(scCheck.host) : 'Nguồn cần allowlist HTTPS'}</span>
                                <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:10px;flex-wrap:wrap;">
                                    <div>
                                        <div data-exp-tour-title style="font-size:1rem;font-weight:800;">${escapeStudioText(sc.label)}</div>
                                        <div style="font-size:0.74rem;opacity:0.86;">Mở trực tiếp tại trang nguồn 360° (tôn trọng CSP, không nhúng khung trống)</div>
                                    </div>
                                    ${scCheck.ok
                                        ? `<a data-exp-tour-link class="ws-btn-primary" href="${escapeStudioText(scCheck.safeUrl)}" target="_blank" rel="noopener noreferrer" style="background:${accent};text-decoration:none;">Mở ở trang nguồn (${escapeStudioText(scCheck.host)}) →</a>`
                                        : `<span data-exp-tour-link class="ws-btn-primary" style="background:#dc2626;">Nguồn ngoài allowlist</span>`}
                                </div>
                            </div>
                        </div>
                    </div>
                `;
            }

            if (b.type === 'before_after') {
                const nb = normalizeMediaBlock(b);
                const activeIdx = Math.max(0, Math.min(nb.pairs.length - 1, nb.activePairIdx));
                const pr = nb.pairs[activeIdx];
                const split = pr.split;
                return `
                    <div class="ws-site-inner" data-exp-ba style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        ${nb.pairs.length > 1 ? `
                            <div class="ws-media-filter-bar" role="tablist" aria-label="Chọn cặp so sánh Trước / Sau">
                                ${nb.pairs.map((pItem, i) => `<button type="button" role="tab" aria-selected="${i === activeIdx}" class="ws-media-chip ${i === activeIdx ? 'active' : ''}" data-exp-ba-pair="${i}" data-before-img="${asset(pItem.beforeImage)}" data-after-img="${asset(pItem.afterImage)}" data-before-lbl="${escapeStudioText(pItem.beforeLabel)}" data-after-lbl="${escapeStudioText(pItem.afterLabel)}" data-split="${pItem.split}">${escapeStudioText(pItem.title)}</button>`).join('')}
                            </div>
                        ` : ''}
                        <div class="ws-ba-stage">
                            <img class="ws-ba-img" data-exp-ba-after-img src="${asset(pr.afterImage)}" alt="${escapeStudioText(pr.afterLabel)}" loading="lazy">
                            <div class="ws-ba-before-wrap" data-exp-ba-before style="clip-path:inset(0 ${100 - split}% 0 0);">
                                <img class="ws-ba-img" data-exp-ba-before-img src="${asset(pr.beforeImage)}" alt="${escapeStudioText(pr.beforeLabel)}" loading="lazy">
                            </div>
                            <div class="ws-ba-divider" data-exp-ba-divider style="left:${split}%;">
                                <span class="ws-ba-knob" aria-hidden="true">↔</span>
                            </div>
                            <span class="ws-ba-tag left" data-exp-ba-before-lbl>${escapeStudioText(pr.beforeLabel)}</span>
                            <span class="ws-ba-tag right" data-exp-ba-after-lbl>${escapeStudioText(pr.afterLabel)}</span>
                        </div>
                        <div style="display:flex;align-items:center;gap:10px;margin-top:8px;">
                            <label style="font-size:0.74rem;font-weight:700;white-space:nowrap;">Tỷ lệ so sánh (<span data-exp-ba-pct>${split}%</span>):</label>
                            <input type="range" min="5" max="95" value="${split}" class="ws-ba-range" data-exp-ba-range aria-label="Kéo so sánh Trước và Sau">
                        </div>
                    </div>
                `;
            }

            if (b.type === 'loan') {
                const def = b.loanDefaults || { priceBillion: 4.85, downPercent: 30, ratePercent: 7.5, years: 20 };
                const price = Math.max(1, Number(def.priceBillion) || 4.85);
                const loanPct = Math.min(80, Math.max(30, 100 - (Number(def.downPercent) || 30)));
                const rateYr = Math.min(20, Math.max(0, Number(def.ratePercent) || 7.5));
                const yrs = Math.min(30, Math.max(5, Number(def.years) || 20));
                const loanAmt = price * (loanPct / 100);
                const ownAmt = price - loanAmt;
                const months = yrs * 12;
                const r = (rateYr / 100) / 12;
                const avgPrincipalM = (loanAmt * 1000) / months;
                const firstM = avgPrincipalM + (loanAmt * 1000) * r;
                const lastM = avgPrincipalM + avgPrincipalM * r;
                const totalIntB = (loanAmt * r * (months + 1)) / 2;
                const resultBg = dark ? '#1e293b' : (getActiveTemplate()?.palette?.[0] || '#0f2440');
                return `
                    <div class="ws-site-inner" data-exp-loan style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-loan-grid">
                            <div class="ws-loan-controls">
                                <div class="ws-loan-slider-group">
                                    <div class="ws-loan-slider-head"><span>Giá trị BĐS (tỷ VNĐ)</span><strong data-exp-loan-out="priceLbl" style="color:${accent};">${price.toFixed(1).replace('.', ',')} tỷ VNĐ</strong></div>
                                    <input type="range" min="1" max="50" step="0.1" value="${price.toFixed(1)}" data-exp-loan-in="price" style="accent-color:${accent};">
                                </div>
                                <div class="ws-loan-slider-group">
                                    <div class="ws-loan-slider-head"><span>Tỷ lệ vay ngân hàng (%)</span><strong data-exp-loan-out="ratioLbl" style="color:${accent};">${loanPct}% (Trả trước ${100 - loanPct}%)</strong></div>
                                    <input type="range" min="30" max="80" step="5" value="${loanPct}" data-exp-loan-in="ratio" style="accent-color:${accent};">
                                </div>
                                <div class="ws-loan-subgrid">
                                    <div class="ws-loan-field"><label>Thời hạn vay</label><select data-exp-loan-in="years">${[5, 10, 15, 20, 25, 30].map(y => `<option value="${y}"${y === yrs ? ' selected' : ''}>${y} năm</option>`).join('')}</select></div>
                                    <div class="ws-loan-field"><label>Lãi suất (%/năm)</label><input type="number" step="0.1" min="0" max="20" value="${rateYr.toFixed(1)}" data-exp-loan-in="rate"></div>
                                    <div class="ws-loan-field ws-loan-field-full"><label>Phương thức</label><select data-exp-loan-in="method"><option value="reducing" selected>Dư nợ giảm dần</option><option value="equal">Trả góp đều hàng tháng</option></select></div>
                                </div>
                            </div>
                            <div class="ws-loan-result" style="background:${resultBg};">
                                <div>
                                    <div style="font-size:0.7rem;text-transform:uppercase;opacity:0.8;">Kết quả dự tính hàng tháng</div>
                                    <div class="ws-loan-monthly" data-exp-loan-out="monthly" style="color:${accent};">${firstM.toFixed(1).replace('.', ',')} triệu / tháng</div>
                                    <div data-exp-loan-out="monthlySub" style="font-size:0.72rem;color:rgba(255,255,255,0.78);margin-top:3px;">Tháng đầu • giảm dần còn ${lastM.toFixed(1).replace('.', ',')} triệu ở tháng cuối</div>
                                </div>
                                <div class="ws-loan-kpi-grid">
                                    <div class="ws-loan-kpi"><span>Vốn tự có</span><strong data-exp-loan-out="own">${ownAmt.toFixed(2).replace('.', ',')} tỷ</strong></div>
                                    <div class="ws-loan-kpi"><span>Số tiền vay</span><strong data-exp-loan-out="amt">${loanAmt.toFixed(2).replace('.', ',')} tỷ</strong></div>
                                    <div class="ws-loan-kpi"><span>Gốc TB/tháng</span><strong data-exp-loan-out="prin">${avgPrincipalM.toFixed(1).replace('.', ',')} tr</strong></div>
                                    <div class="ws-loan-kpi"><span>Tổng lãi dự kiến</span><strong data-exp-loan-out="int">${Math.max(0, totalIntB).toFixed(2).replace('.', ',')} tỷ</strong></div>
                                </div>
                                ${b.cta ? `<a href="#section-form" class="ws-btn-primary" style="background:${accent};justify-content:center;text-decoration:none;">${escapeStudioText(b.cta)}</a>` : ''}
                            </div>
                        </div>
                    </div>
                `;
            }

            if (b.type === 'floorplan') {
                const plans = Array.isArray(b.plans) && b.plans.length ? b.plans : (TPL_LIB?.BLOCK_PRESETS?.floorplan?.plans || []);
                const cur = plans[0];
                return `
                    <div class="ws-site-inner" data-exp-floorplan data-accent="${escapeStudioText(accent)}" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-fp-tabs">
                            ${plans.map((p, i) => `<button type="button" class="ws-fp-tab ${i === 0 ? 'active' : ''}" style="${i === 0 ? `background:${accent};` : ''}" data-exp-fp-tab="${i}" data-img="${asset(p.image)}" data-area="${escapeStudioText(p.area)}" data-title="${escapeStudioText(p.title)}" data-price="${escapeStudioText(p.price)}" data-specs="${escapeStudioText(p.specs)}">${escapeStudioText(p.label)}</button>`).join('')}
                        </div>
                        ${cur ? `
                            <div class="ws-fp-grid">
                                <img class="ws-fp-img" data-exp-fp-img src="${asset(cur.image)}" alt="${escapeStudioText(cur.title)}">
                                <div style="display:flex;flex-direction:column;gap:8px;">
                                    <span class="ws-eyebrow" data-exp-fp-area style="margin:0;align-self:flex-start;${eyebrowStyle}">${escapeStudioText(cur.area)}</span>
                                    <h4 data-exp-fp-title style="margin:0;font-size:1.05rem;font-weight:800;">${escapeStudioText(cur.title)}</h4>
                                    <div data-exp-fp-price style="font-size:1.18rem;font-weight:900;color:${accent};">${escapeStudioText(cur.price)}</div>
                                    <p data-exp-fp-specs style="margin:0;font-size:0.8rem;color:${subColor};line-height:1.5;">${escapeStudioText(cur.specs)}</p>
                                    ${b.cta ? `<a href="#section-form" class="ws-btn-primary" style="background:${accent};align-self:flex-start;margin-top:4px;text-decoration:none;">${escapeStudioText(b.cta)}</a>` : ''}
                                </div>
                            </div>
                        ` : ''}
                    </div>
                `;
            }

            if (b.type === 'api_code') {
                const snippets = Array.isArray(b.snippets) && b.snippets.length ? b.snippets : (TPL_LIB?.BLOCK_PRESETS?.api_code?.snippets || []);
                return `
                    <div class="ws-site-inner" data-exp-apicode data-accent="${escapeStudioText(accent)}" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div class="ws-code-box">
                            <div class="ws-code-tabs">
                                ${snippets.map((s, i) => `<button type="button" class="ws-code-tab ${i === 0 ? 'active' : ''}" style="${i === 0 ? `background:${accent};` : ''}" data-exp-code-tab="${i}" data-code="${escapeStudioText(s.code || '')}">${escapeStudioText(s.label)}</button>`).join('')}
                            </div>
                            <pre class="ws-code-pre" data-exp-code-pre>${escapeStudioText(snippets[0]?.code || '')}</pre>
                        </div>
                    </div>
                `;
            }

            if (b.type === 'booking') {
                const slots = Array.isArray(b.slots) && b.slots.length ? b.slots : ['09:30', '11:00', '13:30', '15:00', '16:30', '18:30'];
                const picked = slots[1] || slots[0];
                return `
                    <div class="ws-site-inner" data-exp-booking data-accent="${escapeStudioText(accent)}" style="color:${textColor};">
                        <div class="ws-sec-head">
                            ${b.badge ? `<div class="ws-eyebrow" style="${eyebrowStyle}">${escapeStudioText(b.badge)}</div>` : ''}
                            <h3>${escapeStudioText(b.heading)}</h3>
                            <p style="color:${subColor};">${escapeStudioText(b.subtitle)}</p>
                        </div>
                        <div style="background:#ffffff;color:#0f172a;border:1px solid #e2e8f0;border-radius:12px;padding:14px;">
                            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:0.78rem;font-weight:700;">
                                <span>${escapeStudioText(b.specialist || 'Chuyên gia phụ trách 1-1')}</span>
                                <span style="color:${accent};">Đang chọn: <strong data-exp-slot-val>${escapeStudioText(picked)}</strong></span>
                            </div>
                            <div class="ws-slot-grid">
                                ${slots.map(s => `<button type="button" class="ws-slot-btn ${s === picked ? 'active' : ''}" style="${s === picked ? `background:${accent};` : ''}" data-exp-slot-btn="${escapeStudioText(s)}">${escapeStudioText(s)}</button>`).join('')}
                            </div>
                            ${b.cta ? `<a href="#section-form" class="ws-btn-primary" style="background:${accent};text-decoration:none;">${escapeStudioText(b.cta)} (<span data-exp-slot-cta>${escapeStudioText(picked)}</span>)</a>` : ''}
                        </div>
                    </div>
                `;
            }

            // Standard static blocks: render cleanly and rewrite relative src/href + strip any Builder event handlers
            let rawHtml = stripBuilderEventAttrs(renderBlockInnerHtml(b));
            if (absoluteAssets) {
                rawHtml = rawHtml.replace(/(src|href)="(assets\/[^"]+|demos\/[^"]+)"/gi, (_, attr, rel) => `${attr}="${asset(rel)}"`);
            }
            return rawHtml;
        }

        function buildExportRuntimeScript() {
            return `
(function(){
  'use strict';
  var lb = document.getElementById('expLightbox');
  var lbImg = document.getElementById('expLbImg');
  var lbMeta = document.getElementById('expLbMeta');
  var lbCap = document.getElementById('expLbCap');
  var lbItems = [], lbIdx = 0;

  function renderLb(){
    var it = lbItems[lbIdx];
    if(!it || !lb) return;
    lbImg.src = it.src;
    lbImg.alt = it.title;
    lbMeta.textContent = it.cat + ' · Ảnh ' + (lbIdx + 1) + ' / ' + lbItems.length;
    lbCap.textContent = it.cap || it.title;
  }
  function closeLb(){ if(lb) lb.classList.remove('open'); }
  if(lb){
    lb.addEventListener('click', function(e){ if(e.target === lb) closeLb(); });
    lb.querySelector('[data-exp-lb-close]')?.addEventListener('click', closeLb);
    lb.querySelector('[data-exp-lb-prev]')?.addEventListener('click', function(){ if(!lbItems.length) return; lbIdx = (lbIdx - 1 + lbItems.length) % lbItems.length; renderLb(); });
    lb.querySelector('[data-exp-lb-next]')?.addEventListener('click', function(){ if(!lbItems.length) return; lbIdx = (lbIdx + 1) % lbItems.length; renderLb(); });
    document.addEventListener('keydown', function(e){
      if(!lb.classList.contains('open')) return;
      if(e.key === 'Escape') closeLb();
      if(e.key === 'ArrowLeft'){ lbIdx = (lbIdx - 1 + lbItems.length) % lbItems.length; renderLb(); }
      if(e.key === 'ArrowRight'){ lbIdx = (lbIdx + 1) % lbItems.length; renderLb(); }
    });
  }

  document.querySelectorAll('[data-exp-gallery]').forEach(function(gal){
    var chips = gal.querySelectorAll('[data-exp-gal-cat]');
    var cards = Array.from(gal.querySelectorAll('[data-exp-gal-item]'));
    chips.forEach(function(chip){
      chip.addEventListener('click', function(){
        var cat = chip.getAttribute('data-exp-gal-cat') || 'all';
        chips.forEach(function(c){
          var on = c === chip;
          c.classList.toggle('active', on);
          c.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        cards.forEach(function(card){
          card.style.display = (cat === 'all' || card.getAttribute('data-cat') === cat) ? '' : 'none';
        });
      });
    });
    gal.querySelectorAll('[data-exp-carousel-dir]').forEach(function(btn){
      btn.addEventListener('click', function(){
        var track = gal.querySelector('[data-exp-carousel]');
        if(track) track.scrollBy({ left: Number(btn.getAttribute('data-exp-carousel-dir') || 1) * 276, behavior: 'smooth' });
      });
    });
    cards.forEach(function(card){
      card.addEventListener('click', function(e){
        if(!lb) return;
        e.preventDefault();
        var visible = cards.filter(function(c){ return c.style.display !== 'none'; });
        lbItems = visible.map(function(c){
          return { src: c.getAttribute('data-src') || '', title: c.getAttribute('data-title') || '', cap: c.getAttribute('data-caption') || '', cat: c.getAttribute('data-cat') || '' };
        });
        lbIdx = Math.max(0, visible.indexOf(card));
        renderLb();
        lb.classList.add('open');
      });
    });
  });

  document.querySelectorAll('[data-exp-video-gallery]').forEach(function(sec){
    var items = sec.querySelectorAll('[data-exp-vid-select]');
    var poster = sec.querySelector('[data-exp-vid-poster]');
    var dur = sec.querySelector('[data-exp-vid-dur]');
    var meta = sec.querySelector('[data-exp-vid-meta]');
    var titleEl = sec.querySelector('[data-exp-vid-title]');
    var link = sec.querySelector('[data-exp-vid-link]');
    items.forEach(function(btn){
      btn.addEventListener('click', function(){
        items.forEach(function(b){ b.classList.toggle('active', b === btn); });
        if(poster){ poster.src = btn.getAttribute('data-poster') || ''; poster.alt = btn.getAttribute('data-title') || ''; }
        if(dur){ var dv = btn.getAttribute('data-dur') || ''; dur.textContent = dv; dur.style.display = dv ? '' : 'none'; }
        if(meta) meta.textContent = (btn.getAttribute('data-cat') || '') + ' · ' + (btn.getAttribute('data-host') || '');
        if(titleEl) titleEl.textContent = btn.getAttribute('data-title') || '';
        var u = btn.getAttribute('data-url') || '';
        if(link && u){ link.href = u; link.textContent = 'Mở ở trang nguồn (' + (btn.getAttribute('data-host') || 'nguồn') + ') →'; }
      });
    });
  });

  document.querySelectorAll('[data-exp-tour]').forEach(function(sec){
    var tabs = sec.querySelectorAll('[data-exp-tour-scene]');
    var img = sec.querySelector('[data-exp-tour-img]');
    var badge = sec.querySelector('[data-exp-tour-badge]');
    var titleEl = sec.querySelector('[data-exp-tour-title]');
    var link = sec.querySelector('[data-exp-tour-link]');
    tabs.forEach(function(tab){
      tab.addEventListener('click', function(){
        tabs.forEach(function(t){
          var on = t === tab;
          t.classList.toggle('active', on);
          t.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        var lbl = tab.getAttribute('data-label') || '';
        var host = tab.getAttribute('data-host') || '';
        var url = tab.getAttribute('data-url') || '';
        if(img){ img.src = tab.getAttribute('data-img') || ''; img.alt = lbl; }
        if(badge) badge.textContent = (tab.getAttribute('data-tag') || '360°') + ' · ' + (host || 'Nguồn ngoài');
        if(titleEl) titleEl.textContent = lbl;
        if(link && link.tagName === 'A' && url){
          link.href = url;
          link.textContent = 'Mở ở trang nguồn (' + host + ') →';
        }
      });
    });
  });

  document.querySelectorAll('[data-exp-ba]').forEach(function(sec){
    var range = sec.querySelector('[data-exp-ba-range]');
    var beforeWrap = sec.querySelector('[data-exp-ba-before]');
    var divider = sec.querySelector('[data-exp-ba-divider]');
    var pctEl = sec.querySelector('[data-exp-ba-pct]');
    function applySplit(val){
      var pct = Math.max(5, Math.min(95, Number(val) || 50));
      if(beforeWrap) beforeWrap.style.clipPath = 'inset(0 ' + (100 - pct) + '% 0 0)';
      if(divider) divider.style.left = pct + '%';
      if(pctEl) pctEl.textContent = pct + '%';
      if(range) range.value = String(pct);
    }
    if(range) range.addEventListener('input', function(){ applySplit(range.value); });
    var tabs = sec.querySelectorAll('[data-exp-ba-pair]');
    tabs.forEach(function(tab){
      tab.addEventListener('click', function(){
        tabs.forEach(function(t){
          var on = t === tab;
          t.classList.toggle('active', on);
          t.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        var bImg = sec.querySelector('[data-exp-ba-before-img]');
        var aImg = sec.querySelector('[data-exp-ba-after-img]');
        var bLbl = sec.querySelector('[data-exp-ba-before-lbl]');
        var aLbl = sec.querySelector('[data-exp-ba-after-lbl]');
        if(bImg) bImg.src = tab.getAttribute('data-before-img') || '';
        if(aImg) aImg.src = tab.getAttribute('data-after-img') || '';
        if(bLbl) bLbl.textContent = tab.getAttribute('data-before-lbl') || 'Trước';
        if(aLbl) aLbl.textContent = tab.getAttribute('data-after-lbl') || 'Sau';
        applySplit(tab.getAttribute('data-split') || 50);
      });
    });
  });

  document.querySelectorAll('[data-exp-loan]').forEach(function(sec){
    function recalc(){
      var price = Math.max(1, parseFloat(sec.querySelector('[data-exp-loan-in="price"]')?.value) || 4.85);
      var ratio = Math.min(80, Math.max(30, parseFloat(sec.querySelector('[data-exp-loan-in="ratio"]')?.value) || 70));
      var yrs = Math.min(30, Math.max(5, parseFloat(sec.querySelector('[data-exp-loan-in="years"]')?.value) || 20));
      var rate = Math.min(20, Math.max(0, parseFloat(sec.querySelector('[data-exp-loan-in="rate"]')?.value) || 7.5));
      var method = sec.querySelector('[data-exp-loan-in="method"]')?.value || 'reducing';
      var loanAmt = price * (ratio / 100), ownAmt = price - loanAmt, months = yrs * 12, r = (rate / 100) / 12;
      var prinM = (loanAmt * 1000) / months, mainM = prinM, sub = 'Lãi suất 0% • trả gốc đều ' + months + ' tháng', intB = 0;
      if(r > 0){
        if(method === 'reducing'){ mainM = prinM + (loanAmt * 1000) * r; sub = 'Tháng đầu • giảm dần còn ' + (prinM + prinM * r).toFixed(1).replace('.', ',') + ' triệu ở tháng cuối'; intB = (loanAmt * r * (months + 1)) / 2; }
        else { var f = Math.pow(1 + r, months); mainM = (loanAmt * 1000) * (r * f) / (f - 1); sub = 'Trả góp đều cố định trong ' + yrs + ' năm'; intB = ((mainM * months) / 1000) - loanAmt; }
      }
      var set = function(k, v){ var el = sec.querySelector('[data-exp-loan-out="' + k + '"]'); if(el) el.textContent = v; };
      set('priceLbl', price.toFixed(1).replace('.', ',') + ' tỷ VNĐ');
      set('ratioLbl', Math.round(ratio) + '% (Trả trước ' + Math.round(100 - ratio) + '%)');
      set('monthly', mainM.toFixed(1).replace('.', ',') + ' triệu / tháng');
      set('monthlySub', sub);
      set('own', ownAmt.toFixed(2).replace('.', ',') + ' tỷ');
      set('amt', loanAmt.toFixed(2).replace('.', ',') + ' tỷ');
      set('prin', prinM.toFixed(1).replace('.', ',') + ' tr');
      set('int', Math.max(0, intB).toFixed(2).replace('.', ',') + ' tỷ');
    }
    sec.querySelectorAll('[data-exp-loan-in]').forEach(function(el){ el.addEventListener('input', recalc); el.addEventListener('change', recalc); });
  });

  document.querySelectorAll('[data-exp-floorplan]').forEach(function(sec){
    var acc = sec.getAttribute('data-accent') || '#2563eb';
    var tabs = sec.querySelectorAll('[data-exp-fp-tab]');
    tabs.forEach(function(t){
      t.addEventListener('click', function(){
        tabs.forEach(function(x){ x.classList.toggle('active', x === t); x.style.background = x === t ? acc : ''; });
        var img = sec.querySelector('[data-exp-fp-img]'); if(img){ img.src = t.getAttribute('data-img') || ''; img.alt = t.getAttribute('data-title') || ''; }
        var area = sec.querySelector('[data-exp-fp-area]'); if(area) area.textContent = t.getAttribute('data-area') || '';
        var title = sec.querySelector('[data-exp-fp-title]'); if(title) title.textContent = t.getAttribute('data-title') || '';
        var price = sec.querySelector('[data-exp-fp-price]'); if(price) price.textContent = t.getAttribute('data-price') || '';
        var specs = sec.querySelector('[data-exp-fp-specs]'); if(specs) specs.textContent = t.getAttribute('data-specs') || '';
      });
    });
  });

  document.querySelectorAll('[data-exp-apicode]').forEach(function(sec){
    var acc = sec.getAttribute('data-accent') || '#2563eb';
    var tabs = sec.querySelectorAll('[data-exp-code-tab]');
    var pre = sec.querySelector('[data-exp-code-pre]');
    tabs.forEach(function(t){
      t.addEventListener('click', function(){
        tabs.forEach(function(x){ x.classList.toggle('active', x === t); x.style.background = x === t ? acc : ''; });
        if(pre) pre.textContent = t.getAttribute('data-code') || '';
      });
    });
  });

  document.querySelectorAll('[data-exp-booking]').forEach(function(sec){
    var acc = sec.getAttribute('data-accent') || '#2563eb';
    var btns = sec.querySelectorAll('[data-exp-slot-btn]');
    btns.forEach(function(b){
      b.addEventListener('click', function(){
        var val = b.getAttribute('data-exp-slot-btn') || '';
        btns.forEach(function(x){ x.classList.toggle('active', x === b); x.style.background = x === b ? acc : ''; });
        var out = sec.querySelector('[data-exp-slot-val]'); if(out) out.textContent = val;
        var cta = sec.querySelector('[data-exp-slot-cta]'); if(cta) cta.textContent = val;
      });
    });
  });
})();`.replace(/<\/script/gi, '<\\/script');
        }

        function buildExportableHtml(opts) {
            const absoluteAssets = opts?.absoluteAssets !== false;
            const blocks = getBlocks().map(b => MEDIA_BLOCK_TYPES.includes(b.type) ? normalizeMediaBlock(b) : b);
            const title = escapeStudioText(getActiveTemplate()?.name || 'BestSell Draft Export');
            const cssText = Array.from(document.querySelectorAll('style')).map(s => s.textContent).join('\n');
            const baseFallbackCss = `
                :root{--primary-accent:#2563eb;--border-color:#e2e8f0;--bg-surface:#ffffff;--bg-subtle:#f8fafc;--text-primary:#0f172a;--text-secondary:#475569;--radius-md:10px;--radius-lg:14px;}
                *{box-sizing:border-box;} body{margin:0;background:#fff;color:#0f172a;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;line-height:1.5;}
                .btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:7px 12px;border-radius:8px;font-size:0.78rem;font-weight:700;cursor:pointer;text-decoration:none;border:1px solid #cbd5e1;background:#fff;color:#0f172a;font-family:inherit;}
                .btn-primary{background:#2563eb;border-color:#2563eb;color:#fff;} .btn-secondary{background:#f8fafc;color:#0f172a;} .btn-xs{padding:5px 10px;font-size:0.74rem;}
            `;
            const bodySections = blocks.map(b => {
                const secId = b.type === 'form' ? ' id="section-form"' : '';
                return `<section${secId} data-block-type="${escapeStudioText(b.type)}" style="background:${escapeStudioText(b.bg || '#ffffff')};padding:${b.type === 'hero' ? '0' : escapeStudioText(b.pad || '32px') + ' 24px'};">${renderExportBlockHtml(b, absoluteAssets)}</section>`;
            }).join('\n');
            const lightboxHtml = `
                <div class="studio-lb-bg" id="expLightbox" role="dialog" aria-modal="true" aria-label="Xem ảnh phóng to">
                    <div class="studio-lb-box">
                        <img id="expLbImg" src="" alt="" style="width:100%;max-height:68vh;object-fit:contain;background:#020617;display:block;">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:14px 18px;">
                            <div>
                                <div id="expLbMeta" style="font-size:0.74rem;color:#93c5fd;font-weight:700;"></div>
                                <strong id="expLbCap" style="font-size:0.96rem;"></strong>
                            </div>
                            <div style="display:flex;gap:8px;flex-wrap:wrap;">
                                <button type="button" class="btn btn-secondary btn-xs" data-exp-lb-prev aria-label="Ảnh trước">‹ Trước</button>
                                <button type="button" class="btn btn-secondary btn-xs" data-exp-lb-next aria-label="Ảnh sau">Sau ›</button>
                                <button type="button" class="btn btn-primary btn-xs" data-exp-lb-close aria-label="Đóng Lightbox">✕ Đóng</button>
                            </div>
                        </div>
                    </div>
                </div>`;
            return `<!DOCTYPE html><html lang="vi"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>${title} — Bản nháp</title><style>${baseFallbackCss}\n${cssText}</style></head><body><main>${bodySections}</main>${lightboxHtml}<script>${buildExportRuntimeScript()}<\/script></body></html>`;
        }

        function renderPublicSupportSummary() {
            const host = document.getElementById('expPublicSupportNote');
            if (!host) return;
            const blocks = getBlocks();
            const fallbackBlocks = blocks.filter(b => !WORKER_PUBLIC_DEDICATED_TYPES.has(b.type) && b.type !== 'footer' && b.type !== 'cta');
            const hasGallery = blocks.some(b => b.type === 'gallery');
            const uniqueFallbackNames = Array.from(new Set(fallbackBlocks.map(b => `${b.name} (${b.type})`)));
            host.innerHTML = `
                <strong>Phân biệt rõ:</strong> Đây là <strong>Bản nháp hiện tại của bạn (${blocks.length} khối)</strong> — khác với <em>"Xem trang demo thật (mẫu cố định)"</em>.<br>
                <strong>Trạng thái trang khách xuất bản (<code>/sites/...</code>):</strong>
                ${uniqueFallbackNames.length
                    ? `Các khối <strong>${escapeStudioText(uniqueFallbackNames.join(', '))}</strong> hiển thị đầy đủ trên Builder, Xem bản nháp &amp; HTML xuất thử, nhưng trên trang khách xuất bản hiện mới rơi về khung fallback (tiêu đề + mô tả).`
                    : 'Tất cả các khối trên bản nháp (bao gồm đủ 6 khối Media: Thư viện ảnh, Video, Reels 9:16, Tài liệu PDF, Tour 360°, Trước/Sau) đều đã có renderer chuyên biệt trên trang khách xuất bản.'}
            `;
        }

        function openDraftPreviewModal() {
            openExportPreviewModal('html');
        }

        function openExportPreviewModal(defaultTab) {
            const payload = {
                schemaVersion: STUDIO_MEDIA_SCHEMA_VERSION,
                page: currentPage,
                exportedAt: new Date().toISOString(),
                blocks: getBlocks()
            };
            document.getElementById('expJsonArea').value = JSON.stringify(payload, null, 2);
            document.getElementById('expJsonStatus').textContent = `Đã chuẩn bị JSON gồm ${payload.blocks.length} khối (Schema v${STUDIO_MEDIA_SCHEMA_VERSION}).`;
            renderPublicSupportSummary();
            switchExportTab(defaultTab === 'json' ? 'json' : 'html');
            document.getElementById('studioExportPreviewModal').classList.add('open');
        }
        function closeExportPreviewModal() {
            document.getElementById('studioExportPreviewModal').classList.remove('open');
        }
        function switchExportTab(tab) {
            document.getElementById('expTabJson').className = 'btn btn-xs ' + (tab === 'json' ? 'btn-primary' : 'btn-secondary');
            document.getElementById('expTabHtml').className = 'btn btn-xs ' + (tab === 'html' ? 'btn-primary' : 'btn-secondary');
            document.getElementById('expPaneJson').style.display = tab === 'json' ? 'flex' : 'none';
            document.getElementById('expPaneHtml').style.display = tab === 'html' ? 'flex' : 'none';
            if (tab === 'html') {
                renderPublicSupportSummary();
                const html = buildExportableHtml({ absoluteAssets: true });
                document.getElementById('expHtmlPreviewFrame').srcdoc = html;
                document.getElementById('expHtmlStatus').textContent = `Bản nháp độc lập (${getBlocks().length} khối · ${html.length.toLocaleString('vi-VN')} ký tự) — nút/liên kết hoạt động độc lập, không gọi hàm Builder.`;
            }
        }
        function openExportedHtmlNewTab() {
            const html = buildExportableHtml({ absoluteAssets: true });
            const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
            const blobUrl = URL.createObjectURL(blob);
            window.open(blobUrl, '_blank', 'noopener');
            setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
        }
        function applyImportedDraftJson() {
            const statusEl = document.getElementById('expJsonStatus');
            try {
                const parsed = JSON.parse(document.getElementById('expJsonArea').value || '');
                const rawBlocks = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.blocks) ? parsed.blocks : null);
                if (!rawBlocks || !rawBlocks.length) throw new Error('JSON cần là mảng blocks hoặc object có trường blocks[] hợp lệ.');
                const normalized = rawBlocks.map((b, i) => {
                    const base = { ...b, id: String(b?.id || ('imp_' + i + '_' + Date.now())), type: String(b?.type || 'features'), name: String(b?.name || b?.type || 'Khối'), heading: String(b?.heading || ''), subtitle: String(b?.subtitle || ''), cta: String(b?.cta ?? '') };
                    return MEDIA_BLOCK_TYPES.includes(base.type) ? normalizeMediaBlock(base) : base;
                });
                window.BestSellStore.update(st => {
                    if (!st.studioPages) st.studioPages = {};
                    st.studioPages[currentPage] = normalized;
                });
                selectedBlockId = normalized[0]?.id || null;
                renderStudio();
                statusEl.textContent = `Đã nạp thành công ${normalized.length} khối (tương thích ngược cả nháp cũ chưa có schemaVersion).`;
                window.showToast(`Đã nạp ${normalized.length} khối từ JSON!`);
            } catch (err) {
                statusEl.textContent = 'Lỗi nạp JSON: ' + err.message;
            }
        }
        function downloadCurrentDraftJson() {
            const blob = new Blob([document.getElementById('expJsonArea').value || '{}'], { type: 'application/json;charset=utf-8' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `bestsell-builder-${currentPage}-v1.json`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }
        function downloadExportedHtml() {
            const blob = new Blob([buildExportableHtml({ absoluteAssets: true })], { type: 'text/html;charset=utf-8' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `bestsell-export-${currentPage}.html`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                closeStudioLightbox();
                closeStudioMediaPlayer();
                closeStudioDocPreview();
                closeExportPreviewModal();
            } else if (document.getElementById('studioLightboxModal')?.classList.contains('open')) {
                if (e.key === 'ArrowLeft') stepStudioLightbox(-1);
                if (e.key === 'ArrowRight') stepStudioLightbox(1);
            }
        });

        function toggleStudioRail(forceCollapsed) {
            const collapsed = typeof forceCollapsed === 'boolean'
                ? forceCollapsed
                : !document.body.classList.contains('studio-rail-collapsed');
            document.body.classList.toggle('studio-rail-collapsed', collapsed);
            const btn = document.getElementById('btnToggleStudioRail');
            if (btn) {
                btn.innerHTML = collapsed
                    ? '<i class="fa-solid fa-bars"></i> <span>Mở menu trái</span>'
                    : '<i class="fa-solid fa-angles-left"></i> <span>Thu gọn menu</span>';
            }
            setTimeout(applyStudioViewport, 220);
        }

        function toggleNextStepsGuide() {
            const body = document.getElementById('guidedNextStepsBody');
            const icon = document.getElementById('iconNextStepsToggle');
            const text = document.getElementById('textNextStepsToggle');
            if (body) {
                const isHidden = body.style.display === 'none';
                body.style.display = isHidden ? 'grid' : 'none';
                if (icon) icon.className = isHidden ? 'fa-solid fa-chevron-up' : 'fa-solid fa-chevron-down';
                if (text) text.textContent = isHidden ? 'Thu gọn' : 'Xem hướng dẫn';
                try { localStorage.setItem('bestsell_next_steps_hidden', isHidden ? '0' : '1'); } catch {}
            }
        }

        function syncActiveTemplateFromBlocks(blocks) {
            if (!TPL_LIB || !Array.isArray(blocks) || !blocks.length) return;
            const hay = blocks.map(b => `${b.id || ''} ${b.name || ''} ${b.heading || ''} ${b.subtitle || ''}`).join(' ').toLocaleLowerCase('vi');
            let matched = null;
            for (const tpl of TPL_LIB.TEMPLATES) {
                const normTplId = tpl.id.replace(/[^a-z0-9]/gi, '_');
                if (blocks.some(b => String(b.id || '').startsWith(normTplId))) {
                    matched = tpl;
                    break;
                }
                const firstBlk = tpl.blocks && tpl.blocks[0];
                const idPrefix = firstBlk && firstBlk.id ? firstBlk.id.replace(/-[^-]+$/, '-') : '';
                if (idPrefix && blocks.some(b => String(b.id || '').startsWith(idPrefix))) {
                    matched = tpl;
                    break;
                }
                if (hay.includes(tpl.name.toLocaleLowerCase('vi')) || (tpl.tag && hay.includes(tpl.tag.toLocaleLowerCase('vi')))) {
                    matched = tpl;
                    break;
                }
            }
            if (matched) {
                activeTemplateId = matched.id;
                activeDomain = getTenantDomain() || matched.domain;
                activeDemoUrl = matched.demoUrl;
                const demoLink = document.getElementById('btnOpenFullDemo');
                if (demoLink) demoLink.href = matched.demoUrl;
            }
        }

        async function hydrateInitialBuilderState() {
            if (window.innerWidth >= 961) {
                toggleStudioRail(true);
            }
            const params = new URLSearchParams(window.location.search);
            const urlPrompt = params.get('prompt');
            const urlIndustry = params.get('industry');
            const urlTemplate = params.get('template');
            const storeId = getStoreId();

            // Cập nhật nhãn cửa hàng và link xem web thực tế trên thanh điều hướng
            try {
                const badgeNameEl = document.getElementById('builderStoreBadgeName');
                const liveBtn = document.getElementById('builderViewLiveShopBtn');
                const mobBtn = document.getElementById('mobileBtnPreview');
                for (const link of [liveBtn, mobBtn]) {
                    if (!link) continue;
                    if (siteStatus.publicUrl) link.href = siteStatus.publicUrl;
                    else link.removeAttribute('href');
                }
                if (badgeNameEl) badgeNameEl.textContent = user.storeName || user.storeId;
            } catch (e) {}

            // 1. Nếu người dùng chỉ định rõ template trong URL, áp dụng mẫu đó
            if (urlPrompt) {
                builderPrompt.value = urlPrompt;
                const detected = TPL_LIB?.detectIndustryFromPrompt(urlPrompt);
                if (detected && detected !== 'all') {
                    setTemplateIndustry(detected, false);
                }
                const pendingEl = document.getElementById('promptPendingNotice');
                if (pendingEl) pendingEl.style.display = 'flex';
            }

            // 2. Ưu tiên hàng đầu: Tải bản nháp đã lưu cục bộ của cửa hàng
            loadedUserContent = false;
            try {
                const localDraft = localStorage.getItem('bestsell_builder_draft_' + storeId + '_' + currentPage);
                if (localDraft) {
                    const parsed = JSON.parse(localDraft);
                    if (Array.isArray(parsed) && parsed.length > 0) {
                        window.BestSellStore.update(st => {
                            if (!st.studioPages) st.studioPages = {};
                            st.studioPages[currentPage] = parsed;
                        });
                        loadedUserContent = true;
                    }
                }
            } catch (e) {
                console.warn('[Builder] Error loading local draft:', e);
            }

            // 3. Tải bản lưu mới nhất từ máy chủ (draft hoặc published) cho cửa hàng
            try {
                const token = localStorage.getItem('bestsell_token') || localStorage.getItem('token') || localStorage.getItem('bestsell_session');
                const headers = token ? { 'Authorization': 'Bearer ' + token } : {};
                const loadRevision = kind => fetch('/api/studio/' + kind + '/' + currentPage, {
                    credentials: 'same-origin', cache: 'no-store', headers
                });
                let sRes = await loadRevision('draft');
                if (sRes.status === 404 && !loadedUserContent) sRes = await loadRevision('published');
                if (!sRes.ok && sRes.status !== 404) throw new Error('STUDIO_REVISION_UNAVAILABLE');
                if (sRes.ok) {
                    const sData = await sRes.json();
                    if (sData.storeId !== storeId || !Array.isArray(sData.blocks)) throw new Error('INVALID_STUDIO_REVISION');
                    {
                        window.BestSellStore.update(st => {
                            if (!st.studioPages) st.studioPages = {};
                            st.studioPages[currentPage] = sData.blocks;
                        });
                        try {
                            localStorage.setItem('bestsell_builder_draft_' + storeId + '_' + currentPage, JSON.stringify(sData.blocks));
                        } catch {}
                        loadedUserContent = true;
                        const statusEl = document.getElementById('studioDraftStatus');
                        if (statusEl) statusEl.innerHTML = '<span style="color:#15803d;font-size:0.75rem;"><i class="fa-solid fa-circle-check"></i> Đã tải bản thiết kế của bạn</span>';
                    }
                }
                draftVerified = true;
            } catch (e) {
                draftVerified = false;
                window.showToast('Chưa tải được bản lưu. Nội dung hiện tại được giữ nguyên.');
                return;
            }

            savedStoreIndustry = await loadSavedStoreIndustry();
            renderIndustryPicker();

            const hasExisting = loadedUserContent || siteStatus.hasData || siteStatus.isLive;
            if (!hasExisting && !isHongToStore()) {
                window.BestSellStore.update(st => {
                    if (!st.studioPages) st.studioPages = {};
                    st.studioPages[currentPage] = [];
                });
                selectedBlockId = null;
            }

            if (urlTemplate && TPL_LIB?.getById(urlTemplate)) {
                const tpl = TPL_LIB.getById(urlTemplate);
                if (tpl.id !== 'ecom-hongto' || isHongToStore()) {
                    studioHydrated = true;
                    setTemplateIndustry(tpl.industry, false);
                    syncActiveTemplateFromBlocks(getBlocks());
                    renderTemplateRibbon();
                    renderStudio();
                    await applyStudioTemplate(tpl.id, null, true, true);
                    return;
                }
            }

            const currentBlocks = getBlocks();
            // 4. Nếu đã có dữ liệu người dùng (từ server hoặc local storage), hiển thị ngay và KHÔNG BAO GIỜ tự ghi đè!
            if (hasExisting) {
                if (urlIndustry && TPL_LIB?.INDUSTRIES.some(i => i.key === urlIndustry)) {
                    setTemplateIndustry(urlIndustry, false);
                } else if (savedStoreIndustry) {
                    setTemplateIndustry(industryToFilterKey(savedStoreIndustry), false);
                }
                studioHydrated = true;
                syncActiveTemplateFromBlocks(currentBlocks);
                renderTemplateRibbon();
                renderStudio();
                return;
            }

            // 5. Khi cửa hàng còn trống: KHÔNG tự áp dụng mẫu bất động sản và KHÔNG lưu seed Hồng Tỏ từ state.js!
            // Ưu tiên: lựa chọn rõ ràng trên URL (chỉ lọc, không tự lưu) -> ngành đã lưu -> gợi ý từ prompt -> 'all'.
            const promptDetected = urlPrompt ? (TPL_LIB?.detectIndustryFromPrompt(urlPrompt) || 'all') : 'all';
            const initialFilter = (urlIndustry && TPL_LIB?.INDUSTRIES.some(i => i.key === urlIndustry))
                ? urlIndustry
                : (savedStoreIndustry ? industryToFilterKey(savedStoreIndustry) : (promptDetected !== 'all' ? promptDetected : 'all'));
            setTemplateIndustry(initialFilter, false);

            const pickerEl = document.getElementById('builderIndustryPicker');
            if (pickerEl) {
                pickerEl.hidden = false;
                renderIndustryPicker();
                if (btnChangeIndustry) btnChangeIndustry.setAttribute('aria-expanded', 'true');
                if (btnCloseIndustryPicker) btnCloseIndustryPicker.hidden = false;
            }
            const ribbonEl = document.getElementById('templateRibbonCard');
            if (ribbonEl) ribbonEl.hidden = false;
            studioHydrated = true;
            renderTemplateRibbon();
            renderStudio();
        }

        builderJourney = window.BestSellJourney.mount(document.getElementById('publishJourney'), {
            key: () => currentPage, content: () => getBlocks(), ready: () => getBlocks().length > 0,
            action: async (action, serverContent) => {
                if (action === 'choose') {
                    toggleTemplateRibbon(true);
                    document.getElementById('templateRibbonCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    return;
                }
                if (action === 'edit') {
                    const blocks = getBlocks(); const target = blocks.find(b => ['form','contact'].includes(b.type)) || blocks[0];
                    if (target) { selectedBlockId = target.id; renderStudio(); }
                    document.getElementById('propHeading').scrollIntoView({behavior:'smooth',block:'center'});
                    document.getElementById('propHeading').focus(); return;
                }
                if (action === 'restore' && Array.isArray(serverContent)) {
                    window.BestSellStore.update(state => { state.studioPages[currentPage] = serverContent; });
                    selectedBlockId = null; renderStudio(); builderJourney.refresh(); return;
                }
                if (action === 'restore') { await runStudioAction('restore'); return; }
                if (action === 'preview') {
                    document.getElementById('studioPaper').scrollIntoView({behavior:'smooth',block:'start'});
                    builderJourney.mark('preview', builderJourney.capture());
                    window.showToast('Đang xem bố cục trong khung website thu nhỏ. Bạn cũng có thể bật "Xem trang demo thật".'); return;
                }
                if (action === 'public') { document.querySelector('#studioFeedback a')?.click(); return; }
                await runStudioAction(action === 'publish' ? 'publish' : 'save');
                document.querySelector('.studio-header-card').scrollIntoView({behavior:'smooth',block:'start'});
            }
        });
        document.querySelector('.ws-content').addEventListener('input', () => builderJourney.refresh());
        document.getElementById('studioPageSelect').value = currentPage;

        hydrateInitialBuilderState();
        checkStudioDraft();

        // CSP script-src 'self' safe delegated event bindings (zero inline handlers)
        document.getElementById('tplRibbonCards')?.addEventListener('scroll', () => updateTplStripArrows());

        document.addEventListener('click', async (e) => {
            const bd = e.target.getAttribute?.('data-b-backdrop');
            if (bd) {
                if (bd === 'media') closeBuilderMediaModal();
                else if (bd === 'lightbox') closeStudioLightbox();
                else if (bd === 'player') closeStudioMediaPlayer();
                else if (bd === 'doc') closeStudioDocPreview();
                else if (bd === 'export') closeExportPreviewModal();
                else if (bd === 'backup') closeStudioBackupsModal();
                return;
            }

            const el = e.target.closest('[data-b-act],[data-b-vp],[data-b-studio],[data-b-export-modal],[data-b-scroll-tpl],[data-b-left-tab],[data-b-preset],[data-b-copilot],[data-b-canvas-mode],[data-b-fit-mode],[data-b-bm-tab],[data-b-lb-step],[data-b-export-tab],[data-b-add-preset],[data-b-add-type],[data-b-tpl-ind],[data-b-apply-tpl],[data-b-preview-tpl],[data-b-open-lb],[data-b-gal-scroll],[data-b-gal-cat],[data-b-play-bid],[data-b-vid-feat],[data-b-sim-cta],[data-b-doc-prev],[data-b-tour-scene],[data-b-ba-pair],[data-b-fp-tab],[data-b-code-tab],[data-b-book-bid],[data-b-move-block],[data-b-dup-block],[data-b-del-block],[data-b-bm-ind],[data-b-pick-media],[data-b-add-mitem],[data-b-rm-mitem],[data-b-pick-mitem]');
            if (el) {
                if (el.hasAttribute('data-b-act')) {
                    const a = el.getAttribute('data-b-act');
                    if (a === 'toggle-rail') toggleStudioRail();
                    else if (a === 'toggle-next-steps') toggleNextStepsGuide();
                    else if (a === 'open-backups-modal') openStudioBackupsModal();
                    else if (a === 'close-backups-modal') closeStudioBackupsModal();
                    else if (a === 'create-manual-backup') {
                        const saved = await createStudioBackup('manual', 'Bản sao lưu thủ công lúc ' + new Date().toLocaleTimeString('vi-VN'));
                        await renderBackupsList();
                        window.showToast(saved ? 'Đã sao lưu trên máy chủ.' : 'Chưa sao lưu được trên máy chủ.');
                    }
                    else if (a === 'restore-backup') {
                        const bid = el.getAttribute('data-b-bid');
                        if (bid) await restoreStudioBackup(bid);
                    }
                    else if (a === 'open-media') openBuilderMediaModal();
                    else if (a === 'open-draft-preview') openDraftPreviewModal();
                    else if (a === 'toggle-tpl-ribbon') toggleTemplateRibbon();
                    else if (a === 'ai-generate') runAiGenerateSite();
                    else if (a === 'replay-guide') replayBuilderGuide();
                    else if (a === 'dismiss-guide') dismissBuilderGuide();
                    else if (a === 'clear-image') liveUpdateProp('image', '');
                    else if (a === 'close-media') closeBuilderMediaModal();
                    else if (a === 'close-lb') closeStudioLightbox();
                    else if (a === 'close-player') closeStudioMediaPlayer();
                    else if (a === 'close-doc') closeStudioDocPreview();
                    else if (a === 'close-export') closeExportPreviewModal();
                    else if (a === 'import-json') applyImportedDraftJson();
                    else if (a === 'download-json') downloadCurrentDraftJson();
                    else if (a === 'open-html-tab') openExportedHtmlNewTab();
                    else if (a === 'download-html') downloadExportedHtml();
                    else if (a === 'sync-store-products') {
                        const bid = el.getAttribute('data-b-bid');
                        const st = window.BestSellStore.get();
                        const prods = st.products || [];
                        if (!prods.length) {
                            window.showToast('Chưa có sản phẩm trong Cửa hàng.', 'warn');
                            return;
                        }
                        const newItems = prods.map(p => {
                            const minP = p.variants && p.variants.length ? Math.min(...p.variants.map(v => v.price)) : 0;
                            const priceStr = minP > 0 ? minP.toLocaleString('vi-VN') + 'đ' : 'Liên hệ';
                            return {
                                title: p.name,
                                price: priceStr,
                                meta: p.desc ? (p.desc.length > 70 ? p.desc.substring(0, 70) + '...' : p.desc) : (p.brand || 'Chính hãng'),
                                tag: p.badge || (p.category ? p.category.split('&')[0].trim() : 'Nổi bật'),
                                image: p.image || 'assets/images/shophongto/lancome-tresor.png',
                                cta: 'Chọn mua'
                            };
                        });
                        mutateBlockById(bid, blk => {
                            blk.items = newItems;
                        });
                        window.showToast(`Đã đồng bộ ${newItems.length} sản phẩm Cửa hàng vào website!`, 'success');
                    }
                    else if (a === 'pick-store-product') {
                        const bid = el.getAttribute('data-b-bid');
                        openPickStoreProductModal((p) => {
                            const minP = p.variants && p.variants.length ? Math.min(...p.variants.map(v => v.price)) : 0;
                            const priceStr = minP > 0 ? minP.toLocaleString('vi-VN') + 'đ' : 'Liên hệ';
                            const newItem = {
                                title: p.name,
                                price: priceStr,
                                meta: p.desc ? (p.desc.length > 70 ? p.desc.substring(0, 70) + '...' : p.desc) : (p.brand || 'Chính hãng'),
                                tag: p.badge || (p.category ? p.category.split('&')[0].trim() : 'Nổi bật'),
                                image: p.image || 'assets/images/shophongto/lancome-tresor.png',
                                cta: 'Chọn mua'
                            };
                            mutateBlockById(bid, blk => {
                                if (!Array.isArray(blk.items)) blk.items = [];
                                blk.items.push(newItem);
                            });
                            window.showToast(`Đã thêm sản phẩm "${p.name}" vào website!`, 'success');
                        });
                    }
                    else if (a === 'link-store-product') {
                        const bid = el.getAttribute('data-b-bid');
                        const idx = Number(el.getAttribute('data-b-idx'));
                        openPickStoreProductModal((p) => {
                            const minP = p.variants && p.variants.length ? Math.min(...p.variants.map(v => v.price)) : 0;
                            const priceStr = minP > 0 ? minP.toLocaleString('vi-VN') + 'đ' : 'Liên hệ';
                            mutateBlockById(bid, blk => {
                                if (Array.isArray(blk.items) && blk.items[idx]) {
                                    blk.items[idx].title = p.name;
                                    blk.items[idx].price = priceStr;
                                    blk.items[idx].meta = p.desc ? (p.desc.length > 70 ? p.desc.substring(0, 70) + '...' : p.desc) : (p.brand || 'Chính hãng');
                                    blk.items[idx].tag = p.badge || (p.category ? p.category.split('&')[0].trim() : 'Nổi bật');
                                    blk.items[idx].image = p.image || blk.items[idx].image;
                                }
                            });
                            window.showToast(`Đã gán sản phẩm "${p.name}" vào mục #${idx + 1}!`, 'success');
                        });
                    }
                    else if (a === 'apply-hongto-template') {
                        applyStudioTemplate('ecom-hongto');
                        window.showToast('Đã áp dụng toàn bộ giao diện & sản phẩm Shop Hồng Tỏ!', 'success');
                    }
                    return;
                }
                if (el.hasAttribute('data-b-vp')) { setStudioVp(el.getAttribute('data-b-vp'), el); return; }
                if (el.hasAttribute('data-b-studio')) { runStudioAction(el.getAttribute('data-b-studio')); return; }
                if (el.hasAttribute('data-b-export-modal')) { openExportPreviewModal(el.getAttribute('data-b-export-modal')); return; }
                if (el.hasAttribute('data-b-scroll-tpl')) { scrollTemplateStrip(Number(el.getAttribute('data-b-scroll-tpl'))); return; }
                if (el.hasAttribute('data-b-left-tab')) { switchLeftTab(el.getAttribute('data-b-left-tab'), el); return; }
                if (el.hasAttribute('data-b-preset')) { presetPrompt(el.getAttribute('data-b-preset')); return; }
                if (el.hasAttribute('data-b-copilot')) { copilotAction(el.getAttribute('data-b-copilot')); return; }
                if (el.hasAttribute('data-b-canvas-mode')) { setCanvasViewMode(el.getAttribute('data-b-canvas-mode'), el); return; }
                if (el.hasAttribute('data-b-fit-mode')) { setStudioFitMode(el.getAttribute('data-b-fit-mode'), el); return; }
                if (el.hasAttribute('data-b-bm-tab')) { switchBmTab(el.getAttribute('data-b-bm-tab')); return; }
                if (el.hasAttribute('data-b-lb-step')) { stepStudioLightbox(Number(el.getAttribute('data-b-lb-step'))); return; }
                if (el.hasAttribute('data-b-export-tab')) { switchExportTab(el.getAttribute('data-b-export-tab')); return; }
                if (el.hasAttribute('data-b-add-preset')) { addBlockFromPreset(el.getAttribute('data-b-add-preset')); return; }
                if (el.hasAttribute('data-b-add-type')) { addBlock(el.getAttribute('data-b-add-type'), el.getAttribute('data-b-add-name') || ''); return; }
                if (el.hasAttribute('data-b-tpl-ind')) { setTemplateIndustry(el.getAttribute('data-b-tpl-ind')); return; }
                if (el.hasAttribute('data-b-apply-tpl')) { applyStudioTemplate(el.getAttribute('data-b-apply-tpl')); return; }
                if (el.hasAttribute('data-b-preview-tpl')) { previewTemplateLive(el.getAttribute('data-b-preview-tpl')); return; }
                if (el.hasAttribute('data-b-open-lb')) {
                    const [bid, idx] = el.getAttribute('data-b-open-lb').split(':');
                    openStudioLightbox(bid, Number(idx));
                    return;
                }
                if (el.hasAttribute('data-b-gal-scroll')) {
                    const [bid, dir] = el.getAttribute('data-b-gal-scroll').split(':');
                    scrollGalleryCarousel(bid, Number(dir));
                    return;
                }
                if (el.hasAttribute('data-b-gal-cat')) {
                    setGalleryCategory(el.getAttribute('data-b-gal-cat'), el.getAttribute('data-b-gal-cat-val') || 'all');
                    return;
                }
                if (el.hasAttribute('data-b-play-bid')) {
                    openStudioMediaPlayer(el.getAttribute('data-b-play-bid'), el.getAttribute('data-b-play-kind'), Number(el.getAttribute('data-b-play-idx')));
                    return;
                }
                if (el.hasAttribute('data-b-vid-feat')) {
                    const [bid, i] = el.getAttribute('data-b-vid-feat').split(':');
                    selectVideoFeatured(bid, Number(i));
                    return;
                }
                if (el.hasAttribute('data-b-sim-cta')) {
                    if (el.getAttribute('href') === '#form') {
                        e.preventDefault();
                        window.showToast('CTA mô phỏng trên Builder — sẽ liên kết thật khi xuất bản có backend.');
                    }
                    return;
                }
                if (el.hasAttribute('data-b-doc-prev')) {
                    const [bid, i] = el.getAttribute('data-b-doc-prev').split(':');
                    openStudioDocPreview(bid, Number(i));
                    return;
                }
                if (el.hasAttribute('data-b-tour-scene')) {
                    const [bid, i] = el.getAttribute('data-b-tour-scene').split(':');
                    selectTourScene(bid, Number(i));
                    return;
                }
                if (el.hasAttribute('data-b-ba-pair')) {
                    const [bid, i] = el.getAttribute('data-b-ba-pair').split(':');
                    selectBeforeAfterPair(bid, Number(i));
                    return;
                }
                if (el.hasAttribute('data-b-fp-tab')) {
                    const [bid, i] = el.getAttribute('data-b-fp-tab').split(':');
                    switchFloorplanTab(bid, Number(i));
                    return;
                }
                if (el.hasAttribute('data-b-code-tab')) {
                    const [bid, i] = el.getAttribute('data-b-code-tab').split(':');
                    switchCodeTab(bid, Number(i));
                    return;
                }
                if (el.hasAttribute('data-b-book-bid')) {
                    pickBookingSlot(el.getAttribute('data-b-book-bid'), el.getAttribute('data-b-book-slot') || '');
                    return;
                }
                if (el.hasAttribute('data-b-move-block')) {
                    const [bid, dir] = el.getAttribute('data-b-move-block').split(':');
                    moveBlock(bid, Number(dir));
                    return;
                }
                if (el.hasAttribute('data-b-dup-block')) { dupBlock(el.getAttribute('data-b-dup-block')); return; }
                if (el.hasAttribute('data-b-del-block')) { delBlock(el.getAttribute('data-b-del-block')); return; }
                if (el.hasAttribute('data-b-bm-ind')) { bmIndustry = el.getAttribute('data-b-bm-ind'); renderBmGrid(); return; }
                if (el.hasAttribute('data-b-pick-media')) { pickBuilderMedia(el.getAttribute('data-b-pick-media')); return; }
                if (el.hasAttribute('data-b-add-mitem')) {
                    const [bid, kind] = el.getAttribute('data-b-add-mitem').split(':');
                    addMediaBlockItem(bid, kind);
                    return;
                }
                if (el.hasAttribute('data-b-rm-mitem')) {
                    const [bid, arrKey, idx] = el.getAttribute('data-b-rm-mitem').split(':');
                    removeMediaBlockItem(bid, arrKey, Number(idx));
                    return;
                }
                if (el.hasAttribute('data-b-pick-mitem')) {
                    const [bid, arrKey, idx, fld] = el.getAttribute('data-b-pick-mitem').split(':');
                    pickMediaForItem(bid, arrKey, Number(idx), fld);
                    return;
                }
            }

            // Mobile Bottom Sheet triggers (iPhone touch UX)
            if (e.target.closest('#btnCloseMobileSheet') || e.target.closest('#mobileSheetHandle') || e.target.closest('#mobilePropsBackdrop')) {
                closeMobilePropsSheet();
                return;
            }
            if (e.target.closest('#mobileBtnEditActive')) {
                openMobilePropsSheet();
                return;
            }

            // Do not select parent block if user clicked inside an interactive stopPropagation widget
            if (e.target.closest('[data-b-stop]')) return;
            const selBlk = e.target.closest('[data-b-select-block]');
            if (selBlk) {
                const id = selBlk.getAttribute('data-b-select-block');
                const fromLayers = !selBlk.classList.contains('canvas-block');
                selectBlock(id);
                if (fromLayers) scrollToBlock(id);
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const lbEl = e.target.closest?.('[data-b-open-lb]');
            if (lbEl) {
                e.preventDefault();
                const [bid, idx] = lbEl.getAttribute('data-b-open-lb').split(':');
                openStudioLightbox(bid, Number(idx));
                return;
            }
            const playEl = e.target.closest?.('[data-b-play-bid]');
            if (playEl) {
                e.preventDefault();
                openStudioMediaPlayer(playEl.getAttribute('data-b-play-bid'), playEl.getAttribute('data-b-play-kind'), Number(playEl.getAttribute('data-b-play-idx')));
            }
        });

        document.addEventListener('input', (e) => {
            const el = e.target;
            if (!el) return;
            if (el.hasAttribute('data-b-inp')) {
                const a = el.getAttribute('data-b-inp');
                if (a === 'render-tpl-ribbon') renderTemplateRibbon();
                else if (a === 'render-bm') renderBmGrid();
                return;
            }
            if (el.hasAttribute('data-b-prop-inp')) { liveUpdateProp(el.getAttribute('data-b-prop-inp'), el.value); return; }
            if (el.hasAttribute('data-b-ba-split')) { updateBeforeAfterSplit(el.getAttribute('data-b-ba-split'), el.value); return; }
            if (el.hasAttribute('data-b-loan-bid')) { updateLoanCalc(el.getAttribute('data-b-loan-bid'), el.getAttribute('data-b-loan-key'), el.value); return; }
            if (el.hasAttribute('data-b-upd-mitem')) {
                const [bid, arrKey, idx, fld] = el.getAttribute('data-b-upd-mitem').split(':');
                updateMediaItemField(bid, arrKey, Number(idx), fld, el.value, true);
                return;
            }
        });

        document.addEventListener('change', (e) => {
            const el = e.target;
            if (!el) return;
            if (el.hasAttribute('data-b-chg')) {
                const a = el.getAttribute('data-b-chg');
                if (a === 'switch-page') switchStudioPage(el.value);
                else if (a === 'render-bm') renderBmGrid();
                return;
            }
            if (el.hasAttribute('data-b-prop-chg')) { liveUpdateProp(el.getAttribute('data-b-prop-chg'), el.value); return; }
            if (el.hasAttribute('data-b-loan-bid')) { updateLoanCalc(el.getAttribute('data-b-loan-bid'), el.getAttribute('data-b-loan-key'), el.value); return; }
            if (el.hasAttribute('data-b-mut-layout')) { mutateBlockById(el.getAttribute('data-b-mut-layout'), b => { b.layout = el.value; }); return; }
            if (el.hasAttribute('data-b-mut-leadgate')) { mutateBlockById(el.getAttribute('data-b-mut-leadgate'), b => { b.leadGateEnabled = Boolean(el.checked); }); return; }
            if (el.hasAttribute('data-b-upd-mitem')) {
                const [bid, arrKey, idx, fld] = el.getAttribute('data-b-upd-mitem').split(':');
                updateMediaItemField(bid, arrKey, Number(idx), fld, el.value, false);
            }
        });

})();
