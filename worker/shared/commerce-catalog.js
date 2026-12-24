import { getEffectiveTenantPaymentSettings, toPublicPaymentSettings } from "./tenant-payment.js";
import {
  MANAGED_SUBDOMAIN_TOKEN,
  buildHostMappingGuardStatement,
  isHostMappingGuardError,
  requireStrictSameOrigin,
  verifyExpectedStoreId,
  verifyNoConflictingStoreParams,
} from "./host-routing.js";

/**
 * BestSell V2 Commerce Catalog & Multi-tenant Storefront Module
 * Handles categories, products, store settings, and dynamic shop rendering.
 */

export const DEFAULT_HONGTO_CATEGORIES = [
  {
    id: "cat-nuoc-hoa",
    name: "Nước hoa cao cấp",
    slug: "nuoc-hoa-cao-cap",
    icon: "fa-solid fa-spray-can-sparkles",
    desc: "Nước hoa chính hãng, hương thơm thanh lịch và quyến rũ",
    display_order: 1
  },
  {
    id: "cat-hop-qua-tet",
    name: "Hộp quà Tết & Yến sào 2026",
    slug: "hop-qua-tet-yen-sao",
    icon: "fa-solid fa-gift",
    desc: "Hộp quà Tết thượng hạng biếu đối tác, người thân sum vầy",
    display_order: 2
  },
  {
    id: "cat-doanh-nghiep",
    name: "Bộ sưu tập Doanh nghiệp",
    slug: "bo-suu-tap-doanh-nghiep",
    icon: "fa-solid fa-boxes-packing",
    desc: "Đóng gói theo ngân sách doanh nghiệp, chiết khấu hấp dẫn",
    display_order: 3
  }
];

export const DEFAULT_HONGTO_PRODUCTS = [
  {
    id: "PRD-HT-01",
    category_id: "cat-nuoc-hoa",
    name: "Lancôme Trésor Eau de Parfum",
    slug: "lancome-tresor-eau-de-parfum",
    brand: "Lancôme",
    badge: "Bán chạy nhất",
    desc: "Nữ tính và cổ điển, sắc hổ phách và chai thủy tinh bắt sáng, lưu hương 8-12h quyến rũ.",
    image: "/saas-ui/assets/images/shophongto/lancome-tresor.png",
    price: 1140000,
    compare_price: 1350000,
    stock: 28,
    sku: "SKU-LANCOME-TRE"
  },
  {
    id: "PRD-HT-02",
    category_id: "cat-nuoc-hoa",
    name: "Elizabeth Arden White Tea",
    slug: "elizabeth-arden-white-tea",
    brand: "Elizabeth Arden",
    badge: "Hương thanh lịch",
    desc: "Hương thanh nhẹ, tươi mát thanh lịch cho ngày đi làm, gặp gỡ đối tác và hẹn hò.",
    image: "/saas-ui/assets/images/shophongto/elizabeth-arden-white-tea.png",
    price: 950000,
    compare_price: 1150000,
    stock: 42,
    sku: "SKU-EA-WHITE-TEA"
  },
  {
    id: "PRD-HT-03",
    category_id: "cat-hop-qua-tet",
    name: "Hộp quà Tết yến sào đỏ ánh kim",
    slug: "hop-qua-tet-yen-sao-do-anh-kim",
    brand: "Hồng Tỏ Yến Sào",
    badge: "Thượng hạng",
    desc: "Hộp đỏ nổi bật, viền vàng sang trọng, biếu người thân & đối tác dịp Tết Bính Ngọ 2026.",
    image: "/saas-ui/assets/images/shophongto/hop-qua-tet-yen-sao-do-anh-kim.png",
    price: 1850000,
    compare_price: 2100000,
    stock: 15,
    sku: "SKU-TET-YEN-DO"
  },
  {
    id: "PRD-HT-04",
    category_id: "cat-hop-qua-tet",
    name: "Hộp quà Tết tròn hoa xanh",
    slug: "hop-qua-tet-tron-hoa-xanh",
    brand: "Hồng Tỏ Khởi Sắc",
    badge: "Thanh tao",
    desc: "Sắc xanh nổi bật trên nền hộp đậm phối quai tre và chữ vàng, tượng trưng tài lộc bình an.",
    image: "/saas-ui/assets/images/shophongto/hop-qua-tet-tron-hoa-xanh.png",
    price: 1650000,
    compare_price: 1900000,
    stock: 18,
    sku: "SKU-TET-HOA-XANH"
  },
  {
    id: "PRD-HT-05",
    category_id: "cat-hop-qua-tet",
    name: "Hộp quà Tết tròn hoa đỏ",
    slug: "hop-qua-tet-tron-hoa-do",
    brand: "Hồng Tỏ Khởi Sắc",
    badge: "May mắn",
    desc: "Hoa đỏ nền đỏ trầm, điểm chữ vàng và quai tre rực rỡ, mang sắc xuân rộn ràng vào nhà.",
    image: "/saas-ui/assets/images/shophongto/hop-qua-tet-tron-hoa-do.png",
    price: 1650000,
    compare_price: 1900000,
    stock: 20,
    sku: "SKU-TET-HOA-DO"
  },
  {
    id: "PRD-HT-06",
    category_id: "cat-doanh-nghiep",
    name: "Bộ sưu tập Quà Tết Sum Vầy 2026",
    slug: "bo-suu-tap-qua-tet-sum-vay-2026",
    brand: "Hồng Tỏ Premium",
    badge: "Bộ sưu tập 2026",
    desc: "Đóng gói theo ngân sách yêu cầu, kèm thiệp chúc tết và in logo doanh nghiệp theo số lượng.",
    image: "/saas-ui/assets/images/shophongto/bo-suu-tap-qua-tet-2026.png",
    price: 2200000,
    compare_price: 2500000,
    stock: 12,
    sku: "SKU-TET-SUM-VAY"
  }
];

export const DEFAULT_SDVICO_CATEGORIES = [
  {
    id: "cat-thiet-bi-ve-tinh",
    name: "Thiết bị vệ tinh & GSHT",
    slug: "thiet-bi-ve-tinh-gsht",
    icon: "fa-solid fa-satellite-dish",
    desc: "Thiết bị liên lạc vệ tinh, điện thoại vệ tinh và giám sát hành trình tàu biển",
    display_order: 1
  },
  {
    id: "cat-ky-thuat-tau-bien",
    name: "Kỹ thuật & Cơ điện tàu biển",
    slug: "ky-thuat-tau-bien",
    icon: "fa-solid fa-ship",
    desc: "Máy lọc nước biển, thiết bị lọc dầu và vật tư kỹ thuật cho tàu xa bờ",
    display_order: 2
  }
];

