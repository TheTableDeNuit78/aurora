import { computed, linkedSignal, type Signal } from '@angular/core';
import {
    patchState,
    signalStoreFeature,
    type,
    withComputed,
    withMethods,
    withState,
} from '@ngrx/signals';
import { isPortalPlaybackWatched } from '@iptvnator/portal/shared/util/tokens';
import type { ContentType } from '../../xtream-state';
import { mutedTitleIdOf } from './with-muted-titles.feature';
import type {
    PlaybackPositionsState,
    PositionsLoadState,
} from './with-playback-positions.feature';
import { duplicateKeyOf, mergeOn } from './with-selection-content.util';
import type {
    XtreamMergeDuplicates,
    XtreamSelectionItem,
} from './with-selection.models';

/** The screens that have the switch: Films and Series. */
export type WatchedTitleScreen = 'vod' | 'series';

export interface WatchedTitlesState {
    /** The toolbar switches; each off until the user turns it on. */
    hideWatchedTitles: Readonly<Record<WatchedTitleScreen, boolean>>;
}

const initialWatchedTitlesState: WatchedTitlesState = {
    hideWatchedTitles: { vod: false, series: false },
};

const NONE: ReadonlySet<number> = new Set();

const sameIds = (a: ReadonlySet<number>, b: ReadonlySet<number>) =>
    a === b || (a.size === b.size && [...a].every((id) => b.has(id)));

const isScreen = (type: ContentType): type is WatchedTitleScreen =>
    type === 'vod' || type === 'series';

/**
 * « Masquer les vus » (C109 1, Hugo, 24 Nov 2026 at 13:31; the old toolbar,
 * `films.md` § 2.2 point 7): the account's finished titles — a film played to
 * the end or marked by hand, a series once one of its episodes is (the old
 * `vusJusquAuBout`; a list row does not say how many episodes there are).
 */
export function withWatchedTitles() {
    return signalStoreFeature(
        {
            state: type<
                Pick<
                    PlaybackPositionsState,
                    | 'playbackPositions'
                    | 'seriesPositions'
                    | 'positionsPlaylistId'
                    | 'positionsLoadState'
                > & { currentPlaylist: { id: string } | null }
            >(),
        },
        withState<WatchedTitlesState>(initialWatchedTitlesState),
        withComputed((store) => {
            const owned = computed(() => {
                const id = store.positionsPlaylistId();
                return id !== null && id === store.currentPlaylist()?.id;
            });
            /** The account whose positions were read once, or failed to. */
            const readOnceFor = linkedSignal<
                { id: string | null; state: PositionsLoadState },
                string | null
            >({
                source: () => ({
                    id: store.positionsPlaylistId(),
                    state: store.positionsLoadState(),
                }),
                computation: ({ id, state }, previous) =>
                    state === 'ready' || state === 'error'
                        ? id
                        : previous?.value === id
                          ? id
                          : null,
            });
            return {
                // The same set while the same titles are finished: playback
                // writes its place every few seconds, and a new set would
                // filter 100 000 rows again each time (the old D1230).
                watchedVodIds: computed<ReadonlySet<number>>(
                    () => {
                        if (!owned()) return NONE;
                        const ids = new Set<number>();
                        for (const row of store.playbackPositions().values()) {
                            if (
                                row.contentType === 'vod' &&
                                isPortalPlaybackWatched(row)
                            )
                                ids.add(Number(row.contentXtreamId));
                        }
                        return ids;
                    },
                    { equal: sameIds }
                ),
                watchedSeriesIds: computed<ReadonlySet<number>>(
                    () => {
                        if (!owned()) return NONE;
                        const ids = new Set<number>();
                        for (const [id, rows] of store.seriesPositions()) {
                            if (rows.some(isPortalPlaybackWatched))
                                ids.add(Number(id));
                        }
                        return ids;
                    },
                    { equal: sameIds }
                ),
                /** The account's positions are being read for the first time. */
                watchedTitlesPending: computed(() => {
                    // Read in every state: it only remembers what it saw.
                    const readFor = readOnceFor();
                    return (
                        store.positionsLoadState() === 'loading' &&
                        readFor !== store.positionsPlaylistId()
                    );
                }),
            };
        }),
        withMethods((store) => ({
            setHideWatchedTitles(
                screen: WatchedTitleScreen,
                value: boolean
            ): void {
                const hide = store.hideWatchedTitles();
                if (hide[screen] === value) return;
                patchState(store, {
                    hideWatchedTitles: { ...hide, [screen]: value },
                });
            },
        }))
    );
}

/** What the filter reads; all of it absent from a store without the feature. */
export type WatchedListStore = {
    readonly selectedContentType: Signal<ContentType>;
    readonly mergeDuplicates?: Signal<XtreamMergeDuplicates>;
    readonly hideWatchedTitles?: Signal<
        WatchedTitlesState['hideWatchedTitles']
    >;
    readonly watchedVodIds?: Signal<ReadonlySet<number>>;
    readonly watchedSeriesIds?: Signal<ReadonlySet<number>>;
    readonly watchedTitlesPending?: Signal<boolean>;
};

/** Whether the switch of the screen shown is on (Direct has none). */
export function hideWatchedOn(store: WatchedListStore): boolean {
    const type = store.selectedContentType();
    return isScreen(type) && store.hideWatchedTitles?.()[type] === true;
}

/**
 * Whether the list must wait: its switch is on and the account's positions
 * are read for the first time, so finished titles would show, then vanish.
 */
export const watchedTitlesAwaited = (store: WatchedListStore): boolean =>
    hideWatchedOn(store) && store.watchedTitlesPending?.() === true;

/**
 * The list without the finished titles, when its screen's switch is on.
 * Under « Sans doublons » a title finished through one copy leaves with every
 * copy: the next one would take its place, as if it had not been watched.
 */
export function withoutWatchedTitles(
    store: WatchedListStore,
    items: XtreamSelectionItem[]
): XtreamSelectionItem[] {
    if (!hideWatchedOn(store)) return items;
    const type = store.selectedContentType();
    const watched =
        (type === 'series'
            ? store.watchedSeriesIds?.()
            : store.watchedVodIds?.()) ?? NONE;
    if (watched.size === 0) return items;
    const isWatched = (item: XtreamSelectionItem) =>
        watched.has(mutedTitleIdOf(type, item));
    const merge = store.mergeDuplicates?.();
    if (!merge || !mergeOn(type, merge)) {
        return items.filter((item) => !isWatched(item));
    }
    const titles = new Set(items.filter(isWatched).map(duplicateKeyOf));
    return titles.size === 0
        ? items
        : items.filter((item) => !titles.has(duplicateKeyOf(item)));
}
