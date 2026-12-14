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
            footer_tagline: 'Nền tảng SaaS All-in-One cho phép doanh nghiệp khởi tạo, vận hành và mở rộng website bán hàng đa kênh bằng AI.',
            footer_col_product: 'Nền tảng SaaS',
            footer_col_demos: 'Demo theo ngành',
            footer_demo_solaris: 'Bất động sản đa dự án',
            footer_col_admin: 'Hệ thống quản trị',
            footer_col_resources: 'Tài nguyên & Hỗ trợ',
            footer_note: 'Bản thiết kế giao diện đa trang BestSell V2+ (Theme A – Precision Zinc). Chỉ phục vụ xem trước và thẩm định kiến trúc; chưa kết nối thanh toán thật hoặc dữ liệu production.',

            // Home Hero
            hero_eyebrow: 'Nền tảng website và bán hàng tích hợp AI',
            entry_task_heading: 'Bạn muốn làm gì?',
            entry_landing_title: 'Tạo trang bán hàng',
            entry_landing_body: 'Tạo landing page để giới thiệu một sản phẩm hoặc chạy chương trình ưu đãi.',
            entry_landing_action: 'Mở trình tạo landing page',
            entry_builder_title: 'Tạo hoặc sửa website',
            entry_builder_body: 'Tạo bản nháp từ mô tả, chỉnh từng trang và xem trước website.',
            entry_builder_action: 'Mở trình tạo website',
            entry_shop_title: 'Quản lý cửa hàng',
            entry_shop_body: 'Đăng sản phẩm, cập nhật giá và tồn kho, xử lý đơn hàng.',
            entry_shop_action: 'Vào quản lý cửa hàng',
            entry_content_title: 'Thử tiện ích AI',
            entry_content_body: 'Thử viết mô tả sản phẩm, dịch nội dung và xem trước kết quả tìm kiếm với dữ liệu mẫu.',
            entry_content_action: 'Mở công cụ dùng thử',
            hero_title: 'Tạo website bán hàng. Quản lý cửa hàng ở một nơi.',
            hero_desc: 'Chọn mẫu theo ngành hoặc dùng AI để tạo bản nháp. Khi cửa hàng sẵn sàng, bạn có thể đăng sản phẩm, theo dõi tồn kho và xử lý đơn hàng.',
            hero_cta_primary: 'Chọn mẫu website',
            hero_cta_secondary: 'Tạo website bằng AI',
            hero_prompt_label: 'Mô tả website bạn muốn tạo',
            hero_prompt_btn: 'Tạo từ mô tả',
            home_check_demos: '8 bộ demo ngành nghề (4 mẫu BĐS)',
            home_check_lang: 'Hỗ trợ tiếng Việt & tiếng Anh',
            home_check_pay: 'Tiền bán hàng về thẳng tài khoản shop',
            home_studio_preview: 'Minh họa website bán cà phê',
            home_lower_services: 'Từ thiết kế website đến quản lý đơn hàng',
            home_lower_services_intro: 'Các công cụ bạn cần để đưa sản phẩm lên website, tiếp cận khách hàng và vận hành cửa hàng.',
            home_lower_design: 'Tạo website theo ngành',
            home_lower_design_body: 'Mô tả doanh nghiệp để AI đề xuất bố cục. Sau đó, tùy chỉnh từng trang theo nhận diện của bạn.',
            home_lower_design_cta: 'Mở AI Builder',
            home_lower_content: 'Viết nội dung bán hàng',
            home_lower_content_body: 'Soạn mô tả sản phẩm, tối ưu nội dung cho tìm kiếm và chuẩn bị bản tiếng Anh cho khách hàng quốc tế.',
            home_lower_content_cta: 'Khám phá AI Studio',
            home_lower_operations: 'Quản lý bán hàng tập trung',
            home_lower_operations_body: 'Quản lý sản phẩm, theo dõi tồn kho và xử lý đơn hàng từ một không gian làm việc.',
            home_lower_operations_cta: 'Xem công cụ bán hàng',
            home_lower_demos: 'Tìm mẫu website phù hợp với ngành của bạn',
            home_lower_demos_intro: 'Lọc theo lĩnh vực để xem các website mẫu hoặc mở AI Builder với mô tả có sẵn.',
            home_lower_case_intro: 'Câu chuyện khách hàng',
            home_lower_case: 'SDVICO đưa danh mục thiết bị hàng hải lên web',
            home_lower_case_body: 'Website giúp khách hàng tìm hiểu năm dòng thiết bị hàng hải và vệ tinh, rồi gửi yêu cầu báo giá trực tiếp.',
            home_lower_case_cta: 'Xem câu chuyện khách hàng',
            home_lower_next: 'Bắt đầu với website của bạn',
            home_lower_start: 'Tạo website bằng AI',
            home_features_desc: 'Thiết kế website, soạn nội dung bán hàng, tối ưu tìm kiếm và hỗ trợ khách hàng ngay trong BestSell.',
            home_features_title: 'AI cho từng bước vận hành',
            home_prompt_example: 'Ví dụ: Website bán cà phê rang xay',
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
            footer_tagline: 'All-in-One multi-tenant SaaS platform enabling businesses to create, operate, and scale AI-powered websites and storefronts.',
            footer_col_product: 'SaaS Platform',
            footer_col_demos: 'Industry demos',
            footer_demo_solaris: 'Multi-project real estate',
            footer_col_admin: 'Admin Portals',
            footer_col_resources: 'Docs & Support',
            footer_note: 'BestSell V2+ Multi-page SaaS UI Design (Theme A – Precision Zinc). Preview & architecture review build only; no live payments or production DB writes.',

            // Home Hero
            hero_eyebrow: 'An AI-powered website and commerce platform',
            entry_task_heading: 'What would you like to do?',
            entry_landing_title: 'Build a landing page',
            entry_landing_body: 'Create a landing page for a product launch or promotion.',
            entry_landing_action: 'Open landing page builder',
            entry_builder_title: 'Build or edit a website',
            entry_builder_body: 'Generate a draft from a description, edit each page, and preview your site.',
            entry_builder_action: 'Open website builder',
            entry_shop_title: 'Manage your store',
            entry_shop_body: 'List products, update prices and inventory, and process orders.',
            entry_shop_action: 'Open store management',
            entry_content_title: 'Try AI tools',
            entry_content_body: 'Try writing product descriptions, translating content, and previewing search results with sample data.',
            entry_content_action: 'Open demo tools',
            hero_title: 'Build your online store. Run it in one place.',
            hero_desc: 'Choose an industry template or draft a site with AI. When your store is ready, list products, track inventory, and process orders.',
            hero_cta_primary: 'Choose a website template',
            hero_cta_secondary: 'Build a website with AI',
            hero_prompt_label: 'Describe the website you want to build',
            hero_prompt_btn: 'Build from your description',
            home_check_demos: '8 industry demos (4 real estate templates)',
            home_check_lang: 'Vietnamese and English support',
            home_check_pay: 'Sales proceeds go directly to your store account',
            home_studio_preview: 'Illustration of an online coffee store',
            home_lower_services: 'From website design to order management',
            home_lower_services_intro: 'Tools to put your products online, reach customers, and run your store.',
            home_lower_design: 'Build a website for your industry',
            home_lower_design_body: 'Describe your business to get a suggested layout, then customize each page to match your brand.',
            home_lower_design_cta: 'Open AI Builder',
            home_lower_content: 'Write sales content',
            home_lower_content_body: 'Write product descriptions, refine content for search, and prepare English copy for international customers.',
            home_lower_content_cta: 'Explore AI Studio',
            home_lower_operations: 'Manage sales in one place',
            home_lower_operations_body: 'Manage products, monitor inventory, and handle orders from one workspace.',
            home_lower_operations_cta: 'Explore sales tools',
            home_lower_demos: 'Find a website template for your industry',
            home_lower_demos_intro: 'Filter by industry to see sample sites or open AI Builder with a ready-to-use prompt.',
            home_lower_case_intro: 'Customer story',
            home_lower_case: 'SDVICO brings its marine equipment catalog online',
            home_lower_case_body: 'Customers can browse five marine and satellite equipment lines and request a quote online.',
            home_lower_case_cta: 'Explore customer stories',
            home_lower_next: 'Start building your website',
            home_lower_start: 'Create a website with AI',
            home_features_desc: 'Design your website, write sales content, improve search visibility, and support customers in BestSell.',
            home_features_title: 'AI for every stage of your business',
            home_prompt_example: 'Example: An online store for specialty coffee',
            home_demo_unavailable: 'Overview only · No demo available'
        }
    },

    getLang() {
        return localStorage.getItem('bestsell_ui_lang') || 'vi';
    },

    setLang(lang) {
        if (!this.dict[lang]) return;
        localStorage.setItem('bestsell_ui_lang', lang);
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
        document.querySelectorAll('.lang-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.lang === lang);
        });
    }
};
