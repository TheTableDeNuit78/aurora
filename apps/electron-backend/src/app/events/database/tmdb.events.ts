/**
 * TMDB metadata cache IPC event handlers
 * Persists TMDB API responses so detail-view enrichment stays offline-fast
 */

import { BrowserWindow } from 'electron';
import {
    TMDB_CARD_TITLES_KICK_EVENT,
    type TmdbCacheEntry,
    type TmdbCacheMediaType,
    type TmdbCardTitleCandidate,
    type TmdbCardTitleVerdict,
} from '@iptvnator/shared/interfaces';
import { onCatalogImported } from '../../services/catalog-imported-signal';
import { handleWorkerRequest } from './worker-events.utils';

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

// C144 a: the cards' names in French, asked by the renderer's background pass.
handleWorkerRequest('DB_GET_TMDB_CARD_TITLES', (language: string) => ({
    language,
}));

handleWorkerRequest(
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
