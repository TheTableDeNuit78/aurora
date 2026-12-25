import { computed, inject, type Signal } from '@angular/core';
import {
    type ListedTitle,
    TitleListsService,
} from '@iptvnator/portal/shared/data-access/title-lists';
import { TitleListGesturesService } from '@iptvnator/portal/shared/ui/title-lists';
import type { PortalCatalogTitleLists } from '@iptvnator/portal/shared/util';
import {
    hiddenTitleNameOf,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { titleDisplay } from '@iptvnator/shared/interfaces';
import { injectXtreamCardName } from './xtream-card-name';
import { xtreamGridFavoriteType } from './xtream-grid-favorites';
import { injectXtreamSheetCountries } from './xtream-sheet-countries';

type ListedKind = ListedTitle['type'];

/** The first of these that says something. */
function firstText(values: readonly unknown[]): string {
    for (const value of values)
        if (typeof value === 'string' && value.trim() !== '')
            return value.trim();
    return '';
}

/** A title of the active account, as his lists keep it; null: not one. */
function listedTitle(
    account: string | undefined,
    type: ListedKind | null,
    xtreamId: unknown,
    name: string,
    posters: readonly unknown[]
): ListedTitle | null {
    const id = Number(xtreamId);
    if (!account || !type || !Number.isSafeInteger(id) || id <= 0) return null;
    const poster = firstText(posters);
    return {
        account,
        type,
        id: String(id),
        name,
        ...(poster ? { poster } : {}),
    };
}

const sameIds = (
    a: ReadonlySet<string> | null,
    b: ReadonlySet<string> | null
): boolean =>
    a === b ||
    (a !== null &&
        b !== null &&
        a.size === b.size &&
        [...a].every((id) => b.has(id)));

/**
 * Idea 122 (Hugo, 22 Dec 2026): the bookmark on each Films and Series card,
 * beside its star — which cards are in one of his lists, and what a click
 * does. Nothing is read: the lists live in the window.
 */
export function injectXtreamGridTitleLists(
    contentType: Signal<string | null | undefined>
): PortalCatalogTitleLists {
    const lists = inject(TitleListsService);
    const gestures = inject(TitleListGesturesService);
    const store = inject(XtreamStore);
    /** Kept under the provider's name, shown under the card's. */
    const cardNameOf = injectXtreamCardName(contentType, store);
    const accountId = computed(() => store.currentPlaylist()?.id);
    const kind = computed<ListedKind | null>(() => {
        const type = xtreamGridFavoriteType(contentType());
        return type === 'live' ? null : type;
    });
    const titleOf = (item: Record<string, unknown>): ListedTitle | null =>
        listedTitle(
            accountId(),
            kind(),
            item['xtream_id'],
            hiddenTitleNameOf(item),
            [item['poster_url'], item['cover'], item['stream_icon']]
        );

    return {
        ids: computed(
            () => {
                const account = accountId();
                const type = kind();
                if (!account || !type) return null;
                const start = `${account}|${type}|`;
                const ids = new Set<string>();
                for (const key of lists.keys())
                    if (key.startsWith(start)) ids.add(key.slice(start.length));
                return ids;
            },
            { equal: sameIds }
        ),
        mark(item): void {
            const title = titleOf(item);
            if (title) gestures.mark(title, cardNameOf(title.name));
        },
        choose(item): void {
            const title = titleOf(item);
            if (title) gestures.choose(title, cardNameOf(title.name));
        },
    };
}

/** « Liste » on a film's or a series' sheet. */
export interface SheetTitleLists {
    readonly listed: Signal<boolean>;
    press(): void;
}

/** Called in the sheet's injection context; the first name and poster win. */
export function createSheetTitleLists(
    type: ListedKind,
    sheet: () => {
        readonly id: unknown;
        readonly names: readonly unknown[];
        readonly posters: readonly unknown[];
    }
): SheetTitleLists {
    const lists = inject(TitleListsService);
    const gestures = inject(TitleListGesturesService);
    const store = inject(XtreamStore);
    /** The sheet's own: its title is written as on the card it came from. */
    const countries = injectXtreamSheetCountries(
        type === 'movie' ? 'vod' : 'series',
        store
    );
    const title = computed(() => {
        const { id, names, posters } = sheet();
        return listedTitle(
            store.currentPlaylist()?.id,
            type,
            id,
            firstText(names),
            posters
        );
    });
    return {
        listed: computed(() => {
            const shown = title();
            return shown !== null && lists.has(shown);
        }),
        press(): void {
            const kept = title();
            if (!kept) return;
            const { cardName } = titleDisplay(kept.name, countries());
            gestures.mark(kept, cardName || kept.name);
        },
    };
}
