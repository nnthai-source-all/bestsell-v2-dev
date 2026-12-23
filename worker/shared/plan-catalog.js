export const PLAN_CATALOG = Object.freeze({
  basic_1site: { label: "Khởi nghiệp", sites: 1, subdomains: 0, shopSubdomains: 1, customDomains: 0, staff: 1, images: 300, trialCredits: 200, monthlyCredits: 0 },
  starter: { label: "Starter", sites: 3, subdomains: 3, shopSubdomains: 1, customDomains: 0, staff: 2, images: 1000, monthlyCredits: 100, annualPrice: 199000 },
  pro_agency: { label: "Pro", sites: 5, subdomains: 5, shopSubdomains: 1, customDomains: 5, staff: 5, images: 3500, monthlyCredits: 300, annualPrice: 399000 },
  enterprise: { label: "Enterprise", sites: 10, subdomains: 10, shopSubdomains: 1, customDomains: 10, staff: 15, images: 10000, monthlyCredits: 1000, annualPrice: 999000 },
});

export const annualOffers = Object.entries(PLAN_CATALOG)
  .filter(([, plan]) => plan.annualPrice)
  .map(([tier, plan]) => ({
    sku: "plan-" + tier + "-12m-v2", type: "plan_renewal", planTier: tier,
    creditsGrant: 0, walletTarget: "plan", durationMonths: 12, amountVnd: plan.annualPrice,
  }));
