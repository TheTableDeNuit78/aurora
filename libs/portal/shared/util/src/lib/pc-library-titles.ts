import type {
    PcLibraryFile,
    PcLibraryPlace,
    PlaybackPositionData,
} from '@iptvnator/shared/interfaces';
import {
    isPortalPlaybackInProgress,
    isPortalPlaybackWatched,
} from './portal-playback-positions';

/** What the card and the sheet of a film or a series share. */
interface PcLibraryTitleBase {
    /** In the address of its sheet. */
    readonly key: string;
    readonly title: string;
    readonly year?: number;
    readonly tmdbId?: number;
    readonly posterUrl?: string;
}

export interface PcLibraryFilm extends PcLibraryTitleBase {
    readonly kind: 'film';
    readonly file: PcLibraryFile;
}

export interface PcLibrarySeason {
    /** 0: the specials. */
    readonly number: number;
    /** By number; an episode kept twice, the one our player reads first. */
    readonly episodes: readonly PcLibraryFile[];
}

export interface PcLibrarySeries extends PcLibraryTitleBase {
    readonly kind: 'series';
    /** Never empty, nor is a season of it. */
    readonly seasons: readonly PcLibrarySeason[];
}

export type PcLibraryTitle = PcLibraryFilm | PcLibrarySeries;

export interface PcLibraryTitles {
    readonly films: readonly PcLibraryFilm[];
    readonly series: readonly PcLibrarySeries[];
}

/** What « Lire » plays of a series. */
export interface PcLibraryUpNext {
    readonly episode: PcLibraryFile;
    /** `first`: never started, or watched to its last episode here. */
    readonly why: 'first' | 'next' | 'resume';
}

const alphabet = new Intl.Collator('fr', {
    numeric: true,
    sensitivity: 'base',
});

/** « Mes fichiers », as titles: in each list, what he has started first. */
export function pcLibraryTitles(
    files: readonly PcLibraryFile[]
): PcLibraryTitles {
    const films = files
        .filter((file) => file.kind === 'film')
        .map((file): PcLibraryFilm => ({
            ...sharedBy([file]),
            file,
            key: file.id,
            kind: 'film',
            title: file.title,
        }));
    return {
        films: startedFirst(films, ({ file }) =>
            isPortalPlaybackInProgress(pcLibraryPosition(file.place))
                ? file.place?.at
                : undefined
        ),
        series: startedFirst(seriesOf(files), (series) =>
            pcLibraryUpNext(series).why === 'first'
                ? undefined
                : lastWatched(series)?.place?.at
        ),
    };
}

/** The place of a file, for what reads those of an account's titles. */
export function pcLibraryPosition(
    place: PcLibraryPlace | undefined
): PlaybackPositionData | null {
    return place
        ? {
              contentType: 'vod',
              contentXtreamId: 0,
              durationSeconds: place.durationSeconds,
              positionSeconds: place.positionSeconds,
              updatedAt: new Date(place.at).toISOString(),
          }
        : null;
}

/** The episode watched last goes on; finished, the one right after it. */
export function pcLibraryUpNext(series: PcLibrarySeries): PcLibraryUpNext {
    const last = lastWatched(series);
    const position = pcLibraryPosition(last?.place);
    if (last && isPortalPlaybackInProgress(position)) {
        return { episode: last, why: 'resume' };
    }
    if (last && isPortalPlaybackWatched(position)) {
        const next = pcLibraryNeighbour(series, last, 'next');
        if (next) return { episode: next, why: 'next' };
    }
    // The specials come after: a series starts at its first season.
    const first = series.seasons.find(({ number }) => number > 0);
    return {
        episode: (first ?? series.seasons[0]).episodes[0],
        why: 'first',
    };
}

/**
 * The episode right before or after, by its number: one that is not on the
 * disk is never skipped without a word. From the last one of a season, the
 * first of the season after.
 */
export function pcLibraryNeighbour(
    { seasons }: PcLibrarySeries,
    { episode, season }: PcLibraryFile,
    side: 'next' | 'previous'
): PcLibraryFile | null {
    if (episode === undefined || season === undefined) return null;
    const step = side === 'next' ? 1 : -1;
    const own = seasons.find(({ number }) => number === season);
    const beside = own?.episodes.find(
        (file) => file.episode === episode + step
    );
    if (beside) return beside;
    // The specials follow no season, and no season follows them.
    if (!own || season === 0 || season + step === 0) return null;
    const other = seasons.find(({ number }) => number === season + step);
    if (!other) return null;
    if (side === 'next') {
        return lastNumber(own) === episode
            ? (other.episodes.find((file) => file.episode === 1) ?? null)
            : null;
    }
    const last = lastNumber(other);
    return episode === 1
        ? (other.episodes.find((file) => file.episode === last) ?? null)
        : null;
}

