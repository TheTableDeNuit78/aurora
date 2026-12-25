import {
    qualityFromDimensions,
    type StatedVodFacts,
} from '@iptvnator/portal/shared/data-access';
import { withCategoryUltraHd } from '@iptvnator/portal/shared/ui';
import type { PcLibraryFilm } from '@iptvnator/portal/shared/util';
import {
    compatibleTitleMatches,
    groupTitleMatchesByKey,
} from '@iptvnator/services';
import type { PcLibraryTmdb } from '@iptvnator/services/pc-library';
import {
    type CatalogTitleMatch,
    isForeignLanguageItem,
    isLabelledHeardFrench,
    normalizeTitleKeys,
    type PcLibraryFile,
    type PcLibraryVideoSize,
    releaseTagYear,
    titleQualityTags,
} from '@iptvnator/shared/interfaces';

/** Under it, the eye sees no difference: 576 → 720 is one, 1040 → 1080 none. */
const BETTER_FROM = 1.2;
/** From here on a file is 4K: his provider has nothing above. */
const ULTRA_HD_LINES = 1800;
/** What a film may be when nothing says more: 4K is always announced. */
const USUAL_LINES = 1080;
/** His provider is asked for that many copies of a film, one after another. */
const ASKED_AT_MOST = 4;

const ANNOUNCED: Readonly<Record<string, readonly [number, string]>> = {
    '4K': [2160, '4K'],
    FHD: [1080, '1080p'],
    HD: [720, '720p'],
};

/** A file whose better copy is looked for: the film it is, what it shows. */
export interface PcLibraryWanted {
    readonly titles: readonly string[];
    /** The same, normalized. */
    readonly names: readonly string[];
    readonly year: number | null;
    readonly tmdbId: number | null;
    readonly lines: number;
    /** What the file itself is named. */
    readonly file: string;
    /** Of a film Aurora downloaded: the copy it is itself. */
    readonly copy?: string;
}

type CopyId = Pick<CatalogTitleMatch, 'playlistId' | 'xtreamId'>;

/** Aurora already downloaded that copy, and its file is still there. */
export type IsDownloadedCopy = (copy: CopyId) => boolean;

/** A film of his provider with the file's title. */
export interface PcLibraryCopy {
    readonly match: CatalogTitleMatch;
    /** The years agree; else only its TMDB number can tell it is the film. */
    readonly sure: boolean;
    /** Its lines, as its name or its category announces them. */
    readonly announced: number | null;
    readonly quality: string | null;
}

/** The copy to offer. */
export interface PcLibraryBetter {
    readonly match: CatalogTitleMatch;
    readonly quality: string;
    /** Said of the picture itself; else its name or its category says it. */
    readonly stated: boolean;
}

/** Black bars cut away count: 1920 × 800 is a picture of 1080 lines. */
function linesOf(width: number, height: number): number {
    return Math.max(height, Math.round((width * 9) / 16));
}

/** « 1080p », « 4K », « 720×304 ». */
export function pcLibraryQuality({
    height,
    width,
}: PcLibraryVideoSize): string {
    const quality = qualityFromDimensions(width, height);
    return quality === '2160p' ? '4K' : (quality ?? `${width}×${height}`);
}

type FilmPage = Pick<
    PcLibraryTmdb,
    'originalTitle' | 'title' | 'tmdbId' | 'year'
>;

type FilmOnDisk = Pick<PcLibraryFilm, 'title' | 'tmdbId' | 'year'> & {
    readonly file: Pick<PcLibraryFile, 'videoSize'>;
};

/** « dune 2021 »: what tells a film while its TMDB number is not known. */
export function pcLibraryFilmName({
    title,
    year,
}: Pick<PcLibraryFilm, 'title' | 'year'>): string {
    const name = normalizeTitleKeys(title).exact || title.toLowerCase();
    return `${name} ${year ?? ''}`;
}

