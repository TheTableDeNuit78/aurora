import { asc, eq, gt } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import {
    PictureSites,
    type PictureSite,
} from '@iptvnator/shared/interfaces/moved-picture-sites';
import type { AppDatabase } from '../database.types';

const ROWS_PER_READ = 10_000;

/**
 * Idea 55: where the logos and the posters of each account come from, one
 * list per account, for `moved-pictures.instance.ts`. Every row is read
 * (150 000 at Hugo's), so the main process asks it of a worker of its own.
 */
export async function pictureSitesOfAccounts(
    db: AppDatabase,
    rowsPerRead = ROWS_PER_READ
): Promise<PictureSite[][]> {
    const accounts = new Map<string, PictureSites>();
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
            const sites = accounts.get(playlistId) ?? new PictureSites();
            accounts.set(playlistId, sites);
            sites.add(picture, type === 'live');
        }
        if (rows.length < rowsPerRead) break;
        last = rows[rows.length - 1].id;
    }
    return [...accounts.values()].map((sites) => sites.list());
}
