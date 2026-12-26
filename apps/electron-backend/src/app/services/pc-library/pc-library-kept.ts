import { join } from 'node:path';
import type {
    PcLibraryPlace,
    PcLibraryVideoSize,
} from '@iptvnator/shared/interfaces';
import { KeptJson } from './kept-json';
import type { KeptPlaces } from './pc-library';
import type { KeptLengths, KeptVideoSizes } from './pc-library-measures';
import type { DiskReading, FileOnDisk } from './pc-library-scan';

type Fields = Readonly<Record<string, unknown>>;

const fieldsOf = (value: unknown): Fields =>
    typeof value === 'object' && value !== null ? (value as Fields) : {};

const listOf = (value: unknown): readonly unknown[] =>
    Array.isArray(value) ? value : [];

const isText = (value: unknown): value is string => typeof value === 'string';

const isPlace = (value: unknown): value is PcLibraryPlace => {
    const { at, durationSeconds, positionSeconds } = fieldsOf(value);
    return [at, durationSeconds, positionSeconds].every(Number.isFinite);
};

const isVideoSize = (value: unknown): value is PcLibraryVideoSize => {
    const { height, width } = fieldsOf(value);
    return [height, width].every(
        (side) => typeof side === 'number' && side > 0
    );
};

const isFile = (value: unknown): value is FileOnDisk => {
    const { id, kind, path, subtitles, title } = fieldsOf(value);
    return (
        [id, path, title].every(isText) &&
        (kind === 'film' || kind === 'episode') &&
        Array.isArray(subtitles)
    );
};

/**
 * What « Mes fichiers » keeps from one start to the next, in the app's own
 * data. What is not of its shape is left out, never the rest with it.
 */
export function keptPcLibrary(folder: () => string): {
    readonly folders: KeptJson<readonly string[]>;
    readonly lastReading: KeptJson<DiskReading>;
    readonly lengths: KeptJson<KeptLengths>;
    readonly places: KeptJson<KeptPlaces>;
    readonly videoSizes: KeptJson<KeptVideoSizes>;
} {
    const file = (name: string) => () => join(folder(), name);
    return {
        folders: new KeptJson(file('pc-library-folders.json'), (value) =>
            listOf(value).filter(isText)
        ),
        lastReading: new KeptJson(file('pc-library-reading.json'), (value) => {
            const { files, missingRoots } = fieldsOf(value);
            return {
                files: listOf(files).filter(isFile),
                missingRoots: listOf(missingRoots).filter(isText),
            };
        }),
        lengths: new KeptJson(file('pc-library-lengths.json'), (value) => {
            const lengths: Record<string, number> = {};
            for (const [id, seconds] of Object.entries(fieldsOf(value))) {
                if (typeof seconds === 'number' && seconds > 0) {
                    lengths[id] = seconds;
                }
            }
            return lengths;
        }),
        places: new KeptJson(file('pc-library-places.json'), (value) => {
            const places: Record<string, PcLibraryPlace> = {};
            for (const [id, place] of Object.entries(fieldsOf(value))) {
                if (isPlace(place)) places[id] = place;
            }
            return places;
        }),
        videoSizes: new KeptJson(
            file('pc-library-video-sizes.json'),
            (value) => {
                const sizes: Record<string, PcLibraryVideoSize> = {};
                for (const [id, size] of Object.entries(fieldsOf(value))) {
                    if (isVideoSize(size)) sizes[id] = size;
                }
                return sizes;
            }
        ),
    };
}
