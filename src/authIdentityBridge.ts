export type IdentityMapping = {
  legacyUserId: string;
  neonAuthUserId: string;
  status: 'staging_pending_verification' | 'verified' | 'disabled';
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Resolves a Better Auth subject to the historical Gym UUID.
 * Only verified, one-to-one mappings are eligible for authorization.
 * This function deliberately does not infer identity from email addresses.
 */
export function resolveLegacyUserId(
  neonAuthUserId: string,
  mappings: readonly IdentityMapping[],
): string {
  if (!neonAuthUserId || neonAuthUserId.length > 128) {
    throw new Error('Invalid Neon Auth identity.');
  }
  const matches = mappings.filter((item) => item.neonAuthUserId === neonAuthUserId);
  if (matches.length !== 1) {
    throw new Error(matches.length ? 'Ambiguous identity mapping.' : 'No legacy identity mapping found.');
  }
  const mapping = matches[0];
  if (mapping.status !== 'verified') {
    throw new Error('Identity mapping has not been verified.');
  }
  if (!UUID.test(mapping.legacyUserId)) {
    throw new Error('Legacy identity mapping contains an invalid UUID.');
  }
  const reverseMatches = mappings.filter((item) => item.legacyUserId === mapping.legacyUserId);
  if (reverseMatches.length !== 1 || reverseMatches[0].neonAuthUserId !== neonAuthUserId) {
    throw new Error('Identity mapping is not one-to-one.');
  }
  return mapping.legacyUserId;
}

export type OtpTestFixture = {
  code: string;
  issuedAt: number;
  expiresAt: number;
  consumed: boolean;
};

/**
 * Offline OTP verifier for QA fixtures only. It has no network, email,
 * storage, provider, or production-code-generation capability.
 */
export function verifyOtpFixture(
  fixture: OtpTestFixture,
  candidate: string,
  now: number,
): 'verified' | 'invalid' | 'expired' | 'already_used' {
  if (fixture.consumed) return 'already_used';
  if (!Number.isFinite(now) || now < fixture.issuedAt || now >= fixture.expiresAt) return 'expired';
  if (!/^\\d{6,8}$/.test(fixture.code) || !/^\\d{6,8}$/.test(candidate)) return 'invalid';
  return candidate === fixture.code ? 'verified' : 'invalid';
}
