import { inject, type Provider } from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import { FullscreenPanelOpener } from '../fullscreen-channel-panel/fullscreen-panel-opener';
import {
    WEB_PLAYER_SHARED_CONTROLS,
    WEB_PLAYER_SHARED_CONTROLS_ENABLED,
} from '../player-controls';

export function resolveWebPlayerSharedControls(): boolean {
    const storedValue = inject(SettingsStore).webPlayerSharedControls?.();
    return typeof storedValue === 'boolean'
        ? storedValue
        : WEB_PLAYER_SHARED_CONTROLS_ENABLED;
}

/**
 * The player view's {@link WEB_PLAYER_SHARED_CONTROLS}: the saved setting. With
 * them, what gives a phone's side list its button (4.57); without them there
 * is no button, and the list keeps its left edge.
 */
export function provideWebPlayerSharedControls(): Provider {
    return [
        {
            provide: WEB_PLAYER_SHARED_CONTROLS,
            useFactory: resolveWebPlayerSharedControls,
        },
        {
            provide: FullscreenPanelOpener,
            useFactory: () =>
                resolveWebPlayerSharedControls()
                    ? new FullscreenPanelOpener()
                    : null,
        },
    ];
}
