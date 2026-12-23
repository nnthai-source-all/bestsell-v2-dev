// BestSell V2 — In-process Release Switches
// Mutable object allows unit/integration tests to toggle without env vars or source edits.
// Production default MUST remain false until OWNER explicitly authorizes opening Phase 2b.

export const releaseSwitches = {
  SUBDOMAIN_CLAIMS_OPEN: false,
  RE_SUBDOMAIN_CHANGES_OPEN: false,
};

export function isSubdomainClaimsOpen() {
  return releaseSwitches.SUBDOMAIN_CLAIMS_OPEN === true;
}

export function isReSubdomainChangesOpen() {
  return releaseSwitches.RE_SUBDOMAIN_CHANGES_OPEN === true;
}
