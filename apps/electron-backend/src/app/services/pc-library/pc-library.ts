import { resolve } from 'node:path';
import {
    playsInApp,
    type PcLibraryContents,
    type PcLibraryFile,
    type PcLibraryPlace,
} from '@iptvnator/shared/interfaces';
import type { KeptJson } from './kept-json';
import {
    type KeptLengths,
    type KeptVideoSizes,
    type PcLibraryMeasured,
    PcLibraryMeasures,
    type PcLibraryMeasuresDeps,
} from './pc-library-measures';
import type { DiskReading, FileOnDisk } from './pc-library-scan';

export type KeptPlaces = Readonly<Record<string, PcLibraryPlace>>;

export interface PcLibraryDeps extends PcLibraryMeasuresDeps {
    readonly scan: (folders: readonly string[]) => Promise<DiskReading>;
    /** Whether the disk still has this file. */
    readonly there: (path: string) => Promise<boolean>;
    /** An address of this PC for a file of its disk. */
    readonly address: (path: string) => Promise<string>;
    readonly folders: KeptJson<readonly string[]>;
    readonly places: KeptJson<KeptPlaces>;
    /** The last reading: what is shown while a sleeping disk wakes up. */
    readonly lastReading: KeptJson<DiskReading>;
}

/** Two spellings of one folder: Windows knows no case. */
const folderKey = (path: string): string => resolve(path).toLowerCase();

const isUnder = (path: string, folder: string): boolean => {
    const root = folderKey(folder).replace(/[\\/]+$/, '');
    const file = resolve(path).toLowerCase();
    return file.startsWith(root) && /^[\\/]/.test(file.slice(root.length));
};

/**
 * « Mes fichiers »: the films and episodes of the folders he chose. Only read:
 * nothing here renames, moves or deletes a file of his. The folders are not
 * watched: Windows would hold a USB disk he wants to eject. They are read again
 * when a page asks.
 */
export class PcLibrary {
    private reading: Promise<void> | null = null;
    /**
     * When the last reading ended, even refused by the disk: the page asks
     * again at its end, and would start another without end.
     */
    private readAt = -Infinity;
    private readonly measures: PcLibraryMeasures;

    constructor(private readonly deps: PcLibraryDeps) {
        this.measures = new PcLibraryMeasures(deps);
    }

    /** What is known at once; read again behind it when it is older. */
    async contents(maxAgeMs = 5_000): Promise<PcLibraryContents> {
        if (!this.reading && Date.now() - this.readAt > maxAgeMs) {
            void this.readDisk().catch((error: unknown) =>
                console.error('[Mes fichiers] The disk was not read:', error)
            );
        }
        return this.known();
    }

    async rescan(): Promise<PcLibraryContents> {
        // One already on its way may have passed the folder that changed.
        await this.reading?.catch(() => undefined);
        await this.readDisk();
        return this.known();
    }

    /** `path` comes from Windows' own dialog, never from the page. */
    async addFolder(path: string): Promise<PcLibraryContents> {
        await this.deps.folders.update((folders) =>
            folders.some((folder) => folderKey(folder) === folderKey(path))
                ? folders
                : [...folders, resolve(path)]
        );
        return this.rescan();
    }

    async removeFolder(path: string): Promise<PcLibraryContents> {
        await this.deps.folders.update((folders) => {
            const left = folders.filter(
                (folder) => folderKey(folder) !== folderKey(path)
            );
            return left.length === folders.length ? folders : left;
        });
        return this.rescan();
    }

    /** Of a file of the list the disk still has, `null` for any other. */
    async pathOf(id: string): Promise<string | null> {
        const path = (await this.fileOf(id))?.path;
        return path && (await this.deps.there(path)) ? path : null;
    }

