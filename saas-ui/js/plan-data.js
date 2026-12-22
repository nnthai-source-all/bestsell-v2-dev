(function (global) {
    'use strict';

    const plans = [
        {
            id: 'trial',
            name: 'Khởi nghiệp',
            price: 0,
            cycle: '3 tháng, kích hoạt một lần',
            durationMonths: 3,
            badge: 'Dùng thử',
            featured: false,
            items: [
                '1 website với đường dẫn mặc định',
                '1 chủ shop',
                '300 ảnh chuẩn web',
                '200 AI Credits một lần'
            ]
        },
        {
            id: 'starter',
            name: 'Starter',
            price: 199000,
            cycle: '12 tháng',
            durationMonths: 12,
            badge: 'Cho shop mới',
            featured: false,
            items: [
                '3 website và 3 tên miền phụ',
                '2 nhân sự',
                '1.000 ảnh chuẩn web',
                '100 AI Credits mỗi tháng'
            ]
        },
        {
            id: 'pro_agency',
            name: 'Pro',
            price: 399000,
            cycle: '12 tháng',
            durationMonths: 12,
            badge: 'Cho nhóm bán hàng',
            featured: true,
            items: [
                '5 website, tối đa 5 tên miền riêng',
                '5 nhân sự',
                '3.500 ảnh chuẩn web',
                '300 AI Credits mỗi tháng'
            ]
        },
        {
            id: 'enterprise',
            name: 'Enterprise',
            price: 999000,
            cycle: '12 tháng',
            durationMonths: 12,
            badge: 'Cho chuỗi cửa hàng',
            featured: false,
            items: [
                '10 website, tối đa 10 tên miền riêng',
                '15 nhân sự',
                '10.000 ảnh chuẩn web',
                '1.000 AI Credits mỗi tháng'
            ]
        }
    ];

    global.BestSellPlanData = {
        plans,
        byId: function (id) {
            return plans.find(p => p.id === id) || null;
        },
        formatPriceVnd: function (amount) {
            return Number(amount || 0).toLocaleString('vi-VN') + ' ₫';
        }
    };
})(typeof window !== 'undefined' ? window : globalThis);
