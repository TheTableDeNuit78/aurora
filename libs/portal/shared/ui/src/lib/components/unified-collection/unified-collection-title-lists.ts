import { computed, inject, type Signal, signal } from '@angular/core';
import { TitleListsService } from '@iptvnator/portal/shared/data-access/title-lists';
import {
    buildXtreamCollectionUid,
    type CollectionScope,
    type UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import {
    foldSearchText,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import type {
    AuroraListedTitle,
    AuroraTitleList,
} from '@iptvnator/shared/interfaces/aurora-sync';
import { TitleListGesturesService } from '../../title-lists/title-list-gestures.service';
import { collectionItemHolds } from './unified-collection-search';

/** A list as the page names it; `name` empty: « À voir plus tard ». */
export interface TitleListEntry {
    readonly id: string;
    readonly name: string;
    /** Its titles of the accounts the page shows. */
    readonly count: number;
}

export interface OpenedTitleList extends TitleListEntry {
    /** Those titles, the latest first, what is typed applied. */
    readonly items: readonly UnifiedCollectionItem[];
    /** Its titles of his other accounts, « Ce compte » chosen. */
    readonly elsewhere: number;
}

/** What `app-title-lists-nav` and `app-title-list-view` draw and do. */
export interface TitleListsScreen {
    /** Whether the page shows his lists beside its favourites. */
    readonly shown: Signal<boolean>;
    readonly entries: Signal<readonly TitleListEntry[]>;
    readonly opened: Signal<OpenedTitleList | null>;
    /** Null: back to the favourites. */
    open(id: string | null): void;
    /** « Nouvelle liste »: asks its name, then opens it. */
    make(): void;
    rename(): void;
    remove(): void;
    takeOff(item: UnifiedCollectionItem): void;
}

type Account = Pick<PlaylistMeta, '_id' | 'title' | 'filename' | 'serverUrl'>;

const uidOf = (title: AuroraListedTitle): string =>
    buildXtreamCollectionUid(title.account, title.type, title.id);

/**
 * Idea 122 (Hugo, 22 Dec 2026: « Favoris les montre à gauche »): his own
 * lists on the Favourites page. A title opens as a favourite's card does; it
 * needs no star, and carries no `favoriteId`: its sheet stays open whatever
 * the favourites hold. The titles of an account this device does not have are
 * kept, not shown.
 *
 * Must run in an injection context (the page's field initializer).
 */
export function createTitleListsScreen(options: {
    isFavorites: Signal<boolean>;
    portalType: Signal<string | undefined>;
    playlistId: Signal<string | undefined>;
    /** What the page loads: `all` outside a playlist. */
    scope: Signal<CollectionScope>;
    accounts: Signal<readonly Account[]>;
    /** The favourites on screen, and whether they are still being read. */
    items: Signal<readonly UnifiedCollectionItem[]>;
    isLoading: Signal<boolean>;
    /** « Chaînes » chosen: its rail and its player keep the whole page. */
    onChannels: Signal<boolean>;
    searchTerm: Signal<string>;
    /** The list the history entry was left on. */
    left: string | undefined;
}): TitleListsScreen {
    const lists = inject(TitleListsService);
    const gestures = inject(TitleListGesturesService);
    const chosen = signal<string | null>(options.left ?? null);

    /** The Xtream accounts there, each with its name. */
    const present = computed(() => {
        const names = new Map<string, string>();
        for (const account of options.accounts())
            if (account.serverUrl)
                names.set(
                    account._id,
                    account.title || account.filename || 'Xtream'
                );
        return names;
    });
    /** Those the page shows: « Ce compte », or « Tous les comptes ». */
    const shownAccounts = computed<ReadonlyMap<string, string>>(() => {
        const id = options.playlistId();
        if (options.scope() === 'all' || !id) return present();
        if (options.portalType() !== 'xtream') return new Map();
        // Its name may still be on its way; its titles need not wait for it.
        return new Map([[id, present().get(id) ?? 'Xtream']]);
    });
    const titlesShown = (list: AuroraTitleList) =>
        list.titles.filter((title) => shownAccounts().has(title.account));

    const entries = computed<readonly TitleListEntry[]>(() =>
        lists.lists().map((list) => ({
            id: list.id,
            name: list.name,
            count: titlesShown(list).length,
        }))
    );
    /** Something to put in a list, or a list he made or filled. */
    const isUseful = computed(
        () =>
            options.isLoading() ||
            options.items().some((item) => item.sourceType === 'xtream') ||
            lists.lists().some(({ name, titles }) => name || titles.length > 0)
    );
    const current = computed(() =>
        options.isFavorites() && shownAccounts().size > 0
            ? lists.lists().find(({ id }) => id === chosen())
            : undefined
    );
    const opened = computed<OpenedTitleList | null>(() => {
        const list = current();
        if (!list) return null;
        const names = shownAccounts();
        const titles = titlesShown(list);
        const term = foldSearchText(options.searchTerm());
        return {
            id: list.id,
            name: list.name,
            count: titles.length,
            elsewhere: list.titles.filter(
                ({ account }) => present().has(account) && !names.has(account)
            ).length,
            items: titles
                .map((title): UnifiedCollectionItem => ({
                    uid: uidOf(title),
                    name: title.name,
                    contentType: title.type,
                    sourceType: 'xtream',
                    playlistId: title.account,
                    playlistName: names.get(title.account) ?? 'Xtream',
                    posterUrl: title.poster ?? null,
                    xtreamId: Number(title.id),
                }))
                .filter((item) => !term || collectionItemHolds(item, term)),
        };
    });

    return {
        shown: computed(
            () =>
                options.isFavorites() &&
                shownAccounts().size > 0 &&
                (opened() !== null || (!options.onChannels() && isUseful()))
        ),
        entries,
        opened,
        open: (id) => chosen.set(id),
        make(): void {
            void gestures.name().then((id) => {
                if (id !== null) chosen.set(id);
            });
        },
        rename(): void {
            const list = current();
            if (list) void gestures.name(list);
        },
        remove(): void {
            const list = current();
            if (list) gestures.remove(list);
        },
        takeOff(item): void {
            const list = current();
            const title = list?.titles.find((one) => uidOf(one) === item.uid);
            if (list && title) lists.set(list.id, title, false);
        },
    };
}
