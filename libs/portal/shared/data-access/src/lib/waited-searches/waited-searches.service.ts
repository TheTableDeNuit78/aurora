import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import {
    AURORA_LISTS_TAKEN_EVENT,
    AURORA_OWN_LISTS_EVENT,
    AURORA_WAITED_SEARCHES_STORAGE_KEY,
} from '@iptvnator/shared/interfaces';

/**
 * Where the searches he waits for are kept, on this computer; its backup
 * merges them with his other devices' (`apps/web/src/app/backup-lists.ts`).
 */
export const WAITED_SEARCHES_STORAGE_KEY = AURORA_WAITED_SEARCHES_STORAGE_KEY;
/** The old app kept fifty at most; the oldest goes first. */
export const WAITED_SEARCHES_LIMIT = 50;
/** The searches stopped it still tells his other devices, the latest ones. */
const STOPPED_LIMIT = 500;

/** The trace of « Ne plus attendre », beside the searches kept. */
interface StoppedSearch {
    readonly gone: string;
    readonly playlistId: string;
    readonly at: number;
}

/** What arrived for a waited search: the first title found, and how many. */
export interface WaitedArrival {
    readonly at: number;
    readonly title: string;
    readonly count: number;
}

/**
 * A search that found nothing, kept to be run again (idea 15, « Me prévenir
 * quand il arrive »; Hugo, 17 Nov 2026 at 12:27: « me prévenir quand il
 * arrive à un titre attendu »). On the account it was made on, with the
 * filters it was made with: an arrival is what that same search would show.
 */
export interface WaitedSearch {
    readonly term: string;
    readonly playlistId: string;
    readonly types: readonly string[];
    readonly excludeHidden: boolean;
    readonly since: number;
    readonly arrived?: WaitedArrival;
    /** He saw the arrival: its toast's « Voir », its line, its search. */
    readonly seen?: boolean;
}

/** The same term once per account, whatever its accents, case or spaces. */
export function waitedSearchKey(playlistId: string, term: string): string {
    const folded = term
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLocaleLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
    return `${playlistId}\u0000${folded}`;
}

const keyOf = (search: WaitedSearch): string =>
    waitedSearchKey(search.playlistId, search.term);

/**
 * The searches he waits for (idea 15), newest first. The old app's
 * (`main/attendus.ts`, D574): kept under « Aucun résultat », run again after
 * each catalog update, said once found until seen. Here, in the renderer,
 * beside the last searches (`RecentSearchesService`): the update and the
 * search page both live there.
 */
@Injectable({ providedIn: 'root' })
export class WaitedSearchesService {
    private stopped: readonly StoppedSearch[] = [];
    private readonly items = signal(this.read());
    readonly searches = this.items.asReadonly();
    /** The arrivals already said in this session: once per launch. */
    private readonly said = new Set<string>();