    async savePlace(
        id: string,
        place: Pick<PcLibraryPlace, 'durationSeconds' | 'positionSeconds'>,
        at = Date.now()
    ): Promise<void> {
        const { durationSeconds, positionSeconds } = place;
        const sound = [durationSeconds, positionSeconds].every(
            (seconds) => Number.isFinite(seconds) && seconds >= 0
        );
        if (!sound || !(await this.fileOf(id))) return;
        await this.deps.places.update((places) => ({
            ...places,
            [id]: { at, durationSeconds, positionSeconds },
        }));
    }

    private async fileOf(id: string): Promise<FileOnDisk | undefined> {
        const { files } = await this.deps.lastReading.read();
        return files.find((file) => file.id === id);
    }

    private readDisk(): Promise<void> {
        if (this.reading) return this.reading;
        const reading = this.readFolders().finally(() => {
            this.reading = null;
            this.readAt = Date.now();
            this.deps.changed();
        });
        this.reading = reading;
        // A folder just added shows while its films are looked for.
        this.deps.changed();
        return reading;
    }

    private async readFolders(): Promise<void> {
        const found = await this.deps.scan(await this.deps.folders.read());
        await this.deps.lastReading.update((before) =>
            withUnplugged(found, before)
        );
        // Behind the list, which does not wait for them.
        void this.measures
            .readNew(found.files)
            .catch((error: unknown) =>
                console.error(
                    '[Mes fichiers] The films were not measured:',
                    error
                )
            );
    }

    private async known(): Promise<PcLibraryContents> {
        const [folders, places, { files, missingRoots }, lengths, videoSizes] =
            await Promise.all([
                this.deps.folders.read(),
                this.deps.places.read(),
                this.deps.lastReading.read(),
                // The list is worth more than they are.
                this.deps.lengths.read().catch((): KeptLengths => ({})),
                this.deps.videoSizes.read().catch((): KeptVideoSizes => ({})),
            ]);
        const missing = new Set(missingRoots.map(folderKey));
        const away = folders.filter((folder) => missing.has(folderKey(folder)));
        // A film of an unplugged disk cannot be played: its folder says why.
        const there = files.filter(
            ({ path }) =>
                folders.some((folder) => isUnder(path, folder)) &&
                !away.some((folder) => isUnder(path, folder))
        );
        return {
            files: await Promise.all(
                there.map((file) =>
                    this.shown(file, places[file.id], {
                        durationSeconds: lengths[file.id] ?? null,
                        videoSize: videoSizes[file.id],
                    })
                )
            ),
            folders: folders.map((path) => ({
                missing: missing.has(folderKey(path)),
                path,
            })),
            reading: this.reading !== null,
        };
    }

    private async shown(
        file: FileOnDisk,
        place: PcLibraryPlace | undefined,
        { durationSeconds, videoSize }: PcLibraryMeasured
    ): Promise<PcLibraryFile> {
        const { path, posterPath } = file;
        // Field by field: whatever else the reading knows stays on this PC.
        return {
            episode: file.episode,
            id: file.id,
            kind: file.kind,
            modifiedAt: file.modifiedAt,
            playsHere: playsInApp(path),
            season: file.season,
            seriesTitle: file.seriesTitle,
            sizeBytes: file.sizeBytes,
            title: file.title,
            tmdbId: file.tmdbId,
            year: file.year,
            ...(durationSeconds ? { durationSeconds } : {}),
            ...(posterPath
                ? { posterUrl: await this.deps.address(posterPath) }
                : {}),
            ...(place ? { place } : {}),
            ...(videoSize ? { videoSize } : {}),
        };
    }
}

/** The files of an unplugged disk are kept: they come back with it. */
function withUnplugged(found: DiskReading, before: DiskReading): DiskReading {
    if (found.missingRoots.length === 0) return found;
    const ids = new Set(found.files.map((file) => file.id));
    const kept = before.files.filter(
        (file) =>
            !ids.has(file.id) &&
            found.missingRoots.some((root) => isUnder(file.path, root))
    );
    return { ...found, files: [...found.files, ...kept] };
}