export const DEFAULT_SDVICO_PRODUCTS = [
  {
    id: "prod_thao_01",
    category_id: "cat-thiet-bi-ve-tinh",
    name: "Thuraya Marine Star MNB-01 – Thiết bị liên lạc vệ tinh hàng hải",
    slug: "thuraya-marine-star-mnb-01",
    brand: "Thuraya",
    badge: "Chuẩn VMS",
    desc: "Thiết bị giám sát hành trình và liên lạc vệ tinh hai chiều chuyên dụng cho tàu cá và tàu hàng hải.",
    image: "/saas-ui/demos/sdvico/images/thuraya-mnb01.jpg",
    price: 18500000,
    compare_price: 21000000,
    stock: 25,
    sku: "MNB-01",
    selling_mode: "listed",
    product_type: "machinery",
    b2b_quote_enabled: 1,
    b2b_quote_note: "Chiết khấu cao cho hợp tác xã và đội tàu đánh bắt xa bờ",
    attributes: [
      { key: "Phạm vi phủ sóng", value: "Toàn bộ vùng biển Việt Nam & Châu Á - TBD" },
      { key: "Chức năng", value: "Báo cáo vị trí tự động VMS, đàm thoại thoại, SOS" },
      { key: "Nguồn điện", value: "12V - 24V DC tiêu chuẩn tàu biển" }
    ]
  },
  {
    id: "prod_thao_02",
    category_id: "cat-thiet-bi-ve-tinh",
    name: "Thiết bị GSHT tàu cá Viettel S-Tracking (Chuẩn VMS Nghị định 26)",
    slug: "viettel-s-tracking-vms",
    brand: "Viettel",
    badge: "Hợp quy Tổng cục Thủy sản",
    desc: "Hệ thống giám sát hành trình tàu cá định vị GPS/Vệ tinh, tích hợp cảnh báo vượt ranh giới trên biển.",
    image: "/saas-ui/demos/sdvico/images/viettel-s-tracking.jpg",
    price: 15200000,
    compare_price: 17500000,
    stock: 30,
    sku: "S-TRACKING",
    selling_mode: "listed",
    product_type: "machinery",
    b2b_quote_enabled: 1,
    b2b_quote_note: "Hỗ trợ thủ tục đăng kiểm và kết nối trạm bờ Chi cục Thủy sản",
    attributes: [
      { key: "Kênh truyền dẫn", value: "Vệ tinh Iridium / GSM" },
      { key: "Tần suất định vị", value: "Tự động gửi vị trí mỗi 2 giờ theo luật" },
      { key: "Pin dự phòng", value: "Lưu điện hoạt động tối thiểu 72 giờ khi mất nguồn chính" }
    ]
  },
  {
    id: "prod_thao_03",
    category_id: "cat-thiet-bi-ve-tinh",
    name: "Điện thoại vệ tinh Thuraya XT-Pro cao cấp chống nước IP55",
    slug: "dien-thoai-ve-tinh-thuraya-xt-pro",
    brand: "Thuraya",
    badge: "Kính Gorilla Glass • Pin 9h",
    desc: "Điện thoại vệ tinh bền bỉ nhất hiện nay, tích hợp GPS, BeiDou, Glonass; pin đàm thoại liên tục 9 giờ.",
    image: "/saas-ui/demos/sdvico/images/thuraya-xt-pro.jpg",
    price: 24500000,
    compare_price: 27000000,
    stock: 12,
    sku: "XT-PRO",
    selling_mode: "listed",
    product_type: "machinery",
    b2b_quote_enabled: 1,
    b2b_quote_note: "Tặng kèm SIM vệ tinh kích hoạt sẵn",
    attributes: [
      { key: "Màn hình", value: "Kính cường lực Gorilla Glass chống chói nắng gắt" },
      { key: "Độ bền", value: "Chống nước va đập IP55 / IK05" },
      { key: "Hệ thống định vị", value: "GPS + BeiDou + Glonass đa kênh" }
    ]
  },
  {
    id: "prod_thao_04",
    category_id: "cat-ky-thuat-tau-bien",
    name: "Máy lọc nước biển SEA-40 (Công nghệ RO 40L/h)",
    slug: "may-loc-nuoc-bien-sea-40",
    brand: "SDVICO",
    badge: "Công nghệ RO Biển",
    desc: "Máy lọc nước biển thành nước ngọt công suất 40L/h ứng dụng màng lọc RO chịu áp cao, giúp tàu cá chủ động nguồn nước sạch dài ngày ngoài khơi.",
    image: "/saas-ui/demos/sdvico/images/sea-40.jpg",
    price: 45000000,
    compare_price: 52000000,
    price_display_text: "Liên hệ khảo sát & báo giá",
    stock: 5,
    sku: "SEA-40",
    selling_mode: "quote",
    product_type: "machinery",
    b2b_quote_enabled: 1,
    b2b_quote_note: "Khảo sát và lắp đặt tận tàu tại các cảng cá toàn quốc",
    attributes: [
      { key: "Công suất lọc", value: "40 Lít / giờ (khoảng 960L / ngày đêm)" },
      { key: "Nguồn điện", value: "220VAC hoặc 380VAC (máy phát trên tàu)" },
      { key: "Độ mặn nước đầu vào", value: "Lên đến 38.000 ppm (nước biển khơi)" },
      { key: "Chất lượng nước ra", value: "Nước ngọt đạt chuẩn ăn uống trực tiếp QCVN" }
    ]
  },
  {
    id: "prod_thao_05",
    category_id: "cat-ky-thuat-tau-bien",
    name: "Thiết bị lọc dầu tách nước SF-50 (50L/h)",
    slug: "thiet-bi-loc-dau-tach-nuoc-sf-50",
    brand: "SDVICO",
    badge: "Bảo vệ động cơ tàu",
    desc: "Thiết bị lọc dầu Diesel và tách nước hiệu suất cao công suất 50L/h, loại bỏ trên 99.5% nước và tạp chất, bảo vệ kim phun và động cơ tàu.",
    image: "/saas-ui/demos/sdvico/images/sf-50.jpg",
    price: 16500000,
    compare_price: 19000000,
    stock: 10,
    sku: "SF-50",
    selling_mode: "listed",
    product_type: "machinery",
    b2b_quote_enabled: 1,
    b2b_quote_note: "Bảo hành 24 tháng cho mọi chủng loại động cơ thủy",
    attributes: [
      { key: "Công suất lọc", value: "50 Lít / giờ" },
      { key: "Hiệu suất tách nước", value: "Trên 99.5% nước lẫn trong nhiên liệu DO" },
      { key: "Ứng dụng", value: "Động cơ thủy Yanmar, Cummins, Weichai, Mitsubishi" }
    ]
  }
];

export async function ensureCommerceCatalogTables(db) {
  if (!db) return;
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS tenant_categories (
      id TEXT PRIMARY KEY,
      store_id TEXT NOT NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      icon TEXT DEFAULT '',
      image TEXT DEFAULT '',
      desc TEXT DEFAULT '',
      display_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(store_id, slug)
    );
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_categories_store ON tenant_categories (store_id, display_order ASC, created_at ASC);
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS tenant_products (
      id TEXT PRIMARY KEY,
      store_id TEXT NOT NULL,
      category_id TEXT,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      brand TEXT DEFAULT '',
      badge TEXT DEFAULT '',
      desc TEXT DEFAULT '',
      image TEXT DEFAULT '',
      images_json TEXT DEFAULT '[]',
      price INTEGER NOT NULL DEFAULT 0,
      compare_price INTEGER NOT NULL DEFAULT 0,
      stock INTEGER NOT NULL DEFAULT 0,
      sku TEXT DEFAULT '',
      variants_json TEXT DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'active',
      cost_price INTEGER DEFAULT 0,
      weighted_avg_cost INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(store_id, slug)
    );
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_products_store_cat ON tenant_products (store_id, category_id, status);
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS tenant_store_settings (
      store_id TEXT PRIMARY KEY,
      store_name TEXT NOT NULL,
      logo TEXT DEFAULT '',
      banner TEXT DEFAULT '',
      hotline TEXT DEFAULT '',
      zalo TEXT DEFAULT '',
      email TEXT DEFAULT '',
      address TEXT DEFAULT '',
      subdomain TEXT DEFAULT '',
      theme_color TEXT DEFAULT '#e11d48',
      industry TEXT NOT NULL DEFAULT '',
      bank_name TEXT DEFAULT '',
      bank_account_no TEXT DEFAULT '',
      bank_account_name TEXT DEFAULT '',
      bank_bin TEXT DEFAULT '',
      updated_at TEXT NOT NULL
    );
  `).run();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS inventory_ledgers (
      id TEXT PRIMARY KEY,
      store_id TEXT NOT NULL,
      sku TEXT NOT NULL,
      movement_type TEXT NOT NULL DEFAULT 'inward' CHECK (movement_type IN ('inward', 'outward', 'adjustment')),
      qty_change INTEGER NOT NULL,
      unit_cost_vnd INTEGER NOT NULL DEFAULT 0,
      running_stock INTEGER NOT NULL,
      weighted_avg_cost_vnd INTEGER NOT NULL DEFAULT 0,
      idempotency_key TEXT UNIQUE,
      note TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_inventory_store_sku ON inventory_ledgers (store_id, sku, created_at DESC);
  `).run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_inventory_idempotency ON inventory_ledgers (store_id, idempotency_key);
  `).run();

  try { await db.prepare("ALTER TABLE tenant_products ADD COLUMN cost_price INTEGER DEFAULT 0").run(); } catch {}
  try { await db.prepare("ALTER TABLE tenant_products ADD COLUMN weighted_avg_cost INTEGER DEFAULT 0").run(); } catch {}
  try { await db.prepare("ALTER TABLE tenant_products ADD COLUMN product_type TEXT DEFAULT 'general'").run(); } catch {}
  try { await db.prepare("ALTER TABLE tenant_products ADD COLUMN selling_mode TEXT DEFAULT 'listed'").run(); } catch {}
  try { await db.prepare("ALTER TABLE tenant_products ADD COLUMN price_display_text TEXT DEFAULT ''").run(); } catch {}
  try { await db.prepare("ALTER TABLE tenant_products ADD COLUMN attributes_json TEXT DEFAULT '[]'").run(); } catch {}
  try { await db.prepare("ALTER TABLE tenant_products ADD COLUMN b2b_quote_enabled INTEGER DEFAULT 0").run(); } catch {}
  try { await db.prepare("ALTER TABLE tenant_products ADD COLUMN b2b_quote_note TEXT DEFAULT ''").run(); } catch {}
  try {
    await db.prepare(`
      CREATE TABLE IF NOT EXISTS b2b_quote_requests (
        id TEXT PRIMARY KEY,
        store_id TEXT NOT NULL,
        product_id TEXT,
        product_name TEXT NOT NULL,
        sku TEXT DEFAULT '',
        customer_name TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        customer_email TEXT DEFAULT '',
        organization_name TEXT DEFAULT '',
        quantity INTEGER DEFAULT 1,
        need_vat INTEGER DEFAULT 0,
        notes TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'NEW',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `).run();
    await db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_b2b_quotes_store ON b2b_quote_requests (store_id, status, created_at DESC);
    `).run();
  } catch {}
  try { await db.prepare("ALTER TABLE tenant_store_settings ADD COLUMN bank_name TEXT DEFAULT ''").run(); } catch {}
  try { await db.prepare("ALTER TABLE tenant_store_settings ADD COLUMN bank_account_no TEXT DEFAULT ''").run(); } catch {}
  try { await db.prepare("ALTER TABLE tenant_store_settings ADD COLUMN bank_account_name TEXT DEFAULT ''").run(); } catch {}
  try { await db.prepare("ALTER TABLE tenant_store_settings ADD COLUMN bank_bin TEXT DEFAULT ''").run(); } catch {}
  try { await db.prepare("ALTER TABLE tenant_store_settings ADD COLUMN industry TEXT NOT NULL DEFAULT ''").run(); } catch {}
}

const ALLOWED_TENANT_INDUSTRIES = new Set(["", "realestate", "ecommerce", "corporate", "tech", "services", "other"]);

