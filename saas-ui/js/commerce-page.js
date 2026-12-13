(async function () {
    'use strict';
    window.renderWorkspaceShell({ active: 'commerce', mode: 'tenant', title: 'Sản phẩm, Danh mục & Tồn kho' });

    let session;
    try {
        const response = await fetch('/api/auth/me', {credentials:'same-origin', cache:'no-store'});
        if (response.status === 401) {
            const login = new URL('auth.html', location.href);
            login.searchParams.set('next', location.pathname + location.search);
            location.replace(login.href);
            return;
        }
        if (!response.ok) throw new Error();
        session = (await response.json()).user;
        if (!session?.storeId) throw new Error();
    } catch {
        document.querySelector('main.ws-content').textContent = 'Chưa tải được thông tin cửa hàng. Vui lòng tải lại trang.';
        return;
    }
    const STORE_ID = session.storeId;
    const params = new URLSearchParams(location.search);
    const requested = params.get('shop') || params.get('storeId');
    if (requested && requested !== STORE_ID) {
        document.querySelector('main.ws-content').textContent = 'Cửa hàng trong đường dẫn khác với cửa hàng đang đăng nhập.';
        return;
    }
    const LS_PRODS_KEY = 'bestsell_tenant_products_' + STORE_ID;
    const LS_CATS_KEY = 'bestsell_tenant_categories_' + STORE_ID;
    const LS_ORDERS_KEY = 'bestsell_tenant_orders_' + STORE_ID;

    function normalizeProduct(p) {
        if (!p) return p;
        p.category = p.category || p.category_name || '';
        p.selling_mode = p.selling_mode || 'listed';
        p.price_display_text = p.price_display_text || '';
        p.b2b_quote_enabled = Number(p.b2b_quote_enabled) || 0;
        p.b2b_quote_note = p.b2b_quote_note || '';
        if (typeof p.attributes === 'string') {
            try { p.attributes = JSON.parse(p.attributes); } catch (e) { p.attributes = []; }
        } else if (p.attributes_json && !p.attributes) {
            try { p.attributes = JSON.parse(p.attributes_json); } catch (e) { p.attributes = []; }
        }
        if (!Array.isArray(p.attributes)) {
            p.attributes = [];
        }
        if (typeof p.variants === 'string') {
            try { p.variants = JSON.parse(p.variants); } catch (e) { p.variants = []; }
        }
        if (!Array.isArray(p.variants)) {
            p.variants = [];
        }
        return p;
    }

    const ATTRIBUTE_PRESETS = {
        fashion: ['Chất liệu', 'Form dáng', 'Xuất xứ', 'Hướng dẫn bảo quản'].map(key => ({ key, value: '' })),
        waterbottle: [
            { key: 'Dung tích', value: '19 Lít' },
            { key: 'Loại bình', value: 'Bình úp (Dùng cho máy nóng lạnh)' },
            { key: 'Thương hiệu', value: 'La Vie (Tập đoàn Nestlé Waters)' },
            { key: 'Nguồn khoáng', value: 'Nước khoáng thiên nhiên Long An' },
            { key: 'Hạn sử dụng', value: '12 tháng kể từ ngày sản xuất' },
            { key: 'Giao hàng', value: 'Giao tận nơi miễn phí từ 3 bình' }
        ],
        birdnest: [
            { key: 'Trọng lượng yến', value: '100g yến tinh chế sợi dài' },
            { key: 'Tỉ lệ yến thật', value: '100% yến đảo Khánh Hòa nguyên chất' },
            { key: 'Phụ kiện kèm', value: 'Hộp sơn mài đỏ, táo đỏ hữu cơ, đường phèn, nhíp gắp' },
            { key: 'Hạn sử dụng', value: '24 tháng ở nhiệt độ phòng thoáng mát' },
            { key: 'Chính sách sỉ', value: 'In logo kim nhũ, thiệp chúc Tết, xuất VAT đầy đủ' }
        ],
        perfume: [
            { key: 'Dung tích', value: '100ml' },
            { key: 'Nồng độ', value: 'Eau de Parfum (EDP)' },
            { key: 'Độ lưu hương', value: 'Lâu - 7 giờ đến 12 giờ' },
            { key: 'Nhóm hương', value: 'Hương hoa cỏ phương đông (Oriental Floral)' },
            { key: 'Xuất xứ', value: 'Pháp (Nhập khẩu chính ngạch)' }
        ],
        machinery: [
            { key: 'Tiêu chuẩn hàng hải', value: 'Chuẩn VMS Nghị định 26/2019/NĐ-CP' },
            { key: 'Phương thức liên lạc', value: 'Vệ tinh Inmarsat / Thuraya toàn cầu' },
            { key: 'Nguồn điện cấp', value: '12V - 24V DC hoặc Pin dự phòng 72h' },
            { key: 'Chuẩn kháng nước', value: 'IP67 chống ngập nước mặn' },
            { key: 'Bảo hành chính hãng', value: '24 tháng 1 đổi 1 tận nơi' }
        ]
    };

    function renderDynamicAttrs(attrs = []) {
        const container = document.getElementById('dynamicAttrsList');
        if (!container) return;
        if (!attrs.length) {
            container.innerHTML = '<div style="color:var(--text-muted);font-size:0.78rem;font-style:italic;padding:4px 0;">Chưa có thuộc tính nào. Bấm "+ Thêm trường" hoặc chọn mẫu ngành hàng phía trên.</div>';
            return;
        }
        container.innerHTML = attrs.map((item, idx) => `
            <div style="display:flex;gap:8px;align-items:center;">
                <input type="text" class="input attr-key-input" style="flex:1;font-size:0.8rem;padding:6px 10px;" placeholder="Tên thông số (VD: Dung tích...)" value="${escapeHtml(item.key || item.name || '')}">
                <input type="text" class="input attr-val-input" style="flex:2;font-size:0.8rem;padding:6px 10px;" placeholder="Giá trị (VD: 100ml, 19L...)" value="${escapeHtml(String(item.value ?? ''))}">
                <button type="button" class="btn btn-ghost btn-xs" data-com-act="remove-attr-row" data-idx="${idx}" style="color:#ef4444;" title="Xóa trường này">
                    <i class="fa-solid fa-trash-can"></i>
                </button>
            </div>
        `).join('');
    }

    function getDynamicAttrs() {
        const container = document.getElementById('dynamicAttrsList');
        if (!container) return [];
        const rows = container.querySelectorAll('div[style*="display:flex"]');
        const list = [];
        rows.forEach(r => {
            const keyEl = r.querySelector('.attr-key-input');
            const valEl = r.querySelector('.attr-val-input');
            const key = keyEl ? keyEl.value.trim() : '';
            const val = valEl ? valEl.value.trim() : '';
            if (key) {
                list.push({ key, value: val });
            }
        });
        return list;
    }

    function setProductModalMode(mode) {
        const btnModeListed = document.getElementById('btnModeListed');
        const btnModeQuote = document.getElementById('btnModeQuote');
        const newProdSellingMode = document.getElementById('newProdSellingMode');
        const sectionListedMode = document.getElementById('sectionListedMode');
        const sectionQuoteMode = document.getElementById('sectionQuoteMode');

        if (newProdSellingMode) newProdSellingMode.value = mode;
        for (const label of variantRows.querySelectorAll('[data-price-field]')) label.hidden = mode === 'quote';
        if (mode === 'quote') {
            if (btnModeQuote) {
                btnModeQuote.style.background = 'var(--primary-accent)';
                btnModeQuote.style.color = '#fff';
            }
            if (btnModeListed) {
                btnModeListed.style.background = 'transparent';
                btnModeListed.style.color = 'var(--text-secondary)';
            }
            if (sectionListedMode) sectionListedMode.style.display = 'none';
            if (sectionQuoteMode) sectionQuoteMode.style.display = 'block';
        } else {
            if (btnModeListed) {
                btnModeListed.style.background = 'var(--primary-accent)';
                btnModeListed.style.color = '#fff';
            }
            if (btnModeQuote) {
                btnModeQuote.style.background = 'transparent';
                btnModeQuote.style.color = 'var(--text-secondary)';
            }
            if (sectionListedMode) sectionListedMode.style.display = 'block';
            if (sectionQuoteMode) sectionQuoteMode.style.display = 'none';
        }
    }

    let currentViewMode = localStorage.getItem('bestsell_view_mode_' + STORE_ID) || 'card';

    // State
    let categories = [];
    let products = [];
    let orders = [];
    let activeCategoryFilter = 'all';
    let lockedCategoryForNewProd = null;
    let isCloudSynced = false;

    // Elements
    const cloudSyncBadge = document.getElementById('cloudSyncBadge');
    const cloudSyncText = document.getElementById('cloudSyncText');
    const categoryChipsContainer = document.getElementById('categoryChipsContainer');
    const productsListContainer = document.getElementById('productsListContainer');
    const categoriesListContainer = document.getElementById('categoriesListContainer');
    const inventoryTableBody = document.getElementById('inventoryTableBody');
    const ordersTableBody = document.getElementById('ordersTableBody');
    const prodSearchInput = document.getElementById('prodSearchInput');

    // Modals
    const prodModal = document.getElementById('prodModal');
    const prodModalTitle = document.getElementById('prodModalTitle');
    const editProdIndex = document.getElementById('editProdIndex');
    let album = [];
    let uploading = false;
    let pickerRequest = 0;
    let tenantMedia = [];
    const albumStatus = document.getElementById('albumStatus');
    const prodImageFileInput = document.getElementById('prodImageFileInput');
    const prodImageUrl = document.getElementById('prodImageUrl');
    const newProdName = document.getElementById('newProdName');
    const newProdBrand = document.getElementById('newProdBrand');
    const newProdCatSelect = document.getElementById('newProdCatSelect');
    const newProdCat = document.getElementById('newProdCat');
    const lockedCatNotice = document.getElementById('lockedCatNotice');
    const newProdBadge = document.getElementById('newProdBadge');
    const newProdDesc = document.getElementById('newProdDesc');
    const newProdStatus = document.getElementById('newProdStatus');
    const newProdComparePrice = document.getElementById('newProdComparePrice');
    const prodStatusFilterBar = document.getElementById('prodStatusFilterBar');
    let activeStatusFilter = 'all';
    let catalogAuthError = null;
    const variantRows = document.getElementById('productVariantRows');
    const variantTemplate = document.getElementById('productVariantTemplate');
    const originalVariants = new WeakMap();

    function refreshVariantRows() {
        Array.from(variantRows.children).forEach((row, i) => {
            row.querySelector('legend').textContent = 'Quy cách ' + (i + 1);
            row.querySelector('[data-remove-variant]').disabled = variantRows.children.length === 1;
        });
    }

    const commonColors = [
        ['Đỏ', '#dc2626'], ['Xanh dương', '#2563eb'], ['Xanh lá', '#16a34a'], ['Đen', '#171717'],
        ['Trắng', '#ffffff'], ['Vàng', '#eab308'], ['Hồng', '#ec4899'], ['Be', '#d5bd99']
    ];
    const validColorHex = /^#[0-9a-f]{6}$/i;

    function setImageChoices(select, image) {
        select.replaceChildren(new Option('Theo ảnh chính', ''));
        album.forEach((url, i) => select.add(new Option(i ? 'Ảnh ' + (i + 1) : 'Ảnh 1 · chính', url)));
        select.value = album.includes(image) ? image : '';
    }

    function variantFields(row) {
        return Object.fromEntries(Array.from(row.querySelectorAll('[data-field]'), input => [input.dataset.field, input.value.trim()]));
    }

    function appendVariant(variant = {}) {
        const row = variantTemplate.content.firstElementChild.cloneNode(true);
        originalVariants.set(row, variant);
        for (const input of row.querySelectorAll('[data-field]')) {
            const field = input.dataset.field;
            input.value = variant[field] ?? (field === 'stock' ? 0 : '');
        }
        const field = key => row.querySelector('[data-field="' + key + '"]');
        setImageChoices(field('image'), variant.image);
        const hex = field('color_hex');
        const picker = row.querySelector('[data-color-picker]');
        const preset = row.querySelector('[data-color-preset]');
        for (const [name, value] of commonColors) preset.add(new Option(name, value));
        if (validColorHex.test(hex.value)) picker.value = hex.value;
        hex.addEventListener('input', () => {
            preset.value = '';
            if (validColorHex.test(hex.value)) picker.value = hex.value;
        });
        preset.addEventListener('change', () => {
            if (!preset.value) return;
            hex.value = picker.value = preset.value;
            field('color').value = preset.selectedOptions[0].text;
        });
        picker.addEventListener('input', () => { hex.value = picker.value; preset.value = ''; });
        row.querySelector('[data-clear-color]').addEventListener('click', () => { hex.value = ''; preset.value = ''; });
        const details = row.querySelector('[data-variant-details]');
        details.open = Boolean(variant.color || variant.option || variant.image || variant.color_hex);
        row.querySelector('[data-copy-variant]').addEventListener('click', () => {
            const copy = appendVariant({ ...variantFields(row), sku: '', stock: 0 });
            row.after(copy);
            refreshVariantRows();
            copy.querySelector('[data-field="sku"]').focus();
        });
        row.querySelector('[data-price-field]').hidden = document.getElementById('newProdSellingMode').value === 'quote';
        row.querySelector('[data-remove-variant]').addEventListener('click', () => {
            if (variantRows.children.length > 1) row.remove();
            refreshVariantRows();
        });
        variantRows.append(row);
        refreshVariantRows();
        return row;
    }

    function collectVariants(mode) {
        const variants = [];
        const editing = Number(editProdIndex.value);
        const used = new Set(products.flatMap((product, i) => i === editing ? [] : (product.variants || []).map(v => String(v.sku || '').trim().toUpperCase())));
        const combinations = new Set();
        for (const row of variantRows.children) {
            const read = field => row.querySelector('[data-field="' + field + '"]').value.trim();
            const sku = read('sku') || (mode === 'quote' ? 'QUOTE-' : 'SKU-') + crypto.randomUUID();
            const price = mode === 'quote' ? 0 : Number(read('price'));
            const stock = Number(read('stock'));
            if (!Number.isSafeInteger(price) || (mode === 'listed' && price <= 0)) throw new Error('Mỗi quy cách bán niêm yết cần có giá bán nguyên dương.');
            if (!Number.isSafeInteger(stock) || stock < 0) throw new Error('Tồn kho phải là số nguyên từ 0 trở lên.');
            if (used.has(sku.toUpperCase())) throw new Error('Các quy cách phải có mã SKU khác nhau.');
            used.add(sku.toUpperCase());
            const color = read('color');
            const color_hex = read('color_hex');
            const option = read('option');
            const image = read('image');
            if (color_hex && !validColorHex.test(color_hex)) throw new Error('Mã màu của SKU ' + sku + ' phải có dạng #RRGGBB.');
            if (color_hex && !color) throw new Error('Hãy nhập tên màu cho SKU ' + sku + '.');
            if (image && !album.includes(image)) throw new Error('Ảnh của SKU ' + sku + ' phải nằm trong album.');
            const structuredLabel = [color, option].filter(Boolean).join(' / ');
            if (structuredLabel) {
                const combination = JSON.stringify([color, option].map(text => text.normalize('NFC').toLocaleLowerCase('vi')));
                if (combinations.has(combination)) throw new Error('Tổ hợp màu / quy cách bị trùng: ' + structuredLabel);
                combinations.add(combination);
            }
            const label = structuredLabel || read('label') || 'Tiêu chuẩn';
            variants.push({ ...originalVariants.get(row), sku, label, price, stock, color, color_hex, option, image });
        }
        return variants;
    }

    document.getElementById('addProductVariant').addEventListener('click', () => appendVariant().querySelector('input').focus());



    const catModal = document.getElementById('catModal');
    const catModalTitle = document.getElementById('catModalTitle');
    const editCatId = document.getElementById('editCatId');
    const catNameInput = document.getElementById('catNameInput');
    const catIconInput = document.getElementById('catIconInput');
    const catOrderInput = document.getElementById('catOrderInput');
    const catDescInput = document.getElementById('catDescInput');

    const stockInwardModal = document.getElementById('stockInwardModal');
    const stockInwardSkuSelect = document.getElementById('stockInwardSkuSelect');
    const stockInwardQty = document.getElementById('stockInwardQty');
    const stockInwardNote = document.getElementById('stockInwardNote');

    const mediaPickerModal = document.getElementById('mediaPickerModal');
    const mediaPickerGrid = document.getElementById('mediaPickerGrid');

    function updateSyncStatus(status, text) {
        if (!cloudSyncBadge || !cloudSyncText) return;
        if (status === 'synced') {
            cloudSyncBadge.style.background = '#ecfdf5';
            cloudSyncBadge.style.color = '#047857';
            cloudSyncBadge.style.borderColor = '#a7f3d0';
            cloudSyncBadge.innerHTML = '<i class="fa-solid fa-cloud-check"></i> <span id="cloudSyncText">' + (text || 'Đã đồng bộ máy chủ') + '</span>';
            isCloudSynced = true;
        } else if (status === 'saving') {
            cloudSyncBadge.style.background = '#eff6ff';
            cloudSyncBadge.style.color = '#1d4ed8';
            cloudSyncBadge.style.borderColor = '#bfdbfe';
            cloudSyncBadge.innerHTML = '<i class="fa-solid fa-arrows-rotate fa-spin"></i> <span id="cloudSyncText">' + (text || 'Đang lưu lên máy chủ...') + '</span>';
        } else {
            cloudSyncBadge.style.background = '#fffbeb';
            cloudSyncBadge.style.color = '#b45309';
            cloudSyncBadge.style.borderColor = '#fde68a';
            cloudSyncBadge.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> <span id="cloudSyncText">' + (text || 'Ngoại tuyến (bản tạm)') + '</span>';
            isCloudSynced = false;
        }
    }

    function updateLiveShopLink(storeName) {
        const liveBtn = document.getElementById('btnViewLiveShop');
        const sName = storeName || (STORE_ID === 'thao-rita' ? 'SDVICO – Thảo Rita' : (STORE_ID === 'shophongto' ? 'Shop Hồng Tỏ Thân Thiện' : STORE_ID));
        if (liveBtn) {
            // Always include shop param to ensure proper tenant loading across subdomains
            const targetUrl = '/saas-ui/shop.html?shop=' + encodeURIComponent(STORE_ID);
            liveBtn.href = targetUrl;
            liveBtn.innerHTML = `<i class="fa-solid fa-arrow-up-right-from-square"></i> <strong>Xem Shop thực tế (${escapeHtml(sName)})</strong>`;
        }
        const canResetCatalog = !catalogAuthError && ['shophongto', 'thao-rita'].includes(STORE_ID);
        const resetBtn = document.getElementById('btnResetCatalog');
        if (resetBtn) {
            resetBtn.hidden = !canResetCatalog;
            resetBtn.title = `Khôi phục danh mục và sản phẩm mẫu chuẩn của ${sName}`;
        }
        const syncBtn = document.getElementById('btnSyncHongToProds');
        if (syncBtn) {
            syncBtn.hidden = !canResetCatalog;
            syncBtn.title = `Nạp lại sản phẩm mẫu chuẩn của ${sName}`;
        }
    }

    async function loadCatalogFromServer() {
        updateSyncStatus('saving', 'Đang tải dữ liệu...');
        try {
            const res = await fetch('/api/tenant/catalog?storeId=' + encodeURIComponent(STORE_ID));
            if (res.status === 401 || res.status === 403) {
                catalogAuthError = res.status;
                categories = [];
                products = [];
                updateLiveShopLink();
                updateSyncStatus('offline', res.status === 401 ? 'Cần đăng nhập quản trị' : 'Không có quyền truy cập shop này');
                renderAll();
                return;
            }
            if (res.ok) {
                const data = await res.json();
                if (data.ok) {
                    catalogAuthError = null;
                    categories = data.categories || [];
                    products = (data.products || []).map(normalizeProduct);
                    localStorage.setItem(LS_CATS_KEY, JSON.stringify(categories));
                    localStorage.setItem(LS_PRODS_KEY, JSON.stringify(products));
                    updateLiveShopLink(data.settings?.store_name);
                    updateSyncStatus('synced', 'Đã kết nối máy chủ');
                    renderAll();
                    return;
                }
            }
        } catch (e) {
            console.warn('[Catalog] Không thể tải từ máy chủ, dùng bản lưu cục bộ:', e);
        }

        // Fallback to localStorage
        try {
            const cachedCats = localStorage.getItem(LS_CATS_KEY);
            const cachedProds = localStorage.getItem(LS_PRODS_KEY);
            if (cachedCats) categories = JSON.parse(cachedCats);
            if (cachedProds) products = JSON.parse(cachedProds).map(normalizeProduct);
            updateSyncStatus('offline', 'Chế độ lưu tạm');
        } catch (e) {
            console.error(e);
        }
        renderAll();
    }

    function renderStatusFilterBar() {
        if (!prodStatusFilterBar) return;
        const counts = {
            all: products.length,
            active: products.filter(p => (p.status || 'active') === 'active').length,
            hidden: products.filter(p => p.status === 'hidden').length,
            draft: products.filter(p => p.status === 'draft').length
        };
        const labels = {
            all: 'Tất cả',
            active: 'Đang hiển thị',
            hidden: 'Đang ẩn',
            draft: 'Bản nháp'
        };
        prodStatusFilterBar.querySelectorAll('[data-status-filter]').forEach(btn => {
            const st = btn.getAttribute('data-status-filter') || 'all';
            const isActive = st === activeStatusFilter;
            btn.className = isActive ? 'btn btn-primary btn-xs' : 'btn btn-secondary btn-xs';
            btn.textContent = `${labels[st] || st} (${counts[st] ?? 0})`;
        });
    }

    function productStatusBadge(status) {
        const st = status || 'active';
        if (st === 'hidden') {
            return '<span class="pill" style="background:#f1f5f9;color:#475569;border:1px solid #cbd5e1;font-size:0.7rem;font-weight:700;"><i class="fa-solid fa-eye-slash"></i> Đang ẩn</span>';
        }
        if (st === 'draft') {
            return '<span class="pill" style="background:#fef9c3;color:#854d0e;border:1px solid #fde047;font-size:0.7rem;font-weight:700;"><i class="fa-solid fa-file-pen"></i> Bản nháp</span>';
        }
        return '<span class="pill" style="background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;font-size:0.7rem;font-weight:700;"><i class="fa-solid fa-eye"></i> Đang hiển thị</span>';
    }

    function renderAll() {
        populateCategorySelect();
        renderCategoryChips();
        renderStatusFilterBar();
        renderProductsList();
        renderCategoriesList();
        renderInventoryTable();
        renderOrdersTable();
        updateKpis();
    }

    function populateCategorySelect() {
        if (!newProdCatSelect) return;
        const noCatPrompt = document.getElementById('noCategoryPrompt');
        if (noCatPrompt) noCatPrompt.style.display = categories.length === 0 ? 'flex' : 'none';
        const currentVal = newProdCatSelect.value;
        newProdCatSelect.innerHTML = '<option value="">-- Chọn danh mục --</option>' +
            categories.map(c => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('');
        if (currentVal) newProdCatSelect.value = currentVal;
    }

    function renderCategoryChips() {
        if (!categoryChipsContainer) return;
        const allCount = products.length;
        let html = `
            <button type="button" class="btn btn-xs ${activeCategoryFilter === 'all' ? 'btn-primary' : 'btn-secondary'}" data-com-act="filter-cat" data-cat="all">
                Tất cả (${allCount})
            </button>
        `;

        categories.forEach(c => {
            const count = products.filter(p => p.category === c.name).length;
            const isActive = activeCategoryFilter === c.name;
            html += `
                <button type="button" class="btn btn-xs ${isActive ? 'btn-primary' : 'btn-secondary'}" data-com-act="filter-cat" data-cat="${escapeHtml(c.name)}">
                    <i class="${escapeHtml(c.icon || 'fa-solid fa-folder')}"></i> ${escapeHtml(c.name)} (${count})
                </button>
            `;
        });

        categoryChipsContainer.innerHTML = html;

        // Cập nhật text nút "Thêm SP vào danh mục này"
        const btnAddInCatText = document.getElementById('btnAddProdInCatText');
        if (btnAddInCatText) {
            if (activeCategoryFilter !== 'all') {
                btnAddInCatText.textContent = `+ Thêm SP vào danh mục [${activeCategoryFilter}]`;
            } else {
                btnAddInCatText.textContent = `+ Thêm sản phẩm vào danh mục`;
            }
        }
    }

    window.filterByCategory = function (catName) {
        activeCategoryFilter = catName;
        renderCategoryChips();
        renderProductsList();
    };

    function skuSwatch(variant) {
        return validColorHex.test(variant.color_hex) ? '<i class="sku-swatch" aria-hidden="true" data-hex="' + variant.color_hex + '"></i>' : '';
    }

    function paintSkuSwatches() {
        for (const dot of productsListContainer.querySelectorAll('.sku-swatch')) dot.style.backgroundColor = dot.dataset.hex;
    }

    function renderProductsList() {
        if (!productsListContainer) return;
        if (catalogAuthError) {
            const msg = catalogAuthError === 401
                ? 'Vui lòng đăng nhập tài khoản quản trị cửa hàng để xem và chỉnh sửa toàn bộ sản phẩm (kể cả sản phẩm đang ẩn hoặc bản nháp).'
                : `Tài khoản hiện tại không có quyền quản trị cửa hàng "${escapeHtml(STORE_ID)}".`;
            productsListContainer.innerHTML = `
                <div class="card" style="text-align:center;padding:36px 20px;color:var(--text-secondary);">
                    <i class="fa-solid fa-lock" style="font-size:2.2rem;color:#f59e0b;margin-bottom:12px;"></i>
                    <p style="margin-bottom:14px;max-width:480px;margin-left:auto;margin-right:auto;">${msg}</p>
                    <a href="/saas-ui/auth.html" class="btn btn-primary btn-sm"><i class="fa-solid fa-right-to-bracket"></i> Đăng nhập quản trị</a>
                </div>
            `;
            return;
        }
        const q = (prodSearchInput ? prodSearchInput.value : '').toLowerCase().trim();

        let filtered = products.filter(p => {
            if (activeCategoryFilter !== 'all' && p.category !== activeCategoryFilter) return false;
            if (activeStatusFilter !== 'all' && (p.status || 'active') !== activeStatusFilter) return false;
            if (q) {
                const matchName = (p.name || '').toLowerCase().includes(q);
                const matchCat = (p.category || '').toLowerCase().includes(q);
                const matchBrand = (p.brand || '').toLowerCase().includes(q);
                const matchSku = (p.variants || []).some(v => (v.sku || '').toLowerCase().includes(q));
                if (!matchName && !matchCat && !matchBrand && !matchSku) return false;
            }
            return true;
        });

        if (filtered.length === 0) {
            productsListContainer.innerHTML = `
                <div class="card" style="text-align:center;padding:40px 20px;color:var(--text-secondary);">
                    <i class="fa-solid fa-boxes-stacked" style="font-size:2.5rem;color:var(--text-muted);margin-bottom:12px;"></i>
                    <p style="margin-bottom:12px;">Chưa có sản phẩm nào ${activeCategoryFilter !== 'all' ? `trong danh mục <strong>${escapeHtml(activeCategoryFilter)}</strong>` : ''}.</p>
                    <button type="button" class="btn btn-primary btn-sm" data-com-act="create-prod-in-active-cat">
                        <i class="fa-solid fa-plus"></i> Tạo sản phẩm ngay
                    </button>
                </div>
            `;
            return;
        }

        if (currentViewMode === 'table') {
            let tableRows = '';
            filtered.forEach(p => {
                normalizeProduct(p);
                const originalIdx = products.indexOf(p);
                const totalStock = (p.variants || []).reduce((acc, v) => acc + (Number(v.stock) || 0), 0);
                const minPrice = (p.variants || []).reduce((min, v) => (Number(v.price) < min ? Number(v.price) : min), (p.variants && p.variants[0]) ? Number(p.variants[0].price) : 0);
                const stockBadge = totalStock > 10 ?
                    `<span class="pill" style="background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;font-size:0.72rem;"><i class="fa-solid fa-check"></i> Còn (${totalStock})</span>` :
                    (totalStock > 0 ? `<span class="pill" style="background:#fffbeb;color:#b45309;border:1px solid #fde68a;font-size:0.72rem;"><i class="fa-solid fa-triangle-exclamation"></i> Ít (${totalStock})</span>` :
                    `<span class="pill" style="background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;font-size:0.72rem;"><i class="fa-solid fa-xmark"></i> Hết hàng</span>`);

                const skuBadges = (p.variants || []).map(v => `<span class="mono" style="font-size:0.72rem;background:var(--bg-canvas,#f1f5f9);padding:2px 6px;border-radius:4px;border:1px solid var(--border-color,#e2e8f0);margin-right:4px;display:inline-block;margin-bottom:2px;">${skuSwatch(v)}${escapeHtml(v.sku || 'SKU')} (${escapeHtml(v.label || 'Mẫu')}): ${formatMoney(v.price)}đ</span>`).join('');

                const isQuote = p.selling_mode === 'quote';
                const statusVal = p.status || 'active';
                const cmpPrice = Number(p.compare_price) || 0;
                const showCompare = !isQuote && minPrice > 0 && cmpPrice > minPrice;
                const priceCell = isQuote ?
                    `<span class="pill" style="background:#eff6ff;color:#0284c7;border:1px solid #bae6fd;font-weight:700;font-size:0.75rem;"><i class="fa-solid fa-file-invoice"></i> ${escapeHtml(p.price_display_text || 'Báo giá')}</span>` :
                    `<strong style="color:#e11d48;font-size:0.95rem;">${formatMoney(minPrice)} đ</strong>${showCompare ? `<div style="font-size:0.74rem;color:var(--text-muted);text-decoration:line-through;">${formatMoney(cmpPrice)} đ</div>` : ''}`;
                const toggleLabel = statusVal === 'active' ? 'Ẩn' : 'Hiện';
                const toggleIcon = statusVal === 'active' ? 'fa-eye-slash' : 'fa-eye';

                tableRows += `
                    <tr class="com-prod-row" style="border-bottom:1px solid var(--border-color,#f1f5f9);transition:background 0.15s ease;${statusVal !== 'active' ? 'opacity:0.82;background:#f8fafc;' : ''}">
                        <td style="padding:10px 12px;vertical-align:middle;">
                            <img src="${escapeHtml(p.image || getDefaultThumb())}" alt="${escapeHtml(p.name)}" style="width:46px;height:46px;object-fit:cover;border-radius:8px;border:1px solid var(--border-color,#e2e8f0);cursor:pointer;" data-com-act="edit-prod" data-idx="${originalIdx}">
                        </td>
                        <td style="padding:10px 12px;vertical-align:middle;">
                            <div style="font-weight:700;color:var(--text-primary);cursor:pointer;font-size:0.92rem;" data-com-act="edit-prod" data-idx="${originalIdx}">
                                ${escapeHtml(p.name)}
                            </div>
                            <div style="display:flex;align-items:center;gap:6px;margin-top:2px;font-size:0.75rem;flex-wrap:wrap;">
                                ${productStatusBadge(statusVal)}
                                ${p.brand ? `<span class="muted-text"><i class="fa-solid fa-trademark"></i> ${escapeHtml(p.brand)}</span>` : ''}
                                ${p.badge ? `<span class="pill" style="background:#fdf2f8;color:#be185d;border:1px solid #fbcfe8;font-size:0.68rem;padding:1px 6px;">${escapeHtml(p.badge)}</span>` : ''}
                                ${p.b2b_quote_enabled ? `<span class="pill" style="background:#fef3c7;color:#92400e;border:1px solid #fde68a;font-size:0.68rem;padding:1px 6px;"><i class="fa-solid fa-building"></i> B2B / VAT</span>` : ''}
                            </div>
                        </td>
                        <td style="padding:10px 12px;vertical-align:middle;">
                            <span class="pill" style="background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;font-size:0.72rem;font-weight:600;">
                                <i class="fa-solid fa-tag"></i> ${escapeHtml(p.category || 'Chưa phân loại')}
                            </span>
                        </td>
                        <td style="padding:10px 12px;vertical-align:middle;">
                            <div style="display:flex;flex-wrap:wrap;gap:4px;max-width:280px;">
                                ${skuBadges || '<span class="muted-text" style="font-size:0.75rem;">Chưa có SKU</span>'}
                            </div>
                        </td>
                        <td style="padding:10px 12px;vertical-align:middle;text-align:right;">
                            ${priceCell}
                        </td>
                        <td style="padding:10px 12px;vertical-align:middle;text-align:center;">
                            <strong>${totalStock}</strong>
                        </td>
                        <td style="padding:10px 12px;vertical-align:middle;text-align:center;">
                            ${stockBadge}
                        </td>
                        <td style="padding:10px 12px;vertical-align:middle;text-align:right;">
                            <div style="display:inline-flex;gap:4px;align-items:center;">
                                <button type="button" class="btn btn-secondary btn-xs" style="padding:4px 8px;" data-com-act="toggle-status" data-idx="${originalIdx}" title="${statusVal === 'active' ? 'Ẩn sản phẩm khỏi cửa hàng' : 'Hiển thị sản phẩm trên cửa hàng'}">
                                    <i class="fa-solid ${toggleIcon}"></i> ${toggleLabel}
                                </button>
                                ${statusVal === 'active' ? `<a href="/saas-ui/shop.html?shop=${encodeURIComponent(STORE_ID)}#${escapeHtml(p.id)}" target="_blank" class="btn btn-ghost btn-xs" style="color:var(--primary-accent);padding:4px 6px;" title="Xem sản phẩm trên cửa hàng"><i class="fa-solid fa-arrow-up-right-from-square"></i></a>` : ''}
                                <button type="button" class="btn btn-secondary btn-xs" style="padding:4px 8px;" data-com-act="edit-prod" data-idx="${originalIdx}" title="Sửa sản phẩm">
                                    <i class="fa-solid fa-pen"></i> Sửa
                                </button>
                                <button type="button" class="btn btn-ghost btn-xs" style="color:#dc2626;padding:4px 6px;" data-com-act="delete-prod" data-idx="${originalIdx}" title="Xóa sản phẩm">
                                    <i class="fa-solid fa-trash"></i>
                                </button>
                            </div>
                        </td>
                    </tr>
                `;
            });

            productsListContainer.innerHTML = `
                <div class="card" style="padding:0;overflow:hidden;border:1px solid var(--border-color,#e2e8f0);border-radius:12px;background:#fff;">
                    <div style="overflow-x:auto;">
                        <table style="width:100%;border-collapse:collapse;margin:0;font-size:0.84rem;">
                            <thead>
                                <tr style="background:var(--bg-subtle,#f8fafc);border-bottom:1px solid var(--border-color,#e2e8f0);font-size:0.75rem;text-transform:uppercase;color:var(--text-muted,#64748b);letter-spacing:0.04em;">
                                    <th style="padding:10px 12px;text-align:left;width:56px;">Ảnh</th>
                                    <th style="padding:10px 12px;text-align:left;">Tên & Thương hiệu</th>
                                    <th style="padding:10px 12px;text-align:left;">Danh mục</th>
                                    <th style="padding:10px 12px;text-align:left;">SKU / Phân loại</th>
                                    <th style="padding:10px 12px;text-align:right;">Giá bán</th>
                                    <th style="padding:10px 12px;text-align:center;">Kho</th>
                                    <th style="padding:10px 12px;text-align:center;">Trạng thái</th>
                                    <th style="padding:10px 12px;text-align:right;width:120px;">Thao tác</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${tableRows}
                            </tbody>
                        </table>
                    </div>
                </div>
            `;
            paintSkuSwatches();
            return;
        }

        let html = '';
        filtered.forEach((p, idx) => {
            const originalIdx = products.indexOf(p);
            const totalStock = (p.variants || []).reduce((acc, v) => acc + (Number(v.stock) || 0), 0);
            const minPrice = (p.variants || []).reduce((min, v) => (Number(v.price) < min ? Number(v.price) : min), (p.variants && p.variants[0]) ? Number(p.variants[0].price) : 0);
            const stockBadge = totalStock > 10 ?
                `<span class="pill" style="background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;"><i class="fa-solid fa-check"></i> Còn hàng (${totalStock})</span>` :
                (totalStock > 0 ? `<span class="pill" style="background:#fffbeb;color:#b45309;border:1px solid #fde68a;"><i class="fa-solid fa-triangle-exclamation"></i> Sắp hết (${totalStock})</span>` :
                `<span class="pill" style="background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;"><i class="fa-solid fa-xmark"></i> Hết hàng</span>`);

            const statusVal = p.status || 'active';
            const cmpPrice = Number(p.compare_price) || 0;
            const showCompare = p.selling_mode !== 'quote' && minPrice > 0 && cmpPrice > minPrice;
            const toggleLabel = statusVal === 'active' ? 'Ẩn' : 'Hiện';
            const toggleIcon = statusVal === 'active' ? 'fa-eye-slash' : 'fa-eye';

            html += `
                <div class="card" style="padding:14px;border:1px solid var(--border-color);border-radius:12px;background:${statusVal === 'active' ? '#fff' : '#f8fafc'};transition:box-shadow 0.15s ease;">
                    <div style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap;">
                        <img src="${escapeHtml(p.image || getDefaultThumb())}" alt="${escapeHtml(p.name)}" class="prod-card-thumb" data-com-act="edit-prod" data-idx="${originalIdx}">
                        <div style="flex:1;min-width:0;">
                            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:4px;">
                                <div>
                                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:2px;">
                                        ${productStatusBadge(statusVal)}
                                        <span class="pill" style="background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;font-size:0.72rem;font-weight:700;">
                                            <i class="fa-solid fa-tag"></i> ${escapeHtml(p.category || 'Chưa phân loại')}
                                        </span>
                                        ${p.badge ? `<span class="pill" style="background:#fdf2f8;color:#be185d;border:1px solid #fbcfe8;font-size:0.72rem;font-weight:700;">${escapeHtml(p.badge)}</span>` : ''}
                                        ${stockBadge}
                                    </div>
                                    <h3 style="margin:0 0 4px 0;font-size:1.05rem;font-weight:700;color:var(--text-primary);cursor:pointer;" data-com-act="edit-prod" data-idx="${originalIdx}">
                                        ${escapeHtml(p.name)}
                                    </h3>
                                    ${p.brand ? `<div class="muted-text" style="font-size:0.8rem;margin-bottom:6px;"><i class="fa-solid fa-trademark"></i> ${escapeHtml(p.brand)}</div>` : ''}
                                    ${p.b2b_quote_enabled ? `<div style="margin-top:2px;"><span class="pill" style="background:#fef3c7;color:#92400e;border:1px solid #fde68a;font-size:0.68rem;padding:1px 6px;"><i class="fa-solid fa-building"></i> Báo giá doanh nghiệp / VAT</span></div>` : ''}
                                </div>
                                <div style="text-align:right;">
                                    ${p.selling_mode === 'quote' ?
                                        `<div style="font-size:1.05rem;font-weight:800;color:#0284c7;"><i class="fa-solid fa-file-invoice"></i> ${escapeHtml(p.price_display_text || 'Liên hệ báo giá')}</div><div class="muted-text" style="font-size:0.75rem;">Chế độ báo giá</div>` :
                                        `<div style="font-size:1.15rem;font-weight:800;color:#e11d48;">${formatMoney(minPrice)} đ</div>${showCompare ? `<div style="font-size:0.78rem;color:var(--text-muted);text-decoration:line-through;">${formatMoney(cmpPrice)} đ</div>` : ''}<div class="muted-text" style="font-size:0.75rem;">${(p.variants || []).length} quy cách / phân loại</div>`
                                    }
                                </div>
                            </div>

                            <p style="font-size:0.84rem;color:var(--text-secondary);margin:0 0 10px 0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;line-height:1.45;">
                                ${escapeHtml(p.desc || 'Chưa có mô tả chi tiết.')}
                            </p>

                            <!-- Dynamic Attributes preview -->
                            ${(p.attributes && p.attributes.length) ? `
                                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
                                    ${p.attributes.map(a => `<span style="font-size:0.72rem;background:#f8fafc;border:1px solid #e2e8f0;padding:2px 6px;border-radius:4px;color:#475569;">${escapeHtml(a.key || a.name || '')}: <strong>${escapeHtml(String(a.value ?? ''))}</strong></span>`).join('')}
                                </div>
                            ` : ''}

                            <!-- Variants list -->
                            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
                                ${(p.variants || []).map(v => `
                                    <div style="font-size:0.76rem;background:var(--bg-canvas);border:1px solid var(--border-color);padding:3px 8px;border-radius:6px;display:inline-flex;gap:6px;align-items:center;">
                                        <span class="mono" style="font-weight:600;color:#475569;">${escapeHtml(v.sku || 'SKU')}</span>
                                        <span>${skuSwatch(v)}${escapeHtml(v.label || 'Mặc định')}</span>
                                        ${p.selling_mode === 'quote' ? '' : `<strong style="color:#e11d48;">${formatMoney(v.price)} đ</strong>`}
                                        <span class="muted-text">(Kho: ${v.stock || 0})</span>
                                    </div>
                                `).join('')}
                            </div>

                            <div style="display:flex;justify-content:space-between;align-items:center;border-top:1px dashed var(--border-color);padding-top:10px;gap:8px;flex-wrap:wrap;">
                                <div style="display:flex;gap:6px;align-items:center;">
                                    ${statusVal === 'active' ? `<a href="/saas-ui/shop.html?shop=${encodeURIComponent(STORE_ID)}#${escapeHtml(p.id)}" target="_blank" class="btn btn-ghost btn-xs" style="color:var(--primary-accent);" title="Xem sản phẩm trên cửa hàng"><i class="fa-solid fa-arrow-up-right-from-square"></i> Xem trên cửa hàng</a>` : `<span class="muted-text" style="font-size:0.75rem;"><i class="fa-solid fa-eye-slash"></i> Đang ẩn khỏi cửa hàng</span>`}
                                </div>
                                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                                    <button type="button" class="btn btn-secondary btn-xs" data-com-act="toggle-status" data-idx="${originalIdx}" title="${statusVal === 'active' ? 'Ẩn sản phẩm khỏi cửa hàng' : 'Hiển thị sản phẩm trên cửa hàng'}">
                                        <i class="fa-solid ${toggleIcon}"></i> ${toggleLabel}
                                    </button>
                                    <button type="button" class="btn btn-secondary btn-xs" data-com-act="edit-prod" data-idx="${originalIdx}">
                                        <i class="fa-solid fa-pen"></i> Sửa
                                    </button>
                                    <button type="button" class="btn btn-ghost btn-xs" style="color:#dc2626;" data-com-act="delete-prod" data-idx="${originalIdx}" title="Xóa sản phẩm">
                                        <i class="fa-solid fa-trash"></i>
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            `;
        });

        productsListContainer.innerHTML = html;
        paintSkuSwatches();
    }

    function renderCategoriesList() {
        if (!categoriesListContainer) return;
        if (categories.length === 0) {
            categoriesListContainer.innerHTML = `
                <div class="card" style="grid-column:1/-1;text-align:center;padding:40px 20px;">
                    <i class="fa-solid fa-folder-open" style="font-size:2.5rem;color:var(--text-muted);margin-bottom:12px;"></i>
                    <p>Chưa có danh mục nào. Hãy bấm <strong>"Thêm danh mục mới"</strong> để phân loại sản phẩm.</p>
                </div>
            `;
            return;
        }

        let html = '';
        categories.forEach(c => {
            const prodsInCat = products.filter(p => p.category === c.name);
            html += `
                <div class="card" style="padding:16px;border:1px solid var(--border-color);border-radius:12px;background:#fff;display:flex;flex-direction:column;justify-content:space-between;">
                    <div>
                        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:8px;">
                            <div style="display:flex;align-items:center;gap:10px;">
                                <div style="width:40px;height:40px;border-radius:10px;background:#eff6ff;color:#2563eb;display:flex;align-items:center;justify-content:center;font-size:1.1rem;flex-shrink:0;">
                                    <i class="${escapeHtml(c.icon || 'fa-solid fa-folder')}"></i>
                                </div>
                                <div>
                                    <h4 style="margin:0 0 2px 0;font-size:1rem;font-weight:700;color:var(--text-primary);">${escapeHtml(c.name)}</h4>
                                    <span class="pill" style="font-size:0.7rem;background:#f1f5f9;color:#475569;border:1px solid #cbd5e1;">${prodsInCat.length} sản phẩm</span>
                                </div>
                            </div>
                            <div style="display:flex;gap:4px;">
                                <button type="button" class="btn btn-ghost btn-xs" data-com-act="edit-cat" data-cat-id="${escapeHtml(c.id)}" title="Sửa tên danh mục">
                                    <i class="fa-solid fa-pen"></i>
                                </button>
                                <button type="button" class="btn btn-ghost btn-xs" style="color:#dc2626;" data-com-act="delete-cat" data-cat-id="${escapeHtml(c.id)}" title="Xóa danh mục">
                                    <i class="fa-solid fa-trash"></i>
                                </button>
                            </div>
                        </div>

                        <p style="font-size:0.8rem;color:var(--text-secondary);margin:0 0 12px 0;line-height:1.4;">
                            ${escapeHtml(c.desc || 'Chưa có mô tả cho ngành hàng này.')}
                        </p>

                        <!-- Danh sách sản phẩm thu nhỏ -->
                        <div style="margin-bottom:14px;background:var(--bg-canvas);border-radius:8px;padding:8px;max-height:110px;overflow-y:auto;">
                            ${prodsInCat.length > 0 ? prodsInCat.map(p => `
                                <div style="font-size:0.75rem;padding:3px 0;display:flex;justify-content:space-between;border-bottom:1px solid rgba(0,0,0,0.04);">
                                    <span style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:200px;">• ${escapeHtml(p.name)}</span>
                                    <span class="muted-text mono">${p.variants ? p.variants.length : 1} mẫu</span>
                                </div>
                            `).join('') : '<div class="muted-text" style="font-size:0.75rem;text-align:center;padding:4px 0;">Chưa có sản phẩm nào</div>'}
                        </div>
                    </div>

                    <!-- Nút trọng tâm theo yêu cầu người dùng: "+ Thêm sản phẩm vào danh mục này" -->
                    <div>
                        <button type="button" class="btn btn-primary btn-sm" style="width:100%;font-size:0.8rem;" data-com-act="add-prod-for-cat" data-cat="${escapeHtml(c.name)}">
                            <i class="fa-solid fa-plus"></i> <strong>+ Thêm sản phẩm vào danh mục này</strong>
                        </button>
                    </div>
                </div>
            `;
        });

        categoriesListContainer.innerHTML = html;
    }

    function renderInventoryTable() {
        if (!inventoryTableBody) return;
        let rows = '';
        products.forEach(p => {
            (p.variants || []).forEach(v => {
                const stock = Number(v.stock) || 0;
                const statusHtml = stock > 10 ?
                    '<span class="pill" style="background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;">Dồi dào</span>' :
                    (stock > 0 ? '<span class="pill" style="background:#fffbeb;color:#b45309;border:1px solid #fde68a;">Cảnh báo tồn</span>' :
                    '<span class="pill" style="background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;">Hết hàng</span>');

                rows += `
                    <tr>
                        <td class="mono" style="font-weight:700;">${escapeHtml(v.sku || '')}</td>
                        <td>
                            <strong>${escapeHtml(p.name)}</strong>
                            <div class="muted-text" style="font-size:0.75rem;">Quy cách: ${escapeHtml(v.label || '')} | DM: ${escapeHtml(p.category || '')}</div>
                        </td>
                        <td style="font-weight:700;color:#e11d48;">${formatMoney(v.price)} đ</td>
                        <td style="font-weight:700;font-size:0.95rem;">${stock}</td>
                        <td>${statusHtml}</td>
                        <td style="text-align:right;">
                            <button type="button" class="btn btn-secondary btn-xs" data-com-act="inward-sku" data-sku="${escapeHtml(v.sku)}">
                                <i class="fa-solid fa-boxes-packing"></i> Nhập hàng
                            </button>
                        </td>
                    </tr>
                `;
            });
        });

        inventoryTableBody.innerHTML = rows || '<tr><td colspan="6" style="text-align:center;" class="muted-text">Chưa có dữ liệu tồn kho</td></tr>';
    }

    function renderOrdersTable() {
        if (!ordersTableBody) return;
        try {
            const cached = localStorage.getItem(LS_ORDERS_KEY);
            if (cached) orders = JSON.parse(cached);
        } catch (e) {}

        if (!orders || orders.length === 0) {
            ordersTableBody.innerHTML = '<tr><td colspan="6" style="text-align:center;" class="muted-text">Chưa có đơn đặt hàng nào phát sinh trên website</td></tr>';
            return;
        }

        let rows = '';
        orders.slice().reverse().forEach(o => {
            rows += `
                <tr>
                    <td class="mono" style="font-weight:700;color:var(--primary-accent);">${escapeHtml(o.id || '')}</td>
                    <td>
                        <strong>${escapeHtml(o.customerName || 'Khách lẻ')}</strong>
                        <div class="muted-text" style="font-size:0.75rem;">SĐT: ${escapeHtml(o.customerPhone || '')} | ${escapeHtml(o.customerAddress || '')}</div>
                    </td>
                    <td>
                        <strong>${escapeHtml(o.productName || '')}</strong>
                        <div class="muted-text" style="font-size:0.75rem;">SKU: ${escapeHtml(o.sku || '')} | SL: ${o.quantity || 1}</div>
                    </td>
                    <td style="font-weight:800;color:#e11d48;">${formatMoney(o.totalAmount || 0)} đ</td>
                    <td><span class="pill" style="background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;">${escapeHtml(o.paymentMethod || 'VietQR')}</span></td>
                    <td><span class="pill" style="background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;">${escapeHtml(o.status || 'Chờ xác nhận')}</span></td>
                </tr>
            `;
        });
        ordersTableBody.innerHTML = rows;
    }

    function updateKpis() {
        const elTotalProds = document.getElementById('comTotalProds') || document.getElementById('kpiTotalProds');
        const elTotalSkus = document.getElementById('comTotalSkus') || document.getElementById('kpiTotalCats');
        const elLowStock = document.getElementById('comLowStock') || document.getElementById('kpiLowStock');
        const elOpenOrders = document.getElementById('comOpenOrders') || document.getElementById('kpiInventoryVal');

        let totalSkus = 0;
        let lowStockCount = 0;
        let totalVal = 0;
        products.forEach(p => {
            (p.variants || []).forEach(v => {
                totalSkus++;
                const stock = Number(v.stock) || 0;
                const price = Number(v.price) || 0;
                if (stock <= 5) lowStockCount++;
                totalVal += stock * price;
            });
        });

        if (elTotalProds) elTotalProds.textContent = products.length;
        if (elTotalSkus) elTotalSkus.textContent = totalSkus;
        if (elLowStock) elLowStock.textContent = lowStockCount + ' SKU';
        if (elOpenOrders) elOpenOrders.textContent = (orders || []).length;
    }

    // Modal Actions: Add / Edit Product
    window.openAddProductModalForCategory = function (categoryName) {
        lockedCategoryForNewProd = categoryName || null;
        if (editProdIndex) editProdIndex.value = '-1';
        if (prodModalTitle) {
            prodModalTitle.innerHTML = categoryName ?
                `<i class="fa-solid fa-folder-plus" style="color:var(--primary-accent);margin-right:6px;"></i> Thêm sản phẩm vào danh mục: <strong>${escapeHtml(categoryName)}</strong>` :
                'Thêm sản phẩm mới';
        }

        // Reset inputs
        resetAlbum();
        if (newProdName) newProdName.value = '';
        if (newProdBrand) newProdBrand.value = '';
        if (newProdBadge) newProdBadge.value = '';
        if (newProdDesc) newProdDesc.value = '';
        if (newProdStatus) newProdStatus.value = 'active';
        if (newProdComparePrice) newProdComparePrice.value = '';
        variantRows.replaceChildren();
        appendVariant({ label: 'Tiêu chuẩn', stock: 10 });

        setProductModalMode('listed');
        const newProdPriceDisplay = document.getElementById('newProdPriceDisplay');
        const newProdB2bQuote = document.getElementById('newProdB2bQuote');
        const sectionB2bNote = document.getElementById('sectionB2bNote');
        const newProdB2bNote = document.getElementById('newProdB2bNote');
        const presetSelect = document.getElementById('presetSelect');

        if (newProdPriceDisplay) newProdPriceDisplay.value = '';
        if (newProdB2bQuote) newProdB2bQuote.checked = false;
        if (sectionB2bNote) sectionB2bNote.style.display = 'none';
        if (newProdB2bNote) newProdB2bNote.value = '';
        if (presetSelect) presetSelect.value = '';
        renderDynamicAttrs([]);

        populateCategorySelect();
        const noCatPrompt = document.getElementById('noCategoryPrompt');
        if (noCatPrompt) noCatPrompt.style.display = categories.length === 0 ? 'flex' : 'none';
        if (categoryName && newProdCatSelect) {
            newProdCatSelect.value = categoryName;
            newProdCatSelect.disabled = true;
            if (lockedCatNotice) lockedCatNotice.style.display = 'inline-block';
            if (newProdCat) newProdCat.value = categoryName;
        } else {
            if (newProdCatSelect) newProdCatSelect.disabled = false;
            if (lockedCatNotice) lockedCatNotice.style.display = 'none';
            if (newProdCat) newProdCat.value = '';
        }

        if (prodModal) prodModal.classList.add('open');
    };

    window.editProduct = function (idx) {
        const p = products[idx];
        if (!p) return;
        normalizeProduct(p);
        lockedCategoryForNewProd = null;
        if (editProdIndex) editProdIndex.value = idx;
        if (prodModalTitle) prodModalTitle.textContent = 'Chỉnh sửa sản phẩm: ' + (p.name || '');

        resetAlbum(p);
        if (newProdName) newProdName.value = p.name || '';
        if (newProdBrand) newProdBrand.value = p.brand || '';
        if (newProdBadge) newProdBadge.value = p.badge || '';
        if (newProdDesc) newProdDesc.value = p.desc || '';
        if (newProdStatus) newProdStatus.value = ['active', 'hidden', 'draft'].includes(p.status) ? p.status : 'active';
        if (newProdComparePrice) newProdComparePrice.value = Number(p.compare_price) > 0 ? String(Number(p.compare_price)) : '';

        populateCategorySelect();
        const curCat = p.category || p.category_name || (categories.find(c => c.id === (p.category_id || p.categoryId))?.name) || '';
        if (newProdCatSelect) {
            if (curCat) {
                const exists = Array.from(newProdCatSelect.options).some(opt => opt.value === curCat);
                if (!exists) {
                    const opt = document.createElement('option');
                    opt.value = curCat;
                    opt.textContent = curCat;
                    newProdCatSelect.appendChild(opt);
                }
                newProdCatSelect.value = curCat;
            } else {
                newProdCatSelect.value = '';
            }
            newProdCatSelect.disabled = false;
        }
        if (lockedCatNotice) lockedCatNotice.style.display = 'none';
        if (newProdCat) newProdCat.value = curCat;

        variantRows.replaceChildren();
        const savedVariants = p.variants?.length ? p.variants : [{ sku: p.sku, label: 'Tiêu chuẩn', price: p.price, stock: p.stock }];
        savedVariants.forEach(variant => appendVariant(variant));

        const mode = p.selling_mode === 'quote' ? 'quote' : 'listed';
        setProductModalMode(mode);
        const editPriceDisplay = document.getElementById('newProdPriceDisplay');
        const editB2bQuote = document.getElementById('newProdB2bQuote');
        const editSectionB2bNote = document.getElementById('sectionB2bNote');
        const editB2bNote = document.getElementById('newProdB2bNote');
        const editPresetSelect = document.getElementById('presetSelect');

        if (editPriceDisplay) editPriceDisplay.value = p.price_display_text || '';
        if (editB2bQuote) editB2bQuote.checked = !!p.b2b_quote_enabled;
        if (editSectionB2bNote) editSectionB2bNote.style.display = p.b2b_quote_enabled ? 'block' : 'none';
        if (editB2bNote) editB2bNote.value = p.b2b_quote_note || '';
        if (editPresetSelect) editPresetSelect.value = '';
        renderDynamicAttrs(p.attributes || []);

        if (prodModal) prodModal.classList.add('open');
    };

    window.toggleProductStatus = async function (idx) {
        const p = products[idx];
        if (!p) return;
        const currentStatus = p.status || 'active';
        const nextStatus = currentStatus === 'active' ? 'hidden' : 'active';
        updateSyncStatus('saving', nextStatus === 'hidden' ? 'Đang ẩn sản phẩm...' : 'Đang bật hiển thị sản phẩm...');
        try {
            const res = await fetch(`/api/tenant/products/${encodeURIComponent(p.id)}?storeId=${encodeURIComponent(STORE_ID)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: nextStatus })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.ok) {
                throw new Error(data.message || 'Không thể cập nhật trạng thái sản phẩm.');
            }
            await loadCatalogFromServer();
            updateSyncStatus('synced', nextStatus === 'hidden' ? 'Đã ẩn sản phẩm khỏi cửa hàng' : 'Đã bật hiển thị sản phẩm');
            return;
        } catch (err) {
            console.warn('[Toggle Status Error]', err);
            updateSyncStatus('offline', 'Cập nhật trạng thái thất bại');
            alert(err.message || 'Không thể đổi trạng thái sản phẩm.');
        }
    };

    window.deleteProduct = async function (idx) {
        const p = products[idx];
        if (!p) return;
        if (!confirm(`Bạn có chắc muốn xóa sản phẩm "${p.name}"?`)) return;

        updateSyncStatus('saving', 'Đang xóa sản phẩm...');
        try {
            const res = await fetch(`/api/tenant/products?id=${encodeURIComponent(p.id)}&storeId=${encodeURIComponent(STORE_ID)}`, { method: 'DELETE' });
            const result = await res.json();
            if (!res.ok || !result.ok) throw new Error('Delete failed');
            products = products.filter(item => item.id !== p.id);
            localStorage.setItem(LS_PRODS_KEY, JSON.stringify(products));
            updateSyncStatus('synced', 'Đã xóa sản phẩm trên máy chủ');
            renderAll();
            return;
        } catch (e) {
            console.warn('[Delete Prod Error]', e);
        }

        updateSyncStatus('offline', 'Chưa xóa được trên máy chủ');
        alert('Chưa xác nhận được thao tác xóa. Hãy tải lại danh sách trước khi thử lại.');
    };

    async function saveProductFromModal() {
        if (uploading) return;
        if (prodImageUrl.value.trim() && !addTypedImage()) return;
        const name = (newProdName ? newProdName.value : '').trim();
        if (!name) {
            alert('Vui lòng nhập tên sản phẩm.');
            if (newProdName) newProdName.focus();
            return;
        }

        let cat = '';
        if (newProdCatSelect && !newProdCatSelect.disabled) {
            cat = newProdCatSelect.value;
        } else if (newProdCat) {
            cat = newProdCat.value;
        }
        if (!cat) {
            alert('Vui lòng chọn danh mục cho sản phẩm.');
            return;
        }

        const mode = (document.getElementById('newProdSellingMode')?.value || 'listed');
        let variants;
        try {
            variants = collectVariants(mode);
        } catch (error) {
            alert(error.message);
            return;
        }
        const price = Math.min(...variants.map(v => v.price));
        const stock = variants.reduce((total, v) => total + v.stock, 0);
        const sku = variants[0].sku;

        const priceDisplayText = (document.getElementById('newProdPriceDisplay')?.value || '').trim();
        const b2bQuoteEnabled = document.getElementById('newProdB2bQuote')?.checked ? 1 : 0;
        const b2bQuoteNote = (document.getElementById('newProdB2bNote')?.value || '').trim();
        const dynamicAttrs = getDynamicAttrs();
        const statusVal = (newProdStatus && ['active', 'hidden', 'draft'].includes(newProdStatus.value)) ? newProdStatus.value : 'active';
        const rawCompareStr = (newProdComparePrice ? newProdComparePrice.value : '').trim();
        let comparePrice = 0;
        if (rawCompareStr !== '') {
            comparePrice = Number(rawCompareStr);
            if (!Number.isSafeInteger(comparePrice) || comparePrice < 0) {
                alert('Giá gốc phải là số nguyên không âm (hoặc để trống / 0 nếu không giảm giá).');
                if (newProdComparePrice) newProdComparePrice.focus();
                return;
            }
            if (mode === 'listed' && comparePrice > 0 && !variants.some(v => v.price > 0 && v.price < comparePrice)) {
                alert('Giá gốc phải lớn hơn ít nhất một giá bán quy cách.');
                if (newProdComparePrice) newProdComparePrice.focus();
                return;
            }
        }

        const idx = Number(editProdIndex ? editProdIndex.value : -1);
        const images = album.slice();
        const image = images[0] || '';
        const brand = (newProdBrand ? newProdBrand.value : '').trim();
        const badge = (newProdBadge ? newProdBadge.value : '').trim();
        const desc = (newProdDesc ? newProdDesc.value : '').trim();

        let prodData = null;
        if (idx >= 0 && products[idx]) {
            // Edit existing
            prodData = {
                ...products[idx],
                name,
                category: cat,
                brand,
                badge,
                desc,
                image,
                images,
                price: price,
                compare_price: comparePrice,
                stock: stock,
                sku: sku,
                status: statusVal,
                selling_mode: mode,
                price_display_text: priceDisplayText,
                b2b_quote_enabled: b2bQuoteEnabled,
                b2b_quote_note: b2bQuoteNote,
                attributes: dynamicAttrs,
                variants
            };
        } else {
            // Add new
            const id = 'PRD-' + Date.now().toString().slice(-6);
            prodData = {
                id,
                name,
                category: cat,
                brand,
                badge,
                desc,
                image,
                images,
                price: price,
                compare_price: comparePrice,
                stock: stock,
                sku: sku,
                status: statusVal,
                selling_mode: mode,
                price_display_text: priceDisplayText,
                b2b_quote_enabled: b2bQuoteEnabled,
                b2b_quote_note: b2bQuoteNote,
                attributes: dynamicAttrs,
                variants
            };
        }

        updateSyncStatus('saving', 'Đang lưu sản phẩm lên máy chủ...');

        const targetCat = categories.find(c => c.name === cat || c.id === cat);
        const resolvedCatId = targetCat ? targetCat.id : (cat.startsWith('cat') ? cat : null);
        let serverErrorMsg = '';
        try {
            const res = await fetch('/api/tenant/products?storeId=' + encodeURIComponent(STORE_ID), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...prodData,
                    price,
                    compare_price: comparePrice,
                    stock,
                    sku,
                    status: statusVal,
                    selling_mode: mode,
                    price_display_text: priceDisplayText,
                    b2b_quote_enabled: b2bQuoteEnabled,
                    b2b_quote_note: b2bQuoteNote,
                    attributes: dynamicAttrs,
                    category: cat,
                    categoryName: cat,
                    category_id: resolvedCatId,
                    categoryId: resolvedCatId,
                    storeId: STORE_ID,
                    product: prodData
                })
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.ok) {
                if (idx >= 0) {
                    products[idx] = prodData;
                } else {
                    products.unshift(prodData);
                }
                localStorage.setItem(LS_PRODS_KEY, JSON.stringify(products));
                await loadCatalogFromServer();
                updateSyncStatus('synced', 'Đã lưu sản phẩm lên máy chủ');
                closeModals();
                return;
            }
            serverErrorMsg = data.message || '';
        } catch (e) {
            console.warn('[Save Prod API]', e);
        }

        updateSyncStatus('offline', 'Chưa lưu được trên máy chủ');
        alert(serverErrorMsg || 'Máy chủ chưa xác nhận thay đổi. Nội dung vẫn còn trong cửa sổ chỉnh sửa.');
    }

    // Category Modal Actions
    window.openAddCategoryModal = function () {
        if (editCatId) editCatId.value = '';
        if (catModalTitle) catModalTitle.innerHTML = '<i class="fa-solid fa-folder-plus" style="color:var(--primary-accent);margin-right:6px;"></i> Thêm danh mục ngành hàng';
        if (catNameInput) catNameInput.value = '';
        if (catIconInput) catIconInput.value = 'fa-solid fa-folder';
        if (catOrderInput) catOrderInput.value = (categories.length + 1);
        if (catDescInput) catDescInput.value = '';
        if (catModal) catModal.classList.add('open');
    };

    window.openEditCategoryModal = function (catId) {
        const c = categories.find(item => item.id === catId);
        if (!c) return;
        if (editCatId) editCatId.value = c.id;
        if (catModalTitle) catModalTitle.innerHTML = '<i class="fa-solid fa-pen-to-square" style="color:var(--primary-accent);margin-right:6px;"></i> Chỉnh sửa danh mục: ' + escapeHtml(c.name);
        if (catNameInput) catNameInput.value = c.name || '';
        if (catIconInput) catIconInput.value = c.icon || 'fa-solid fa-folder';
        if (catOrderInput) catOrderInput.value = c.sortOrder || 1;
        if (catDescInput) catDescInput.value = c.desc || '';
        if (catModal) catModal.classList.add('open');
    };

    window.deleteCategory = async function (catId) {
        const c = categories.find(item => item.id === catId);
        if (!c) return;
        const count = products.filter(p => p.category === c.name).length;
        if (count > 0) {
            if (!confirm(`Danh mục "${c.name}" đang có ${count} sản phẩm. Xóa danh mục này sẽ chuyển các sản phẩm sang "Chưa phân loại". Bạn có chắc muốn xóa?`)) {
                return;
            }
        } else {
            if (!confirm(`Bạn có chắc muốn xóa danh mục "${c.name}"?`)) return;
        }

        updateSyncStatus('saving', 'Đang xóa danh mục...');
        try {
            const res = await fetch(`/api/tenant/categories?id=${encodeURIComponent(catId)}&storeId=${encodeURIComponent(STORE_ID)}`, {
                method: 'DELETE'
            });
            if (res.ok) {
                categories = categories.filter(item => item.id !== catId);
                // Cập nhật sản phẩm liên quan
                products.forEach(p => {
                    if (p.category === c.name) p.category = 'Chưa phân loại';
                });
                localStorage.setItem(LS_CATS_KEY, JSON.stringify(categories));
                localStorage.setItem(LS_PRODS_KEY, JSON.stringify(products));
                updateSyncStatus('synced', 'Đã xóa danh mục trên máy chủ');
                renderAll();
                return;
            }
        } catch (e) {
            console.warn('[Delete Cat Error]', e);
        }

        // Fallback local
        categories = categories.filter(item => item.id !== catId);
        localStorage.setItem(LS_CATS_KEY, JSON.stringify(categories));
        updateSyncStatus('offline', 'Đã xóa danh mục cục bộ');
        renderAll();
    };

    async function saveCategoryFromModal() {
        const name = (catNameInput ? catNameInput.value : '').trim();
        if (!name) {
            alert('Vui lòng nhập tên danh mục.');
            if (catNameInput) catNameInput.focus();
            return;
        }

        const id = (editCatId ? editCatId.value : '').trim() || ('cat_' + Date.now().toString().slice(-6));
        const icon = (catIconInput ? catIconInput.value : '').trim() || 'fa-solid fa-folder';
        const sortOrder = Number(catOrderInput ? catOrderInput.value : 1) || 1;
        const desc = (catDescInput ? catDescInput.value : '').trim();

        const catData = { id, name, icon, sortOrder, desc };

        updateSyncStatus('saving', 'Đang lưu danh mục lên máy chủ...');
        try {
            const res = await fetch('/api/tenant/categories', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ storeId: STORE_ID, ...catData, category: catData })
            });
            if (res.ok) {
                const data = await res.json();
                if (data.ok) {
                    const existingIdx = categories.findIndex(c => c.id === id);
                    if (existingIdx >= 0) {
                        const oldName = categories[existingIdx].name;
                        categories[existingIdx] = catData;
                        // Đổi tên danh mục trong các sản phẩm
                        if (oldName !== name) {
                            products.forEach(p => {
                                if (p.category === oldName) p.category = name;
                            });
                            localStorage.setItem(LS_PRODS_KEY, JSON.stringify(products));
                        }
                    } else {
                        categories.push(catData);
                    }
                    localStorage.setItem(LS_CATS_KEY, JSON.stringify(categories));
                    updateSyncStatus('synced', 'Đã lưu danh mục lên máy chủ');
                    closeModals();
                    renderAll();
                    return;
                }
            }
        } catch (e) {
            console.warn('[Save Cat Error]', e);
        }

        // Fallback local
        const existingIdx = categories.findIndex(c => c.id === id);
        if (existingIdx >= 0) {
            categories[existingIdx] = catData;
        } else {
            categories.push(catData);
        }
        localStorage.setItem(LS_CATS_KEY, JSON.stringify(categories));
        updateSyncStatus('offline', 'Đã lưu danh mục cục bộ');
        closeModals();
        renderAll();
    }

    // Reset Catalog to Default Preset (Tenant-aware)
    window.resetTenantCatalog = async function () {
        const sName = (STORE_ID === 'thao-rita') ? 'SDVICO – Thảo Rita' : (STORE_ID === 'shophongto' ? 'Shop Hồng Tỏ' : STORE_ID);
        if (!confirm(`Khôi phục danh mục và sản phẩm mẫu chuẩn của ${sName} trên máy chủ? Toàn bộ sản phẩm và danh mục hiện tại của cửa hàng sẽ bị xóa và thay bằng bộ mẫu.`)) {
            return;
        }
        updateSyncStatus('saving', 'Đang khôi phục catalog chuẩn...');
        try {
            const res = await fetch('/api/tenant/catalog/reset', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ storeId: STORE_ID })
            });
            if (!res.ok) {
                const result = await res.json().catch(() => ({}));
                throw new Error(result.message || 'Máy chủ từ chối khôi phục danh mục.');
            }
            await loadCatalogFromServer();
            alert(`Đã khôi phục bộ sản phẩm mẫu của ${sName}.`);
        } catch (error) {
            updateSyncStatus('offline', 'Chưa xác nhận khôi phục');
            alert(error.message || 'Chưa thể xác nhận kết quả. Hãy tải lại danh mục để kiểm tra.');
        }
    };
    window.resetHongToCatalog = window.resetTenantCatalog;

    // Quick Add Category prompt
    function quickAddCategory() {
        const name = prompt('Nhập tên danh mục ngành hàng mới:');
        if (!name || !name.trim()) return;
        const cleanName = name.trim();
        const id = 'cat_' + Date.now().toString().slice(-6);
        const newCat = { id, name: cleanName, icon: 'fa-solid fa-folder', sortOrder: categories.length + 1, desc: '' };

        fetch('/api/tenant/categories', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ storeId: STORE_ID, ...newCat, category: newCat })
        }).then(r => r.json()).then(data => {
            const addedCat = data && data.ok ? { ...newCat, id: data.id || newCat.id } : newCat;
            if (!categories.some(c => c.id === addedCat.id || c.name === addedCat.name)) {
                categories.push(addedCat);
            }
            localStorage.setItem(LS_CATS_KEY, JSON.stringify(categories));
            populateCategorySelect();
            if (newProdCatSelect) newProdCatSelect.value = cleanName;
            renderCategoryChips();
            renderCategoriesList();
        }).catch(err => {
            if (!categories.some(c => c.id === newCat.id || c.name === newCat.name)) {
                categories.push(newCat);
            }
            localStorage.setItem(LS_CATS_KEY, JSON.stringify(categories));
            populateCategorySelect();
            if (newProdCatSelect) newProdCatSelect.value = cleanName;
            renderCategoryChips();
            renderCategoriesList();
        });
    }

    // Stock Inward
    window.openInwardForSku = function (targetSku) {
        if (!stockInwardSkuSelect) return;
        let opts = '';
        products.forEach(p => {
            (p.variants || []).forEach(v => {
                opts += `<option value="${escapeHtml(v.sku)}" ${v.sku === targetSku ? 'selected' : ''}>[${escapeHtml(v.sku)}] ${escapeHtml(p.name)} - ${escapeHtml(v.label || '')} (Hiện có: ${v.stock || 0})</option>`;
            });
        });
        stockInwardSkuSelect.innerHTML = opts;
        if (stockInwardQty) stockInwardQty.value = '10';
        if (stockInwardNote) stockInwardNote.value = 'Nhập lô hàng mới';
        if (stockInwardModal) stockInwardModal.classList.add('open');
    };

    async function saveStockInward() {
        const sku = stockInwardSkuSelect ? stockInwardSkuSelect.value : '';
        const qty = Number(stockInwardQty ? stockInwardQty.value : 0) || 0;
        const note = stockInwardNote ? stockInwardNote.value.trim() : 'Nhập lô hàng mới';
        if (!sku || qty <= 0) {
            alert('Vui lòng chọn SKU và số lượng nhập hợp lệ.');
            return;
        }

        const idempotencyKey = 'inflow-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
        updateSyncStatus('saving', 'Đang ghi sổ nhập kho...');

        try {
            const res = await fetch('/api/tenant/inventory/inflow', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    storeId: STORE_ID,
                    sku: sku,
                    qty: qty,
                    unit_cost_vnd: 0,
                    idempotency_key: idempotencyKey,
                    note: note
                })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.message || data.error || 'Lỗi nhập kho');

            updateSyncStatus('synced', 'Đã ghi sổ nhập kho thành công');
            closeModals();
            await loadCatalogFromServer();
        } catch (err) {
            console.warn('[Inflow] Server inflow failed, falling back:', err);
            updateSyncStatus('error', err.message);
            alert('Lỗi nhập kho: ' + err.message);
        }
    }

    function getDefaultThumb() {
        return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#f1f5f9"/><path d="M12 47l14-17 10 12 7-8 10 13z" fill="#94a3b8"/><circle cx="43" cy="21" r="5" fill="#94a3b8"/></svg>');

    }

    document.addEventListener('error', event => {
        const img = event.target;
        if (img instanceof HTMLImageElement && img.matches('#albumRows img, img[data-com-act="edit-prod"], .media-pick-item img') && img.src !== getDefaultThumb()) img.src = getDefaultThumb();
    }, true);

    // Image Picker from Media Hub
    const SHOP_MEDIA_LIBRARIES = {
        'shophongto': [
            { name: 'Lancôme Trésor', url: '/saas-ui/assets/images/shophongto/lancome-tresor.png' },
            { name: 'Elizabeth Arden White Tea', url: '/saas-ui/assets/images/shophongto/elizabeth-arden-white-tea.png' },
            { name: 'Hộp yến sào đỏ ánh kim', url: '/saas-ui/assets/images/shophongto/hop-qua-tet-yen-sao-do-anh-kim.png' },
            { name: 'Hộp quà Tết hoa xanh', url: '/saas-ui/assets/images/shophongto/hop-qua-tet-tron-hoa-xanh.png' },
            { name: 'Hộp quà Tết hoa đỏ', url: '/saas-ui/assets/images/shophongto/hop-qua-tet-tron-hoa-do.png' },
            { name: 'Bộ sưu tập Tết 2026', url: '/saas-ui/assets/images/shophongto/bo-suu-tap-qua-tet-2026.png' }
        ],
        'thao-rita': [
            { name: 'Thuraya Marine Star MNB-01', url: '/saas-ui/demos/sdvico/images/thuraya-mnb01.jpg' },
            { name: 'GSHT Viettel S-Tracking VMS', url: '/saas-ui/demos/sdvico/images/viettel-s-tracking.jpg' },
            { name: 'Điện thoại vệ tinh Thuraya XT-Pro', url: '/saas-ui/demos/sdvico/images/thuraya-xt-pro.jpg' },
            { name: 'Máy lọc nước biển SEA-40 (RO 40L/h)', url: '/saas-ui/demos/sdvico/images/sea-40.jpg' },
            { name: 'Thiết bị lọc dầu tách nước SF-50', url: '/saas-ui/demos/sdvico/images/sf-50.jpg' }
        ]
    };

    function productAlbum(product = {}) {
        const urls = Array.isArray(product.images) ? product.images : [product.image];
        return [...new Set(urls.filter(url => typeof url === 'string' && url.trim()))];
    }

    function renderAlbum() {
        for (const select of variantRows.querySelectorAll('[data-field="image"]')) setImageChoices(select, select.value);
        const rows = document.getElementById('albumRows');
        rows.replaceChildren();
        document.getElementById('albumCount').textContent = '(' + album.length + '/8)';
        document.getElementById('clearProdImage').disabled = uploading || !album.length;
        album.forEach((url, i) => {
            const tile = document.createElement('div');
            const img = document.createElement('img');
            img.alt = i ? 'Ảnh ' + (i + 1) : 'Ảnh chính';
            img.src = url;
            img.style.cssText = 'width:100%;height:84px;object-fit:contain';
            const primary = document.createElement('button');
            primary.type = 'button';
            primary.className = 'btn btn-ghost btn-xs';
            primary.textContent = i ? 'Đặt làm chính' : 'Ảnh chính';
            primary.disabled = uploading || i === 0;
            primary.onclick = () => { album.splice(i, 1); album.unshift(url); renderAlbum(); };
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'btn btn-ghost btn-xs';
            remove.textContent = 'Gỡ';
            remove.setAttribute('aria-label', 'Gỡ ảnh ' + (i + 1));
            remove.disabled = uploading;
            remove.onclick = () => { album.splice(i, 1); renderAlbum(); };
            tile.append(img, primary, remove);
            rows.append(tile);
        });
    }

    function resetAlbum(product) {
        album = productAlbum(product);
        prodImageUrl.value = '';
        prodImageFileInput.value = '';
        albumStatus.textContent = '';
        renderAlbum();
    }

    function addAlbumImage(url) {
        if (album.includes(url)) throw new Error('Ảnh đã có trong album.');
        if (album.length >= 8) throw new Error('Mỗi sản phẩm có tối đa 8 ảnh.');
        album.push(url);
        renderAlbum();
    }

    function addTypedImage() {
        try {
            const raw = prodImageUrl.value.trim();
            const parsed = new URL(raw, location.origin);
            if (!(raw.startsWith('/') && !raw.startsWith('//') && parsed.origin === location.origin) && !/^https:\/\//i.test(raw)) throw new Error('Hãy dùng đường dẫn nội bộ hoặc HTTPS.');
            if (parsed.username || parsed.password) throw new Error('Đường dẫn ảnh không hợp lệ.');
            addAlbumImage(parsed.origin === location.origin ? parsed.pathname + parsed.search : parsed.href);
            prodImageUrl.value = '';
            albumStatus.textContent = '';
            return true;
        } catch (error) {
            albumStatus.textContent = error.message;
            prodImageUrl.focus();
            return false;
        }
    }

    async function mediaRequest(path, options = {}) {
        const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...options });
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error(data.message || data.error?.message || 'Yêu cầu thư viện ảnh thất bại (' + response.status + ').');
        return data;
    }

    async function checkMediaTenant() {
        const session = await mediaRequest('/api/auth/me');
        if (session.user?.storeId !== STORE_ID) throw new Error('Phiên đăng nhập không thuộc shop đang sửa. Hãy đăng nhập đúng shop.');
    }

    function renderPicker() {
        const includeSamples = document.getElementById('showSampleMedia').checked;
        const group = document.getElementById('sampleMediaGroup');
        group.hidden = !includeSamples;
        const samples = includeSamples ? (SHOP_MEDIA_LIBRARIES[group.value] || []) : [];
        const options = [...tenantMedia, ...products.flatMap(product => productAlbum(product).map(url => ({url, name: product.name})))];
        const seen = new Set();
        mediaPickerGrid.replaceChildren();
        for (const [items, prefix] of [[options, ''], [samples, 'Mẫu · ']]) {
            for (const item of items) {
                if (!item.url || seen.has(item.url)) continue;
                seen.add(item.url);
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'media-pick-item';
                button.dataset.comAct = 'select-media-url';
                button.dataset.url = item.url;
                const img = document.createElement('img');
                img.src = item.url;
                img.alt = '';
                const label = document.createElement('span');
                label.textContent = prefix + (item.title || item.name || 'Ảnh của shop');
                button.append(img, label);
                mediaPickerGrid.append(button);
            }
        }
        if (!seen.size) mediaPickerGrid.textContent = 'Chưa có ảnh. Chọn “Tải ảnh từ máy” để thêm ảnh cho shop.';
    }

    async function openMediaPicker() {
        const req = ++pickerRequest;
        tenantMedia = [];
        const status = document.getElementById('pickerStatus');
        status.textContent = 'Đang tải ảnh của shop…';
        document.getElementById('showSampleMedia').checked = false;
        document.getElementById('sampleMediaGroup').value = Object.hasOwn(SHOP_MEDIA_LIBRARIES, STORE_ID) ? STORE_ID : '';
        renderPicker();
        mediaPickerModal.classList.add('open');
        try {
            await checkMediaTenant();
            const result = await mediaRequest('/api/media');
            if (req !== pickerRequest) return;
            tenantMedia = result.items || [];
            status.textContent = '';
            renderPicker();
        } catch (error) {
            if (req === pickerRequest) status.textContent = error.message;
        }
    }

    window.selectMediaImage = function (url) {
        try {
            addAlbumImage(url);
            albumStatus.textContent = '';
            mediaPickerModal.classList.remove('open');
        } catch (error) { document.getElementById('pickerStatus').textContent = error.message; }
    };

    async function prepareUpload(file) {
        const img = new Image();
        const objectUrl = URL.createObjectURL(file);
        try {
            img.src = objectUrl;
            await img.decode();
            let blob = file;
            const max = 3 * 1024 * 1024;
            const longest = Math.max(img.naturalWidth, img.naturalHeight);
            if (longest > 1200 || blob.size > max || !['image/jpeg','image/png','image/webp'].includes(file.type)) {
                const scale = Math.min(1, 1200 / longest);
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
                canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
                canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.85));
            }
            if (!blob || blob.size > max) throw new Error('Ảnh sau nén vượt giới hạn 3 MiB hoặc không đọc được.');
            return await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(new Error('Không đọc được tệp ảnh.'));
                reader.readAsDataURL(blob);
            });
        } finally { URL.revokeObjectURL(objectUrl); }
    }

    async function handleLocalImageUpload(event) {
        const files = Array.from(event.target.files || []);
        event.target.value = '';
        if (!files.length || uploading) return;
        if (files.length + album.length > 8) {
            albumStatus.textContent = 'Mỗi sản phẩm có tối đa 8 ảnh. Hãy chọn ít tệp hơn.';
            return;
        }
        uploading = true;
        const controls = [...document.querySelectorAll('#prodModal [data-com-act="save-prod"], #prodModal [data-com-act="close-modal"], #albumUpload, #btnPickFromMediaHub, #addImageUrl, #prodImageUrl')];
        controls.forEach(control => { control.disabled = true; });
        renderAlbum();
        const messages = [];
        try {
            await checkMediaTenant();
            for (const file of files) {
                albumStatus.textContent = [...messages, 'Đang tải ' + file.name + '…'].join('\n');
                try {
                    const dataBase64 = await prepareUpload(file);
                    const body = JSON.stringify({title: file.name.slice(0,140), slot: 'gallery', dataBase64});
                    if (new Blob([body]).size > 4500000) throw new Error('Tệp gửi vượt giới hạn.');
                    const result = await mediaRequest('/api/media', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
                    if (!result.item?.url) throw new Error('Máy chủ chưa trả đường dẫn ảnh.');
                    addAlbumImage(result.item.url);
                    messages.push(file.name + ' · đã tải');
                } catch (error) { messages.push(file.name + ' · lỗi: ' + error.message); }
            }
        } catch (error) { messages.push(error.message); }
        finally {
            uploading = false;
            controls.forEach(control => { control.disabled = false; });
            albumStatus.textContent = messages.join('\n');
            renderAlbum();
        }
    }

    function closeModals() {
        if (uploading) return;
        document.querySelectorAll('.modal-backdrop').forEach(m => m.classList.remove('open'));
        if (newProdCatSelect) newProdCatSelect.disabled = false;
        if (lockedCatNotice) lockedCatNotice.style.display = 'none';
    }

    function escapeHtml(str) {
        if (!str) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatMoney(n) {
        return (Number(n) || 0).toLocaleString('vi-VN');
    }

    async function loadQuotesList() {
        const tbody = document.getElementById('quotesTableBody');
        if (!tbody) return;
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--text-muted);"><i class="fa-solid fa-spinner fa-spin"></i> Đang tải danh sách yêu cầu báo giá...</td></tr>';
        try {
            const res = await fetch('/api/tenant/b2b-quotes?storeId=' + encodeURIComponent(STORE_ID));
            if (res.status === 401) {
                tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--text-muted);"><i class="fa-solid fa-lock" style="color:#f59e0b;margin-right:6px;"></i> Vui lòng <a href="/saas-ui/auth.html" style="color:var(--primary-accent);font-weight:700;">Đăng nhập quản trị</a> để xem danh sách yêu cầu báo giá B2B.</td></tr>';
                return;
            }
            if (res.ok) {
                const data = await res.json();
                const quotes = data.quotes || [];
                if (quotes.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:32px;color:var(--text-muted);"><i class="fa-solid fa-file-invoice" style="font-size:2rem;color:#cbd5e1;margin-bottom:8px;display:block;"></i>Chưa có yêu cầu báo giá nào từ khách hàng.</td></tr>';
                    return;
                }
                tbody.innerHTML = quotes.map(q => {
                    const statusBadge = q.status === 'NEW' ?
                        '<span class="pill" style="background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;font-weight:700;"><i class="fa-solid fa-clock"></i> Mới nhận</span>' :
                        (q.status === 'CONTACTED' ?
                        '<span class="pill" style="background:#fffbeb;color:#b45309;border:1px solid #fde68a;"><i class="fa-solid fa-phone"></i> Đã liên hệ</span>' :
                        (q.status === 'COMPLETED' ?
                        '<span class="pill" style="background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;"><i class="fa-solid fa-check"></i> Đã chốt đơn</span>' :
                        `<span class="pill" style="background:#f1f5f9;color:#64748b;">${escapeHtml(q.status)}</span>`));

                    return `
                        <tr style="border-bottom:1px solid var(--border-color,#e2e8f0);">
                            <td style="padding:10px 12px;font-family:monospace;font-weight:700;font-size:0.8rem;">${escapeHtml(q.id)}</td>
                            <td style="padding:10px 12px;">
                                <div style="font-weight:700;">${escapeHtml(q.customer_name)}</div>
                                <div style="font-size:0.75rem;color:var(--primary-accent);"><i class="fa-solid fa-phone"></i> ${escapeHtml(q.customer_phone)}</div>
                                ${q.organization_name ? `<div style="font-size:0.75rem;color:var(--text-muted);"><i class="fa-solid fa-building"></i> ${escapeHtml(q.organization_name)}</div>` : ''}
                            </td>
                            <td style="padding:10px 12px;font-weight:600;">${escapeHtml(q.product_name || 'Yêu cầu chung')}</td>
                            <td style="padding:10px 12px;text-align:center;font-weight:700;">${q.quantity || 1}</td>
                            <td style="padding:10px 12px;text-align:center;">
                                ${q.need_vat ? '<span class="pill" style="background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;font-size:0.7rem;">Có VAT</span>' : '<span style="color:var(--text-muted);font-size:0.75rem;">Không</span>'}
                            </td>
                            <td style="padding:10px 12px;font-size:0.8rem;max-width:240px;color:var(--text-secondary);">${escapeHtml(q.notes || '—')}</td>
                            <td style="padding:10px 12px;text-align:center;">${statusBadge}</td>
                            <td style="padding:10px 12px;text-align:right;white-space:nowrap;">
                                <button type="button" class="btn btn-secondary btn-xs" data-quote-act="status" data-id="${escapeHtml(q.id)}" data-status="CONTACTED" title="Đã gọi điện tư vấn">
                                    <i class="fa-solid fa-phone"></i>
                                </button>
                                <button type="button" class="btn btn-primary btn-xs" data-quote-act="status" data-id="${escapeHtml(q.id)}" data-status="COMPLETED" title="Đã gửi báo giá / chốt hợp đồng">
                                    <i class="fa-solid fa-check"></i>
                                </button>
                            </td>
                        </tr>
                    `;
                }).join('');
            }
        } catch (e) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:24px;color:#dc2626;">Lỗi tải dữ liệu báo giá.</td></tr>';
        }
    }

    // Setup Event Listeners
    function setupEvents() {
        // Event delegation for CSP-compliant category chips
        if (categoryChipsContainer) {
            categoryChipsContainer.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-com-act="filter-cat"]');
                if (btn) {
                    const cat = btn.getAttribute('data-cat') || 'all';
                    window.filterByCategory(cat);
                }
            });
        }

        // Status filter chips
        if (prodStatusFilterBar) {
            prodStatusFilterBar.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-status-filter]');
                if (!btn) return;
                activeStatusFilter = btn.getAttribute('data-status-filter') || 'all';
                renderStatusFilterBar();
                renderProductsList();
            });
        }

        // Event delegation for CSP-compliant product list actions
        if (productsListContainer) {
            productsListContainer.addEventListener('click', (e) => {
                const toggleEl = e.target.closest('[data-com-act="toggle-status"]');
                if (toggleEl) {
                    const idx = parseInt(toggleEl.getAttribute('data-idx'), 10);
                    if (!isNaN(idx)) window.toggleProductStatus(idx);
                    return;
                }
                const editEl = e.target.closest('[data-com-act="edit-prod"]');
                if (editEl) {
                    const idx = parseInt(editEl.getAttribute('data-idx'), 10);
                    if (!isNaN(idx)) window.editProduct(idx);
                    return;
                }
                const delEl = e.target.closest('[data-com-act="delete-prod"]');
                if (delEl) {
                    const idx = parseInt(delEl.getAttribute('data-idx'), 10);
                    if (!isNaN(idx)) window.deleteProduct(idx);
                    return;
                }
                const emptyCreate = e.target.closest('[data-com-act="create-prod-in-active-cat"]');
                if (emptyCreate) {
                    window.openAddProductModalForCategory(activeCategoryFilter !== 'all' ? activeCategoryFilter : '');
                    return;
                }
            });
        }

        // Event delegation for CSP-compliant categories list actions
        if (categoriesListContainer) {
            categoriesListContainer.addEventListener('click', (e) => {
                const editCat = e.target.closest('[data-com-act="edit-cat"]');
                if (editCat) {
                    window.openEditCategoryModal(editCat.getAttribute('data-cat-id'));
                    return;
                }
                const delCat = e.target.closest('[data-com-act="delete-cat"]');
                if (delCat) {
                    window.deleteCategory(delCat.getAttribute('data-cat-id'));
                    return;
                }
                const addInCat = e.target.closest('[data-com-act="add-prod-for-cat"]');
                if (addInCat) {
                    window.openAddProductModalForCategory(addInCat.getAttribute('data-cat'));
                    return;
                }
            });
        }

        // Event delegation for inventory table
        if (inventoryTableBody) {
            inventoryTableBody.addEventListener('click', (e) => {
                const inwardBtn = e.target.closest('[data-com-act="inward-sku"]');
                if (inwardBtn) {
                    window.openInwardForSku(inwardBtn.getAttribute('data-sku') || '');
                }
            });
        }

        // Event delegation for media picker
        if (mediaPickerGrid) {
            mediaPickerGrid.addEventListener('click', (e) => {
                const item = e.target.closest('[data-com-act="select-media-url"]');
                if (item) {
                    window.selectMediaImage(item.getAttribute('data-url') || '');
                }
            });
        }

        // Reset catalog button
        const btnResetCatalog = document.getElementById('btnResetCatalog');
        if (btnResetCatalog) {
            btnResetCatalog.addEventListener('click', window.resetHongToCatalog);
        }

        // Manage category link
        const btnManageCatLink = document.getElementById('btnManageCatLink');
        if (btnManageCatLink) {
            btnManageCatLink.addEventListener('click', () => {
                const catTab = document.querySelector('[data-com-tab="categories"]');
                if (catTab) catTab.click();
            });
        }

        // Search filter
        if (prodSearchInput) {
            prodSearchInput.addEventListener('input', renderProductsList);
        }

        // Add Product button in header
        const btnAddProd = document.getElementById('btnAddProd');
        if (btnAddProd) {
            btnAddProd.addEventListener('click', () => window.openAddProductModalForCategory(''));
        }

        // Add Product in Category button
        const btnAddProdInCat = document.getElementById('btnAddProdInCat');
        if (btnAddProdInCat) {
            btnAddProdInCat.addEventListener('click', () => {
                window.openAddProductModalForCategory(activeCategoryFilter !== 'all' ? activeCategoryFilter : '');
            });
        }

        // Open Add Category modal
        const btnOpenAddCategoryModal = document.getElementById('btnOpenAddCategoryModal');
        if (btnOpenAddCategoryModal) {
            btnOpenAddCategoryModal.addEventListener('click', window.openAddCategoryModal);
        }

        // Quick add category
        const btnQuickAddCat = document.getElementById('btnQuickAddCat');
        if (btnQuickAddCat) {
            btnQuickAddCat.addEventListener('click', quickAddCategory);
        }

        // Category Modal buttons
        const btnSaveCatModal = document.getElementById('btnSaveCatModal');
        if (btnSaveCatModal) btnSaveCatModal.addEventListener('click', saveCategoryFromModal);

        const btnCancelCatModal = document.getElementById('btnCancelCatModal');
        if (btnCancelCatModal) btnCancelCatModal.addEventListener('click', closeModals);

        const btnCloseCatModal = document.getElementById('btnCloseCatModal');
        if (btnCloseCatModal) btnCloseCatModal.addEventListener('click', closeModals);

        // Product Modal buttons
        document.querySelectorAll('[data-com-act="close-modal"]').forEach(btn => {
            btn.addEventListener('click', closeModals);
        });
        document.querySelectorAll('[data-com-act="save-prod"]').forEach(btn => {
            btn.addEventListener('click', saveProductFromModal);
        });

        // Stock Modal buttons
        const btnOpenStockInward = document.getElementById('btnOpenStockInward');
        if (btnOpenStockInward) {
            btnOpenStockInward.addEventListener('click', () => window.openInwardForSku(''));
        }
        document.querySelectorAll('[data-com-act="open-stock-modal"]').forEach(btn => {
            btn.addEventListener('click', () => window.openInwardForSku(''));
        });
        document.querySelectorAll('[data-com-act="close-stock-modal"]').forEach(btn => {
            btn.addEventListener('click', closeModals);
        });
        const btnSaveStockInward = document.getElementById('btnSaveStockInward');
        if (btnSaveStockInward) btnSaveStockInward.addEventListener('click', saveStockInward);

        // Media Picker
        const btnPickFromMediaHub = document.getElementById('btnPickFromMediaHub');
        if (btnPickFromMediaHub) btnPickFromMediaHub.addEventListener('click', openMediaPicker);

        if (prodImageFileInput) {
            prodImageFileInput.addEventListener('change', handleLocalImageUpload);
        }
        document.getElementById('clearProdImage').onclick = () => resetAlbum();
        document.getElementById('albumUpload').onclick = () => prodImageFileInput.click();
        document.getElementById('pickerUpload').onclick = () => { mediaPickerModal.classList.remove('open'); prodImageFileInput.click(); };
        document.getElementById('addImageUrl').onclick = addTypedImage;
        document.getElementById('showSampleMedia').onchange = renderPicker;
        document.getElementById('sampleMediaGroup').onchange = renderPicker;
        document.querySelector('[data-com-act="close-media-picker"]').onclick = () => mediaPickerModal.classList.remove('open');

        // Sync Hong To sample button
        const btnSyncHongToProds = document.getElementById('btnSyncHongToProds');
        if (btnSyncHongToProds) {
            btnSyncHongToProds.addEventListener('click', window.resetHongToCatalog);
        }

        // Mode switchers
        const btnModeListed = document.getElementById('btnModeListed');
        const btnModeQuote = document.getElementById('btnModeQuote');
        if (btnModeListed) btnModeListed.addEventListener('click', () => setProductModalMode('listed'));
        if (btnModeQuote) btnModeQuote.addEventListener('click', () => setProductModalMode('quote'));

        // B2B checkbox
        const newProdB2bQuote = document.getElementById('newProdB2bQuote');
        const sectionB2bNote = document.getElementById('sectionB2bNote');
        if (newProdB2bQuote && sectionB2bNote) {
            newProdB2bQuote.addEventListener('change', () => {
                sectionB2bNote.style.display = newProdB2bQuote.checked ? 'block' : 'none';
            });
        }

        // Dynamic Attributes & Presets
        const presetSelect = document.getElementById('presetSelect');
        if (presetSelect) {
            presetSelect.addEventListener('change', (e) => {
                const val = e.target.value;
                if (val && ATTRIBUTE_PRESETS[val]) {
                    renderDynamicAttrs(ATTRIBUTE_PRESETS[val]);
                }
            });
        }
        const btnAddDynamicAttr = document.getElementById('btnAddDynamicAttr');
        if (btnAddDynamicAttr) {
            btnAddDynamicAttr.addEventListener('click', () => {
                const current = getDynamicAttrs();
                current.push({ key: '', value: '' });
                renderDynamicAttrs(current);
            });
        }
        const dynamicAttrsList = document.getElementById('dynamicAttrsList');
        if (dynamicAttrsList) {
            dynamicAttrsList.addEventListener('click', (e) => {
                const delBtn = e.target.closest('[data-com-act="remove-attr-row"]');
                if (delBtn) {
                    const row = delBtn.closest('div[style*="display:flex"]');
                    if (row) row.remove();
                }
            });
        }

        // B2B Quotes tab events
        const btnRefreshQuotes = document.getElementById('btnRefreshQuotes');
        if (btnRefreshQuotes) btnRefreshQuotes.addEventListener('click', loadQuotesList);

        const quotesTableBody = document.getElementById('quotesTableBody');
        if (quotesTableBody) {
            quotesTableBody.addEventListener('click', async (e) => {
                const actBtn = e.target.closest('[data-quote-act="status"]');
                if (actBtn) {
                    const id = actBtn.getAttribute('data-id');
                    const status = actBtn.getAttribute('data-status');
                    updateSyncStatus('saving', 'Đang cập nhật báo giá...');
                    try {
                        const res = await fetch('/api/tenant/b2b-quotes?storeId=' + encodeURIComponent(STORE_ID), {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ id, status })
                        });
                        if (res.ok) {
                            updateSyncStatus('synced', 'Đã cập nhật trạng thái');
                            loadQuotesList();
                        }
                    } catch (err) {
                        console.warn(err);
                    }
                }
            });
        }

        // Tab switching
        document.querySelectorAll('.tab-btn[data-com-tab], .tab-btn[data-tab]').forEach(btn => {
            btn.addEventListener('click', function () {
                const tabTarget = this.getAttribute('data-com-tab') || this.getAttribute('data-tab');
                document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
                document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
                this.classList.add('active');
                if (typeof this.scrollIntoView === 'function') {
                    this.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
                }
                const targetPanel = document.getElementById('com-' + tabTarget) || document.getElementById(tabTarget);
                if (targetPanel) targetPanel.classList.add('active');
                if (tabTarget === 'quotes') {
                    loadQuotesList();
                }
            });
        });

        // View mode switcher: Card View vs Table View
        const btnViewCard = document.getElementById('btnViewCard');
        const btnViewTable = document.getElementById('btnViewTable');
        function setViewMode(mode) {
            currentViewMode = mode;
            try { localStorage.setItem('bestsell_view_mode_' + STORE_ID, mode); } catch (e) {}
            if (btnViewCard) {
                if (mode === 'card') {
                    btnViewCard.classList.add('active', 'btn-primary');
                    btnViewCard.classList.remove('btn-secondary');
                } else {
                    btnViewCard.classList.remove('active', 'btn-primary');
                    btnViewCard.classList.add('btn-secondary');
                }
            }
            if (btnViewTable) {
                if (mode === 'table') {
                    btnViewTable.classList.add('active', 'btn-primary');
                    btnViewTable.classList.remove('btn-secondary');
                } else {
                    btnViewTable.classList.remove('active', 'btn-primary');
                    btnViewTable.classList.add('btn-secondary');
                }
            }
            renderProductsList();
        }
        if (btnViewCard) btnViewCard.addEventListener('click', () => setViewMode('card'));
        if (btnViewTable) btnViewTable.addEventListener('click', () => setViewMode('table'));
        setViewMode(currentViewMode);
    }

    async function loadPaymentBannerHint() {
        const hintEl = document.getElementById('comPaymentStatusHint');
        if (!hintEl) return;
        try {
            const res = await fetch('/api/tenant/payment-settings', { credentials: 'same-origin', cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            const s = data?.settings;
            if (!s) return;
            if (s.legacyNeedsConfirmation) {
                hintEl.textContent = '• Tài khoản ngân hàng cũ đang chờ chủ shop xác nhận lại để bật VietQR.';
                hintEl.style.color = '#92400e';
            } else if (!s.vietqrEnabled) {
                hintEl.textContent = '• Hiện chỉ bật COD (chưa bật chuyển khoản VietQR).';
                hintEl.style.color = '#92400e';
            } else {
                hintEl.textContent = `• Đang bật VietQR (${s.bankName || 'Ngân hàng'}${s.bankAccountNoMasked ? ' ' + s.bankAccountNoMasked : ''})${s.codEnabled ? ' và COD' : ''}.`;
                hintEl.style.color = '#065f46';
            }
        } catch {}
    }

    // Init
    setupEvents();
    loadCatalogFromServer();
    loadPaymentBannerHint();
})();
