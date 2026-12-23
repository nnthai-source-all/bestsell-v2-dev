import { annualOffers, PLAN_CATALOG } from "./plan-catalog.js";

﻿const offers = [
  ...annualOffers,
  { sku: "test-topup", type: "topup", planTier: null, creditsGrant: 200, walletTarget: "topup", durationMonths: 0, amountVnd: 10000 },
  { sku: "topup-100", type: "topup", planTier: null, creditsGrant: 100, walletTarget: "topup", durationMonths: 0, amountVnd: 10000 },
  { sku: "topup-500", type: "topup", planTier: null, creditsGrant: 500, walletTarget: "topup", durationMonths: 0, amountVnd: 199000 },
  { sku: "topup-2000", type: "topup", planTier: null, creditsGrant: 2000, walletTarget: "topup", durationMonths: 0, amountVnd: 599000 },

];

export function billingOffer(body, testEnabled) {
  const allowed = offers.filter(offer => testEnabled || !offer.sku.startsWith("test-"));
  if (body.sku) return allowed.find(offer => offer.sku === body.sku);
  // Older clients submit these fields rather than a SKU. Match the entire offer.
  return allowed.find(o => o.type === body.type && o.planTier === (body.planTier || null) &&
    o.amountVnd === body.amountVnd && o.creditsGrant === (body.creditsGrant ?? 0) &&
    o.walletTarget === body.walletTarget && (body.durationMonths ?? o.durationMonths) === o.durationMonths);
}

// Called by an authenticated admin or by the bank adapter AFTER provider verification.
// Plan settlement belongs to the subscription storage adapter and must be atomic.
export async function reconcileBillingInvoice(db, invoice, payment, planSettlement) {
  const ref = String(payment.bankRefCode || "").trim().toUpperCase();
  const amount = payment.actualAmountVnd;
  if (!ref || ref.length > 120 || ref === "MBBANK" || !Number.isSafeInteger(amount) || amount <= 0)
    return { status: 400, message: "Nhập mã giao dịch ngân hàng và số tiền thực nhận hợp lệ." };
  if (amount !== invoice.amount_vnd) {
    await db.prepare("UPDATE billing_invoices SET status='manual_review',actual_amount_vnd=?,admin_note=?,updated_at=? WHERE id=? AND status IN ('pending','customer_reported','manual_review')").bind(amount,"Số tiền không khớp",new Date().toISOString(),invoice.id).run();
    return { status: 409, message: "Số tiền thực nhận khác số tiền trên phiếu. Vui lòng kiểm tra sao kê." };
  }
  if (invoice.status === "approved") {
    const same = String(invoice.bank_ref_code || "").toUpperCase() === ref;
    return { status: same ? 200 : 409, alreadyApproved: same, message: same ? "Giao dịch đã được ghi nhận." : "Phiếu đã được duyệt bằng giao dịch khác." };
  }
  if (!["pending", "customer_reported", "manual_review"].includes(invoice.status))
    return { status: 409, message: "Trạng thái phiếu không cho phép duyệt." };
  if (invoice.plan_tier) {
    let result;
    try {
      result = planSettlement ? await planSettlement({ invoice, payment: { ...payment, bankRefCode: ref } }) : { status: 503 };
    } catch {
      result = { status: 503 };
    }
    if (result?.status === 200) return result;
    const message = !planSettlement ? "Đang chờ kết nối bộ gia hạn thuê bao." : result?.status === 409 ? "Giao dịch cần đối chiếu." : "Cấp quyền thuê bao thất bại; cần kiểm tra.";
    await db.prepare("UPDATE billing_invoices SET status='manual_review', actual_amount_vnd=?, bank_ref_code=?, admin_note=?, updated_at=? WHERE id=? AND status IN ('pending','customer_reported','manual_review')").bind(amount, ref, message, new Date().toISOString(), invoice.id).run();
    return { status: result?.status || 503, message };
  }
  if (invoice.wallet_target !== "topup" || !Number.isSafeInteger(invoice.credits_grant) || invoice.credits_grant < 1)
    return { status: 409, message: "Quyền lợi trên phiếu cần kiểm tra." };
  const now = new Date().toISOString();
  const [claimed] = await db.batch([
    db.prepare("UPDATE billing_invoices SET status='approved', approved_by=?, approved_at=?, bank_ref_code=?, actual_amount_vnd=?, admin_note=?, updated_at=? WHERE id=? AND amount_vnd=? AND status IN ('pending','customer_reported','manual_review') AND NOT EXISTS (SELECT 1 FROM billing_invoices WHERE status='approved' AND upper(bank_ref_code)=?)")
      .bind(payment.actor, now, ref, amount, payment.note || null, now, invoice.id, amount, ref),
    db.prepare("INSERT INTO tenant_credit_balances (tenant_id,plan_credits_remaining,plan_credits_allowance,topup_credits_remaining,updated_at) SELECT ?,0,0,?,? WHERE changes()=1 ON CONFLICT(tenant_id) DO UPDATE SET topup_credits_remaining=topup_credits_remaining+excluded.topup_credits_remaining,updated_at=excluded.updated_at")
      .bind(invoice.tenant_id, invoice.credits_grant, now)
  ]);
  if (Number(claimed.meta?.changes ?? claimed.changes) === 1) return { status: 200, message: "Đã duyệt và cộng Credits mua thêm." };
  const current = await db.prepare("SELECT status, bank_ref_code FROM billing_invoices WHERE id=?").bind(invoice.id).first();
  if (current?.status === "approved" && current.bank_ref_code === ref) return { status: 200, alreadyApproved: true, message: "Giao dịch đã được ghi nhận." };
  return { status: 409, message: "Mã giao dịch đã dùng hoặc phiếu đã đổi trạng thái. Hãy tải lại danh sách." };
}

