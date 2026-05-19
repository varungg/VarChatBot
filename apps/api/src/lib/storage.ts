import fs from 'fs';
import path from 'path';

// ── Interface ─────────────────────────────────────────────

export interface StorageBackend {
  /** Upload a file and return its storage key. */
  upload(key: string, data: Buffer, contentType: string): Promise<string>;
  /** Download a file by key. */
  download(key: string): Promise<Buffer>;
  /** Delete a file by key. */
  delete(key: string): Promise<void>;
  /** Return a public-accessible URL for a key (or a local path for local storage). */
  url(key: string): string;
}

// ── Local backend ─────────────────────────────────────────

export class LocalStorageBackend implements StorageBackend {
  private readonly root: string;

  constructor() {
    this.root = path.resolve(process.env.LOCAL_UPLOADS_DIR ?? './uploads');
    fs.mkdirSync(this.root, { recursive: true });
  }

  async upload(key: string, data: Buffer, _contentType: string): Promise<string> {
    const dest = path.join(this.root, key);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    await fs.promises.writeFile(dest, data);
    return key;
  }

  async download(key: string): Promise<Buffer> {
    return fs.promises.readFile(path.join(this.root, key));
  }

  async delete(key: string): Promise<void> {
    await fs.promises.unlink(path.join(this.root, key)).catch(() => {});
  }

  url(key: string): string {
    return path.join(this.root, key);
  }
}

// ── Cloudflare R2 backend ─────────────────────────────────
// Uses the S3-compatible API endpoint — no extra SDK needed.

export class R2StorageBackend implements StorageBackend {
  private readonly endpoint: string;
  private readonly bucket: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly publicUrl: string;

  constructor() {
    const accountId = process.env.R2_ACCOUNT_ID ?? '';
    this.bucket = process.env.R2_BUCKET ?? '';
    this.accessKeyId = process.env.R2_ACCESS_KEY_ID ?? '';
    this.secretAccessKey = process.env.R2_SECRET_ACCESS_KEY ?? '';
    this.publicUrl = process.env.R2_PUBLIC_URL ?? '';
    this.endpoint = `https://${accountId}.r2.cloudflarestorage.com`;

    if (!accountId || !this.bucket || !this.accessKeyId || !this.secretAccessKey) {
      throw new Error('[R2Storage] Missing required R2 environment variables (R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY)');
    }
  }

  private async sign(method: string, key: string, contentType = '', payload: Buffer | null = null): Promise<Headers> {
    // AWS Signature V4 for R2 (S3-compatible)
    const { createHmac, createHash } = await import('crypto');

    const now = new Date();
    const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '');
    const amzDate = now.toISOString().replace(/[:-]/g, '').slice(0, 15) + 'Z';
    const region = 'auto';
    const service = 's3';

    const payloadHash = createHash('sha256').update(payload ?? Buffer.alloc(0)).digest('hex');

    const canonicalHeaders = [
      `content-type:${contentType}`,
      `host:${new URL(this.endpoint).host}`,
      `x-amz-content-sha256:${payloadHash}`,
      `x-amz-date:${amzDate}`,
    ].join('\n') + '\n';

    const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';

    const canonicalRequest = [
      method,
      `/${this.bucket}/${key}`,
      '',
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      createHash('sha256').update(canonicalRequest).digest('hex'),
    ].join('\n');

    const signingKey = [dateStamp, region, service, 'aws4_request'].reduce(
      (key, data) => createHmac('sha256', key).update(data).digest(),
      Buffer.from(`AWS4${this.secretAccessKey}`)
    );
    const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');

    const headers = new Headers({
      'Content-Type': contentType,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      Authorization: `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    });

    return headers;
  }

  async upload(key: string, data: Buffer, contentType: string): Promise<string> {
    const headers = await this.sign('PUT', key, contentType, data);
    const res = await fetch(`${this.endpoint}/${this.bucket}/${key}`, {
      method: 'PUT',
      headers,
      body: data,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`[R2Storage] Upload failed: ${res.status} ${await res.text()}`);
    return key;
  }

  async download(key: string): Promise<Buffer> {
    const headers = await this.sign('GET', key);
    const res = await fetch(`${this.endpoint}/${this.bucket}/${key}`, { headers, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`[R2Storage] Download failed: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  async delete(key: string): Promise<void> {
    const headers = await this.sign('DELETE', key);
    await fetch(`${this.endpoint}/${this.bucket}/${key}`, { method: 'DELETE', headers, signal: AbortSignal.timeout(10_000) });
  }

  url(key: string): string {
    return this.publicUrl ? `${this.publicUrl}/${key}` : `${this.endpoint}/${this.bucket}/${key}`;
  }
}

// ── Factory ───────────────────────────────────────────────

let _storage: StorageBackend | null = null;

export function getStorage(): StorageBackend {
  if (!_storage) {
    const backend = process.env.STORAGE_BACKEND ?? 'local';
    _storage = backend === 'r2' ? new R2StorageBackend() : new LocalStorageBackend();
  }
  return _storage;
}
