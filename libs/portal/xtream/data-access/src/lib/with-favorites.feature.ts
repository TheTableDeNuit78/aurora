import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { DestroyRef, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
    type ContentMetadataPatch,
    normalizeContentMetadataPatch,
    XTREAM_FAVORITE_IDENTITY_CONFLICT,
} from '@iptvnator/shared/interfaces';
import {
    patchState,
    signalStoreFeature,
    withMethods,
    withState,
} from '@ngrx/signals';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import { XTREAM_DATA_SOURCE } from './data-sources/xtream-data-source.interface';

const favoriteTargetKey = (
    playlistId: string,
    type: string,
    id: number,
    identity?: ContentMetadataPatch
) => {
    const patch = identity ? normalizeContentMetadataPatch(identity) : null;
    return `${playlistId}:${type}:${id}:${patch?.tmdbId ?? ''}:${patch?.releaseYear ?? ''}`;
};

/**
 * The same title: its TMDB identity often comes after the click. Two
 * different ones are two titles under one provider number.
 */
const isSameTitle = (a: string, b: string) => {
    const [first, second] = [a.split(':'), b.split(':')];
    const identityAt = first.length - 2;
    return (
        first.length === second.length &&
        first.every(
            (part, i) =>
                part === second[i] || (i >= identityAt && !(part && second[i]))
        )
    );
};

