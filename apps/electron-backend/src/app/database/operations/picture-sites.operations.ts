import { asc, eq, gt } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';

/** One site (« http://host:port ») the pictures of an account come from. */
export interface PictureSite {
    readonly site: string;
    readonly pictures: number;
    /** How many of them are a channel's logo. */
    readonly logos: number;
    /** Three of its addresses, without the site, taken far apart. */
    readonly paths: readonly string[];
}

/** Under this, a site is not worth a question. */
export const PICTURES_OF_A_SITE = 50;
const SAMPLED_AT = [1, 25, PICTURES_OF_A_SITE];
const ROWS_PER_READ = 10_000;
const SITE = /^(https?:\/\/[^/\s]+)(\/\S+)$/i;

/**
 * Idea 55: where the logos and the posters of each account come from, one
 * list per account, for `moved-pictures.ts`. Every row is read (150 000 at
 * Hugo's), so the main process asks it of a worker of its own.
 */
export async function pictureSitesOfAccounts(
    db: AppDatabase,
    rowsPerRead = ROWS_PER_READ
): Promise<PictureSite[][]> {
    const accounts = new Map<
        string,
        Map<string, { pictures: number; logos: number; paths: string[] }>
    >();
    for (let last = 0; ;) {
        const rows = await db
            .select({
                id: schema.content.id,
                picture: schema.content.posterUrl,
                type: schema.content.type,
                playlistId: schema.categories.playlistId,
            })
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .where(gt(schema.content.id, last))
            .orderBy(asc(schema.content.id))
            .limit(rowsPerRead);
        for (const { picture, type, playlistId } of rows) {
            const [, site, path] = SITE.exec(picture?.trim() ?? '') ?? [];
            if (!site) continue;
            const sites = accounts.get(playlistId) ?? new Map();
            accounts.set(playlistId, sites);
            const seen = sites.get(site) ?? {
                pictures: 0,
                logos: 0,
                paths: [],
            };
            sites.set(site, seen);
            seen.pictures += 1;
            if (type === 'live') seen.logos += 1;
            if (SAMPLED_AT.includes(seen.pictures)) seen.paths.push(path);
        }
        if (rows.length < rowsPerRead) break;
        last = rows[rows.length - 1].id;
    }
    return [...accounts.values()].map((sites) =>
        [...sites]
            .filter(
                ([site, { pictures }]) =>
                    pictures >= PICTURES_OF_A_SITE && URL.canParse(site)
            )
            // As the browser writes it: no default port, no capital.
            .map(([site, seen]) => ({ site: new URL(site).origin, ...seen }))
    );
}
