import { QuickAnalysisServerError } from "./quick-analysis-server.ts";

// Keep this prior pair for pages opened before the version-aware checkout shipped.
// Registration of a new pair must precede the policy release. Retain both pairs
// through rollout/rollback; do not silently label old-page consent as new consent.
export const PREVIOUS_CHECKOUT_LEGAL_VERSIONS = {
  termsVersion: "2026-09-07",
  privacyVersion: "2026-09-11",
} as const;

const supportedPairs = [
  PREVIOUS_CHECKOUT_LEGAL_VERSIONS,
  { termsVersion: "2026-11-28", privacyVersion: "2026-11-28" },
  { termsVersion: "2026-12-22", privacyVersion: "2026-12-22" },
] as const;

export function resolveCheckoutLegalVersions(payload: Record<string, unknown>) {
  if (payload.legalVersions === undefined) return { ...PREVIOUS_CHECKOUT_LEGAL_VERSIONS };
  const pair = payload.legalVersions;
  if (pair && typeof pair === "object" && !Array.isArray(pair)) {
    const { termsVersion, privacyVersion } = pair as Record<string, unknown>;
    const supported = supportedPairs.find((item) => item.termsVersion === termsVersion && item.privacyVersion === privacyVersion);
    if (supported) return { ...supported };
  }
  throw new QuickAnalysisServerError("LEGAL_VERSION_UNSUPPORTED", "Reload checkout to review the current policies before purchasing.", 409);
}
