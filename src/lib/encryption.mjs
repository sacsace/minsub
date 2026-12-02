import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const header = Buffer.from("MSJ1");
const nonceSize = 12;
const tagSize = 16;

export function encryptionKey(value) {
  if (!value || !/^[a-f0-9]{64}$/i.test(value)) {
    throw new Error("Set JOURNEY_ENCRYPTION_KEY to a 64-digit hexadecimal secret.");
  }
  return Buffer.from(value, "hex");
}

export function encryptEntries(plaintext, key) {
  const nonce = randomBytes(nonceSize);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: tagSize });
  cipher.setAAD(header);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([header, nonce, cipher.getAuthTag(), ciphertext]);
}

export function decryptEntries(envelope, key) {
  const nonceEnd = header.length + nonceSize;
  const tagEnd = nonceEnd + tagSize;
  if (envelope.length < tagEnd || !envelope.subarray(0, header.length).equals(header)) {
    throw new Error("Invalid encrypted timeline format.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, envelope.subarray(header.length, nonceEnd), { authTagLength: tagSize });
  decipher.setAAD(header);
  decipher.setAuthTag(envelope.subarray(nonceEnd, tagEnd));
  return Buffer.concat([decipher.update(envelope.subarray(tagEnd)), decipher.final()]);
}