// Keep the grant marker and wallet reset in the same transaction.
// Settlement additionally requires the preceding entitlement update to have succeeded.
export function monthlyGrantStatements(db, tenantId, tier, now, afterSettlement = false) {
  const allowance = PLAN_CATALOG[tier]?.monthlyCredits;
  if (!allowance) return [];
  const period = now.slice(0, 7);
  const reset = new Date(now);
  reset.setUTCDate(1);
  reset.setUTCHours(0, 0, 0, 0);
  reset.setUTCMonth(reset.getUTCMonth() + 1);
  const claimGuard = afterSettlement ? " AND changes()=1" : "";
  return [
    db.prepare(
      "INSERT INTO tenant_credit_balances (tenant_id,plan_credits_remaining,plan_credits_allowance,plan_reset_date,topup_credits_remaining,updated_at) " +
      "SELECT ?1,?2,?2,?3,0,?4 WHERE NOT EXISTS (SELECT 1 FROM plan_credit_periods WHERE tenant_id=?1 AND period_ym=?5 AND granted_allowance>=?2)" + claimGuard +
      " ON CONFLICT(tenant_id) DO UPDATE SET plan_credits_remaining=excluded.plan_credits_allowance+" +
      "COALESCE((SELECT tenant_credit_balances.plan_credits_remaining-granted_allowance FROM plan_credit_periods WHERE tenant_id=?1 AND period_ym=?5),0)," +
      "plan_credits_allowance=excluded.plan_credits_allowance,plan_reset_date=excluded.plan_reset_date,updated_at=excluded.updated_at"
    ).bind(tenantId, allowance, reset.toISOString(), now, period),
    db.prepare(
      "INSERT INTO plan_credit_periods (tenant_id,period_ym,granted_allowance) SELECT ?,?,? WHERE changes()=1 " +
      "ON CONFLICT(tenant_id,period_ym) DO UPDATE SET granted_allowance=excluded.granted_allowance"
    ).bind(tenantId, period, allowance)
  ];
}

