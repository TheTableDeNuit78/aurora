import type {
    PcLibraryContents,
    PcLibraryFile,
    PcLibraryPlace,
    PcLibraryVideoSize,
} from './pc-library';

/**
 * « Mes fichiers » on the phone (Hugo, 25 Dec 2026 at 16:49: « comme cest dl
 * sur mon pc j'aimeria les lire sur mon tel »): the films and episodes of the
 * PC's disks, played from there. As for its downloads (`aurora-pc-films.ts`),
 * the page asks the server it came from, which asks the PC as it is then.
 */
export const AURORA_PC_LIBRARY_PATH = '/v1/aurora/pc-library';

/** `…/<key>/<id>`: an <img> sends no code, the list gives it the key. */
export const AURORA_PC_LIBRARY_PICTURE_PATH = '/v1/aurora/pc-library/picture';

/** Where a film is left, as the page says it. */
export type PcLibraryPlaceSaid = Pick<
    PcLibraryPlace,
    'durationSeconds' | 'positionSeconds'
>;

const numberOf = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? value
        : undefined;

const textOf = (value: unknown): string | undefined =>
    typeof value === 'string' && value.length > 0 ? value : undefined;

/** Two sound numbers, or null. */
export function parsePcLibraryPlace(value: unknown): PcLibraryPlaceSaid | null {
    if (!value || typeof value !== 'object') return null;
    const said = value as Partial<Record<keyof PcLibraryPlace, unknown>>;
    const durationSeconds = numberOf(said.durationSeconds);
    const positionSeconds = numberOf(said.positionSeconds);
    return durationSeconds === undefined || positionSeconds === undefined
        ? null
        : { durationSeconds, positionSeconds };
}

function placeOf(value: unknown): PcLibraryPlace | undefined {
    const said = parsePcLibraryPlace(value);
    const at = numberOf((value as Partial<PcLibraryPlace> | undefined)?.at);
    return said && at !== undefined ? { ...said, at } : undefined;
}

function videoSizeOf(value: unknown): PcLibraryVideoSize | undefined {
    const said = (value ?? {}) as Partial<
        Record<keyof PcLibraryVideoSize, unknown>
    >;
    const height = numberOf(said.height);
    const width = numberOf(said.width);
    return height && width ? { height, width } : undefined;
}

function fileOf(value: unknown): PcLibraryFile | null {
    if (!value || typeof value !== 'object') return null;
    const said = value as Partial<Record<keyof PcLibraryFile, unknown>>;
    const { kind, title } = said;
    const id = textOf(said.id);
    if (
        !id ||
        (kind !== 'film' && kind !== 'episode') ||
        // '' for an episode its file names by its number alone.
        typeof title !== 'string' ||
        said.playsHere !== true
    )
        return null;
    return {
        id,
        kind,
        title,
        year: numberOf(said.year),
        seriesTitle: textOf(said.seriesTitle),
        season: numberOf(said.season),
        episode: numberOf(said.episode),
        tmdbId: numberOf(said.tmdbId),
        sizeBytes: numberOf(said.sizeBytes) ?? 0,
        modifiedAt: numberOf(said.modifiedAt) ?? 0,
        durationSeconds: numberOf(said.durationSeconds),
        videoSize: videoSizeOf(said.videoSize),
        posterUrl: textOf(said.posterUrl),
        playsHere: true,
        place: placeOf(said.place),
    };
}

/**
 * What the phone is told of them, field by field: never a folder nor a place
 * on the disk, whatever the PC's own list holds, and no film its player does
 * not read. The PC sends it through here, and the phone reads it through here.
 */
export function parseAuroraPcLibrary(value: unknown): PcLibraryContents {
    const said = (value ?? {}) as Partial<
        Record<keyof PcLibraryContents, unknown>
    >;
    return {
        folders: [],
        files: Array.isArray(said.files)
            ? said.files.map(fileOf).filter((file) => file !== null)
            : [],
        reading: said.reading === true,
    };
}
