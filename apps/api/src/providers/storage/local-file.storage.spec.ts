import { ConfigService } from '@nestjs/config';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalFileStorage } from './local-file.storage';

describe('LocalFileStorage', () => {
  let dir: string;
  let storage: LocalFileStorage;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fbd-storage-'));
    const config = {
      get: (key: string, def?: unknown) => (key === 'storage.localDir' ? dir : def),
    } as unknown as ConfigService;
    storage = new LocalFileStorage(config);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('puts then gets an object (creating nested dirs)', async () => {
    const stored = await storage.put({
      key: 'otp/a.txt',
      body: 'hello',
      contentType: 'text/plain',
    });
    expect(stored.size).toBe(5);
    expect((await storage.get('otp/a.txt')).toString()).toBe('hello');
  });

  it('getUrl returns a file url containing the key path', async () => {
    await storage.put({ key: 'a/b.txt', body: 'x' });
    const url = await storage.getUrl('a/b.txt');
    expect(url.startsWith('file://')).toBe(true);
    expect(url).toContain('b.txt');
  });

  it('deletes an object', async () => {
    await storage.put({ key: 'gone.txt', body: 'x' });
    await storage.delete('gone.txt');
    await expect(storage.get('gone.txt')).rejects.toBeDefined();
  });

  it('rejects path-traversal keys', async () => {
    await expect(storage.put({ key: '../escape.txt', body: 'x' })).rejects.toThrow();
  });
});
