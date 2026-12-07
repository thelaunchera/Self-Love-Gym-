import assert from 'node:assert/strict';
import { resolveLegacyUserId, verifyOtpFixture } from '../src/authIdentityBridge.ts';

const mappings = [
  { legacyUserId: 'f8e9a472-fcee-4505-9da3-88305499e034', neonAuthUserId: 'c5d6a1f2-2e8d-4e2c-9e67-3c3e1a8b1d10', status: 'verified' },
  { legacyUserId: 'b8c4a7d0-3d2e-4f11-8c2a-9a7e6b5d4c3f', neonAuthUserId: 'a5d6a1f2-2e8d-4e2c-9e67-3c3e1a8b1d11', status: 'staging_pending_verification' },
];
assert.equal(resolveLegacyUserId(mappings[0].neonAuthUserId, mappings), mappings[0].legacyUserId);
assert.throws(() => resolveLegacyUserId(mappings[1].neonAuthUserId, mappings), /not been verified/);
assert.throws(() => resolveLegacyUserId('unknown-user', mappings), /No legacy identity/);
assert.throws(() => resolveLegacyUserId(mappings[0].neonAuthUserId, [...mappings, {...mappings[0], legacyUserId:'c8c4a7d0-3d2e-4f11-8c2a-9a7e6b5d4c3f'}]), /Ambiguous/);
assert.throws(() => resolveLegacyUserId(mappings[0].neonAuthUserId, [...mappings, {...mappings[0], neonAuthUserId:'d5d6a1f2-2e8d-4e2c-9e67-3c3e1a8b1d12'}]), /one-to-one/);

const fixture = { code: '48273195', issuedAt: 1000, expiresAt: 1600, consumed: false };
assert.equal(verifyOtpFixture(fixture, '48273195', 1200), 'verified');
assert.equal(verifyOtpFixture(fixture, '00000000', 1200), 'invalid');
assert.equal(verifyOtpFixture(fixture, '48273195', 1600), 'expired');
assert.equal(verifyOtpFixture({...fixture, consumed:true}, '48273195', 1200), 'already_used');
assert.equal(verifyOtpFixture(fixture, '12345', 1200), 'invalid');
console.log('Gym identity bridge / offline OTP QA passed. No provider, email, network or production endpoint was contacted.');
