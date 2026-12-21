import { inject } from '@angular/core';
import {
    patchState,
    signalStoreFeature,
    withMethods,
    withState,
} from '@ngrx/signals';
import {
    XtreamSerieEpisode,
    XtreamVodDetails,
} from '@iptvnator/shared/interfaces';
import { XtreamCredentials } from '../../services/xtream-api.service';
import { XtreamUrlService } from '../../services/xtream-url.service';
import type { XtreamGuideEpgRead } from './with-epg.feature';

/**
 * Player state for managing stream URLs and player settings
 */
export interface PlayerState {
    streamUrl: string | null;
}

/**
 * Initial player state
 */
const initialPlayerState: PlayerState = {
    streamUrl: null,
};

interface XtreamPlayableItem {
    readonly xtream_id: number;
}

type XtreamPlaylistHeadersLike = XtreamCredentials & {
    readonly origin?: string;
    readonly referrer?: string;
    readonly userAgent?: string;
};

type ParentPlayerStoreLike = {
    currentPlaylist?: () => XtreamPlaylistHeadersLike | null;
    loadEpg?: (readGuide?: XtreamGuideEpgRead) => void;
    setSelectedItem?: (item: XtreamPlayableItem) => void;
};

/**
 * Player feature store for managing stream playback.
 * Handles:
 * - Stream URL construction
 * - Player settings
 *
 * Every stream plays in the app (3R-LECTEURS-P18F-2-3): nothing here hands
 * one to MPV/VLC any more.
 */
export function withPlayer() {
    return signalStoreFeature(
        withState<PlayerState>(initialPlayerState),

        withMethods((store) => {
            const urlService = inject(XtreamUrlService);

            /**
             * Helper to get credentials from parent store
             */
            const getCredentialsFromStore = (): XtreamCredentials | null => {
                const storeAny = store as ParentPlayerStoreLike;
                const playlist = storeAny.currentPlaylist?.();

                if (!playlist) {
                    return null;
                }

                return {
                    allowedOutputFormats: playlist.allowedOutputFormats,
                    serverUrl: playlist.serverUrl,
                    username: playlist.username,
                    password: playlist.password,
                    userAgent: playlist.userAgent?.trim() || undefined,
                };
            };

            return {
                /**
                 * Construct and return live stream URL
                 */
                constructStreamUrl(
                    item: XtreamPlayableItem,
                    readGuide?: XtreamGuideEpgRead,
                    select = true
                ): string {
                    const credentials = getCredentialsFromStore();
                    if (!credentials) {
                        return '';
                    }

                    const streamUrl = urlService.constructLiveUrl(
                        credentials,
                        item.xtream_id
                    );
                    if (!select) return streamUrl;

                    // Set selected item in parent store and load EPG
                    const storeAny = store as ParentPlayerStoreLike;
                    if (storeAny.setSelectedItem) {
                        storeAny.setSelectedItem(item);
                    }
                    if (storeAny.loadEpg) {
                        storeAny.loadEpg(readGuide);
                    }

                    patchState(store, { streamUrl });
                    return streamUrl;
                },

                /**
                 * Construct and return VOD stream URL
                 */
                constructVodStreamUrl(vodItem: XtreamVodDetails): string {
                    const credentials = getCredentialsFromStore();
                    if (!credentials) {
                        return '';
                    }

                    const streamUrl = urlService.constructVodUrl(
                        credentials,
                        vodItem
                    );
                    patchState(store, { streamUrl });
                    return streamUrl;
                },

                /**
                 * Construct and return series episode stream URL
                 */
                constructEpisodeStreamUrl(episode: XtreamSerieEpisode): string {
                    const credentials = getCredentialsFromStore();
                    if (!credentials) {
                        return '';
                    }

                    const streamUrl = urlService.constructEpisodeUrl(
                        credentials,
                        episode
                    );
                    patchState(store, { streamUrl });
                    return streamUrl;
                },

                /**
                 * Reset player state
                 */
                resetPlayer(): void {
                    patchState(store, { streamUrl: null });
                },
            };
        })
    );
}
