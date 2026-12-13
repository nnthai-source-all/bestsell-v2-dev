(function () {
    'use strict';

    window.renderPublicShell('templates');

    let activeCat = 'all';

    const FLAGSHIP_DEMOS = [
        {
            id: 'demo-moda-chic', cat: 'ecommerce', style: 'cro',
            industry: 'Thời trang & phụ kiện', name: 'Moda Chic',
            palette: ['#f9f7f2', '#211e19', '#874735'],
            img: 'demos/fashion/linen-ivory.webp',
            href: 'demos/fashion/index.html',
            pages: ['Bộ sưu tập', 'Xem nhanh', 'Giỏ hàng'],
            features: 'Mặt tiền tối giản, ảnh đổi theo màu, chọn size và thử thêm vào giỏ trên điện thoại.'
        },
        {
            id: 'demo-hongto',
            cat: 'ecommerce',
            style: 'luxury',
            tplId: 'ecom-hongto',
            industry: '1. Mỹ phẩm & Quà Tết',
            name: 'Shop Hồng Tỏ Thân Thiện',
            palette: ['#991b1b', '#d97706', '#fffbeb'],
            img: '/saas-ui/assets/images/shophongto/bo-suu-tap-qua-tet-2026.png',
            href: 'shop.html?shop=shophongto',
            pages: ['Trang chủ', 'Nước hoa Pháp', 'Quà Tết yến sào', 'Giỏ hàng', 'VietQR'],
            features: 'Nước hoa Lancôme, Elizabeth Arden, Hộp quà Tết yến sào hoàng gia, giỏ hàng trượt và thanh toán VietQR.'
        },
        {
            id: 'demo-services', cat: 'services', style: 'luxury', tplId: 'srv-aurelia',
            industry: 'Dịch vụ &amp; đặt lịch', name: 'Aurelia Beauty &amp; Spa',
            palette: ['#f7efe7', '#6c4151', '#e2bba8'], img: 'assets/images/tpl_02_aurelia_spa.jpg',
            href: 'demos/services/index.html',
            pages: ['Dịch vụ', 'Chọn lịch hẹn'],
            features: 'Xem liệu trình, chọn ngày và giờ rồi kiểm tra thông tin đặt lịch mô phỏng.'
        },
        {
            id: 'demo-ecom',
            cat: 'ecommerce',
            style: 'organic',
            tplId: 'ecom-mocvi',
            industry: '1. Thương mại điện tử',
            name: 'Mộc Vị Farm &amp; Pantry',
            palette: ['#14532d', '#f59e0b', '#fafaf7'],
            img: 'assets/images/tpl_01_green_harvest.jpg',
            href: 'demos/ecommerce/index.html',
            pages: ['Trang chủ', 'Cửa hàng', 'Chi tiết SP', 'Câu chuyện', 'Liên hệ'],
            features: 'Chọn biến thể SKU (250ml/500ml/1L), giỏ hàng trượt, đặt hàng trực tiếp về tài khoản cửa hàng.'
        },
        {
            id: 'demo-sdvico',
            cat: 'corporate',
            style: 'corporate',
            industry: 'Thiết bị / B2B Hàng hải',
            name: 'SDVICO – Thiết bị hàng hải &amp; vệ tinh (Thảo–Rita)',
            palette: ['#0b1d33', '#c5963e', '#f8f6f0'],
            img: 'assets/images/demo2_vietan_logistics_port_hero.jpg',
            href: 'demos/sdvico/index.html',
            pages: ['5 nhóm thiết bị', 'Tìm theo model', 'Chi tiết kỹ thuật', '3 bài viết', 'Yêu cầu báo giá'],
            features: 'Danh mục 5 thiết bị hàng hải & vệ tinh (Starlink Mini, VIFISH.24, Thuraya, SEA250, SF300B), tìm/lọc model, bài viết vận hành và form RFQ B2B mô phỏng.'
        },
        {
            id: 'demo-corp',
            cat: 'corporate',
            style: 'corporate',
            industry: '2. Website doanh nghiệp',
            name: 'Việt An Logistics &amp; Supply Chain',
            palette: ['#0f172a', '#d97706', '#f8fafc'],
            img: 'assets/images/tpl_06_vanguard_law.jpg',
            href: 'demos/corporate/index.html',
            pages: ['Trang chủ', 'Về công ty', 'Giải pháp', 'Năng lực', 'Tin tức', 'Báo giá RFP'],
            features: 'Trình bày năng lực doanh nghiệp B2B, chuyển tab giải pháp theo chuỗi cung ứng và form gửi RFP.'
        },
        {
            id: 'demo-lp',
            cat: 'landing',
            style: 'cro',
            industry: '3. Landing page bán hàng',
            name: 'AuraSleep Ergonomic Pillow',
            palette: ['#111827', '#059669', '#ffffff'],
            img: 'assets/images/tpl_02_aurelia_spa.jpg',
            href: 'demos/landing-sales/index.html',
            pages: ['Hero Offer', 'So sánh chất liệu', 'Chọn Combo', 'FAQ', 'Đặt hàng nhanh'],
            features: 'Tối ưu CRO: đồng hồ đếm ngược, chọn combo tự động tính giá, thanh CTA cố định trên mobile.'
        },
        {
            id: 'demo-re',
            cat: 'realestate',
            style: 'luxury',
            tplId: 're-horizon',
            industry: '4. Website bất động sản',
            name: 'The Horizon Riverside Residences',
            palette: ['#1c1917', '#a16207', '#faf8f5'],
            img: 'assets/images/tpl_07_urban_move.jpg',
            href: 'demos/real-estate/index.html',
            pages: ['Tổng quan', 'Tìm kiếm BĐS', 'Mặt bằng căn hộ', 'Tính khoản vay', 'Đặt lịch xem'],
            features: 'Bộ lọc căn hộ theo loại hình/giá/diện tích, đổi mặt bằng 2PN/3PN/Penthouse, công cụ tính lãi vay.'
        },
        {
            id: 'demo-it',
            cat: 'tech',
            style: 'tech',
            industry: '5. Công nghệ thông tin',
            name: 'NovaCloud DevOps &amp; Data Platform',
            palette: ['#0b1120', '#0284c7', '#f1f5f9'],
            img: 'assets/images/tpl_03_techflow_saas.jpg',
            href: 'demos/it-tech/index.html',
            pages: ['Nền tảng', 'Modules', 'Tài liệu API', 'Bảng giá &amp; SLA', 'Changelog', 'Đặt Demo'],
            features: 'Trình xem code API (cURL / TypeScript / Python), bảng cam kết SLA, đặt lịch tư vấn kỹ thuật.'
        },
        {
            id: 'demo-re-master',
            cat: 'realestate',
            style: 'luxury',
            industry: '6. Mẫu shop BĐS đa dự án (100+ dự án)',
            name: 'BestSell Real Estate Master Studio',
            palette: ['#0f2440', '#c5963e', '#0b3a35'],
            img: 'assets/images/tpl_re_6_hero.jpg',
            href: 'demos/re-master/index.html?project=the-solaris-tower',
            actionHref: 're-master-admin.html?action=new',
            actionLabel: 'Mở Studio BĐS',
            pages: ['Chung cư', 'Khu đô thị', 'Đất nền', 'Nghỉ dưỡng', '10 khối bật/tắt', 'Tính vay & CRM'],
            features: '1 mẫu Shop BĐS chuẩn cho 100+ dự án: 4 loại hình dựng sẵn, 6 bảng màu, bật/tắt 10 khối, bảng giá lọc nhanh, máy tính vay & hộp Lead CRM.'
        },
        {
            id: 'demo-re-waterpoint',
            cat: 'realestate',
            style: 'luxury',
            tplId: 're-waterpoint',
            industry: 'BĐS · Đại đô thị ven sông',
            name: 'Waterpoint 355 ha (Bến Lức)',
            palette: ['#0b3a35', '#c5963e', '#f9f7f2'],
            img: 'demos/waterpoint/images/hero.jpg',
            href: 'demos/waterpoint/index.html',
            actionHref: 're-master-admin.html?action=new',
            actionLabel: 'Dùng mẫu trong Studio BĐS',
            pages: ['The Pearl / Solaria', 'Mặt bằng', 'So sánh căn', 'Tiến độ thanh toán', 'Tính vay'],
            features: 'Mẫu đại đô thị ven sông chuẩn BestSell + 18 ảnh thực tế: 6 phân khu, lịch thanh toán từng đợt, CĐT & đối tác Nhật, so sánh căn và tính vay.'
        },
        {
            id: 'demo-re-izumi',
            cat: 'realestate',
            style: 'luxury',
            tplId: 're-izumi-city',
            industry: 'BĐS · Đô thị khu Đông',
            name: 'Izumi City 170 ha (Đồng Nai)',
            palette: ['#0f2440', '#c5963e', '#eef3f9'],
            img: 'demos/izumi-city/images/hero.jpg',
            href: 'demos/izumi-city/index.html',
            actionHref: 're-master-admin.html?action=new',
            actionLabel: 'Dùng mẫu trong Studio BĐS',
            pages: ['Izumi Canaria', 'Phân khu 1A', 'EHomeS', 'Tiến độ thanh toán', 'Tính vay'],
            features: 'Mẫu đô thị tích hợp khu Đông kết nối sân bay Long Thành với ảnh bàn giao thực tế 1A, phân khu Canaria, EHomeS và bảng giá so sánh trực quan.'
        },
        {
            id: 'demo-re-elyse',
            cat: 'realestate',
            style: 'luxury',
            tplId: 're-elyse-island',
            industry: 'BĐS · Đảo sinh thái cao cấp',
            name: 'Elyse Island 45 ha (Đảo Đại Phước)',
            palette: ['#0c3b4e', '#c89b4b', '#edf6f9'],
            img: 'demos/elyse-island/images/hero.jpg',
            href: 'demos/elyse-island/index.html',
            actionHref: 're-master-admin.html?action=new',
            actionLabel: 'Dùng mẫu trong Studio BĐS',
            pages: ['Dinh thự ven sông', 'Zone C', 'Elyse Clubhouse', 'Bến du thuyền', 'Tính vay'],
            features: 'Mẫu biệt thự & dinh thự đảo dòng Legacy Collection với ảnh thực tế mặt bằng Zone C, Clubhouse, bến du thuyền và lịch thanh toán giãn tiến độ.'
        },
        {
            id: 'demo-re-mizuki',
            cat: 'realestate',
            style: 'luxury',
            tplId: 're-mizuki-park',
            industry: 'BĐS · Đô thị chuẩn Nhật Nam Sài Gòn',
            name: 'Mizuki Park 26 ha (Bình Chánh)',
            palette: ['#24382c', '#c27d48', '#eff5f1'],
            img: 'demos/mizuki-park/images/hero.jpg',
            href: 'demos/mizuki-park/index.html',
            actionHref: 're-master-admin.html?action=new',
            actionLabel: 'Dùng mẫu trong Studio BĐS',
            pages: ['Trellia Vista', 'Trellia Cove', 'Flora & Valora', 'Nhà mẫu', 'Tính vay'],
            features: 'Mẫu khu đô thị kênh đào chuẩn Nhật Nam Sài Gòn nổi bật với Trellia Vista & Trellia Cove, lịch xem nhà mẫu, so sánh căn hộ và công cụ tính vay.'
        }
    ];

    const EXTRA_CATALOG = [
        { cat: 'services', style: 'luxury', code: 'TPL-02', name: 'Aurelia Beauty &amp; Spa', img: 'assets/images/tpl_02_aurelia_spa.jpg', desc: 'Thẩm mỹ viện cao cấp, bảng liệu trình và đặt lịch hẹn theo khung giờ.' },
        { cat: 'services', style: 'minimal', code: 'TPL-04', name: 'Luxe Dental Clinic', img: 'assets/images/tpl_04_luxe_dental.jpg', desc: 'Phòng khám nha khoa, hồ sơ bác sĩ và bảng giá dịch vụ minh bạch.' },
        { cat: 'ecommerce', style: 'luxury', code: 'TPL-05', name: 'Artisan Wood Craft', img: 'assets/images/tpl_05_artisan_wood.jpg', desc: 'Nội thất gỗ tự nhiên, bộ sưu tập dự án và tư vấn thiết kế không gian.' },
        { cat: 'corporate', style: 'tech', code: 'TPL-12', name: 'EcoClean Solar Energy', img: 'assets/images/tpl_12_ecoclean_solar.jpg', desc: 'Doanh nghiệp điện mặt trời công nghiệp và khảo sát công suất lắp đặt.' },
        { cat: 'services', style: 'organic', code: 'TPL-09', name: 'Solace Cafe &amp; Roastery', img: 'assets/images/tpl_09_solace_cafe.jpg', desc: 'Quán cà phê đặc sản, thực đơn đồ uống và bán hạt rang mộc đóng gói.' }
    ];

    function setCat(cat, btn) {
        activeCat = cat;
        document.querySelectorAll('#catFilterBar button').forEach(b => {
            b.className = b === btn ? 'btn btn-ink btn-sm' : 'btn btn-secondary btn-sm';
        });
        renderTemplates();
    }

    function normalizeTemplateSearch(value) {
        return value.toLocaleLowerCase('vi').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replaceAll('đ', 'd');
    }

    function renderTemplates() {
        const q = normalizeTemplateSearch((document.getElementById('tplSearchInput')?.value || '').trim());
        const style = document.getElementById('tplStyleFilter')?.value || 'all';

        const matchFilter = (item) => {
            const catOk = activeCat === 'all' || item.cat === activeCat;
            const styleOk = style === 'all' || item.style === style;
            const text = normalizeTemplateSearch(item.name + ' ' + (item.industry || '') + ' ' + (item.features || item.desc || ''));
            const qOk = !q || text.includes(q);
            return catOk && styleOk && qOk;
        };

        const flagshipFiltered = FLAGSHIP_DEMOS.filter(matchFilter);
        const extraFiltered = EXTRA_CATALOG.filter(matchFilter);
        const countEl = document.getElementById('catalogResultCount');
        if (countEl) countEl.textContent = flagshipFiltered.length + ' demo · ' + extraFiltered.length + ' mẫu dùng trong Builder';

        const flagshipGrid = document.getElementById('flagshipDemosGrid');
        if (flagshipGrid) {
            flagshipGrid.innerHTML = flagshipFiltered.length ? flagshipFiltered.map(d => `
                <div class="card" style="padding:0;overflow:hidden;display:flex;flex-direction:column;justify-content:space-between;">
                    <div>
                        <div style="position:relative;">
                            <img src="${d.img}" alt="${d.name}" style="width:100%;height:175px;object-fit:cover;">
                            <span class="pill pill-proto" style="position:absolute;top:10px;left:10px;background:rgba(255,255,255,0.95);">${d.industry}</span>
                            <div style="position:absolute;bottom:10px;right:10px;display:flex;gap:4px;background:rgba(255,255,255,0.95);padding:4px 6px;border-radius:999px;">
                                ${d.palette.map(c => `<span style="width:12px;height:12px;border-radius:50%;background:${c};border:1px solid #cbd5e1;"></span>`).join('')}
                            </div>
                        </div>
                        <div style="padding:16px;">
                            <h3 class="h3-card" style="margin-bottom:6px;">${d.name}</h3>
                            <p class="muted-text" style="font-size:0.82rem;margin-bottom:10px;">${d.features}</p>
                            <div style="display:flex;gap:4px;flex-wrap:wrap;">
                                ${d.pages.map(p => `<span class="pill pill-neutral">${p}</span>`).join('')}
                            </div>
                        </div>
                    </div>
                    <div class="catalog-card-actions">
                        <a href="${d.href}" class="btn btn-primary btn-sm" style="flex:1;"><i class="fa-solid fa-arrow-up-right-from-square"></i> Mở website demo</a>
                        <a href="${d.tplId ? ('builder.html?template=' + encodeURIComponent(d.tplId)) : (d.actionHref || ('builder.html?prompt=' + encodeURIComponent((d.industry + ': ' + d.name).replaceAll('&amp;', '&'))))}" class="btn btn-secondary btn-sm">${d.tplId ? 'Dùng mẫu trong AI Builder' : (d.actionLabel || 'Tạo cấu trúc trong AI Builder')}</a>
                    </div>
                </div>
            `).join('') : '<div class="card-subtle">Không có demo nào khớp bộ lọc hiện tại.</div>';
        }

        const catGrid = document.getElementById('catalogGrid');
        if (catGrid) {
            catGrid.innerHTML = extraFiltered.length ? extraFiltered.map(item => `
                <div class="card" style="padding:0;overflow:hidden;display:flex;flex-direction:column;justify-content:space-between;">
                    <div>
                        <img src="${item.img}" alt="${item.name}" style="width:100%;height:160px;object-fit:cover;">
                        <div style="padding:16px;">
                            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                                <h3 class="h3-card">${item.name}</h3>
                                <span class="pill pill-neutral mono">${item.code}</span>
                            </div>
                            <p class="muted-text" style="font-size:0.82rem;">${item.desc}</p>
                        </div>
                    </div>
                    <div class="catalog-card-actions">
                        <a href="builder.html?prompt=${encodeURIComponent(item.name.replaceAll('&amp;', '&'))}" class="btn btn-secondary btn-sm" style="flex:1;">Mở trong AI Studio</a>
                    </div>
                </div>
            `).join('') : '<div class="card-subtle">Không tìm thấy mẫu mở rộng phù hợp.</div>';
        }
    }

    document.getElementById('tplSearchInput')?.addEventListener('input', renderTemplates);
    document.getElementById('tplStyleFilter')?.addEventListener('change', renderTemplates);
    document.getElementById('catFilterBar')?.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-cat]');
        if (btn) setCat(btn.getAttribute('data-cat'), btn);
    });

    renderTemplates();
})();
