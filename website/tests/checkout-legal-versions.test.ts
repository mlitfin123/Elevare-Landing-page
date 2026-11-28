import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveCheckoutLegalVersions, PREVIOUS_CHECKOUT_LEGAL_VERSIONS } from '../lib/checkout-legal-versions.ts';
import { PRIVACY_VERSION, TERMS_VERSION } from '../lib/legal.ts';

test('old open tabs retain prior policy evidence rather than inheriting server versions', () => {
  assert.deepEqual(resolveCheckoutLegalVersions({}), PREVIOUS_CHECKOUT_LEGAL_VERSIONS);
  assert.deepEqual(resolveCheckoutLegalVersions({ legalVersions: PREVIOUS_CHECKOUT_LEGAL_VERSIONS }), PREVIOUS_CHECKOUT_LEGAL_VERSIONS);
});
test('new clients preserve their displayed version pair', () => {
  const pair = { termsVersion: "2026-11-28", privacyVersion: "2026-11-28" };
  assert.deepEqual(resolveCheckoutLegalVersions({ legalVersions: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION } }), { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION });
  assert.deepEqual(resolveCheckoutLegalVersions({ legalVersions: pair }), pair);
});
test('unknown, partial and mixed version pairs cannot manufacture consent', () => {
  for (const pair of [null, [], {}, { termsVersion: TERMS_VERSION }, { termsVersion: 'unknown', privacyVersion: PRIVACY_VERSION }, { termsVersion: '2026-09-07', privacyVersion: '2026-11-28' }]) {
    assert.throws(() => resolveCheckoutLegalVersions({ legalVersions: pair }), { code: 'LEGAL_VERSION_UNSUPPORTED', status: 409 });
  }
});
