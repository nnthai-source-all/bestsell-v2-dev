import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import vm from 'node:vm';

console.log('=== BẮT ĐẦU KIỂM THỬ ĐỘC LẬP TÍNH NĂNG GÓI KHỞI NGHIỆP & TẠO ẢNH QUẢNG CÁO ===\n');

// 1. Kiểm tra mã QR: Import poster-qr-kit.js logic và kiểm tra kích thước ma trận & mẫu căn chỉnh
const posterCode = fs.readFileSync(path.resolve('saas-ui/js/poster-qr-kit.js'), 'utf-8');

const qrSandbox = { globalThis: {}, TextEncoder, URL };
qrSandbox.globalThis = qrSandbox;
vm.runInNewContext(posterCode, qrSandbox);
const { generateQrMatrix } = qrSandbox.BestSellQrEncoder;

console.log('--- [1. KIỂM THỬ QR MATRIX & ALIGNMENT PATTERNS (V1 - V10)] ---');
const sampleUrls = [
    'https://bestsell.vn',                                                        // Version 1-2
    'https://bestsell.vn/shop/an-nhien-spa',                                       // Version 3-4
    'https://bestsell.vn/sites/emerald-river-township/products?category=voucher',  // Version 6-7
    'https://bestsell.vn/sites/emerald-river-township/products?category=voucher&ref=anti_qa_test_param_1234567890_extra_length_for_version_8_9', // Version 8-9
    'https://bestsell.vn/sites/emerald-river-township/products?category=voucher&ref=anti_qa_test_param_1234567890_extra_length_for_v10_padded_to_under_213_bytes_properly_ok_now_done', // Version 9 (176 bytes)
    'https://bestsell.vn/sites/emerald-river-township/products?category=voucher&ref=' + 'a'.repeat(134) // Version 10 (213 bytes max)
];

const ALIGN_COORDS = [
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
];

for (const url of sampleUrls) {
    const byteLen = Buffer.from(url).length;
    assert.ok(byteLen <= 213, `URL quá dài: ${byteLen}`);
    const qr = generateQrMatrix(url);
    const expectedSize = (qr.version - 1) * 4 + 21;
    assert.equal(qr.size, expectedSize, `Kích thước QR size (${qr.size}) không khớp version ${qr.version}`);
    
    // Kiểm tra alignment pattern center không bị mất ở phiên bản 7-10
    if (qr.version >= 7) {
        const align = ALIGN_COORDS[qr.version - 1];
        const last = align.length - 1;
        for (let i = 0; i < align.length; i++) {
            for (let j = 0; j < align.length; j++) {
                if ((i === 0 && (j === 0 || j === last)) || (i === last && j === 0)) continue;
                const cr = align[i];
                const cc = align[j];
                // Trung tâm alignment pattern (cr, cc) phải là 1 (màu đen)
                assert.equal(qr.matrix[cr][cc], 1, `Alignment pattern center tại [${cr}, ${cc}] phải là 1 (đen) ở QR V${qr.version}`);
            }
        }
    }
    console.log(`  ✓ QR Version ${qr.version} (size ${qr.size}x${qr.size}, url: ${byteLen} bytes) -> ĐẠT`);
}

console.log('\n--- [2. KIỂM THỬ GIAO DIỆN & VĂN BẢN (CHÍNH TẢ & QUY ĐỊNH CHỦ DỰ ÁN)] ---');
const pricingHtml = fs.readFileSync('saas-ui/pricing.html', 'utf-8');
const planDataJs = fs.readFileSync('saas-ui/js/plan-data.js', 'utf-8');
const pricingJs = fs.readFileSync('saas-ui/js/pricing-page.js', 'utf-8');
const billingHtml = fs.readFileSync('saas-ui/billing.html', 'utf-8');
const billingJs = fs.readFileSync('saas-ui/js/billing-page.js', 'utf-8');
const commerceHtml = fs.readFileSync('saas-ui/commerce.html', 'utf-8');
const workerCode = fs.readFileSync('worker/index.js', 'utf-8');

const planSandbox = { globalThis: {} };
planSandbox.globalThis = planSandbox;
vm.runInNewContext(planDataJs, planSandbox, { filename: 'saas-ui/js/plan-data.js' });
const trialPlan = planSandbox.BestSellPlanData.byId('trial');
const starterPlan = planSandbox.BestSellPlanData.byId('starter');

