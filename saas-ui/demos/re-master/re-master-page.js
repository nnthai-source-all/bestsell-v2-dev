(function () {
    'use strict';

        const params = new URLSearchParams(window.location.search);
        const contextNode = document.getElementById('bestsell-site-context');
        const siteContext = contextNode ? JSON.parse(contextNode.textContent) : null;
        const requestedSlug = params.get('project') || '';
        const isPreview = !siteContext && params.get('preview') === '1';
        const isDemoMode = !siteContext && !params.get('store') && params.get('clean') !== '1' && window.location.pathname.includes('/demos/re-master/');

        const serverStore = params.get('store');
        const requestedRef = (params.get('ref') || '').trim();
        let ACTIVE_REFERRAL_AGENT = null;
        const serverProjectPath = siteContext?.dataUrl || (serverStore ? '/api/public/re-projects/' + encodeURIComponent(serverStore) + '/' + encodeURIComponent(requestedSlug) : '');
        let PROJECT = isPreview
            ? window.ReMasterStore.getDraft(requestedSlug)
            : window.ReMasterStore.getPublished(requestedSlug);

        let activeLayoutIdx = 0;
        let activeUtilIdx = 0;
        let activePriceFilter = 'all';
        let pageLang = (params.get('lang') || '').toLowerCase() === 'en' ? 'en' : 'vi';
        let userChoseLang = Boolean(params.get('lang'));
        let comparedIds = [];
        const FX_VND_PER_USD = 25400;

        const RE_UI = {
            vi: {
                nav: { quickFacts: 'Tổng quan', location: 'Vị trí', layouts: 'Mặt bằng', utilities: 'Tiện ích', pricing: 'Bảng giá', loanCalc: 'Tính vay', legalProgress: 'Pháp lý', galleryNews: 'Tin tức', leadForm: 'Liên hệ' },
                allFilter: (n) => `Tất cả (${n})`,
                codePrefix: 'Mã',
                btnCalc: 'Tính vay',
                btnQuote: 'Nhận giá',
                btnQuoteLong: 'Nhận bảng giá',
                btnCompare: 'So sánh',
                btnCompared: 'Đã chọn',
                compareBar: (n) => `Đang chọn ${n}/3 sản phẩm để so sánh`,
                compareBtn: 'So sánh ngay',
                compareTitle: 'So sánh chi tiết các căn đã chọn',
                compareClear: 'Xóa chọn',
                compareQuoteBtn: 'Nhận báo giá các căn đã chọn',
                compareMonthly: 'Trả góp dự kiến (70% / 20 năm)',
                compareUnitPrice: 'Đơn giá ước tính',
                compareArea: 'Diện tích',
                comparePrice: 'Khung giá',
                comparePolicy: 'Chính sách',
                tourTitle: 'Trải nghiệm nhà mẫu thực tế ảo 360° / Video Walkthrough',
                tourSub: 'Tham quan không gian căn hộ mẫu và phối cảnh toàn khu ngay trên trình duyệt.',
                tourBtn: 'Mở Tour 360°',
                mobCall: 'Gọi ngay',
                mobZalo: 'Chat Zalo',
                mobPrice: 'Bảng giá',
                heroFormTitle: 'Nhận bảng giá & mặt bằng PDF ngay',
                heroFormSub: 'Phòng kinh doanh gửi trực tiếp qua Zalo / Email trong 5 phút. Cam kết bảo mật thông tin.',
                heroFormSubDemo: 'Bản xem thử: thông tin bạn nhập chỉ lưu trên thiết bị này để trải nghiệm, không gửi tới phòng kinh doanh hay CRM. Vui lòng dùng dữ liệu thử.',
                heroFormBtn: 'Yêu cầu nhận bảng giá',
                heroFormBtnDemo: 'Lưu yêu cầu xem thử',
                botFormTitle: 'Nhận bảng giá & đặt lịch xem nhà mẫu',
                botFormBtn: 'Gửi yêu cầu nhận bảng giá ngay',
                botFormBtnDemo: 'Lưu yêu cầu xem thử',
                demoBadge: 'Chế độ xem thử • Chỉ lưu trên thiết bị',
                calcUnitSuffix: 'tỷ VNĐ',
                calcMonthSuffix: '/ tháng',
                perSqmUnit: 'tr/m²',
                legalPrefix: 'Pháp lý: ',
                disclaimer: '* Thông tin, hình ảnh và bảng giá mang tính tham chiếu tại thời điểm công bố.'
            },
            en: {
                nav: { quickFacts: 'Overview', location: 'Location', layouts: 'Floorplans', utilities: 'Amenities', pricing: 'Pricing', loanCalc: 'Mortgage', legalProgress: 'Legal', galleryNews: 'Updates', leadForm: 'Contact' },
                allFilter: (n) => `All Units (${n})`,
                codePrefix: 'Code',
                btnCalc: 'Mortgage',
                btnQuote: 'Inquire',
                btnQuoteLong: 'Request Price',
                btnCompare: 'Compare',
                btnCompared: 'Selected',
                compareBar: (n) => `${n}/3 units selected for comparison`,
                compareBtn: 'Compare Now',
                compareTitle: 'Side-by-Side Unit Comparison',
                compareClear: 'Clear',
                compareQuoteBtn: 'Request Quote for Selected Units',
                compareMonthly: 'Est. Monthly Mortgage (70% / 20y)',
                compareUnitPrice: 'Est. Unit Price',
                compareArea: 'Floor Area',
                comparePrice: 'Indicative Price',
                comparePolicy: 'Payment / Policy',
                tourTitle: '360° Virtual Showflat Tour & Video Walkthrough',
                tourSub: 'Explore interior finishes, views, and masterplan scale directly from your browser.',
                tourBtn: 'Launch 360° Tour',
                mobCall: 'Call Now',
                mobZalo: 'Chat Advisor',
                mobPrice: 'Pricing',
                heroFormTitle: 'Download Official Price List & Floorplans',
                heroFormSub: 'Receive the latest inventory sheet and PDF brochure within 5 minutes. Strict privacy guaranteed.',
                heroFormSubDemo: 'Demo preview: your entry is saved on this device only for testing and is not sent to sales or any CRM. Please use sample data.',
                heroFormBtn: 'Get Latest Price List',
                heroFormBtnDemo: 'Save Demo Inquiry',
                botFormTitle: 'Request Price Sheet & Book Showflat Tour',
                botFormBtn: 'Submit Inquiry / Book Tour',
                botFormBtnDemo: 'Save Demo Inquiry',
                demoBadge: 'Demo preview • Saved on this device only',
                calcUnitSuffix: 'B VND',
                calcMonthSuffix: '/ month',
                perSqmUnit: '/sq.ft',
                legalPrefix: 'Legal & Tenure: ',
                disclaimer: '* All pricing, renderings, and specifications are indicative for reference only. No online property deposit is collected on this page.'
            }
        };

        function parseAreaSqm(areaStr) {
            const nums = String(areaStr || '').replace(/,/g, '.').match(/\d+(?:\.\d+)?/g);
            if (!nums || !nums.length) return null;
            const parsed = nums.map(Number).filter(n => Number.isFinite(n) && n > 10 && n < 5000);
            if (!parsed.length) return null;
            return parsed.length >= 2 ? (parsed[0] + parsed[1]) / 2 : parsed[0];
        }

        function formatUnitMetrics(p) {
            const sqm = parseAreaSqm(p.area);
            const priceTy = Number(p.priceBillion || 0);
            const usd = priceTy > 0 ? Math.round((priceTy * 1e9) / FX_VND_PER_USD) : 0;
            const sqft = sqm ? Math.round(sqm * 10.7639) : null;
            let unitRateText = '';
            if (sqm && priceTy > 0) {
                if (pageLang === 'en' && sqft) {
                    unitRateText = `~$${new Intl.NumberFormat('en-US').format(Math.round(usd / sqft))}/sq.ft`;
                } else {
                    unitRateText = `~${Math.round((priceTy * 1000) / sqm)} tr/m²`;
                }
            }
            const usdText = usd > 0 ? `~$${new Intl.NumberFormat('en-US').format(usd)}` : '';
            const areaExtra = sqft ? `${sqft.toLocaleString('en-US')} sq.ft` : '';
            return { sqm, sqft, usd, usdText, unitRateText, areaExtra };
        }

        function setPageLang(lang) {
            pageLang = lang === 'en' ? 'en' : 'vi';
            userChoseLang = true;
            applyPageLangChrome();
            renderNavAndVisibility();
            renderPricing();
            recalcLoan();
            renderCompareBar();
        }

        function applyPageLangChrome() {
            const t = RE_UI[pageLang];
            document.documentElement.lang = pageLang;
            let localeHint = document.getElementById('projectLocaleHint');
            if (!localeHint) { localeHint=document.createElement('p');localeHint.id='projectLocaleHint';localeHint.style.cssText='font-size:.78rem;line-height:1.5;color:white;margin-top:12px';document.getElementById('heroTitle').after(localeHint); }
            localeHint.textContent=pageLang==='en'?'Navigation and tools are in English. Project descriptions are shown in the original language.':'';
            localeHint.hidden=pageLang!=='en';
            document.getElementById('reLangVi')?.classList.toggle('active', pageLang === 'vi');
            document.getElementById('reLangEn')?.classList.toggle('active', pageLang === 'en');
            const isLocalOnlyMode = !serverProjectPath;
            ['heroDemoNotice', 'bottomDemoNotice'].forEach((id) => {
                const badge = document.getElementById(id);
                if (!badge) return;
                badge.hidden = !isLocalOnlyMode;
                badge.style.display = isLocalOnlyMode ? 'inline-flex' : 'none';
                const sp = badge.querySelector('span');
                if (sp) sp.textContent = t.demoBadge;
            });
            const hCardTitle = document.querySelector('#sec_heroQuickForm .card-upper-title');
            const hCardSub = document.querySelector('#sec_heroQuickForm > p');
            const hCardBtn = document.querySelector('#heroLeadForm button[type="submit"]');
            if (hCardTitle) hCardTitle.textContent = t.heroFormTitle;
            if (hCardSub) hCardSub.textContent = isLocalOnlyMode ? t.heroFormSubDemo : t.heroFormSub;
            if (hCardBtn) hCardBtn.innerHTML = `<i class="fa-solid fa-paper-plane"></i> ${esc(isLocalOnlyMode ? t.heroFormBtnDemo : t.heroFormBtn)}`;
            const bCardTitle = document.querySelector('#dang-ky .lead-card .card-upper-title');
            const bCardBtn = document.querySelector('#bottomLeadForm button[type="submit"]');
            if (bCardTitle) bCardTitle.textContent = t.botFormTitle;
            if (bCardBtn) bCardBtn.innerHTML = `<i class="fa-solid fa-paper-plane"></i> ${esc(isLocalOnlyMode ? t.botFormBtnDemo : t.botFormBtn)}`;
            const mobCall = document.getElementById('mobCall');
            const mobZalo = document.getElementById('mobZalo');
            const mobPrice = document.querySelector('.mobile-sticky-bar a[href="#dang-ky"]');
            if (mobCall) mobCall.innerHTML = `<i class="fa-solid fa-phone"></i> ${esc(t.mobCall)}`;
            if (mobZalo) mobZalo.innerHTML = `<i class="fa-solid fa-comments"></i> ${esc(t.mobZalo)}`;
            if (mobPrice) mobPrice.innerHTML = `<i class="fa-solid fa-tags"></i> ${esc(t.mobPrice)}`;
            const tourTitle = document.getElementById('tourBannerTitle');
            const tourSub = document.getElementById('tourBannerSub');
            const tourBtn = document.getElementById('tourBannerBtn');
            if (tourTitle) tourTitle.innerHTML = `<i class="fa-solid fa-vr-cardboard"></i> ${esc(t.tourTitle)}`;
            if (tourSub) tourSub.textContent = t.tourSub;
            if (tourBtn) tourBtn.textContent = t.tourBtn;
            const cTitle = document.getElementById('compareModalTitle');
            const cClear = document.getElementById('btnClearCompare');
            const cQuote = document.getElementById('btnQuoteCompare');
            const cOpen = document.getElementById('btnOpenCompare');
            if (cTitle) cTitle.textContent = t.compareTitle;
            if (cClear) cClear.textContent = t.compareClear;
            if (cQuote) cQuote.innerHTML = `<i class="fa-solid fa-file-invoice-dollar"></i> ${esc(t.compareQuoteBtn)}`;
            if (cOpen) cOpen.textContent = t.compareBtn;
            const legalEl = document.getElementById('legalSummaryText');
            if (legalEl) legalEl.textContent = t.legalPrefix + (PROJECT.legalSummary || '');

            // Translate remaining static section headings, placeholders & buttons for 100% pure EN/VI parity
            const isEn = pageLang === 'en';
            const setTxt = (sel, vi, en) => { const el = document.querySelector(sel); if (el) el.textContent = isEn ? en : vi; };
            const setPh = (id, vi, en) => { const el = document.getElementById(id); if (el) el.placeholder = isEn ? en : vi; };
            setPh('heroName', 'Họ và tên của bạn *', 'Your full name *');
            setPh('heroPhone', 'Số điện thoại / Zalo *', 'Phone / WhatsApp / Zalo *');
            setPh('leadName', 'VD: Nguyễn Văn An', 'e.g. Michael Chen');
            setPh('leadPhone', 'VD: 0909 xxx xxx', 'e.g. +84 909 xxx xxx');
            setPh('leadEmail', 'email@domain.vn', 'name@company.com');
            setPh('leadNote', 'VD: Gửi bảng tính vay 70% và chuẩn bị sa bàn căn 2PN...', 'e.g. Send 70% mortgage sheet & prepare 2BR showflat tour...');
            setTxt('#tong-quan .eyebrow-tag', 'Tổng quan dự án', 'Project Overview');
            setTxt('#factsHeading', `Tổng quan ${PROJECT.projectName}`, `Overview of ${PROJECT.projectName}`);
            setTxt('#vi-tri .eyebrow-tag', 'Vị trí chiến lược & liên kết vùng', 'Strategic Location & Connectivity');
            setTxt('#mat-bang .eyebrow-tag', 'Mặt bằng & thiết kế sản phẩm', 'Floorplans & Residence Layouts');
            setTxt('#mat-bang .section-title', 'Layout chi tiết từng loại hình', 'Detailed Floorplan Collection');
            setTxt('#tien-ich .eyebrow-tag', 'Hệ sinh thái tiện ích', 'Resort-Grade Amenities');
            setTxt('#tien-ich .section-title', 'Tiện ích nội khu & đặc quyền cư dân', 'Private Facilities & Resident Privileges');
            setTxt('#bang-gia .eyebrow-tag', 'Bảng giá & quỹ căn tham khảo', 'Indicative Pricing & Inventory');
            setTxt('#bang-gia .section-title', 'Khung giá & trạng thái mở bán', 'Release Pricing & Availability');

            // Pricing table headers (5 columns, preserving SVG icons inside .pr-th-inner)
            const thLabels = document.querySelectorAll('.pricing-table thead th .th-label');
            const thVi = ['Phân khu / tháp', 'Diện tích & kết cấu', 'Khung giá', 'Chính sách', 'Hành động'];
            const thEn = ['Tower / Zone', 'Floor Area & Specs', 'Indicative Price', 'Payment & Policy', 'Actions'];
            thLabels.forEach((lbl, idx) => { if (thVi[idx]) lbl.textContent = isEn ? thEn[idx] : thVi[idx]; });

            // Loan calculator section
            setTxt('#tinh-vay .eyebrow-tag', 'Chính sách tài chính & ước tính trả góp', 'Financing Plan & Mortgage Estimator');
            setTxt('#tinh-vay .section-title', 'Chính sách bán hàng & công cụ tính vay ngân hàng', 'Sales Incentives & Bank Mortgage Calculator');
            setTxt('#tinh-vay .calc-box .card-upper-title', 'Nhập thông số tài chính của bạn', 'Customize Your Financing Parameters');
            const calcPriceLabel = document.querySelector('label[for="calcPrice"]');
            if (calcPriceLabel) {
                const lblVal = document.getElementById('calcPriceLbl')?.textContent || '';
                calcPriceLabel.innerHTML = (isEn ? 'Property Value: ' : 'Giá trị bất động sản (tỷ VNĐ): ') +
                    `<strong id="calcPriceLbl" style="color:var(--re-accent);">${esc(lblVal)}</strong>`;
            }
            setTxt('label[for="calcPercent"]', 'Tỷ lệ vay (%)', 'Loan-to-Value (%)');
            setTxt('label[for="calcYears"]', 'Thời hạn vay (năm)', 'Loan Term (years)');
            setTxt('label[for="calcRate"]', 'Lãi suất ước tính (%/năm)', 'Indicative Rate (%/yr)');
            setTxt('label[for="calcMethod"]', 'Phương thức trả nợ', 'Repayment Method');
            document.querySelectorAll('#calcPercent option').forEach(o => {
                o.textContent = isEn ? `${o.value}% LTV` : `Vay ${o.value}%`;
            });
            document.querySelectorAll('#calcYears option').forEach(o => {
                o.textContent = isEn ? `${o.value} years` : `${o.value} năm`;
            });
            const mRed = document.querySelector('#calcMethod option[value="reducing"]');
            const mEq = document.querySelector('#calcMethod option[value="equal"]');
            if (mRed) mRed.textContent = isEn ? 'Reducing balance' : 'Dư nợ giảm dần';
            if (mEq) mEq.textContent = isEn ? 'Fixed monthly installment' : 'Trả góp đều hàng tháng';
            setTxt('#tinh-vay .calc-box > div:last-child > strong', 'Chính sách ưu đãi hiện hành:', 'Current Buyer Incentives:');
            setTxt('#tinh-vay .calc-result-card > div:first-child > span', 'Kết quả dự tính hàng tháng', 'Estimated Monthly Payment');
            const kpiLbls = document.querySelectorAll('#tinh-vay .calc-kpi-lbl');
            const kpiVi = ['Vốn tự có ban đầu', 'Số tiền ngân hàng vay', 'Gốc trả hàng tháng (TB)', 'Tổng lãi dự kiến'];
            const kpiEn = ['Initial Equity Down', 'Bank Loan Principal', 'Avg. Monthly Principal', 'Est. Total Interest'];
            kpiLbls.forEach((el, idx) => { if (kpiVi[idx]) el.textContent = isEn ? kpiEn[idx] : kpiVi[idx]; });
            const calcBtn = document.querySelector('#tinh-vay .calc-result-card button');
            if (calcBtn) calcBtn.innerHTML = `<i class="fa-solid fa-file-invoice-dollar"></i> ${isEn ? 'Request Detailed Cashflow Sheet' : 'Nhận bảng tính dòng tiền chi tiết'}`;
            setTxt('#tinh-vay .calc-result-card > div:last-child',
                '* Ước tính theo thông số đã nhập, chưa áp dụng ưu đãi hoặc phí. Lịch trả gốc và lãi thực tế theo thỏa thuận với ngân hàng.',
                '* Indicative estimate only. During the 0% developer interest grace period, monthly bank interest is $0.');

            // Legal, News, Contact, Modals
            setTxt('#phap-ly .eyebrow-tag', 'Minh bạch pháp lý & thi công thực tế', 'Legal Transparency & Construction Progress');
            setTxt('#phap-ly .section-title', 'Pháp lý dự án & lộ trình bàn giao', 'Ownership Tenure & Handover Timeline');
            setTxt('#tin-tuc .eyebrow-tag', 'Cập nhật & phân tích thị trường', 'Project News & Insights');
            setTxt('#tin-tuc .section-title', 'Tin tức dự án & trải nghiệm nhà mẫu', 'Latest Updates & Showflat Experience');
            setTxt('#dang-ky .eyebrow-tag', 'Phòng kinh doanh dự án', 'Official Sales Advisory');
            setTxt('#dang-ky .section-title', 'Đăng ký tham quan nhà mẫu & nhận bảng giá gốc', 'Book a Private Showflat Tour & Request Official Price Sheet');
            setTxt('#dang-ky .lead-grid > div:first-child > p',
                isLocalOnlyMode
                    ? 'Trải nghiệm mẫu biểu mẫu đăng ký tư vấn & chọn ngày giờ tham quan. Ở chế độ xem thử, dữ liệu chỉ lưu cục bộ trên thiết bị này và không gửi tới chuyên viên hay CRM.'
                    : 'Để lại thông tin để chuyên viên gửi bộ tài liệu đầy đủ (mặt bằng PDF, bảng hàng còn trống, chính sách chiết khấu) qua Zalo hoặc Email.',
                isLocalOnlyMode
                    ? 'Preview the consultation & showflat visit form. In demo mode, submissions are saved locally on this device only and are not sent to advisors or any CRM.'
                    : 'Leave your details to receive the complete e-brochure, live unit inventory, and payment schedule via WhatsApp, Zalo, or Email.');
            const contactLabels = document.querySelectorAll('#dang-ky .lead-grid > div:first-child > div > div > div > div:first-child');
            const cVi = ['Hotline 24/7', 'Zalo tư vấn trực tiếp', 'Email phòng kinh doanh', 'Văn phòng bán hàng / nhà mẫu'];
            const cEn = ['24/7 Advisory Hotline', 'Direct Chat / Zalo', 'Sales Advisory Email', 'Sales Gallery / Showflat'];
            contactLabels.forEach((el, idx) => { if (cVi[idx]) el.textContent = isEn ? cEn[idx] : cVi[idx]; });
            setTxt('#dang-ky .lead-card > p',
                isLocalOnlyMode
                    ? 'Bản xem thử: biểu mẫu này chỉ lưu cục bộ trên thiết bị để trải nghiệm, không gửi tới chuyên viên hay tạo lịch hẹn trong CRM. Hãy dùng thông tin thử.'
                    : 'Thông tin của quý khách được bảo mật tuyệt đối, không làm phiền.',
                isLocalOnlyMode
                    ? 'Demo preview: this form saves locally on your device for testing only — it does not send to an advisor or schedule a CRM appointment. Please use sample details.'
                    : 'Your inquiry is strictly confidential. No spam or third-party sharing.');
            const visitHint = document.querySelector('#leadVisitAt + div');
            if (visitHint) visitHint.textContent = isLocalOnlyMode
                ? (isEn
                    ? 'Demo mode: the selected date & time is saved locally on this device for preview only and does not create a CRM appointment.'
                    : 'Chế độ xem thử: ngày giờ bạn chọn chỉ lưu minh họa trên thiết bị này, không tạo lịch hẹn trên CRM.')
                : (isEn
                    ? 'Selecting a date & time automatically schedules a confirmed showflat appointment in our CRM.'
                    : 'Nếu chọn ngày giờ, hệ thống sẽ tự tạo lịch hẹn xem nhà mẫu ngay trong CRM dự án.');

            const pZalo = document.getElementById('pricingZaloBtn');
            if (pZalo) pZalo.innerHTML = `<i class="fa-solid fa-comments"></i> ${isEn ? 'Get Full Inventory Sheet via Chat' : 'Nhận bảng hàng Excel qua Zalo'}`;
            const lZalo = document.getElementById('layoutZaloBtn');
            if (lZalo) lZalo.innerHTML = `<i class="fa-solid fa-file-pdf"></i> ${isEn ? 'Download Full Floorplan PDF' : 'Tải trọn bộ mặt bằng PDF qua Zalo'}`;
            const hdrZalo = document.getElementById('hdrZaloBtn');
            if (hdrZalo) hdrZalo.innerHTML = `<i class="fa-solid fa-comments"></i> ${isEn ? 'Chat' : 'Zalo'}`;
            setTxt('label[for="leadName"]', 'Họ và tên *', 'Full name *');
            setTxt('label[for="leadPhone"]', 'Số điện thoại / Zalo *', 'Phone / WhatsApp / Zalo *');
            setTxt('label[for="leadEmail"]', 'Email (tùy chọn)', 'Email (optional)');
            setTxt('label[for="leadInterest"]', 'Sản phẩm quan tâm', 'Preferred residence type');
            setTxt('label[for="leadVisitAt"]', 'Đặt lịch xem nhà mẫu (tùy chọn)', 'Book a showflat visit (optional)');
            setTxt('label[for="leadNote"]', 'Ghi chú thêm (tùy chọn)', 'Additional notes (optional)');
            const ftrDisc = document.querySelector('.footer-right > div:last-child');
            if (ftrDisc) ftrDisc.textContent = t.disclaimer;
            const newsClose = document.querySelector('#newsModal button');
            if (newsClose) newsClose.innerHTML = `<i class="fa-solid fa-xmark"></i> ${isEn ? 'Close' : 'Đóng'}`;
            const newsCta = document.querySelector('#newsModal a[href="#dang-ky"]');
            if (newsCta) newsCta.textContent = isEn ? 'Request Detailed Information' : 'Đăng ký nhận thông tin chi tiết';
            document.querySelectorAll('#newsGrid .news-body > span:last-child').forEach(el => {
                el.textContent = isEn ? 'Read full article →' : 'Đọc chi tiết →';
            });
            renderLayouts();
        }

        function toggleCompare(unitId) {
            const idx = comparedIds.indexOf(unitId);
            if (idx >= 0) {
                comparedIds.splice(idx, 1);
            } else {
                if (comparedIds.length >= 3) comparedIds.shift();
                comparedIds.push(unitId);
            }
            renderPricing();
            renderCompareBar();
        }

        function clearCompare() {
            comparedIds = [];
            renderPricing();
            renderCompareBar();
        }

        function renderCompareBar() {
            const bar = document.getElementById('compareBar');
            const txt = document.getElementById('compareBarText');
            if (!bar || !txt) return;
            if (!comparedIds.length) {
                bar.classList.remove('open');
                return;
            }
            txt.textContent = RE_UI[pageLang].compareBar(comparedIds.length);
            bar.classList.add('open');
        }

        function openCompareModal() {
            const t = RE_UI[pageLang];
            const units = (PROJECT.pricing || []).filter(p => comparedIds.includes(p.id));
            if (!units.length) return;
            const grid = document.getElementById('compareGrid');
            grid.innerHTML = units.map(p => {
                const m = formatUnitMetrics(p);
                const loanVnd = Number(p.priceBillion || 4.5) * 1e9 * 0.7;
                const r = 0.085 / 12;
                const estMonthly = (loanVnd / 240) + loanVnd * r;
                const monthlyStr = pageLang === 'en'
                    ? `~$${new Intl.NumberFormat('en-US').format(Math.round(estMonthly / FX_VND_PER_USD))}/mo`
                    : `~${(estMonthly / 1e6).toFixed(1).replace('.', ',')} triệu/tháng`;
                const cmpMainPrice = pageLang === 'en' && m.usdText ? m.usdText.replace(/^~/, '') : p.priceDisplay;
                const cmpSubPrice = pageLang === 'en'
                    ? (p.priceBillion ? `${Number(p.priceBillion).toFixed(1)}B VND` : '')
                    : m.usdText;
                return `<div class="compare-col">
                    <span class="status-chip ${statusClass(p.status)}" style="align-self:flex-start;">${esc(p.status)}</span>
                    <strong style="font-size:1rem;color:var(--re-primary);">${esc(p.name)}</strong>
                    <div style="font-size:0.78rem;color:var(--muted);">${esc(p.group)} • ${esc(t.codePrefix)}: ${esc(p.id)}</div>
                    <div style="margin-top:6px;">
                        <div style="font-size:0.74rem;color:var(--muted);">${esc(t.comparePrice)}</div>
                        <strong style="font-size:1.05rem;color:var(--re-accent);">${esc(cmpMainPrice)}</strong>
                        ${cmpSubPrice ? `<div style="font-size:0.76rem;color:var(--muted);">${esc(cmpSubPrice)}</div>` : ''}
                    </div>
                    <div>
                        <div style="font-size:0.74rem;color:var(--muted);">${esc(t.compareArea)}</div>
                        <strong>${esc(p.area)}</strong>${m.areaExtra ? ` <span style="font-size:0.76rem;color:var(--muted);">(${esc(m.areaExtra)})</span>` : ''}
                    </div>
                    ${m.unitRateText ? `<div><div style="font-size:0.74rem;color:var(--muted);">${esc(t.compareUnitPrice)}</div><strong>${esc(m.unitRateText)}</strong></div>` : ''}
                    <div>
                        <div style="font-size:0.74rem;color:var(--muted);">${esc(t.compareMonthly)}</div>
                        <strong>${esc(monthlyStr)}</strong>
                    </div>
                    <div>
                        <div style="font-size:0.74rem;color:var(--muted);">${esc(t.comparePolicy)}</div>
                        <div style="font-size:0.8rem;">${esc(p.policy)}</div>
                    </div>
                </div>`;
            }).join('');
            document.getElementById('compareModal').classList.add('open');
        }

        function closeCompareModal() {
            document.getElementById('compareModal').classList.remove('open');
        }

        function requestComparedQuote() {
            const units = (PROJECT.pricing || []).filter(p => comparedIds.includes(p.id));
            const names = units.map(u => `${u.name} (${u.id})`).join(', ');
            closeCompareModal();
            const noteEl = document.getElementById('leadNote');
            if (noteEl && names) {
                noteEl.value = pageLang === 'en'
                    ? `Please send official quotation comparing: ${names}`
                    : `Nhờ gửi bảng so sánh & báo giá chi tiết các căn: ${names}`;
            }
            document.getElementById('dang-ky').scrollIntoView({ behavior: 'smooth' });
            setTimeout(() => document.getElementById('leadName').focus(), 400);
        }

        function esc(v) {
            return String(v || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
        }

        function assetUrl(rel) {
            if (!rel) return '/assets/images/tpl_re_6_hero.jpg';
            if (rel.startsWith('http') || rel.startsWith('data:') || rel.startsWith('/') || rel.startsWith('..')) return rel;
            return '../../' + rel;
        }

        const BLANK_IMG_PLACEHOLDER = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 9'%3E%3C/svg%3E";
        function setDeferredImage(el, rel, fallbackRel) {
            if (!el) return;
            const raw = String(rel || '').trim();
            if (!raw) return;
            const nextUrl = assetUrl(raw);
            if (!nextUrl || el.getAttribute('src') === nextUrl) return;
            delete el.dataset.fallbackTried;
            el.onerror = function () {
                if (el.dataset.fallbackTried === '1') {
                    el.onerror = null;
                    el.src = BLANK_IMG_PLACEHOLDER;
                    return;
                }
                el.dataset.fallbackTried = '1';
                const fb = fallbackRel ? assetUrl(fallbackRel) : '';
                if (fb && fb !== nextUrl) {
                    el.src = fb;
                } else {
                    el.onerror = null;
                    el.src = BLANK_IMG_PLACEHOLDER;
                }
            };
            el.src = nextUrl;
        }

        function applyTheme() {
            const t = window.ReMasterStore.THEMES[PROJECT.themeKey] || window.ReMasterStore.THEMES['navy-gold'];
            const root = document.documentElement.style;
            root.setProperty('--re-primary', t.primary);
            root.setProperty('--re-mid', t.primaryMid);
            root.setProperty('--re-soft', t.soft);
            root.setProperty('--re-accent', t.accent);
            root.setProperty('--re-accent-light', t.accentLight);
            root.setProperty('--re-cream', t.cream);
            root.setProperty('--re-footer', t.footerBg);
        }

        function renderNavAndVisibility() {
            const sec = PROJECT.sections || {};
            const navLabels = RE_UI[pageLang].nav;
            const navMap = [
                { key: 'quickFacts', href: '#tong-quan', label: navLabels.quickFacts },
                { key: 'location', href: '#vi-tri', label: navLabels.location },
                { key: 'layouts', href: '#mat-bang', label: navLabels.layouts },
                { key: 'utilities', href: '#tien-ich', label: navLabels.utilities },
                { key: 'pricing', href: '#bang-gia', label: navLabels.pricing },
                { key: 'loanCalc', href: '#tinh-vay', label: navLabels.loanCalc },
                { key: 'legalProgress', href: '#phap-ly', label: navLabels.legalProgress },
                { key: 'galleryNews', href: '#tin-tuc', label: navLabels.galleryNews },
                { key: 'leadForm', href: '#dang-ky', label: navLabels.leadForm }
            ];

            document.querySelectorAll('[data-sec]').forEach(el => {
                const k = el.getAttribute('data-sec');
                let show = sec[k] !== false;
                if (k === 'galleryNews' && (!PROJECT.news || PROJECT.news.length === 0)) show = false;
                el.style.display = show ? '' : 'none';
            });

            const heroFormEl = document.getElementById('sec_heroQuickForm');
            const heroGrid = document.getElementById('heroGrid');
            if (sec.heroQuickForm === false) {
                heroFormEl.style.display = 'none';
                heroGrid.classList.add('single-col');
            }

            document.getElementById('mainNav').innerHTML = navMap
                .filter(n => {
                    if (sec[n.key] === false) return false;
                    if (n.key === 'galleryNews' && (!PROJECT.news || PROJECT.news.length === 0)) return false;
                    return true;
                })
                .map(n => `<a href="${n.href}">${n.label}</a>`)
                .join('');
        }

        function renderLayouts() {
            const list = PROJECT.layouts || [];
            if (!list.length) return;
            if (activeLayoutIdx >= list.length) activeLayoutIdx = 0;
            const cur = list[activeLayoutIdx];
            const zaloHref = 'https://zalo.me/' + String(PROJECT.contact.zalo || '').replace(/\D/g, '');

            document.getElementById('layoutTabs').innerHTML = list.map((l, i) => `
                <button type="button" class="pill-tab ${i === activeLayoutIdx ? 'active' : ''}" data-re-layout="${i}">${esc(l.label)}</button>
            `).join('');

            document.getElementById('layoutStage').innerHTML = `
                <img src="${assetUrl(cur.image)}" alt="${esc(cur.title)}">
                <div>
                    <span class="eyebrow-tag">${esc(cur.label)}</span>
                    <h3 style="font-size:1.3rem;font-weight:800;color:var(--re-primary);margin-bottom:8px;">${esc(cur.title)}</h3>
                    <div style="font-size:0.84rem;font-weight:700;color:var(--re-accent);margin-bottom:10px;">${esc(cur.specs)}</div>
                    <p style="font-size:0.92rem;color:var(--muted);margin-bottom:18px;">${esc(cur.desc)}</p>
                    <div style="display:flex;gap:10px;flex-wrap:wrap;">
                        <button type="button" class="btn btn-primary btn-sm" data-re-focus-lead="${esc(cur.label)}"><i class="fa-solid fa-tags"></i> ${pageLang === 'en' ? 'Inquire About Layout' : 'Nhận giá dòng này'}</button>
                        <a href="${zaloHref}" target="_blank" rel="noopener" class="btn btn-zalo btn-sm"><i class="fa-solid fa-comments"></i> ${pageLang === 'en' ? 'Get Floorplan PDF' : 'Nhận mặt bằng qua Zalo'}</a>
                    </div>
                </div>
            `;
        }

        function renderUtilities() {
            const groups = PROJECT.utilityGroups || [];
            if (!groups.length) return;
            if (activeUtilIdx >= groups.length) activeUtilIdx = 0;
            document.getElementById('utilTabs').innerHTML = groups.map((g, i) => `
                <button type="button" class="pill-tab ${i === activeUtilIdx ? 'active' : ''}" data-re-util="${i}">${esc(g.label)}</button>
            `).join('');
            document.getElementById('utilGrid').innerHTML = (groups[activeUtilIdx].items || []).map(it => `
                <div class="util-item"><i class="fa-solid fa-circle-check"></i><span>${esc(it)}</span></div>
            `).join('');
        }

        function statusClass(st) {
            const s = String(st || '').toLowerCase();
            if (s.includes('ngoại giao') || s.includes('giữ chỗ')) return 'vip';
            if (s.includes('đã bán')) return 'sold';
            return '';
        }

        const PR_ICONS = {
            building: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="3" width="10" height="18" rx="1"/><path d="M14 9h5a1 1 0 0 1 1 1v11h-6"/><path d="M8 7h2M8 11h2M8 15h2M17 13h1M17 17h1"/></svg>`,
            tower: `<svg class="pr-tower-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="3" width="10" height="18" rx="1"/><path d="M14 8h5a1 1 0 0 1 1 1v12h-6"/><path d="M7.5 7h3M7.5 10.5h3M7.5 14h3M7.5 17.5h3M16.5 12h1.5M16.5 15.5h1.5"/></svg>`,
            plan: `<svg class="pr-area-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 10h8v11M11 10h10M15 3v7"/></svg>`,
            tag: `<svg class="pr-price-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7.5" cy="7.5" r="1.2" fill="currentColor"/></svg>`,
            gift: `<svg class="pr-gift-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20 7h-2.18A3 3 0 0 0 15 3c-1.26 0-2.34.78-3 1.88A3.46 3.46 0 0 0 9 3a3 3 0 0 0-2.82 4H4a2 2 0 0 0-2 2v2a1 1 0 0 0 1 1h1v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7h1a1 1 0 0 0 1-1V9a2 2 0 0 0-2-2Zm-5-2a1 1 0 0 1 0 2h-2V6a1 1 0 0 1 2-1ZM9 5a1 1 0 0 1 2 1v1H9a1 1 0 0 1 0-2Zm2 14H6v-7h5v7Zm7 0h-5v-7h5v7Z"/></svg>`,
            scale: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18M5 7h14M6 7l-3 6a3 3 0 0 0 6 0l-3-6Zm12 0-3 6a3 3 0 0 0 6 0l-3-6ZM8 21h8"/></svg>`,
            calc: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="2"/><rect x="7.5" y="5.5" width="9" height="4" rx="0.8"/><path d="M8 13h.01M12 13h.01M16 13h.01M8 16.5h.01M12 16.5h.01M16 16.5h.01M8 19.5h.01M12 19.5h4"/></svg>`
        };

        function unitToneClass(status, idx) {
            const s = String(status || '').toLowerCase();
            if (s.includes('đã bán') || s.includes('sold')) return 'tone-sold';
            if (s.includes('ngoại giao') || s.includes('vip') || s.includes('exclusive')) return 'tone-lavender';
            if (s.includes('giữ chỗ') || s.includes('ưu tiên') || s.includes('booking') || s.includes('priority')) return 'tone-champagne';
            const cycle = ['tone-blue', 'tone-emerald', 'tone-champagne', 'tone-lavender'];
            return cycle[idx % cycle.length];
        }

        function renderPricing() {
            const t = RE_UI[pageLang];
            const allVisible = (PROJECT.pricing || []).filter(p => p.visible !== false);
            const statuses = Array.from(new Set(allVisible.map(p => p.status).filter(Boolean)));
            const filterBtns = [{ key: 'all', label: t.allFilter(allVisible.length) }]
                .concat(statuses.map(st => ({ key: st, label: st })));

            document.getElementById('pricingFilters').innerHTML = filterBtns.map(f => `
                <button type="button" class="pill-tab ${activePriceFilter === f.key ? 'active' : ''}" data-re-price-filter="${esc(f.key)}">${esc(f.label)}</button>
            `).join('');

            const rows = activePriceFilter === 'all' ? allVisible : allVisible.filter(p => p.status === activePriceFilter);

            const table = document.getElementById('pricingTable');
            if (table) {
                table.querySelectorAll('tbody').forEach(tb => tb.remove());
                if (!rows.length) {
                    const emptyTb = document.createElement('tbody');
                    emptyTb.id = 'pricingBody';
                    emptyTb.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:34px;color:var(--muted);">${pageLang === 'en' ? 'No residences match this filter.' : 'Chưa có sản phẩm phù hợp bộ lọc này.'}</td></tr>`;
                    table.appendChild(emptyTb);
                } else {
                    rows.forEach((p, idx) => {
                        const m = formatUnitMetrics(p);
                        const isSelected = comparedIds.includes(p.id);
                        const tone = unitToneClass(p.status, idx);
                        const displayPriceMain = pageLang === 'en' && m.usdText ? m.usdText.replace(/^~/, '') : p.priceDisplay;
                        const displayPriceSub = pageLang === 'en'
                            ? [p.priceBillion ? `${Number(p.priceBillion).toFixed(1)}B VND` : '', m.unitRateText].filter(Boolean).join(' • ')
                            : m.unitRateText;
                        const codeStr = p.unitCode || p.id;
                        const titleFull = `${p.name} – ${t.codePrefix}: ${codeStr}${p.direction ? ' • ' + (pageLang === 'en' ? 'Facing ' : 'Hướng ') + p.direction : ''}`;
                        const tb = document.createElement('tbody');
                        tb.className = `pr-unit-group ${tone}`;
                        if (idx === 0) tb.id = 'pricingBody';
                        tb.innerHTML = `
                            <tr class="pr-title-row">
                                <td colspan="5">
                                    <div class="pr-title-bar">
                                        ${PR_ICONS.building}
                                        <strong>${esc(titleFull)}</strong>
                                    </div>
                                </td>
                            </tr>
                            <tr class="pr-detail-row">
                                <td>
                                    <div class="pr-tower-cell">
                                        ${PR_ICONS.tower}
                                        <div style="min-width:0;flex:1;">
                                            <div class="pr-tower-name">${esc(p.group)}</div>
                                            <div class="pr-meta-inline">
                                                <span class="pr-status-pill"><span class="pr-status-dot"></span><span>${esc(p.status)}</span></span>
                                                <button type="button" class="pr-btn-compare ${isSelected ? 'selected' : ''}" data-re-compare="${esc(p.id)}">
                                                    ${PR_ICONS.scale}
                                                    <span>${isSelected ? esc(t.btnCompared) : esc(t.btnCompare)}</span>
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                </td>
                                <td>
                                    <div class="pr-area-cell">
                                        ${PR_ICONS.plan}
                                        <div>
                                            <div class="pr-area-val">${esc(p.area)}${pageLang === 'en' && m.areaExtra ? ` (${esc(m.areaExtra)})` : ''}</div>
                                            <div class="pr-area-sub">${esc(p.structure)}</div>
                                        </div>
                                    </div>
                                </td>
                                <td>
                                    <div class="pr-price-box">
                                        ${PR_ICONS.tag}
                                        <div>
                                            <div class="price-val">${esc(displayPriceMain)}</div>
                                            <div class="pr-price-sub">${esc(displayPriceSub)}</div>
                                        </div>
                                    </div>
                                </td>
                                <td>
                                    <div class="pr-policy-row">
                                        ${PR_ICONS.gift}
                                        <span>${esc(p.policy)}</span>
                                    </div>
                                </td>
                                <td>
                                    <div class="pr-action-stack">
                                        <button type="button" class="pr-btn-loan" data-re-calc="${Number(p.priceBillion || 4.5)}">
                                            ${PR_ICONS.calc}
                                            <span>${esc(t.btnCalc)}</span>
                                        </button>
                                        <button type="button" class="pr-btn-quote" data-re-focus-lead="${esc(p.name)} — ${esc(p.group)}">
                                            <span>${esc(t.btnQuote)} &rarr;</span>
                                        </button>
                                    </div>
                                </td>
                            </tr>
                            <tr class="pr-spacer-row" aria-hidden="true"><td colspan="5"></td></tr>
                        `;
                        table.appendChild(tb);
                    });
                }
            }

            document.getElementById('pricingMobile').innerHTML = rows.map((p, idx) => {
                const m = formatUnitMetrics(p);
                const isSelected = comparedIds.includes(p.id);
                const tone = unitToneClass(p.status, idx);
                const displayPriceMain = pageLang === 'en' && m.usdText ? m.usdText.replace(/^~/, '') : p.priceDisplay;
                const displayPriceSub = pageLang === 'en'
                    ? [p.priceBillion ? `${Number(p.priceBillion).toFixed(1)}B VND` : '', m.unitRateText].filter(Boolean).join(' • ')
                    : m.unitRateText;
                const codeStr = p.unitCode || p.id;
                const titleFull = `${p.name} – ${t.codePrefix}: ${codeStr}${p.direction ? ' • ' + (pageLang === 'en' ? 'Facing ' : 'Hướng ') + p.direction : ''}`;
                return `
                <article class="pricing-mobile-card ${tone}">
                    <div class="pr-mob-head">
                        ${PR_ICONS.building}
                        <strong>${esc(titleFull)}</strong>
                    </div>
                    <div class="pr-mob-body">
                        <div class="pr-tower-cell">
                            ${PR_ICONS.tower}
                            <div style="min-width:0;flex:1;">
                                <div class="pr-tower-name">${esc(p.group)}</div>
                                <div class="pr-meta-inline" style="flex-wrap:wrap;">
                                    <span class="pr-status-pill"><span class="pr-status-dot"></span><span>${esc(p.status)}</span></span>
                                    <button type="button" class="pr-btn-compare ${isSelected ? 'selected' : ''}" data-re-compare="${esc(p.id)}">
                                        ${PR_ICONS.scale}
                                        <span>${isSelected ? esc(t.btnCompared) : esc(t.btnCompare)}</span>
                                    </button>
                                </div>
                            </div>
                        </div>
                        <div class="pr-area-cell" style="border-left:none;padding-left:0;">
                            ${PR_ICONS.plan}
                            <div>
                                <div class="pr-area-val">${esc(p.area)}${pageLang === 'en' && m.areaExtra ? ` (${esc(m.areaExtra)})` : ''}</div>
                                <div class="pr-area-sub">${esc(p.structure)}</div>
                            </div>
                        </div>
                        <div class="pr-price-box">
                            ${PR_ICONS.tag}
                            <div>
                                <div class="price-val">${esc(displayPriceMain)}</div>
                                <div class="pr-price-sub">${esc(displayPriceSub)}</div>
                            </div>
                        </div>
                        <div class="pr-policy-row" style="padding-left:0;">
                            ${PR_ICONS.gift}
                            <span>${esc(p.policy)}</span>
                        </div>
                        <div class="pr-mob-actions">
                            <button type="button" class="pr-btn-loan" data-re-calc="${Number(p.priceBillion || 4.5)}">
                                ${PR_ICONS.calc}
                                <span>${esc(t.btnCalc)}</span>
                            </button>
                            <button type="button" class="pr-btn-quote" data-re-focus-lead="${esc(p.name)} — ${esc(p.group)}">
                                <span>${esc(t.btnQuote)} &rarr;</span>
                            </button>
                        </div>
                    </div>
                </article>`;
            }).join('');
        }

        function jumpToCalc(priceBillion) {
            const slider = document.getElementById('calcPrice');
            const clamped = Math.max(1, Math.min(30, Number(priceBillion) || 4.5));
            slider.value = clamped.toFixed(1);
            recalcLoan();
            const el = document.getElementById('tinh-vay');
            if (el && el.style.display !== 'none') el.scrollIntoView({ behavior: 'smooth' });
        }

        function recalcLoan() {
            const priceTy = parseFloat(document.getElementById('calcPrice').value) || 4.5;
            const pct = parseFloat(document.getElementById('calcPercent').value) || 70;
            const years = parseInt(document.getElementById('calcYears').value, 10) || 20;
            const rateYear = parseFloat(document.getElementById('calcRate').value) || 8.5;
            const method = document.getElementById('calcMethod').value;

            document.getElementById('calcPriceLbl').textContent = priceTy.toFixed(1).replace('.', ',') + ' tỷ VNĐ';

            const totalVnd = priceTy * 1e9;
            const loanVnd = totalVnd * (pct / 100);
            const ownVnd = totalVnd - loanVnd;
            const months = years * 12;
            const r = (rateYear / 100) / 12;

            let monthlyFirst = 0;
            let totalInterest = 0;
            const principalMonthly = loanVnd / months;

            if (r === 0) {
                monthlyFirst = principalMonthly;
                totalInterest = 0;
            } else if (method === 'reducing') {
                monthlyFirst = principalMonthly + loanVnd * r;
                // Arithmetic progression sum of interest on reducing balance
                totalInterest = loanVnd * r * (months + 1) / 2;
            } else {
                const factor = Math.pow(1 + r, months);
                monthlyFirst = loanVnd * (r * factor) / (factor - 1);
                totalInterest = monthlyFirst * months - loanVnd;
            }

            const fmtTr = (v) => (v / 1e6).toFixed(1).replace('.', ',') + ' triệu';
            const fmtTy = (v) => (v / 1e9).toFixed(2).replace('.', ',') + ' tỷ';
            const fmtUsd = (v) => '$' + new Intl.NumberFormat('en-US').format(Math.round(v / FX_VND_PER_USD));

            if (pageLang === 'en') {
                document.getElementById('calcPriceLbl').textContent = `${priceTy.toFixed(1)}B VND (~${fmtUsd(totalVnd)})`;
                document.getElementById('resMonthlyMain').textContent = `${fmtUsd(monthlyFirst)} / mo`;
                document.getElementById('resMonthlySub').textContent = method === 'reducing'
                    ? `First month est. (~${(monthlyFirst / 1e6).toFixed(1)}M VND), reducing to ~${fmtUsd(principalMonthly + principalMonthly * r)}/mo.`
                    : `Fixed monthly installment over ${years} years (${months} months).`;
                document.getElementById('resOwn').textContent = fmtUsd(ownVnd);
                document.getElementById('resLoan').textContent = fmtUsd(loanVnd);
                document.getElementById('resPrincipal').textContent = fmtUsd(principalMonthly);
                document.getElementById('resTotalInterest').textContent = fmtUsd(totalInterest);
            } else {
                document.getElementById('calcPriceLbl').textContent = priceTy.toFixed(1).replace('.', ',') + ' tỷ VNĐ';
                document.getElementById('resMonthlyMain').textContent = fmtTr(monthlyFirst) + ' / tháng';
                document.getElementById('resMonthlySub').textContent = method === 'reducing'
                    ? `Tháng đầu cao nhất (giảm dần về ~${fmtTr(principalMonthly + principalMonthly * r)}/tháng ở cuối kỳ).`
                    : `Trả cố định hàng tháng trong ${years} năm (${months} kỳ).`;
                document.getElementById('resOwn').textContent = fmtTy(ownVnd);
                document.getElementById('resLoan').textContent = fmtTy(loanVnd);
                document.getElementById('resPrincipal').textContent = fmtTr(principalMonthly);
                document.getElementById('resTotalInterest').textContent = fmtTy(totalInterest);
            }
        }

        function requestLoanSchedule() {
            const priceTy = document.getElementById('calcPrice').value;
            const pct = document.getElementById('calcPercent').value;
            const years = document.getElementById('calcYears').value;
            const noteEl = document.getElementById('leadNote');
            if (noteEl) {
                noteEl.value = `Nhờ gửi bảng tính trả góp chi tiết cho căn ${priceTy} tỷ, vay ${pct}% trong ${years} năm.`;
            }
            document.getElementById('dang-ky').scrollIntoView({ behavior: 'smooth' });
            setTimeout(() => document.getElementById('leadName').focus(), 400);
        }

        function focusLeadWith(label) {
            const sel = document.getElementById('leadInterest');
            if (sel) {
                const exists = Array.from(sel.options).some(o => o.value === label);
                if (!exists) {
                    const opt = document.createElement('option');
                    opt.value = label;
                    opt.textContent = label;
                    sel.appendChild(opt);
                }
                sel.value = label;
            }
            document.getElementById('dang-ky').scrollIntoView({ behavior: 'smooth' });
            setTimeout(() => document.getElementById('leadName').focus(), 400);
        }

        function openGalleryLightbox(idx) {
            const list = window.__reGalleryItems || [];
            if (!list.length) return;
            window.__reGalleryIdx = ((idx % list.length) + list.length) % list.length;
            const cur = list[window.__reGalleryIdx];
            document.getElementById('glImg').src = assetUrl(cur.url);
            document.getElementById('glCaption').textContent = cur.caption || PROJECT.projectName;
            document.getElementById('glCounter').textContent = `${window.__reGalleryIdx + 1} / ${list.length}`;
            document.getElementById('galleryLightbox').classList.add('open');
        }
        function stepGalleryLightbox(delta) {
            openGalleryLightbox((window.__reGalleryIdx || 0) + delta);
        }
        function closeGalleryLightbox() {
            document.getElementById('galleryLightbox').classList.remove('open');
        }
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                if (document.getElementById('newsModal').classList.contains('open')) closeNewsModal();
                if (document.getElementById('compareModal').classList.contains('open')) closeCompareModal();
                const gl = document.getElementById('galleryLightbox');
                if (gl && gl.classList.contains('open')) closeGalleryLightbox();
            }
        });

        document.addEventListener('keydown', (e) => {
            const modal = document.getElementById('newsModal');
            if (e.key !== 'Tab' || !modal.classList.contains('open')) return;
            const nodes = [...modal.querySelectorAll('button, a[href]')].filter(n => n.offsetWidth);
            const first = nodes[0], last = nodes[nodes.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        });
        let newsReturnFocus = null;
        function openNewsModal(idx) {
            const item = (PROJECT.news || [])[idx];
            if (!item) return;
            document.getElementById('modalImg').src = assetUrl(item.image);
            document.getElementById('modalDate').textContent = item.date || '';
            document.getElementById('modalTitle').textContent = item.title || '';
            document.getElementById('modalContent').textContent = item.content || item.summary || '';
            newsReturnFocus = document.activeElement;
            document.getElementById('newsModal').classList.add('open');
            document.querySelector('#newsModal button').focus();
        }

        function closeNewsModal() {
            document.getElementById('newsModal').classList.remove('open');
            newsReturnFocus?.focus();
        }

        let lastReLeadSummary = '';
        function copyReLeadSummary(btn) {
            if (!lastReLeadSummary) return;
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(lastReLeadSummary).catch(() => {});
            }
            if (btn) {
                const old = btn.innerHTML;
                btn.innerHTML = '<i class="fa-solid fa-check"></i> Đã sao chép!';
                setTimeout(() => { btn.innerHTML = old; }, 2200);
            }
        }

        async function submitLeadForm(ev, origin) {
            ev.preventDefault();
            if (ev.target.dataset.submitting === 'true') return;
            const isHero = origin === 'hero';
            const name = document.getElementById(isHero ? 'heroName' : 'leadName').value.trim();
            const phone = document.getElementById(isHero ? 'heroPhone' : 'leadPhone').value.trim();
            const email = isHero ? '' : document.getElementById('leadEmail').value.trim();
            const interest = document.getElementById(isHero ? 'heroInterest' : 'leadInterest').value;
            const note = isHero ? '' : document.getElementById('leadNote').value.trim();
            const alertEl = document.getElementById(isHero ? 'heroFormAlert' : 'bottomFormAlert');

            if (name.length < 2 || phone.replace(/\D/g, '').length < 8) {
                alertEl.className = 'form-alert err';
                alertEl.textContent = 'Vui lòng nhập họ tên và số điện thoại hợp lệ (tối thiểu 8 chữ số).';
                alertEl.style.display = 'block';
                return;
            }

            const visitAtRaw = isHero ? '' : (document.getElementById('leadVisitAt')?.value || '').trim();
            const utmPayload = {
                utm_source: params.get('utm_source') || '',
                utm_medium: params.get('utm_medium') || '',
                utm_campaign: params.get('utm_campaign') || '',
                ref: (ACTIVE_REFERRAL_AGENT && ACTIVE_REFERRAL_AGENT.refCode) || requestedRef || '',
            };
            const payload = { name, phone, email, interest, note, source: isHero ? 'Form Hero' : 'Form cuối trang', ...utmPayload };
            if (serverProjectPath) {
                ev.target.dataset.submitting = "true";
                const submit = ev.submitter;
                if (submit) submit.disabled = true;
                try {
                    const isBooking = Boolean(visitAtRaw);
                    const endpoint = serverProjectPath + (isBooking ? '/bookings' : '/leads');
                    const storeMatch = /^\/api\/public\/re-projects\/([^/]+)\//.exec(serverProjectPath);
                    const expectedStoreId = storeMatch ? decodeURIComponent(storeMatch[1]) : '';
                    const reqBody = isBooking
                        ? { ...payload, ...(expectedStoreId ? { expectedStoreId } : {}), scheduled_at: new Date(visitAtRaw).toISOString(), source: 'Đặt lịch nhà mẫu Public' }
                        : { ...payload, ...(expectedStoreId ? { expectedStoreId } : {}) };
                    const response = await window.BestSellPublicWrite.post(endpoint, reqBody, 'lead-' + origin);
                    const data = await response.json().catch(() => ({}));
                    if (!response.ok) throw new Error(data.error || 'Chưa gửi được yêu cầu.');
                    const zaloDigits = String(PROJECT.contact.zalo || PROJECT.contact.hotline || '0819005040').replace(/\D/g, '');
                    const zaloHref = 'https://zalo.me/' + zaloDigits;
                    const bookedText = pageLang === 'en'
                        ? (isBooking
                            ? `<strong>Showflat tour confirmed!</strong> Scheduled: <strong>${esc(new Date(data.scheduledAt).toLocaleString('en-US'))}</strong> at ${esc(data.location)}.`
                            : `<strong>Inquiry received!</strong> Our advisory team for <strong>${esc(PROJECT.projectName)}</strong> will reach out via <strong>${esc(phone)}</strong> shortly.`)
                        : (isBooking
                            ? `<strong>Đã đặt lịch xem nhà mẫu thành công!</strong> Thời gian: <strong>${esc(new Date(data.scheduledAt).toLocaleString('vi-VN'))}</strong> tại ${esc(data.location)}.`
                            : `<strong>Đã nhận yêu cầu tư vấn!</strong> Phòng kinh doanh <strong>${esc(PROJECT.projectName)}</strong> sẽ liên hệ qua SĐT/Zalo <strong>${esc(phone)}</strong>.`);
                    alertEl.className = 'form-alert ok';
                    alertEl.innerHTML = `<div style="margin-bottom:8px;">${bookedText}</div>
                        <div style="display:flex;gap:8px;flex-wrap:wrap;">
                            <a href="${zaloHref}" target="_blank" rel="noopener" class="btn btn-zalo btn-sm"><i class="fa-solid fa-comments"></i> ${pageLang === 'en' ? 'Chat with Advisor' : 'Nhắn Zalo'} ${esc(PROJECT.contact.hotlineDisplay)}</a>
                        </div>`;
                    if (window.BestSellTracker) {
                        window.BestSellTracker.track(isBooking ? 'SiteVisitBooking' : 'LeadSubmit', { source: payload.source });
                    }
                    ev.target.reset();
                } catch (error) {
                    alertEl.className = 'form-alert err';
                    alertEl.textContent = error.message;
                } finally {
                    ev.target.dataset.submitting = "false";
                    if (submit) submit.disabled = false;
                }
                alertEl.style.display = 'block';
                return;
            }
            ev.target.dataset.submitting = 'true';
            const demoSubmitBtn = ev.submitter || ev.target.querySelector('button[type="submit"]');
            if (demoSubmitBtn) demoSubmitBtn.disabled = true;
            try {
                const saved = window.ReMasterStore.addLead(PROJECT.slug, payload);
                const zaloDigits = String(PROJECT.contact.zalo || PROJECT.contact.hotline || '0819005040').replace(/\D/g, '');
                const zaloHref = 'https://zalo.me/' + zaloDigits;
                lastReLeadSummary = `[${PROJECT.projectName}] Mã ${saved.id} | Khách: ${name} | SĐT: ${phone}${email ? ' | Email: ' + email : ''} | Quan tâm: ${interest}${note ? ' | Ghi chú: ' + note : ''}`;
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(lastReLeadSummary).catch(() => {});
                }

                const dedupPrefixEn = saved.deduplicated
                    ? `<strong>Already saved on this device (${esc(saved.id)}) — no duplicate created.</strong>`
                    : `<strong>Saved on this device (${esc(saved.id)}).</strong>`;
                const dedupPrefixVi = saved.deduplicated
                    ? `<strong>Yêu cầu vừa được lưu trước đó trên thiết bị (${esc(saved.id)}) — không tạo bản trùng.</strong>`
                    : `<strong>Đã lưu yêu cầu trên thiết bị (${esc(saved.id)}).</strong>`;

                alertEl.className = 'form-alert ok';
                alertEl.innerHTML = pageLang === 'en' ? `
                    <div style="margin-bottom:8px;">${dedupPrefixEn} This is a demo preview — your inquiry was not sent to an advisor or CRM. Use Zalo below to message directly.</div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                        <a href="${zaloHref}" target="_blank" rel="noopener" class="btn btn-zalo btn-sm" data-re-copy-lead="link"><i class="fa-solid fa-comments"></i> Send via Zalo ${esc(PROJECT.contact.hotlineDisplay)}</a>
                        <button type="button" class="btn btn-outline btn-sm" data-re-copy-lead="btn"><i class="fa-solid fa-copy"></i> Copy details</button>
                    </div>
                ` : `
                    <div style="margin-bottom:8px;">${dedupPrefixVi} Đây là bản xem thử, yêu cầu chưa gửi đến chuyên viên hay CRM. Bấm Zalo bên dưới để gửi thông tin trực tiếp.</div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                        <a href="${zaloHref}" target="_blank" rel="noopener" class="btn btn-zalo btn-sm" data-re-copy-lead="link"><i class="fa-solid fa-comments"></i> Gửi ngay qua Zalo ${esc(PROJECT.contact.hotlineDisplay)}</a>
                        <button type="button" class="btn btn-outline btn-sm" data-re-copy-lead="btn"><i class="fa-solid fa-copy"></i> Sao chép thông tin</button>
                    </div>
                `;
                alertEl.style.display = 'block';
                document.getElementById(isHero ? 'heroLeadForm' : 'bottomLeadForm').reset();
            } finally {
                setTimeout(() => {
                    ev.target.dataset.submitting = 'false';
                    if (demoSubmitBtn) demoSubmitBtn.disabled = false;
                }, 600);
            }
        }

        function initPage() {
            applyTheme();
            if (!userChoseLang && PROJECT.locale === 'en') {
                pageLang = 'en';
            }
            applyPageLangChrome();
            const tourBanner = document.getElementById('virtualTourBanner');
            const tourLink = document.getElementById('virtualTourLink');
            if (tourBanner && tourLink) {
                if (PROJECT.virtualTourUrl && /^https:\/\//i.test(PROJECT.virtualTourUrl)) {
                    tourLink.href = PROJECT.virtualTourUrl;
                    tourBanner.classList.add('visible');
                } else {
                    tourBanner.classList.remove('visible');
                }
            }

            if (isPreview || isDemoMode) {
                document.getElementById('previewBar').classList.add('visible');
                const modeLbl = document.getElementById('prevModeLabel');
                if (modeLbl && !isPreview && isDemoMode) {
                    modeLbl.innerHTML = '<strong>Demo 6 / 6: Shop BĐS đa dự án</strong> • Dự án: <strong id="prevSlug"></strong> (<span id="prevDomain"></span>)';
                }
                document.getElementById('prevSlug').textContent = PROJECT.slug;
                document.getElementById('prevDomain').textContent = PROJECT.targetDomain;
                document.getElementById('prevBackLink').href = `../../re-master-admin.html?project=${encodeURIComponent(PROJECT.slug)}`;
                document.getElementById('prevCleanLink').href = `index.html?project=${encodeURIComponent(PROJECT.slug)}&clean=1`;
            }

            const c = PROJECT.contact;
            const telHref = 'tel:' + String(c.hotline || '').replace(/\D/g, '');
            const zaloHref = 'https://zalo.me/' + String(c.zalo || c.hotline || '').replace(/\D/g, '');
            const mailHref = 'mailto:' + (c.email || 'admin@bestsell.vn');

            const seo = PROJECT.seo && typeof PROJECT.seo === 'object' ? PROJECT.seo : {};
            document.title = seo.metaTitle || `${PROJECT.projectName} – ${PROJECT.tagline}`;
            const ensureMeta = (attr, key, val) => {
                if (!val) return;
                let tag = document.querySelector(`meta[${attr}="${key}"]`);
                if (!tag) {
                    tag = document.createElement('meta');
                    tag.setAttribute(attr, key);
                    document.head.appendChild(tag);
                }
                tag.setAttribute('content', val);
            };
            ensureMeta('name', 'description', seo.metaDescription || PROJECT.tagline);
            ensureMeta('property', 'og:title', seo.metaTitle || PROJECT.projectName);
            ensureMeta('property', 'og:description', seo.metaDescription || PROJECT.tagline);
            if (seo.ogImage) ensureMeta('property', 'og:image', assetUrl(seo.ogImage));
            const mono = (PROJECT.projectName || 'BS').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
            document.getElementById('brandMono').textContent = mono;
            document.getElementById('brandName').textContent = PROJECT.projectName;
            document.getElementById('brandDomain').textContent = PROJECT.targetDomain;
            document.getElementById('hdrHotline').textContent = c.hotlineDisplay;

            ['hdrCallBtn', 'botCallLink', 'floatCall', 'mobCall'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.href = telHref;
            });
            ['hdrZaloBtn', 'heroCta2', 'layoutZaloBtn', 'pricingZaloBtn', 'botZaloLink', 'floatZalo', 'mobZalo'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.href = zaloHref;
            });
            document.getElementById('botCallLink').textContent = c.hotlineDisplay;
            document.getElementById('botZaloLink').textContent = 'zalo.me/' + String(c.zalo || c.hotline).replace(/\D/g, '');
            document.getElementById('botEmailLink').href = mailHref;
            document.getElementById('botEmailLink').textContent = c.email;
            document.getElementById('botOffice').textContent = c.salesOffice || PROJECT.location.address;

            // Hero
            setDeferredImage(document.getElementById('heroBg'), PROJECT.hero && PROJECT.hero.coverImage, 'assets/images/re_en_emerald_marina_hero.jpg');
            document.getElementById('heroEyebrow').innerHTML = '<i class="fa-solid fa-sparkles"></i> ' + esc(PROJECT.hero.eyebrow);
            document.getElementById('heroTitle').textContent = PROJECT.hero.title;
            document.getElementById('heroSubtitle').textContent = PROJECT.hero.subtitle;
            document.getElementById('heroCta1').innerHTML = '<i class="fa-solid fa-tags"></i> ' + esc(PROJECT.hero.ctaPrimary);
            document.getElementById('heroCta2').innerHTML = '<i class="fa-solid fa-comments"></i> ' + esc(PROJECT.hero.ctaSecondary);

            // Quick Facts
            document.getElementById('factsHeading').textContent = pageLang === 'en' ? `Overview of ${PROJECT.projectName}` : `Tổng quan ${PROJECT.projectName}`;
            document.getElementById('factsSub').textContent = PROJECT.tagline;
            document.getElementById('factsGrid').innerHTML = (PROJECT.quickFacts || []).map(f => `
                <div class="fact-card">
                    <div class="fact-lbl">${esc(f.label)}</div>
                    <div class="fact-val">${esc(f.value)}</div>
                </div>
            `).join('');

            // Location
            document.getElementById('locHeading').textContent = PROJECT.location.heading;
            document.getElementById('locDesc').textContent = PROJECT.location.desc;
            document.getElementById('locAddr').textContent = PROJECT.location.address;
            setDeferredImage(document.getElementById('locMapImg'), PROJECT.location && PROJECT.location.mapImage, 'assets/images/re_mega_condo_location_skyline.jpg');
            document.getElementById('locConnections').innerHTML = (PROJECT.location.connections || []).map(cn => `
                <div class="conn-item">
                    <span class="conn-badge">${esc(cn.time)}</span>
                    <span style="font-size:0.88rem;color:rgba(255,255,255,0.92);">${esc(cn.place)}</span>
                </div>
            `).join('');

            // Layouts & Utilities & Pricing
            renderLayouts();
            renderUtilities();
            document.getElementById('pricingNotice').textContent = PROJECT.pricingNotice || '';
            renderPricing();

            // Interest selects (hero + bottom)
            const visiblePricing = (PROJECT.pricing || []).filter(p => p.visible !== false);
            const optHtml = visiblePricing.map(p => {
                const m = formatUnitMetrics(p);
                const pLbl = pageLang === 'en' && m.usdText ? m.usdText.replace(/^~/, '') : p.priceDisplay;
                return `<option value="${esc(p.name)} — ${esc(p.group)}">${esc(p.name)} (${esc(pLbl)})</option>`;
            }).join('')
                + (pageLang === 'en'
                    ? `<option value="General Advisory & Private Showflat Tour">General Advisory &amp; Private Showflat Tour</option>`
                    : `<option value="Tư vấn tổng quan & đặt lịch xem nhà mẫu">Tư vấn tổng quan &amp; đặt lịch xem nhà mẫu</option>`);
            document.getElementById('heroInterest').innerHTML = optHtml;
            document.getElementById('leadInterest').innerHTML = optHtml;

            // Loan calculator defaults & policy
            const sp = PROJECT.salesPolicy || {};
            const firstPrice = visiblePricing[0] ? Number(visiblePricing[0].priceBillion || 4.8) : 4.8;
            document.getElementById('calcPrice').value = Math.max(1, Math.min(30, firstPrice)).toFixed(1);
            if (sp.defaultLoanPercent) document.getElementById('calcPercent').value = String(sp.defaultLoanPercent);
            if (sp.defaultYears) document.getElementById('calcYears').value = String(sp.defaultYears);
            if (sp.defaultRate) document.getElementById('calcRate').value = String(sp.defaultRate);
            document.getElementById('policyList').innerHTML = (sp.highlights || []).map(h => `<li><i class="fa-solid fa-check-circle"></i><span>${esc(h)}</span></li>`).join('');
            recalcLoan();

            // Legal & Progress (with overall completion bar, site photos, and E-Brochure PDF CTA)
            const legalSumEl = document.getElementById('legalSummaryText');
            const pctVal = Number.isFinite(Number(PROJECT.completionPercent)) ? Math.max(0, Math.min(100, Number(PROJECT.completionPercent))) : null;
            const brochureSafe = seo.brochureUrl && /^https:\/\//i.test(seo.brochureUrl) ? seo.brochureUrl : '';
            legalSumEl.innerHTML = `
                <div>${esc(RE_UI[pageLang].legalPrefix + (PROJECT.legalSummary || ''))}</div>
                ${pctVal !== null ? `<div style="margin-top:12px;max-width:460px;">
                    <div style="display:flex;justify-content:space-between;font-size:0.82rem;font-weight:700;color:var(--re-primary);margin-bottom:4px;">
                        <span>${pageLang === 'en' ? 'Overall Construction Progress' : 'Tiến độ hoàn thiện công trường'}</span>
                        <span>${pctVal}%</span>
                    </div>
                    <div style="height:10px;border-radius:999px;background:#e2e8f0;overflow:hidden;">
                        <div style="height:100%;width:${pctVal}%;background:linear-gradient(90deg,var(--re-primary),var(--re-accent));border-radius:999px;"></div>
                    </div>
                </div>` : ''}
                ${brochureSafe ? `<div style="margin-top:12px;">
                    <a href="${esc(brochureSafe)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm"><i class="fa-solid fa-file-pdf"></i> ${pageLang === 'en' ? 'Download Official E-Brochure (PDF)' : 'Tải hồ sơ E-Brochure / Pháp lý (PDF)'}</a>
                </div>` : ''}
            `;
            document.getElementById('legalTimeline').innerHTML = (PROJECT.legalProgress || []).map(lp => `
                <div class="timeline-card">
                    ${lp.image ? `<img src="${assetUrl(lp.image)}" alt="${esc(lp.stage)}" style="width:100%;height:140px;object-fit:cover;border-radius:10px;margin-bottom:10px;">` : ''}
                    <span class="timeline-time">${esc(lp.time)}</span>
                    <h3 style="font-size:1rem;font-weight:800;color:var(--re-primary);margin-bottom:6px;">${esc(lp.stage)}</h3>
                    <p style="font-size:0.86rem;color:var(--muted);">${esc(lp.detail)}</p>
                </div>
            `).join('');

            // Interactive Project Photo Gallery (curated or auto-assembled from project regions)
            const autoGal = [];
            const seenUrls = new Set();
            const pushGal = (url, caption) => {
                if (!url || seenUrls.has(url)) return;
                seenUrls.add(url);
                autoGal.push({ url, caption: caption || PROJECT.projectName });
            };
            if (Array.isArray(PROJECT.gallery) && PROJECT.gallery.length) {
                PROJECT.gallery.forEach(g => pushGal(g.url, g.caption));
            } else {
                pushGal(PROJECT.hero?.coverImage, PROJECT.hero?.title || PROJECT.projectName);
                pushGal(PROJECT.location?.mapImage, PROJECT.location?.heading);
                (PROJECT.layouts || []).slice(0, 2).forEach(l => pushGal(l.image, l.label + ' — ' + l.title));
                (PROJECT.news || []).slice(0, 2).forEach(n => pushGal(n.image, n.title));
            }
            window.__reGalleryItems = autoGal.slice(0, 8);
            window.__reGalleryIdx = 0;
            const galStrip = document.getElementById('projectGalleryStrip');
            if (galStrip) {
                galStrip.innerHTML = window.__reGalleryItems.map((g, idx) => `
                    <figure data-re-gallery="${idx}" style="margin:0;cursor:zoom-in;border-radius:14px;overflow:hidden;border:1px solid var(--border);background:#fff;position:relative;">
                        <img src="${assetUrl(g.url)}" alt="${esc(g.caption)}" style="width:100%;height:170px;object-fit:cover;display:block;">
                        <figcaption style="padding:8px 10px;font-size:0.78rem;font-weight:700;color:var(--re-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(g.caption)}</figcaption>
                    </figure>
                `).join('');
            }

            // News
            document.getElementById('newsGrid').innerHTML = (PROJECT.news || []).map((n, idx) => `
                <article class="news-card" role="button" tabindex="0" data-re-news="${idx}">
                    <img src="${assetUrl(n.image)}" alt="${esc(n.title)}">
                    <div class="news-body">
                        <span style="font-size:0.74rem;font-weight:700;color:var(--re-accent);">${esc(n.date)}</span>
                        <h3>${esc(n.title)}</h3>
                        <p style="font-size:0.84rem;color:var(--muted);flex:1;">${esc(n.summary)}</p>
                        <span style="font-size:0.8rem;font-weight:700;color:var(--re-primary);">${pageLang === 'en' ? 'Read more →' : 'Đọc chi tiết →'}</span>
                    </div>
                </article>
            `).join('');

            // Footer
            document.getElementById('ftrName').textContent = PROJECT.projectName;
            document.getElementById('ftrDev').textContent = PROJECT.developer;
            document.getElementById('ftrAddr').textContent = PROJECT.location.address;
            document.getElementById('ftrHotline').textContent = c.hotlineDisplay;
            document.getElementById('ftrEmail').textContent = c.email;

            // Safe Ads Tracking bridge (validates configured Pixel IDs without injecting arbitrary HTML/JS)
            const trk = PROJECT.tracking && typeof PROJECT.tracking === 'object' ? PROJECT.tracking : {};
            const activePixels = {
                fbPixelId: /^\d{8,20}$/.test(String(trk.fbPixelId || '')) ? String(trk.fbPixelId) : '',
                gtagId: /^(?:G|AW|GT|DC)-[A-Z0-9]{4,20}$/i.test(String(trk.gtagId || '')) ? String(trk.gtagId).toUpperCase() : '',
                zaloPixelId: /^[a-zA-Z0-9_-]{6,40}$/.test(String(trk.zaloPixelId || '')) ? String(trk.zaloPixelId) : '',
            };
            window.__bestsellTrackingConfig = activePixels;
            window.BestSellTracker = {
                config: activePixels,
                events: [],
                track(eventName, meta = {}) {
                    const entry = { event: String(eventName || 'Event'), slug: PROJECT.slug, at: new Date().toISOString(), meta };
                    this.events.push(entry);
                    if (typeof window.fbq === 'function' && activePixels.fbPixelId) {
                        try { window.fbq('track', eventName === 'PageView' ? 'PageView' : 'Lead', meta); } catch {}
                    }
                    if (typeof window.gtag === 'function' && activePixels.gtagId) {
                        try { window.gtag('event', entry.event, { send_to: activePixels.gtagId, ...meta }); } catch {}
                    }
                }
            };
            window.BestSellTracker.track('PageView', { projectName: PROJECT.projectName });

            renderNavAndVisibility();
        }

        function renderReferralAgentBadge() {
            const box = document.getElementById('referralAgentCard');
            if (!box) return;
            if (!ACTIVE_REFERRAL_AGENT) {
                box.style.display = 'none';
                return;
            }
            const ag = ACTIVE_REFERRAL_AGENT;
            const roleLbl = ag.role === 'sales_agent'
                ? (pageLang === 'en' ? 'Dedicated Property Advisor' : 'Chuyên viên tư vấn trực tiếp')
                : (pageLang === 'en' ? 'Project Sales Director' : 'Quản lý kinh doanh dự án');
            const displayPhone = ag.phone || (PROJECT.contact && (PROJECT.contact.hotlineDisplay || PROJECT.contact.hotline)) || '0819 005 040';
            const cleanDigits = String(displayPhone).replace(/\D/g, '') || '0819005040';
            box.style.display = 'block';
            box.innerHTML = `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                    <div style="display:flex;align-items:center;gap:10px;">
                        <div style="width:40px;height:40px;border-radius:50%;background:var(--re-accent);color:#111827;font-weight:800;display:flex;align-items:center;justify-content:center;font-size:1rem;flex-shrink:0;">
                            ${esc((ag.name || 'S').charAt(0).toUpperCase())}
                        </div>
                        <div>
                            <div style="font-size:0.72rem;text-transform:uppercase;letter-spacing:0.06em;opacity:0.9;font-weight:700;">${esc(roleLbl)}</div>
                            <strong style="font-size:0.96rem;display:block;font-family:'Segoe UI',system-ui,sans-serif;">${esc(ag.name)}</strong>
                        </div>
                    </div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                        <a href="tel:${esc(cleanDigits)}" class="btn btn-accent btn-sm" style="padding:7px 12px;font-size:0.78rem;"><i class="fa-solid fa-phone"></i> ${esc(displayPhone)}</a>
                        <a href="https://zalo.me/${esc(cleanDigits)}" target="_blank" rel="noopener" class="btn btn-outline-light btn-sm" style="padding:7px 12px;font-size:0.78rem;"><i class="fa-solid fa-comments"></i> Zalo</a>
                    </div>
                </div>
            `;
        }

        async function loadPublishedProject() {
            if (!serverProjectPath) {
                initPage();
                return;
            }
            try {
                const fetchUrl = requestedRef
                    ? serverProjectPath + (serverProjectPath.includes('?') ? '&' : '?') + 'ref=' + encodeURIComponent(requestedRef)
                    : serverProjectPath;
                const response = await fetch(fetchUrl);
                if (!response.ok) throw new Error('Dự án chưa được xuất bản hoặc không tìm thấy.');
                const data = await response.json();
                PROJECT = data.project;
                ACTIVE_REFERRAL_AGENT = data.referralAgent || null;
                if (ACTIVE_REFERRAL_AGENT && ACTIVE_REFERRAL_AGENT.phone && PROJECT.contact) {
                    const pDigits = String(ACTIVE_REFERRAL_AGENT.phone).replace(/\D/g, '');
                    if (pDigits.length >= 8) {
                        PROJECT.contact.hotline = pDigits;
                        PROJECT.contact.hotlineDisplay = ACTIVE_REFERRAL_AGENT.phone;
                        PROJECT.contact.zalo = pDigits;
                    }
                }
                initPage();
                renderReferralAgentBadge();
            } catch (error) {
                const notice = document.createElement('p');
                notice.setAttribute('role', 'alert');
                notice.textContent = error.message;
                document.body.replaceChildren(notice);
            }
        }
        
        // CSP script-src 'self' safe delegated event listeners (zero inline handlers)
        document.getElementById('heroLeadForm')?.addEventListener('submit', (e) => submitLeadForm(e, 'hero'));
        document.getElementById('bottomLeadForm')?.addEventListener('submit', (e) => submitLeadForm(e, 'bottom'));
        document.getElementById('calcPrice')?.addEventListener('input', recalcLoan);
        document.getElementById('calcPercent')?.addEventListener('change', recalcLoan);
        document.getElementById('calcYears')?.addEventListener('change', recalcLoan);
        document.getElementById('calcRate')?.addEventListener('input', recalcLoan);
        document.getElementById('calcMethod')?.addEventListener('change', recalcLoan);

        document.addEventListener('click', (e) => {
            const compareModal = document.getElementById('compareModal');
            if (compareModal && e.target === compareModal) { closeCompareModal(); return; }
            const galleryLb = document.getElementById('galleryLightbox');
            if (galleryLb && e.target === galleryLb) { closeGalleryLightbox(); return; }
            const newsModal = document.getElementById('newsModal');
            if (newsModal && e.target === newsModal) { closeNewsModal(); return; }

            const el = e.target.closest('[data-re-lang],[data-re-act],[data-re-layout],[data-re-focus-lead],[data-re-util],[data-re-price-filter],[data-re-compare],[data-re-calc],[data-re-copy-lead],[data-re-gallery],[data-re-news]');
            if (!el) return;

            if (el.hasAttribute('data-re-lang')) {
                setPageLang(el.getAttribute('data-re-lang'));
                return;
            }
            if (el.hasAttribute('data-re-act')) {
                const act = el.getAttribute('data-re-act');
                if (act === 'request-loan-schedule') requestLoanSchedule();
                else if (act === 'open-compare') openCompareModal();
                else if (act === 'clear-compare') clearCompare();
                else if (act === 'close-compare') closeCompareModal();
                else if (act === 'clear-close-compare') { clearCompare(); closeCompareModal(); }
                else if (act === 'quote-compare') requestComparedQuote();
                else if (act === 'gallery-prev') stepGalleryLightbox(-1);
                else if (act === 'gallery-next') stepGalleryLightbox(1);
                else if (act === 'close-gallery') closeGalleryLightbox();
                else if (act === 'close-news') closeNewsModal();
                return;
            }
            if (el.hasAttribute('data-re-layout')) {
                activeLayoutIdx = Number(el.getAttribute('data-re-layout')) || 0;
                renderLayouts();
                return;
            }
            if (el.hasAttribute('data-re-focus-lead')) {
                focusLeadWith(el.getAttribute('data-re-focus-lead') || '');
                return;
            }
            if (el.hasAttribute('data-re-util')) {
                activeUtilIdx = Number(el.getAttribute('data-re-util')) || 0;
                renderUtilities();
                return;
            }
            if (el.hasAttribute('data-re-price-filter')) {
                activePriceFilter = el.getAttribute('data-re-price-filter') || 'all';
                renderPricing();
                return;
            }
            if (el.hasAttribute('data-re-compare')) {
                toggleCompare(el.getAttribute('data-re-compare') || '');
                return;
            }
            if (el.hasAttribute('data-re-calc')) {
                jumpToCalc(Number(el.getAttribute('data-re-calc')));
                return;
            }
            if (el.hasAttribute('data-re-copy-lead')) {
                copyReLeadSummary(el.getAttribute('data-re-copy-lead') === 'btn' ? el : undefined);
                return;
            }
            if (el.hasAttribute('data-re-gallery')) {
                openGalleryLightbox(Number(el.getAttribute('data-re-gallery')) || 0);
                return;
            }
            if (el.hasAttribute('data-re-news')) {
                openNewsModal(Number(el.getAttribute('data-re-news')) || 0);
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const newsEl = e.target.closest?.('[data-re-news]');
            if (newsEl) {
                e.preventDefault();
                openNewsModal(Number(newsEl.getAttribute('data-re-news')) || 0);
            }
        });

        loadPublishedProject();
    
})();
