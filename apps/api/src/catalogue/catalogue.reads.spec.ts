import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { DrizzleDB } from '../database/drizzle.types';
import * as schema from '../database/schema';
import { CatalogueService } from './catalogue.service';
import { ProductsService } from './products.service';

const MIGRATIONS_DIR = join(__dirname, '../../../../db/migrations');

describe('Catalogue reads (PGlite)', () => {
  let pg: PGlite;
  let catalogue: CatalogueService;
  let products: ProductsService;
  let langId: string;
  let marketId: string;
  let trackId: string;

  beforeAll(async () => {
    pg = await PGlite.create();
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pg.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    const db = drizzle(pg, { schema, casing: 'snake_case' }) as unknown as DrizzleDB;
    catalogue = new CatalogueService(db);
    products = new ProductsService(db);

    const lang = await pg.query<{ id: string }>(
      `insert into languages (code, name) values ('en','English') returning id`,
    );
    langId = lang.rows[0]!.id;
    const market = await pg.query<{ id: string }>(
      `insert into markets (code, name, currency, default_language_id) values ('BD','Bangladesh','BDT',$1) returning id`,
      [langId],
    );
    marketId = market.rows[0]!.id;
    const track = await pg.query<{ id: string }>(
      `insert into tracks (code, name, language_id) values ('ielts','IELTS',$1) returning id`,
      [langId],
    );
    trackId = track.rows[0]!.id;
    await pg.query(`insert into accents (code, label) values ('bd','Bangladeshi')`);

    // A payg top-up (no track) and a track-scoped pass.
    await pg.query(
      `insert into products (type, market_id, language_id, price_minor, currency, is_active)
       values ('payg',$1,$2,10000,'BDT',true)`,
      [marketId, langId],
    );
    await pg.query(
      `insert into products (type, track_id, market_id, language_id, price_minor, currency, is_active)
       values ('pass',$1,$2,$3,50000,'BDT',true)`,
      [trackId, marketId, langId],
    );
    // An inactive product that must never surface.
    await pg.query(
      `insert into products (type, market_id, language_id, price_minor, currency, is_active)
       values ('bundle',$1,$2,99999,'BDT',false)`,
      [marketId, langId],
    );
  });

  afterAll(async () => {
    await pg.close();
  });

  it('lists tracks and accents', async () => {
    const tracks = await catalogue.listTracks();
    expect(tracks.map((t) => t.id)).toContain(trackId);
    const accents = await catalogue.listAccents();
    expect(accents.map((a) => a.code)).toContain('bd');
  });

  it('lists active products cheapest-first, excluding inactive', async () => {
    const all = await products.listActive();
    expect(all).toHaveLength(2); // the inactive bundle is excluded
    expect(all[0]!.priceMinor).toBeLessThanOrEqual(all[1]!.priceMinor);
    expect(all.every((p) => p.isActive)).toBe(true);
  });

  it('filters products by type and by track', async () => {
    const passes = await products.listActive({ type: 'pass' });
    expect(passes).toHaveLength(1);
    expect(passes[0]!.type).toBe('pass');

    const byTrack = await products.listActive({ trackId });
    expect(byTrack).toHaveLength(1);
    expect(byTrack[0]!.trackId).toBe(trackId);

    const byMissingTrack = await products.listActive({ trackId: randomUUID() });
    expect(byMissingTrack).toHaveLength(0);
  });
});
