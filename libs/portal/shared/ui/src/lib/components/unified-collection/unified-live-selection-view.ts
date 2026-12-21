import { computed, Signal } from '@angular/core';
import { ResolvedLiveCollectionDetail } from '@iptvnator/portal/shared/data-access';
import {
    getLiveCollectionPlaylistNavigation,
    UnifiedCollectionItem,
    WorkspaceNavigationTarget,
} from '@iptvnator/portal/shared/util';
import {
    Channel,
    EpgItem,
    EpgProgram,
    playlistDisplayLabel,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { createUnifiedLivePlaybackSessionKey } from './unified-live-playback-session-key';
import { UnifiedLiveTimeshift } from './unified-live-catchup';

/**
 * Everything the live tab derives from "what is selected right now": the
 * source shape behind it, and the playback it asks for.
 */
export interface UnifiedLiveSelectionView {
    /** Playback target for the inline player, honouring a catch-up override. */
    readonly inlinePlayback: Signal<ResolvedPortalPlayback | null>;
    readonly currentStreamUrl: Signal<string>;
    readonly isM3uSelection: Signal<boolean>;
    readonly currentPortalEpgItems: Signal<EpgItem[]>;
    readonly currentM3uPrograms: Signal<EpgProgram[]>;
    readonly currentM3uChannel: Signal<Channel | null>;
    /** Identity of the selection an EPG archive action would act on. */
    readonly archiveContextKey: Signal<string>;
    /**
     * "Open in playlist" for the channel on screen: the EPG panel chip
     * renders only while this resolves (Xtream/M3U; Stalker has no
     * open-on-arrival contract yet). Same verdict the row menu uses.
     */
    readonly openInPlaylistTarget: Signal<WorkspaceNavigationTarget | null>;
    readonly openInPlaylistName: Signal<string>;
    readonly playbackSessionKey: Signal<string>;
}

/**
 * Must run in an injection context (the hosting component's field
 * initializer or constructor).
 */
export function createUnifiedLiveSelectionView(options: {
    activeItem: Signal<UnifiedCollectionItem | null>;
    activeDetail: Signal<ResolvedLiveCollectionDetail | null>;
    activeTimeshift: Signal<UnifiedLiveTimeshift | null>;
}): UnifiedLiveSelectionView {
    const inlinePlayback = computed(() => {
        const playback = options.activeDetail()?.playback ?? null;
        const timeshift = options.activeTimeshift();
        if (!playback || !timeshift) {
            return playback;
        }

        return {
            ...playback,
            streamUrl: timeshift.url,
            isLive: false,
        };
    });

    const isM3uSelection = computed(
        () => options.activeDetail()?.epgMode === 'm3u'
    );

    const currentM3uChannel = computed(() => {
        const detail = options.activeDetail();
        return detail?.epgMode === 'm3u' ? (detail.channel ?? null) : null;
    });

    const currentStreamUrl = computed(() => inlinePlayback()?.streamUrl ?? '');

    return {
        inlinePlayback,
        currentStreamUrl,
        isM3uSelection,
        currentPortalEpgItems: computed(
            () => options.activeDetail()?.epgItems ?? []
        ),
        currentM3uPrograms: computed(() => {
            const detail = options.activeDetail();
            if (detail?.epgMode !== 'm3u') {
                return [];
            }

            return detail.epgPrograms ?? [];
        }),
        currentM3uChannel,
        archiveContextKey: computed(() =>
            JSON.stringify([
                options.activeItem()?.uid,
                options.activeItem()?.playlistId,
                currentM3uChannel()?.url,
            ])
        ),
        openInPlaylistTarget: computed(() => {
            const item = options.activeItem();
            return item ? getLiveCollectionPlaylistNavigation(item) : null;
        }),
        openInPlaylistName: computed(() =>
            playlistDisplayLabel(options.activeItem()?.playlistName)
        ),
        playbackSessionKey: computed(() =>
            createUnifiedLivePlaybackSessionKey(options.activeItem())
        ),
    };
}