export async function seedTenantCatalog(db, storeId = "shophongto", forceReset = false) {
  if (!db) return;
  const now = new Date().toISOString();

  // If forceReset is requested, clean up existing catalog for this store
  if (forceReset) {
    try {
      await db.prepare("DELETE FROM tenant_products WHERE store_id = ?").bind(storeId).run();
      await db.prepare("DELETE FROM tenant_categories WHERE store_id = ?").bind(storeId).run();
    } catch (e) {
      console.warn('[Catalog Reset] Error wiping old records:', e);
    }
  }

  // 1. SDVICO - THẢO RITA
  if (storeId === "thao-rita") {
    if (!forceReset && await db.prepare("SELECT store_id FROM tenant_store_settings WHERE store_id = ?").bind(storeId).first()) return;
    try {
      await db.prepare(`
        INSERT INTO tenant_store_settings (store_id, store_name, logo, banner, hotline, zalo, email, address, subdomain, theme_color, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(store_id) DO UPDATE SET
          store_name = excluded.store_name,
          logo = excluded.logo,
          banner = excluded.banner,
          hotline = excluded.hotline,
          zalo = excluded.zalo,
          email = excluded.email,
          address = excluded.address,
          theme_color = excluded.theme_color,
          updated_at = excluded.updated_at
      `).bind(
        "thao-rita",
        "SDVICO – Thảo Rita",
        "/saas-ui/demos/sdvico/images/thuraya-mnb01.jpg",
        "/saas-ui/assets/images/re_en_harbor_shophouse_hero.jpg",
        "0903 178 339",
        "0903 178 339",
        "thao.rita@bestsell.vn",
        "Hải Phòng & TP. Hồ Chí Minh - Trạm dịch vụ kỹ thuật hàng hải SDVICO",
        "thao-rita",
        "#0b2545",
        now
      ).run();
    } catch {}

    const countRow = await db.prepare("SELECT COUNT(*) as c FROM tenant_categories WHERE store_id = ?").bind(storeId).first();
    if (!forceReset && countRow && countRow.c > 0) return;

    for (const cat of DEFAULT_SDVICO_CATEGORIES) {
      await db.prepare(`
        INSERT OR REPLACE INTO tenant_categories (id, store_id, name, slug, icon, image, desc, display_order, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).bind(
        cat.id,
        "thao-rita",
        cat.name,
        cat.slug,
        cat.icon,
        "",
        cat.desc,
        cat.display_order,
        now,
        now
      ).run();
    }

    for (const p of DEFAULT_SDVICO_PRODUCTS) {
      const variants = [{ sku: p.sku, label: "Tiêu chuẩn", price: p.price, stock: p.stock }];
      await db.prepare(`
        INSERT OR REPLACE INTO tenant_products (
          id, store_id, category_id, name, slug, brand, badge, desc, image, images_json,
          price, compare_price, stock, sku, variants_json, status,
          product_type, selling_mode, price_display_text, attributes_json, b2b_quote_enabled, b2b_quote_note,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        p.id,
        "thao-rita",
        p.category_id,
        p.name,
        p.slug,
        p.brand,
        p.badge,
        p.desc,
        p.image,
        JSON.stringify([p.image]),
        p.price,
        p.compare_price,
        p.stock,
        p.sku,
        JSON.stringify(variants),
        p.product_type || "machinery",
        p.selling_mode || "listed",
        p.price_display_text || "",
        JSON.stringify(p.attributes || []),
        p.b2b_quote_enabled || 0,
        p.b2b_quote_note || "",
        now,
        now
      ).run();
    }
    return;
  }

  // 2. SHOP HỒNG TỎ (Default)
  const countRow = await db.prepare("SELECT COUNT(*) as c FROM tenant_categories WHERE store_id = ?").bind(storeId).first();
  const settingsRow = await db.prepare("SELECT store_id FROM tenant_store_settings WHERE store_id = ?").bind(storeId).first();
  if (!forceReset && ((countRow && countRow.c > 0) || settingsRow)) return;

  // Settings (profile only; bank/payment settings live in tenant_payment_settings; preserve industry on reset)
  await db.prepare(`
    INSERT INTO tenant_store_settings (store_id, store_name, logo, banner, hotline, zalo, email, address, subdomain, theme_color, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(store_id) DO UPDATE SET
      store_name = excluded.store_name,
      logo = excluded.logo,
      banner = excluded.banner,
      hotline = excluded.hotline,
      zalo = excluded.zalo,
      email = excluded.email,
      address = excluded.address,
      theme_color = excluded.theme_color,
      updated_at = excluded.updated_at
  `).bind(
    storeId,
    "Shop Hồng Tỏ Thân Thiện",
    "/saas-ui/assets/images/shophongto/lancome-tresor.png",
    "/saas-ui/assets/images/shophongto/bo-suu-tap-qua-tet-2026.png",
    "0903 178 339",
    "0903 178 339",
    "hongto2411@gmail.com",
    "TP. Hồ Chí Minh",
    storeId,
    "#e11d48",
    now
  ).run();

  // Categories
  for (const cat of DEFAULT_HONGTO_CATEGORIES) {
    await db.prepare(`
      INSERT OR REPLACE INTO tenant_categories (id, store_id, name, slug, icon, image, desc, display_order, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).bind(
      cat.id,
      storeId,
      cat.name,
      cat.slug,
      cat.icon,
      "",
      cat.desc,
      cat.display_order,
      now,
      now
    ).run();
  }

  // Products
  for (const p of DEFAULT_HONGTO_PRODUCTS) {
    const variants = [{ sku: p.sku, label: "Tiêu chuẩn", price: p.price, stock: p.stock }];
    await db.prepare(`
      INSERT OR REPLACE INTO tenant_products (id, store_id, category_id, name, slug, brand, badge, desc, image, images_json, price, compare_price, stock, sku, variants_json, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
    `).bind(
      p.id,
      storeId,
      p.category_id,
      p.name,
      p.slug,
      p.brand,
      p.badge,
      p.desc,
      p.image,
      JSON.stringify([p.image]),
      p.price,
      p.compare_price,
      p.stock,
      p.sku,
      JSON.stringify(variants),
      now,
      now
    ).run();
  }
}

// Backward compatibility alias
export async function seedShopHongToIfNeeded(db, storeId = "shophongto") {
  return seedTenantCatalog(db, storeId, false);
}

async function verifyStoreAccess(request, env, targetStoreId, getSessionFn) {
  if (typeof getSessionFn !== "function") return { ok: true };
  const session = await getSessionFn(request, env);
  if (!session) {
    return { ok: false, status: 401, error: "UNAUTHENTICATED", message: "Yêu cầu đăng nhập để thực hiện thao tác này." };
  }
  const isPlatform = session.role === "platform_admin";
  const isAuthorizedStore = session.store_id === targetStoreId;
  if (!isPlatform && !isAuthorizedStore) {
    return { ok: false, status: 403, error: "FORBIDDEN", message: `Không có quyền thao tác trên cửa hàng '${targetStoreId}'.` };
  }
  return { ok: true, session };
}

function storedProductImages(row) {
  let list;
  try { list = JSON.parse(row?.images_json || "[]"); } catch {}
  const values = Array.isArray(list) ? list.filter(src => typeof src === "string" && src.trim()) : [];
  if (!values.length && row?.image) values.push(row.image);
  return [...new Set(values)];
}

function productError(status, message) {
  return Response.json({ok: false, error: "VALIDATION_ERROR", message}, {status});
}

async function productAlbum(db, storeId, body, current, requestUrl) {
  const previous = storedProductImages(current);
  let input;
  if (Object.hasOwn(body, "images")) {
    if (!Array.isArray(body.images)) return productError(400, "Album phải là danh sách ảnh.");
    input = body.images;
  } else if (Object.hasOwn(body, "image")) {
    if (typeof body.image !== "string") return productError(400, "Ảnh chính không hợp lệ.");
    const cover = body.image.trim();
    input = cover ? [cover, ...previous.slice(1)] : [];
  } else {
    return previous;
  }
  const unique = new Set();
  for (const value of input) {
    if (typeof value !== "string" || !value.trim()) return productError(400, "Địa chỉ ảnh không hợp lệ.");
    let src = value.trim();
    if (!(/^data:image\//i.test(src) && previous.includes(src))) {
      if (src.length > 4096 || src.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(src)
          || (!src.startsWith("/") && !/^https:\/\//i.test(src))) {
        return productError(400, "Hãy dùng đường dẫn ảnh nội bộ hoặc HTTPS.");
      }
      let parsed, path;
      try {
        parsed = new URL(src, requestUrl);
        path = decodeURIComponent(parsed.pathname);
      } catch { return productError(400, "Địa chỉ ảnh không hợp lệ."); }
      if (parsed.username || parsed.password || path.startsWith("//") || /[\\%\u0000-\u001f]/.test(path) || /(?:^|\/)\.\.(?:\/|$)/.test(path)) {
        return productError(400, "Đường dẫn ảnh không hợp lệ.");
      }
      const media = /^\/api\/public\/media\/([a-zA-Z0-9_-]+)$/.exec(path);
      if (media) {
        const asset = await db.prepare("SELECT id FROM media_assets WHERE id = ? AND tenant_id = ?")
          .bind(media[1], storeId).first();
        if (!asset) return productError(403, "Ảnh thư viện không thuộc cửa hàng này.");
        src = "/api/public/media/" + media[1];
      } else if (parsed.origin === requestUrl.origin) {
        if (/^\/api\//i.test(path) || !/\.(avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i.test(path)) {
          return productError(400, "Đường dẫn nội bộ phải trỏ tới tệp ảnh.");
        }
        src = parsed.pathname + parsed.search;
      } else {
        src = parsed.href;
      }
    }
    unique.add(src);
    if (unique.size > 8) return productError(400, "Mỗi sản phẩm có tối đa 8 ảnh.");
  }
  return [...unique];
}

export function variantDisplayLabel(v) {
  return [v.color, v.option].filter(Boolean).join(" / ") || v.label || "Tiêu chuẩn";
}

async function normalizeProductVariants(db, storeId, raw, images, current, url) {
  if (!Array.isArray(raw) || !raw.length) return productError(400, "Cần ít nhất một quy cách.");
  const variants = [];
  const skus = new Set();
  const combinations = new Set();
  const resolvedImages = new Map();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") return productError(400, "Quy cách không hợp lệ.");
    for (const key of ["sku", "label", "color", "color_hex", "option", "image"]) {
      if (entry[key] != null && typeof entry[key] !== "string") return productError(400, "Trường quy cách cần là văn bản.");
    }
    const sku = (entry.sku || "").trim().toUpperCase();
    const color = (entry.color || "").trim().normalize("NFC");
    const option = (entry.option || "").trim().normalize("NFC");
    const hex = (entry.color_hex || "").trim();
    if (!sku || skus.has(sku)) return productError(400, "Thiếu hoặc trùng mã SKU.");
    skus.add(sku);
    if (hex && (!color || !/^#[0-9a-f]{6}$/i.test(hex))) return productError(400, "Mã màu cần có tên màu và dạng #RRGGBB.");
    if (color || option) {
      const key = JSON.stringify([color.toLowerCase(), option.toLowerCase()]);
      if (combinations.has(key)) return productError(400, "Trùng tổ hợp màu và quy cách.");
      combinations.add(key);
    }
    const variant = {sku, label: variantDisplayLabel({color, option, label: entry.label?.trim()}),
      price: Number(entry.price), stock: Number(entry.stock)};
    if (![variant.price, variant.stock].every(n => Number.isSafeInteger(n) && n >= 0)) {
      return productError(400, "Giá và tồn kho phải là số nguyên không âm.");
    }
    if (color) variant.color = color;
    if (hex) variant.color_hex = hex;
    if (option) variant.option = option;
    if (entry.image?.trim()) {
      const src = entry.image.trim();
      if (!resolvedImages.has(src)) {
        const checked = await productAlbum(db, storeId, {images:[src]}, current, url);
        if (checked instanceof Response) return checked;
        if (!images.includes(checked[0])) return productError(400, "Ảnh quy cách phải nằm trong album sản phẩm.");
        resolvedImages.set(src, checked[0]);
      }
      variant.image = resolvedImages.get(src);
    }
    variants.push(variant);
  }
  return variants;
}

async function saveProduct(db, targetStore, id, body, url, upsert) {
  const current = await db.prepare("SELECT * FROM tenant_products WHERE id = ? AND store_id = ?")
    .bind(id, targetStore).first();
  if (!current && !upsert) return productError(404, "Không tìm thấy sản phẩm của cửa hàng.");
  const status = Object.hasOwn(body, "status") ? body.status : "active";
  if (!["active", "hidden", "draft"].includes(status)) return productError(400, "Trạng thái không hợp lệ.");
  const name = String(body.name ?? current?.name ?? "").trim();
  if (!name) return productError(400, "Tên sản phẩm không được để trống.");
  const images = await productAlbum(db, targetStore, body, current, url);
  if (images instanceof Response) return images;
  let categoryId = body.categoryId || body.category_id || null;
  if (!categoryId && (body.category || body.categoryName || body.category_name)) {
    const catName = String(body.category || body.categoryName || body.category_name).trim();
    if (catName) {
      const found = await db.prepare("SELECT id FROM tenant_categories WHERE store_id = ? AND (LOWER(name) = LOWER(?) OR id = ?)").bind(targetStore, catName, catName).first();
      if (found) {
        categoryId = found.id;
      } else {
        // Auto-create category if missing
        const newCatId = "cat_" + Date.now().toString(36);
        const newCatSlug = catName.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
        const nowTime = new Date().toISOString();
        await db.prepare(`
          INSERT OR IGNORE INTO tenant_categories (id, store_id, name, slug, icon, image, desc, display_order, is_active, created_at, updated_at)
          VALUES (?, ?, ?, ?, 'fa-solid fa-folder', '', '', 99, 1, ?, ?)
        `).bind(newCatId, targetStore, catName, newCatSlug, nowTime, nowTime).run().catch(() => {});
        categoryId = newCatId;
      }
    }
  }
  const rawSlug = (body.slug || name).trim().toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const slug = rawSlug || ("prod-" + Date.now());
  const brand = (body.brand || "").trim();
  const badge = (body.badge || "").trim();
  const desc = (body.desc || "").trim();
  const price = Number(body.price) || 0;
  const rawCompare = body.compare_price ?? body.comparePrice ?? 0;
  const comparePrice = Number(rawCompare);
  if (!["string", "number"].includes(typeof rawCompare) || !Number.isSafeInteger(comparePrice) || comparePrice < 0) {
    return productError(400, "Giá gốc phải là số nguyên không âm.");
  }
  const stock = Number(body.stock) || 0;
  const sku = (body.sku || body.variants?.[0]?.sku || current?.sku || ("SKU-" + slug.slice(0, 10).toUpperCase() + "-" + Math.floor(Math.random() * 899 + 100))).trim().toUpperCase();
  const writeAlbum = !current || Object.hasOwn(body, "images") || Object.hasOwn(body, "image");
  const writeVariants = !current || Object.hasOwn(body, "variants");
  const oldVariants = JSON.parse(current?.variants_json || "[]");
  let variants = oldVariants;
  if (writeVariants) {
    variants = await normalizeProductVariants(db, targetStore,
      body.variants ?? [{sku, price, stock}], images, current, url);
    if (variants instanceof Response) return variants;
  } else if (writeAlbum) {
    variants = oldVariants.map(v => v.image && !images.includes(v.image) ? {...v, image:""} : v);
  }
  const productType = (body.product_type || body.productType || "general").trim();
  const sellingMode = (body.selling_mode || body.sellingMode || current?.selling_mode || "listed").trim();
  const prices = variants.length ? variants.map(v => Number(v.price)) : [Number(body.price ?? current?.price)];
  if (sellingMode === "listed" && comparePrice > 0 && !prices.some(v => v > 0 && v < comparePrice)) {
    return productError(400, "Giá gốc phải lớn hơn ít nhất một giá bán.");
  }
  if (sellingMode === "listed" && (writeVariants || Object.hasOwn(body,"selling_mode") || Object.hasOwn(body,"sellingMode")) && prices.some(v => !(v > 0))) {
    return productError(400, "Giá bán niêm yết phải lớn hơn 0.");
  }
  const priceDisplayText = (body.price_display_text || body.priceDisplayText || "").trim();
  let attributesJson = "[]";
  if (Array.isArray(body.attributes)) {
    attributesJson = JSON.stringify(body.attributes);
  } else if (typeof body.attributes === "string" && body.attributes.trim()) {
    attributesJson = body.attributes.trim();
  } else if (typeof body.attributes_json === "string" && body.attributes_json.trim()) {
    attributesJson = body.attributes_json.trim();
  }
  const b2bQuoteEnabled = (body.b2b_quote_enabled || body.b2bQuoteEnabled) ? 1 : 0;
  const b2bQuoteNote = (body.b2b_quote_note || body.b2bQuoteNote || "").trim();
  const now = new Date().toISOString();

  // Updates only touch fields supplied by the caller, including for legacy POST upserts.
  const fields = {};
  function field(column, value, ...aliases) {
    if (!current || [column, ...aliases].some(key => Object.hasOwn(body, key))) fields[column] = value;
  }
  field("status", status);
  field("name", name);
  field("category_id", categoryId, "categoryId", "category", "categoryName", "category_name");
  field("brand", brand);
  field("badge", badge);
  field("desc", desc);
  field("price", price);
  field("compare_price", comparePrice, "comparePrice");
  field("stock", stock);
  field("sku", sku);
  if (writeVariants) {
    fields.stock = variants.reduce((sum, variant) => sum + variant.stock, 0);
    fields.price = variants.reduce((minimum, variant) => Math.min(minimum, variant.price), variants[0].price);
    if (!Number.isSafeInteger(fields.stock)) return productError(400, "Tổng tồn kho quá lớn.");
  }
  if (writeVariants || variants.some((v, i) => v !== oldVariants[i])) fields.variants_json = JSON.stringify(variants);
  field("product_type", productType, "productType");
  field("selling_mode", sellingMode, "sellingMode");
  field("price_display_text", priceDisplayText, "priceDisplayText");
  field("attributes_json", attributesJson, "attributes");
  field("b2b_quote_enabled", b2bQuoteEnabled, "b2bQuoteEnabled");
  field("b2b_quote_note", b2bQuoteNote, "b2bQuoteNote");
  if (writeAlbum) {
    fields.image = images[0] || "";
    fields.images_json = JSON.stringify(images);
  }
  // Check SKU ownership in the write statement itself so concurrent product saves cannot
  // claim the same SKU. json_each covers secondary SKUs as well as the legacy parent.
  const checkSkus = writeVariants || Object.hasOwn(body, "sku");
  const skuGuard = checkSkus ? `AND NOT EXISTS (SELECT 1 FROM tenant_products p, json_each(?) wanted
    WHERE p.store_id = ? AND p.id <> ? AND (
      UPPER(TRIM(p.sku)) = wanted.value OR EXISTS (
        SELECT 1 FROM json_each(p.variants_json) v WHERE UPPER(TRIM(json_extract(v.value, '$.sku'))) = wanted.value
      )))` : "";
  const skuParams = checkSkus ? [JSON.stringify([fields.sku ?? current?.sku, ...variants.map(v => v.sku)]
    .filter(Boolean).map(s => s.trim().toUpperCase())), targetStore, id] : [];
  fields.updated_at = now;
  let saved;
  if (current) {
    const keys = Object.keys(fields);
    const params = [...Object.values(fields), id, targetStore];
    // An album edit and a stock mutation must not overwrite each other’s variant data.
    const guardAlbum = writeAlbum || writeVariants;
    if (guardAlbum) params.push(current.image, current.images_json, current.variants_json);
    saved = await db.prepare(`UPDATE tenant_products SET ${keys.map(k => k + " = ?").join(", ")}
      WHERE id = ? AND store_id = ? ${guardAlbum ? "AND image IS ? AND images_json IS ? AND variants_json IS ?" : ""} ${skuGuard}
      RETURNING name, category_id, price, stock, sku`).bind(...params, ...skuParams).first();
  } else {
    Object.assign(fields, {id, store_id: targetStore, slug, created_at: now});
    const keys = Object.keys(fields);
    saved = await db.prepare(`INSERT INTO tenant_products (${keys.join(", ")})
      SELECT ${keys.map(() => "?").join(", ")} WHERE 1 ${skuGuard} ON CONFLICT DO NOTHING
      RETURNING name, category_id, price, stock, sku`).bind(...Object.values(fields), ...skuParams).first();
  }
  if (!saved) return productError(409, "Sản phẩm đã thay đổi hoặc trùng mã. Vui lòng tải lại.");
  return Response.json({ok: true, id, name: saved.name, categoryId: saved.category_id,
    price: saved.price, stock: saved.stock, sku: saved.sku, storeId: targetStore}, {status: upsert ? 201 : 200});
}

export async function handleCommerceCatalogApi(request, env, url, getSessionFn = null, checkWrite = null, hostCtx = null, checkOrigin = null) {
  if (!env?.DB) {
    return new Response(JSON.stringify({ ok: false, error: "DB_UNAVAILABLE", message: "Chưa kết nối cơ sở dữ liệu." }), {
      status: 503,
      headers: { "Content-Type": "application/json; charset=utf-8" }
    });
  }

  const pathname = url.pathname;
  const method = request.method.toUpperCase();
  const isTenantHost = Boolean(hostCtx && hostCtx.kind === "tenant_host");

  const requiresOriginGuard =
    (pathname.startsWith("/api/tenant/") && !["GET", "HEAD", "OPTIONS"].includes(method)) ||
    (pathname === "/api/public/b2b-quotes" && (method === "PATCH" || method === "PUT"));
  if (requiresOriginGuard && typeof checkOrigin === "function") {
    const originError = checkOrigin(request, url);
    if (originError) return originError;
  }

  let storeId = "";
  let preParsedQuoteBody = null;
  if (pathname === "/api/public/b2b-quotes" && method === "POST") {
    if (isTenantHost) {
      if (typeof env.DB.batch !== "function") {
        return new Response(JSON.stringify({ ok: false, code: "TRANSACTIONAL_WRITE_UNAVAILABLE", error: "Cơ sở dữ liệu không hỗ trợ giao dịch ghi nguyên tử." }), {
          status: 503,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
      const originCheck = requireStrictSameOrigin(request, url);
      if (!originCheck.ok) {
        return new Response(JSON.stringify({ ok: false, code: originCheck.code, error: originCheck.error }), {
          status: originCheck.status,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
    }
    try {
      const parsed = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return new Response(JSON.stringify({ ok: false, code: "INVALID_JSON", error: "Dữ liệu JSON không hợp lệ." }), {
          status: 400,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
      preParsedQuoteBody = parsed;
    } catch {
      return new Response(JSON.stringify({ ok: false, code: "INVALID_JSON", error: "Dữ liệu JSON không hợp lệ." }), {
        status: 400,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }
    // Validate identifier fields (storeId, shop, productId) BEFORE DDL & seed on BOTH main and tenant hosts
    for (const idField of ["storeId", "shop", "productId"]) {
      if (Object.prototype.hasOwnProperty.call(preParsedQuoteBody, idField) && preParsedQuoteBody[idField] !== undefined && typeof preParsedQuoteBody[idField] !== "string") {
        return new Response(JSON.stringify({ ok: false, code: "INVALID_STORE_PARAM", error: `Trường ${idField} phải là chuỗi ký tự.` }), {
          status: 400,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
    }
    for (const field of ["customerName", "name", "customerPhone", "phone", "customerEmail", "email", "organizationName", "orgName", "notes", "note", "productName", "sku"]) {
      if (Object.prototype.hasOwnProperty.call(preParsedQuoteBody, field) && preParsedQuoteBody[field] !== undefined && typeof preParsedQuoteBody[field] !== "string") {
        return new Response(JSON.stringify({ ok: false, code: "INVALID_FIELD_TYPE", error: `Trường ${field} phải là chuỗi ký tự.` }), {
          status: 400,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
    }
    if (isTenantHost) {
      const conflictCheck = verifyNoConflictingStoreParams(url, preParsedQuoteBody, hostCtx);
      if (!conflictCheck.ok) {
        return new Response(JSON.stringify({ ok: false, code: conflictCheck.code, error: conflictCheck.error }), {
          status: conflictCheck.status,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
      const expCheck = verifyExpectedStoreId(request, preParsedQuoteBody, hostCtx);
      if (!expCheck.ok) {
        return new Response(JSON.stringify({ ok: false, code: expCheck.code, error: expCheck.error }), {
          status: expCheck.status,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
      const reqName = (preParsedQuoteBody.customerName || preParsedQuoteBody.name || "").trim();
      const reqPhone = (preParsedQuoteBody.customerPhone || preParsedQuoteBody.phone || "").trim();
      if (!reqName || !reqPhone) {
        return new Response(JSON.stringify({ ok: false, error: "VALIDATION_ERROR", message: "Vui lòng nhập họ tên và số điện thoại liên hệ." }), {
          status: 400,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
      storeId = hostCtx.tenantId;
    } else {
      storeId = (url.searchParams.get("storeId") || "").trim().toLowerCase();
      if (!storeId) {
        const host = request.headers.get("host") || "";
        const hostParts = host.split('.');
        if (hostParts.length >= 3 && hostParts[0] !== 'www' && hostParts[0] !== 'staging') {
          storeId = hostParts[0].toLowerCase();
        }
      }
      if (!storeId) storeId = "shophongto";
    }
  } else if (isTenantHost) {
    const conflictCheck = verifyNoConflictingStoreParams(url, null, hostCtx);
    if (!conflictCheck.ok) {
      return new Response(JSON.stringify({ ok: false, code: conflictCheck.code, error: conflictCheck.error }), {
        status: conflictCheck.status,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }
    storeId = hostCtx.tenantId;
  } else {
    storeId = (url.searchParams.get("storeId") || "").trim().toLowerCase();
    if (!storeId) {
      const host = request.headers.get("host") || "";
      const hostParts = host.split('.');
      if (hostParts.length >= 3 && hostParts[0] !== 'www' && hostParts[0] !== 'staging') {
        storeId = hostParts[0].toLowerCase();
      }
    }
    if (!storeId) storeId = "shophongto";
  }

  await ensureCommerceCatalogTables(env.DB);

  async function catalogAccess(targetStore) {
    const access = await verifyStoreAccess(request, env, targetStore, getSessionFn);
    if (!access.ok || !checkWrite || ["GET", "HEAD", "OPTIONS"].includes(method)) return access;
    const denied = await checkWrite(env.DB, targetStore);
    if (!denied) return access;
    const reason = await denied.json();
    return { ok: false, status: denied.status, error: reason.code, message: reason.error };
  }

  const privateRead = ["/api/tenant/catalog", "/api/tenant/products", "/api/tenant/categories"].includes(pathname);
  if (privateRead && (method === "GET" || method === "HEAD")) {
    const auth = await catalogAccess(storeId);
    if (!auth.ok) return Response.json({ok:false, error:auth.error, message:auth.message}, {status:auth.status});
  }

  // Auto seed default for tenant on first call if needed
  if (storeId === "shophongto" || storeId === "thao-rita") {
    await seedTenantCatalog(env.DB, storeId, false);
  }

  // 0. RESET catalog to sample preset (tenant-aware)
  if (pathname === "/api/tenant/catalog/reset" && method === "POST") {
    let body = {};
    try { body = await request.json(); } catch {}
    const targetStore = (body.storeId || url.searchParams.get("storeId") || storeId || "shophongto").trim().toLowerCase();
    const access = await catalogAccess(targetStore);
    if (!access.ok) return Response.json({ ok: false, error: access.error, message: access.message }, { status: access.status });
    // These legacy presets use product IDs reserved for their original stores.
    if (!["shophongto", "thao-rita"].includes(targetStore)) {
      return Response.json({ ok: false, error: "PRESET_UNAVAILABLE", message: "Cửa hàng này chưa có bộ sản phẩm mẫu riêng." }, { status: 409 });
    }
    await seedTenantCatalog(env.DB, targetStore, true);
    return new Response(JSON.stringify({
      ok: true,
      message: `Đã khôi phục thành công danh mục và sản phẩm mẫu cho cửa hàng '${targetStore}'.`,
      storeId: targetStore
    }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" }
    });
  }

  // 1. GET full catalog for store (Public Storefront & Tenant Admin)
  if ((pathname === "/api/tenant/catalog" || pathname === "/api/public/catalog") && (method === "GET" || method === "HEAD")) {
    const settings = await env.DB.prepare(
      "SELECT store_id, store_name, logo, banner, hotline, zalo, email, address, subdomain, theme_color, updated_at FROM tenant_store_settings WHERE store_id = ?"
    ).bind(storeId).first();
    if (pathname === "/api/public/catalog" && !settings) {
      const known = await env.DB.prepare(
        "SELECT 1 FROM tenant_products WHERE store_id=? UNION ALL SELECT 1 FROM store_memberships WHERE store_id=? AND status='active' LIMIT 1"
      ).bind(storeId, storeId).first();
      if (!known) return Response.json({ok:false,error:"STORE_NOT_FOUND"}, {status:404});
    }
    let studioHero = null;
    let studioHeader = null;
    let studioFeatures = null;
    let studioTestimonials = null;
    try {
      const pageRow = await env.DB.prepare(
        "SELECT blocks_json FROM staging_studio_pages WHERE store_id = ? AND page_key = 'home' AND revision_kind='published' LIMIT 1"
      ).bind(storeId).first();
      if (pageRow && pageRow.blocks_json) {
        const blocks = JSON.parse(pageRow.blocks_json);
        if (Array.isArray(blocks)) {
          const hBlock = blocks.find(b => b && b.type === 'hero');
          if (hBlock) {
            studioHero = {
              heading: hBlock.heading || '',
              subtitle: hBlock.subtitle || hBlock.description || '',
              badge: hBlock.badge || hBlock.eyebrow || '',
              cta: hBlock.cta || '',
              cta2: hBlock.cta2 || '',
              image: hBlock.image || '',
              bg: hBlock.bg || ''
            };
          }
          const hdrBlock = blocks.find(b => b && b.type === 'header');
          if (hdrBlock) {
            studioHeader = {
              heading: hdrBlock.heading || '',
              subtitle: hdrBlock.subtitle || '',
              cta: hdrBlock.cta || '',
              bg: hdrBlock.bg || ''
            };
          }
          const featBlock = blocks.find(b => b && b.type === 'features');
          if (featBlock) {
            studioFeatures = {
              heading: featBlock.heading || '',
              subtitle: featBlock.subtitle || '',
              items: Array.isArray(featBlock.items) ? featBlock.items : []
            };
          }
          const testBlock = blocks.find(b => b && b.type === 'testimonials');
          if (testBlock) {
            studioTestimonials = {
              heading: testBlock.heading || '',
              subtitle: testBlock.subtitle || '',
              reviews: Array.isArray(testBlock.reviews) ? testBlock.reviews : []
            };
          }
        }
      }
    } catch (e) {
      console.warn('[Catalog] Error fetching studio blocks:', e);
    }
    const visibility = pathname === "/api/public/catalog" ? " AND p.status = 'active'" : "";
    const categories = await env.DB.prepare(`
      SELECT c.*, (SELECT COUNT(*) FROM tenant_products p WHERE p.category_id = c.id AND p.store_id = c.store_id${visibility}) as product_count
      FROM tenant_categories c
      WHERE c.store_id = ?
      ORDER BY c.display_order ASC, c.created_at ASC
    `).bind(storeId).all();

    const products = await env.DB.prepare(`
      SELECT p.*, c.name as category_name, c.slug as category_slug
      FROM tenant_products p
      LEFT JOIN tenant_categories c ON c.id = p.category_id AND c.store_id = p.store_id
      WHERE p.store_id = ?${visibility}
      ORDER BY p.created_at DESC
    `).bind(storeId).all();

    // DTO Whitelist Projection: sanitize sensitive internal data (cost_price, weighted_avg_cost, internal notes)
    const formattedProducts = (products.results || []).map(row => {
      let variants = [];
      try { variants = JSON.parse(row.variants_json || "[]"); } catch {}
      const images = storedProductImages(row);
      return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        brand: row.brand || "",
        badge: row.badge || "",
        desc: row.desc || "",
        image: images[0] || "",
        images,
        price: Number(row.price) || 0,
        compare_price: Number(row.compare_price) || 0,
        stock: Number(row.stock) || 0,
        sku: row.sku || "",
        category_id: row.category_id || null,
        category_name: row.category_name || "",
        category_slug: row.category_slug || "",
        product_type: row.product_type || "general",
        selling_mode: row.selling_mode || "listed",
        price_display_text: row.price_display_text || "",
        attributes: (() => { try { return JSON.parse(row.attributes_json || "[]"); } catch { return []; } })(),
        b2b_quote_enabled: Number(row.b2b_quote_enabled) || 0,
        b2b_quote_note: row.b2b_quote_note || "",
        variants: variants.length ? variants.map(v => ({
          sku: v.sku || row.sku,
          label: variantDisplayLabel(v),
          ...(v.color ? {color:v.color} : {}),
          ...(v.color_hex ? {color_hex:v.color_hex} : {}),
          ...(v.option ? {option:v.option} : {}),
          ...(v.image ? {image:v.image} : {}),
          price: Number(v.price ?? row.price) || 0,
          stock: Number(v.stock) || 0
        })) : [{ sku: row.sku, label: "Tiêu chuẩn", price: Number(row.price) || 0, stock: Number(row.stock) || 0 }],
        status: row.status || "active"
      };
    });

    const effectivePayment = await getEffectiveTenantPaymentSettings(env.DB, storeId);
    const publicPayment = toPublicPaymentSettings(effectivePayment);

    return new Response(JSON.stringify({
      ok: true,
      storeId,
      payment: publicPayment,
      settings: {
        ...(settings || {
          store_id: storeId,
          store_name: "Cửa hàng " + storeId,
          hotline: "",
          zalo: "",
          email: "",
          address: "",
          theme_color: "#e11d48"
        }),
        bank_bin: publicPayment.bankBin,
        bank_name: publicPayment.bankName,
        bank_account_no: publicPayment.bankAccountNo,
        bank_account_name: publicPayment.bankAccountName,
        builder_hero: studioHero,
        builder_header: studioHeader,
        builder_features: studioFeatures,
        builder_testimonials: studioTestimonials
      },
      categories: categories.results || [],
      products: formattedProducts,
      syncedAt: new Date().toISOString()
    }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
    });
  }

  // 2. Categories CRUD
  if (pathname === "/api/tenant/categories") {
    if (method === "GET") {
      const res = await env.DB.prepare(`
        SELECT c.*, (SELECT COUNT(*) FROM tenant_products p WHERE p.category_id = c.id AND p.store_id = c.store_id) as product_count
        FROM tenant_categories c
        WHERE c.store_id = ?
        ORDER BY c.display_order ASC, c.created_at ASC
      `).bind(storeId).all();
      return new Response(JSON.stringify({ ok: true, categories: res.results || [] }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    if (method === "DELETE") {
      const catId = url.searchParams.get("id");
      if (!catId) {
        return new Response(JSON.stringify({ ok: false, error: "VALIDATION_ERROR", message: "Thiếu id danh mục cần xóa." }), { status: 400 });
      }
      const auth = await catalogAccess(storeId);
      if (!auth.ok) {
        return new Response(JSON.stringify({ ok: false, error: auth.error, message: auth.message }), {
          status: auth.status,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
      await env.DB.prepare("DELETE FROM tenant_categories WHERE id = ? AND store_id = ?").bind(catId, storeId).run();
      await env.DB.prepare("UPDATE tenant_products SET category_id = NULL WHERE category_id = ? AND store_id = ?").bind(catId, storeId).run();
      return new Response(JSON.stringify({ ok: true, message: "Đã xóa danh mục thành công.", id: catId }), { status: 200 });
    }

    if (method === "POST") {
      let body;
      try { body = await request.json(); } catch { body = {}; }
      const catObj = (body.category && typeof body.category === "object") ? body.category : body;
      const targetStore = (catObj.storeId || body.storeId || storeId).trim().toLowerCase();
      const auth = await catalogAccess(targetStore);
      if (!auth.ok) {
        return new Response(JSON.stringify({ ok: false, error: auth.error, message: auth.message }), {
          status: auth.status,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }

      const name = (catObj.name || body.name || "").trim();
      if (!name) {
        return new Response(JSON.stringify({ ok: false, error: "VALIDATION_ERROR", message: "Tên danh mục không được để trống." }), { status: 400 });
      }
      const rawSlug = (catObj.slug || body.slug || name).trim().toLowerCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      const slug = rawSlug || ("cat-" + Date.now());
      const id = catObj.id || body.id || ("cat-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
      const icon = (catObj.icon || body.icon || "fa-solid fa-folder").trim();
      const desc = (catObj.desc || body.desc || "").trim();
      const displayOrder = Number(catObj.sortOrder || catObj.displayOrder || catObj.display_order || body.displayOrder || body.sortOrder) || 0;
      const now = new Date().toISOString();

      await env.DB.prepare(`
        INSERT INTO tenant_categories (id, store_id, name, slug, icon, image, desc, display_order, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, icon = excluded.icon, desc = excluded.desc, display_order = excluded.display_order, updated_at = excluded.updated_at
      `).bind(id, targetStore, name, slug, icon, "", desc, displayOrder, now, now).run();

      return new Response(JSON.stringify({ ok: true, id, name, slug, icon, storeId: targetStore }), {
        status: 201,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }
  }

  // Delete / Update Category (Path Param)
  const catDelMatch = /^\/api\/tenant\/categories\/([^/]+)$/.exec(pathname);
  if (catDelMatch) {
    const catId = catDelMatch[1];
    const auth = await catalogAccess(storeId);
    if (!auth.ok && (method === "DELETE" || method === "PUT")) {
      return new Response(JSON.stringify({ ok: false, error: auth.error, message: auth.message }), {
        status: auth.status,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    if (method === "DELETE") {
      await env.DB.prepare("DELETE FROM tenant_categories WHERE id = ? AND store_id = ?").bind(catId, storeId).run();
      await env.DB.prepare("UPDATE tenant_products SET category_id = NULL WHERE category_id = ? AND store_id = ?").bind(catId, storeId).run();
      return new Response(JSON.stringify({ ok: true, message: "Đã xóa danh mục thành công." }), { status: 200 });
    }
    if (method === "PUT") {
      let body;
      try { body = await request.json(); } catch { body = {}; }
      const name = (body.name || "").trim();
      const icon = (body.icon || "fa-solid fa-folder").trim();
      const desc = (body.desc || "").trim();
      const displayOrder = Number(body.displayOrder) || 0;
      const now = new Date().toISOString();
      await env.DB.prepare(`
        UPDATE tenant_categories SET name = ?, icon = ?, desc = ?, display_order = ?, updated_at = ?
        WHERE id = ? AND store_id = ?
      `).bind(name, icon, desc, displayOrder, now, catId, storeId).run();
      return new Response(JSON.stringify({ ok: true, id: catId, name }), { status: 200 });
    }
  }

  // 3. Products CRUD
  if (pathname === "/api/tenant/products") {
    if (method === "DELETE") {
      const prodId = url.searchParams.get("id");
      if (!prodId) {
        return new Response(JSON.stringify({ ok: false, error: "VALIDATION_ERROR", message: "Thiếu id sản phẩm cần xóa." }), { status: 400 });
      }
      const auth = await catalogAccess(storeId);
      if (!auth.ok) {
        return new Response(JSON.stringify({ ok: false, error: auth.error, message: auth.message }), {
          status: auth.status,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
      await env.DB.prepare("DELETE FROM tenant_products WHERE id = ? AND store_id = ?").bind(prodId, storeId).run();
      return new Response(JSON.stringify({ ok: true, message: "Đã xóa sản phẩm thành công.", id: prodId }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    if (method === "GET") {
      const catId = url.searchParams.get("categoryId");
      let query = "SELECT p.*, c.name as category_name FROM tenant_products p LEFT JOIN tenant_categories c ON c.id = p.category_id WHERE p.store_id = ?";
      const params = [storeId];
      if (catId) {
        query += " AND p.category_id = ?";
        params.push(catId);
      }
      query += " ORDER BY p.created_at DESC";
      const stmt = env.DB.prepare(query);
      const res = await stmt.bind(...params).all();

      const sanitizedList = (res.results || []).map(row => {
        let variants = [];
        try { variants = JSON.parse(row.variants_json || "[]"); } catch {}
        const images = storedProductImages(row);
        return {
          id: row.id,
          name: row.name,
          slug: row.slug,
          brand: row.brand || "",
          badge: row.badge || "",
          desc: row.desc || "",
          image: images[0] || "",
          images,
          price: Number(row.price) || 0,
          compare_price: Number(row.compare_price) || 0,
          stock: Number(row.stock) || 0,
          sku: row.sku || "",
          category_id: row.category_id,
          category_name: row.category_name,
          product_type: row.product_type || "general",
          selling_mode: row.selling_mode || "listed",
          price_display_text: row.price_display_text || "",
          attributes: (() => { try { return JSON.parse(row.attributes_json || "[]"); } catch { return []; } })(),
          b2b_quote_enabled: Number(row.b2b_quote_enabled) || 0,
          b2b_quote_note: row.b2b_quote_note || "",
          variants,
          status: row.status || "active"
        };
      });

      return new Response(JSON.stringify({ ok: true, products: sanitizedList }), { status: 200 });
    }

    if (method === "POST") {
      let body;
      try { body = await request.json(); } catch { body = {}; }
      const targetStore = (body.storeId || storeId).trim().toLowerCase();
      const auth = await catalogAccess(targetStore);
      if (!auth.ok) {
        return new Response(JSON.stringify({ ok: false, error: auth.error, message: auth.message }), {
          status: auth.status,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }

      const id = body.id || ("PRD-" + crypto.randomUUID());
      return saveProduct(env.DB, targetStore, id, body, url, true);
    }
  }

  // Update / Delete single product
  const prodMatch = /^\/api\/tenant\/products\/([^/]+)$/.exec(pathname);
  if (prodMatch) {
    const prodId = prodMatch[1];
    const auth = await catalogAccess(storeId);
    if (!auth.ok && (method === "DELETE" || method === "PUT")) {
      return new Response(JSON.stringify({ ok: false, error: auth.error, message: auth.message }), {
        status: auth.status,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    if (method === "DELETE") {
      await env.DB.prepare("DELETE FROM tenant_products WHERE id = ? AND store_id = ?").bind(prodId, storeId).run();
      return new Response(JSON.stringify({ ok: true, message: "Đã xóa sản phẩm thành công." }), { status: 200 });
    }
    if (method === "PUT") {
      let body;
      try { body = await request.json(); } catch { body = {}; }
      return saveProduct(env.DB, storeId, prodId, body, url, false);
    }
  }

  // 4. Inventory Inflow API (Immutable Ledger & Idempotency)
  if (pathname === "/api/tenant/inventory/inflow" && method === "POST") {
    let body;
    try { body = await request.json(); } catch { body = {}; }
    const targetStore = (body.storeId || storeId).trim().toLowerCase();
    const auth = await catalogAccess(targetStore);
    if (!auth.ok) {
      return new Response(JSON.stringify({ ok: false, error: auth.error, message: auth.message }), {
        status: auth.status,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    const sku = String(body.sku || "").trim().toUpperCase();
    const qty = Number(body.qty);
    const unitCost = Math.max(0, Math.floor(Number(body.unit_cost_vnd) || 0));
    const idempotencyKey = (body.idempotency_key || body.idempotencyKey || "").trim();
    const note = (body.note || "").trim();

    if (!sku) {
      return new Response(JSON.stringify({ ok: false, error: "VALIDATION_ERROR", message: "Mã SKU không được để trống." }), { status: 400 });
    }
    if (!Number.isSafeInteger(qty) || qty <= 0) {
      return new Response(JSON.stringify({ ok: false, error: "VALIDATION_ERROR", message: "Số lượng nhập kho phải lớn hơn 0." }), { status: 400 });
    }
    if (!idempotencyKey) {
      return new Response(JSON.stringify({ ok: false, error: "MISSING_IDEMPOTENCY_KEY", message: "Yêu cầu cung cấp idempotency_key để chống ghi trùng lặp giao dịch." }), { status: 400 });
    }

    // Check idempotency in ledger
    const existing = await env.DB.prepare(
      "SELECT * FROM inventory_ledgers WHERE store_id = ? AND idempotency_key = ?"
    ).bind(targetStore, idempotencyKey).first();

    if (existing) {
      return new Response(JSON.stringify({
        ok: true,
        replayed: true,
        message: "Giao dịch đã được ghi nhận trước đó (Idempotent Replay).",
        transaction: existing
      }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    const {results: candidates} = await env.DB.prepare(`
      SELECT * FROM tenant_products p WHERE store_id = ? AND
        (UPPER(TRIM(sku)) = ? OR EXISTS (
          SELECT 1 FROM json_each(p.variants_json) v WHERE UPPER(TRIM(json_extract(v.value, '$.sku'))) = ?
        )) LIMIT 2
    `).bind(targetStore, sku, sku).all();
    if (!candidates.length) return productError(404, "Không tìm thấy SKU trong cửa hàng.");
    if (candidates.length !== 1) return productError(409, "SKU trùng ở nhiều sản phẩm.");
    const product = candidates[0];
    const variants = JSON.parse(product.variants_json || "[]");
    const matches = variants.filter(v => String(v.sku || (variants.length === 1 ? product.sku : "")).trim().toUpperCase() === sku);
    if (variants.length && matches.length !== 1) return productError(409, "Cần chọn mã SKU riêng của quy cách.");
    const currentStock = Number(product.stock) || 0;
    const currentWac = Number(product.weighted_avg_cost || product.cost_price) || 0;
    const nextStock = currentStock + qty;
    const nextWac = nextStock > 0 ? Math.round(((currentStock * currentWac) + (qty * unitCost)) / nextStock) : unitCost;

    const ledgerId = "led-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const now = new Date().toISOString();

    if (matches.length) matches[0].stock = Number(matches[0].stock || 0) + qty;
    const nextVariantStock = matches.length ? matches[0].stock : nextStock;
    // A concurrent write invalidates the stock snapshot. NULL qty_change aborts the
    // transaction before the ledger or any inventory change can become visible.
    const ledger = env.DB.prepare(`
      INSERT INTO inventory_ledgers (id, store_id, sku, movement_type, qty_change, unit_cost_vnd,
        running_stock, weighted_avg_cost_vnd, idempotency_key, note, created_at)
      VALUES (?, ?, ?, 'inward', (SELECT ? FROM tenant_products WHERE id = ? AND store_id = ?
        AND stock IS ? AND variants_json IS ?), ?, ?, ?, ?, ?, ?)
    `).bind(ledgerId, targetStore, sku, qty, product.id, targetStore, product.stock, product.variants_json,
      unitCost, nextVariantStock, nextWac, idempotencyKey, note, now);
    const update = env.DB.prepare(`
      UPDATE tenant_products SET stock = ?, cost_price = ?, weighted_avg_cost = ?, variants_json = ?, updated_at = ?
      WHERE id = ? AND store_id = ?
    `).bind(nextStock, nextWac, nextWac, variants.length ? JSON.stringify(variants) : product.variants_json,
      now, product.id, targetStore);
    try {
      await env.DB.batch([ledger, update]);
    } catch (error) {
      const replay = await env.DB.prepare("SELECT * FROM inventory_ledgers WHERE store_id = ? AND idempotency_key = ?")
        .bind(targetStore, idempotencyKey).first();
      if (replay) return Response.json({ok:true, replayed:true, transaction:replay});
      if (/inventory_ledgers\.(qty_change|idempotency_key)/i.test(String(error?.message))) {
        return productError(409, "Dữ liệu kho vừa thay đổi. Vui lòng tải lại và thử lại.");
      }
      throw error;
    }
    return new Response(JSON.stringify({
      ok: true,
      replayed: false,
      message: "Nhập kho thành công và đã ghi sổ giao dịch bất biến.",
      transaction: {
        id: ledgerId,
        store_id: targetStore,
        sku,
        movement_type: "inward",
        qty_change: qty,
        unit_cost_vnd: unitCost,
        previous_stock: nextVariantStock - qty,
        running_stock: nextVariantStock,
        weighted_avg_cost_vnd: nextWac,
        idempotency_key: idempotencyKey,
        note,
        created_at: now
      }
    }), {
      status: 201,
      headers: { "Content-Type": "application/json; charset=utf-8" }
    });
  }

  // 5. Tenant Settings (store profile only; bank/payment settings live at /api/tenant/payment-settings)
  if (pathname === "/api/tenant/settings") {
    const session = typeof getSessionFn === "function" ? await getSessionFn(request, env) : null;
    if (!session) {
      return new Response(JSON.stringify({ ok: false, error: "UNAUTHORIZED", message: "Vui lòng đăng nhập để truy cập cấu hình cửa hàng." }), {
        status: 401,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }
    const isPlatformAdmin = String(session.role || "").toLowerCase() === "platform_admin";
    const sessionStoreId = String(session.store_id || "").trim().toLowerCase();

    if (method === "GET") {
      const requestedStore = (url.searchParams.get("storeId") || "").trim().toLowerCase();
      if (requestedStore && requestedStore !== sessionStoreId && !isPlatformAdmin) {
        return new Response(JSON.stringify({ ok: false, error: "CROSS_TENANT_FORBIDDEN", message: "Không được truy cập cấu hình của cửa hàng khác." }), {
          status: 403,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
      const targetStore = (requestedStore && isPlatformAdmin) ? requestedStore : sessionStoreId;
      const auth = await catalogAccess(targetStore);
      if (!auth.ok) {
        return new Response(JSON.stringify({ ok: false, error: auth.error, message: auth.message }), {
          status: auth.status,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
      const row = await env.DB.prepare("SELECT store_id, store_name, logo, banner, hotline, zalo, email, address, subdomain, theme_color, industry, updated_at FROM tenant_store_settings WHERE store_id = ?").bind(targetStore).first();
      return new Response(JSON.stringify({ ok: true, storeId: targetStore, settings: row ? { ...row, industry: row.industry || "" } : { store_id: targetStore, industry: "" } }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
      });
    }
    if (method === "POST" || method === "PUT") {
      let body;
      try { body = await request.json(); } catch { body = {}; }
      const forbiddenPaymentKeys = [
        "bankName", "bank_name", "bankAccountNo", "bank_account_no",
        "bankAccountName", "bank_account_name", "bankBin", "bank_bin",
        "codEnabled", "cod_enabled", "vietqrEnabled", "vietqr_enabled", "showBankInFooter", "show_bank_in_footer"
      ];
      if (body && typeof body === "object" && forbiddenPaymentKeys.some((k) => body[k] !== undefined)) {
        return new Response(JSON.stringify({
          ok: false,
          code: "PAYMENT_SETTINGS_SEPARATE_ENDPOINT",
          error: "PAYMENT_SETTINGS_SEPARATE_ENDPOINT",
          message: "Cấu hình nhận tiền và tài khoản ngân hàng chỉ được cập nhật qua mục Nhận tiền & Thanh toán (/api/tenant/payment-settings)."
        }), {
          status: 400,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }

      const requestedStore = String(body.storeId || url.searchParams.get("storeId") || "").trim().toLowerCase();
      if (requestedStore && requestedStore !== sessionStoreId && !isPlatformAdmin) {
        return new Response(JSON.stringify({ ok: false, error: "CROSS_TENANT_FORBIDDEN", message: "Không được cập nhật cấu hình của cửa hàng khác." }), {
          status: 403,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
      const targetStore = (requestedStore && isPlatformAdmin) ? requestedStore : sessionStoreId;
      const auth = await catalogAccess(targetStore);
      if (!auth.ok) {
        return new Response(JSON.stringify({ ok: false, error: auth.error, message: auth.message }), {
          status: auth.status,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }

      const hasIndustry = Object.prototype.hasOwnProperty.call(body, "industry");
      const rawIndustry = hasIndustry ? String(body.industry ?? "").trim().toLowerCase() : undefined;
      if (hasIndustry && !ALLOWED_TENANT_INDUSTRIES.has(rawIndustry)) {
        return new Response(JSON.stringify({
          ok: false,
          code: "INVALID_INDUSTRY",
          error: "INVALID_INDUSTRY",
          message: "Ngành nghề đã chọn không hợp lệ."
        }), {
          status: 400,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }

      const existing = await env.DB.prepare("SELECT store_id, store_name, logo, banner, hotline, zalo, email, address, subdomain, theme_color, industry FROM tenant_store_settings WHERE store_id = ?").bind(targetStore).first();
      const pick = (a, b, fallback) => {
        if (a !== undefined) return String(a || "").trim();
        if (b !== undefined) return String(b || "").trim();
        return fallback;
      };
      const storeName = pick(body.storeName, body.store_name, existing?.store_name || session.store_name || ("Cửa hàng " + targetStore));
      const logo = pick(body.logo, undefined, existing?.logo || "");
      const banner = pick(body.banner, undefined, existing?.banner || "");
      const hotline = pick(body.hotline, undefined, existing?.hotline || "");
      const zalo = pick(body.zalo, undefined, existing?.zalo || "");
      const email = pick(body.email, undefined, existing?.email || "");
      const address = pick(body.address, undefined, existing?.address || "");
      const themeColor = pick(body.themeColor, body.theme_color, existing?.theme_color || "#e11d48");
      const industry = hasIndustry ? rawIndustry : String(existing?.industry || "").trim().toLowerCase();
      const now = new Date().toISOString();

      await env.DB.prepare(`
        INSERT INTO tenant_store_settings (store_id, store_name, logo, banner, hotline, zalo, email, address, subdomain, theme_color, industry, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(store_id) DO UPDATE SET
          store_name = excluded.store_name,
          logo = excluded.logo,
          banner = excluded.banner,
          hotline = excluded.hotline,
          zalo = excluded.zalo,
          email = excluded.email,
          address = excluded.address,
          theme_color = excluded.theme_color,
          industry = excluded.industry,
          updated_at = excluded.updated_at
      `).bind(targetStore, storeName, logo, banner, hotline, zalo, email, address, targetStore, themeColor, industry, now).run();

      return new Response(JSON.stringify({ ok: true, storeId: targetStore, storeName, hotline, zalo, email, address, themeColor, industry }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }
  }

  // 6. B2B Quotes Management & Public Request
  if (pathname === "/api/tenant/b2b-quotes" || pathname === "/api/public/b2b-quotes") {
    if (method === "POST") {
      let body = preParsedQuoteBody;
      if (!body) {
        try { body = await request.json(); } catch { body = {}; }
      }
      const targetStore = isTenantHost ? hostCtx.tenantId : (body.storeId || storeId).trim().toLowerCase();
      const customerName = (body.customerName || body.name || "").trim();
      const customerPhone = (body.customerPhone || body.phone || "").trim();
      if (!customerName || !customerPhone) {
        return new Response(JSON.stringify({ ok: false, error: "VALIDATION_ERROR", message: "Vui lòng nhập họ tên và số điện thoại liên hệ." }), {
          status: 400,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
      const quoteId = "QUOTE-" + Date.now().toString(36).toUpperCase() + "-" + Math.random().toString(36).slice(2, 6).toUpperCase();
      const now = new Date().toISOString();
      const useSiteDomainsInlineGuard = isTenantHost && hostCtx.source === "site_domains";
      const inlineGuardSql = useSiteDomainsInlineGuard
        ? " AND EXISTS (SELECT 1 FROM site_domains WHERE domain = ? AND site_id = ? AND tenant_id = ? AND verification_token = ? AND dns_status = 'verified' AND ssl_status = 'active')"
        : "";
      const prodId = body.productId || "";
      const insertArgs = [
        quoteId,
        targetStore,
        prodId,
        body.productName || "Yêu cầu báo giá",
        body.sku || "",
        customerName,
        customerPhone,
        (body.customerEmail || body.email || "").trim(),
        (body.organizationName || body.orgName || "").trim(),
        Number(body.quantity) || 1,
        body.needVat ? 1 : 0,
        (body.notes || body.note || "").trim(),
        now,
        now,
        prodId,
        prodId,
        targetStore,
      ];
      if (useSiteDomainsInlineGuard) {
        insertArgs.push(hostCtx.domain, hostCtx.siteId, hostCtx.tenantId, MANAGED_SUBDOMAIN_TOKEN);
      }
      const insertStmt = env.DB.prepare(`
        INSERT INTO b2b_quote_requests (
          id, store_id, product_id, product_name, sku, customer_name, customer_phone,
          customer_email, organization_name, quantity, need_vat, notes, status, created_at, updated_at
        ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEW', ?, ?
        WHERE (? = '' OR EXISTS (SELECT 1 FROM tenant_products WHERE id = ? AND store_id = ? AND status = 'active'))${inlineGuardSql}
        RETURNING id
      `).bind(...insertArgs);
      let inserted = null;
      if (isTenantHost) {
        const guardStmt = buildHostMappingGuardStatement(env.DB, hostCtx);
        try {
          const batchResults = await env.DB.batch([guardStmt, insertStmt]);
          const insRes = batchResults?.[1];
          inserted = (insRes?.results && insRes.results[0]) || (Number(insRes?.meta?.changes ?? insRes?.changes ?? 0) > 0 ? { id: quoteId } : null);
        } catch (err) {
          if (isHostMappingGuardError(err)) {
            return new Response(JSON.stringify({ ok: false, code: "HOST_MAPPING_CHANGED", error: "Địa chỉ cửa hàng vừa thay đổi. Vui lòng tải lại trang." }), {
              status: 409,
              headers: { "Content-Type": "application/json; charset=utf-8" }
            });
          }
          throw err;
        }
      } else {
        inserted = await insertStmt.first();
      }
      if (!inserted) return productError(400, "Sản phẩm không còn nhận báo giá.");

      return new Response(JSON.stringify({
        ok: true,
        id: quoteId,
        message: "Yêu cầu báo giá đã được ghi nhận thành công! Shop sẽ liên hệ với bạn trong thời gian sớm nhất."
      }), {
        status: 201,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    if (method === "GET") {
      const auth = await catalogAccess(storeId);
      if (!auth.ok) {
        return new Response(JSON.stringify({ ok: false, error: auth.error, message: auth.message }), {
          status: auth.status,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
      const rows = await env.DB.prepare(`
        SELECT * FROM b2b_quote_requests WHERE store_id = ? ORDER BY created_at DESC LIMIT 100
      `).bind(storeId).all();
      return new Response(JSON.stringify({ ok: true, quotes: rows.results || [] }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    if (method === "PATCH" || method === "PUT") {
      const auth = await catalogAccess(storeId);
      if (!auth.ok) {
        return new Response(JSON.stringify({ ok: false, error: auth.error, message: auth.message }), {
          status: auth.status,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      }
      let body;
      try { body = await request.json(); } catch { body = {}; }
      const quoteId = (body.id || url.searchParams.get("id") || "").trim();
      const status = (body.status || "NEW").trim().toUpperCase();
      if (!quoteId) {
        return new Response(JSON.stringify({ ok: false, error: "VALIDATION_ERROR", message: "Thiếu mã yêu cầu báo giá." }), { status: 400 });
      }
      const now = new Date().toISOString();
      await env.DB.prepare(`
        UPDATE b2b_quote_requests SET status = ?, updated_at = ? WHERE id = ? AND store_id = ?
      `).bind(status, now, quoteId, storeId).run();
      return new Response(JSON.stringify({ ok: true, id: quoteId, status }), { status: 200 });
    }
  }

  return new Response(JSON.stringify({ ok: false, error: "NOT_FOUND", message: "Endpoint catalog không tồn tại." }), {
    status: 404,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}
