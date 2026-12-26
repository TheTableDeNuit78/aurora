import type { Express, RequestHandler } from 'express';
import type {
    AuroraElsewhereStop,
    AuroraOthersSeen,
} from '@iptvnator/shared/interfaces';
import type { AuroraPlayingFilm } from '@iptvnator/shared/interfaces/aurora-playing-film';
import { createAccessGuard } from './access-guard';
import { createInstanceRouter } from './instance-router';
import { createPlaylistsRouter } from './playlists-router';
import { forgetMutedTitles } from './forget-muted-titles';
import type { ServerStorage } from './server-storage';
import { storageErrorHandler } from './storage-route-errors';
import { createUserStateRouter } from './user-state-router';
import { createSourcesRouter } from './sources-router';
import { createHistoryRouter } from './history-router';
import { createFavoriteRouter } from './favorites-router';
import { createActivityRouter } from './activity-router';
import { createAuroraHomeHiddenRouter } from './aurora-home-hidden-router';
import { createAuroraPhoneFilmRouter } from './aurora-phone-film-router';
import { createAuroraTitleListsRouter } from './aurora-title-lists-router';
import { createAuroraPlayingRouter } from './aurora-playing-router';
import { createAuroraCutsRouter } from './aurora-cuts-router';
import { createAuroraCatalogRouter } from './aurora-catalog-router';
import { createAuroraRecentRouter } from './aurora-recent-router';
import { createAuroraTvRouter } from './aurora-tv-router';
import { createAuroraCategoriesRouter } from './aurora-categories-router';

export const DEFAULT_MAX_DOCUMENT_BYTES = 64 * 1024 * 1024;

export interface ServerStorageMountOptions {
    readonly corsMiddleware: RequestHandler;
    readonly storage: ServerStorage | null;
    readonly accessToken: string | null;
    readonly maxDocumentBytes: number;
    /** C407 D: the PC's own stops, as its page gave them (none: a server alone). */
    readonly pcStops?: () => readonly AuroraElsewhereStop[];
    /** What the PC reads now, as its page gave it (none: a server alone). */
    readonly pcPlaying?: () => readonly string[];
    /** The places the PC knows lost, as its page gave them (the same). */
    readonly pcLost?: () => readonly AuroraElsewhereStop[];
    /** Who the PC saw on an account this evening (the same). */
    readonly pcSeen?: () => readonly AuroraOthersSeen[];
    /** Idea 174: the film the PC plays now, null when none. */
    readonly pcFilm?: () => AuroraPlayingFilm | null;
    /** The server stops: the requests it keeps open end at once. */
    readonly stopping?: AbortSignal;
}

/**
 * Mounts `/v1` and the optional token guard. Call it before the provider
 * proxy routes are registered so the guard also covers them. With a token
 * the CORS headers apply to every route, so a cross-origin 401 stays
 * readable for the PWA in development.
 */
export function mountServerStorage(
    app: Express,
    options: ServerStorageMountOptions
): void {
    app.use('/v1', options.corsMiddleware);
    if (options.accessToken) {
        app.use(options.corsMiddleware);
        app.use(createAccessGuard(options.accessToken));
    }

    app.use(
        '/v1',
        createInstanceRouter({
            storage: options.storage,
            accessTokenRequired: !!options.accessToken,
        })
    );
    if (options.storage) {
        forgetMutedTitles(options.storage);
        app.use('/v1', createActivityRouter(options.storage));
        // C277 b1: « Retirer de ton accueil », shared by the PC and its phone.
        app.use('/v1', createAuroraHomeHiddenRouter(options.storage));
        // Idea 122: his lists of films and series, the same way.
        app.use('/v1', createAuroraTitleListsRouter(options.storage));
        // T3, step 5: what the phone reads, for the PC's downloads.
        app.use(
            '/v1',
            createAuroraPlayingRouter(
                options.storage,
                Date.now,
                options.pcStops,
                options.pcPlaying,
                options.pcLost,
                options.pcFilm,
                options.pcSeen
            )
        );
        // Idea 174, the other way: « Continuer ici » on the PC.
        app.use(
            '/v1',
            createAuroraPhoneFilmRouter(options.storage, options.stopping)
        );
        // C647 B: the films cut on the phone, kept on the PC.
        app.use('/v1', createAuroraCutsRouter(options.storage));
        // 3R-TEL-CATALOGUE: the PC's catalog, for its phone, from its base.
        app.use('/v1', createAuroraCatalogRouter(options.storage));
        // 3R-TEL-ACCUEIL-NOUVEAUTES-F5: the PC Home's newest, for its phone.
        app.use('/v1', createAuroraRecentRouter(options.storage));
        // C249 b: the TV from the phone, sent by the PC.
        app.use('/v1', createAuroraTvRouter(options.storage));
        // 3R-TEL-CATEGORIES-GERER-F5: hidden and shown from the phone.
        app.use('/v1', createAuroraCategoriesRouter(options.storage));
        app.use('/v1', createFavoriteRouter(options.storage));
        app.use('/v1', createHistoryRouter(options.storage));
        app.use(
            '/v1',
            createSourcesRouter(options.storage, options.maxDocumentBytes)
        );
        app.use(
            '/v1',
            createPlaylistsRouter(options.storage, options.maxDocumentBytes)
        );
        app.use('/v1', createUserStateRouter(options.storage));
    }
    app.use('/v1', storageErrorHandler());
}
