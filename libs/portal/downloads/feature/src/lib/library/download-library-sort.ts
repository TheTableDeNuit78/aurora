import type { DownloadLibraryEntity } from '../download-library.viewmodel';
import {
    foldForSearch,
    libraryGroupOf,
    libraryTitle,
} from './download-library-layout';

/** The list's sortable columns (mock-up Idée 4: « Titre », « Sorte », « Taille ↓ »). */
export type LibrarySortKey = 'title' | 'kind' | 'size';
export type LibrarySortDirection = 'asc' | 'desc';

export interface LibrarySort {
    readonly key: LibrarySortKey;
    readonly direction: LibrarySortDirection;
}

/** The mock-up opens on the size, the biggest first. */
export const DEFAULT_LIBRARY_SORT: LibrarySort = {
    key: 'size',
    direction: 'desc',
};

/** A new column starts the way one reads it: A → Z, films first, biggest first. */
const FIRST_DIRECTION: Readonly<Record<LibrarySortKey, LibrarySortDirection>> =
    {
        title: 'asc',
        kind: 'asc',
        size: 'desc',
    };

const KIND_RANK = { movies: 0, series: 1, replays: 2 } as const;

/** A click on the chosen column turns it round; on another, starts it. */
export function nextLibrarySort(
    current: LibrarySort,
    key: LibrarySortKey
): LibrarySort {
    if (current.key === key) {
        return {
            key,
            direction: current.direction === 'asc' ? 'desc' : 'asc',
        };
    }
    return { key, direction: FIRST_DIRECTION[key] };
}

function safeBytes(bytes: number): number {
    return Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
}

function compareTitles(
    a: DownloadLibraryEntity,
    b: DownloadLibraryEntity
): number {
    return foldForSearch(libraryTitle(a)).localeCompare(
        foldForSearch(libraryTitle(b)),
        undefined,
        { numeric: true }
    );
}

/**
 * The list in the chosen order; equal rows keep A → Z by title, so the order
 * never jumps between two renders. Pure: a new array, the input untouched.
 */
export function sortLibrary(
    entities: readonly DownloadLibraryEntity[],
    sort: LibrarySort
): readonly DownloadLibraryEntity[] {
    const sign = sort.direction === 'asc' ? 1 : -1;
    return [...entities].sort((a, b) => {
        let order = 0;
        switch (sort.key) {
            case 'size':
                order = safeBytes(a.trackedBytes) - safeBytes(b.trackedBytes);
                break;
            case 'kind':
                order =
                    KIND_RANK[libraryGroupOf(a)] - KIND_RANK[libraryGroupOf(b)];
                break;
            case 'title':
                order = compareTitles(a, b);
                break;
        }
        return order !== 0 ? sign * order : compareTitles(a, b);
    });
}
