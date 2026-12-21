import { computed, type Signal } from '@angular/core';

/** The store's lists the account's titles are read from. */
export interface XtreamCountryScopeSource {
    readonly currentPlaylist: Signal<{ readonly id?: string } | null>;
    readonly vodStreams: Signal<readonly object[]>;
    readonly vodStreamsPlaylistId: Signal<string | null>;
    readonly serialStreams: Signal<readonly object[]>;
}

/** One list for « not read yet », so its (empty) set is worked out once. */
const NOT_READ_YET: readonly object[] = Object.freeze([]);

/**
 * D798 on Xtream's Films and Series (Hugo, 21 Nov 2026 at 18:08: « vous
 * terminez à 100% l'accueil, film, série et direct »): every film or series
 * of the account, as the store keeps them in memory, so a card writes the
 * country closing its name only where it tells two titles apart — the old
 * `titreSansPays` (src/shared/langue.ts:606-628), on the lists Direct reads
 * its channels from (`liveRootContent`).
 *
 * Until the account's titles are read, it is an empty account: every closing
 * country goes, as the old app's did (« Tant que la liste n'est pas lue, le
 * pays part », pays-qui-distinguent.ts:10-11 — on Hugo's catalog, 72 series
 * of 4 854 took theirs back, instead of 4 782 losing it before his eyes).
 * The films are another account's until the store has read this one's
 * (`vodStreamsPlaylistId`): never compared with. The series have no such
 * mark; they are replaced when an account is read. Null only where there is
 * no account to compare with (Direct, elsewhere): the name stays as written.
 */
export function createXtreamCatalogCountryScope(
    contentType: Signal<string | null | undefined>,
    store: XtreamCountryScopeSource
): Signal<readonly object[] | null> {
    return computed(() => {
        switch (contentType()) {
            case 'vod': {
                const films = store.vodStreams();
                const playlistId = store.currentPlaylist()?.id;
                return films.length > 0 &&
                    !!playlistId &&
                    store.vodStreamsPlaylistId() === playlistId
                    ? films
                    : NOT_READ_YET;
            }
            case 'series': {
                const series = store.serialStreams();
                return series.length > 0 ? series : NOT_READ_YET;
            }
            default:
                return null;
        }
    });
}
