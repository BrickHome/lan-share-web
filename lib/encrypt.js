// AES-256-GCM 加密引擎
'use strict';
const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const KEY_LENGTH = 32;
const IV_LENGTH = 16;
const SALT_LENGTH = 32;
const PBKDF2_ITERATIONS = 210000;

function deriveKey(password, salt) {
  return crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, KEY_LENGTH, 'sha256');
}

function encryptBuffer(data, password) {
  const salt = crypto.randomBytes(SALT_LENGTH);
  const iv = crypto.randomBytes(IV_LENGTH);
  const key = deriveKey(password, salt);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
  return {
    encrypted,
    meta: {
      algorithm: ALGORITHM,
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      authTag: cipher.getAuthTag().toString('base64'),
      iterations: PBKDF2_ITERATIONS,
      keyLength: KEY_LENGTH,
    },
  };
}

function decryptBuffer(encryptedData, meta, password) {
  const key = deriveKey(password, Buffer.from(meta.salt, 'base64'));
  const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(meta.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(meta.authTag, 'base64'));
  return Buffer.concat([decipher.update(encryptedData), decipher.final()]);
}

module.exports = { encryptBuffer, decryptBuffer, deriveKey };