/** « S02E05 »: an episode of the disk always says both. */
export function pcLibraryEpisodeCode({
    episode,
    season,
}: Pick<PcLibraryFile, 'episode' | 'season'>): string {
    const pad = (value = 0) => String(value).padStart(2, '0');
    return `S${pad(season)}E${pad(episode)}`;
}

/** Two names of one title: no case, accent nor punctuation between them. */
function nameKey(name: string): string {
    const bare = name
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-|-$/g, '');
    return bare || name.trim().toLowerCase();
}

function groupedBy<K>(
    files: readonly PcLibraryFile[],
    keyOf: (file: PcLibraryFile) => K
): Map<K, PcLibraryFile[]> {
    const groups = new Map<K, PcLibraryFile[]>();
    for (const file of files) {
        const key = keyOf(file);
        const group = groups.get(key);
        if (group) group.push(file);
        else groups.set(key, [file]);
    }
    return groups;
}

function seriesOf(files: readonly PcLibraryFile[]): PcLibrarySeries[] {
    const series: PcLibrarySeries[] = [];
    const named = groupedBy(
        files.filter((file) => file.kind === 'episode'),
        (file) => nameKey(file.seriesTitle ?? file.title)
    );
    for (const [name, episodes] of named) {
        const byYear = groupedBy(episodes, (file) => file.year);
        const years = [...byYear.keys()].filter((year) => year !== undefined);
        // « Battlestar Galactica » of 1978 is not that of 2003; one year alone
        // is also that of the files that say none.
        if (years.length < 2) {
            series.push(oneSeries(`serie-${name}`, episodes));
            continue;
        }
        for (const [year, ofYear] of byYear) {
            const suffix = year === undefined ? '' : `-${year}`;
            series.push(oneSeries(`serie-${name}${suffix}`, ofYear));
        }
    }
    return series;
}

function oneSeries(
    key: string,
    files: readonly PcLibraryFile[]
): PcLibrarySeries {
    return {
        ...sharedBy(files),
        key,
        kind: 'series',
        seasons: [...groupedBy(files, (file) => file.season ?? 0)]
            .sort(([a], [b]) => a - b)
            .map(([number, episodes]) => ({
                episodes: episodes.sort(
                    (a, b) =>
                        (a.episode ?? 0) - (b.episode ?? 0) ||
                        Number(b.playsHere) - Number(a.playsHere) ||
                        b.sizeBytes - a.sizeBytes
                ),
                number,
            })),
        title: files[0].seriesTitle ?? files[0].title,
    };
}

/** What a single file of the title is enough to say. */
function sharedBy(
    files: readonly PcLibraryFile[]
): Pick<PcLibraryTitleBase, 'posterUrl' | 'tmdbId' | 'year'> {
    const year = files.find((file) => file.year)?.year;
    const tmdbId = files.find((file) => file.tmdbId)?.tmdbId;
    const posterUrl = files.find((file) => file.posterUrl)?.posterUrl;
    return {
        ...(year ? { year } : {}),
        ...(tmdbId ? { tmdbId } : {}),
        ...(posterUrl ? { posterUrl } : {}),
    };
}

function lastNumber({ episodes }: PcLibrarySeason): number | undefined {
    return episodes[episodes.length - 1].episode;
}

/** One marked as not watched, or opened for a second, moves nothing. */
function lastWatched({ seasons }: PcLibrarySeries): PcLibraryFile | undefined {
    let last: PcLibraryFile | undefined;
    for (const { episodes } of seasons) {
        for (const file of episodes) {
            const position = pcLibraryPosition(file.place);
            if (
                (file.place?.at ?? 0) > (last?.place?.at ?? 0) &&
                (isPortalPlaybackInProgress(position) ||
                    isPortalPlaybackWatched(position))
            ) {
                last = file;
            }
        }
    }
    return last;
}

function startedFirst<T extends PcLibraryTitleBase>(
    titles: readonly T[],
    startedAt: (title: T) => number | undefined
): T[] {
    return titles
        .map((title) => ({ at: startedAt(title) ?? 0, title }))
        .sort(
            (a, b) =>
                b.at - a.at ||
                alphabet.compare(a.title.title, b.title.title) ||
                (a.title.year ?? 0) - (b.title.year ?? 0)
        )
        .map(({ title }) => title);
}
