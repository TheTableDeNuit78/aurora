import {
    DestroyRef,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
    ClickedStars,
    type PortalCatalogGridFavorites,
} from '@iptvnator/portal/shared/util';
import {
    FavoritesService,
    type XtreamFavoriteIds,
    XtreamSeenFavorites,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { firstValueFrom } from 'rxjs';
import { XtreamFavoriteMarksService } from './portal-channels-list/xtream-favorite-marks.service';

export type XtreamGridFavoriteType = 'movie' | 'series' | 'live';

/** The store's content types, as favourites name them. */
export function xtreamGridFavoriteType(
    contentType: string | null | undefined
): XtreamGridFavoriteType | null {
    if (contentType === 'vod') return 'movie';
    if (contentType === 'series' || contentType === 'live') return contentType;
    return null;
}

const sameIds = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
    a.size === b.size && [...a].every((id) => b.has(id));

/**
 * The old Aurora's star on each card (C68 A, Hugo, 18 Nov 2026 at 14:00:
 * « pour chaque vignette la mettre en favori […] en bas à gauche de chaque
 * fiche dans la série film et direct en haut à droite »): which titles of
 * the grid are favourites, and their toggle. IPTVnator's channel list rule
 * (`portal-channels-list.component.ts:338-381`, `:653-692`): the account's
 * favourites by type and provider id, read again when a favourite changes
 * elsewhere; a toggle goes through the store, then tells the other lists
 * (`XtreamFavoriteMarksService`) and every page that counts favourites
 * (`iptvnator-favorites-changed`, as the dashboard's own toggle does).
 *
 * Read once the section's content is loaded, a turn after the first page
 * (R1, R6). Until then the stars are those of the last visit
 * (`XtreamSeenFavorites`), and none is drawn on the first one.
 */
export function injectXtreamGridFavorites(
    type: () => XtreamGridFavoriteType | null
): PortalCatalogGridFavorites {
    const service = inject(FavoritesService);
    const store = inject(XtreamStore);
    const marks = inject(XtreamFavoriteMarksService);
    const destroyRef = inject(DestroyRef);
    const seen = inject(XtreamSeenFavorites);
    const read = signal<XtreamFavoriteIds | null>(
        untracked(() => seen.of(store.currentPlaylist()?.id, type()))
    );
    const revision = signal(0);
    const clicked = new ClickedStars();
    const starPrefix = (playlistId: string, kind: XtreamGridFavoriteType) =>
        `${playlistId}:${kind}:`;

    // Its own toggle is already marked: hearing it would read every
    // favourite again for nothing (the event is dispatched synchronously).
    let telling = false;
    const listening = new AbortController();
    window.addEventListener(
        'iptvnator-favorites-changed',
        () => {
            if (!telling) revision.update((value) => value + 1);
        },
        { signal: listening.signal }
    );
    destroyRef.onDestroy(() => listening.abort());

    const mark = (
        playlistId: string,
        kind: XtreamGridFavoriteType,
        id: string,
        isFavorite: boolean
    ): boolean => {
        const current = untracked(read);
        if (
            !current ||
            current.playlistId !== playlistId ||
            current.type !== kind ||
            current.ids.has(id) === isFavorite
        ) {
            return false;
        }
        const ids = new Set(current.ids);
        if (isFavorite) ids.add(id);
        else ids.delete(id);
        read.set({ playlistId, type: kind, ids });
        return true;
    };

    // A heart toggled in a channel list (or a star in another grid).
    marks.changes$
        .pipe(takeUntilDestroyed(destroyRef))
        .subscribe(({ playlistId, key, isFavorite }) => {
            const separator = key.indexOf(':');
            const kind = key.slice(0, separator) as XtreamGridFavoriteType;
            mark(playlistId, kind, key.slice(separator + 1), isFavorite);
        });

    // The account's id, not its object: a playlist saved again is no change.
    const accountId = computed(() => store.currentPlaylist()?.id);
    effect((onCleanup) => {
        const playlistId = accountId();
        const kind = type();
        revision();
        if (!playlistId || !kind) return;
        const shown = untracked(read);
        if (shown?.playlistId !== playlistId || shown.type !== kind) {
            // Films to Series: the store says which once the page is there.
            const kept = seen.of(playlistId, kind);
            if (kept) read.set(kept);
        }
        if (!store.selectedTypeContentReady()) return;
        let current = true;
        const later = setTimeout(() => {
            const stamp = seen.stamp();
            firstValueFrom(service.getFavorites(playlistId, false)).then(
                (items) => {
                    if (!current) return;
                    const ids = new Set<string>();
                    for (const item of items)
                        if (item.type === kind && item.xtream_id != null)
                            ids.add(String(item.xtream_id));
                    const had = untracked(read);
                    // The same ones wake no card.
                    const now =
                        had?.playlistId === playlistId &&
                        had.type === kind &&
                        sameIds(had.ids, ids)
                            ? had
                            : { playlistId, type: kind, ids };
                    read.set(now);
                    seen.keep(now, stamp);
                },
                // Unread, the grid keeps what it had (or no star at all).
                () => undefined
            );
        });
        onCleanup(() => {
            current = false;
            clearTimeout(later);
        });
    });

    const ids = computed(() => {
        const current = read();
        return current &&
            current.playlistId === accountId() &&
            current.type === type()
            ? clicked.over(
                  current.ids,
                  starPrefix(current.playlistId, current.type)
              )
            : null;
    });

    return {
        ids,
        toggle(item: Record<string, unknown>): void {
            const playlistId = store.currentPlaylist()?.id;
            const kind = type();
            const xtreamId = Number(item['xtream_id']);
            if (
                !playlistId ||
                !kind ||
                !Number.isSafeInteger(xtreamId) ||
                xtreamId <= 0
            ) {
                return;
            }
            const id = String(xtreamId);
            // No star is drawn before the favourites are read: none to turn.
            const shown = ids();
            const starred = shown ? !shown.has(id) : undefined;
            const over =
                starred === undefined
                    ? () => undefined
                    : clicked.click(starPrefix(playlistId, kind) + id, starred);
            void store
                .toggleFavorite(
                    xtreamId,
                    playlistId,
                    kind,
                    undefined,
                    undefined,
                    starred
                )
                .then(
                    (isFavorite) => {
                        if (!mark(playlistId, kind, id, isFavorite)) return;
                        marks.notify({
                            playlistId,
                            key: `${kind}:${xtreamId}`,
                            isFavorite,
                        });
                        telling = true;
                        try {
                            window.dispatchEvent(
                                new Event('iptvnator-favorites-changed')
                            );
                        } finally {
                            telling = false;
                        }
                        const now = untracked(read);
                        if (now) seen.keep(now);
                    },
                    () => undefined
                )
                .finally(over);
        },
    };
}
