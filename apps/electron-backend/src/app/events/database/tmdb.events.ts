/**
 * TMDB metadata cache IPC event handlers
 * Persists TMDB API responses so detail-view enrichment stays offline-fast
 */

import { BrowserWindow, ipcMain } from 'electron';
import {
    TMDB_CARD_TITLES_KICK_EVENT,
    type SoundTracksOfTitle,
    type TmdbCacheEntry,
    type TmdbCacheMediaType,
    type TmdbCardTitleCandidate,
    type TmdbCardTitleVerdict,
} from '@iptvnator/shared/interfaces';
import { onCatalogImported } from '../../services/catalog-imported-signal';
import { readTmdbCardProviderSheet } from '../../services/tmdb-card-provider-sheet';
import {
    handleOwnWorkerRequest,
    handleWorkerRequest,
    requestWorkerWithEvents,
} from './worker-events.utils';

// A film or series import just ended: the renderer asks TMDB for its new
// titles soon, not an hour later (C144 a; the signal of C142 a).
onCatalogImported(() => {
    for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed())
            window.webContents.send(TMDB_CARD_TITLES_KICK_EVENT);
    }
});

handleWorkerRequest(
    'DB_GET_TMDB_METADATA',
    (mediaType: TmdbCacheMediaType, lookupKey: string, language: string) => ({
        mediaType,
        lookupKey,
        language,
    })
);

handleWorkerRequest('DB_SET_TMDB_METADATA', (entry: TmdbCacheEntry) => ({
    entry,
}));

handleWorkerRequest('DB_GET_TMDB_CACHE_STATS', () => ({}));

handleWorkerRequest('DB_CLEAR_TMDB_METADATA', () => ({}));

handleWorkerRequest('DB_MATCH_TITLES', (titles: string[]) => ({ titles }));

// The titles heard in French, whose label says « FR ».
handleWorkerRequest('DB_GET_HEARD_FRENCH_TITLES', () => ({}));

// The sound tracks the player lists of the film or episode that plays.
handleWorkerRequest('DB_NOTE_SOUND_TRACKS', (heard: SoundTracksOfTitle) => ({
    heard,
}));

// C144 a: the cards' names in French, asked by the renderer's background pass.
handleWorkerRequest('DB_GET_TMDB_CARD_TITLES', (language: string) => ({
    language,
}));

// It weighs every title shown, 282 to 471 ms in one go: a minute after the
// start, each hour, after an import, then every 200 titles.
handleOwnWorkerRequest(
    'DB_GET_TMDB_CARD_TITLE_CANDIDATES',
    (language: string, limit: number) => ({ language, limit })
);

handleWorkerRequest(
    'DB_SET_TMDB_CARD_TITLES',
    (language: string, verdicts: TmdbCardTitleVerdict[]) => ({
        language,
        verdicts,
    })
);

// C161 c: the posters of the cards left on their letters.
handleWorkerRequest(
    'DB_GET_TMDB_CARD_POSTERS',
    (language: string, titles: TmdbCardTitleCandidate[]) => ({
        language,
        titles,
    })
);

// C204 d: the shown copies TMDB left without a name, read when a sheet's
// choice is saved so they follow it at once (never at start, nor in a pass).
handleWorkerRequest(
    'DB_GET_TMDB_CARD_TITLES_UNNAMED',
    (language: string, type: TmdbCardTitleCandidate['type']) => ({
        language,
        type,
    })
);

// C419 A: the unnamed copies of one TMDB match, read when a sheet brings a
// French name its own card does not wear (never at start, nor in a pass).
handleWorkerRequest(
    'DB_GET_TMDB_CARD_TITLES_OF_MATCH',
    (
        language: string,
        type: TmdbCardTitleCandidate['type'],
        tmdbId: number
    ) => ({ language, type, tmdbId })
);

// C204 d: the provider's TMDB posters of the titles « Automatique » follows,
// read when that choice is saved (never at start, nor in a pass).
handleWorkerRequest(
    'DB_GET_TMDB_CARD_PROVIDER_POSTERS',
    (type: TmdbCardTitleCandidate['type'], titles: string[]) => ({
        type,
        titles,
    })
);

// C204 c: the provider's sheet of a film the pass finds tied with namesakes.
// The worker finds a shown row (its account, its number), the main reads the
// sheet: only its `info`, or why there is none, goes back to the window.
ipcMain.handle(
    'DB_GET_TMDB_CARD_PROVIDER_SHEET',
    async (event, title: string) =>
        readTmdbCardProviderSheet(
            await requestWorkerWithEvents(
                event,
                'DB_GET_TMDB_CARD_PROVIDER_SHEET',
                { title }
            )
        )
);
