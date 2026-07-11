import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import { PutObjectInput, StorageProvider, StoredObject } from './storage-provider.interface';

/** Dev storage adapter: writes objects under a local directory (default `./storage`). */
@Injectable()
export class LocalFileStorage implements StorageProvider {
  readonly name = 'local';
  private readonly logger = new Logger(LocalFileStorage.name);
  private readonly baseDir: string;
  private readonly publicBaseUrl: string;

  constructor(config: ConfigService) {
    this.baseDir = resolve(config.get<string>('storage.localDir', './storage'));
    this.publicBaseUrl = config.get<string>('storage.publicBaseUrl', '');
  }

  async put(input: PutObjectInput): Promise<StoredObject> {
    const target = this.resolveKey(input.key);
    await mkdir(dirname(target), { recursive: true });
    const body = typeof input.body === 'string' ? Buffer.from(input.body) : input.body;
    await writeFile(target, body);
    this.logger.log(`Stored ${input.key} (${body.length} bytes)`);
    return {
      key: input.key,
      url: await this.getUrl(input.key),
      size: body.length,
      contentType: input.contentType,
    };
  }

  async get(key: string): Promise<Buffer> {
    return readFile(this.resolveKey(key));
  }

  async getUrl(key: string): Promise<string> {
    if (this.publicBaseUrl) return `${this.publicBaseUrl.replace(/\/$/, '')}/${key}`;
    return `file://${this.resolveKey(key)}`;
  }

  async delete(key: string): Promise<void> {
    await rm(this.resolveKey(key), { force: true });
  }

  /** Resolve a key to an absolute path, rejecting traversal outside the base dir. */
  private resolveKey(key: string): string {
    if (!key || isAbsolute(key)) throw new Error(`Invalid storage key: "${key}"`);
    const full = normalize(join(this.baseDir, key));
    if (full !== this.baseDir && !full.startsWith(this.baseDir + sep)) {
      throw new Error(`Storage key escapes base directory: "${key}"`);
    }
    return full;
  }
}
