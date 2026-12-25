import type { KeptJson } from './kept-json';
import type { FileOnDisk } from './pc-library-scan';

/** In seconds, by the file's `id`: its name and its size. */
export type KeptLengths = Readonly<Record<string, number>>;

export interface PcLibraryLengthsDeps {
    readonly lengths: KeptJson<KeptLengths>;
    /** In seconds; `null` when the file does not say. */
    readonly lengthOf: (path: string) => Promise<number | null>;
    /** Something plays: the disk is left to it. */
    readonly playing: () => boolean;
    /** The page reads the list again. */
    readonly changed: () => void;
}

/** Kept and told together: the page reads its whole list each time. */
const TOLD_TOGETHER = 20;

/**
 * How long each film lasts: it tells « Transformers 5 » from the other films
 * TMDB gives for that name. Read behind the list, one file at a time, and once
 * for good; a film with its `.nfo`'s number needs none.
 */
export class PcLibraryLengths {
    private files: readonly FileOnDisk[] = [];
    private reading: Promise<void> | null = null;
    /** They said nothing: not asked again before the next start. */
    private readonly silent = new Set<string>();

    constructor(private readonly deps: PcLibraryLengthsDeps) {}

    kept(): Promise<KeptLengths> {
        return this.deps.lengths.read();
    }

    /** `files`: those the disk has just shown, and no longer the ones before. */
    readNew(files: readonly FileOnDisk[]): Promise<void> {
        this.files = files;
        this.reading ??= this.readAll().finally(() => {
            this.reading = null;
        });
        return this.reading;
    }

    private async readAll(): Promise<void> {
        while (!this.deps.playing()) {
            const kept = await this.kept();
            const next = this.files
                .filter(
                    ({ id, kind, tmdbId }) =>
                        kind === 'film' &&
                        !tmdbId &&
                        kept[id] === undefined &&
                        !this.silent.has(id)
                )
                .slice(0, TOLD_TOGETHER);
            if (next.length === 0) return;
            await this.readSome(next);
        }
    }

    private async readSome(files: readonly FileOnDisk[]): Promise<void> {
        const found: Record<string, number> = {};
        for (const { id, path } of files) {
            if (this.deps.playing()) break;
            const seconds = await this.deps.lengthOf(path).catch(() => null);
            if (seconds) found[id] = Math.round(seconds);
            else this.silent.add(id);
        }
        if (Object.keys(found).length === 0) return;
        await this.deps.lengths.update((kept) => ({ ...kept, ...found }));
        this.deps.changed();
    }
}