    constructor() {
        // The backup changed the list, this service already there.
        const again = () => this.items.set(this.read());
        window.addEventListener(AURORA_LISTS_TAKEN_EVENT, again);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener(AURORA_LISTS_TAKEN_EVENT, again)
        );
    }

    find(playlistId: string, term: string): WaitedSearch | undefined {
        const key = waitedSearchKey(playlistId, term);
        return this.items().find((search) => keyOf(search) === key);
    }

    /** Kept first; the same term on the same account waits once, anew. */
    wait(
        search: Pick<
            WaitedSearch,
            'term' | 'playlistId' | 'types' | 'excludeHidden'
        >,
        now = Date.now()
    ): void {
        const term = search.term.trim();
        if (!term || !search.playlistId) return;
        const key = waitedSearchKey(search.playlistId, term);
        const isIt = ({ playlistId, gone }: StoppedSearch) =>
            waitedSearchKey(playlistId, gone) === key;
        // After what was last done to it, even by a clock ahead of ours.
        const before =
            this.find(search.playlistId, term)?.since ??
            this.stopped.find(isIt)?.at ??
            0;
        const kept: WaitedSearch = {
            term,
            playlistId: search.playlistId,
            types: [...search.types],
            excludeHidden: search.excludeHidden,
            since: Math.max(now, before + 1),
        };
        this.stopped = this.stopped.filter((stopped) => !isIt(stopped));
        this.write([
            kept,
            ...this.items().filter((item) => keyOf(item) !== key),
        ]);
    }

    /** « Ne plus attendre », on his other devices too: it leaves a trace. */
    stop(playlistId: string, term: string, now = Date.now()): void {
        const item = this.find(playlistId, term);
        if (!item) return;
        const at = Math.max(now, item.since + 1);
        this.stopped = [{ gone: item.term, playlistId, at }, ...this.stopped];
        this.write(this.items().filter((other) => other !== item));
    }

    /** Found: kept with its arrival, not seen yet. */
    arrive(playlistId: string, term: string, arrival: WaitedArrival): void {
        const key = waitedSearchKey(playlistId, term);
        this.write(
            this.items().map((item) =>
                keyOf(item) === key
                    ? { ...item, arrived: arrival, seen: false }
                    : item
            )
        );
    }

    /** Seen: no toast at the next launch. */
    markSeen(
        searches: readonly Pick<WaitedSearch, 'playlistId' | 'term'>[]
    ): void {
        const keys = new Set(
            searches.map((search) =>
                waitedSearchKey(search.playlistId, search.term)
            )
        );
        if (
            !this.items().some(
                (item) => item.arrived && !item.seen && keys.has(keyOf(item))
            )
        )
            return;
        this.write(
            this.items().map((item) =>
                item.arrived && !item.seen && keys.has(keyOf(item))
                    ? { ...item, seen: true }
                    : item
            )
        );
    }

    /**
     * The arrivals he has not seen and this session has not said yet — said
     * now: at each launch again, until seen (the old app's D1141).
     */
    takeUnsaid(): readonly WaitedSearch[] {
        const unsaid = this.items().filter(
            (item) => item.arrived && !item.seen && !this.said.has(keyOf(item))
        );
        for (const item of unsaid) this.said.add(keyOf(item));
        return unsaid;
    }

    private read(): readonly WaitedSearch[] {
        const saved = readStored();
        this.stopped = saved.filter(isStopped);
        return saved
            .map(readOne)
            .filter((item): item is WaitedSearch => item !== null)
            .slice(0, WAITED_SEARCHES_LIMIT);
    }

    private write(searches: readonly WaitedSearch[]): void {
        const kept = searches.slice(0, WAITED_SEARCHES_LIMIT);
        this.items.set(kept);
        this.stopped = this.stopped.slice(0, STOPPED_LIMIT);
        try {
            localStorage.setItem(
                WAITED_SEARCHES_STORAGE_KEY,
                JSON.stringify([...kept, ...this.stopped])
            );
            window.dispatchEvent(new Event(AURORA_OWN_LISTS_EVENT));
        } catch {
            // A storage that refuses keeps them for this session only.
        }
    }
}

function isArrival(value: unknown): value is WaitedArrival {
    const arrival = value as Partial<WaitedArrival> | null;
    return (
        !!arrival &&
        typeof arrival.at === 'number' &&
        typeof arrival.title === 'string' &&
        typeof arrival.count === 'number'
    );
}

function readOne(value: unknown): WaitedSearch | null {
    const item = value as Partial<WaitedSearch> | null;
    if (
        !item ||
        typeof item.term !== 'string' ||
        !item.term.trim() ||
        typeof item.playlistId !== 'string' ||
        !item.playlistId ||
        !Array.isArray(item.types) ||
        typeof item.since !== 'number'
    )
        return null;
    return {
        term: item.term.trim(),
        playlistId: item.playlistId,
        types: item.types.filter(
            (type): type is string => typeof type === 'string'
        ),
        excludeHidden: item.excludeHidden === true,
        since: item.since,
        ...(isArrival(item.arrived)
            ? { arrived: item.arrived, seen: item.seen === true }
            : {}),
    };
}

function isStopped(value: unknown): value is StoppedSearch {
    const item = value as Partial<StoppedSearch> | null;
    return (
        !!item &&
        typeof item.gone === 'string' &&
        typeof item.playlistId === 'string' &&
        typeof item.at === 'number'
    );
}

function readStored(): readonly unknown[] {
    try {
        const parsed: unknown = JSON.parse(
            localStorage.getItem(WAITED_SEARCHES_STORAGE_KEY) ?? '[]'
        );
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}
