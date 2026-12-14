(() => {
    'use strict';

    const byId = id => document.getElementById(id);
    const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
    const storageKey = 'bestsell-demo-moda-chic-cart-v1';
    const products = [
        {
            id: 'linen', category: 'shirt', name: 'Sơ mi linen An', price: 490000, previous: 590000,
            description: 'Linen thoáng, vai thả nhẹ và phom rộng vừa phải.',
            colors: [
                { id: 'ivory', label: 'Trắng ngà', hex: '#e2d8bd', image: 'linen-ivory.webp', stock: { S: 2, M: 5, L: 0 } },
                { id: 'ink', label: 'Đen mực', hex: '#2b2927', image: 'linen-ink.webp', stock: { S: 0, M: 3, L: 4 } }
            ]
        },
        {
            id: 'trousers', category: 'pants', name: 'Quần ống rộng Mây', price: 620000,
            description: 'Cạp cao, ống đứng và nếp ly nhẹ phía trước.',
            colors: [
                { id: 'charcoal', label: 'Xám than', hex: '#4d4946', image: 'trousers-charcoal.webp', stock: { S: 3, M: 4, L: 2 } },
                { id: 'oat', label: 'Be yến mạch', hex: '#c6b397', image: 'trousers-oat.webp', stock: { S: 2, M: 0, L: 3 } }
            ]
        },
        {
            id: 'dress', category: 'dress', name: 'Váy midi Nắng', price: 690000, previous: 790000,
            description: 'Váy midi không tay, đường cắt gọn và dễ phối lớp.',
            colors: [
                { id: 'sand', label: 'Cát', hex: '#c1a27d', image: 'dress-sand.webp', stock: { S: 4, M: 4, L: 1 } },
                { id: 'ink', label: 'Đen mực', hex: '#2b2927', image: 'dress-ink.webp', stock: { S: 2, M: 3, L: 0 } }
            ]
        }
    ];
    const variants = new Map();
    for (const product of products) {
        for (const color of product.colors) {
            for (const [size, stock] of Object.entries(color.stock)) {
                variants.set([product.id, color.id, size].join('-'), { product, color, size, stock });
            }
        }
    }

    const cards = byId('products');
    const quickView = byId('quick-view');
    const cartDialog = byId('cart');
    const colorSelections = new Map();
    const cart = new Map();
    let category = 'all';
    let selection;

    try {
        const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
        for (const [key, quantity] of Object.entries(saved || {})) {
            const variant = variants.get(key);
            if (variant?.stock && Number.isSafeInteger(quantity) && quantity > 0) {
                cart.set(key, Math.min(quantity, variant.stock));
            }
        }
    } catch {
        // The demo still runs when browser storage is unavailable.
    }

    const variantKey = (product, color, size) => [product.id, color.id, size].join('-');

    function priceMarkup(product) {
        const previous = product.previous ? `<del>${money.format(product.previous)}</del>` : '';
        return `<span>${money.format(product.price)}</span>${previous}`;
    }

    function swatches(container, product, current, onSelect) {
        container.replaceChildren();
        for (const color of product.colors) {
            const button = document.createElement('button');
            button.type = 'button';
            button.title = color.label;
            button.setAttribute('aria-label', color.label);
            button.setAttribute('aria-pressed', String(color === current));
            const dot = button.appendChild(document.createElement('span'));
            dot.style.setProperty('--swatch', color.hex);
            button.addEventListener('click', () => onSelect(color));
            container.append(button);
        }
    }

    function renderProducts() {
        cards.replaceChildren();
        for (const product of products) {
            if (category !== 'all' && product.category !== category) continue;
            const card = document.createElement('article');
            card.className = 'card';
            card.innerHTML = `
                <button type="button" class="card-img" aria-label="Xem nhanh ${product.name}">
                    <img alt="" width="320" height="400">
                    ${product.previous ? '<span>Ưu đãi</span>' : ''}
                </button>
                <h3>${product.name}</h3>
                <div class="price">${priceMarkup(product)}</div>
                <div class="swatches" role="group" aria-label="Màu của ${product.name}"></div>
                <button type="button" class="quick-button" aria-label="Chọn size ${product.name}">Chọn size</button>`;
            const image = card.querySelector('img');
            const colors = card.querySelector('.swatches');
            function updateColor() {
                const current = colorSelections.get(product.id) || product.colors[0];
                image.src = current.image;
                image.alt = product.name + ' màu ' + current.label.toLowerCase();
                swatches(colors, product, current, color => {
                    colorSelections.set(product.id, color);
                    updateColor();
                    colors.querySelector('[aria-pressed="true"]').focus();
                });
            }
            updateColor();
            for (const button of card.querySelectorAll('.card-img, .quick-button')) {
                button.addEventListener('click', () => {
                    openQuickView(product, colorSelections.get(product.id));
                });
            }
            cards.append(card);
        }
    }

    function openQuickView(product, color = product.colors[0]) {
        selection = { product, color, size: '' };
        renderQuickView();
        byId('size-guide').open = false;
        quickView.showModal();
        quickView.scrollTop = 0;
    }

    function renderQuickView() {
        const { product, color, size } = selection;
        byId('quick-title').textContent = product.name;
        byId('quick-description').textContent = product.description;
        byId('quick-price').innerHTML = priceMarkup(product);
        byId('quick-image').src = color.image;
        byId('quick-image').alt = product.name + ' màu ' + color.label.toLowerCase();
        byId('current-color').textContent = color.label;
        const colorControls = byId('quick-colors');
        swatches(colorControls, product, color, next => {
            if (next === selection.color) return;
            selection.color = next;
            selection.size = '';
            renderQuickView();
            colorControls.querySelector('[aria-pressed="true"]').focus();
        });
        const sizes = byId('quick-sizes');
        sizes.replaceChildren();
        for (const [label, stock] of Object.entries(color.stock)) {
            const key = variantKey(product, color, label);
            const available = stock - (cart.get(key) || 0);
            const button = document.createElement('button');
            button.type = 'button';
            const reason = stock === 0 ? 'Hết' : 'Đủ trong giỏ';
            button.textContent = label;
            if (available <= 0) {
                const note = document.createElement('small');
                note.textContent = reason;
                button.append(note);
            }
            button.disabled = available <= 0;
            button.setAttribute('aria-pressed', String(label === size));
            button.setAttribute('aria-label', available > 0 ? label : label + ' – ' + reason);
            button.addEventListener('click', () => {
                selection.size = label;
                renderQuickView();
                sizes.querySelector('[aria-pressed="true"]').focus();
            });
            sizes.append(button);
        }
        const remaining = size ? color.stock[size] - (cart.get(variantKey(product, color, size)) || 0) : 0;
        byId('add-to-cart').disabled = remaining <= 0;
        byId('quick-status').textContent = size ? `Còn ${remaining} sản phẩm có thể thêm` : 'Chọn size để thêm vào giỏ.';
    }

    function renderCart(focusKey, focusAction) {
        const lines = byId('cart-lines');
        lines.replaceChildren();
        let count = 0;
        let total = 0;
        for (const [key, quantity] of cart) {
            const { product, color, size, stock } = variants.get(key);
            count += quantity;
            total += quantity * product.price;
            const line = document.createElement('article');
            line.className = 'cart-line';
            const description = `${product.name}, ${color.label}, size ${size}`;
            line.innerHTML = `
                <img src="${color.image}" alt="">
                <div>
                    <strong>${product.name}</strong>
                    <p class="muted">${color.label} · Size ${size}</p>
                    <p>${money.format(quantity * product.price)}</p>
                    <div class="cart-actions">
                        <button type="button" data-delta="-1" aria-label="Giảm số lượng ${description}">−</button>
                        <span aria-label="Số lượng">${quantity}</span>
                        <button type="button" data-delta="1" aria-label="Tăng số lượng ${description}" ${quantity >= stock ? 'disabled' : ''}>+</button>
                        <button type="button" data-delta="0" aria-label="Xóa ${description}">Xóa</button>
                    </div>
                </div>`;
            for (const button of line.querySelectorAll('button')) {
                button.addEventListener('click', () => {
                    const delta = Number(button.dataset.delta);
                    const next = delta ? Math.min(stock, quantity + delta) : 0;
                    if (next > 0) cart.set(key, next);
                    else cart.delete(key);
                    saveCart(key, button.dataset.delta);
                });
            }
            lines.append(line);
            if (key === focusKey) {
                (line.querySelector(`button[data-delta="${focusAction}"]:enabled`) || line.querySelector('button')).focus();
            }
        }
        if (!count) lines.textContent = 'Giỏ hàng đang trống.';
        if (focusKey && !cart.has(focusKey)) cartDialog.querySelector('.dialog-close button').focus();
        byId('cart-count').textContent = String(count);
        byId('cart-total').textContent = money.format(total);
    }

    function saveCart(focusKey, focusAction) {
        try {
            localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(cart)));
        } catch {
            // Current-page shopping is still available.
        }
        renderCart(focusKey, focusAction);
    }

    byId('add-to-cart').addEventListener('click', () => {
        const { product, color, size } = selection;
        const key = variantKey(product, color, size);
        const quantity = cart.get(key) || 0;
        if (!size || quantity >= color.stock[size]) return;
        cart.set(key, quantity + 1);
        saveCart();
        quickView.close();
        cartDialog.showModal();
        byId('announcement').textContent = 'Đã thêm ' + product.name + ' vào giỏ.';
    });

    byId('open-cart').addEventListener('click', () => cartDialog.showModal());
    const filters = document.querySelectorAll('[data-category]');

    function selectCategory(next) {
        category = next;
        for (const button of filters) {
            button.setAttribute('aria-pressed', String(button.dataset.category === next));
        }
        renderProducts();
    }

    for (const filter of filters) {
        filter.addEventListener('click', () => selectCategory(filter.dataset.category));
    }
    for (const link of document.querySelectorAll('[data-shop-category]')) {
        link.addEventListener('click', () => {
            selectCategory(link.dataset.shopCategory);
            byId('collection-title').focus({ preventScroll: true });
        });
    }
    for (const button of document.querySelectorAll('[data-look-product]')) {
        const product = products.find(item => item.id === button.dataset.lookProduct);
        if (!product) continue;
        const price = button.querySelector('span');
        price.textContent = money.format(product.price) + ' ↗';
        price.removeAttribute('aria-hidden');
        button.addEventListener('click', () => openQuickView(product));
    }
    renderProducts();
    renderCart();
})();

