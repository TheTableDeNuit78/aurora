import { computed, linkedSignal, type Signal } from '@angular/core';
import type { InlinePlaybackPlayer } from '@iptvnator/playback/util';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import {
    resolveRenderableWebPlayer,
    toVideoPlayer,
} from './web-player-recovery-policy';

/**
 * The engine the web player view renders. Resolved from the live
 * SettingsStore signal, not a mount-time storage snapshot: a saved player
 * change (settings page, command palette) must reach an already-mounted player
 * without a remount. A saved managed MPV/VLC retains the mounted engine
 * (resolveRenderableWebPlayer), because the view can neither render nor
 * launch external players. A temporary recovery override wins over both.
 * Moved out of `WebPlayerViewComponent` unchanged (20 Nov 2026), to keep the
 * component under its 400-line ceiling.
 */
export function createWebPlayerSelectedPlayer(sources: {
    readonly override: Signal<VideoPlayer | null>;
    readonly saved: () => VideoPlayer | undefined;
    readonly temporary: Signal<InlinePlaybackPlayer | null>;
}): Signal<VideoPlayer> {
    const renderablePlayer = linkedSignal({
        source: () =>
            sources.override() ?? sources.saved() ?? VideoPlayer.Html5Player,
        computation: resolveRenderableWebPlayer,
    });
    return computed<VideoPlayer>(() => {
        const temporary = sources.temporary();
        return temporary ? toVideoPlayer(temporary) : renderablePlayer();
    });
}
