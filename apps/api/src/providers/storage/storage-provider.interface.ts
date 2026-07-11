export interface PutObjectInput {
  key: string;
  body: Buffer | string;
  contentType?: string;
}

export interface StoredObject {
  key: string;
  url: string;
  size: number;
  contentType?: string;
}

/** Vendor-agnostic object storage (TD §1.4 / CLAUDE.md §3: Cloudflare R2 in production). */
export interface StorageProvider {
  readonly name: string;
  put(input: PutObjectInput): Promise<StoredObject>;
  get(key: string): Promise<Buffer>;
  getUrl(key: string): Promise<string>;
  delete(key: string): Promise<void>;
}
