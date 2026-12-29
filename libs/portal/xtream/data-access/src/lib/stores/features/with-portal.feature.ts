import { inject } from '@angular/core';
import {
    patchState,
    signalStoreFeature,
    withMethods,
    withState,
} from '@ngrx/signals';
import {
    XTREAM_DATA_SOURCE,
    XtreamPlaylistData,
} from '../../data-sources/xtream-data-source.interface';
import {
    XtreamApiService,
    XtreamCredentials,
} from '../../services/xtream-api.service';
import { rememberXtreamLiveFormats } from '../../services/xtream-live-formats';
import { PortalStatusType } from '../../xtream-state';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import {
    resolveXtreamPortalStatus,
    resolveXtreamServerTimezone,
} from '@iptvnator/shared/interfaces';

/**
 * Portal state for managing playlist and portal status
 */
export interface PortalState {
    playlistId: string | null;
    currentPlaylist: XtreamPlaylistData | null;
    portalStatus: PortalStatusType;
}

/**
 * Initial portal state
 */
const initialPortalState: PortalState = {
    playlistId: null,
    currentPlaylist: null,
    portalStatus: 'unavailable',
};

/** What the provider said of an account, and the connection it was asked on. */
interface ProviderAnswer {
    readonly credentials: XtreamCredentials;
    readonly learned: Partial<XtreamPlaylistData>;
}

/**
 * Portal feature store for managing the current Xtream playlist and status.
 * Handles:
 * - Setting/clearing playlist ID
 * - Fetching playlist details
 * - Checking portal status (active, inactive, expired, unavailable)
 */