export async function settlePlanSubscription(db, invoice, payment, upsertEntitlementsFn) {
  const ref = String(payment.bankRefCode || "").trim().toUpperCase();
  const amount = payment.actualAmountVnd;
  if (!ref || ref.length > 120 || ref === "MBBANK" || !Number.isSafeInteger(amount) || amount <= 0)
    return { status: 400, message: "Nhập mã giao dịch ngân hàng và số tiền thực nhận hợp lệ." };
  if (amount !== invoice.amount_vnd) {
    await db.prepare("UPDATE billing_invoices SET status='manual_review',actual_amount_vnd=?,admin_note=?,updated_at=? WHERE id=? AND status IN ('pending','customer_reported','manual_review')").bind(amount,"Số tiền không khớp",new Date().toISOString(),invoice.id).run();
    return { status: 409, message: "Số tiền thực nhận khác số tiền trên phiếu. Vui lòng kiểm tra sao kê." };
  }
  const now = new Date().toISOString();
  const claim = db.prepare(
    "UPDATE billing_invoices SET status='approved', approved_by=?, approved_at=?, bank_ref_code=?, actual_amount_vnd=?, admin_note=?, updated_at=? WHERE id=? AND amount_vnd=? AND status IN ('pending','customer_reported','manual_review') AND NOT EXISTS (SELECT 1 FROM billing_invoices WHERE status='approved' AND upper(bank_ref_code)=?)"
  ).bind(payment.actor, now, ref, amount, payment.note || null, now, invoice.id, amount, ref);
  const entitlement = await upsertEntitlementsFn(db, invoice.tenant_id, { planTier: invoice.plan_tier, applyPreset: true }, payment.actor, true);
  const grants = invoice.duration_months === 12 ? monthlyGrantStatements(db, invoice.tenant_id, invoice.plan_tier, now, true) : [];
  const [res] = await db.batch([claim, entitlement, ...grants]);

  const changes = Number(res?.meta?.changes ?? res?.changes ?? 0);
  if (changes === 1) {
    return { status: 200, message: `Đã duyệt và kích hoạt gói ${(invoice.plan_tier || '').toUpperCase()} thành công!` };
  }

  const current = await db.prepare("SELECT status, bank_ref_code FROM billing_invoices WHERE id=?").bind(invoice.id).first();
  if (current?.status === "approved" && current.bank_ref_code === ref) {
    return { status: 200, alreadyApproved: true, message: "Giao dịch đã được ghi nhận." };
  }
  return { status: 409, message: "Mã giao dịch đã dùng hoặc phiếu đã đổi trạng thái. Hãy tải lại danh sách." };
}


// Approved invoices are the durable subscription history, including legacy payments.
export function subscriptionTerms(invoices) {
  const byTenant = new Map();
  const lastTier = new Map();
  for (const invoice of invoices) {
    const previousEnd = lastTier.get(invoice.tenant_id) === invoice.plan_tier ? byTenant.get(invoice.tenant_id) : 0;
    const base = Math.max(Date.parse(invoice.approved_at), previousEnd || 0);
    if (!Number.isFinite(base) || !Number.isInteger(invoice.duration_months) || invoice.duration_months < 1) continue;
    const end = new Date(base);
    const day = end.getUTCDate();
    end.setUTCDate(1);
    end.setUTCMonth(end.getUTCMonth() + invoice.duration_months);
    const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth()+1, 0)).getUTCDate();
    end.setUTCDate(Math.min(day, last));
    lastTier.set(invoice.tenant_id, invoice.plan_tier);
    byTenant.set(invoice.tenant_id, end.getTime());
  }
  return byTenant;
}


export function paidTermStatus(paidRows, tenantId, currentTier, now) {
  const latest = paidRows.at(-1);
  // A manual tier change has no reliable expiry in the preceding plan's invoices.
  if (!latest || latest.plan_tier !== currentTier) return { status: "legacy_no_expiry" };
  const end = subscriptionTerms(paidRows).get(tenantId);
  if (!Number.isFinite(end)) return { status: "legacy_no_expiry" };
  const graceEnd = end + 14 * 86400000;
  const status = now < end ? "active" : now < graceEnd ? "grace" : "expired";
  return { status, expiresAt: new Date(end).toISOString(), graceEndsAt: new Date(graceEnd).toISOString() };
}

// Pure synchronous evaluator shared by loadBillingTrial and transactional write checks.
export function evaluateBillingExpiry(invoiceRows, tenantId, planTier, nowMs = Date.now()) {
  const rows = Array.isArray(invoiceRows) ? invoiceRows : [];
  const claimed = rows.some(row => row.amount_vnd === 0);
  const trial = rows.find(row => row.amount_vnd === 0 && row.approved_by === "system_trial");
  const paidRows = rows.filter(row => row.plan_tier && row.amount_vnd > 0);
  const hasPaidPlan = planTier !== "basic_1site" || paidRows.length > 0;
  const end = trial && subscriptionTerms([trial]).get(tenantId);
  const isCurrent = Boolean(end && !hasPaidPlan);
  const paidTerm = paidTermStatus(paidRows, tenantId, planTier, nowMs);
  return {
    paidTerm,
    eligible: !claimed && !hasPaidPlan,
    claimed,
    isCurrent,
    trial: trial || null,
    end: Number.isFinite(end) ? end : null,
    expired: Boolean(isCurrent && end <= nowMs),
  };
}
