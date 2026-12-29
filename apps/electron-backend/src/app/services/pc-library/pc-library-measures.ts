import type { PcLibraryVideoSize } from '@iptvnator/shared/interfaces';
import type { KeptJson } from './kept-json';
import type { FileOnDisk } from './pc-library-scan';

/** In seconds, by the file's `id`: its name and its size. */
export type KeptLengths = Readonly<Record<string, number>>;

/** By the same `id`. */
export type KeptVideoSizes = Readonly<Record<string, PcLibraryVideoSize>>;

/** What a film says of itself once opened, as far as it says it. */
export interface PcLibraryMeasured {
    readonly durationSeconds: number | null;
    readonly videoSize?: PcLibraryVideoSize;
}

export interface PcLibraryMeasuresDeps {
    readonly lengths: KeptJson<KeptLengths>;
    readonly videoSizes: KeptJson<KeptVideoSizes>;
    readonly measure: (path: string) => Promise<PcLibraryMeasured>;
    /** Something plays: the disk is left to it. */
    readonly playing: () => boolean;
    /** The page reads the list again. */
    readonly changed: () => void;
}

/** Kept and told together: the page reads its whole list each time. */
const TOLD_TOGETHER = 20;

/**
 * How long each film lasts, which tells « Transformers 5 » from the other
 * films TMDB gives for that name (one with its `.nfo`'s number needs none),
 * and the size of its picture: its quality, never guessed from its name (Hugo,
 * 25 Dec 2026 at 20:04: « me proposer sur ceux quej'ai dl si meilleurs
 * qualite »). Read behind the list, one file at a time, once for good.
 */
export class PcLibraryMeasures {
    private files: readonly FileOnDisk[] = [];
    private reading: Promise<void> | null = null;
    /** They did not say all: not asked again before the next start. */
    private readonly silent = new Set<string>();

    constructor(private readonly deps: PcLibraryMeasuresDeps) {}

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
            const [lengths, videoSizes] = await Promise.all([
                this.deps.lengths.read(),
                this.deps.videoSizes.read(),
            ]);
            const next = this.files
                .filter(
                    ({ id, kind, tmdbId }) =>
                        kind === 'film' &&
                        !this.silent.has(id) &&
                        (!videoSizes[id] || (!tmdbId && !lengths[id]))
                )
                .slice(0, TOLD_TOGETHER);
            if (next.length === 0) return;
            await this.readSome(next);
        }
    }

    private async readSome(files: readonly FileOnDisk[]): Promise<void> {
        const lengths: Record<string, number> = {};
        const videoSizes: Record<string, PcLibraryVideoSize> = {};
        for (const { id, path } of files) {
            if (this.deps.playing()) break;
            const { durationSeconds, videoSize } = await this.deps
                .measure(path)
                .catch((): PcLibraryMeasured => ({ durationSeconds: null }));
            if (durationSeconds) lengths[id] = Math.round(durationSeconds);
            if (videoSize) videoSizes[id] = videoSize;
            if (!durationSeconds || !videoSize) this.silent.add(id);
        }
        const kept = await Promise.all([
            keepMore(this.deps.lengths, lengths),
            keepMore(this.deps.videoSizes, videoSizes),
        ]);
        if (kept.includes(true)) this.deps.changed();
    }
}

/** Whether there was anything to keep. */
async function keepMore<T>(
    kept: KeptJson<Readonly<Record<string, T>>>,
    found: Readonly<Record<string, T>>
): Promise<boolean> {
    if (Object.keys(found).length === 0) return false;
    await kept.update((before) => ({ ...before, ...found }));
    return true;
}
