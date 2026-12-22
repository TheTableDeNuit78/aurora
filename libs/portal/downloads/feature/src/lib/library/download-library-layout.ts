import type { DownloadItem } from '@iptvnator/services';
import type {
    DownloadItemCardViewModel,
    DownloadLibraryEntity,
    DownloadSeriesCardViewModel,
} from '../download-library.viewmodel';

/**
 * Ready-to-watch, laid out like the validated mock-up « Ma bibliothèque —
 * ce qui est sur le disque » (Bibliotheque.html): one group per kind, the
 * space they take in one bar, and for a series the cells that say which
 * episodes are on the disk. Pure: the component only reads these.
 */
export type LibraryGroupKind = 'series' | 'movies' | 'replays';

export interface LibraryGroup {
    readonly kind: LibraryGroupKind;
    /** Series rows first, then the loose episodes as cards. */
    readonly rows: readonly DownloadSeriesCardViewModel[];
    readonly cards: readonly DownloadItemCardViewModel[];
    readonly count: number;
}

export interface LibrarySpacePart {
    readonly kind: LibraryGroupKind;
    readonly bytes: number;
    /** Share of the bar, in percent. */
    readonly share: number;
}

export interface LibrarySpace {
    readonly total: number;
    readonly files: number;
    readonly parts: readonly LibrarySpacePart[];
}

export interface EpisodeCells {
    readonly season: number;
    /** First episode number the cells start at (1 unless clipped). */
    readonly start: number;
    /** One per episode from `start` to the last one on disk. */
    readonly cells: readonly boolean[];
    readonly present: readonly number[];
}

/** A row stays one line: past this, the cells keep the last episodes. */
export const MAX_EPISODE_CELLS = 24;

/** The mock-up's order: series above the films, the TV archives last. */
const GROUP_ORDER: readonly LibraryGroupKind[] = [
    'series',
    'movies',
    'replays',
];
/** The bar's order, as in the mock-up: films first. */
const SPACE_ORDER: readonly LibraryGroupKind[] = [
    'movies',
    'series',
    'replays',
];

export function libraryGroupOf(
    entity: DownloadLibraryEntity
): LibraryGroupKind {
    switch (entity.kind) {
        case 'movie':
            return 'movies';
        case 'catchup':
            return 'replays';
        case 'series':
        case 'episode':
            return 'series';
    }
}

export function libraryGroups(
    entities: readonly DownloadLibraryEntity[]
): readonly LibraryGroup[] {
    return GROUP_ORDER.map((kind) => {
        const members = entities.filter(
            (entity) => libraryGroupOf(entity) === kind
        );
        return {
            kind,
            rows: members.filter(
                (entity): entity is DownloadSeriesCardViewModel =>
                    entity.kind === 'series'
            ),
            cards: members.filter(
                (entity): entity is DownloadItemCardViewModel =>
                    entity.kind !== 'series'
            ),
            count: members.length,
        };
    }).filter((group) => group.count > 0);
}

function safeBytes(bytes: number): number {
    return Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
}

export function librarySpace(
    entities: readonly DownloadLibraryEntity[]
): LibrarySpace {
    const bytes = new Map<LibraryGroupKind, number>();
    let files = 0;
    for (const entity of entities) {
        const kind = libraryGroupOf(entity);
        bytes.set(
            kind,
            (bytes.get(kind) ?? 0) + safeBytes(entity.trackedBytes)
        );
        files += entity.kind === 'series' ? entity.members.length : 1;
    }
    const total = [...bytes.values()].reduce((sum, value) => sum + value, 0);
    return {
        total,
        files,
        parts:
            total > 0
                ? SPACE_ORDER.filter((kind) => (bytes.get(kind) ?? 0) > 0).map(
                      (kind) => ({
                          kind,
                          bytes: bytes.get(kind) ?? 0,
                          // × 100 first: 2,5 Mo of 12,5 Mo is 20 %, not 20.000000000000004.
                          share: ((bytes.get(kind) ?? 0) * 100) / total,
                      })
                  )
                : [],
    };
}

function isNumbered(
    item: DownloadItem
): item is DownloadItem & { seasonNumber: number; episodeNumber: number } {
    return (
        Number.isInteger(item.seasonNumber) &&
        (item.seasonNumber ?? -1) >= 0 &&
        Number.isInteger(item.episodeNumber) &&
        (item.episodeNumber ?? 0) >= 1
    );
}

/**
 * The cells of the latest season on disk: one per episode up to the last one
 * downloaded, lit when its file is there, so a gap shows at a glance. Only
 * what the downloads know: no request to the provider for the season length.
 */
export function latestSeasonCells(
    members: readonly DownloadItem[]
): EpisodeCells | null {
    const numbered = members.filter(isNumbered);
    if (numbered.length === 0) {
        return null;
    }
    const season = Math.max(...numbered.map((item) => item.seasonNumber));
    const present = [
        ...new Set(
            numbered
                .filter((item) => item.seasonNumber === season)
                .map((item) => item.episodeNumber)
        ),
    ].sort((a, b) => a - b);
    const last = present[present.length - 1];
    const start = Math.max(1, last - MAX_EPISODE_CELLS + 1);
    const lit = new Set(present);
    return {
        season,
        start,
        cells: Array.from({ length: last - start + 1 }, (_, index) =>
            lit.has(start + index)
        ),
        present,
    };
}

/** « Été » finds « ete », « ÉTÉ » and « été ». */
export function foldForSearch(text: string): string {
    return text
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLocaleLowerCase()
        .trim();
}

export function libraryTitle(entity: DownloadLibraryEntity): string {
    return entity.kind === 'series' ? entity.title : entity.item.title;
}

export function filterLibrary(
    entities: readonly DownloadLibraryEntity[],
    query: string
): readonly DownloadLibraryEntity[] {
    const wanted = foldForSearch(query);
    return wanted
        ? entities.filter((entity) =>
              foldForSearch(libraryTitle(entity)).includes(wanted)
          )
        : entities;
}
