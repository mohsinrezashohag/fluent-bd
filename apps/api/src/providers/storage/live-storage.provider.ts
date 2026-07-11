import { Injectable, NotImplementedException } from '@nestjs/common';
import { PutObjectInput, StorageProvider, StoredObject } from './storage-provider.interface';

/** Live object storage (Cloudflare R2, per CLAUDE.md §3). STUB. */
@Injectable()
export class LiveStorageProvider implements StorageProvider {
  readonly name = 'live-storage';

  put(_input: PutObjectInput): Promise<StoredObject> {
    throw new NotImplementedException('LiveStorageProvider.put is not implemented yet.');
  }

  get(_key: string): Promise<Buffer> {
    throw new NotImplementedException('LiveStorageProvider.get is not implemented yet.');
  }

  getUrl(_key: string): Promise<string> {
    throw new NotImplementedException('LiveStorageProvider.getUrl is not implemented yet.');
  }

  delete(_key: string): Promise<void> {
    throw new NotImplementedException('LiveStorageProvider.delete is not implemented yet.');
  }
}
