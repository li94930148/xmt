import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'vitest';

function encryptPayload(payload: unknown, key: Buffer) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return JSON.stringify({
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  });
}

test('social review credential decryption preserves both supported key formats and safe failures', async () => {
  const originalSecret = process.env.SOCIAL_CREDENTIAL_SECRET;
  const rawKey = crypto.randomBytes(32);
  const secret = rawKey.toString('base64');
  process.env.SOCIAL_CREDENTIAL_SECRET = secret;

  try {
    const { decryptCredentialPayload } = await import('../../api/services/social-review/credentialCrypto.js');
    const expected = { cookies: [{ name: 'session', value: 'fixture-only' }] };
    const decodedKeyPayload = encryptPayload(expected, rawKey);
    const derivedKeyPayload = encryptPayload(expected, crypto.createHash('sha256').update(secret).digest());

    assert.deepEqual(decryptCredentialPayload(decodedKeyPayload), expected,
      'a 32-byte base64 key remains a supported fallback after the derived key fails');
    assert.deepEqual(decryptCredentialPayload(derivedKeyPayload), expected,
      'the string-derived key remains supported');
    assert.throws(() => decryptCredentialPayload('not-json'), /采集凭据无法解密，请重新扫码登录。/,
      'unreadable credentials produce a stable safe message');
    console.log('Social-review credential crypto test passed.');
  } finally {
    if (originalSecret === undefined) delete process.env.SOCIAL_CREDENTIAL_SECRET;
    else process.env.SOCIAL_CREDENTIAL_SECRET = originalSecret;
  }
}, 60_000);
