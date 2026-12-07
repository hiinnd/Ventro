import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
const compiled = createRequire(import.meta.url);
const { encryptEvidence, decryptEvidence } = compiled(
  '../dist/organizations/verification-crypto.js',
) as typeof import('../dist/organizations/verification-crypto.js');
describe('private organization evidence encryption', () => {
  it('authenticates scope, key and content, using unique ciphertext for identical files', () => {
    const key = randomBytes(32).toString('hex'),
      org = randomUUID(),
      id = randomUUID(),
      image = Buffer.from('private institution proof');
    const envelope = encryptEvidence(key, org, id, image);
    expect(decryptEvidence(key, org, id, envelope)).toEqual(image);
    expect(envelope.includes(image)).toBe(false);
    expect(encryptEvidence(key, org, id, image)).not.toEqual(envelope);
    for (const [secret, organization, document] of [
      [randomBytes(32).toString('hex'), org, id],
      [key, randomUUID(), id],
      [key, org, randomUUID()],
    ])
      expect(() => decryptEvidence(secret!, organization!, document!, envelope)).toThrow();
    envelope[envelope.length - 1]! ^= 1;
    expect(() => decryptEvidence(key, org, id, envelope)).toThrow();
    expect(() => decryptEvidence(key, org, id, Buffer.from('invalid'))).toThrow();
  });
});
