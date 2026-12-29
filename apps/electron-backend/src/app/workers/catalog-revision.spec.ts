import * as schema from '@iptvnator/shared/database/schema';
import { selectContentFields } from '../database/operations/content-fields';
import {
    beginCatalogChangeApart,
    catalogRevision,
    endCatalogChangeApart,
    noteCatalogChange,
    trackCatalogRevision,
} from './catalog-revision';
import { DB_WORKER_OPERATIONS } from './database-worker.types';

describe('the saved catalogs’ revision', () => {
    const settled = async (): Promise<number> => {
        const revision = catalogRevision();
        expect(revision).not.toBeNull();
        return revision as number;
    };

    it('stays the same through what the home reads and writes on its own', async () => {
        const before = await settled();
        for (const operation of [
            'DB_MATCH_TITLES',
            'DB_SET_TMDB_METADATA',
            'DB_TITLES_TOLD_APART_BY_COUNTRY',
            'DB_SAVE_PLAYBACK_POSITION',
            'DB_PICTURE_SITES',
            'DB_SEARCH_PROGRAMMES',
            'DB_GET_CONTENT',
        ] as const) {
            await trackCatalogRevision(operation, async () => undefined);
        }
        expect(catalogRevision()).toBe(before);
    });

    // 5-NUMERO-DU-CATALOGUE-LECTURE-COMPTEE-F4: a read left out of the list
    // shows nothing wrong, it only throws away what was read ahead — the new
    // titles' message did, after each update of the catalog.
    it('stays the same through every read, one added later included', async () => {
        const reads = DB_WORKER_OPERATIONS.filter((operation) =>
            /^DB_(GET|HAS|IS|COUNT|LIST|SEARCH|FIND)_/.test(operation)
        );
        expect(reads).toContain('DB_GET_CONTENT_BY_XTREAM_IDS');
        const counted: string[] = [];
        for (const operation of reads) {
            const before = await settled();
            await trackCatalogRevision(operation, async () => undefined);
            if (catalogRevision() !== before) counted.push(operation);
        }
        expect(counted).toEqual([]);
    });

    // 5-FICHE-OUVERTE-LISTES-D-AVANCE-JETEES-F2: each sheet opened from the
    // home threw away the lists read ahead, and the next click on Films read
    // them again. True only while no list carries what a sheet fills.
    it('stays the same after a sheet fills its title’s row, which no list carries', async () => {
        const before = await settled();
        await trackCatalogRevision(
            'DB_SET_CONTENT_METADATA_IF_MISSING',
            async () => undefined
        );
        expect(catalogRevision()).toBe(before);
        const listed: readonly unknown[] = Object.values(selectContentFields());
        const filled = [
            'backdropUrl',
            'tmdbId',
            'releaseYear',
            'originalTitle',
        ] as const;
        expect(
            filled.filter((column) => listed.includes(schema.content[column]))
        ).toEqual([]);
    });

    it.each([
        'DB_SYNC_XTREAM_CATALOG',
        'DB_UPDATE_CATEGORY_VISIBILITY',
        'DB_FILL_SERIES_BACKDROPS',
        // The rows are filtered by these three too.
        'DB_SET_APP_STATE',
        'DB_WRITE_HEARD_FRENCH',
        'DB_UPDATE_PLAYLIST',
    ] as const)('changes after %s', async (operation) => {
        const before = await settled();
        await trackCatalogRevision(operation, async () => undefined);
        expect(await settled()).not.toBe(before);
    });

    it('stays the same when the listening or the sound tracks say no title shown changed', async () => {
        for (const operation of [
            'DB_WRITE_HEARD_FRENCH',
            'DB_NOTE_SOUND_TRACKS',
        ] as const) {
            const before = await settled();
            await trackCatalogRevision(operation, async () => false);
            expect(catalogRevision()).toBe(before);
            await trackCatalogRevision(operation, async () => true);
            expect(await settled()).not.toBe(before);
        }
        // Another operation's `false` says nothing of the rows.
        const after = await settled();
        await trackCatalogRevision('DB_SET_APP_STATE', async () => false);
        expect(await settled()).not.toBe(after);
    });

    it('has none while an import runs, even one begun before the first read', async () => {
        const before = await settled();
        let finish: () => void = () => undefined;
        const running = trackCatalogRevision(
            'DB_SYNC_XTREAM_CATALOG',
            () => new Promise<void>((resolve) => (finish = resolve))
        );
        expect(catalogRevision()).toBeNull();
        // Another change ending meanwhile does not make it safe.
        await trackCatalogRevision(
            'DB_UPDATE_CATEGORY_VISIBILITY',
            async () => undefined
        );
        expect(catalogRevision()).toBeNull();
        finish();
        await running;
        expect(await settled()).not.toBe(before);
    });

    it('changes after a cancelled import, whose first chunks are kept', async () => {
        const before = await settled();
        await expect(
            trackCatalogRevision('DB_SAVE_CONTENT', async () => {
                throw new Error('cancelled');
            })
        ).rejects.toThrow('cancelled');
        expect(await settled()).not.toBe(before);
    });

    // 5-ACTUALISER-CATALOGUE-A-PART-F3.
    it('has none while another worker writes a catalog, then a new one', async () => {
        const before = await settled();
        beginCatalogChangeApart('films');
        beginCatalogChangeApart('series');
        expect(catalogRevision()).toBeNull();
        // The requests around an update say nothing by themselves.
        await trackCatalogRevision(
            'DB_END_CATALOG_SYNC_APART',
            async () => undefined
        );
        endCatalogChangeApart('films');
        expect(catalogRevision()).toBeNull();
        endCatalogChangeApart('series');
        const after = await settled();
        expect(after).not.toBe(before);

        // Begun before this worker was started again: the lists read
        // meanwhile had a number, its end takes it from them.
        endCatalogChangeApart('begun in the worker before');
        expect(await settled()).not.toBe(after);
    });

    it('changes with the French filter or a swapped base', async () => {
        const before = await settled();
        noteCatalogChange();
        expect(await settled()).not.toBe(before);
    });
});
