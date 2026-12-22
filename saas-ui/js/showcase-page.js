(function () {
    'use strict';

    window.renderPublicShell('showcase');

    const SLOTS = [
        { slotId: 'CASE-SLOT-01', industry: 'Thương mại điện tử', note: 'Dành cho cửa hàng bán lẻ có đơn hàng và danh mục sản phẩm thực tế sau khi được chủ shop đồng ý công bố.' },
        { slotId: 'CASE-SLOT-02', industry: 'Bất động sản / Dự án', note: 'Dành cho sàn giao dịch hoặc chủ đầu tư công bố landing page dự án thật kèm kết quả được xác nhận.' },
        { slotId: 'CASE-SLOT-03', industry: 'Doanh nghiệp B2B / IT', note: 'Dành cho câu chuyện thành công về chuyển đổi quy trình nhận báo giá và đa ngôn ngữ.' }
    ];

    function readDrafts() {
        try {
            const raw = localStorage.getItem('bestsell_showcase_drafts');
            if (raw === null) return { ok: true, list: [] };
            if (raw === '') return { ok: false, list: [] };
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return { ok: false, list: [] };
            return { ok: true, list: parsed };
        } catch {
            return { ok: false, list: [] };
        }
    }

    function renderSlots() {
        const { list: draftExtras } = readDrafts();
        const safeExtras = draftExtras.filter(d => d && typeof d === 'object');
        const allCards = SLOTS.map(s => `
            <div class="card" style="border-style:dashed;border-color:var(--border-strong);background:var(--bg-canvas);">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                    <span class="mono muted-text" style="font-size:0.74rem;">${s.slotId}</span>
                    <span class="pill pill-plan">Chờ dữ liệu xác thực</span>
                </div>
                <h3 class="h3-card" style="margin-bottom:6px;">Slot Case Study: ${s.industry}</h3>
                <p class="muted-text" style="font-size:0.82rem;margin-bottom:12px;">${s.note}</p>
                <div style="font-size:0.76rem;color:var(--text-muted);padding-top:10px;border-top:1px solid var(--border-color);">
                    Đánh giá khách hàng &amp; số liệu thực tế sẽ chỉ hiển thị khi có hồ sơ xác nhận từ Ban điều hành.
                </div>
            </div>
        `).concat(safeExtras.map(d => `
            <div class="card">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                    <span class="mono muted-text" style="font-size:0.74rem;">${d.domain || ''}</span>
                    <span class="pill pill-proto">Bản nháp chờ duyệt</span>
                </div>
                <h3 class="h3-card" style="margin-bottom:6px;">${d.brand || ''}</h3>
                <div class="pill pill-neutral" style="margin-bottom:8px;">${d.cat || ''}</div>
                <p class="muted-text" style="font-size:0.82rem;">${d.desc || ''}</p>
            </div>
        `));
        document.getElementById('verifiedSlotsGrid').innerHTML = allCards.join('');
    }

    function openSlotModal() { document.getElementById('slotModal').classList.add('open'); }
    function closeSlotModal() { document.getElementById('slotModal').classList.remove('open'); }
    function saveSlotDraft() {
        const brand = document.getElementById('slotBrand').value.trim();
        const domain = document.getElementById('slotDomain').value.trim();
        if (!brand || !domain) return window.showToast('Vui lòng nhập tên đơn vị và tên miền.', 'warn');
        const prev = readDrafts();
        if (!prev.ok) {
            return window.showToast('Chưa lưu được trên trình duyệt này', 'warn');
        }
        const drafts = prev.list.slice();
        drafts.unshift({
            brand,
            domain,
            cat: document.getElementById('slotCat').value,
            desc: document.getElementById('slotDesc').value.trim() || 'Hồ sơ đề xuất chờ Ban điều hành xác thực.'
        });
        try {
            localStorage.setItem('bestsell_showcase_drafts', JSON.stringify(drafts));
        } catch {
            return window.showToast('Chưa lưu được trên trình duyệt này', 'warn');
        }
        closeSlotModal();
        renderSlots();
        window.showToast('Đã lưu bản nháp đề xuất Case Study.');
    }

    renderSlots();

    document.addEventListener('click', (e) => {
        const el = e.target.closest('[data-sc-act]');
        if (!el) return;
        const a = el.getAttribute('data-sc-act');
        if (a === 'open') openSlotModal();
        else if (a === 'close') closeSlotModal();
        else if (a === 'save') saveSlotDraft();
    });
})();
