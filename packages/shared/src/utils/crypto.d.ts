/**
 * AES-256-GCM encrypt — used for access_token and DB config storage.
 */
export declare function encrypt(plaintext: string): string;
/**
 * AES-256-GCM decrypt.
 */
export declare function decrypt(ciphertext: string): string;
/**
 * Constant-time HMAC comparison — prevents timing attacks.
 */
export declare function verifyHmac(signature: string, secret: string, body: string): boolean;
/**
 * Generate a cryptographically secure random secret.
 */
export declare function generateSecret(length?: number): string;
/**
 * Simple sleep utility for retry/backoff.
 */
export declare const sleep: (ms: number) => Promise<unknown>;
/**
 * Retry a function with exponential backoff.
 */
export declare function withRetry<T>(fn: () => Promise<T>, maxAttempts?: number, baseDelay?: number): Promise<T>;
/**
 * Chunk an array into batches.
 */
export declare function chunk<T>(arr: T[], size: number): T[][];
//# sourceMappingURL=crypto.d.ts.map