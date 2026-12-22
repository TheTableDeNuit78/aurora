import type { Signal } from '@angular/core';
import {
    patchState,
    signalStoreFeature,
    withMethods,
    withState,
} from '@ngrx/signals';
import type { ContentType } from '../../xtream-state';
import type { XtreamSelectionItem } from './with-selection.models';

/**
 * « Masquer ceux qui ne répondent pas » (C72 A, Hugo, 18 Nov 2026 at
 * 20:05; the old Films toolbar, `films.md` § 2.2 point 8 — then C103 A, Hugo,
 * 21 Nov 2026 at 21:21: « pour film serie et direct »): the titles of one
 * account whose provider answered without a byte, 404 or 410 — a film or a
 * series when its page opened, a channel when it was played. One list and
 * one switch per screen, as the old `kindMuets` and `xh:hideMuets:<screen>`;
 * a list belongs to its account only: another one shown is never filtered
 * by it.
 */
export type MutedTitleKind = ContentType;

export interface MutedTitleList {
    readonly playlistId: string;
    /** By {@link mutedTitleIdOf}: the catalog row's id on its screen. */
    readonly ids: ReadonlySet<number>;
}

export interface MutedTitlesState {
    mutedVod: MutedTitleList | null;
    mutedSeries: MutedTitleList | null;
    mutedLive: MutedTitleList | null;
    /**
     * C336 a (Hugo, 4 Dec 2026 at 00:15: « (a) Seulement les ⚠ vus »): the
     * muted channels Direct shows a ⚠ on — not those that play by a version
     * of their own (C236 a, C330 b). What Direct's switch hides; null until
     * Direct read them, its whole muted list hidden meanwhile, as before.
     */
    mutedLiveShown: MutedTitleList | null;
    /** The toolbar switches; each off until the user turns it on. */
    hideMutedVod: boolean;
    hideMutedSeries: boolean;
    hideMutedLive: boolean;
}

const initialMutedTitlesState: MutedTitlesState = {
    mutedVod: null,
    mutedSeries: null,
    mutedLive: null,
    mutedLiveShown: null,
    hideMutedVod: false,
    hideMutedSeries: false,
    hideMutedLive: false,
};

/** Each screen's list, in the store. */
export const MUTED_LIST_OF = {
    vod: 'mutedVod',
    series: 'mutedSeries',
    live: 'mutedLive',
} as const satisfies Record<MutedTitleKind, keyof MutedTitlesState>;

/** Each screen's switch, in the store. */
export const HIDE_MUTED_OF = {
    vod: 'hideMutedVod',
    series: 'hideMutedSeries',
    live: 'hideMutedLive',
} as const satisfies Record<MutedTitleKind, keyof MutedTitlesState>;

/**
 * The id a muted list keeps for a catalog row: `xtream_id` in the database,
 * else the provider's own id — `series_id` for a series (never one of its
 * episodes), `stream_id` for a film or a channel — as
 * `cachedContentIdentity` reads them.
 */
export function mutedTitleIdOf(
    kind: MutedTitleKind,
    item: XtreamSelectionItem
): number {
    return Number(
        item.xtream_id ?? (kind === 'series' ? item.series_id : item.stream_id)
    );
}

/** The film id a muted list keeps for a catalog row. */
export const mutedFilmIdOf = (item: XtreamSelectionItem): number =>
    mutedTitleIdOf('vod', item);

function sameIds(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
    if (a.size !== b.size) return false;
    for (const id of a) if (!b.has(id)) return false;
    return true;
}

export function withMutedTitles() {
    return signalStoreFeature(
        withState<MutedTitlesState>(initialMutedTitlesState),
        withMethods((store) => {
            const setMutedTitles = (
                kind: MutedTitleKind,
                playlistId: string,
                ids: ReadonlySet<number>
            ): void => {
                patchState(store, {
                    [MUTED_LIST_OF[kind]]: { playlistId, ids },
                } as Partial<MutedTitlesState>);
            };
            const setHideMutedTitles = (
                kind: MutedTitleKind,
                value: boolean
            ): void => {
                const field = HIDE_MUTED_OF[kind];
                if (store[field]() === value) return;
                patchState(store, {
                    [field]: value,
                } as Partial<MutedTitlesState>);
            };
            return {
                setMutedTitles,
                setHideMutedTitles,
                setMutedVod(
                    playlistId: string,
                    ids: ReadonlySet<number>
                ): void {
                    setMutedTitles('vod', playlistId, ids);
                },
                setHideMutedVod(value: boolean): void {
                    setHideMutedTitles('vod', value);
                },
                /**
                 * C336 a: the ⚠ Direct shows for an account, written at each
                 * change only — the same ids again write nothing, so Direct
                 * can hand them at each pass without a loop.
                 */
                setMutedLiveShown(
                    playlistId: string,
                    ids: ReadonlySet<number>
                ): void {
                    const shown = store.mutedLiveShown();
                    if (
                        shown?.playlistId === playlistId &&
                        sameIds(shown.ids, ids)
                    )
                        return;
                    patchState(store, {
                        mutedLiveShown: { playlistId, ids },
                    });
                },
            };
        })
    );
}

/** What the filter reads; the muted lists are absent from a store without them. */
export type ShownListStore = {
    readonly selectedContentType: Signal<ContentType>;
    readonly currentPlaylist?: Signal<{ id: string } | null>;
} & {
    readonly [K in keyof MutedTitlesState]?: Signal<MutedTitlesState[K]>;
};

/**
 * C336 a: the ⚠ Direct shows that are still muted — a channel that has just
 * answered left the muted list, and is never hidden before Direct shows its
 * ⚠ again. The same set while each of them is, null for none.
 */
function stillMuted(
    shown: ReadonlySet<number>,
    muted: ReadonlySet<number>
): ReadonlySet<number> | null {
    let kept: Set<number> | null = null;
    for (const id of shown) {
        if (muted.has(id)) continue;
        kept ??= new Set(shown);
        kept.delete(id);
    }
    const hidden = kept ?? shown;
    return hidden.size > 0 ? hidden : null;
}

/**
 * The muted titles to hide from the list shown, or null for none. Direct
 * hides only the ⚠ it shows for the account shown (C336 a); before it read
 * them, its whole muted list.
 */
export function hiddenMutedIds(
    store: ShownListStore
): ReadonlySet<number> | null {
    const kind = store.selectedContentType();
    if (store[HIDE_MUTED_OF[kind]]?.() !== true) return null;
    const playlistId = store.currentPlaylist?.()?.id;
    const list = store[MUTED_LIST_OF[kind]]?.();
    if (!list || list.playlistId !== playlistId || list.ids.size === 0)
        return null;
    if (kind !== 'live') return list.ids;
    const shown = store.mutedLiveShown?.();
    return shown && shown.playlistId === playlistId
        ? stillMuted(shown.ids, list.ids)
        : list.ids;
}

/**
 * The list without the muted titles, when its screen's switch is on for the
 * account shown. Applied before « Sans doublons »: a title whose 4K copy is
 * muted stays listed through a copy that answers.
 */
export function withoutMutedTitles(
    store: ShownListStore,
    items: XtreamSelectionItem[]
): XtreamSelectionItem[] {
    const hidden = hiddenMutedIds(store);
    if (!hidden) return items;
    const kind = store.selectedContentType();
    return items.filter((item) => !hidden.has(mutedTitleIdOf(kind, item)));
}
