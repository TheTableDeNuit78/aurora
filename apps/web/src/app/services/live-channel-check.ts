import { DestroyRef, Injector, inject } from '@angular/core';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { Store } from '@ngrx/store';
import { distinctUntilChanged, map } from 'rxjs';

/** The Xtream accounts of the app's playlists, as the checker asks them. */
export function liveCheckAccounts(playlists: readonly PlaylistMeta[]) {
    return playlists
        .filter(
            (playlist) =>
                !!playlist.serverUrl &&
                !!playlist.username &&
                !!playlist.password &&
                !playlist.macAddress
        )
        .map((playlist) => ({
            id: playlist._id,
            serverUrl: playlist.serverUrl as string,
            username: playlist.username as string,
            password: playlist.password as string,
            userAgent: playlist.userAgent,
            referrer: playlist.referrer,
            origin: playlist.origin,
        }));
}

/**
 * 3R-T1 (C230 a′, Hugo, 30 Nov 2026 at 17:50: « comme ca 1 seul verifie »):
 * the app's one channel checker learns his accounts, so a screen that knows
 * an account by its id alone (the Favoris page) is asked too. Since C239 b
 * (19:32, 19:43) it asks only what a screen shows. Its code comes on its own,
 * after the first load (`renderer.initialBytes`), and only when the preload
 * turns it on (`liveCheckEverywhereMs` ≥ 0: Electron, the one runtime that
 * can probe a stream; -1, the e2e runs and the speed benches). Call from an
 * injection context.
 */
export function startLiveChannelCheck(): void {
    const on = window.electron?.liveCheckEverywhereMs;
    if (typeof on !== 'number' || !Number.isFinite(on) || on < 0) return;
    const injector = inject(Injector);
    const store = inject(Store);
    const lifetime = inject(DestroyRef);
    let closed = false;
    const subscription = store
        .select(selectAllPlaylistsMeta)
        .pipe(
            map(liveCheckAccounts),
            distinctUntilChanged(
                (before, after) =>
                    JSON.stringify(before) === JSON.stringify(after)
            )
        )
        .subscribe((accounts) => {
            void Promise.all([
                import('@iptvnator/portal/xtream/muted-titles'),
                import('@iptvnator/ui/playback/playing-streams'),
            ]).then(([{ LiveChannelChecker }, { PlayingAnywhereService }]) => {
                if (closed) return;
                const checker = injector.get(LiveChannelChecker);
                checker.usePlayback(() => injector.get(PlayingAnywhereService));
                checker.setAccounts(accounts);
            });
        });
    lifetime.onDestroy(() => {
        closed = true;
        subscription.unsubscribe();
    });
}
