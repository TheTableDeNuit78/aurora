import {
    inject,
    Injectable,
    linkedSignal,
    type Signal,
    signal,
    type WritableSignal,
} from '@angular/core';
import {
    type DbCategoryType,
    type IXtreamDataSource,
    XTREAM_DATA_SOURCE,
    type XtreamCategoryFromDb,
    type XtreamPhoneCategoryList,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';

/** Kept from one launch to the next: the last count of each list. */
export const FOREIGN_HIDDEN_KEY = 'aurora:categories:foreign-hidden';
/** And how many categories it has in all, the hidden ones too. */
export const EVERY_COUNT_KEY = 'aurora:categories:every';

/** What a phone's manage dialog waits for its list, before it opens on a wait. */
const PHONE_LIST_LATE_MS = 100;

/** An account's films, series or channels. */
export interface CategoryListRequest {
    readonly key: string;
    readonly playlistId: string;
    readonly type: DbCategoryType;
    /** Read from a phone's lists (`phoneListRequest`), not from the base. */
    readonly phoneLists?: true;
}

interface EveryCategory {
    readonly categories: readonly XtreamCategoryFromDb[];
    /** The column's own list when they were read; null once it changed. */
    readonly shown: object | null;
}

/** The list a column shows, and its last count; null before the first. */
interface ForeignCount {
    readonly key: string | null;
    readonly count: number | null;
}

const TYPES: Readonly<Record<string, DbCategoryType | undefined>> = {
    vod: 'movies',
    series: 'series',
    live: 'live',
};

/** The list a section of an account shows; null where it shows none. */
export function categoryListRequest(
    playlistId: string,
    section: string
): CategoryListRequest | null {
    const type = TYPES[section];
    return type ? { key: `${playlistId}\n${type}`, playlistId, type } : null;
}

/**
 * The same list on a phone, which has no base: the lists it keeps, or its
 * PC's (`pcCategoryLists`), alone say there which are hidden (4.64). Known
 * under a key of its own: « Catégories (N) » counts what the others read.
 */
export const phoneListRequest = (
    request: CategoryListRequest
): CategoryListRequest => ({
    ...request,
    key: `${request.key}\nphone`,
    phoneLists: true,
});

/**
 * 5-CATEGORIES-LIGNE-AUTRE-LANGUE-TARD-F3: every category of a list, the
 * hidden ones too, as the base said last — for the three parts of the column
 * that read it: « ⊘ 12 d'une autre langue » under « Tout », the notice at its
 * top, and the number of its button. Each read it alone at every visit, and
 * the line came after the list, which it pushed down under the pointer.
 *
 * Now what was read last is there from the first image; it is read again
 * behind, once for the three, and that answer has the last word. The count
 * of the line is kept from one launch to the next too: after a start, the
 * base reads the whole catalog first. So is the total of each list, for the
 * number of the button: it was the last thing to change on Films at the first
 * click of every launch, up to 263 ms after it (5-FILMS-1ER-CLIC-PROFIL-NEUF-F7).
 */
@Injectable({ providedIn: 'root' })
export class EveryXtreamCategoryService {
    private readonly dataSource = inject(XTREAM_DATA_SOURCE, {
        optional: true,
    });
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly lists = signal<ReadonlyMap<string, EveryCategory>>(
        new Map()
    );
    private readonly foreign = signal<Readonly<Record<string, number>>>(
        readCounts(FOREIGN_HIDDEN_KEY)
    );
    private readonly totals = signal<Readonly<Record<string, number>>>(
        readCounts(EVERY_COUNT_KEY)
    );
    private readonly reads = new Map<
        string,
        {
            readonly shown: object;
            readonly categories: Promise<readonly XtreamCategoryFromDb[]>;
        }
    >();

    /** What the base said last of this list; null before its first read. */
    known(key: string): EveryCategory | null {
        return this.lists().get(key) ?? null;
    }

    /**
     * Reads the list again: one read for all who ask it while the column
     * shows the same list, `shown`. An answer older than another read says
     * nothing any more.
     */
    read(
        request: CategoryListRequest,
        shown: object
    ): Promise<readonly XtreamCategoryFromDb[]> {
        const { key, playlistId, type } = request;
        const running = this.reads.get(key);
        if (running?.shown === shown) return running.categories;
        if (!this.dataSource) return Promise.reject(new Error('No catalog'));
        const isLast = () => this.reads.get(key)?.categories === categories;
        const reading: Promise<readonly XtreamCategoryFromDb[]> =
            request.phoneLists
                ? phoneCategories(this.dataSource, request)
                : this.dataSource.getAllCategories(playlistId, type);
        const categories: Promise<readonly XtreamCategoryFromDb[]> = reading
            .then((rows) => {
                if (isLast()) {
                    this.keep(key, { categories: rows, shown });
                    // None: the base is being filled again.
                    if (rows.length) {
                        keepCount(
                            this.totals,
                            EVERY_COUNT_KEY,
                            key,
                            rows.length
                        );
                    }
                }
                return rows;
            })
            .finally(() => {
                if (isLast()) this.reads.delete(key);
            });
        this.reads.set(key, { shown, categories });
        return categories;
    }

    /**
     * 5-TEL-FILMS-BOITE-CATEGORIES-177MS-F6: on a phone, the manage dialog's
     * list, read while its code loads — both are in memory. It opened on a
     * spinner, read the list, then drew itself again. Null on the PC, whose
     * dialog opens on `known`; and for a list that is empty, late or refused:
     * the dialog then reads it itself, as before.
     */
    phoneList({
        playlistId,
        type,
    }: CategoryListRequest): Promise<XtreamPhoneCategoryList | null> {
        const { dataSource } = this;
        if (!dataSource || this.runtime.supportsXtreamSqliteDataSource)
            return Promise.resolve(null);
        const read = async () => {
            const lists = await dataSource.pcCategoryLists?.();
            const pc = (await lists?.read(playlistId, type)) ?? null;
            const all = pc
                ? []
                : await dataSource.getAllCategories(playlistId, type);
            return (pc ?? all).length ? { pc, all } : null;
        };
        return Promise.race([
            read().catch(() => null),
            new Promise<null>((resolve) =>
                setTimeout(() => resolve(null), PHONE_LIST_LATE_MS)
            ),
        ]);
    }

    /** How many categories this list had at its last read, in any launch. */
    total(key: string): number | null {
        return this.totals()[key] ?? null;
    }

    /** The manage dialog saved: what is kept is the list before. */
    changed(key: string): void {
        const every = this.known(key);
        if (every) this.keep(key, { ...every, shown: null });
    }

    /** The notice's button hid or showed these, by the base's ids. */
    markHidden(key: string, ids: readonly number[], hidden: boolean): void {
        const every = this.known(key);
        if (!every) return;
        const changed = new Set(ids);
        this.keep(key, {
            ...every,
            categories: every.categories.map((row) =>
                changed.has(row.id) ? { ...row, hidden } : row
            ),
        });
    }

    /**
     * « ⊘ 12 d'une autre langue »: the last count of this list; null before
     * its first one, which is not none.
     */
    foreignHidden(key: string): number | null {
        return this.foreign()[key] ?? null;
    }

    /**
     * Whether a column keeps the height of that line from the first picture
     * of the list it shows. 5-LIGNE-AUTRE-LANGUE-TOUTE-PREMIERE-FOIS-F6: at
     * the very first opening of an account's list nothing had counted it, and
     * the line pushed the list 33px down (25 Dec 2026). On the PC its base is
     * about to say: kept meanwhile. None after all, the list stays where it
     * is until the column shows another one: it never moves under the pointer.
     */
    keepsForeignPlace(
        request: () => CategoryListRequest | null
    ): Signal<boolean> {
        return linkedSignal<ForeignCount, boolean>({
            source: () => {
                const key = request()?.key ?? null;
                return { key, count: key ? this.foreignHidden(key) : null };
            },
            computation: ({ key, count }, before) => {
                if (!key) return false;
                if (count === null) {
                    return this.runtime.supportsXtreamSqliteDataSource;
                }
                const stays =
                    !!before?.value &&
                    before.source.key === key &&
                    !before.source.count;
                return count > 0 || stays;
            },
        }).asReadonly();
    }

    keepForeignHidden(key: string, count: number): void {
        keepCount(this.foreign, FOREIGN_HIDDEN_KEY, key, count);
    }

    private keep(key: string, every: EveryCategory): void {
        this.lists.update((lists) => new Map(lists).set(key, every));
    }
}

/** A list's count, there at once and at the next launch. */
function keepCount(
    counts: WritableSignal<Readonly<Record<string, number>>>,
    place: string,
    key: string,
    count: number
): void {
    if (counts()[key] === count) return;
    counts.update((all) => ({ ...all, [key]: count }));
    try {
        localStorage.setItem(place, JSON.stringify(counts()));
    } catch {
        /* Refused or full: kept until the app closes. */
    }
}

/** As the base's rows, the provider's number standing for their id. */
async function phoneCategories(
    dataSource: IXtreamDataSource,
    { playlistId, type }: CategoryListRequest
): Promise<readonly XtreamCategoryFromDb[]> {
    const lists = await dataSource.pcCategoryLists?.();
    const rows = (await lists?.read(playlistId, type)) ?? [];
    return rows.map(({ xtreamId, name, hidden }) => ({
        id: xtreamId,
        xtream_id: xtreamId,
        name,
        hidden,
        playlist_id: playlistId,
        type,
    }));
}

/** The counts of the last launch; none when they cannot be read. */
function readCounts(place: string): Record<string, number> {
    const counts: Record<string, number> = {};
    try {
        const kept: unknown = JSON.parse(localStorage.getItem(place) ?? '{}');
        for (const [key, count] of Object.entries(kept ?? {})) {
            if (Number.isInteger(count) && count >= 0) counts[key] = count;
        }
    } catch {
        /* As on a first launch. */
    }
    return counts;
}
