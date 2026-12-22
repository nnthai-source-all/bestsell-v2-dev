/* ==========================================================================
   BESTSELL ALL-IN-ONE - MULTI-LANGUAGE I18N ARCHITECTURE (VI / EN + EXTENSIBLE)
   ========================================================================== */

window.BestSellI18n = {
    supportedLocales: [
        { code: 'vi', label: 'Tiếng Việt', status: 'active' },
        { code: 'en', label: 'English', status: 'active' },
        { code: 'ja', label: '日本語 (Blueprint)', status: 'planned' },
        { code: 'ko', label: '한국어 (Blueprint)', status: 'planned' },
        { code: 'zh', label: '中文 (Blueprint)', status: 'planned' }
    ],

    dict: {
        vi: {
            // Navigation
            nav_home: 'Trang chủ',
            nav_platform: 'Nền tảng & AI',
            nav_builder: 'AI Builder',
            nav_templates: 'Kho mẫu & Demo',
            nav_showcase: 'Khách hàng',
            nav_pricing: 'Bảng giá',
            nav_support: 'Hỗ trợ',
            nav_login: 'Đăng nhập',
            nav_start_ai: 'Thử AI Builder',
            nav_theme_customize: 'Tùy chỉnh giao diện',
            nav_tenant_admin: 'Tenant Admin',
            nav_platform_admin: 'Platform Admin',

            // Workspace Nav
            ws_group_overview: 'Không gian cửa hàng',
            ws_tenant_dashboard: 'Tổng quan Tenant',
            ws_builder: 'Chỉnh giao diện website',
            ws_commerce: 'Sản phẩm & Kho hàng',
            ws_billing: 'AI Credits & Thuê bao',
            ws_account: 'Tài khoản & Bảo mật',
            ws_group_platform: 'Quản trị nền tảng',
            ws_platform_dashboard: 'Platform Admin',
            ws_group_public: 'Cổng SaaS & Demo',
            ws_back_public: 'Về trang chủ BestSell',

            // Status Badges
            status_live: 'Đã hoạt động (V1)',
            status_proto: 'Nguyên mẫu (V2)',
            status_interactive_proto: 'Nguyên mẫu tương tác',
            status_plan: 'Chưa triển khai',

            // Credit Wallet Pills
            wallet_plan_label: 'Credits gói',
            wallet_topup_label: 'Credits mua thêm',

            // Footer
            footer_tagline: 'bestsell.vn: làm website bán hàng cho tiệm nhỏ và doanh nghiệp.',
            footer_col_product: 'Sản phẩm',
            footer_col_demos: 'Demo theo ngành',
            footer_demo_solaris: 'Bất động sản đa dự án',
            footer_col_admin: 'Hệ thống quản trị',
            footer_col_resources: 'Tài nguyên & Hỗ trợ',
            footer_signup: 'Đăng ký',

            // Home Hero & Sections
            nav_look_switch: 'Đổi giao diện',
            look_so_cai: 'Sổ cái',
            look_bang_hieu: 'Bảng hiệu',
            look_xuong: 'Xưởng',
            home_example_tag: 'Ví dụ',
            home_look_a_order: 'Đơn #0142 · 2 túi cà phê · 318.000 ₫',
            home_look_b_tag1: 'Bán lẻ',
            home_look_b_tag2: 'Đồ uống',
            home_look_b_tag3: 'Thời trang',
            home_look_b_tag4: 'Nội thất',
            home_look_b_tag5: 'Dịch vụ',
            home_look_c_orders: 'đơn hôm nay',
            home_look_c_rev: 'doanh thu',
            home_look_c_prods: 'sản phẩm',
            hero_eyebrow: 'bestsell.vn · website bán hàng',
            hero_title: 'Tạo website bán hàng 0 đồng.',
            hero_desc: 'Dùng 3 tháng với đường dẫn mặc định. Mỗi cửa hàng đủ điều kiện kích hoạt một lần. Để dùng tiếp, xem các gói trả phí.',
            hero_cta_primary: 'Tạo website 0 đồng',
            hero_cta_admin: 'Vào trang quản trị',
            hero_cta_check: 'Xem điều kiện',
            hero_cta_secondary: 'Xem cửa hàng mẫu',
            home_studio_preview: 'Ảnh minh họa từ website mẫu',
            home_steps_title: 'Ba bước mở cửa hàng',
            home_step1_title: 'Đăng ký và kích hoạt gói 0 đồng',
            home_step1_body: 'Tạo tài khoản chủ shop, rồi kích hoạt gói khởi nghiệp ở trang thanh toán.',
            home_step2_title: 'Dựng trang và đăng sản phẩm',
            home_step2_body: 'Chọn ngành để có sẵn bố cục. Nhập tên, giá, ảnh và mô tả cho từng sản phẩm.',
            home_step3_title: 'Nhận đơn',
            home_step3_body: 'Khách đặt hàng trên trang. Khách có thể chuyển khoản vào tài khoản cửa hàng khi bạn thiết lập tài khoản ngân hàng và bật VietQR. Đơn và tồn kho xem ở cùng một chỗ.',
            home_sdvico_label: 'Website mẫu',
            home_sdvico_title: 'Xem thông số của năm mẫu thiết bị hàng hải SDVICO.',
            home_sdvico_cta: 'Mở website mẫu',
            home_samples_title: 'Xem thử vài website mẫu',
            home_samples_desc: 'Mở ra và bấm thử như khách.',
            home_samples_all: 'Xem tất cả mẫu',
            home_pricing_title: 'Bảng giá theo năm',
            home_pricing_cta: 'Xem bảng giá',
            home_pricing_subdomain: 'Từ gói Starter, có thể chọn địa chỉ dạng tenshop.bestsell.vn cho dự án bất động sản nếu tên còn trống và được phép dùng.',
            home_bottom_title: 'Bắt đầu tạo website',
            home_demo_open: 'Mở website mẫu',
            home_demo_unavailable: 'Chỉ xem giới thiệu · Chưa có demo'
        },

        en: {
            // Navigation
            nav_home: 'Home',
            nav_platform: 'Platform & AI',
            nav_builder: 'AI Builder',
            nav_templates: 'Templates & Demos',
            nav_showcase: 'Clients',
            nav_pricing: 'Pricing',
            nav_support: 'Support',
            nav_login: 'Sign in',
            nav_start_ai: 'Try AI Builder',
            nav_theme_customize: 'Customize Theme',
            nav_tenant_admin: 'Tenant Admin',
            nav_platform_admin: 'Platform Admin',

            // Workspace Nav
            ws_group_overview: 'Tenant workspace',
            ws_tenant_dashboard: 'Tenant Dashboard',
            ws_builder: 'AI Website Builder',
            ws_commerce: 'Products, Inventory & Orders',
            ws_billing: 'AI Credits & Billing',
            ws_account: 'Account & Security',
            ws_group_platform: 'Platform governance',
            ws_platform_dashboard: 'Platform Admin',
            ws_group_public: 'SaaS Portal & Demos',
            ws_back_public: 'Back to BestSell Home',

            // Status Badges
            status_live: 'Live (V1)',
            status_proto: 'Prototype (V2)',
            status_interactive_proto: 'Interactive prototype',
            status_plan: 'Planned / Not Built',

            // Credit Wallet Pills
            wallet_plan_label: 'Plan credits',
            wallet_topup_label: 'Top-up credits',

            // Footer
            footer_tagline: 'bestsell.vn: online storefront websites for small shops and businesses.',
            footer_col_product: 'Product',
            footer_col_demos: 'Industry demos',
            footer_demo_solaris: 'Multi-project real estate',
            footer_col_admin: 'Admin Portals',
            footer_col_resources: 'Docs & Support',
            footer_signup: 'Sign up',

            // Home Hero & Sections
            nav_look_switch: 'Switch look',
            look_so_cai: 'Ledger',
            look_bang_hieu: 'Signboard',
            look_xuong: 'Workshop',
            home_example_tag: 'Example',
            home_look_a_order: 'Order #0142 · 2 coffee bags · 318.000 ₫',
            home_look_b_tag1: 'Retail',
            home_look_b_tag2: 'Drinks',
            home_look_b_tag3: 'Fashion',
            home_look_b_tag4: 'Furniture',
            home_look_b_tag5: 'Services',
            home_look_c_orders: 'orders today',
            home_look_c_rev: 'revenue',
            home_look_c_prods: 'products',
            hero_eyebrow: 'bestsell.vn · online storefronts',
            hero_title: 'Create an online store for 0 VND.',
            hero_desc: 'Use for 3 months with a default URL. Each eligible store can activate once. To continue, view paid plans.',
            hero_cta_primary: 'Create a 0 VND website',
            hero_cta_admin: 'Open dashboard',
            hero_cta_check: 'View eligibility',
            hero_cta_secondary: 'View sample store',
            home_studio_preview: 'Illustration from a sample store',
            home_steps_title: 'Three steps to open your store',
            home_step1_title: 'Sign up and activate the 0 VND plan',
            home_step1_body: 'Create a store owner account, then activate the starter trial on the billing page.',
            home_step2_title: 'Build pages and list products',
            home_step2_body: 'Pick an industry for a ready layout. Add names, prices, photos, and descriptions for each product.',
            home_step3_title: 'Receive orders',
            home_step3_body: 'Customers place orders on your site. They can transfer to your store account once you set up your bank account and enable VietQR. Orders and inventory stay in one place.',
            home_sdvico_label: 'Sample website',
            home_sdvico_title: 'Browse specifications for five SDVICO marine equipment models.',
            home_sdvico_cta: 'Open sample website',
            home_samples_title: 'Try a few sample websites',
            home_samples_desc: 'Open them and click through like a customer.',
            home_samples_all: 'View all templates',
            home_pricing_title: 'Annual pricing',
            home_pricing_cta: 'View pricing',
            home_pricing_subdomain: 'Starting from Starter, you can choose a tenshop.bestsell.vn address for real estate projects when the name is available and eligible.',
            home_bottom_title: 'Start building your website',
            home_demo_open: 'Open sample website',
            home_demo_unavailable: 'Overview only · No demo available'
        }
    },

    _memLang: null,

    getLang() {
        if (this._memLang && this.dict[this._memLang]) return this._memLang;
        try {
            const saved = localStorage.getItem('bestsell_ui_lang');
            if (saved && this.dict[saved]) return saved;
        } catch {}
        return 'vi';
    },

    setLang(lang) {
        if (!this.dict[lang]) return;
        this._memLang = lang;
        try {
            localStorage.setItem('bestsell_ui_lang', lang);
        } catch {}
        document.documentElement.lang = lang;
        this.applyTranslations();
        window.dispatchEvent(new CustomEvent('bestsell:langchange', { detail: { lang } }));
    },

    t(key, fallback) {
        const lang = this.getLang();
        return (this.dict[lang] && this.dict[lang][key]) || (this.dict.vi && this.dict.vi[key]) || fallback || key;
    },

    applyTranslations() {
        const lang = this.getLang();
        document.querySelectorAll('[data-i18n]').forEach(el => {
            const key = el.getAttribute('data-i18n');
            const val = this.t(key, '');
            if (val) el.textContent = val;
        });
        document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
            const key = el.getAttribute('data-i18n-placeholder');
            const val = this.t(key, '');
            if (val) el.placeholder = val;
        });
        document.querySelectorAll('[data-i18n-aria-label]').forEach(el => {
            const key = el.getAttribute('data-i18n-aria-label');
            const val = this.t(key, '');
            if (val) el.setAttribute('aria-label', val);
        });
        document.querySelectorAll('.lang-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.lang === lang);
        });
    }
};