/** Null: its picture was not read yet, or nothing can be better. */
export function pcLibraryWanted(
    film: FilmOnDisk,
    tmdb: FilmPage | null
): PcLibraryWanted | null {
    const size = film.file.videoSize;
    const lines = size ? linesOf(size.width, size.height) : ULTRA_HD_LINES;
    if (!size || lines >= ULTRA_HD_LINES) return null;
    const titles = new Map<string, string>();
    for (const title of [tmdb?.title, tmdb?.originalTitle, film.title]) {
        const key = normalizeTitleKeys(title).exact;
        if (title && key && !titles.has(key)) titles.set(key, title);
    }
    return {
        names: [...titles.keys()],
        titles: [...titles.values()],
        year: tmdb?.year ?? film.year ?? null,
        tmdbId: tmdb?.tmdbId ?? film.tmdbId ?? null,
        lines,
        file: pcLibraryFilmName(film),
    };
}

function copyIdOf({ playlistId, xtreamId }: CopyId): string {
    return `${playlistId}:${xtreamId}`;
}

/** For a film Aurora downloaded: its account's name says its year. */
export function downloadedFilmWanted(
    film: CopyId & { readonly title: string },
    page: FilmPage,
    videoSize: PcLibraryVideoSize
): PcLibraryWanted | null {
    const { title } = film;
    const year = releaseTagYear(title) ?? undefined;
    const wanted = pcLibraryWanted({ file: { videoSize }, title, year }, page);
    return wanted && { ...wanted, copy: copyIdOf(film) };
}

/**
 * The best picture he keeps of each film: by its TMDB number, else by its name
 * (`pcLibraryFilmName`), as two films may have one name.
 */
export function pcLibraryKeptLines(
    films: ReadonlyMap<PcLibraryFilm, string>,
    pageOf: (film: PcLibraryFilm) => FilmPage | null
): ReadonlyMap<number | string, number> {
    const kept = new Map<number | string, number>();
    for (const [film, name] of films) {
        const size = film.file.videoSize;
        if (!size) continue;
        const key = pageOf(film)?.tmdbId ?? film.tmdbId ?? name;
        const lines = linesOf(size.width, size.height);
        kept.set(key, Math.max(lines, kept.get(key) ?? 0));
    }
    return kept;
}

/**
 * A film kept twice is looked for above his best file of it. TMDB names his
 * files once « Mes fichiers » is drawn: until then the other one is told by
 * its name and its year, one apart at most (`titleYearsCompatible`).
 */
export function pcLibraryWantedAbove(
    wanted: PcLibraryWanted,
    kept: ReadonlyMap<number | string, number>
): PcLibraryWanted | null {
    const { file, names, tmdbId, year } = wanted;
    const keys: (number | string)[] = [file, tmdbId ?? file];
    if (year !== null) {
        for (const name of names) {
            for (const near of [year - 1, year, year + 1]) {
                keys.push(`${name} ${near}`);
            }
        }
    }
    const lines = Math.max(
        wanted.lines,
        ...keys.map((key) => kept.get(key) ?? 0)
    );
    return lines >= ULTRA_HD_LINES ? null : { ...wanted, lines };
}

function isBetter(lines: number, than: number): boolean {
    return lines >= than * BETTER_FROM;
}

/** What it may turn out to be: a name in « HD » hides many a 1080p film. */
function atBest({ announced }: PcLibraryCopy): number {
    return Math.max(announced ?? 0, USUAL_LINES);
}

/**
 * The copies that may be better, the most promising first. A film in another
 * language, or only subtitled, does not replace his, whatever its picture.
 */