export function withPortal() {
    const logger = createLogger('withPortal');

    return signalStoreFeature(
        withState<PortalState>(initialPortalState),

        withMethods((store) => {
            const apiService = inject(XtreamApiService);
            const dataSource = inject(XTREAM_DATA_SOURCE);
            // Explicit selection/metadata writes and newer reads supersede
            // pending storage reads, even when the playlist id is unchanged.
            let playlistRequestId = 0;
            // 5-COMPTE-1RE-PAGE-SANS-ATTENDRE-LA-BASE-F7: the provider can
            // answer while the account's row is read (then created, when the
            // storage has none). What it said outlives that row, and its
            // clock is written once the row is there.
            let rowRead: Promise<void> = Promise.resolve();
            let saidMeanwhile: ProviderAnswer | null = null;

            /**
             * Whether a playlist (the store's current one, or the stored
             * row) still points at the panel an account-info answer came
             * from. The playlist id alone is not enough: an in-place edit
             * keeps the id while moving the source, and an answer already on
             * the wire for the OLD panel must not describe the new one.
             */
            const answersFor = (
                candidate: {
                    serverUrl?: string;
                    username?: string;
                    password?: string;
                    userAgent?: string | null;
                } | null,
                credentials: XtreamCredentials
            ): boolean =>
                !!candidate &&
                candidate.serverUrl === credentials.serverUrl &&
                candidate.username === credentials.username &&
                candidate.password === credentials.password &&
                (candidate.userAgent?.trim() || undefined) ===
                    credentials.userAgent;

            const readRow = async (): Promise<void> => {
                const playlistId = store.playlistId();
                if (!playlistId) {
                    return;
                }
                const requestId = ++playlistRequestId;
                saidMeanwhile = null;

                try {
                    const playlist = await dataSource.getPlaylist(playlistId);
                    if (requestId !== playlistRequestId) {
                        return;
                    }

                    if (playlist) {
                        // Set by the status check while the row was read,
                        // which TypeScript cannot see from here.
                        const said = saidMeanwhile as ProviderAnswer | null;
                        patchState(store, {
                            currentPlaylist:
                                said && answersFor(playlist, said.credentials)
                                    ? { ...playlist, ...said.learned }
                                    : playlist,
                        });
                        return;
                    }

                    const currentPlaylist = store.currentPlaylist();
                    if (!currentPlaylist || currentPlaylist.id !== playlistId) {
                        return;
                    }

                    await dataSource.createPlaylist(currentPlaylist);
                } catch (error) {
                    logger.error('Error fetching playlist', error);
                }
            };

            /**
             * The Favorites / Recent catch-up resolver reads the STORED
             * playlist row, not this store, so a timezone learned here has
             * to reach storage or that path keeps rendering programme
             * start times in the viewer's clock (issue #1562). The data
             * source applies it atomically against the row's current
             * connection (see `IXtreamDataSource.rememberServerTimezone`);
             * a failed write never fails the status check that learned it.
             */
            const rememberServerTimezone = async (
                playlistId: string,
                credentials: XtreamCredentials,
                serverTimezone: string
            ): Promise<void> => {
                try {
                    await dataSource.rememberServerTimezone(
                        playlistId,
                        credentials,
                        serverTimezone
                    );
                } catch (error) {
                    logger.error(
                        'Failed to persist the portal timezone',
                        error
                    );
                }
            };

            return {
                /**
                 * Set the current playlist ID
                 */
                setPlaylistId(playlistId: string): void {
                    if (store.playlistId() !== playlistId) {
                        playlistRequestId++;
                    }
                    patchState(store, { playlistId });
                },

                /**
                 * Fetch playlist details from data source. The status can be
                 * checked meanwhile: what it learns is kept.
                 */
                fetchPlaylist(): Promise<void> {
                    return (rowRead = readRow());
                },

                setCurrentPlaylist(playlist: XtreamPlaylistData | null): void {
                    playlistRequestId++;
                    patchState(store, { currentPlaylist: playlist });
                },

                /**
                 * Check portal status via API
                 */
                async checkPortalStatus(): Promise<PortalStatusType> {
                    const playlist = store.currentPlaylist();
                    if (!playlist) {
                        patchState(store, { portalStatus: 'unavailable' });
                        return 'unavailable';
                    }

                    const credentials: XtreamCredentials = {
                        serverUrl: playlist.serverUrl,
                        username: playlist.username,
                        password: playlist.password,
                        userAgent: playlist.userAgent?.trim() || undefined,
                    };

                    try {
                        const response =
                            await apiService.getAccountInfo(credentials);
                        const portalStatus =
                            resolveXtreamPortalStatus(response);
                        // A response without a usable clock keeps whatever
                        // the row already knows; only a learned value
                        // replaces it.
                        const serverTimezone = resolveXtreamServerTimezone(
                            response?.server_info
                        );
                        const allowedOutputFormats = response?.user_info
                            ?.allowed_output_formats?.length
                            ? response.user_info.allowed_output_formats
                                  .map((format) => format.trim())
                                  .filter(Boolean)
                            : undefined;
                        // Favoris plays without opening the account.
                        rememberXtreamLiveFormats(
                            playlist.id,
                            credentials.serverUrl,
                            allowedOutputFormats
                        );
                        // The answer belongs to the panel whose credentials
                        // were sent: its timezone is offered to THAT row
                        // regardless, while the store is patched only if the
                        // selected playlist is still that panel — neither a
                        // source switch nor an in-place edit during the
                        // request may hand the old panel's status or clock
                        // to the new one.
                        const current = store.currentPlaylist();
                        const describesCurrent =
                            current?.id === playlist.id &&
                            answersFor(current, credentials);
                        if (describesCurrent) {
                            const learned = {
                                allowedOutputFormats,
                                ...(serverTimezone ? { serverTimezone } : {}),
                            };
                            saidMeanwhile = { credentials, learned };
                            patchState(store, {
                                portalStatus,
                                currentPlaylist: { ...current, ...learned },
                            });
                        }
                        // Always offered to storage, never gated on the
                        // in-memory value: after a transient write failure
                        // the store already carries the clock, and only the
                        // row-level check inside the transform knows whether
                        // the row does too.
                        if (serverTimezone) {
                            await rowRead;
                            await rememberServerTimezone(
                                playlist.id,
                                credentials,
                                serverTimezone
                            );
                        }
                        // Callers gate content initialization on this value
                        // for whatever is selected NOW; an answer about
                        // another panel must not unblock it.
                        return describesCurrent
                            ? portalStatus
                            : store.portalStatus();
                    } catch (error) {
                        logger.error('Error checking portal status', error);
                        const current = store.currentPlaylist();
                        if (
                            current?.id === playlist.id &&
                            answersFor(current, credentials)
                        ) {
                            patchState(store, { portalStatus: 'unavailable' });
                        }
                        // The old panel's failure says nothing about a
                        // playlist selected or edited meanwhile.
                        return store.portalStatus();
                    }
                },

                /**
                 * Update playlist details
                 */
                updatePlaylist(updates: Partial<XtreamPlaylistData>): void {
                    const current = store.currentPlaylist();
                    if (current) {
                        playlistRequestId++;
                        patchState(store, {
                            currentPlaylist: { ...current, ...updates },
                        });
                    }
                },

                /**
                 * Reset portal state
                 */
                resetPortal(): void {
                    playlistRequestId++;
                    patchState(store, initialPortalState);
                },
            };
        })
    );
}