// Quy định cấm Title Case "Gói Khởi Nghiệp":
assert.ok(!pricingHtml.includes('Gói Khởi Nghiệp'), 'Không được viết hoa Title Case "Gói Khởi Nghiệp" trong pricing.html');
assert.ok(!planDataJs.includes('Gói Khởi Nghiệp'), 'Không được viết hoa Title Case "Gói Khởi Nghiệp" trong plan-data.js');
assert.ok(!pricingJs.includes('Gói Khởi Nghiệp'), 'Không được viết hoa Title Case "Gói Khởi Nghiệp" trong pricing-page.js');
assert.ok(!billingHtml.includes('Gói Khởi Nghiệp'), 'Không được viết hoa Title Case "Gói Khởi Nghiệp" trong billing.html');
assert.ok(!billingJs.includes('Gói Khởi Nghiệp'), 'Không được viết hoa Title Case "Gói Khởi Nghiệp" trong billing-page.js');
assert.ok(!workerCode.includes('Gói Khởi Nghiệp'), 'Không được viết hoa Title Case "Gói Khởi Nghiệp" trong worker/index.js');
console.log('  ✓ Quy chuẩn chữ viết thường "Gói khởi nghiệp" (sentence case) -> ĐẠT');

// Quy định cấm cụm từ "1 website bán hàng chính thức":
assert.ok(!pricingHtml.includes('1 website bán hàng chính thức'), 'Cấm dùng cụm từ "1 website bán hàng chính thức"');
assert.ok(!planDataJs.includes('1 website bán hàng chính thức'), 'Cấm dùng cụm từ "1 website bán hàng chính thức" trong plan-data.js');
assert.ok(!pricingJs.includes('1 website bán hàng chính thức'), 'Cấm dùng cụm từ "1 website bán hàng chính thức"');
console.log('  ✓ Loại bỏ cụm từ "1 website bán hàng chính thức" -> ĐẠT');

// Quy định cấm cụm từ "(chưa hỗ trợ tên miền riêng)" trong pricing:
assert.ok(!pricingHtml.includes('chưa hỗ trợ tên miền riêng'), 'Cấm dùng cụm từ "chưa hỗ trợ tên miền riêng" trong pricing.html');
console.log('  ✓ Loại bỏ cụm từ "chưa hỗ trợ tên miền riêng" khỏi pricing.html -> ĐẠT');

// Quyền tên miền trên bảng giá và thư kích hoạt phải khớp danh mục mới (đọc từ plan-data.js theo id).
assert.ok(trialPlan && trialPlan.items.includes('1 website với đường dẫn mặc định'), 'Gói trial phải có quyền "1 website với đường dẫn mặc định"');
assert.ok(starterPlan && starterPlan.items.includes('3 website và 3 tên miền phụ'), 'Gói starter phải có quyền "3 website và 3 tên miền phụ"');
assert.ok(workerCode.includes('Gói Starter cho phép dùng tối đa 3 tên miền phụ.'));
console.log('  ✓ Quyền tên miền của gói khởi nghiệp và Starter khớp trên bảng giá và email');

// Nút tạo ảnh quảng cáo Zalo, Facebook
assert.ok(commerceHtml.includes('src="js/poster-qr-kit.js"'));
assert.ok(posterCode.includes('Tạo ảnh quảng cáo và mã QR'));

console.log('\n--- [3. KIỂM THỬ ĐỘNG CƠ WORKER: THƯ CHÚC MỪNG VÀ PHIẾU 0 ĐỒNG] ---');
// Kiểm tra template email startup_trial_confirmation
assert.ok(workerCode.includes('case "startup_trial_confirmation":'), 'Phải có template startup_trial_confirmation');
assert.ok(workerCode.includes('Đơn giá: 0 ₫'), 'Template email phải ghi rõ Đơn giá: 0 ₫');
assert.ok(workerCode.includes('Ưu đãi: 100%'), 'Template email phải ghi rõ Ưu đãi: 100%');
assert.ok(workerCode.includes('Thành tiền: 0 ₫'), 'Template email phải ghi rõ Thành tiền: 0 ₫');
assert.ok(workerCode.includes('Chúc mừng bạn đã kích hoạt thành công Gói khởi nghiệp (3 tháng 0 đồng)!'), 'Tiêu đề email chúc mừng');
console.log('  ✓ Email template startup_trial_confirmation hiển thị đúng đơn giá 0 ₫, ưu đãi 100% -> ĐẠT');

console.log('\n=======================================================');
console.log(' TẤT CẢ CÁC MỤC KIỂM THỬ ĐỘC LẬP ĐỀU ĐẠT CHUẨN 100%!');
console.log('=======================================================');
