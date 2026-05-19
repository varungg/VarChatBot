"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.sleep = void 0;
exports.encrypt = encrypt;
exports.decrypt = decrypt;
exports.verifyHmac = verifyHmac;
exports.generateSecret = generateSecret;
exports.withRetry = withRetry;
exports.chunk = chunk;
const crypto_1 = __importDefault(require("crypto"));
const ALGORITHM = 'aes-256-gcm';
const KEY_LENGTH = 32;
function getEncryptionKey() {
    const key = process.env.ENCRYPTION_KEY;
    if (!key || key.length < KEY_LENGTH) {
        throw new Error('ENCRYPTION_KEY must be at least 32 characters');
    }
    return Buffer.from(key.slice(0, KEY_LENGTH));
}
/**
 * AES-256-GCM encrypt — used for access_token and DB config storage.
 */
function encrypt(plaintext) {
    const iv = crypto_1.default.randomBytes(16);
    const cipher = crypto_1.default.createCipheriv(ALGORITHM, getEncryptionKey(), iv);
    const encrypted = Buffer.concat([
        cipher.update(plaintext, 'utf8'),
        cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}
/**
 * AES-256-GCM decrypt.
 */
function decrypt(ciphertext) {
    const [ivHex, authTagHex, dataHex] = ciphertext.split(':');
    const decipher = crypto_1.default.createDecipheriv(ALGORITHM, getEncryptionKey(), Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
    const decrypted = Buffer.concat([
        decipher.update(Buffer.from(dataHex, 'hex')),
        decipher.final(),
    ]);
    return decrypted.toString('utf8');
}
/**
 * Constant-time HMAC comparison — prevents timing attacks.
 */
function verifyHmac(signature, secret, body) {
    const expected = crypto_1.default
        .createHmac('sha256', secret)
        .update(body)
        .digest('hex');
    return crypto_1.default.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'));
}
/**
 * Generate a cryptographically secure random secret.
 */
function generateSecret(length = 32) {
    return crypto_1.default.randomBytes(length).toString('hex');
}
/**
 * Simple sleep utility for retry/backoff.
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
exports.sleep = sleep;
/**
 * Retry a function with exponential backoff.
 */
async function withRetry(fn, maxAttempts = 3, baseDelay = 500) {
    let lastError;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            return await fn();
        }
        catch (err) {
            lastError = err;
            if (attempt < maxAttempts) {
                await (0, exports.sleep)(baseDelay * Math.pow(2, attempt - 1));
            }
        }
    }
    throw lastError;
}
/**
 * Chunk an array into batches.
 */
function chunk(arr, size) {
    const result = [];
    for (let i = 0; i < arr.length; i += size) {
        result.push(arr.slice(i, i + size));
    }
    return result;
}
//# sourceMappingURL=crypto.js.map