export const withFavorites = function () {
    const logger = createLogger('withFavorites');
    return signalStoreFeature(
        withState({
            isFavorite: false,
        }),
        withMethods(
            (
                store,
                dataSource = inject(XTREAM_DATA_SOURCE),
                runtime = inject(RuntimeCapabilitiesService),
                // The store exists from startup: a static MatSnackBar import
                // would put Material's snack-bar and button on the initial path.
                snackBar = inject(LazySnackBar),
                translate = inject(TranslateService)
            ) => {
                const sqlite = () => runtime.supportsXtreamSqliteDataSource;
                let request = 0;
                let activeTarget = '';
                /** The title whose saved status the star shows. */
                let known = '';
                /**
                 * Clicks not over yet: what the star shows for them (null:
                 * its status was never read), and what the base held before.
                 */
                const clicks = new Map<
                    string,
                    { left: number; saved: boolean; shown: boolean | null }
                >();
                /** The click being written; the next one waits for it. */
                let writing: Promise<void> = Promise.resolve();
                const publish = (
                    owner: number,
                    isFavorite: boolean,
                    item: string,
                    targetKey: string
                ) => {
                    // Read while a click is being written, the status may be
                    // from before the write: the click answers for its title.
                    if (owner !== request || clicks.has(item)) return;
                    known = targetKey;
                    patchState(store, { isFavorite });
                };
                /** Once the title left the screen, nobody asks any more. */
                const say = (targetKey: string, key: string) => {
                    if (!isSameTitle(activeTarget, targetKey)) return;
                    void snackBar.open(translate.instant(key), undefined, {
                        duration: 6000,
                    });
                };
                let refresh: (() => Promise<void>) | undefined;
                const changed = () => {
                    void refresh?.().catch(() => undefined);
                };
                const changes = new AbortController();
                window.addEventListener(
                    'iptvnator-favorites-changed',
                    changed,
                    { signal: changes.signal }
                );
                inject(DestroyRef).onDestroy(() => changes.abort());
                const resolveTarget = async (
                    id: number,
                    playlist: string,
                    type: 'live' | 'movie' | 'series',
                    identity?: ContentMetadataPatch
                ) => {
                    const content = await dataSource.getContentByXtreamId(
                        id,
                        playlist,
                        type,
                        ...(sqlite() && identity ? [identity] : [])
                    );
                    const contentId = content?.id ?? (sqlite() ? null : id);
                    return contentId == null
                        ? null
                        : {
                              id: contentId,
                              providerId: id,
                              type,
                              ...(!sqlite() && identity ? { identity } : {}),
                          };
                };
                const methods = {
                    async toggleFavorite(
                        xtreamId: number | string,
                        playlistId: string,
                        contentType: 'live' | 'movie' | 'series',
                        backdropUrl?: string,
                        identity?: ContentMetadataPatch
                    ) {
                        refresh = () =>
                            methods.checkFavoriteStatus(
                                xtreamId,
                                playlistId,
                                contentType,
                                identity
                            );
                        const owner = ++request;
                        const normalizedXtreamId = Number(xtreamId);
                        const targetKey = favoriteTargetKey(
                            playlistId,
                            contentType,
                            normalizedXtreamId,
                            identity
                        );
                        activeTarget = targetKey;
                        if (
                            !Number.isFinite(normalizedXtreamId) ||
                            normalizedXtreamId <= 0 ||
                            !playlistId
                        ) {
                            return false;
                        }

                        // The star follows the click and the base follows the
                        // star: three round trips, each waiting its turn
                        // behind an import or a search (5-GESTES-F1). Only a
                        // status already read can be turned over.
                        const item = `${playlistId}:${contentType}:${normalizedXtreamId}`;
                        const flipped = known === targetKey;
                        const click = clicks.get(item) ?? {
                            left: 0,
                            saved: store.isFavorite(),
                            shown: null,
                        };
                        click.left++;
                        click.shown = flipped ? !store.isFavorite() : null;
                        clicks.set(item, click);
                        if (click.shown !== null)
                            patchState(store, { isFavorite: click.shown });
                        /** What the base holds after this click; null: unread. */
                        let saved: boolean | null = null;

                        // One click after the other: a double click reads
                        // the state the first click wrote, so it gives on
                        // then off, never the same write twice.
                        const previous = writing;
                        let release: () => void = () => undefined;
                        writing = new Promise<void>((resolve) => {
                            release = resolve;
                        });
                        try {
                            await previous;
                            const target = await resolveTarget(
                                normalizedXtreamId,
                                playlistId,
                                contentType,
                                identity
                            );

                            if (!target) {
                                // A typed identity filter can reject all existing copies.
                                // Preserve the conflict feedback without mutating a contrary row.
                                const candidate =
                                    identity && sqlite()
                                        ? await dataSource.getContentByXtreamId(
                                              normalizedXtreamId,
                                              playlistId,
                                              contentType
                                          )
                                        : null;
                                say(
                                    targetKey,
                                    candidate
                                        ? 'PORTALS.FAVORITE_IDENTITY_CONFLICT'
                                        : 'PORTALS.FAVORITE_SAVE_FAILED'
                                );
                                logger.error(
                                    'Content not found for xtream ID',
                                    normalizedXtreamId
                                );
                                return false;
                            }

                            const currentStatus = await dataSource.isFavorite(
                                target,
                                playlistId
                            );
                            let nextStatus = !currentStatus;
                            try {
                                if (currentStatus)
                                    await dataSource.removeFavorite(
                                        target,
                                        playlistId
                                    );
                                else
                                    await dataSource.addFavorite(
                                        target,
                                        playlistId,
                                        backdropUrl
                                    );
                            } catch (error) {
                                nextStatus = currentStatus;
                                say(
                                    targetKey,
                                    error instanceof Error &&
                                        error.message ===
                                            XTREAM_FAVORITE_IDENTITY_CONFLICT
                                        ? 'PORTALS.FAVORITE_IDENTITY_CONFLICT'
                                        : 'PORTALS.FAVORITE_SAVE_FAILED'
                                );
                            }
                            saved = nextStatus;
                            return nextStatus;
                        } catch (error) {
                            // The base could not even be read: the star that
                            // turned at the click goes back, and says why.
                            say(targetKey, 'PORTALS.FAVORITE_SAVE_FAILED');
                            throw error;
                        } finally {
                            if (saved !== null) click.saved = saved;
                            // The last click on a title shows what the base
                            // holds; an earlier one would undo its star.
                            if (--click.left === 0) {
                                clicks.delete(item);
                                if (
                                    activeTarget === targetKey &&
                                    (flipped ||
                                        (saved !== null && owner === request))
                                ) {
                                    known = targetKey;
                                    patchState(store, {
                                        isFavorite: click.saved,
                                    });
                                }
                                // A newer check started while this click
                                // wrote (the detail view checks again when
                                // its info arrives): it may have read the
                                // state from before the write, so it was not
                                // shown. Read the item on screen again, after
                                // the write (R2, 18 Nov 2026: the heart did
                                // not change now and then).
                                if (owner !== request) changed();
                            }
                            release();
                        }
                    },

                    async checkFavoriteStatus(
                        xtreamId: number | string,
                        playlistId: string,
                        contentType: 'live' | 'movie' | 'series',
                        identity?: ContentMetadataPatch
                    ) {
                        refresh = () =>
                            methods.checkFavoriteStatus(
                                xtreamId,
                                playlistId,
                                contentType,
                                identity
                            );
                        const owner = ++request;
                        const normalizedXtreamId = Number(xtreamId);
                        const targetKey = favoriteTargetKey(
                            playlistId,
                            contentType,
                            normalizedXtreamId,
                            identity
                        );
                        activeTarget = targetKey;
                        const item = `${playlistId}:${contentType}:${normalizedXtreamId}`;
                        if (
                            !Number.isFinite(normalizedXtreamId) ||
                            normalizedXtreamId <= 0 ||
                            !playlistId
                        ) {
                            publish(owner, false, item, targetKey);
                            return;
                        }
                        // Opened again before its click is written: the base
                        // would answer behind the same queue, and late. The
                        // click does, and the base is read after the write.
                        const shown = clicks.get(item)?.shown ?? null;
                        if (shown !== null) {
                            known = targetKey;
                            patchState(store, { isFavorite: shown });
                            return;
                        }

                        const target = await resolveTarget(
                            normalizedXtreamId,
                            playlistId,
                            contentType,
                            identity
                        );

                        if (!target) {
                            publish(owner, false, item, targetKey);
                            return;
                        }

                        const isFavorite = await dataSource.isFavorite(
                            target,
                            playlistId
                        );

                        publish(owner, isFavorite, item, targetKey);
                    },
                };
                return methods;
            }
        )
    );
};
