import {
    DestroyRef,
    effect,
    type EnvironmentProviders,
    inject,
    Injector,
    provideAppInitializer,
} from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { setKeptTitles } from '@iptvnator/portal/shared/util/tokens';
import { PwaXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import {
    setLocalTitleMatcher,
    SettingsStore,
    TmdbPcRelayService,
    TmdbRuntimeService,
} from '@iptvnator/services';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';

/**
 * 3R-TEL-ACTEUR-TMDB-F5 (Hugo, 8 Dec 2026 at 02:50 and 02:59: « au
 * téléphone, la fiche acteur passe par le TMDB du PC, la clé reste au PC »).
 * On the PC: its TMDB key, while its TMDB is on, goes to the main process
 * (kept in memory, lent to its own server only), at startup and at each
 * change; TMDB off or no key: `null`, never at startup, since that process
 * starts with none. On a phone: it follows its PC's TMDB, and finds TMDB
 * titles in the catalogs it keeps (3R-TEL-ACCUEIL-TMDB-F5).
 */
export function provideHostedTmdb(): EnvironmentProviders {
    return provideAppInitializer(() => {
        if (typeof window === 'undefined') return;
        if (!window.electron) {
            inject(TmdbPcRelayService).start();
            matchKeptCatalogs(inject(Injector), inject(DestroyRef));
            return;
        }
        const runtime = inject(TmdbRuntimeService);
        // What the main process holds; undefined after a send that failed.
        let sent: string | null | undefined = null;
        effect(() => {
            const key = runtime.isEnabled() ? runtime.apiKey() || null : null;
            if (key === sent) return;
            const send = window.electron?.hostedServerTmdbKey;
            if (!send) return; // an older preload: nothing to lend
            sent = key;
            void send(key).catch(() => {
                // Sent again at the next change.
                sent = undefined;
            });
        });
    });
}

/**
 * 3R-TEL-ACCUEIL-TMDB-F5: the home's « Recommandations » and « Tendances de
 * la semaine », the actor page's « Tous les comptes », as on the PC — the
 * titles found in the catalogs this phone keeps from its PC, across its Xtream
 * accounts. Only on a page its PC serves, or in the phone app, which keeps the
 * provider's own lists (3.51); the data source loads the matcher with its first
 * call, never at startup. 4.35: the same lists tell which closing countries the
 * home's names keep (« YAGA (2026) (CA) »), and the language of a title's
 * category, as the PC's database does there.
 */
function matchKeptCatalogs(injector: Injector, destroyRef: DestroyRef): void {
    const store = injector.get(Store);
    const keepsLists = () => sourceConnection() !== null || phoneApp() !== null;
    setKeptTitles({
        available: keepsLists,
        shownUnder: () =>
            String(injector.get(SettingsStore).showFrenchContentOnly?.()),
        countries: (account) =>
            injector.get(PwaXtreamDataSource).keptTitleCountries(account),
        categories: (account, kind) =>
            injector.get(PwaXtreamDataSource).keptCategories(account, kind),
    });
    setLocalTitleMatcher(async (titles) => {
        const accounts = (
            await firstValueFrom(store.select(selectAllPlaylistsMeta))
        )
            .filter((playlist) => !!playlist.serverUrl && !playlist.macAddress)
            .map((playlist) => ({
                id: playlist._id,
                name: playlist.title ?? '',
            }));
        if (accounts.length === 0) return [];
        return injector
            .get(PwaXtreamDataSource)
            .matchKeptTitles(titles, accounts);
    }, keepsLists);
    destroyRef.onDestroy(() => {
        setLocalTitleMatcher(null);
        setKeptTitles(null);
    });
}