export function pcLibraryCopies(
    wanted: PcLibraryWanted,
    matches: readonly CatalogTitleMatch[]
): PcLibraryCopy[] {
    const heard = matches.filter(
        ({ catalogCategoryName, catalogTitle, type }) =>
            type === 'movie' &&
            (isLabelledHeardFrench(catalogTitle) ||
                !isForeignLanguageItem(catalogCategoryName, catalogTitle))
    );
    const copies = new Map<string, PcLibraryCopy>();
    for (const { row, year } of compatibleTitleMatches(
        { titles: wanted.titles, type: 'movie', year: wanted.year },
        groupTitleMatchesByKey(heard)
    )) {
        const sure = wanted.year !== null && year !== null;
        const tags = withCategoryUltraHd(
            titleQualityTags(row.catalogTitle),
            row.catalogCategoryName ?? null
        );
        if (tags.includes('VOSTFR') || (!sure && wanted.tmdbId === null)) {
            continue;
        }
        const tag = tags.find((name) => name in ANNOUNCED);
        const [announced, quality] = tag ? ANNOUNCED[tag] : [null, null];
        const copy = { announced, match: row, quality, sure };
        const id = copyIdOf(row);
        if (
            id !== wanted.copy &&
            !copies.has(id) &&
            isBetter(atBest(copy), wanted.lines)
        ) {
            copies.set(id, copy);
        }
    }
    return [...copies.values()].sort(
        (a, b) =>
            atBest(b) - atBest(a) ||
            Number(b.sure) - Number(a.sure) ||
            (b.announced ?? 0) - (a.announced ?? 0)
    );
}

function isSameFilm(
    { tmdbId }: PcLibraryWanted,
    { sure }: PcLibraryCopy,
    facts: StatedVodFacts | null
): boolean {
    return tmdbId && facts?.tmdbId ? tmdbId === facts.tmdbId : sure;
}

/**
 * The best of them, his provider asked about one after the other until the
 * next could not be better still. What it says of the picture wins over a
 * name: « 4K » is often written on a film that is not. Those he downloaded
 * come first: only what is better than them is worth a click.
 */
export async function bestPcLibraryCopy(
    wanted: PcLibraryWanted,
    copies: readonly PcLibraryCopy[],
    ask: (match: CatalogTitleMatch) => Promise<StatedVodFacts | null>,
    isDownloaded: IsDownloadedCopy
): Promise<PcLibraryBetter | null> {
    const his = copies.filter(({ match }) => isDownloaded(match));
    const others = copies.filter((copy) => !his.includes(copy));
    let best: PcLibraryBetter | null = null;
    let lines = wanted.lines;
    for (const copy of [...his, ...others].slice(0, ASKED_AT_MOST)) {
        if (!isBetter(atBest(copy), lines)) continue;
        const facts = await ask(copy.match);
        if (!isSameFilm(wanted, copy, facts)) continue;
        const width = facts?.width ?? 0;
        const height = facts?.height ?? 0;
        const stated = width > 0 && height > 0;
        if (his.includes(copy)) {
            const kept = stated ? linesOf(width, height) : atBest(copy);
            lines = Math.max(lines, kept);
            continue;
        }
        const its = stated ? linesOf(width, height) : (copy.announced ?? 0);
        const quality = stated
            ? pcLibraryQuality({ height, width })
            : copy.quality;
        if (!quality || !isBetter(its, lines)) continue;
        best = { match: copy.match, quality, stated };
        lines = its;
    }
    return best;
}

/** For a card: what the names alone announce, his provider never asked. */
export function announcedPcLibraryQuality(
    wanted: PcLibraryWanted,
    copies: readonly PcLibraryCopy[],
    isDownloaded: IsDownloadedCopy
): string | null {
    const sure = copies.filter((copy) => copy.sure);
    const his = sure.filter(({ match }) => isDownloaded(match));
    let lines = Math.max(wanted.lines, ...his.map(atBest));
    let quality: string | null = null;
    for (const copy of sure) {
        const announced = copy.announced ?? 0;
        if (his.includes(copy) || !isBetter(announced, lines)) continue;
        lines = announced;
        quality = copy.quality;
    }
    return quality;
}
