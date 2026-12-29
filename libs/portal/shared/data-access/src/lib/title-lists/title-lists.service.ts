import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    signal,
} from '@angular/core';
import {
    AURORA_TITLE_LISTS_EVENT,
    AURORA_TITLE_LISTS_STORAGE_KEY,
} from '@iptvnator/shared/interfaces';
import {
    auroraListedTitleKey,
    auroraListedTitlesFull,
    auroraTitleListsFull,
    auroraTitleListsShown,
    auroraTitleListsText,
    dropAuroraTitleList,
    mergeAuroraTitleLists,
    nameAuroraTitleList,
    parseAuroraTitleLists,
    restoreAuroraTitleList,
    setAuroraListedTitle,
    type AuroraListedTitle,
    type AuroraListedTitleRef,
    type AuroraTitleList,
} from '@iptvnator/shared/interfaces/aurora-sync';

/** A title as a card or a sheet hands it. */
export type ListedTitle = Omit<AuroraListedTitle, 'at' | 'off'>;

/** The list he last put a title in: this device's own, never backed up. */
export const LAST_TITLE_LIST_KEY = 'aurora-title-lists-last';

function readText(key: string): string | null {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function writeText(key: string, text: string): boolean {
    try {
        localStorage.setItem(key, text);
        return true;
    } catch {
        return false; // A storage that refuses: the lists live for the session.
    }
}

/**
 * Idea 122 (Hugo, 22 Dec 2026): his own lists of films and series, « À voir
 * plus tard » and those he names, over the favourites — a title needs no star
 * to be in one. Kept in the window's storage as the titles he hides are, and
 * handed to his backup at each gesture (`AURORA_TITLE_LISTS_EVENT`, heard by
 * `apps/web/src/app/backup-lists.ts`), which merges them between his PCs.
 */
@Injectable({ providedIn: 'root' })
export class TitleListsService {
    /** The text last read or written here: the same one says nothing new. */
    private text = readText(AURORA_TITLE_LISTS_STORAGE_KEY);
    private readonly kept = signal<readonly AuroraTitleList[]>(
        parseAuroraTitleLists(this.text)
    );
    private readonly lastId = signal(readText(LAST_TITLE_LIST_KEY));

    /** The lists he has, the first made first, each title's latest first. */
    readonly lists = computed(() => auroraTitleListsShown(this.kept()));
    /** Every title in a list (`auroraListedTitleKey`). */
    readonly keys = computed<ReadonlySet<string>>(() => {
        const keys = new Set<string>();
        for (const { titles } of this.lists())
            for (const title of titles) keys.add(auroraListedTitleKey(title));
        return keys;
    });
    /** Where a title goes at one click; undefined once he deleted them all. */
    readonly last = computed<AuroraTitleList | undefined>(() => {
        const lists = this.lists();
        return lists.find(({ id }) => id === this.lastId()) ?? lists[0];
    });
    /** No room for one more title, or one more list. */
    readonly titlesFull = computed(() => auroraListedTitlesFull(this.kept()));
    readonly listsFull = computed(() => auroraTitleListsFull(this.kept()));

    constructor() {
        // The backup read another PC's back, this service already there.
        const again = () => this.readAgain();
        window.addEventListener(AURORA_TITLE_LISTS_EVENT, again);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener(AURORA_TITLE_LISTS_EVENT, again)
        );
    }

    has(title: AuroraListedTitleRef): boolean {
        return this.keys().has(auroraListedTitleKey(title));
    }

    /** The ids of the lists a title is in. */
    listsOf(title: AuroraListedTitleRef): ReadonlySet<string> {
        const key = auroraListedTitleKey(title);
        return new Set(
            this.lists()
                .filter(({ titles }) =>
                    titles.some((one) => auroraListedTitleKey(one) === key)
                )
                .map(({ id }) => id)
        );
    }

    /** Puts a title in a list or takes it off; false when nothing changed. */
    set(listId: string, title: ListedTitle, on: boolean): boolean {
        const done = this.change((lists, now) =>
            setAuroraListedTitle(lists, listId, title, on, now)
        );
        if (done && on && this.lastId() !== listId) {
            this.lastId.set(listId);
            writeText(LAST_TITLE_LIST_KEY, listId);
        }
        return done;
    }

    /** Makes a list; its id, or null for an empty name or no room left. */
    create(name: string): string | null {
        // Not `crypto.randomUUID`: the phone reads the PC's page over http.
        const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        return this.change((lists, now) =>
            nameAuroraTitleList(lists, id, name, now)
        )
            ? id
            : null;
    }

    rename(listId: string, name: string): boolean {
        return this.change((lists, now) =>
            nameAuroraTitleList(lists, listId, name, now)
        );
    }

    /** Deletes a list; what « Annuler » does, or null: he had no such list. */
    remove(listId: string): (() => void) | null {
        const shown = this.lists().find(({ id }) => id === listId);
        const gone =
            shown !== undefined &&
            this.change((lists, now) =>
                dropAuroraTitleList(lists, listId, now)
            );
        if (!gone) return null;
        return () => {
            this.change((lists, now) =>
                restoreAuroraTitleList(lists, shown, now)
            );
        };
    }

    /** What the storage says and this service does not know yet, taken in. */
    private readAgain(): void {
        const text = readText(AURORA_TITLE_LISTS_STORAGE_KEY);
        if (text === this.text) return;
        this.text = text;
        this.kept.update((mine) =>
            mergeAuroraTitleLists(mine, parseAuroraTitleLists(text))
        );
    }

    /** One gesture, on the lists as they are now, kept and told. */
    private change(
        gesture: (
            lists: readonly AuroraTitleList[],
            now: number
        ) => AuroraTitleList[] | null
    ): boolean {
        this.readAgain();
        const next = gesture(this.kept(), Date.now());
        if (next === null) return false;
        this.kept.set(next);
        const text = auroraTitleListsText(next);
        if (writeText(AURORA_TITLE_LISTS_STORAGE_KEY, text)) {
            this.text = text;
            window.dispatchEvent(new Event(AURORA_TITLE_LISTS_EVENT));
        }
        return true;
    }
}
