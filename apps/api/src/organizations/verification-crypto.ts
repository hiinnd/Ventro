import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Versioned envelope and authenticated scope prevent cross-document substitution.
export function encryptEvidence(key: string, organizationId: string, id: string, bytes: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv);
  cipher.setAAD(Buffer.from('ventro:organization-evidence:v1:' + organizationId + ':' + id));
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), data]);
}
export function decryptEvidence(
  key: string,
  organizationId: string,
  id: string,
  envelope: Uint8Array,
) {
  const bytes = Buffer.from(envelope);
  if (bytes.length < 30 || bytes[0] !== 1) throw new Error('Invalid evidence envelope');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), bytes.subarray(1, 13));
  decipher.setAAD(Buffer.from('ventro:organization-evidence:v1:' + organizationId + ':' + id));
  decipher.setAuthTag(bytes.subarray(13, 29));
  return Buffer.concat([decipher.update(bytes.subarray(29)), decipher.final()]);
}
