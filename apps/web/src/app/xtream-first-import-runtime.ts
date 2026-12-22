import {
    DestroyRef,
    effect,
    EnvironmentInjector,
    signal,
    untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { Action, ActionsSubject, Store } from '@ngrx/store';
import {
    PlaylistActions,
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
// eslint-disable-next-line @nx/enforce-module-boundaries -- this runtime is only reached through import() (xtream-daily-update.ts), so what it imports stays in its lazy chunk
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
// eslint-disable-next-line @nx/enforce-module-boundaries -- this runtime is only reached through import() (xtream-daily-update.ts), so what it imports stays in its lazy chunk
import {
    SourceActivityService,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
// eslint-disable-next-line @nx/enforce-module-boundaries -- this runtime is only reached through import() (xtream-daily-update.ts), so what it imports stays in its lazy chunk
import { XtreamDailyRefreshService } from '@iptvnator/services/xtream-daily-refresh';
import type {
    PlaylistMeta,
    PlaylistMetaUpdate,
} from '@iptvnator/shared/interfaces';
import { filter, switchMap, take } from 'rxjs';

/**
 * 3B-COMPTE-NEUF-PREPARE (Hugo, 3 Dec 2026 at 19:25: « quand j'importe ma
 * save il remet mon compte mais je n'ai pas les vitrines […] il doit se faire
 * direct quand je met ma save ou un nouveau compte »). An Xtream account whose
 * catalogs no import ever filled — restored by a backup (file or Firebase),
 * added by the phone — is prepared in the background, one account at a time,
 * without being opened: the dashboard's rails appear by themselves, and
 * Films, Séries or Direct then open without the loading screen. Nothing is
 * shown on the dashboard: no loading screen, no overlay, no toast.
 *
 * Looked at: once the accounts are loaded, each new account a few seconds
 * after it appears, and every 30 minutes while online (a preparation that
 * failed is tried again then, or by opening the account). Never an account
 * open or added by this PC's add dialog (its route, opened at once, imports
 * it), not even later by the way below. One added by the welcome's « Se
 * connecter » is (C353 a, Hugo, 4 Dec 2026): it lands on the Accueil, its
 * route is not opened. Never while something plays.
 *
 * 3B-COMPTE-NEUF-COURSE (the case in the exe, 4 Dec 2026: no rail in 15
 * minutes): an account someone holds when it is looked at — held
 * (`SourceActivityService`: its route imports it, or it is being refreshed or
 * deleted) or updating (the day's update, started at the same moment, holds
 * it while it reads its statuses) — or that the import finds updating, is
 * taken again as soon as it is let go: watched, without a timer, until both
 * let it go; never 30 minutes later. Stops with the app.
 */
export const XTREAM_FIRST_IMPORT_CHECK_MS = 30 * 60 * 1000;

/** A new account waits this long: a restore lands its accounts together. */
export const XTREAM_FIRST_IMPORT_SETTLE_MS = 2_000;

export interface XtreamFirstImportOptions {
    /** Resolves once nothing plays; the day's update's gate by default. */
    readonly quiet?: () => Promise<void>;
    readonly checkMs?: number;
    readonly settleMs?: number;
}

/** The account open in the workspace (`/workspace/xtreams/<id>/…`), if any. */
export function openXtreamAccountId(url: string): string | null {
    const match = /\/xtreams\/([^/?#]+)/.exec(url);
    if (!match) return null;
    try {
        return decodeURIComponent(match[1]);
    } catch {
        return match[1];
    }
}

function isAddPlaylist(
    action: Action
): action is ReturnType<typeof PlaylistActions.addPlaylist> {
    return action.type === PlaylistActions.addPlaylist.type;
}

/**
 * A backup's parked restore (favorites, history, positions, hidden
 * categories), applied once the catalog is written, as the account's route
 * applies it (with-content.feature.ts): the account is then ready, and its
 * route no longer blocks its cache for it.
 */
async function applyParkedRestore(
    injector: EnvironmentInjector,
    playlistId: string
): Promise<void> {
    const pending = injector.get(XtreamPendingRestoreService);
    const snapshot = pending.getSnapshotOrThrow(playlistId);
    if (!snapshot) return;
    const dataSource = injector.get(XTREAM_DATA_SOURCE);
    const result = await pending.applyAndConsume(
        playlistId,
        snapshot,
        (state) => dataSource.restoreUserData(playlistId, state)
    );
    if (result === 'consume-failed')
        throw new Error('The parked restore could not be cleared.');
}

export function startXtreamFirstImport(
    injector: EnvironmentInjector,
    options: XtreamFirstImportOptions = {}
): void {
    const store = injector.get(Store);
    const router = injector.get(Router);
    const refresh = injector.get(XtreamDailyRefreshService);
    const activity = injector.get(SourceActivityService);
    const quiet =
        options.quiet ??
        (() =>
            import('./xtream-daily-update-runtime').then((runtime) =>
                runtime.whenNothingPlays(injector)
            ));
    const settleMs = options.settleMs ?? XTREAM_FIRST_IMPORT_SETTLE_MS;
    const checkMs = options.checkMs ?? XTREAM_FIRST_IMPORT_CHECK_MS;

    /** Added by this PC's add dialog: the app opens it, its route imports it. */
    const addedHere = new Set<string>();
    let accounts = new Map<string, PlaylistMeta>();
    let loaded = false;
    const queue: string[] = [];
    let current: string | null = null;
    let stopped = false;
    const settles = new Set<ReturnType<typeof setTimeout>>();
    /** Left because someone held it: taken again once let go. */
    const held = signal<ReadonlySet<string>>(new Set());

    /** Deleted, added by this PC or open: never prepared here. */
    const kept = (id: string): PlaylistMeta | null => {
        const playlist = accounts.get(id);
        if (!playlist || addedHere.has(id)) return null;
        if (openXtreamAccountId(router.url) === id) return null;
        return playlist;
    };

    /**
     * All three read signals: the watch below sees each let-go. An account
     * being deleted (its « Annuler » still offered, `source-removal.service.ts`)
     * is held too: undone, it is prepared then; deleted, it has left the store.
     */
    const isHeld = (id: string): boolean =>
        activity.isBusy(id) || activity.isLeaving(id) || refresh.isUpdating(id);

    /** `true`: left because someone held it, to take again once let go. */
    const prepare = async (id: string): Promise<boolean> => {
        let playlist = kept(id);
        if (!playlist) return false;
        if (isHeld(id)) return true;
        if (!(await refresh.newCatalogs(playlist)).length) return false;
        await quiet();
        // Looked at again after the wait: opened, held or deleted meanwhile.
        playlist = stopped ? null : kept(id);
        if (!playlist) return false;
        if (isHeld(id)) return true;
        const release = activity.begin([id]);
        try {
            const result = await refresh.importNewAccount(playlist, {
                afterCatalog: () => applyParkedRestore(injector, id),
            });
            // Taken between the look and the import (the day's update).
            if (result.status === 'skipped') return result.reason === 'busy';
            if (
                result.status === 'done' &&
                result.updateDate !== undefined &&
                accounts.has(id)
            )
                store.dispatch(
                    PlaylistActions.updatePlaylistMeta({
                        playlist: {
                            _id: id,
                            updateDate: result.updateDate,
                        } as PlaylistMetaUpdate,
                        persist: false,
                    })
                );
        } finally {
            release();
        }
        return false;
    };

    const watch = (id: string): void =>
        held.update((ids) => (ids.has(id) ? ids : new Set(ids).add(id)));

    const pump = (): void => {
        if (current !== null || stopped) return;
        const next = queue.shift();
        if (next === undefined) return;
        current = next;
        void prepare(next)
            .catch((error: unknown) => {
                // Never the account's address: only what failed.
                console.warn(
                    '[Aurora] Preparing a new account failed:',
                    error instanceof Error ? error.name : 'error'
                );
                return false;
            })
            .then((wasHeld) => {
                current = null;
                // Watched once it is no longer `current`: let go at once, it
                // goes back in the queue.
                if (wasHeld) watch(next);
                pump();
            });
    };

    const enqueue = (ids: Iterable<string>): void => {
        for (const id of Array.from(ids))
            if (id !== current && !queue.includes(id)) queue.push(id);
        pump();
    };

    // Reacts to each let-go (no timer): a let-go account leaves the watch and
    // waits its turn in the queue, where it is looked at again.
    const resume = effect(
        () => {
            const free = Array.from(held()).filter((id) => !isHeld(id));
            if (free.length === 0) return;
            untracked(() => {
                held.update((ids) => {
                    const next = new Set(ids);
                    free.forEach((id) => next.delete(id));
                    return next;
                });
                enqueue(free);
            });
        },
        { injector, manualCleanup: true }
    );

    const subscriptions = [
        injector
            .get(ActionsSubject)
            .pipe(filter(isAddPlaylist))
            .subscribe((action) => {
                // C353 a: the welcome's add lands on the Accueil, its route
                // is not opened: it is prepared here, as a restored one.
                if (action.landing !== 'dashboard')
                    addedHere.add(action.playlist._id);
            }),
        store
            .select(selectPlaylistsLoadingFlag)
            .pipe(
                filter((ready) => ready === true),
                take(1),
                switchMap(() => store.select(selectAllPlaylistsMeta))
            )
            .subscribe((playlists) => {
                const before = accounts;
                accounts = new Map(
                    playlists.map((playlist) => [playlist._id, playlist])
                );
                const fresh = Array.from(accounts.keys()).filter(
                    (id) => !before.has(id)
                );
                if (!loaded) {
                    loaded = true;
                    enqueue(fresh);
                    return;
                }
                if (fresh.length === 0) return;
                const settle = setTimeout(() => {
                    settles.delete(settle);
                    enqueue(fresh);
                }, settleMs);
                settles.add(settle);
            }),
    ];
    const timer = setInterval(() => {
        if (loaded && navigator.onLine) enqueue(accounts.keys());
    }, checkMs);

    injector.get(DestroyRef).onDestroy(() => {
        stopped = true;
        resume.destroy();
        clearInterval(timer);
        settles.forEach((settle) => clearTimeout(settle));
        subscriptions.forEach((subscription) => subscription.unsubscribe());
    });
}
