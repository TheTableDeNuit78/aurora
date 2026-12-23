import { DestroyRef, Injectable, inject, signal } from '@angular/core';

/** Where the Search page keeps its last searches, on this computer only. */
export const RECENT_SEARCHES_STORAGE_KEY = 'aurora-recent-searches';
/** « Tes dernières recherches » shows eight pills at most. */
export const RECENT_SEARCHES_LIMIT = 8;
/** One letter is typing on its way, not a search; « M6 » is one (idea 117). */
export const RECENT_SEARCH_MIN_LENGTH = 2;
/** A term is kept once it has stayed on screen this long without changing. */
export const RECENT_SEARCH_SETTLE_MS = 2000;

/**
 * The Search page's last searches (Idée 3 « Avant même de taper », validated
 * by Hugo on 17 Nov 2026 at 13:22: « donnée neuve : les dernières
 * recherches, gardées sur l'ordinateur, avec un bouton pour les effacer »).
 * Here since C218 a: the account's search page (the loupe's) keeps them too,
 * and it lives in a portal library.
 *
 * The old app kept a term of three letters or more that stayed two seconds
 * (`SearchPage.tsx`); here two letters are enough, the page reports the
 * applied query (`?q=`, after the shell's 300 ms debounce) through `settle`,
 * and `flush` keeps the waiting term at once when the page closes — opening a
 * result before the two seconds is still a search that found something.
 */
@Injectable({ providedIn: 'root' })
export class RecentSearchesService {
    private readonly items = signal<readonly string[]>(readStored());
    readonly searches = this.items.asReadonly();

    private waiting: string | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor() {
        inject(DestroyRef).onDestroy(() => this.stopTimer());
    }

    /** The term on screen changed: kept once it has stayed two seconds. */
    settle(term: string): void {
        this.stopTimer();
        const value = term.trim();
        if (value.length < RECENT_SEARCH_MIN_LENGTH) {
            this.waiting = null;
            return;
        }
        this.waiting = value;
        this.timer = setTimeout(() => this.flush(), RECENT_SEARCH_SETTLE_MS);
    }

    /** Keeps the waiting term now, if there is one. */
    flush(): void {
        this.stopTimer();
        const term = this.waiting;
        this.waiting = null;
        if (term) {
            this.add(term);
        }
    }

    /** First in the list, the same word in another case replaced. */
    add(term: string): void {
        const value = term.trim();
        if (!value) {
            return;
        }
        const key = value.toLocaleLowerCase();
        this.write([
            value,
            ...this.items().filter((item) => item.toLocaleLowerCase() !== key),
        ]);
    }

    remove(term: string): void {
        const key = term.trim().toLocaleLowerCase();
        this.write(
            this.items().filter((item) => item.toLocaleLowerCase() !== key)
        );
    }

    clear(): void {
        this.stopTimer();
        this.waiting = null;
        this.write([]);
    }

    private write(terms: readonly string[]): void {
        const kept = terms.slice(0, RECENT_SEARCHES_LIMIT);
        this.items.set(kept);
        try {
            localStorage.setItem(
                RECENT_SEARCHES_STORAGE_KEY,
                JSON.stringify(kept)
            );
        } catch {
            // A storage that refuses keeps the terms for this session only.
        }
    }

    private stopTimer(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
    }
}

function readStored(): readonly string[] {
    try {
        const parsed: unknown = JSON.parse(
            localStorage.getItem(RECENT_SEARCHES_STORAGE_KEY) ?? '[]'
        );
        if (!Array.isArray(parsed)) {
            return [];
        }
        return parsed
            .filter(
                (item): item is string =>
                    typeof item === 'string' && item.trim().length > 0
            )
            .map((item) => item.trim())
            .slice(0, RECENT_SEARCHES_LIMIT);
    } catch {
        return [];
    }
}
