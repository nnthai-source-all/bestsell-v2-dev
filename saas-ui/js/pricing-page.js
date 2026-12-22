(function () {
    'use strict';

    const billing = Boolean(document.getElementById('selectPlanToPay'));
    if (!billing) window.renderPublicShell('pricing');

    const plans = (window.BestSellPlanData && Array.isArray(window.BestSellPlanData.plans))
        ? window.BestSellPlanData.plans
        : [];

    function renderPlans() {
        document.getElementById('plansGrid').innerHTML = plans.map(plan => {
            const trial = plan.id === 'trial';
            const price = plan.price;
            const cycleText = plan.cycle || (trial ? '3 tháng, kích hoạt một lần' : '12 tháng');
            const label = trial ? 'Kích hoạt gói khởi nghiệp (0đ)' : 'Chọn gói ' + plan.name;
            const href = trial ? 'billing.html#trialOffer' : 'billing.html?plan=' + plan.id + '#gia-han';
            let action = '<a class="btn ' + (plan.featured ? 'btn-primary' : 'btn-secondary') + ' btn-sm" href="' + href + '">' + label + '</a>';
            if (billing && trial) {
                action = '<button type="button" class="btn btn-primary btn-sm" id="activateTrial" disabled>' + label + '</button><a href="auth.html" id="trialLogin" hidden>Đăng nhập để kích hoạt</a>';
            } else if (billing) {
                action = '<a href="#gia-han" class="btn ' + (plan.featured ? 'btn-primary' : 'btn-secondary') + ' btn-sm" data-select-paid="' + plan.id + '">' + label + '</a>';
            }
            return `<article class="card" ${trial ? 'id="trialOffer"' : ''} style="${trial ? '' : 'display:flex;flex-direction:column;'}gap:12px;position:relative;${plan.featured ? 'border:2px solid var(--primary-accent);box-shadow:0 8px 24px rgba(26,115,232,0.12);' : ''}">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;">
                    <h3 class="h3-card" style="margin:0;">${plan.name}</h3>
                    <span class="pill ${plan.featured ? 'pill-live' : 'pill-proto'}" style="font-size:0.68rem;padding:2px 8px;">${plan.badge}</span>
                </div>
                <div>
                    <strong style="font-size:1.45rem;color:var(--text-primary);display:block;margin-bottom:2px;">${price.toLocaleString('vi-VN')} ₫</strong>
                    <span class="muted-text" style="font-size:0.8rem;display:inline-block;line-height:1.3;">${cycleText}</span>
                </div>
                <ul style="padding-inline-start:1.2em;flex:1;font-size:0.85rem;line-height:1.55;display:flex;flex-direction:column;gap:6px;">${plan.items.map(item => '<li>' + item + '</li>').join('')}</ul>
                ${action}
            </article>`;
        }).join('');
        if (billing) {
            const trialOffer = document.getElementById('trialOffer');
            trialOffer.hidden = true;
            trialOffer.insertAdjacentHTML('beforebegin', '<article class="card plan-summary" id="planSummary" aria-live="polite"><h3>Đang tải gói của cửa hàng…</h3><p></p><a class="btn btn-secondary btn-sm" href="#gia-han" hidden>Gia hạn gói</a></article>');
        }
    }

    renderPlans();

    if (billing) {
        const select = document.getElementById('selectPlanToPay');
        const selectPlan = id => {
            if (!select) return;
            const option = Array.from(select.options).find(option => option.value.split(':')[0] === id);
            if (option) select.value = option.value;
        };
        selectPlan(new URLSearchParams(location.search).get('plan'));
        document.getElementById('plansGrid')?.addEventListener('click', event => {
            const link = event.target.closest('[data-select-paid]');
            if (link) selectPlan(link.dataset.selectPaid);
        });
        return;
    }

    function calcEstimator() {
        const pages = Number(document.getElementById('estPages')?.value || 4);
        const prods = Number(document.getElementById('estProds')?.value || 40);
        const chat = Number(document.getElementById('estChat')?.value || 100);
        const elP = document.getElementById('estPagesVal');
        const elPr = document.getElementById('estProdsVal');
        const elC = document.getElementById('estChatVal');
        if (elP) elP.textContent = pages;
        if (elPr) elPr.textContent = prods;
        if (elC) elC.textContent = chat;

        const total = pages * 40 + prods * 8 + chat * 2;
        const totalEl = document.getElementById('estTotalCredits');
        if (totalEl) totalEl.textContent = total.toLocaleString('vi-VN');
        const recEl = document.getElementById('estRecommend');
        if (recEl) {
            if (total <= 100) recEl.textContent = 'Starter gồm 100 Credits mỗi tháng.';
            else if (total <= 300) recEl.textContent = 'Pro gồm 300 Credits mỗi tháng.';
            else recEl.textContent = 'Enterprise gồm 1.000 Credits mỗi tháng. Bạn có thể nạp thêm khi cần.';
        }
    }

    calcEstimator();

    ['estPages', 'estProds', 'estChat'].forEach(id => document.getElementById(id)?.addEventListener('input', calcEstimator));
})();
