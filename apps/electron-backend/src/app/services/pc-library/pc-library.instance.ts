import { isNotNull } from 'drizzle-orm';
import { app } from 'electron';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import { audioRelay } from '../../events/audio-relay.events';
import { tellPcLibraryChanged } from '../../events/pc-library.events';
import { localFilms } from '../local-film/local-film.server';
import { isPlaybackKeptAwake } from '../playback-keep-awake.service';
import { PcLibrary } from './pc-library';
import { keptPcLibrary } from './pc-library-kept';
import { scanPcLibrary, type DiskReading } from './pc-library-scan';

/** Windows knows no case. */
const pathKey = (path: string): string => resolve(path).toLowerCase();

/** Aurora's own downloads have their page: « Sur le disque ». */
async function ownDownloads(): Promise<ReadonlySet<string>> {
    const db = await getDatabase();
    const rows = await db
        .select({ path: schema.downloads.filePath })
        .from(schema.downloads)
        .where(isNotNull(schema.downloads.filePath));
    return new Set(rows.map(({ path }) => pathKey(path as string)));
}

async function scan(folders: readonly string[]): Promise<DiskReading> {
    // Nothing chosen: neither the database nor a disk is asked.
    if (folders.length === 0) return { files: [], missingRoots: [] };
    const own = await ownDownloads();
    return scanPcLibrary(folders, { isOwn: (path) => own.has(pathKey(path)) });
}

/** The app's own « Mes fichiers »: its page's and the phone's. */
export const pcLibrary = new PcLibrary({
    ...keptPcLibrary(() => app.getPath('userData')),
    address: (path) => localFilms.open(path),
    changed: tellPcLibraryChanged,
    lengthOf: async (path) =>
        (await audioRelay.inspectDetails({ url: path })).durationSeconds,
    playing: isPlaybackKeptAwake,
    scan,
    there: (path) =>
        stat(path).then(
            (file) => file.isFile(),
            () => false
        ),
});
